import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole, UserStatus } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  ANY_AUTHENTICATED_KEY,
  IS_PUBLIC_KEY,
  PERMISSIONS_KEY,
  ROLES_KEY,
} from './auth.decorators.js';
import type { AuthenticatedRequest } from './auth.types.js';
import { PermissionsService } from './permissions.service.js';
import { TokenService } from './token.service.js';

const unauthenticated = () =>
  new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Sign in to continue.' });

/**
 * The one gate every request passes. It authenticates, then authorises, and it FAILS CLOSED: a route that says
 * nothing about who may call it is refused, so forgetting a decorator can never open an endpoint.
 *
 * The token only proves "this session was issued"; the database decides everything else on every request:
 * session still valid, account still active, current role, current permissions. That is what makes suspending an
 * account or revoking a role take effect immediately instead of when the token expires.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  private readonly logger = new Logger(AccessGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, targets)) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.header('authorization');
    const match = header ? /^Bearer\s+(\S+)$/i.exec(header) : null;
    const claims = match?.[1] ? await this.tokens.verifyAccessToken(match[1]) : null;
    if (!claims) throw unauthenticated();

    const session = await this.prisma.authSession.findFirst({
      where: { id: claims.sessionId, userId: claims.userId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { user: { select: { id: true, role: true, status: true, deletedAt: true } } },
    });
    const user = session?.user;
    if (!user || user.deletedAt) throw unauthenticated();
    if (user.status !== UserStatus.ACTIVE) {
      throw new ForbiddenException({ code: 'ACCOUNT_SUSPENDED', message: 'This account is suspended.' });
    }

    const permissions = await this.permissions.forUser(user.id, user.role);
    request.auth = { userId: user.id, role: user.role, sessionId: claims.sessionId, permissions };

    const roles = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, targets);
    const required = this.reflector.getAllAndOverride<string[] | undefined>(PERMISSIONS_KEY, targets);
    const anyRole = this.reflector.getAllAndOverride<boolean | undefined>(ANY_AUTHENTICATED_KEY, targets);

    if (!roles && !required && !anyRole) {
      this.logger.error(
        `Refused ${request.method} ${request.originalUrl}: the route declares no access rule (@Public, @Authenticated, @Roles or @RequirePermissions).`,
      );
      throw new ForbiddenException({ code: 'ENDPOINT_NOT_CLASSIFIED', message: 'Access to this endpoint is not configured.' });
    }

    if (roles && !roles.includes(user.role)) throw this.forbidden();
    if (required) {
      const isAdmin = user.role === UserRole.ADMIN || user.role === UserRole.SUPER_ADMIN;
      if (!isAdmin || !required.every((key) => permissions.has(key))) throw this.forbidden();
    }
    return true;
  }

  private forbidden(): ForbiddenException {
    return new ForbiddenException({ code: 'FORBIDDEN', message: 'You do not have permission to do this.' });
  }
}
