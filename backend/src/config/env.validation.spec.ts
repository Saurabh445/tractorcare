import { parseCorsOrigins, validateEnv } from './env.validation.js';

const secret = 'x'.repeat(32);
const valid = {
  NODE_ENV: 'development',
  BACKEND_HOST: '127.0.0.1',
  BACKEND_PORT: '3001',
  CORS_ALLOWED_ORIGINS: 'http://localhost:3000',
  DATABASE_URL: 'postgresql://user:pw@127.0.0.1:5433/db',
  AUTH_MODE: 'dev',
  PAYMENTS_MODE: 'simulated',
  DEV_OTP_CODE: '123456',
  JWT_ACCESS_SECRET: secret,
  TOKEN_HASH_SECRET: secret,
};

describe('validateEnv', () => {
  it('accepts a complete configuration and converts the port to a number', () => {
    const env = validateEnv(valid);
    expect(env.BACKEND_PORT).toBe(3001);
    expect(env.NODE_ENV).toBe('development');
  });

  it.each([
    'NODE_ENV',
    'BACKEND_HOST',
    'BACKEND_PORT',
    'CORS_ALLOWED_ORIGINS',
    'DATABASE_URL',
    'AUTH_MODE',
    'PAYMENTS_MODE',
    'JWT_ACCESS_SECRET',
    'TOKEN_HASH_SECRET',
  ])('refuses to start when %s is missing', (name) => {
    const env: Record<string, unknown> = { ...valid };
    delete env[name];
    expect(() => validateEnv(env)).toThrow(name);
  });

  it('rejects an unknown NODE_ENV and an out-of-range port', () => {
    expect(() => validateEnv({ ...valid, NODE_ENV: 'staging' })).toThrow('NODE_ENV');
    expect(() => validateEnv({ ...valid, BACKEND_PORT: '70000' })).toThrow('BACKEND_PORT');
    expect(() => validateEnv({ ...valid, BACKEND_PORT: '0' })).toThrow('BACKEND_PORT');
  });

  it('rejects a DATABASE_URL that is not a postgres URL, without echoing its value', () => {
    const secretPassword = 'hunter2-super-secret';
    const call = () => validateEnv({ ...valid, DATABASE_URL: `mysql://root:${secretPassword}@host/db` });
    expect(call).toThrow('DATABASE_URL');
    expect(call).not.toThrow(secretPassword);
  });
});

describe('authentication settings', () => {
  it('refuses the fixed development code in production', () => {
    expect(() => validateEnv({ ...valid, NODE_ENV: 'production' })).toThrow(/AUTH_MODE.*production/);
  });

  it('refuses simulated payments in production, but allows them elsewhere and allows disabled in production', () => {
    expect(() => validateEnv({ ...valid, NODE_ENV: 'production', AUTH_MODE: 'sms' })).toThrow(/PAYMENTS_MODE.*production/);
    expect(() => validateEnv({ ...valid, NODE_ENV: 'production', AUTH_MODE: 'sms', PAYMENTS_MODE: 'disabled' })).not.toThrow();
    expect(() => validateEnv({ ...valid, PAYMENTS_MODE: 'magic' })).toThrow('PAYMENTS_MODE');
  });

  it('accepts sms mode in production, and then needs no development code', () => {
    const env: Record<string, unknown> = { ...valid, NODE_ENV: 'production', AUTH_MODE: 'sms', PAYMENTS_MODE: 'disabled' };
    delete env.DEV_OTP_CODE;
    expect(() => validateEnv(env)).not.toThrow();
  });

  it('needs a six-digit development code in dev mode', () => {
    const missing: Record<string, unknown> = { ...valid };
    delete missing.DEV_OTP_CODE;
    expect(() => validateEnv(missing)).toThrow('DEV_OTP_CODE');
    expect(() => validateEnv({ ...valid, DEV_OTP_CODE: '12345' })).toThrow('DEV_OTP_CODE');
    expect(() => validateEnv({ ...valid, DEV_OTP_CODE: 'abcdef' })).toThrow('DEV_OTP_CODE');
  });

  it('rejects an unknown AUTH_MODE', () => {
    expect(() => validateEnv({ ...valid, AUTH_MODE: 'magic' })).toThrow('AUTH_MODE');
  });

  it('requires secrets of at least 32 characters, without echoing them', () => {
    const short = 'short-but-secret';
    const call = () => validateEnv({ ...valid, JWT_ACCESS_SECRET: short });
    expect(call).toThrow('JWT_ACCESS_SECRET');
    expect(call).not.toThrow(short);
    expect(() => validateEnv({ ...valid, TOKEN_HASH_SECRET: 'y'.repeat(31) })).toThrow('TOKEN_HASH_SECRET');
  });

  it('treats blank optional values (FOO= in a .env file) as not set', () => {
    const env = validateEnv({ ...valid, SUPER_ADMIN_EMAIL: '', SUPER_ADMIN_PASSWORD: '' });
    expect(env.SUPER_ADMIN_EMAIL).toBeUndefined();
    expect(env.SUPER_ADMIN_PASSWORD).toBeUndefined();
  });

  it('wants the Super Admin email and password together, and a long enough password', () => {
    expect(() => validateEnv({ ...valid, SUPER_ADMIN_EMAIL: 'a@b.co' })).toThrow(/set both or neither/);
    expect(() => validateEnv({ ...valid, SUPER_ADMIN_PASSWORD: 'long-enough-password' })).toThrow(/set both or neither/);
    expect(() => validateEnv({ ...valid, SUPER_ADMIN_EMAIL: 'a@b.co', SUPER_ADMIN_PASSWORD: 'tooshort' })).toThrow(
      'SUPER_ADMIN_PASSWORD',
    );
    expect(() => validateEnv({ ...valid, SUPER_ADMIN_EMAIL: 'not-an-email', SUPER_ADMIN_PASSWORD: 'long-enough-password' })).toThrow(
      'SUPER_ADMIN_EMAIL',
    );
    expect(() =>
      validateEnv({ ...valid, SUPER_ADMIN_EMAIL: 'owner@example.com', SUPER_ADMIN_PASSWORD: 'long-enough-password' }),
    ).not.toThrow();
  });
});

describe('parseCorsOrigins', () => {
  it('splits, trims and drops empty entries', () => {
    expect(parseCorsOrigins(' http://a.test , http://b.test,, ')).toEqual(['http://a.test', 'http://b.test']);
  });
});
