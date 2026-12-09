'use server';

import { adminDb } from '@/lib/firebaseAdmin';
import { requireAdmin } from '@/lib/adminAuth';
import { SECTIONS_COLLECTION, STATION_HOLDS_COLLECTION } from '@/lib/stationData';
import { seedVenues } from '@/data/venues';
import { SEED_CONFIRMATION_PHRASE } from './confirmation';

export interface SeedResult {
    name: string;
    status: 'success' | 'error';
    error?: string;
}

const WRITE_TIMEOUT_MS = 5000;

/**
 * Overwrites every venue doc in `sections` with empty stations and clears its
 * `stationHolds`. THIS ERASES EVERY BOOKING from the venues (the `bookings`
 * records are kept). Admin-only, and only with the exact confirmation phrase.
 */
export async function seedDatabase(confirmation: string): Promise<SeedResult[]> {
    // Server actions are public endpoints: check the session here, not only on the page.
    await requireAdmin();

    if (confirmation !== SEED_CONFIRMATION_PHRASE) {
        return [{ name: 'Confirmation', status: 'error', error: `Type "${SEED_CONFIRMATION_PHRASE}" exactly to confirm.` }];
    }

    let db: ReturnType<typeof adminDb>;
    try {
        db = adminDb();
    } catch (e) {
        return [{ name: 'Config Check', status: 'error', error: e instanceof Error ? e.message : String(e) }];
    }

    const results: SeedResult[] = [];
    for (const venue of seedVenues) {
        const slug = venue.name.toLowerCase().replace(/\s+/g, '-');
        const stations = Array.from({ length: venue.capacity }, (_, i) => ({
            id: (i + 1).toString(),
            status: 'available',
        }));

        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            const timeout = new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error('Timeout: Firestore write took too long')), WRITE_TIMEOUT_MS);
            });

            // One batch, so a venue's stations and its holds are reset together.
            const batch = db.batch();
            batch.set(db.collection(SECTIONS_COLLECTION).doc(slug), {
                name: venue.name,
                capacity: venue.capacity,
                stations,
            });
            batch.set(db.collection(STATION_HOLDS_COLLECTION).doc(slug), { holds: {} });
            await Promise.race([batch.commit(), timeout]);
            results.push({ name: venue.name, status: 'success' });
        } catch (error) {
            console.error(`Error seeding ${venue.name}:`, error);
            results.push({ name: venue.name, status: 'error', error: error instanceof Error ? error.message : String(error) });
        } finally {
            clearTimeout(timer);
        }
    }
    return results;
}
