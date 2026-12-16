// Shared by the scripts that email receipts outside the website
// (record-offline-payment.ts, send-missing-receipts.ts).
//
// The HTML is rendered with the project's own React and handed to Resend as plain
// HTML: resend's bundled renderer crashes on our template outside Next.js.
// Each send is claimed first (receiptSentAt set in a transaction), so two runs
// never email the same booking; if sending fails the claim is released.

import { createElement } from 'react';
import { render } from '@react-email/render';
import { Resend } from 'resend';
import type { Firestore } from 'firebase-admin/firestore';
import BookingReceipt from '../src/emails/BookingReceipt';
import { SECTIONS_COLLECTION } from '../src/lib/stationData';
import type { BookingRecord } from '../src/types/venue';

const BOOKINGS_COLLECTION = 'bookings';

export type ReceiptResult = { ok: true } | { ok: false; error: string };

let resend: Resend | null = null;
let venueNames: Map<string, string> | null = null;

async function names(db: Firestore): Promise<Map<string, string>> {
    if (!venueNames) {
        const snap = await db.collection(SECTIONS_COLLECTION).get();
        venueNames = new Map(snap.docs.map(d => [d.id, String(d.get('name') ?? d.id)]));
    }
    return venueNames;
}

function label(key: string, n: Map<string, string>): string {
    const [slug, id] = key.split('::');
    return `${n.get(slug) ?? slug} - Tent ${id}`;
}

export function describeError(e: unknown): string {
    if (e instanceof Error) return e.message;
    if (e && typeof e === 'object') return JSON.stringify(e);
    return String(e);
}

/** Builds the same email the website sends for this booking. */
export async function buildReceipt(db: Firestore, b: BookingRecord, notice?: string): Promise<{ subject: string; html: string }> {
    const n = await names(db);
    const extras = b.kind === 'extras';
    const html = await render(createElement(BookingReceipt, {
        customerName: b.name,
        bookingDetails: (b.bookedStations ?? []).map(k => label(k, n)),
        transactionRef: b.paymentReference,
        amount: b.amountPaid ?? b.amountExpected,
        date: new Date(b.confirmedAt ?? b.createdAt).toLocaleDateString('en-NG'),
        chairs: b.chairs,
        tables: b.tables,
        baseFee: b.fees.tents,
        logisticsFee: b.fees.logistics,
        cleaningFee: b.fees.cleaning ?? 0,
        tentName: b.tentName,
        kind: extras ? 'extras' : 'tents',
        linkedTents: (b.linkedStations ?? []).map(k => label(k, n)),
        notice,
    }));
    const base = extras ? `Chairs and Tables Order Confirmed - ${b.paymentReference}` : `Booking Confirmed - ${b.paymentReference}`;
    const subject = notice ? `Updated: ${base}` : base;
    return { subject, html };
}

/**
 * Claims, renders and sends the receipt of one paid booking.
 * `check` may refuse the booking (return a reason). Without `force`, a booking
 * whose receipt is already marked as sent is refused.
 */
export async function sendReceiptFor(
    db: Firestore,
    ref: string,
    opts: { force?: boolean; check?: (b: BookingRecord & Record<string, unknown>) => string | null; notice?: string } = {}
): Promise<ReceiptResult> {
    const docRef = db.collection(BOOKINGS_COLLECTION).doc(ref);
    const claimedAt = Date.now();
    let booking: BookingRecord;
    try {
        booking = await db.runTransaction(async tx => {
            const snap = await tx.get(docRef);
            if (!snap.exists) throw new Error(`No booking ${ref}`);
            const b = snap.data() as BookingRecord & Record<string, unknown>;
            if (b.status !== 'paid') throw new Error(`${ref} is ${b.status}, not paid`);
            if (b.kind === 'reserved') throw new Error(`${ref} is a reservation; nothing was paid`);
            const refused = opts.check?.(b);
            if (refused) throw new Error(refused);
            if (b.receiptSentAt && !opts.force) throw new Error(`${ref} already has a receipt marked as sent`);
            tx.update(docRef, { receiptSentAt: claimedAt, updatedAt: claimedAt });
            return b;
        });
    } catch (e) {
        return { ok: false, error: describeError(e) };
    }

    let failure: unknown = null;
    try {
        const key = process.env.RESEND_API_KEY;
        if (!key) throw new Error('RESEND_API_KEY is not set');
        resend ??= new Resend(key);
        const { subject, html } = await buildReceipt(db, booking, opts.notice);
        const { error } = await resend.emails.send({
            from: process.env.EMAIL_FROM || 'TESA Convocation <receipts@bookings.tesaui.org>',
            to: [booking.email],
            subject,
            html,
        });
        if (error) failure = error;
    } catch (e) {
        failure = e;
    }
    if (failure === null) return { ok: true };

    try {
        await db.runTransaction(async tx => {
            const snap = await tx.get(docRef);
            if (snap.get('receiptSentAt') === claimedAt) tx.update(docRef, { receiptSentAt: null, updatedAt: Date.now() });
        });
    } catch (e) {
        return { ok: false, error: `${describeError(failure)} (and the claim could not be released: ${describeError(e)})` };
    }
    return { ok: false, error: describeError(failure) };
}
