// Reading and writing venues inside an Admin SDK transaction. Every write keeps
// `sections` public-only and puts who-holds-what in `stationHolds` (see ./stationData.ts).

import 'server-only';
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import type { PublicStation, Station, Venue } from '@/types/venue';
import type { VenueState } from '@/lib/paymentLogic';
import {
    joinStations,
    SECTIONS_COLLECTION,
    splitStations,
    STATION_HOLDS_COLLECTION,
    type HoldMap,
} from '@/lib/stationData';

/** Reads the given venues (public doc + holds). Missing venues are left out. Reads only: call before any write. */
export async function readVenuesInTx(db: Firestore, tx: Transaction, slugs: string[]): Promise<Record<string, VenueState>> {
    const unique = Array.from(new Set(slugs));
    if (unique.length === 0) return {};

    const refs = unique.flatMap(slug => [
        db.collection(SECTIONS_COLLECTION).doc(slug),
        db.collection(STATION_HOLDS_COLLECTION).doc(slug),
    ]);
    const snaps = await tx.getAll(...refs);

    const venues: Record<string, VenueState> = {};
    unique.forEach((slug, i) => {
        const section = snaps[2 * i];
        const holdsDoc = snaps[2 * i + 1];
        if (!section.exists) return;
        const data = section.data() as Venue & { stations?: PublicStation[] };
        const holds = (holdsDoc.exists ? holdsDoc.get('holds') : undefined) as HoldMap | undefined;
        venues[slug] = { name: data.name, stations: joinStations(data.stations, holds) };
    });
    return venues;
}

/** Writes a venue's whole stations array: id/status to `sections`, holds to `stationHolds`. */
export function writeVenueInTx(db: Firestore, tx: Transaction, slug: string, stations: Station[]): void {
    const split = splitStations(stations);
    tx.update(db.collection(SECTIONS_COLLECTION).doc(slug), { stations: split.stations });
    tx.set(db.collection(STATION_HOLDS_COLLECTION).doc(slug), { holds: split.holds });
}
