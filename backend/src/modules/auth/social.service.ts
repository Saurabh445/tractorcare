import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTVerifyGetKey } from 'jose';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { JWT_ISSUER } from './auth.constants.js';
import type { AppKind } from './auth.types.js';

export type SocialProviderName = 'google' | 'apple';

/** What a verified Google/Apple token says about the person. */
export interface SocialProfile {
  provider: SocialProviderName;
  /** The provider's stable account ID ("sub"). */
  subject: string;
  email: string | null;
  name: string | null;
}

export interface SocialLinkClaims extends SocialProfile {
  app: AppKind;
}

const PROVIDERS: Record<SocialProviderName, { label: string; issuers: string[]; jwks: string; env: keyof EnvironmentVariables }> = {
  google: {
    label: 'Google',
    issuers: ['https://accounts.google.com', 'accounts.google.com'],
    jwks: 'https://www.googleapis.com/oauth2/v3/certs',
    env: 'GOOGLE_OAUTH_CLIENT_IDS',
  },
  apple: {
    label: 'Apple',
    issuers: ['https://appleid.apple.com'],
    jwks: 'https://appleid.apple.com/auth/keys',
    env: 'APPLE_CLIENT_IDS',
  },
};

/** How long the person has to confirm their phone after choosing Google/Apple. */
export const SOCIAL_LINK_TTL_SECONDS = 15 * 60;
const JWT_AUDIENCE_SOCIAL_LINK = 'tractorcare-social-link';

/**
 * Checks Google and Apple ID tokens against the providers' published keys, and signs the short-lived "link" token
 * that carries a checked Google/Apple account through phone confirmation. Nothing here trusts what the app says
 * about the person: only the provider's signature.
 */
@Injectable()
export class SocialService {
  private readonly keySets = new Map<SocialProviderName, JWTVerifyGetKey>();
  private readonly signingKey: Uint8Array;

  constructor(private readonly config: ConfigService<EnvironmentVariables, true>) {
    this.signingKey = new TextEncoder().encode(config.getOrThrow<string>('JWT_ACCESS_SECRET'));
  }

  /** The client IDs accepted for a provider; empty means "not set up". */
  audiences(provider: SocialProviderName): string[] {
    const raw = this.config.get<string | undefined>(PROVIDERS[provider].env as 'GOOGLE_OAUTH_CLIENT_IDS') ?? '';
    return raw.split(',').map((s) => s.trim()).filter(Boolean);
  }

  isConfigured(provider: SocialProviderName): boolean {
    return this.audiences(provider).length > 0;
  }

  async verifyIdToken(provider: SocialProviderName, idToken: string): Promise<SocialProfile> {
    const { label, issuers, jwks } = PROVIDERS[provider];
    const audience = this.audiences(provider);
    if (audience.length === 0) {
      throw new ServiceUnavailableException({
        code: 'SOCIAL_SIGN_IN_NOT_CONFIGURED',
        message: `Sign in with ${label} is not set up yet. Please use your mobile number.`,
      });
    }
    let keys = this.keySets.get(provider);
    if (!keys) {
      keys = createRemoteJWKSet(new URL(jwks));
      this.keySets.set(provider, keys);
    }
    try {
      const { payload } = await jwtVerify(idToken, keys, { issuer: issuers, audience, algorithms: ['RS256', 'ES256'] });
      if (typeof payload.sub !== 'string' || payload.sub.length === 0) throw new Error('no subject');
      // An unverified email is never stored: the address could belong to someone else.
      const verified = payload.email_verified === true || payload.email_verified === 'true';
      const email = typeof payload.email === 'string' && verified ? payload.email.toLowerCase() : null;
      const name = typeof payload.name === 'string' ? payload.name.trim().slice(0, 100) : null;
      return { provider, subject: payload.sub, email, name: name || null };
    } catch {
      throw new UnauthorizedException({
        code: 'INVALID_SOCIAL_TOKEN',
        message: `${label} sign-in could not be confirmed. Try again, or use your mobile number.`,
      });
    }
  }

  async signLinkToken(claims: SocialLinkClaims): Promise<string> {
    return new SignJWT({ ...claims })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE_SOCIAL_LINK)
      .setIssuedAt()
      .setExpirationTime(`${SOCIAL_LINK_TTL_SECONDS}s`)
      .sign(this.signingKey);
  }

  /** The Google/Apple account waiting to be linked, or an error when the link token is bad or expired. */
  async verifyLinkToken(token: string): Promise<SocialLinkClaims> {
    try {
      const { payload } = await jwtVerify(token, this.signingKey, {
        algorithms: ['HS256'],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE_SOCIAL_LINK,
      });
      const { provider, subject, email, name, app } = payload;
      if ((provider !== 'google' && provider !== 'apple') || typeof subject !== 'string') throw new Error('bad claims');
      if (app !== 'customer' && app !== 'mechanic') throw new Error('bad app');
      return {
        provider,
        subject,
        email: typeof email === 'string' ? email : null,
        name: typeof name === 'string' ? name : null,
        app,
      };
    } catch {
      throw new UnauthorizedException({
        code: 'INVALID_SOCIAL_LINK',
        message: 'That Google or Apple sign-in has expired. Choose it again.',
      });
    }
  }
}
