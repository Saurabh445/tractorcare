/**
 * Security parameters. These are engineering defaults, not business policy, so they are constants rather than
 * admin settings (see docs/ARCHITECTURE.md §6.3). Changing one is a code change with a test, on purpose.
 */

/** Access tokens are short-lived; clients renew them with the refresh token. */
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
/** A refresh token is good for this long after its last use (sliding). */
export const REFRESH_TOKEN_TTL_DAYS = 30;
/** The token that proves a verified phone while the person fills in the registration form. */
export const REGISTRATION_TOKEN_TTL_SECONDS = 10 * 60;

export const OTP_TTL_SECONDS = 5 * 60;
/** Wrong guesses allowed per code before it is locked. */
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_COOLDOWN_SECONDS = 30;
export const OTP_MAX_REQUESTS_PER_HOUR = 5;

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export const JWT_ISSUER = 'tractorcare';
export const JWT_AUDIENCE_ACCESS = 'tractorcare-api';
export const JWT_AUDIENCE_REGISTRATION = 'tractorcare-registration';

/** Requests per minute, per client IP, for the whole API (a flood guard, not a business rule). */
export const RATE_LIMIT_DEFAULT_PER_MINUTE = 120;
/** Attempts per minute for one IP against one account on login / code endpoints. */
export const RATE_LIMIT_CREDENTIALS_PER_MINUTE = 10;
