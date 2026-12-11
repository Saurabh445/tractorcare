import { NextResponse, type NextRequest } from 'next/server';
import { ACCESS_COOKIE, BACKEND_URL, clearSessionCookies } from '@/lib/server/session';

export async function POST(req: NextRequest) {
  const at = req.cookies.get(ACCESS_COOKIE)?.value;
  if (at) {
    await fetch(`${BACKEND_URL}/auth/logout`, { method: 'POST', headers: { authorization: `Bearer ${at}` }, cache: 'no-store' }).catch(() => null);
  }
  const res = NextResponse.json({ ok: true });
  clearSessionCookies(res);
  return res;
}
