import { timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthMode, type EnvironmentVariables } from '../../config/env.validation.js';
import { TokenService } from '../auth/token.service.js';
import { deriveCompletionCode } from '../jobs/completion-code.js';

/** How long an issued code stays valid. A security parameter (like the OTP lifetime), not a business policy. */
export const COMPLETION_CODE_TTL_MS = 24 * 60 * 60 * 1000;
export const COMPLETION_CODE_MAX_ATTEMPTS = 5;

@Injectable()
export class CompletionCodeService {
  constructor(
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly tokens: TokenService,
  ) {}

  /** The code for a job whose code expires at `expiresAt`. Development mode uses the fixed dev code. */
  codeFor(jobRecordId: string, expiresAt: Date): string {
    if (this.config.getOrThrow<AuthMode>('AUTH_MODE') === AuthMode.Dev) return this.config.getOrThrow<string>('DEV_OTP_CODE');
    return deriveCompletionCode(this.config.getOrThrow<string>('TOKEN_HASH_SECRET'), jobRecordId, expiresAt);
  }

  hash(code: string): string {
    return this.tokens.hashSecret(`completion:${code}`);
  }

  matches(storedHash: string, attempt: string): boolean {
    const a = Buffer.from(storedHash);
    const b = Buffer.from(this.hash(attempt));
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /** A fresh code, its hash and its expiry, ready to store on the job record. */
  issue(jobRecordId: string, now: Date): { code: string; hash: string; expiresAt: Date } {
    const expiresAt = new Date(now.getTime() + COMPLETION_CODE_TTL_MS);
    const code = this.codeFor(jobRecordId, expiresAt);
    return { code, hash: this.hash(code), expiresAt };
  }
}
