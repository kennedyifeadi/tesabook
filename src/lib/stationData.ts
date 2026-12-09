// How a venue's stations are stored, and how the server puts them back together.
//
//   sections/{venue}      { name, capacity, stations: PublicStation[] }  public: the browser reads it live
//   stationHolds/{venue}  { holds: { [stationId]: StationHold } }        server-only
//   bookings/{ref}        BookingRecord: personal and payment details    server-only
//
// Pure functions, no Firestore: used by the server (src/lib/venueStore.ts),
// the admin dashboard loader and scripts/migrate-private-station-data.ts.

import type { PublicStation, Station, StationHold } from '@/types/venue';

export const SECTIONS_COLLECTION = 'sections';
export const STATION_HOLDS_COLLECTION = 'stationHolds';

export type HoldMap = Record<string, StationHold>;

/** Old documents kept these on the public station; the migration moves them off. */
type LegacyStation = PublicStation & { lockedAt?: unknown; paymentReference?: unknown };

/**
 * Public stations + holds → the stations the server plans with.
 * A station not yet migrated may still carry paymentReference/lockedAt itself;
 * those are used when there is no hold for it, so nothing breaks between the
 * deploy and the migration.
 */
export function joinStations(publicStations: PublicStation[] | undefined, holds: HoldMap | undefined): Station[] {
    return (publicStations || []).map(raw => {
        const legacy = raw as LegacyStation;
        const station: Station = { id: String(legacy.id), status: legacy.status };
        if (station.status === 'available') return station;

        const hold = holds?.[station.id];
        const paymentReference = hold ? hold.paymentReference : legacy.paymentReference;
        const lockedAt = hold ? hold.lockedAt : legacy.lockedAt;
        if (typeof paymentReference === 'string' && paymentReference) station.paymentReference = paymentReference;
        if (typeof lockedAt === 'number') station.lockedAt = lockedAt;
        return station;
    });
}

/**
 * Stations the server planned with → what goes into `sections` (id and status
 * only) and into `stationHolds`. Never writes undefined values.
 */
export function splitStations(stations: Station[]): { stations: PublicStation[]; holds: HoldMap } {
    const holds: HoldMap = {};
    const publicStations = stations.map(s => {
        if (s.status !== 'available' && s.paymentReference) {
            const hold: StationHold = { paymentReference: s.paymentReference };
            if (typeof s.lockedAt === 'number') hold.lockedAt = s.lockedAt;
            holds[s.id] = hold;
        }
        return { id: s.id, status: s.status };
    });
    return { stations: publicStations, holds };
}

/** True if a stored public station still carries anything beyond id and status. */
export function hasPrivateFields(station: object): boolean {
    return Object.keys(station).some(k => k !== 'id' && k !== 'status');
}
