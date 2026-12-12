// Payment decision logic for Ercas Pay bookings.
//
// Pure functions only: no Firestore, no fetch, no email. The I/O wrappers in
// src/lib/paymentConfirm.ts read the data, call these, and write the result.
// Tested by scripts/test-payment-logic.ts.
//
// Facts from the Ercas docs (https://docs.ercaspay.com, read 2026-12-09):
// - Verify: GET /payment/transaction/verify/{transactionRef}. responseBody has
//   status ("SUCCESSFUL" in the example), amount (naira), currency ("NGN"),
//   ercs_reference (= the transactionReference initiate returned), tx_reference
//   (the provider's own ref), paid_at, channel, metadata (a JSON string).
//   The example does NOT include our merchant paymentReference, so the booking is
//   tied to the payment through the ercs_reference we stored at initiate time,
//   plus paymentReference / metadata.paymentReference whenever Ercas sends them.
// - Status values documented: SUCCESSFUL, CANCELLED; responseCode can be
//   'success', 'failed' or 'pending'. Anything else is treated as "not decided yet".
// - Seen live (2026-12-12): an abandoned checkout comes back HTTP 200 with
//   requestSuccessful: false, responseCode "uncompleted" and status "UNCOMPLETED",
//   with the full transaction in responseBody.

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { BookedBy, BookingRecord, Station } from '@/types/venue';
import { LOCK_TIMEOUT_MS } from '@/utils/constants';

export const BOOKING_CURRENCY = 'NGN';

const SUCCESS_STATUSES = new Set(['SUCCESSFUL', 'SUCCESS']);
const FAILED_STATUSES = new Set(['FAILED', 'FAILURE', 'CANCELLED', 'CANCELED', 'DECLINED', 'EXPIRED', 'ABANDONED']);

// ---------------------------------------------------------------------------
// 1. Reading the Ercas verify response
// ---------------------------------------------------------------------------

export type VerifyOutcome =
    /** Ercas says paid, it is our payment, and the amount and currency are right. */
    | { kind: 'paid'; status: string; amount: number; currency: string; paidAt: string | null; channel: string | null }
    /** Ercas clearly says the payment failed or was cancelled. */
    | { kind: 'failed'; status: string }
    /** Not decided: still in progress, unknown status, Ercas or network error. Change nothing. */
    | { kind: 'pending'; reason: PendingReason; detail?: string }
    /** The response belongs to another payment. Change nothing. */
    | { kind: 'mismatch'; reason: string }
    /** Our payment succeeded, but for too little money or in the wrong currency. */
    | { kind: 'wrong_amount'; status: string; amount: number; currency: string; paidAt: string | null; channel: string | null; reason: string };

export type PendingReason =
    | 'network' // could not reach Ercas
    | 'ercas_error' // Ercas answered with an error or something unparseable
    | 'no_transaction_ref' // nothing safe to verify with
    | 'in_progress' // Ercas status not final (PENDING, unknown value, …)
    | 'already_settled'; // booking already settled: Ercas was not asked

export type VerifyCall =
    | { networkError: string }
    | { httpOk: boolean; httpStatus: number; body: unknown };

type BookingForVerify = Pick<BookingRecord, 'paymentReference' | 'ercasTransactionRef' | 'amountExpected' | 'currency'>;

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asNonEmptyString(value: unknown): string | null {
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function parseMetadata(value: unknown): Record<string, unknown> | null {
    if (typeof value === 'string') {
        try {
            return asRecord(JSON.parse(value));
        } catch {
            return null;
        }
    }
    return asRecord(value);
}

/**
 * Decide what an Ercas verify response means for one booking.
 * `queriedRef` is the transaction reference we asked Ercas about.
 */
export function interpretVerifyResponse(call: VerifyCall, booking: BookingForVerify, queriedRef: string): VerifyOutcome {
    if ('networkError' in call) {
        return { kind: 'pending', reason: 'network', detail: call.networkError };
    }

    const body = asRecord(call.body);
    const rb = asRecord(body?.responseBody);
    if (!call.httpOk || !body || !rb) {
        return { kind: 'pending', reason: 'ercas_error', detail: `HTTP ${call.httpStatus}` };
    }
    // Ercas answers an unpaid checkout with requestSuccessful: false AND the full
    // transaction (status "UNCOMPLETED"), so a false flag alone is not an error:
    // read the status. Only a response with no status at all counts as an error,
    // and only requestSuccessful: true can ever make a payment count as paid.
    const confirmedByErcas = body.requestSuccessful === true;
    const status = String(rb.status ?? rb.transactionStatus ?? rb.paymentStatus ?? '').trim().toUpperCase();
    if (!confirmedByErcas && !status) {
        return { kind: 'pending', reason: 'ercas_error', detail: `HTTP ${call.httpStatus}` };
    }

    // --- Is this response about our booking? ---
    const ours = booking.paymentReference;
    const stored = booking.ercasTransactionRef;
    const metadata = parseMetadata(rb.metadata);

    const merchantRefs = [rb.paymentReference, rb.payment_reference, metadata?.paymentReference]
        .map(asNonEmptyString)
        .filter((v): v is string => v !== null);
    const ercasRefs = [rb.ercs_reference, rb.transactionReference, rb.transaction_reference]
        .map(asNonEmptyString)
        .filter((v): v is string => v !== null);

    if (merchantRefs.some(r => r !== ours)) {
        return { kind: 'mismatch', reason: 'merchant payment reference does not match' };
    }
    if (stored && ercasRefs.some(r => r !== stored)) {
        return { kind: 'mismatch', reason: 'Ercas transaction reference does not match the one saved at initiate' };
    }

    const boundByMerchantRef = merchantRefs.length > 0; // all equal ours (checked above)
    const boundByErcasRef = !!stored && (ercasRefs.includes(stored) || (ercasRefs.length === 0 && queriedRef === stored));
    if (!boundByMerchantRef && !boundByErcasRef) {
        return { kind: 'mismatch', reason: 'payment cannot be tied to this booking' };
    }

    // --- What does Ercas say happened? ---
    if (FAILED_STATUSES.has(status)) {
        return { kind: 'failed', status };
    }
    if (!SUCCESS_STATUSES.has(status)) {
        // UNCOMPLETED, PENDING, …: the student may still pay, so nothing changes now.
        // Once LOCK_TIMEOUT_MS has passed, cleanup expires the booking and frees its tents.
        return { kind: 'pending', reason: 'in_progress', detail: status || 'no status' };
    }
    if (!confirmedByErcas) {
        // A "successful" status that Ercas itself doesn't vouch for: never book on it.
        return { kind: 'pending', reason: 'ercas_error', detail: `${status} without requestSuccessful` };
    }

    const amount = typeof rb.amount === 'number' ? rb.amount : Number(rb.amount);
    const currency = String(rb.currency ?? '').trim().toUpperCase();
    const paidAt = asNonEmptyString(rb.paid_at);
    const channel = asNonEmptyString(rb.channel);

    if (!Number.isFinite(amount) || amount < booking.amountExpected) {
        return {
            kind: 'wrong_amount', status, amount: Number.isFinite(amount) ? amount : 0, currency, paidAt, channel,
            reason: `paid ${rb.amount} but ${booking.amountExpected} was expected`,
        };
    }
    if (currency !== booking.currency) {
        return { kind: 'wrong_amount', status, amount, currency, paidAt, channel, reason: `currency ${currency || 'missing'} is not ${booking.currency}` };
    }

    return { kind: 'paid', status, amount, currency, paidAt, channel };
}

// ---------------------------------------------------------------------------
// 2. Turning an outcome into Firestore writes
// ---------------------------------------------------------------------------

export interface VenueState {
    name: string;
    stations: Station[];
}

export type EmailToSend = 'receipt' | 'needs_attention' | null;

export interface Plan {
    /** Fields to merge into bookings/{ref}; null = no booking write. */
    bookingUpdate: Partial<BookingRecord> | null;
    /** venueSlug → the whole new stations array, only for venues that change. */
    venueUpdates: Record<string, Station[]>;
    email: EmailToSend;
    /** The booking as it will be after the writes. */
    after: BookingRecord;
}

export function splitStationKey(key: string): { slug: string; stationId: string } {
    const i = key.indexOf('::');
    return { slug: key.slice(0, i), stationId: key.slice(i + 2) };
}

/**
 * The personal details the admin dashboard shows for a booked station. Built on
 * the server from bookings/{ref}; never stored on the public station.
 */
export function bookedByFromBooking(booking: BookingRecord): BookedBy {
    const perTent = booking.stations.length > 0 ? booking.fees.tents / booking.stations.length : 0;
    return {
        email: booking.email,
        name: booking.name,
        phone: booking.phone,
        matricNumber: booking.matricNumber,
        tentName: booking.tentName,
        department: booking.department,
        ...(booking.kind === 'reserved' ? { reserved: true } : {}),
        rentals: { chairs: booking.chairs, tables: booking.tables },
        fees: {
            base: perTent,
            logistics: booking.fees.logistics,
            cleaning: booking.fees.cleaning ?? 0,
            rentalTotal: booking.fees.chairs + booking.fees.tables,
            total: booking.amountExpected,
        },
    };
}

/** Money has been received for this booking and recorded. */
export function isSettled(booking: BookingRecord): boolean {
    return booking.status === 'paid' || (booking.status === 'needs_attention' && typeof booking.amountPaid === 'number');
}

function noChange(booking: BookingRecord): Plan {
    return { bookingUpdate: null, venueUpdates: {}, email: null, after: booking };
}

/**
 * Release the stations this booking still has *locked*. A booked station is
 * never touched, nor a station locked by another reference.
 */
function releaseLocked(booking: BookingRecord, venues: Record<string, VenueState | undefined>): Record<string, Station[]> {
    const updates: Record<string, Station[]> = {};
    const bySlug = groupBySlug(booking.stations);

    for (const [slug, ids] of Object.entries(bySlug)) {
        const venue = venues[slug];
        if (!venue) continue;
        let changed = false;
        const next = venue.stations.map(s => {
            if (ids.includes(s.id) && s.status === 'locked' && s.paymentReference === booking.paymentReference) {
                changed = true;
                return { id: s.id, status: 'available' } as Station;
            }
            return s;
        });
        if (changed) updates[slug] = next;
    }
    return updates;
}

function groupBySlug(keys: string[]): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const key of keys) {
        const { slug, stationId } = splitStationKey(key);
        (out[slug] ??= []).push(stationId);
    }
    return out;
}

/**
 * The confirm/fail decision, shared by the callback page, the webhook and cleanup.
 * Idempotent: running it again with the same input changes nothing and sends no
 * second email.
 */
export function planOutcome(
    booking: BookingRecord,
    venues: Record<string, VenueState | undefined>,
    outcome: VerifyOutcome,
    now: number,
    via: 'callback' | 'webhook' | 'cleanup'
): Plan {
    // Already settled: never downgrade. Only retry a receipt that did not go out.
    if (isSettled(booking)) {
        if (booking.receiptSentAt == null && !(booking.status === 'needs_attention' && booking.needsAttentionReason === 'amount_mismatch')) {
            const bookingUpdate = { receiptSentAt: now, updatedAt: now };
            return {
                bookingUpdate,
                venueUpdates: {},
                email: booking.status === 'paid' ? 'receipt' : 'needs_attention',
                after: { ...booking, ...bookingUpdate },
            };
        }
        return noChange(booking);
    }

    switch (outcome.kind) {
        case 'pending':
        case 'mismatch':
            return noChange(booking);

        case 'failed': {
            // Only a booking still waiting can fail. Expired/failed stay as they are.
            if (booking.status !== 'pending') return noChange(booking);
            const bookingUpdate: Partial<BookingRecord> = {
                status: 'failed', ercasStatus: outcome.status, failureReason: outcome.status, updatedAt: now,
            };
            return {
                bookingUpdate,
                venueUpdates: releaseLocked(booking, venues),
                email: null,
                after: { ...booking, ...bookingUpdate },
            };
        }

        case 'wrong_amount': {
            // Money arrived but not enough (or wrong currency): don't book, free the
            // tents, and flag it so an admin can refund or sort it out.
            const bookingUpdate: Partial<BookingRecord> = {
                status: 'needs_attention',
                needsAttentionReason: 'amount_mismatch',
                failureReason: outcome.reason,
                amountPaid: outcome.amount,
                currencyPaid: outcome.currency,
                ercasStatus: outcome.status,
                paidAt: outcome.paidAt,
                channel: outcome.channel,
                confirmedAt: now,
                confirmedVia: via,
                bookedStations: [],
                unassignedStations: [],
                updatedAt: now,
            };
            return {
                bookingUpdate,
                venueUpdates: releaseLocked(booking, venues),
                email: null,
                after: { ...booking, ...bookingUpdate },
            };
        }

        case 'paid': {
            const bySlug = groupBySlug(booking.stations);
            const venueUpdates: Record<string, Station[]> = {};
            const booked: string[] = [];
            const taken: string[] = [];

            for (const [slug, ids] of Object.entries(bySlug)) {
                const venue = venues[slug];
                if (!venue) {
                    taken.push(...ids.map(id => `${slug}::${id}`));
                    continue;
                }
                let changed = false;
                const next = venue.stations.map(s => {
                    if (!ids.includes(s.id)) return s;
                    const ours = s.paymentReference === booking.paymentReference;
                    if (ours && s.status === 'booked') {
                        booked.push(`${slug}::${s.id}`);
                        return s;
                    }
                    if ((ours && s.status === 'locked') || s.status === 'available') {
                        // Still ours, or released by cleanup and still free: book it.
                        changed = true;
                        booked.push(`${slug}::${s.id}`);
                        const station: Station = { id: s.id, status: 'booked', paymentReference: booking.paymentReference };
                        if (typeof s.lockedAt === 'number') station.lockedAt = s.lockedAt;
                        return station;
                    }
                    return s; // someone else holds it
                });
                for (const id of ids) {
                    const key = `${slug}::${id}`;
                    if (!booked.includes(key)) taken.push(key);
                }
                if (changed) venueUpdates[slug] = next;
            }

            const allBooked = taken.length === 0;
            const bookingUpdate: Partial<BookingRecord> = {
                status: allBooked ? 'paid' : 'needs_attention',
                needsAttentionReason: allBooked ? null : 'stations_taken',
                amountPaid: outcome.amount,
                currencyPaid: outcome.currency,
                ercasStatus: outcome.status,
                paidAt: outcome.paidAt,
                channel: outcome.channel,
                confirmedAt: now,
                confirmedVia: via,
                bookedStations: booked,
                unassignedStations: taken,
                receiptSentAt: now,
                updatedAt: now,
            };
            return {
                bookingUpdate,
                venueUpdates,
                email: allBooked ? 'receipt' : 'needs_attention',
                after: { ...booking, ...bookingUpdate },
            };
        }
    }
}

/** Cleanup: give up on a booking that was never paid within LOCK_TIMEOUT_MS. */
export function planExpire(booking: BookingRecord, venues: Record<string, VenueState | undefined>, now: number): Plan {
    if (booking.status !== 'pending' || now - booking.createdAt <= LOCK_TIMEOUT_MS) return noChange(booking);
    const bookingUpdate: Partial<BookingRecord> = { status: 'expired', updatedAt: now };
    return {
        bookingUpdate,
        venueUpdates: releaseLocked(booking, venues),
        email: null,
        after: { ...booking, ...bookingUpdate },
    };
}

// ---------------------------------------------------------------------------
// 3. Input validation for initiateBooking
// ---------------------------------------------------------------------------

export const MAX_EXTRAS = 20;

/** Whole number 0..MAX_EXTRAS, or null if the input is anything else. */
export function parseExtraCount(raw: unknown): number | null {
    const text = String(raw ?? '').trim();
    if (text === '') return 0;
    if (!/^\d+$/.test(text)) return null;
    const n = Number(text);
    return n <= MAX_EXTRAS ? n : null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isSaneEmail(email: string): boolean {
    return email.length <= 254 && EMAIL_RE.test(email);
}

/** Keeps a leading + and digits; valid if 10–15 digits remain. Returns null if invalid. */
export function normalizePhone(raw: string): string | null {
    const trimmed = raw.trim();
    if (!/^\+?[\d\s\-()]+$/.test(trimmed)) return null;
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) return null;
    return (trimmed.startsWith('+') ? '+' : '') + digits;
}

export const PAYMENT_REFERENCE_RE = /^TESA-\d{10,16}-\d{1,6}$/;

// ---------------------------------------------------------------------------
// 4. Webhook signature
// ---------------------------------------------------------------------------

/**
 * The Ercas docs say only that webhooks carry a `signature` header holding an
 * "HMAC"; they name neither the algorithm nor the key. We accept HMAC-SHA512 of
 * the raw body (the scheme Nigerian gateways such as Paystack use), hex or
 * base64, keyed with the given secret. UNCONFIRMED: check against a real Ercas
 * webhook. A wrong guess only means webhooks get refused (401); the callback page
 * and cleanup still confirm payments, and a webhook never confirms anything by
 * itself anyway (the transaction is always re-verified through the Ercas API).
 */
export function isValidWebhookSignature(rawBody: string, header: string | null, secret: string): boolean {
    if (!header || !secret) return false;
    const given = header.trim();
    const mac = createHmac('sha512', secret).update(rawBody, 'utf8').digest();
    return safeEqual(given.toLowerCase(), mac.toString('hex')) || safeEqual(given, mac.toString('base64'));
}

function safeEqual(a: string, b: string): boolean {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
}
