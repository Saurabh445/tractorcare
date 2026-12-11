import { randomInt, timingSafeEqual } from 'node:crypto';
import { HttpException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthMode, type EnvironmentVariables } from '../../config/env.validation.js';
import { OtpPurpose } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  OTP_MAX_ATTEMPTS,
  OTP_MAX_REQUESTS_PER_HOUR,
  OTP_RESEND_COOLDOWN_SECONDS,
  OTP_TTL_SECONDS,
} from './auth.constants.js';
import { SmsProvider } from './sms.provider.js';
import { TokenService } from './token.service.js';

export interface OtpRequestResult {
  expiresInSeconds: number;
  resendAfterSeconds: number;
}

const tooMany = (code: string, message: string, retryAfterSeconds?: number) =>
  new HttpException({ code, message, retryAfterSeconds }, HttpStatus.TOO_MANY_REQUESTS);

/**
 * One-time codes for phone login. Only a keyed hash of the code is stored; every guess is counted before it is
 * compared; a code works once; and asking for a new code invalidates the previous one.
 * There is a single flow for login and sign-up, so the purpose is always LOGIN.
 */
@Injectable()
export class OtpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly sms: SmsProvider,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  private codeFor(): string {
    return this.config.getOrThrow<AuthMode>('AUTH_MODE') === AuthMode.Dev
      ? this.config.getOrThrow<string>('DEV_OTP_CODE')
      : randomInt(0, 1_000_000).toString().padStart(6, '0');
  }

  private digest(phone: string, code: string): string {
    return this.tokens.hashSecret(`otp:${phone}:${code}`);
  }

  async request(phone: string, ip: string | undefined): Promise<OtpRequestResult> {
    const now = new Date();

    const latest = await this.prisma.otpChallenge.findFirst({ where: { phone }, orderBy: { createdAt: 'desc' } });
    if (latest) {
      const waited = (now.getTime() - latest.createdAt.getTime()) / 1000;
      if (waited < OTP_RESEND_COOLDOWN_SECONDS) {
        const wait = Math.ceil(OTP_RESEND_COOLDOWN_SECONDS - waited);
        throw tooMany('OTP_COOLDOWN', `Please wait ${wait} seconds before asking for another code.`, wait);
      }
    }
    const lastHour = await this.prisma.otpChallenge.count({
      where: { phone, createdAt: { gte: new Date(now.getTime() - 3_600_000) } },
    });
    if (lastHour >= OTP_MAX_REQUESTS_PER_HOUR) {
      throw tooMany('OTP_HOURLY_LIMIT', 'Too many codes were requested for this number. Try again later.', 3600);
    }

    const code = this.codeFor();
    const challenge = await this.prisma.$transaction(async (tx) => {
      // Only the newest code may be used.
      await tx.otpChallenge.updateMany({ where: { phone, consumedAt: null }, data: { consumedAt: now } });
      return tx.otpChallenge.create({
        data: {
          phone,
          codeHash: this.digest(phone, code),
          purpose: OtpPurpose.LOGIN,
          expiresAt: new Date(now.getTime() + OTP_TTL_SECONDS * 1000),
          requestedIp: ip,
        },
      });
    });

    try {
      await this.sms.sendOtp(phone, code);
    } catch (error) {
      // The code was never delivered, so it must not stay usable (or count toward the cooldown as a real send).
      await this.prisma.otpChallenge.delete({ where: { id: challenge.id } });
      throw error;
    }

    return { expiresInSeconds: OTP_TTL_SECONDS, resendAfterSeconds: OTP_RESEND_COOLDOWN_SECONDS };
  }

  /** Resolves when the code is right (and burns it); throws 401 INVALID_OTP otherwise. */
  async verify(phone: string, code: string): Promise<void> {
    const invalid = () =>
      new UnauthorizedException({ code: 'INVALID_OTP', message: 'The code is incorrect or has expired.' });
    const now = new Date();

    const challenge = await this.prisma.otpChallenge.findFirst({
      where: { phone, consumedAt: null, expiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
    });
    if (!challenge) throw invalid();

    // Count the attempt FIRST and atomically, so parallel guesses cannot exceed the limit.
    const counted = await this.prisma.otpChallenge.updateMany({
      where: { id: challenge.id, consumedAt: null, attempts: { lt: OTP_MAX_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
    if (counted.count === 0) {
      throw tooMany('OTP_ATTEMPTS_EXCEEDED', 'Too many wrong codes. Ask for a new code.');
    }

    const expected = Buffer.from(challenge.codeHash, 'hex');
    const actual = Buffer.from(this.digest(phone, code), 'hex');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw invalid();

    // Single use: only one concurrent request can flip consumedAt.
    const burned = await this.prisma.otpChallenge.updateMany({
      where: { id: challenge.id, consumedAt: null },
      data: { consumedAt: now },
    });
    if (burned.count !== 1) throw invalid();
  }
}
