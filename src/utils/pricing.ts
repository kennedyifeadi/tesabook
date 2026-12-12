/**
 * Single source of truth for TESA Induction booking prices (in Naira).
 *
 * Two kinds of order, each paid on its own:
 * - a tent booking: one tent, with optional chairs and tables. Each tent pays
 *   logistics and placement, and cleaning. Up to 3 tents a person, one per booking.
 * - a chairs-and-tables order: more chairs and tables later, tied to the matric
 *   number a tent was booked with. It pays only for the chairs and tables.
 */

export const TENT_PRICE = 8000;
export const CHAIR_PRICE_PER_DOZEN = 3500;
export const TABLE_PRICE = 3000;
/** Logistics and placement, charged per tent. */
export const LOGISTICS_FEE = 5000;
/** Cleaning, charged per tent. */
export const CLEANING_FEE = 1500;
/** Both per-tent fees together. */
export const TENT_FEES = LOGISTICS_FEE + CLEANING_FEE;

/** Tents in one booking: one at a time. */
export const TENTS_PER_BOOKING = 1;

export interface BookingItems {
    /** Number of tents in the booking. */
    tents: number;
    /** Dozens of chairs rented for the whole booking. */
    chairs?: number;
    /** Tables rented for the whole booking. */
    tables?: number;
}

/** Cost of the chairs and tables in one order. */
export function rentalTotal({ chairs = 0, tables = 0 }: Omit<BookingItems, 'tents'>): number {
    return chairs * CHAIR_PRICE_PER_DOZEN + tables * TABLE_PRICE;
}

/** Full amount for a tent booking: each tent with its fees, plus chairs and tables. */
export function bookingTotal({ tents, chairs = 0, tables = 0 }: BookingItems): number {
    if (tents <= 0) return 0;
    return tents * (TENT_PRICE + TENT_FEES) + rentalTotal({ chairs, tables });
}

/** Full amount for a chairs-and-tables order: only the chairs and tables. */
export function extrasOrderTotal({ chairs = 0, tables = 0 }: Omit<BookingItems, 'tents'>): number {
    return rentalTotal({ chairs, tables });
}
