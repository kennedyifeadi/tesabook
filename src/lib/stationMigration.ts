// One-off migration: move personal and payment data off the public
// `sections/{venue}.stations[]` (see ./stationData.ts for the target layout).
// Pure planning only; scripts/migrate-private-station-data.ts does the I/O.
//
// For each station that is not available:
// - its paymentReference/lockedAt move to `stationHolds/{venue}`;
// - if it carried `bookedBy` and no `bookings/{ref}` record exists, one is created
//   from it, so no booking is lost (a station without a reference gets
//   `LEGACY-{venue}-{id}`);
// Every station is then rewritten as `{ id, status }`. Leftover data on
// available stations is simply dropped (it no longer belonged to anyone).

import type { BookedBy, BookingRecord, PublicStation, StationStatus } from '@/types/venue';
import { normalizeEmail, normalizeMatric } from '@/lib/bookingLimit';
import { CHAIR_PRICE_PER_DOZEN, LOGISTICS_FEE, TABLE_PRICE, TENT_PRICE } from '@/utils/pricing';
import { hasPrivateFields, type HoldMap } from '@/lib/stationData';

/** A station as it may be stored today, before the migration. */
export interface RawStation {
    id: string | number;
    status: StationStatus;
    lockedAt?: unknown;
    paymentReference?: unknown;
    bookedBy?: unknown;
    [other: string]: unknown;
}

export interface VenueMigrationPlan {
    /** True if anything would be written for this venue. */
    changed: boolean;
    stations: PublicStation[];
    holds: HoldMap;
    /** bookings/{paymentReference} records to create. */
    newBookings: BookingRecord[];
    /** Station ids that carried private fields (and will lose them). */
    strippedStationIds: string[];
    /** Why a station needs a human look; the plan still keeps its hold. */
    warnings: string[];
}

function str(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function num(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

/**
 * @param existingBookingRefs paymentReferences that already have a bookings/{ref} record.
 */
export function planVenueMigration(
    slug: string,
    rawStations: RawStation[],
    existingHolds: HoldMap | undefined,
    existingBookingRefs: Set<string>,
    now: number
): VenueMigrationPlan {
    const holds: HoldMap = { ...(existingHolds || {}) };
    const strippedStationIds: string[] = [];
    const warnings: string[] = [];
    const legacy = new Map<string, { bookedBy: BookedBy; keys: string[]; booked: string[]; lockedAt: number[] }>();

    const stations: PublicStation[] = rawStations.map(raw => {
        const id = String(raw.id);
        if (hasPrivateFields(raw)) strippedStationIds.push(id);

        if (raw.status === 'available') {
            delete holds[id];
            return { id, status: raw.status };
        }

        const lockedAt = typeof raw.lockedAt === 'number' ? raw.lockedAt : undefined;
        const bookedBy = raw.bookedBy && typeof raw.bookedBy === 'object' ? (raw.bookedBy as BookedBy) : undefined;
        let ref = str(raw.paymentReference) || holds[id]?.paymentReference || '';
        if (!ref && bookedBy) ref = `LEGACY-${slug}-${id}`;

        if (!ref) {
            warnings.push(`${slug}::${id} is ${raw.status} but has no payment reference or owner; left as ${raw.status} with no hold`);
            return { id, status: raw.status };
        }

        // A hold already written by the new code wins over leftovers on the station.
        if (!holds[id]) {
            holds[id] = lockedAt !== undefined ? { paymentReference: ref, lockedAt } : { paymentReference: ref };
        }

        if (bookedBy && !existingBookingRefs.has(ref)) {
            const entry = legacy.get(ref) ?? { bookedBy, keys: [], booked: [], lockedAt: [] };
            entry.keys.push(`${slug}::${id}`);
            if (raw.status === 'booked') entry.booked.push(`${slug}::${id}`);
            if (lockedAt !== undefined) entry.lockedAt.push(lockedAt);
            legacy.set(ref, entry);
        } else if (!existingBookingRefs.has(ref)) {
            warnings.push(`${slug}::${id} is ${raw.status} for ${ref}, which has no booking record and no details to rebuild one from`);
        }
        return { id, status: raw.status };
    });

    const newBookings: BookingRecord[] = [];
    for (const [ref, { bookedBy, keys, booked, lockedAt }] of legacy) {
        const chairs = num(bookedBy.rentals?.chairs);
        const tables = num(bookedBy.rentals?.tables);
        const fees = {
            tents: keys.length * TENT_PRICE,
            chairs: chairs * CHAIR_PRICE_PER_DOZEN,
            tables: tables * TABLE_PRICE,
            logistics: LOGISTICS_FEE,
        };
        const allBooked = booked.length === keys.length;
        if (booked.length > 0 && !allBooked) {
            warnings.push(`${ref} has both booked and unbooked tents; recorded as paid for the booked ones only`);
        }
        const record: BookingRecord = {
            paymentReference: ref,
            stations: keys,
            email: normalizeEmail(str(bookedBy.email)),
            matricNumber: normalizeMatric(str(bookedBy.matricNumber)),
            name: str(bookedBy.name),
            phone: str(bookedBy.phone),
            tentName: str(bookedBy.tentName),
            department: str(bookedBy.department),
            chairs,
            tables,
            fees,
            amountExpected: fees.tents + fees.chairs + fees.tables + fees.logistics,
            currency: 'NGN',
            // Booked tents were paid under the old flow. Anything else is an unpaid hold:
            // cleanup expires it once LOCK_TIMEOUT_MS has passed since its lock.
            status: booked.length > 0 ? 'paid' : 'pending',
            createdAt: lockedAt.length ? Math.min(...lockedAt) : now,
            updatedAt: now,
            ercasTransactionRef: null,
            // Paid long ago: never send a receipt from here.
            receiptSentAt: booked.length > 0 ? now : null,
            migratedAt: now,
        };
        if (booked.length > 0) {
            record.bookedStations = booked;
            record.unassignedStations = [];
        }
        newBookings.push(record);
    }

    const holdsChanged = JSON.stringify(sortKeys(holds)) !== JSON.stringify(sortKeys(existingHolds || {}));
    return {
        changed: strippedStationIds.length > 0 || newBookings.length > 0 || holdsChanged,
        stations,
        holds,
        newBookings,
        strippedStationIds,
        warnings,
    };
}

function sortKeys(map: HoldMap): [string, unknown][] {
    return Object.keys(map).sort().map(k => [k, map[k]]);
}
