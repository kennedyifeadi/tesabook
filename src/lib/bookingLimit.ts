// Booking limit: one email address and one matric number may each hold at most
// MAX_TENTS_PER_PERSON tents in total, across every booking and every venue.
// The two are counted separately; a request is refused if either would go over.
//
// Pure logic, no Firestore: the caller passes in the person's `bookings` records
// (in initiateBooking: the ones matching the email plus the ones matching the
// matric number, read in the same transaction that locks the new tents).

import type { BookingRecord } from '@/types/venue';
import { LOCK_TIMEOUT_MS } from '@/utils/constants';

export const MAX_TENTS_PER_PERSON = 3;

export function normalizeEmail(value: string): string {
    return value.trim().toLowerCase();
}

export function normalizeMatric(value: string): string {
    return value.trim().toUpperCase().replace(/\s+/g, '');
}

export type LimitBooking = Pick<
    BookingRecord,
    'paymentReference' | 'email' | 'matricNumber' | 'status' | 'stations' | 'bookedStations' | 'createdAt'
>;

/**
 * How many tents a booking holds right now.
 * - paid / needs_attention: the stations it actually got booked.
 * - pending: every requested tent while the lock is live (within LOCK_TIMEOUT_MS);
 *   none once it has run out, even before cleanup releases it.
 * - failed / expired: none.
 */
export function tentsHeld(booking: LimitBooking, now: number): number {
    const requested = Array.isArray(booking.stations) ? booking.stations.length : 0;
    switch (booking.status) {
        case 'paid':
            return Array.isArray(booking.bookedStations) ? booking.bookedStations.length : requested;
        case 'needs_attention':
            return Array.isArray(booking.bookedStations) ? booking.bookedStations.length : 0;
        case 'pending':
            // A hold without a usable timestamp is never released by cleanup, so it still counts.
            if (typeof booking.createdAt !== 'number') return requested;
            return now - booking.createdAt <= LOCK_TIMEOUT_MS ? requested : 0;
        default:
            return 0;
    }
}

export interface BookingLimitResult {
    emailCount: number;
    matricCount: number;
    allowed: boolean;
    /** Why the request was refused; empty when allowed. */
    message: string;
}

export function checkBookingLimit(
    bookings: LimitBooking[],
    email: string,
    matricNumber: string,
    requested: number,
    now: number
): BookingLimitResult {
    const wantEmail = normalizeEmail(email);
    const wantMatric = normalizeMatric(matricNumber);

    let emailCount = 0;
    let matricCount = 0;

    // A booking can match both the email and the matric query: count it once per identifier.
    const seen = new Set<string>();
    for (const booking of bookings) {
        if (seen.has(booking.paymentReference)) continue;
        seen.add(booking.paymentReference);

        const held = tentsHeld(booking, now);
        if (held === 0) continue;
        if (wantEmail && typeof booking.email === 'string' && normalizeEmail(booking.email) === wantEmail) {
            emailCount += held;
        }
        if (wantMatric && typeof booking.matricNumber === 'string' && normalizeMatric(booking.matricNumber) === wantMatric) {
            matricCount += held;
        }
    }

    const emailOver = emailCount + requested > MAX_TENTS_PER_PERSON;
    const matricOver = matricCount + requested > MAX_TENTS_PER_PERSON;
    const allowed = !emailOver && !matricOver;

    return { emailCount, matricCount, allowed, message: allowed ? '' : limitMessage(emailCount, matricCount) };
}

function limitMessage(emailCount: number, matricCount: number): string {
    // Whichever identifier holds more tents is the one that hits the limit.
    const held = Math.max(emailCount, matricCount);
    if (held === 0) {
        return `You can book at most ${MAX_TENTS_PER_PERSON} tents.`;
    }

    const who =
        emailCount === matricCount
            ? 'This email address and matric number already hold'
            : emailCount > matricCount
                ? 'This email address already holds'
                : 'This matric number already holds';

    const left = MAX_TENTS_PER_PERSON - held;
    const tail =
        left > 0
            ? `so you can book ${left} more.`
            : 'so no more tents can be booked.';

    return `${who} ${held} of ${MAX_TENTS_PER_PERSON} allowed tents, ${tail}`;
}
