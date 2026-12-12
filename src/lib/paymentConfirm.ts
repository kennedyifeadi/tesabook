// Server-side I/O for Ercas payments: talks to Ercas, runs the Firestore
// transactions and sends the emails. The decisions live in ./paymentLogic.ts.
//
// Deliberately NOT a 'use server' file: everything exported from one of those
// becomes a public endpoint. Call these from server actions and route handlers.
// Firestore access goes through the Admin SDK (src/lib/firebaseAdmin.ts).

import 'server-only';
import { adminDb } from '@/lib/firebaseAdmin';
import { readVenuesInTx, writeVenueInTx } from '@/lib/venueStore';
import type { BookingRecord } from '@/types/venue';
import { sendNeedsAttentionNotice, sendReceipt } from '@/lib/email';
import { LOCK_TIMEOUT_MS } from '@/utils/constants';
import {
    interpretVerifyResponse,
    planExpire,
    planOutcome,
    splitStationKey,
    type Plan,
    type VenueState,
    type VerifyCall,
    type VerifyOutcome,
} from '@/lib/paymentLogic';

export const BOOKINGS_COLLECTION = 'bookings';

const ERCAS_REF_RE = /^[A-Za-z0-9|_-]{6,80}$/;

export function isPlausibleErcasRef(value: unknown): value is string {
    return typeof value === 'string' && ERCAS_REF_RE.test(value);
}

/** What the callback page (and our logs) need to know. */
export interface PaymentStatusView {
    found: boolean;
    status: BookingRecord['status'] | 'not_found';
    paymentReference: string;
    amountPaid?: number;
    stations: string[]; // display labels
    unassignedStations: string[];
    /** Why nothing was decided yet, when status is pending. */
    pendingReason?: string;
    /** 'extras' for a chairs-and-tables order; tents otherwise. */
    kind?: 'tents' | 'extras';
    /** Chairs-and-tables order: what was ordered, and the tents it goes to. */
    chairs?: number;
    tables?: number;
    linkedTents?: string[];
}

// ---------------------------------------------------------------------------
// Ercas
// ---------------------------------------------------------------------------

export async function ercasVerify(transactionRef: string): Promise<VerifyCall> {
    const base = process.env.NEXT_PUBLIC_ERCAS_BASE_URL;
    const key = process.env.ERCAS_SECRET_KEY;
    if (!base || !key) return { networkError: 'Ercas is not configured' };

    try {
        const res = await fetch(`${base}/payment/transaction/verify/${transactionRef}`, {
            method: 'GET',
            headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', 'Content-Type': 'application/json' },
            cache: 'no-store',
            signal: AbortSignal.timeout(15_000),
        });
        const text = await res.text();
        let body: unknown = null;
        try {
            body = JSON.parse(text);
        } catch {
            body = null;
        }
        return { httpOk: res.ok, httpStatus: res.status, body };
    } catch (e) {
        return { networkError: e instanceof Error ? e.message : String(e) };
    }
}

// ---------------------------------------------------------------------------
// Firestore
// ---------------------------------------------------------------------------

function slugsOf(booking: BookingRecord): string[] {
    // A chairs-and-tables order holds no tents; its linked tents' venues are read only for their names.
    const keys = [...booking.stations, ...(booking.linkedStations ?? [])];
    return Array.from(new Set(keys.map(k => splitStationKey(k).slug)));
}

type Planner = (booking: BookingRecord, venues: Record<string, VenueState | undefined>, now: number) => Plan;

/**
 * Read the booking and its venues, plan, write: all in one transaction, so two
 * runs at once (callback + webhook, or cleanup) can't undo each other.
 * Returns the plan, or null if the booking does not exist.
 */
async function applyInTransaction(paymentReference: string, planner: Planner): Promise<{ plan: Plan; venueNames: Record<string, string> } | null> {
    const db = adminDb();
    const bookingRef = db.collection(BOOKINGS_COLLECTION).doc(paymentReference);

    return db.runTransaction(async tx => {
        const snap = await tx.get(bookingRef);
        if (!snap.exists) return null;
        const booking = snap.data() as BookingRecord;

        // All reads before any write.
        const venues: Record<string, VenueState | undefined> = await readVenuesInTx(db, tx, slugsOf(booking));
        const venueNames: Record<string, string> = {};
        for (const [slug, venue] of Object.entries(venues)) {
            if (venue) venueNames[slug] = venue.name;
        }

        const plan = planner(booking, venues, Date.now());

        for (const [slug, stations] of Object.entries(plan.venueUpdates)) {
            writeVenueInTx(db, tx, slug, stations);
        }
        if (plan.bookingUpdate) {
            tx.update(bookingRef, plan.bookingUpdate);
        }
        return { plan, venueNames };
    });
}

function stationLabel(key: string, venueNames: Record<string, string>): string {
    const { slug, stationId } = splitStationKey(key);
    return `${venueNames[slug] || slug} - Tent ${stationId}`;
}

function toView(booking: BookingRecord, venueNames: Record<string, string>, pendingReason?: string): PaymentStatusView {
    // While pending, show what was requested; once settled, what is actually held.
    const bookedKeys = booking.status === 'pending' ? booking.stations : booking.bookedStations || [];
    return {
        found: true,
        status: booking.status,
        paymentReference: booking.paymentReference,
        amountPaid: booking.amountPaid,
        stations: bookedKeys.map(k => stationLabel(k, venueNames)),
        unassignedStations: (booking.unassignedStations || []).map(k => stationLabel(k, venueNames)),
        ...(pendingReason ? { pendingReason } : {}),
        ...(booking.kind === 'extras'
            ? {
                kind: 'extras' as const,
                chairs: booking.chairs,
                tables: booking.tables,
                linkedTents: (booking.linkedStations ?? []).map(k => stationLabel(k, venueNames)),
            }
            : { kind: 'tents' as const }),
    };
}

/** Send the email the plan asked for. If it fails, release the guard so a later run retries. */
async function sendPlannedEmail(plan: Plan, venueNames: Record<string, string>): Promise<void> {
    if (!plan.email) return;
    const b = plan.after;
    const claimedAt = b.receiptSentAt;

    let ok = false;
    if (plan.email === 'receipt') {
        const res = await sendReceipt({
            email: b.email,
            name: b.name,
            bookingDetails: (b.bookedStations || []).map(k => stationLabel(k, venueNames)),
            transactionRef: b.paymentReference,
            amount: b.amountPaid ?? b.amountExpected,
            date: new Date(b.confirmedAt ?? Date.now()).toLocaleDateString('en-NG'),
            chairs: b.chairs,
            tables: b.tables,
            baseFee: b.fees.tents,
            logisticsFee: b.fees.logistics,
            cleaningFee: b.fees.cleaning ?? 0,
            tentName: b.tentName,
            kind: b.kind === 'extras' ? 'extras' : 'tents',
            linkedTents: (b.linkedStations ?? []).map(k => stationLabel(k, venueNames)),
        });
        ok = !!res?.success;
    } else {
        const res = await sendNeedsAttentionNotice({
            email: b.email,
            name: b.name,
            transactionRef: b.paymentReference,
            amount: b.amountPaid ?? b.amountExpected,
            tentName: b.tentName,
            bookedStations: (b.bookedStations || []).map(k => stationLabel(k, venueNames)),
            unassignedCount: (b.unassignedStations || []).length,
        });
        ok = !!res?.success;
    }

    if (!ok) {
        // Clear the guard only if nobody else has claimed it since.
        try {
            const db = adminDb();
            await db.runTransaction(async tx => {
                const ref = db.collection(BOOKINGS_COLLECTION).doc(b.paymentReference);
                const snap = await tx.get(ref);
                if (snap.exists && (snap.data() as BookingRecord).receiptSentAt === claimedAt) {
                    tx.update(ref, { receiptSentAt: null, updatedAt: Date.now() });
                }
            });
        } catch (e) {
            console.error('Could not reset receipt guard for', b.paymentReference, e instanceof Error ? e.message : e);
        }
    }
}

// ---------------------------------------------------------------------------
// Public entry points
// ---------------------------------------------------------------------------

/**
 * Check one booking with Ercas and record the result. Safe to call any number of
 * times, from the callback page, the webhook or cleanup.
 *
 * `hintTransactionRef` (from the redirect URL or webhook body) is used only if the
 * booking has no Ercas reference saved; even then the payment must prove it is
 * ours through its merchant paymentReference.
 */
export async function confirmPayment(
    paymentReference: string,
    via: 'callback' | 'webhook' | 'cleanup',
    hintTransactionRef?: string | null
): Promise<PaymentStatusView> {
    const snap = await adminDb().collection(BOOKINGS_COLLECTION).doc(paymentReference).get();
    if (!snap.exists) {
        return { found: false, status: 'not_found', paymentReference, stations: [], unassignedStations: [] };
    }
    const booking = snap.data() as BookingRecord;

    let outcome: VerifyOutcome;
    if (booking.status === 'paid' || (booking.status === 'needs_attention' && typeof booking.amountPaid === 'number')) {
        outcome = { kind: 'pending', reason: 'already_settled' };
    } else {
        const queried = booking.ercasTransactionRef || (isPlausibleErcasRef(hintTransactionRef) ? hintTransactionRef : null);
        if (!queried) {
            outcome = { kind: 'pending', reason: 'no_transaction_ref' };
        } else {
            outcome = interpretVerifyResponse(await ercasVerify(queried), booking, queried);
        }
    }

    if (outcome.kind === 'mismatch') {
        console.warn(`Ercas verify mismatch for ${paymentReference}: ${outcome.reason}`);
    } else if (outcome.kind === 'pending' && (outcome.reason === 'network' || outcome.reason === 'ercas_error')) {
        console.error(`Ercas verify error for ${paymentReference}: ${outcome.reason} ${outcome.detail ?? ''}`);
    } else if (outcome.kind === 'wrong_amount') {
        console.error(`Ercas payment for ${paymentReference} needs attention: ${outcome.reason}`);
    }

    const result = await applyInTransaction(paymentReference, (b, venues, now) => planOutcome(b, venues, outcome, now, via));
    if (!result) {
        return { found: false, status: 'not_found', paymentReference, stations: [], unassignedStations: [] };
    }

    await sendPlannedEmail(result.plan, result.venueNames);

    const pendingReason = outcome.kind === 'pending' || outcome.kind === 'mismatch' ? outcome.reason : undefined;
    return toView(result.plan.after, result.venueNames, result.plan.after.status === 'pending' ? pendingReason : undefined);
}

/** Mark a booking failed and release its locks (e.g. Ercas initiate failed). */
export async function failBooking(paymentReference: string, reason: string): Promise<void> {
    await applyInTransaction(paymentReference, (b, venues, now) =>
        planOutcome(b, venues, { kind: 'failed', status: reason }, now, 'callback')
    );
}

const MAX_EXPIRIES_PER_RUN = 10;

/**
 * Settle bookings still pending after LOCK_TIMEOUT_MS: ask Ercas one last time,
 * then confirm, fail, or expire (release their locked stations). Booked
 * stations and other bookings' stations are never touched.
 */
export async function expireStaleBookings(): Promise<{ checked: number; expired: number }> {
    const now = Date.now();
    const pending = await adminDb().collection(BOOKINGS_COLLECTION).where('status', '==', 'pending').get();
    const stale = pending.docs
        .map(d => d.data() as BookingRecord)
        .filter(b => now - b.createdAt > LOCK_TIMEOUT_MS)
        .slice(0, MAX_EXPIRIES_PER_RUN);

    let expired = 0;
    for (const booking of stale) {
        try {
            if (booking.ercasTransactionRef) {
                const view = await confirmPayment(booking.paymentReference, 'cleanup');
                if (view.status !== 'pending') continue; // paid, failed, needs attention: settled
                // Couldn't reach Ercas: try again on a later run rather than freeing a maybe-paid tent.
                if (view.pendingReason === 'network' || view.pendingReason === 'ercas_error') continue;
            }
            const result = await applyInTransaction(booking.paymentReference, (b, venues, t) => planExpire(b, venues, t));
            if (result?.plan.bookingUpdate) expired++;
        } catch (e) {
            console.error('Cleanup failed for', booking.paymentReference, e instanceof Error ? e.message : e);
        }
    }
    return { checked: stale.length, expired };
}
