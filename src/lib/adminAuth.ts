// Server-only admin session helpers.
//
// The session is a signed cookie: "v1.<expiresAtUnixSeconds>.<hmac>".
// The HMAC key is derived from ADMIN_SESSION_SECRET and ADMIN_PASSWORD, so
// changing either one logs every admin out.
//
// Used by src/proxy.ts, the admin pages and every admin server action.
// Never import this from a client component.

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

if (typeof window !== 'undefined') {
    throw new Error('adminAuth is server-only and must not be imported in client code.');
}

export const ADMIN_SESSION_COOKIE = 'tesa_admin_session';
export const ADMIN_LOGIN_PATH = '/admin/login';

const SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours
const TOKEN_VERSION = 'v1';
const MIN_PASSWORD_LENGTH = 12;
const MIN_SECRET_LENGTH = 32;
const PLACEHOLDER_PREFIX = 'change-me';

/** Reads an env var, rejecting missing, too-short or placeholder values (fail closed). */
function readSecret(name: 'ADMIN_PASSWORD' | 'ADMIN_SESSION_SECRET', minLength: number): string | null {
    const value = process.env[name];
    if (!value || value.length < minLength || value.startsWith(PLACEHOLDER_PREFIX)) {
        return null;
    }
    return value;
}

function getSigningKey(): Buffer | null {
    const secret = readSecret('ADMIN_SESSION_SECRET', MIN_SECRET_LENGTH);
    const password = readSecret('ADMIN_PASSWORD', MIN_PASSWORD_LENGTH);
    if (!secret || !password) return null;
    return createHash('sha256').update(`${secret}\0${password}`).digest();
}

function sign(payload: string, key: Buffer): string {
    return createHmac('sha256', key).update(payload).digest('base64url');
}

function safeEqualStrings(a: string, b: string): boolean {
    const aBuf = Buffer.from(a);
    const bBuf = Buffer.from(b);
    if (aBuf.length !== bBuf.length) return false;
    return timingSafeEqual(aBuf, bBuf);
}

/** True when both ADMIN_PASSWORD and ADMIN_SESSION_SECRET hold usable (non-placeholder) values. */
export function isAdminAuthConfigured(): boolean {
    return getSigningKey() !== null;
}

/** Constant-time password check. Always false when admin auth is not configured. */
export function checkAdminPassword(candidate: string): boolean {
    const password = readSecret('ADMIN_PASSWORD', MIN_PASSWORD_LENGTH);
    if (!password || !isAdminAuthConfigured()) return false;
    // Hash both sides so the buffers have equal length and timingSafeEqual can compare them.
    const a = createHash('sha256').update(candidate).digest();
    const b = createHash('sha256').update(password).digest();
    return timingSafeEqual(a, b);
}

export function createSessionToken(nowMs: number = Date.now()): string {
    const key = getSigningKey();
    if (!key) throw new Error('Admin auth is not configured.');
    const expiresAt = Math.floor(nowMs / 1000) + SESSION_TTL_SECONDS;
    const payload = `${TOKEN_VERSION}.${expiresAt}`;
    return `${payload}.${sign(payload, key)}`;
}

export function verifySessionToken(token: string | undefined | null, nowMs: number = Date.now()): boolean {
    if (!token) return false;
    const key = getSigningKey();
    if (!key) return false;

    const parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== TOKEN_VERSION) return false;

    const [version, expiresAtRaw, signature] = parts;
    if (!/^\d{1,12}$/.test(expiresAtRaw)) return false;
    const expiresAt = Number(expiresAtRaw);
    if (expiresAt <= Math.floor(nowMs / 1000)) return false;

    return safeEqualStrings(sign(`${version}.${expiresAtRaw}`, key), signature);
}

// --- Helpers for server components and server actions (use next/headers) ---

/** Sets the signed session cookie. Call only after checkAdminPassword() succeeded. */
export async function startAdminSession(): Promise<void> {
    const store = await cookies();
    store.set(ADMIN_SESSION_COOKIE, createSessionToken(), {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: SESSION_TTL_SECONDS,
    });
}

export async function endAdminSession(): Promise<void> {
    const store = await cookies();
    store.set(ADMIN_SESSION_COOKIE, '', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 0,
    });
}

export async function hasAdminSession(): Promise<boolean> {
    const store = await cookies();
    return verifySessionToken(store.get(ADMIN_SESSION_COOKIE)?.value);
}

/** For server actions: throws when there is no valid admin session. */
export async function requireAdmin(): Promise<void> {
    if (!(await hasAdminSession())) {
        throw new Error('Unauthorized');
    }
}

/** For admin pages (server components): redirects to the login page when there is no valid session. */
export async function requireAdminPage(): Promise<void> {
    if (!(await hasAdminSession())) {
        redirect(ADMIN_LOGIN_PATH);
    }
}

/** Pages a successful login may send the admin back to. Anything else goes to /admin/stats. */
const POST_LOGIN_TARGETS = ['/admin/stats', '/seed'] as const;

export function safePostLoginPath(next: unknown): string {
    return typeof next === 'string' && (POST_LOGIN_TARGETS as readonly string[]).includes(next)
        ? next
        : '/admin/stats';
}
