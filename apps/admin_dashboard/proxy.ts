import { NextResponse, type NextRequest } from 'next/server';

/** Pages need a session cookie; the API routes check it themselves and answer 401. */
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const signedIn = Boolean(req.cookies.get('tc_rt')?.value);
  // The sign-in page and the image credits (linked from it) are public.
  if (!signedIn && pathname !== '/login' && pathname !== '/credits') {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = '';
    return NextResponse.redirect(url);
  }
  if (signedIn && pathname === '/login') {
    const url = req.nextUrl.clone();
    url.pathname = '/';
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ["/((?!api/|_next/|images/|favicon.ico|icon.svg).*)"] };
