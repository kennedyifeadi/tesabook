// Booking limit: one email address and one matric number may each hold at most
// MAX_TENTS_PER_PERSON tents in total, across every booking and every venue.
// The two are counted separately; a request is refused if either would go over.
//
// Pure logic, no Firestore: the caller passes in every venue's stations.

import type { Station } from '@/types/venue';
import { LOCK_TIMEOUT_MS } from '@/utils/constants';

export const MAX_TENTS_PER_PERSON = 3;

export function normalizeEmail(value: string): string {
    return value.trim().toLowerCase();
}

export function normalizeMatric(value: string): string {
    return value.trim().toUpperCase().replace(/\s+/g, '');
}

/**
 * Whether a station currently holds a tent for whoever is in its bookedBy.
 * Decided by status only: old data has bookedBy left on 'available' stations.
 */
export function isStationHeld(station: Station, now: number): boolean {
    switch (station.status) {
        case 'booked':
        case 'pending':
            return true;
        case 'locked':
            // A lock without a timestamp is never released by cleanup, so it still holds the tent.
            if (typeof station.lockedAt !== 'number') return true;
            return now - station.lockedAt <= LOCK_TIMEOUT_MS;
        default:
            return false;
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
    stationLists: Station[][],
    email: string,
    matricNumber: string,
    requested: number,
    now: number
): BookingLimitResult {
    const wantEmail = normalizeEmail(email);
    const wantMatric = normalizeMatric(matricNumber);

    let emailCount = 0;
    let matricCount = 0;

    for (const stations of stationLists) {
        for (const station of stations) {
            if (!isStationHeld(station, now) || !station.bookedBy) continue;
            const { email: heldEmail, matricNumber: heldMatric } = station.bookedBy;
            if (wantEmail && typeof heldEmail === 'string' && normalizeEmail(heldEmail) === wantEmail) {
                emailCount++;
            }
            if (wantMatric && typeof heldMatric === 'string' && normalizeMatric(heldMatric) === wantMatric) {
                matricCount++;
            }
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
