import { NextResponse } from 'next/server';
import { BACKEND_URL } from '@/lib/server/session';

/** Brand name and the development banner come from the backend's public config. */
export async function GET() {
  const res = await fetch(`${BACKEND_URL}/public/config`, { cache: 'no-store' }).catch(() => null);
  if (!res?.ok) return NextResponse.json({ brandName: 'TractorMitra', devMode: false, paymentsMode: 'unknown' });
  return NextResponse.json(await res.json());
}
