/**
 * Single source of truth for TESA Induction booking prices (in Naira).
 *
 * One booking (one payment reference) covers 1-3 tents. Chairs and tables
 * are rented once per booking, and the logistics fee is charged once per booking.
 */

export const TENT_PRICE = 8000;
export const CHAIR_PRICE_PER_DOZEN = 3500;
export const TABLE_PRICE = 3000;
/** Logistics and cleaning, charged once per booking. */
export const LOGISTICS_FEE = 5500;

export interface BookingItems {
    /** Number of tents in the booking. */
    tents: number;
    /** Dozens of chairs rented for the whole booking. */
    chairs?: number;
    /** Tables rented for the whole booking. */
    tables?: number;
}

/** Cost of the chairs and tables rented for one booking. */
export function rentalTotal({ chairs = 0, tables = 0 }: Omit<BookingItems, 'tents'>): number {
    return chairs * CHAIR_PRICE_PER_DOZEN + tables * TABLE_PRICE;
}

/** Full amount for one booking: tents + rentals once + logistics once. */
export function bookingTotal({ tents, chairs = 0, tables = 0 }: BookingItems): number {
    if (tents <= 0) return 0;
    return tents * TENT_PRICE + rentalTotal({ chairs, tables }) + LOGISTICS_FEE;
}
