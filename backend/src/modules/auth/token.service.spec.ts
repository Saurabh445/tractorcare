import type { ConfigService } from '@nestjs/config';
import { SignJWT } from 'jose';
import { afterEach, vi } from 'vitest';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { ACCESS_TOKEN_TTL_SECONDS, REGISTRATION_TOKEN_TTL_SECONDS } from './auth.constants.js';
import { TokenService } from './token.service.js';

const SECRET = 'a'.repeat(40);
const HASH_SECRET = 'b'.repeat(40);

function service(access = SECRET, hash = HASH_SECRET): TokenService {
  const config = { getOrThrow: (key: string) => (key === 'JWT_ACCESS_SECRET' ? access : hash) };
  return new TokenService(config as unknown as ConfigService<EnvironmentVariables, true>);
}

const claims = { userId: '0192b3c4-0000-7000-8000-000000000001', role: 'ADMIN', sessionId: '0192b3c4-0000-7000-8000-000000000002' } as const;

afterEach(() => vi.useRealTimers());

describe('access tokens', () => {
  it('round-trips the claims', async () => {
    const tokens = service();
    expect(await tokens.verifyAccessToken(await tokens.signAccessToken(claims))).toEqual(claims);
  });

  it('rejects a token signed with another secret', async () => {
    const token = await service('c'.repeat(40)).signAccessToken(claims);
    expect(await service().verifyAccessToken(token)).toBeNull();
  });

  it('rejects a tampered payload', async () => {
    const token = await service().signAccessToken(claims);
    const [header, , signature] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ ...claims, sub: claims.userId, role: 'SUPER_ADMIN', sid: claims.sessionId })).toString('base64url');
    expect(await service().verifyAccessToken(`${header}.${forged}.${signature}`)).toBeNull();
  });

  it('expires after the access lifetime', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const tokens = service();
    const token = await tokens.signAccessToken(claims);
    vi.setSystemTime(Date.now() + (ACCESS_TOKEN_TTL_SECONDS - 5) * 1000);
    expect(await tokens.verifyAccessToken(token)).not.toBeNull();
    vi.setSystemTime(Date.now() + 10 * 1000);
    expect(await tokens.verifyAccessToken(token)).toBeNull();
  });

  it('rejects an unsigned (alg none) token', async () => {
    const none = (obj: object) => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const token = `${none({ alg: 'none', typ: 'JWT' })}.${none({ sub: claims.userId, role: 'SUPER_ADMIN', sid: claims.sessionId, iss: 'tractorcare', aud: 'tractorcare-api', exp: 9999999999 })}.`;
    expect(await service().verifyAccessToken(token)).toBeNull();
  });

  it('rejects a token with an unknown role', async () => {
    const token = await new SignJWT({ role: 'ROOT', sid: claims.sessionId })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(claims.userId)
      .setIssuer('tractorcare')
      .setAudience('tractorcare-api')
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode(SECRET));
    expect(await service().verifyAccessToken(token)).toBeNull();
  });

  it('rejects garbage', async () => {
    expect(await service().verifyAccessToken('not-a-jwt')).toBeNull();
    expect(await service().verifyAccessToken('')).toBeNull();
  });
});

describe('registration tokens', () => {
  it('round-trips phone and app', async () => {
    const tokens = service();
    const token = await tokens.signRegistrationToken({ phone: '+910000000001', app: 'mechanic' });
    expect(await tokens.verifyRegistrationToken(token)).toEqual({ phone: '+910000000001', app: 'mechanic' });
  });

  it('cannot be used as an access token, nor an access token as a registration token', async () => {
    const tokens = service();
    const registration = await tokens.signRegistrationToken({ phone: '+910000000001', app: 'customer' });
    const access = await tokens.signAccessToken(claims);
    expect(await tokens.verifyAccessToken(registration)).toBeNull();
    expect(await tokens.verifyRegistrationToken(access)).toBeNull();
  });

  it('expires after its short lifetime', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const tokens = service();
    const token = await tokens.signRegistrationToken({ phone: '+910000000001', app: 'customer' });
    vi.setSystemTime(Date.now() + (REGISTRATION_TOKEN_TTL_SECONDS + 5) * 1000);
    expect(await tokens.verifyRegistrationToken(token)).toBeNull();
  });
});

describe('refresh tokens and keyed hashes', () => {
  it('generates distinct, unguessable refresh tokens', () => {
    const tokens = service();
    const seen = new Set(Array.from({ length: 50 }, () => tokens.generateRefreshToken()));
    expect(seen.size).toBe(50);
    for (const token of seen) expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('hashes deterministically, differently per key, and never to the input', () => {
    const a = service();
    expect(a.hashSecret('value')).toBe(a.hashSecret('value'));
    expect(a.hashSecret('value')).not.toBe(a.hashSecret('other'));
    expect(a.hashSecret('value')).not.toBe(service(SECRET, 'd'.repeat(40)).hashSecret('value'));
    expect(a.hashSecret('value')).toMatch(/^[0-9a-f]{64}$/);
  });
});
