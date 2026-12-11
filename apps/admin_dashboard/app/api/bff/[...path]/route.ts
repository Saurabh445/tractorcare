import { NextResponse, type NextRequest } from 'next/server';
import { ACCESS_COOKIE, BACKEND_URL, REFRESH_COOKIE, clearSessionCookies, refreshSession, setSessionCookies, type TokenPair } from '@/lib/server/session';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Forwards `/api/bff/<path>` to the backend's `/api/v1/<path>` with the signed-in admin's token. */
async function forward(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const method = req.method;

  // Cookies are SameSite=Lax; also refuse state-changing calls that did not come from this site.
  if (method !== 'GET') {
    const origin = req.headers.get('origin');
    if (origin && new URL(origin).host !== req.headers.get('host')) {
      return NextResponse.json({ code: 'FORBIDDEN_ORIGIN', detail: 'This request did not come from the dashboard.' }, { status: 403 });
    }
  }

  const rt = req.cookies.get(REFRESH_COOKIE)?.value;
  let at = req.cookies.get(ACCESS_COOKIE)?.value;
  let renewed: TokenPair | null = null;
  if (!at && rt) {
    renewed = await refreshSession(rt);
    at = renewed?.accessToken;
  }
  if (!at) {
    const res = NextResponse.json({ code: 'UNAUTHENTICATED', detail: 'Please sign in again.' }, { status: 401 });
    if (rt) clearSessionCookies(res);
    return res;
  }

  const url = `${BACKEND_URL}/${path.map(encodeURIComponent).join('/')}${req.nextUrl.search}`;
  // A picture or a spreadsheet upload is the raw file bytes; everything else is JSON text.
  const contentType = req.headers.get('content-type') ?? '';
  const isImage = /^image\/(jpeg|png|webp)$/.test(contentType);
  const isWorkbook = contentType === XLSX;
  const isRaw = isImage || isWorkbook;
  const body = method === 'GET' || method === 'HEAD' ? undefined : isRaw ? await req.arrayBuffer() : await req.text();
  const send = (token: string) =>
    fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(isRaw ? { 'content-type': contentType, 'x-file-name': req.headers.get('x-file-name') ?? (isImage ? 'picture' : 'workbook.xlsx') } : body ? { 'content-type': 'application/json' } : {}),
      },
      body: body || undefined,
      cache: 'no-store',
    });

  let upstream = await send(at).catch(() => null);
  if (upstream?.status === 401 && rt && !renewed) {
    renewed = await refreshSession(rt);
    if (renewed) upstream = await send(renewed.accessToken).catch(() => null);
  }
  if (!upstream) return NextResponse.json({ code: 'BACKEND_UNREACHABLE', detail: 'The server could not be reached. Try again in a moment.' }, { status: 502 });

  const res = new NextResponse(upstream.status === 204 ? null : await upstream.arrayBuffer(), {
    status: upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') ?? 'application/json',
      // Pictures (tractor photos, catalogue pictures) may be cached by this browser only.
      ...(method === 'GET' && path[0] === 'files' && upstream.ok ? { 'cache-control': 'private, max-age=300' } : {}),
    },
  });
  if (renewed) setSessionCookies(res, req, renewed);
  if (upstream.status === 401) clearSessionCookies(res);
  return res;
}

export { forward as GET, forward as POST, forward as PATCH, forward as PUT, forward as DELETE };
