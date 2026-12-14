import { plainToInstance } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  validateSync,
} from 'class-validator';

export enum NodeEnv {
  Development = 'development',
  Test = 'test',
  Production = 'production',
}

/**
 * How customers and mechanics prove their phone number.
 *  - `dev`: a fixed one-time code (DEV_OTP_CODE). Development and tests only; startup aborts in production.
 *  - `sms`: a real SMS provider. None is integrated yet, so requesting a code fails with 503 until one is.
 * Admin password login does not depend on this setting.
 */
export enum AuthMode {
  Dev = 'dev',
  Sms = 'sms',
}

/**
 * Online payments. `simulated`: a customer can press "Simulate" to mark an invoice paid; nothing real happens and the
 * payment is flagged `is_simulated`. `disabled`: only cash is accepted. No real gateway is integrated yet, so
 * `simulated` must never run in production (startup aborts).
 */
export enum PaymentsMode {
  Simulated = 'simulated',
  Disabled = 'disabled',
}

/**
 * Every environment variable the backend reads. The app refuses to start when one is missing or malformed,
 * so a misconfigured deployment fails loudly at boot instead of misbehaving later.
 * Keep in sync with /.env.example.
 */
export class EnvironmentVariables {
  @IsEnum(NodeEnv)
  NODE_ENV!: NodeEnv;

  @IsString()
  @IsNotEmpty()
  BACKEND_HOST!: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  BACKEND_PORT!: number;

  /** Comma-separated list of browser origins allowed by CORS (the admin dashboard). */
  @IsString()
  @IsNotEmpty()
  CORS_ALLOWED_ORIGINS!: string;

  /** Never logged or echoed: it contains the database password. */
  @IsString()
  @Matches(/^postgres(ql)?:\/\/\S+$/, { message: 'DATABASE_URL must be a postgresql:// connection string' })
  DATABASE_URL!: string;

  @IsEnum(AuthMode)
  AUTH_MODE!: AuthMode;

  /** The fixed one-time code accepted in `dev` mode. Required there, ignored (and forbidden to matter) otherwise. */
  @ValidateIf((env: EnvironmentVariables) => env.AUTH_MODE === AuthMode.Dev)
  @Matches(/^\d{6}$/, { message: 'DEV_OTP_CODE must be exactly 6 digits when AUTH_MODE=dev' })
  DEV_OTP_CODE?: string;

  @IsEnum(PaymentsMode)
  PAYMENTS_MODE!: PaymentsMode;

  /** Signs access tokens (HS256). At least 32 characters; generate with `node scripts/init-env.mjs`. */
  @IsString()
  @MinLength(32, { message: 'JWT_ACCESS_SECRET must be at least 32 characters' })
  JWT_ACCESS_SECRET!: string;

  /** Keys the HMAC that hashes refresh tokens and one-time codes before they are stored. At least 32 characters. */
  @IsString()
  @MinLength(32, { message: 'TOKEN_HASH_SECRET must be at least 32 characters' })
  TOKEN_HASH_SECRET!: string;

  /** Where uploaded pictures are kept. A relative path is relative to the repository root. Default: storage/uploads. */
  @IsOptional()
  @IsString()
  @MaxLength(260)
  FILE_STORAGE_DIR?: string;

  /** First-run Super Admin. Both or neither. Used only when no Super Admin exists yet; never resets a password. */
  @IsOptional()
  @IsString()
  @MaxLength(254)
  @Matches(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: 'SUPER_ADMIN_EMAIL must be an email address' })
  SUPER_ADMIN_EMAIL?: string;

  @IsOptional()
  @IsString()
  @MinLength(12, { message: 'SUPER_ADMIN_PASSWORD must be at least 12 characters' })
  @MaxLength(128)
  SUPER_ADMIN_PASSWORD?: string;

  /**
   * Sign in with Google: the OAuth client IDs whose ID tokens are accepted (comma-separated; the "Web application"
   * client the Android app passes as serverClientId, plus any iOS client). Unset: the apps say it is not set up yet.
   */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  GOOGLE_OAUTH_CLIENT_IDS?: string;

  /**
   * Sign in with Apple: the identifiers Apple puts in the token's audience (comma-separated: the iOS bundle ID and
   * the Services ID used on Android and the web). Unset: the apps say it is not set up yet.
   */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  APPLE_CLIENT_IDS?: string;

  /**
   * Push messages: path to the Firebase service-account key (JSON) of the owner's Firebase project. Unset: no push is
   * sent and messages reach the apps' inboxes only. Never commit the key; keep it outside the repository or git-ignored.
   */
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  FCM_SERVICE_ACCOUNT_FILE?: string;

  /** "off" stops the background messaging scheduler (scheduled campaigns, the maintenance scan, push). Default: on. */
  @IsOptional()
  @IsString()
  @MaxLength(10)
  MESSAGING_SCHEDULER?: string;

  /** Minutes between automatic maintenance scans. Default 360 (every six hours). */
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(10080)
  MAINTENANCE_SCAN_MINUTES?: number;

  /**
   * Address search for the apps' location picker: the base URL of a Nominatim-compatible geocoder. Default: the public
   * OpenStreetMap service (fine for development, limited to one request a second; run your own or use a paid provider in
   * production). "off" disables address search; people can still use GPS or drop a pin on the map.
   */
  @IsOptional()
  @IsString()
  @MaxLength(300)
  GEOCODER_URL?: string;
}

function blankToUndefined(raw: Record<string, unknown>): Record<string, unknown> {
  // `FOO=` in a .env file arrives as an empty string; treat it as "not set" for the optional variables.
  const out = { ...raw };
  for (const key of ['DEV_OTP_CODE', 'SUPER_ADMIN_EMAIL', 'SUPER_ADMIN_PASSWORD', 'FILE_STORAGE_DIR', 'GOOGLE_OAUTH_CLIENT_IDS', 'APPLE_CLIENT_IDS', 'FCM_SERVICE_ACCOUNT_FILE', 'MESSAGING_SCHEDULER', 'MAINTENANCE_SCAN_MINUTES', 'GEOCODER_URL']) {
    if (out[key] === '') delete out[key];
  }
  return out;
}

export function validateEnv(raw: Record<string, unknown>): EnvironmentVariables {
  const converted = plainToInstance(EnvironmentVariables, blankToUndefined(raw), { enableImplicitConversion: true });
  const errors = validateSync(converted, { skipMissingProperties: false });
  // Only property names and rule messages are reported, never the offending values (they may be secrets).
  const lines = errors.map((e) => `  - ${e.property}: ${Object.values(e.constraints ?? {}).join('; ')}`);

  if (converted.NODE_ENV === NodeEnv.Production && converted.AUTH_MODE === AuthMode.Dev) {
    lines.push('  - AUTH_MODE: "dev" accepts a fixed one-time code and must never run with NODE_ENV=production');
  }
  if (converted.NODE_ENV === NodeEnv.Production && converted.PAYMENTS_MODE === PaymentsMode.Simulated) {
    lines.push('  - PAYMENTS_MODE: "simulated" marks invoices paid without real money and must never run with NODE_ENV=production');
  }
  if (Boolean(converted.SUPER_ADMIN_EMAIL) !== Boolean(converted.SUPER_ADMIN_PASSWORD)) {
    lines.push('  - SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD: set both or neither');
  }

  if (lines.length > 0) throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  return converted;
}

export function parseCorsOrigins(value: string): string[] {
  return value
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}
