import type { Station, Venue } from '@/types/venue';
import { LOGISTICS_FEE, TENT_PRICE, bookingTotal, rentalTotal } from '@/utils/pricing';

/** One tent (station) inside a booking, with the venue it belongs to. */
export interface BookedTent {
    venueKey: string;
    venueName: string;
    station: Station;
}

/**
 * One booking = every booked station that shares a payment reference.
 *
 * Rentals and fees are copied onto every station of a multi-tent booking, so they
 * are read once per booking here. `fees.base` is ignored on purpose: older records
 * saved it as 0, so tent fees are always derived from the number of tents.
 */
export interface Booking {
    key: string;
    paymentReference?: string;
    bookedBy: NonNullable<Station['bookedBy']>;
    tents: BookedTent[];
    chairs: number;
    tables: number;
    tentTotal: number;
    rentalTotal: number;
    logisticsFee: number;
    total: number;
    bookedAt?: number;
}

export interface BookingTotals {
    bookings: number;
    tents: number;
    chairs: number;
    tables: number;
    revenue: number;
}

export const venueKeyOf = (venue: Venue) => venue.id || venue.slug || venue.name;

export const tentKeyOf = (venueKey: string, stationId: string) => `${venueKey}::${stationId}`;

/** Groups booked stations into bookings by payment reference, in first-seen order. */
export function groupBookings(venues: Venue[]): Booking[] {
    const groups = new Map<string, { paymentReference?: string; tents: BookedTent[] }>();

    for (const venue of venues) {
        const venueKey = venueKeyOf(venue);
        for (const station of venue.stations || []) {
            if (station.status !== 'booked' || !station.bookedBy) continue;

            // A station without a reference can't be matched to others: treat it as its own booking.
            const key = station.paymentReference || `no-ref::${tentKeyOf(venueKey, station.id)}`;
            const group = groups.get(key) ?? { paymentReference: station.paymentReference, tents: [] };
            group.tents.push({ venueKey, venueName: venue.name, station });
            groups.set(key, group);
        }
    }

    return Array.from(groups, ([key, { paymentReference, tents }]) => {
        const first = tents[0].station;
        const rentals = tents.find(t => t.station.bookedBy?.rentals)?.station.bookedBy?.rentals;
        const chairs = rentals?.chairs || 0;
        const tables = rentals?.tables || 0;
        const lockedTimes = tents.map(t => t.station.lockedAt).filter((t): t is number => !!t);

        return {
            key,
            paymentReference,
            bookedBy: first.bookedBy!,
            tents,
            chairs,
            tables,
            tentTotal: tents.length * TENT_PRICE,
            rentalTotal: rentalTotal({ chairs, tables }),
            logisticsFee: LOGISTICS_FEE,
            total: bookingTotal({ tents: tents.length, chairs, tables }),
            bookedAt: lockedTimes.length ? Math.min(...lockedTimes) : undefined,
        };
    });
}

export function summarizeBookings(bookings: Booking[]): BookingTotals {
    return bookings.reduce<BookingTotals>(
        (acc, b) => ({
            bookings: acc.bookings + 1,
            tents: acc.tents + b.tents.length,
            chairs: acc.chairs + b.chairs,
            tables: acc.tables + b.tables,
            revenue: acc.revenue + b.total,
        }),
        { bookings: 0, tents: 0, chairs: 0, tables: 0, revenue: 0 }
    );
}

/**
 * Formats one CSV cell: doubles inner quotes, wraps in quotes, and prefixes values
 * that a spreadsheet would run as a formula (=, +, -, @, tab, CR) with an apostrophe.
 * Finite numbers are written bare so spreadsheets keep them numeric.
 */
export function csvCell(value: string | number | null | undefined): string {
    if (value === null || value === undefined) return '';
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);

    let text = String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
}

export const CSV_HEADERS = [
    'Venue Name',
    'Tent ID',
    'Preferred Tent Name',
    'Student Name',
    'Matric Number',
    'Phone',
    'Email',
    'Ercas Ref',
    'Tents in Booking',
    'Tent Fee',
    'Chairs (dozens)',
    'Tables',
    'Rental Total',
    'Logistics Fee',
    'Booking Total',
    'Date Booked',
];

/**
 * Builds the bookings CSV: one row per tent. Chairs, tables, rental total, logistics
 * and booking total appear only on the first row of each booking, so summing
 * "Booking Total" (or "Tent Fee" + "Rental Total" + "Logistics Fee") gives the real revenue.
 * Starts with a UTF-8 BOM so Excel shows ₦ and other non-ASCII text correctly.
 */
export function buildBookingsCsv(bookings: Booking[], formatDate: (ts?: number) => string): string {
    const lines = [CSV_HEADERS.map(csvCell).join(',')];

    for (const booking of bookings) {
        booking.tents.forEach((tent, index) => {
            const isFirst = index === 0;
            const bookedBy = tent.station.bookedBy ?? booking.bookedBy;
            const row: (string | number | undefined)[] = [
                tent.venueName,
                tent.station.id,
                bookedBy.tentName,
                bookedBy.name,
                bookedBy.matricNumber,
                bookedBy.phone,
                bookedBy.email,
                booking.paymentReference,
                booking.tents.length,
                TENT_PRICE,
                isFirst ? booking.chairs : undefined,
                isFirst ? booking.tables : undefined,
                isFirst ? booking.rentalTotal : undefined,
                isFirst ? booking.logisticsFee : undefined,
                isFirst ? booking.total : undefined,
                formatDate(tent.station.lockedAt ?? booking.bookedAt),
            ];
            lines.push(row.map(csvCell).join(','));
        });
    }

    return '﻿' + lines.join('\r\n') + '\r\n';
}
