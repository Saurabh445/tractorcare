import type { Request } from 'express';
import type { UserRole } from '../../generated/prisma/client.js';

/** Who is calling, resolved by the access guard from the token AND the database (never from the token alone). */
export interface AuthContext {
  userId: string;
  role: UserRole;
  sessionId: string;
  /** Fine-grained admin permissions granted through roles. Always empty for customers and mechanics. */
  permissions: ReadonlySet<string>;
}

/** Request details recorded in the audit trail. */
export interface RequestMeta {
  requestId?: string;
  ip?: string;
  userAgent?: string;
}

export type AuthenticatedRequest = Request & { id?: string; auth?: AuthContext };

/** The two mobile apps. A phone number belongs to exactly one of them. */
export type AppKind = 'customer' | 'mechanic';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresInSeconds: number;
  refreshExpiresAt: string;
}
