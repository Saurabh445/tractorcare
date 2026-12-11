import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { SocialService } from './social.service.js';

const SECRET = 'x'.repeat(40);
const GOOGLE_CLIENT = 'test-client.apps.googleusercontent.com';

function serviceWith(env: Partial<Record<keyof EnvironmentVariables, string>>) {
  const values: Record<string, string> = { JWT_ACCESS_SECRET: SECRET, ...env };
  const config = {
    get: (k: string) => values[k],
    getOrThrow: (k: string) => values[k],
  } as unknown as ConfigService<EnvironmentVariables, true>;
  return new SocialService(config);
}

/** A stand-in for Google's published keys, so the real signature check runs without the network. */
async function fakeGoogle(service: SocialService) {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
  (service as unknown as { keySets: Map<string, unknown> }).keySets.set('google', createLocalJWKSet({ keys: [jwk] }));
  return (claims: Record<string, unknown>, opts: { aud?: string; iss?: string; exp?: string } = {}) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(opts.iss ?? 'https://accounts.google.com')
      .setAudience(opts.aud ?? GOOGLE_CLIENT)
      .setIssuedAt()
      .setExpirationTime(opts.exp ?? '5m')
      .sign(privateKey);
}

describe('SocialService', () => {
  it('says plainly that a provider is not set up when no client ID is configured', async () => {
    const service = serviceWith({});
    expect(service.isConfigured('google')).toBe(false);
    expect(service.isConfigured('apple')).toBe(false);
    await expect(service.verifyIdToken('google', 'a'.repeat(30))).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('accepts a correctly signed token for our client and keeps only a verified email', async () => {
    const service = serviceWith({ GOOGLE_OAUTH_CLIENT_IDS: ` other-client , ${GOOGLE_CLIENT}` });
    const sign = await fakeGoogle(service);
    const verified = await service.verifyIdToken('google', await sign({ sub: 'g-1', email: 'A@Example.com', email_verified: true, name: 'Ramesh' }));
    expect(verified).toEqual({ provider: 'google', subject: 'g-1', email: 'a@example.com', name: 'Ramesh' });
    const unverified = await service.verifyIdToken('google', await sign({ sub: 'g-2', email: 'b@example.com', email_verified: false }));
    expect(unverified.email).toBeNull();
  });

  it('rejects a token meant for another app, from another issuer, expired, or signed by someone else', async () => {
    const service = serviceWith({ GOOGLE_OAUTH_CLIENT_IDS: GOOGLE_CLIENT });
    const sign = await fakeGoogle(service);
    for (const token of [
      await sign({ sub: 'g-1' }, { aud: 'someone-else' }),
      await sign({ sub: 'g-1' }, { iss: 'https://evil.example' }),
      await sign({ sub: 'g-1' }, { exp: '-1m' }),
      await sign({}),
    ]) {
      await expect(service.verifyIdToken('google', token)).rejects.toBeInstanceOf(UnauthorizedException);
    }
    const forged = await new SignJWT({ sub: 'g-1' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('https://accounts.google.com')
      .setAudience(GOOGLE_CLIENT)
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode(SECRET));
    await expect(service.verifyIdToken('google', forged)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('round-trips the link token and refuses a tampered one', async () => {
    const service = serviceWith({});
    const claims = { provider: 'apple' as const, subject: 'a-1', email: null, name: null, app: 'mechanic' as const };
    const token = await service.signLinkToken(claims);
    await expect(service.verifyLinkToken(token)).resolves.toEqual(claims);
    await expect(service.verifyLinkToken(token.slice(0, -2) + 'xx')).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
