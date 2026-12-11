import type { NextRequest, NextResponse } from 'next/server';

/**
 * The browser never sees a token. Sign-in puts them in httpOnly cookies and the dashboard talks to its own
 * server (`/api/bff/...`), which adds the access token and forwards to the backend.
 */
export const BACKEND_URL = process.env.BACKEND_URL ?? 'http://127.0.0.1:3001/api/v1';
export const ACCESS_COOKIE = 'tc_at';
export const REFRESH_COOKIE = 'tc_rt';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
  refreshExpiresAt: string;
}

const isHttps = (req: NextRequest) => req.nextUrl.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https';

export function setSessionCookies(res: NextResponse, req: NextRequest, tokens: TokenPair): void {
  const secure = isHttps(req);
  const common = { httpOnly: true, sameSite: 'lax' as const, secure, path: '/' };
  res.cookies.set(ACCESS_COOKIE, tokens.accessToken, { ...common, maxAge: Math.max(60, tokens.expiresInSeconds - 30) });
  res.cookies.set(REFRESH_COOKIE, tokens.refreshToken, { ...common, expires: new Date(tokens.refreshExpiresAt) });
}

export function clearSessionCookies(res: NextResponse): void {
  res.cookies.set(ACCESS_COOKIE, '', { path: '/', maxAge: 0 });
  res.cookies.set(REFRESH_COOKIE, '', { path: '/', maxAge: 0 });
}

/**
 * Refresh tokens rotate: a token used twice looks like theft. Several requests can notice an expired access
 * token at the same moment, so they share one refresh, and its result is remembered briefly for any that
 * still carry the old cookie.
 */
const refreshes = new Map<string, { at: number; promise: Promise<TokenPair | null> }>();
const REMEMBER_MS = 30_000;

export function refreshSession(refreshToken: string): Promise<TokenPair | null> {
  const now = Date.now();
  for (const [key, entry] of refreshes) if (now - entry.at > REMEMBER_MS) refreshes.delete(key);
  const known = refreshes.get(refreshToken);
  if (known) return known.promise;
  const promise = fetch(`${BACKEND_URL}/auth/refresh`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
    cache: 'no-store',
  })
    .then(async (res) => (res.ok ? ((await res.json()) as TokenPair) : null))
    .catch(() => null);
  refreshes.set(refreshToken, { at: now, promise });
  return promise;
}
