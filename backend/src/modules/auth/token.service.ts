import { createHmac, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { jwtVerify, SignJWT } from 'jose';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { UserRole } from '../../generated/prisma/client.js';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  JWT_AUDIENCE_ACCESS,
  JWT_AUDIENCE_REGISTRATION,
  JWT_ISSUER,
  REGISTRATION_TOKEN_TTL_SECONDS,
} from './auth.constants.js';
import type { AppKind } from './auth.types.js';

export interface AccessClaims {
  userId: string;
  role: UserRole;
  sessionId: string;
}

export interface RegistrationClaims {
  phone: string;
  app: AppKind;
}

const ROLES = new Set<string>(Object.values(UserRole));

@Injectable()
export class TokenService {
  private readonly signingKey: Uint8Array;
  private readonly hashKey: Buffer;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    this.signingKey = new TextEncoder().encode(config.getOrThrow<string>('JWT_ACCESS_SECRET'));
    this.hashKey = Buffer.from(config.getOrThrow<string>('TOKEN_HASH_SECRET'), 'utf8');
  }

  async signAccessToken(claims: AccessClaims): Promise<string> {
    return new SignJWT({ role: claims.role, sid: claims.sessionId })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(claims.userId)
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE_ACCESS)
      .setIssuedAt()
      .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
      .sign(this.signingKey);
  }

  /** Returns the claims, or null for anything wrong with the token (bad signature, expired, wrong audience...). */
  async verifyAccessToken(token: string): Promise<AccessClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.signingKey, {
        algorithms: ['HS256'],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE_ACCESS,
      });
      const { sub, role, sid } = payload;
      if (typeof sub !== 'string' || typeof sid !== 'string' || typeof role !== 'string' || !ROLES.has(role)) {
        return null;
      }
      return { userId: sub, role: role as UserRole, sessionId: sid };
    } catch {
      return null;
    }
  }

  async signRegistrationToken(claims: RegistrationClaims): Promise<string> {
    return new SignJWT({ phone: claims.phone, app: claims.app })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE_REGISTRATION)
      .setIssuedAt()
      .setExpirationTime(`${REGISTRATION_TOKEN_TTL_SECONDS}s`)
      .sign(this.signingKey);
  }

  async verifyRegistrationToken(token: string): Promise<RegistrationClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.signingKey, {
        algorithms: ['HS256'],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE_REGISTRATION,
      });
      const { phone, app } = payload;
      if (typeof phone !== 'string' || (app !== 'customer' && app !== 'mechanic')) return null;
      return { phone, app };
    } catch {
      return null;
    }
  }

  /** 256 random bits. Opaque to the client; only its hash is stored. */
  generateRefreshToken(): string {
    return randomBytes(32).toString('base64url');
  }

  /**
   * Keyed hash (HMAC-SHA-256) for values stored only to be compared later: refresh tokens and one-time codes.
   * Keyed so that a copy of the database alone cannot be used to brute-force the six-digit codes.
   */
  hashSecret(value: string): string {
    return createHmac('sha256', this.hashKey).update(value).digest('hex');
  }
}
