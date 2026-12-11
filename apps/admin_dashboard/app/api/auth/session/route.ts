import { NextResponse, type NextRequest } from 'next/server';
import { ACCESS_COOKIE, BACKEND_URL, REFRESH_COOKIE, clearSessionCookies, refreshSession, setSessionCookies } from '@/lib/server/session';

/** Who is signed in, with their permissions (the menu hides what they cannot use). */
export async function GET(req: NextRequest) {
  let at = req.cookies.get(ACCESS_COOKIE)?.value;
  const rt = req.cookies.get(REFRESH_COOKIE)?.value;
  let fresh = null;
  if (!at && rt) {
    fresh = await refreshSession(rt);
    at = fresh?.accessToken;
  }
  if (!at) {
    const res = NextResponse.json({ code: 'UNAUTHENTICATED' }, { status: 401 });
    if (rt) clearSessionCookies(res);
    return res;
  }
  const upstream = await fetch(`${BACKEND_URL}/auth/me`, { headers: { authorization: `Bearer ${at}` }, cache: 'no-store' }).catch(() => null);
  if (!upstream) return NextResponse.json({ code: 'BACKEND_UNREACHABLE' }, { status: 502 });
  const res = NextResponse.json(await upstream.json().catch(() => ({})), { status: upstream.status });
  if (fresh) setSessionCookies(res, req, fresh);
  return res;
}
