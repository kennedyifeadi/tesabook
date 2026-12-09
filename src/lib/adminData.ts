// Loads the admin dashboard's data: public stations joined with their holds and
// the bookings' personal details. Server-only, and NOT a 'use server' file: the
// caller (src/app/actions/stats.ts) checks the admin session first.

import 'server-only';
import type { Firestore } from 'firebase-admin/firestore';
import { BOOKINGS_COLLECTION } from '@/lib/paymentConfirm';
import { bookedByFromBooking } from '@/lib/paymentLogic';
import { joinStations, SECTIONS_COLLECTION, STATION_HOLDS_COLLECTION, type HoldMap } from '@/lib/stationData';
import type { BookedBy, BookingRecord, PublicStation, Venue } from '@/types/venue';

/** A station not yet migrated may still carry its old bookedBy; used only when there is no booking record. */
function legacyBookedBy(raw: PublicStation | undefined): BookedBy | undefined {
    const value = (raw as { bookedBy?: unknown } | undefined)?.bookedBy;
    return value && typeof value === 'object' ? (value as BookedBy) : undefined;
}

/** Every venue, with `bookedBy` filled in on booked stations: the shape AdminDashboard reads. */
export async function loadAdminVenues(db: Firestore): Promise<Venue[]> {
    const [sections, holdDocs, bookingDocs] = await Promise.all([
        db.collection(SECTIONS_COLLECTION).get(),
        db.collection(STATION_HOLDS_COLLECTION).get(),
        db.collection(BOOKINGS_COLLECTION).get(),
    ]);

    const holdsBySlug = new Map<string, HoldMap>();
    holdDocs.docs.forEach(d => holdsBySlug.set(d.id, (d.get('holds') || {}) as HoldMap));
    const bookings = new Map<string, BookingRecord>();
    bookingDocs.docs.forEach(d => bookings.set(d.id, d.data() as BookingRecord));

    return sections.docs.map(doc => {
        const data = doc.data() as Venue & { stations?: PublicStation[] };
        const rawStations = data.stations || [];
        const stations = joinStations(rawStations, holdsBySlug.get(doc.id)).map((station, i) => {
            if (station.status !== 'booked') return station;
            const booking = station.paymentReference ? bookings.get(station.paymentReference) : undefined;
            const bookedBy = booking ? bookedByFromBooking(booking) : legacyBookedBy(rawStations[i]);
            return bookedBy ? { ...station, bookedBy } : station;
        });
        return { name: data.name, capacity: data.capacity, stations };
    });
}
