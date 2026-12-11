import { NextResponse, type NextRequest } from 'next/server';
import { BACKEND_URL, setSessionCookies, type TokenPair } from '@/lib/server/session';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { email?: string; password?: string } | null;
  const upstream = await fetch(`${BACKEND_URL}/auth/admin/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'tractorcare-admin-dashboard', 'x-forwarded-for': req.headers.get('x-forwarded-for') ?? '' },
    body: JSON.stringify({ email: body?.email ?? '', password: body?.password ?? '', deviceLabel: 'Admin dashboard' }),
    cache: 'no-store',
  }).catch(() => null);
  if (!upstream) {
    return NextResponse.json({ code: 'BACKEND_UNREACHABLE', detail: 'The server could not be reached. Try again in a moment.' }, { status: 502 });
  }
  const json = (await upstream.json().catch(() => null)) as { tokens?: TokenPair; user?: unknown; code?: string; detail?: string; retryAfterSeconds?: number } | null;
  if (!upstream.ok || !json?.tokens) {
    return NextResponse.json(json ?? { code: 'LOGIN_FAILED', detail: 'Sign-in failed.' }, { status: upstream.status === 200 ? 500 : upstream.status });
  }
  const res = NextResponse.json({ user: json.user });
  setSessionCookies(res, req, json.tokens);
  return res;
}
