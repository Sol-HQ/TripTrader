import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

/**
 * Mobile browsers (and some desktop clients) often cache the HTML document
 * aggressively. After a Vercel deploy, a stale shell can hide new UI. We only
 * add no-cache to likely document routes; /_next/* and /api/* stay untouched.
 */
export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname.startsWith('/_next') || pathname.startsWith('/api')) {
    return NextResponse.next();
  }
  if (pathname === '/favicon.ico' || pathname === '/robots.txt' || pathname === '/manifest.json') {
    return NextResponse.next();
  }
  if (/\.\w{1,6}$/i.test(pathname)) {
    return NextResponse.next();
  }
  const res = NextResponse.next();
  res.headers.set(
    'Cache-Control',
    'private, no-cache, no-store, must-revalidate, max-age=0',
  );
  return res;
}

export const config = {
  matcher: [
    '/',
    '/((?!api/|_next/|_next$|favicon\\.ico|.*\\..*).*)',
  ],
};
