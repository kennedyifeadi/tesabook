// Scheduled cleanup: settles bookings still pending after LOCK_TIMEOUT_MS
// (asks Ercas one last time, then confirms, fails or releases the tents).
//
// Vercel Cron calls this with "Authorization: Bearer <CRON_SECRET>" once
// CRON_SECRET is set in the project's environment variables. Without that
// variable the route refuses every call. The home page also triggers the same
// cleanup when it loads, so this is a backstop, not the only trigger.

import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { expireStaleBookings } from '@/lib/paymentConfirm';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function authorized(header: string | null): boolean {
    const secret = process.env.CRON_SECRET;
    if (!secret || secret.length < 16 || !header) return false;
    const given = Buffer.from(header);
    const expected = Buffer.from(`Bearer ${secret}`);
    return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET(request: Request) {
    if (!authorized(request.headers.get('authorization'))) {
        return NextResponse.json({ ok: false }, { status: 401 });
    }
    try {
        const { checked, expired } = await expireStaleBookings();
        return NextResponse.json({ ok: true, checked, expired });
    } catch (e) {
        console.error('Scheduled cleanup failed:', e instanceof Error ? e.message : e);
        return NextResponse.json({ ok: false }, { status: 500 });
    }
}
