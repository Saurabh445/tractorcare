import { HttpException, HttpStatus, Injectable, type ExecutionContext } from '@nestjs/common';
import { ThrottlerGuard, type ThrottlerLimitDetail, type ThrottlerOptions } from '@nestjs/throttler';
import { CREDENTIAL_ENDPOINT_KEY } from './auth.decorators.js';
import { RATE_LIMIT_CREDENTIALS_PER_MINUTE, RATE_LIMIT_DEFAULT_PER_MINUTE } from './auth.constants.js';

/**
 * Switch for the rate limiter. It is off under NODE_ENV=test so the many logins in the e2e suite do not trip it;
 * the one test that proves the limiter works switches it on for its own duration.
 */
export const rateLimitState = { disabled: process.env.NODE_ENV === 'test' };

/** Who is being limited on a credential endpoint: this IP, trying this account. */
function credentialTracker(req: Record<string, unknown>): string {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const identifier = typeof body.email === 'string' ? body.email : typeof body.phone === 'string' ? body.phone : '';
  return `${String(req.ip)}|${identifier.toLowerCase().slice(0, 254)}`;
}

export const THROTTLERS: ThrottlerOptions[] = [
  {
    // A flood guard for the whole API, per client IP.
    name: 'default',
    ttl: 60_000,
    limit: RATE_LIMIT_DEFAULT_PER_MINUTE,
    skipIf: () => rateLimitState.disabled,
  },
  {
    // Login, code and registration endpoints: few attempts per minute for one IP against one account.
    name: 'credentials',
    ttl: 60_000,
    limit: RATE_LIMIT_CREDENTIALS_PER_MINUTE,
    skipIf: (context: ExecutionContext) =>
      rateLimitState.disabled || !Reflect.getMetadata(CREDENTIAL_ENDPOINT_KEY, context.getHandler()),
    getTracker: credentialTracker,
  },
];

/**
 * The stock throttler guard, except that a refusal uses this API's error format (stable `code`, `retryAfterSeconds`,
 * and the standard `Retry-After` header, which the library only emits with a per-throttler suffix).
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected override async throwThrottlingException(_context: ExecutionContext, detail: ThrottlerLimitDetail): Promise<void> {
    const wait = Math.max(1, Math.ceil(detail.timeToBlockExpire || detail.timeToExpire));
    throw new HttpException(
      { code: 'TOO_MANY_REQUESTS', message: `Too many attempts. Try again in ${wait} seconds.`, retryAfterSeconds: wait },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
