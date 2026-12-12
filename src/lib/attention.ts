// Payments that need an admin: Ercas took the money but the booking could not be
// completed automatically (bookings/{ref} with status 'needs_attention', set by
// planOutcome in src/lib/paymentLogic.ts).
//
// Pure functions, no Firestore: the server loads the records (src/lib/adminData.ts)
// and the admin dashboard renders the items.

// Imported by the admin dashboard (a client component), so no server-only imports
// here: src/lib/paymentLogic.ts pulls in node:crypto.
import type { BookingRecord } from '@/types/venue';

export type AttentionReason = 'stations_taken' | 'amount_mismatch' | 'unknown';

export interface AttentionItem {
    paymentReference: string;
    /** 'extras' for a chairs-and-tables order (no tent). */
    kind: 'tents' | 'extras';
    /** Chairs-and-tables order: the tents it goes to, as "Venue name, Tent 4". */
    linkedTents: string[];
    ercasTransactionRef: string | null;
    reason: AttentionReason;
    name: string;
    email: string;
    phone: string;
    matricNumber: string;
    department: string;
    tentName: string;
    amountExpected: number;
    amountPaid: number | null;
    currencyPaid: string | null;
    /** Tents this booking did get, as "Venue name, Tent 4". */
    bookedTents: string[];
    /** Tents paid for that went to someone else: the admin must assign replacements. */
    unassignedTents: string[];
    /** Every tent originally requested (for a short payment, all were released). */
    requestedTents: string[];
    chairs: number;
    tables: number;
    /** When the payment was confirmed (falls back to the last update). */
    at: number;
}

function tentLabel(key: string, venueNames: Record<string, string>): string {
    // `venueSlug::stationId`, as stored in BookingRecord.stations.
    const i = key.indexOf('::');
    if (i < 0) return key;
    const slug = key.slice(0, i);
    return `${venueNames[slug] ?? slug}, Tent ${key.slice(i + 2)}`;
}

function labels(keys: unknown, venueNames: Record<string, string>): string[] {
    return Array.isArray(keys) ? keys.filter((k): k is string => typeof k === 'string').map(k => tentLabel(k, venueNames)) : [];
}

export function toAttentionItem(booking: BookingRecord, venueNames: Record<string, string>): AttentionItem {
    const reason: AttentionReason =
        booking.needsAttentionReason === 'stations_taken' || booking.needsAttentionReason === 'amount_mismatch'
            ? booking.needsAttentionReason
            : 'unknown';
    return {
        paymentReference: booking.paymentReference,
        kind: booking.kind === 'extras' ? 'extras' : 'tents',
        linkedTents: labels(booking.linkedStations, venueNames),
        ercasTransactionRef: booking.ercasTransactionRef ?? null,
        reason,
        name: booking.name ?? '',
        email: booking.email ?? '',
        phone: booking.phone ?? '',
        matricNumber: booking.matricNumber ?? '',
        department: booking.department ?? '',
        tentName: booking.tentName ?? '',
        amountExpected: typeof booking.amountExpected === 'number' ? booking.amountExpected : 0,
        amountPaid: typeof booking.amountPaid === 'number' ? booking.amountPaid : null,
        currencyPaid: booking.currencyPaid ?? null,
        bookedTents: labels(booking.bookedStations, venueNames),
        unassignedTents: labels(booking.unassignedStations, venueNames),
        requestedTents: labels(booking.stations, venueNames),
        chairs: typeof booking.chairs === 'number' ? booking.chairs : 0,
        tables: typeof booking.tables === 'number' ? booking.tables : 0,
        at: booking.confirmedAt ?? booking.updatedAt ?? booking.createdAt ?? 0,
    };
}

/** Oldest first: the student who has waited longest is at the top. */
export function buildAttentionList(bookings: BookingRecord[], venueNames: Record<string, string>): AttentionItem[] {
    return bookings
        .filter(b => b && b.status === 'needs_attention')
        .map(b => toAttentionItem(b, venueNames))
        .sort((a, b) => a.at - b.at);
}

/** What the admin has to do, in one sentence. */
export function attentionAction(item: AttentionItem): string {
    switch (item.reason) {
        case 'stations_taken': {
            const n = item.unassignedTents.length;
            return `Paid in full, but ${n === 1 ? '1 tent was' : `${n} tents were`} taken by someone else. Assign ${n === 1 ? 'a replacement tent' : 'replacement tents'}, or refund.`;
        }
        case 'amount_mismatch':
            if (item.kind === 'extras') {
                return item.currencyPaid && item.currencyPaid !== 'NGN'
                    ? `Paid in ${item.currencyPaid} instead of NGN. The chairs and tables order was not placed: refund, or confirm the payment and place it by hand.`
                    : 'Paid less than the chairs and tables order cost. It was not placed: refund, or collect the balance and place it by hand.';
            }
            return item.currencyPaid && item.currencyPaid !== 'NGN'
                ? `Paid in ${item.currencyPaid} instead of NGN. No tent was booked: refund, or confirm the payment and book manually.`
                : 'Paid less than the booking cost. No tent was booked: refund, or collect the balance and book manually.';
        default:
            return 'Payment received but the booking could not be completed. Check this payment in the Ercas dashboard.';
    }
}
