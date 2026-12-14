import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthMode, type EnvironmentVariables } from '../../config/env.validation.js';
import { ConsentKind, Prisma, SocialProvider, UserRole, UserStatus } from '../../generated/prisma/client.js';
import { PrismaService, type DbClient } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { DEV_MODE_NOTICE, SettingsService } from '../platform-settings/settings.service.js';
import { ACCESS_TOKEN_TTL_SECONDS, REFRESH_TOKEN_TTL_DAYS, REGISTRATION_TOKEN_TTL_SECONDS } from './auth.constants.js';
import type { AppKind, AuthContext, RequestMeta, TokenPair } from './auth.types.js';
import type {
  AdminLoginDto,
  AuthUserDto,
  ChangePasswordDto,
  OtpRequestResponseDto,
  RegisterDto,
  SessionResponseDto,
  SocialSignInDto,
  SocialSignInResponseDto,
  VerifyOtpDto,
  VerifyOtpResponseDto,
} from './dto/auth.dto.js';
import { OtpService } from './otp.service.js';
import { PasswordService } from './password.service.js';
import { PermissionsService } from './permissions.service.js';
import { SOCIAL_LINK_TTL_SECONDS, SocialService, type SocialLinkClaims } from './social.service.js';
import { TokenService } from './token.service.js';

const ROLE_FOR_APP: Record<AppKind, UserRole> = { customer: UserRole.CUSTOMER, mechanic: UserRole.MECHANIC };
const ADMIN_ROLES: UserRole[] = [UserRole.ADMIN, UserRole.SUPER_ADMIN];
const PROVIDER_ENUM = { google: SocialProvider.GOOGLE, apple: SocialProvider.APPLE } as const;

const suspended = () => new ForbiddenException({ code: 'ACCOUNT_SUSPENDED', message: 'This account is suspended.' });
const badCredentials = () =>
  new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'The email or password is incorrect.' });
const badRefresh = () =>
  new UnauthorizedException({ code: 'INVALID_REFRESH_TOKEN', message: 'Your session has ended. Sign in again.' });

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly otp: OtpService,
    private readonly tokens: TokenService,
    private readonly passwords: PasswordService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly social: SocialService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  // ------------------------------------------------------------------------------------------------ phone login

  async requestOtp(phone: string, meta: RequestMeta): Promise<OtpRequestResponseDto> {
    // Same answer whether or not the number has an account, so this endpoint cannot be used to find customers.
    const sent = await this.otp.request(phone, meta.ip);
    const devMode = this.config.getOrThrow<AuthMode>('AUTH_MODE') === AuthMode.Dev;
    return { ...sent, devMode, ...(devMode ? { devNotice: DEV_MODE_NOTICE } : {}) };
  }

  async verifyOtp(dto: VerifyOtpDto, meta: RequestMeta): Promise<VerifyOtpResponseDto> {
    const link = await this.socialLinkFor(dto.socialLinkToken, dto.app);
    await this.otp.verify(dto.phone, dto.code);

    const user = await this.prisma.user.findFirst({ where: { phone: dto.phone, deletedAt: null } });
    if (!user) {
      return {
        status: 'REGISTRATION_REQUIRED',
        registrationToken: await this.tokens.signRegistrationToken({ phone: dto.phone, app: dto.app }),
        registrationExpiresInSeconds: REGISTRATION_TOKEN_TTL_SECONDS,
      };
    }
    if (user.role !== ROLE_FOR_APP[dto.app]) {
      throw new ConflictException({
        code: 'PHONE_REGISTERED_AS_OTHER_APP',
        message: `This number is registered in the ${dto.app === 'customer' ? 'mechanic' : 'customer'} app.`,
      });
    }
    if (user.status !== UserStatus.ACTIVE) throw suspended();

    const now = new Date();
    if (link) await this.linkSocial(this.prisma, user, link, meta);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: now, phoneVerifiedAt: user.phoneVerifiedAt ?? now },
    });
    const tokens = await this.issueSession(this.prisma, user, dto.deviceLabel, meta);
    return { status: 'AUTHENTICATED', tokens, user: await this.describeUser(user.id) };
  }

  async register(dto: RegisterDto, meta: RequestMeta): Promise<SessionResponseDto> {
    const claims = await this.tokens.verifyRegistrationToken(dto.registrationToken);
    if (!claims) {
      throw new UnauthorizedException({
        code: 'INVALID_REGISTRATION_TOKEN',
        message: 'The registration link has expired. Request a new code.',
      });
    }
    const [termsVersion, privacyVersion] = await Promise.all([
      this.settings.getString('legal.terms_version'),
      this.settings.getString('legal.privacy_version'),
    ]);
    const role = ROLE_FOR_APP[claims.app];
    const link = await this.socialLinkFor(dto.socialLinkToken, claims.app);
    const alreadyRegistered = () =>
      new ConflictException({ code: 'ALREADY_REGISTERED', message: 'This number already has an account. Sign in instead.' });

    try {
      const { userId, tokens } = await this.prisma.$transaction(async (tx) => {
        if (await tx.user.findFirst({ where: { phone: claims.phone, deletedAt: null }, select: { id: true } })) {
          throw alreadyRegistered();
        }
        const now = new Date();
        const user = await tx.user.create({
          data: {
            role,
            phone: claims.phone,
            phoneVerifiedAt: now,
            lastLoginAt: now,
            ...(role === UserRole.CUSTOMER
              ? { customer: { create: { fullName: dto.fullName } } }
              : { mechanic: { create: { fullName: dto.fullName } } }),
            consents: {
              create: [
                { kind: ConsentKind.TERMS, version: termsVersion, ip: meta.ip },
                { kind: ConsentKind.PRIVACY, version: privacyVersion, ip: meta.ip },
              ],
            },
          },
        });
        if (link) await this.linkSocial(tx, user, link, meta);
        return { userId: user.id, tokens: await this.issueSession(tx, user, dto.deviceLabel, meta) };
      });
      return { tokens, user: await this.describeUser(userId) };
    } catch (error) {
      // Two registrations for the same phone racing: the partial unique index lets exactly one win.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw alreadyRegistered();
      throw error;
    }
  }

  // ------------------------------------------------------------------------------------------------ Google / Apple

  /**
   * Sign in with a Google or Apple ID token. A linked account signs straight in. A new one gets PHONE_REQUIRED and a
   * short-lived link token: the person confirms their phone with the usual code (or registers), and the account is
   * linked then. The phone stays the identity, so a Google/Apple account never creates a phone-less user.
   */
  async socialSignIn(dto: SocialSignInDto, meta: RequestMeta): Promise<SocialSignInResponseDto> {
    const profile = await this.social.verifyIdToken(dto.provider, dto.idToken);
    const identity = await this.prisma.socialIdentity.findUnique({
      where: { provider_subject: { provider: PROVIDER_ENUM[dto.provider], subject: profile.subject } },
      include: { user: true },
    });
    if (identity && !identity.user.deletedAt) {
      const user = identity.user;
      if (user.role !== ROLE_FOR_APP[dto.app]) {
        throw new ConflictException({
          code: 'PHONE_REGISTERED_AS_OTHER_APP',
          message: `This account is registered in the ${dto.app === 'customer' ? 'mechanic' : 'customer'} app.`,
        });
      }
      if (user.status !== UserStatus.ACTIVE) throw suspended();
      const now = new Date();
      const tokens = await this.prisma.$transaction(async (tx) => {
        await tx.socialIdentity.update({ where: { id: identity.id }, data: { lastUsedAt: now, email: profile.email ?? identity.email } });
        await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: now } });
        return this.issueSession(tx, user, dto.deviceLabel, meta);
      });
      return { status: 'AUTHENTICATED', tokens, user: await this.describeUser(user.id) };
    }
    return {
      status: 'PHONE_REQUIRED',
      socialLinkToken: await this.social.signLinkToken({ ...profile, app: dto.app }),
      socialLinkExpiresInSeconds: SOCIAL_LINK_TTL_SECONDS,
      name: profile.name,
      email: profile.email,
    };
  }

  private async socialLinkFor(token: string | undefined, app: AppKind): Promise<SocialLinkClaims | null> {
    if (!token) return null;
    const claims = await this.social.verifyLinkToken(token);
    if (claims.app !== app) {
      throw new UnauthorizedException({ code: 'INVALID_SOCIAL_LINK', message: 'That Google or Apple sign-in was for the other app.' });
    }
    return claims;
  }

  /** Links a checked Google/Apple account to a user whose phone was just confirmed. Idempotent for the same user. */
  private async linkSocial(db: DbClient, user: { id: string; role: UserRole }, link: SocialLinkClaims, meta: RequestMeta) {
    const provider = PROVIDER_ENUM[link.provider];
    const existing = await db.socialIdentity.findUnique({ where: { provider_subject: { provider, subject: link.subject } } });
    if (existing && existing.userId !== user.id) {
      throw new ConflictException({
        code: 'SOCIAL_ACCOUNT_IN_USE',
        message: `This ${link.provider === 'google' ? 'Google' : 'Apple'} account is already linked to another mobile number.`,
      });
    }
    if (existing) {
      await db.socialIdentity.update({ where: { id: existing.id }, data: { lastUsedAt: new Date() } });
      return;
    }
    const created = await db.socialIdentity.create({ data: { userId: user.id, provider, subject: link.subject, email: link.email } });
    await this.audit.record(db, {
      actor: { userId: user.id, role: user.role },
      meta,
      action: 'auth.social_link',
      entityType: 'user',
      entityId: user.id,
      after: { provider, socialIdentityId: created.id },
    });
  }

  // ------------------------------------------------------------------------------------------------ admin login

  async adminLogin(dto: AdminLoginDto, meta: RequestMeta): Promise<SessionResponseDto> {
    const user = await this.prisma.user.findFirst({
      where: { email: dto.email, deletedAt: null, role: { in: ADMIN_ROLES } },
    });
    // A missing account still pays for one password check, so timing does not reveal which emails exist.
    const valid = user?.passwordHash
      ? await this.passwords.verify(dto.password, user.passwordHash)
      : await this.passwords.verifyAgainstNothing(dto.password);
    if (!user || !valid) throw badCredentials();
    if (user.status !== UserStatus.ACTIVE) throw suspended();

    const tokens = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
      const pair = await this.issueSession(tx, user, dto.deviceLabel, meta);
      await this.audit.record(tx, {
        actor: { userId: user.id, role: user.role },
        meta,
        action: 'auth.admin_login',
        entityType: 'user',
        entityId: user.id,
      });
      return pair;
    });
    return { tokens, user: await this.describeUser(user.id) };
  }

  async changePassword(actor: AuthContext, dto: ChangePasswordDto, meta: RequestMeta): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: actor.userId } });
    if (!user?.passwordHash || !(await this.passwords.verify(dto.currentPassword, user.passwordHash))) {
      throw new BadRequestException({
        code: 'INVALID_CURRENT_PASSWORD',
        message: 'The current password is incorrect.',
      });
    }
    const passwordHash = await this.passwords.hash(dto.newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      // Every other device must sign in again with the new password.
      await tx.authSession.updateMany({
        where: { userId: user.id, revokedAt: null, id: { not: actor.sessionId } },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(tx, {
        actor,
        meta,
        action: 'auth.password_change',
        entityType: 'user',
        entityId: user.id,
      });
    });
  }

  // ------------------------------------------------------------------------------------------------ sessions

  /**
   * Swaps the refresh token for a new one (rotation) and returns a fresh access token. The old token stops
   * working immediately. If the same token is presented twice at once, exactly one request wins.
   */
  async refresh(refreshToken: string): Promise<TokenPair> {
    const oldHash = this.tokens.hashSecret(refreshToken);
    const now = new Date();
    const session = await this.prisma.authSession.findUnique({
      where: { refreshTokenHash: oldHash },
      include: { user: { select: { id: true, role: true, status: true, deletedAt: true } } },
    });
    if (!session || session.revokedAt || session.expiresAt <= now || session.user.deletedAt) throw badRefresh();
    if (session.user.status !== UserStatus.ACTIVE) throw suspended();

    const newToken = this.tokens.generateRefreshToken();
    const expiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_DAYS * 86_400_000);
    const rotated = await this.prisma.authSession.updateMany({
      where: { id: session.id, refreshTokenHash: oldHash, revokedAt: null },
      data: { refreshTokenHash: this.tokens.hashSecret(newToken), lastUsedAt: now, expiresAt },
    });
    if (rotated.count !== 1) throw badRefresh();

    return {
      accessToken: await this.tokens.signAccessToken({
        userId: session.user.id,
        role: session.user.role,
        sessionId: session.id,
      }),
      refreshToken: newToken,
      tokenType: 'Bearer',
      expiresInSeconds: ACCESS_TOKEN_TTL_SECONDS,
      refreshExpiresAt: expiresAt.toISOString(),
    };
  }

  async logout(actor: AuthContext): Promise<void> {
    await this.prisma.authSession.updateMany({
      where: { id: actor.sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async logoutAll(actor: AuthContext): Promise<void> {
    await this.prisma.authSession.updateMany({
      where: { userId: actor.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async me(actor: AuthContext): Promise<AuthUserDto> {
    return this.describeUser(actor.userId);
  }

  // ------------------------------------------------------------------------------------------------ helpers

  private async issueSession(
    db: DbClient,
    user: { id: string; role: UserRole },
    deviceLabel: string | undefined,
    meta: RequestMeta,
  ): Promise<TokenPair> {
    const refreshToken = this.tokens.generateRefreshToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_DAYS * 86_400_000);
    const session = await db.authSession.create({
      data: {
        userId: user.id,
        refreshTokenHash: this.tokens.hashSecret(refreshToken),
        deviceLabel,
        userAgent: meta.userAgent,
        expiresAt,
        lastUsedAt: now,
      },
    });
    return {
      accessToken: await this.tokens.signAccessToken({ userId: user.id, role: user.role, sessionId: session.id }),
      refreshToken,
      tokenType: 'Bearer',
      expiresInSeconds: ACCESS_TOKEN_TTL_SECONDS,
      refreshExpiresAt: expiresAt.toISOString(),
    };
  }

  /** What a client may know about the signed-in person. Never includes the password hash. */
  private async describeUser(userId: string): Promise<AuthUserDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        phone: true,
        email: true,
        preferredLanguage: true,
        customer: { select: { fullName: true } },
        mechanic: { select: { fullName: true, approvalStatus: true } },
      },
    });
    if (!user) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'Account not found.' });
    const permissions = await this.permissions.forUser(user.id, user.role);
    return {
      id: user.id,
      role: user.role,
      phone: user.phone,
      email: user.email,
      fullName: user.customer?.fullName ?? user.mechanic?.fullName ?? null,
      mechanicApprovalStatus: user.mechanic?.approvalStatus ?? null,
      preferredLanguage: user.preferredLanguage,
      permissions: [...permissions].sort(),
    };
  }
}
