export type StationStatus = 'available' | 'locked' | 'pending' | 'booked';

/**
 * What `sections/{venue}.stations[]` stores. Anyone can read it (it drives the
 * live availability grid), so it must never carry personal or payment data.
 */
export interface PublicStation {
    id: string;
    status: StationStatus;
}

/**
 * Who holds a non-available station. Server-only: stored in
 * `stationHolds/{venue}.holds[stationId]`, which the Firestore rules deny to browsers.
 */
export interface StationHold {
    paymentReference: string;
    lockedAt?: number;
}

/** Personal details shown on the admin dashboard, built from `bookings/{paymentReference}`. */
export interface BookedBy {
    email: string;
    name: string;
    phone: string;
    matricNumber: string;
    tentName: string;
    department?: string;
    rentals?: {
        chairs: number;
        tables: number;
    };
    fees?: {
        base: number;
        logistics: number;
        rentalTotal: number;
    };
}

/**
 * A station as the server works with it: the public part joined with its hold
 * (src/lib/stationData.ts). `bookedBy` is only filled in for the admin dashboard.
 * In the browser only `id` and `status` exist.
 */
export interface Station extends PublicStation {
    lockedAt?: number;
    paymentReference?: string;
    bookedBy?: BookedBy;
}

export interface Venue {
    id?: string;
    slug?: string;
    name: string;
    capacity: number;
    stations?: Station[];
}

/**
 * Lifecycle of one payment attempt (Firestore `bookings/{paymentReference}`).
 * - pending: stations locked, waiting for Ercas.
 * - paid: Ercas confirmed the right amount; every station is booked.
 * - needs_attention: money was received but the booking could not be completed
 *   automatically (stations taken by someone else, or the amount/currency was wrong).
 *   An admin has to assign a tent or refund.
 * - failed: Ercas said the payment failed or was cancelled; stations released.
 * - expired: never confirmed within LOCK_TIMEOUT_MS; stations released.
 *   A late successful payment can still move failed/expired to paid or needs_attention.
 */
export type BookingStatus = 'pending' | 'paid' | 'needs_attention' | 'failed' | 'expired';

export interface BookingRecord {
    paymentReference: string;
    /** `venueSlug::stationId` for every tent in this booking. */
    stations: string[];
    email: string; // normalized
    matricNumber: string; // normalized
    name: string;
    phone: string;
    tentName: string;
    department: string;
    chairs: number;
    tables: number;
    fees: {
        tents: number;
        chairs: number;
        tables: number;
        logistics: number;
    };
    /** Worked out on the server at initiate time. */
    amountExpected: number;
    currency: 'NGN';
    status: BookingStatus;
    createdAt: number;
    updatedAt: number;
    /** Ercas `transactionReference` (ERCS|…) returned by initiate. */
    ercasTransactionRef: string | null;

    // Filled in once Ercas reports a payment.
    amountPaid?: number;
    currencyPaid?: string;
    ercasStatus?: string;
    paidAt?: string | null;
    channel?: string | null;
    confirmedAt?: number;
    confirmedVia?: 'callback' | 'webhook' | 'cleanup';
    /** Stations this booking actually holds as `booked`. */
    bookedStations?: string[];
    /** Paid for but taken by someone else after the lock expired: an admin must assign a tent. */
    unassignedStations?: string[];
    needsAttentionReason?: 'stations_taken' | 'amount_mismatch' | null;
    /** Set in the same transaction that confirms the payment; guards against duplicate emails. */
    receiptSentAt?: number | null;
    failureReason?: string;
    /** Set when scripts/migrate-private-station-data.ts rebuilt this record from old station data. */
    migratedAt?: number;
}
