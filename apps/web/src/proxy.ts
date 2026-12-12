import { NextResponse, type NextRequest } from 'next/server';
import { hasAdminSession } from '@bluedotatlas/db/auth';
import { appUrl } from './lib/app-origin';

const COOKIE = process.env.NODE_ENV === 'production' ? '__Host-bda-session' : 'bda-session-dev';
const noStore = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' };

/**
 * 064: verify the DB session BEFORE anything renders. Next.js streams pages, so a redirect
 * thrown in the protected layout only arrives as a client-side redirect after the admin
 * shell was sent (HTTP 200). The proxy runs first and answers 307/401 instead. The layout
 * and every API handler still verify the session themselves (defense in depth).
 */
export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (path === '/admin/login') return NextResponse.next();

  let valid = false;
  try {
    valid = await hasAdminSession(request.cookies.get(COOKIE)?.value);
  } catch {
    if (path.startsWith('/api/')) {
      return NextResponse.json(
        {
          error: { code: 'service_unavailable', message: 'Authentication temporarily unavailable' },
        },
        { status: 503, headers: noStore },
      );
    }
    // Fail closed: pages go to the login.
  }
  if (valid) return NextResponse.next();

  if (path.startsWith('/api/admin/')) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: noStore });
  }
  if (path.startsWith('/api/v1/')) {
    return NextResponse.json(
      { error: { code: 'unauthorized', message: 'Administrator session required' } },
      { status: 401, headers: noStore },
    );
  }
  return NextResponse.redirect(appUrl('/admin/login', request), { headers: noStore });
}

export const config = { matcher: ['/admin/:path*', '/api/admin/:path*', '/api/v1/:path*'] };
