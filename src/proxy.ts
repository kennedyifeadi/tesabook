import { NextResponse, type NextRequest } from 'next/server';
import { ADMIN_LOGIN_PATH, ADMIN_SESSION_COOKIE, verifySessionToken } from '@/lib/adminAuth';

// First line of defence for the admin area. Each admin page and admin server
// action also checks the session itself; this proxy is not the only gate.
export function proxy(request: NextRequest) {
    const { pathname } = request.nextUrl;

    if (pathname === ADMIN_LOGIN_PATH) {
        return NextResponse.next();
    }

    const token = request.cookies.get(ADMIN_SESSION_COOKIE)?.value;
    if (verifySessionToken(token)) {
        return NextResponse.next();
    }

    const loginUrl = new URL(ADMIN_LOGIN_PATH, request.url);
    if (pathname === '/seed' || pathname === '/admin/stats') {
        loginUrl.searchParams.set('next', pathname);
    }

    const response = NextResponse.redirect(loginUrl);
    if (token) {
        // Stale or forged cookie: clear it.
        response.cookies.delete(ADMIN_SESSION_COOKIE);
    }
    return response;
}

export const config = {
    matcher: ['/admin/:path*', '/seed'],
};
