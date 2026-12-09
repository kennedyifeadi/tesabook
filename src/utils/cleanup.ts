'use server';

import { expireStaleBookings } from '@/lib/paymentConfirm';

/**
 * Frees the stations of bookings that stayed `pending` past LOCK_TIMEOUT_MS.
 * Driven by the `bookings` records, not by station timestamps: it never touches
 * a booked station, or a station whose booking is paid or still in time.
 * Each booking is checked with Ercas one last time first, so a payment that
 * did go through is confirmed instead of released.
 */
export async function releaseExpiredLocks() {
    try {
        const { checked, expired } = await expireStaleBookings();
        return { success: true, checked, expired };
    } catch (error) {
        console.error("Error releasing locks:", error instanceof Error ? error.message : error);
        return { success: false };
    }
}
