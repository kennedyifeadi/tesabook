// Frees tents that TESA reserved (unpaid) but no longer needs, so students can book them.
//
// Dry run (prints the plan, writes nothing):
//   npx tsx --env-file=.env.local scripts/release-reserved.ts RESERVED-123-8 nflt-back::4 nflt-back::5
// Write it:
//   npx tsx --env-file=.env.local scripts/release-reserved.ts RESERVED-123-8 nflt-back::4 nflt-back::5 --apply
//
// The tents are removed from the reservation and become available, in one
// transaction. A reservation left with no tents is closed (status expired,
// failureReason RELEASED). Only reservations (kind 'reserved') can be released,
// never a paid booking. The venue documents are backed up first.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cert, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { joinStations, SECTIONS_COLLECTION, splitStations, STATION_HOLDS_COLLECTION, type HoldMap } from '../src/lib/stationData';
import type { BookingRecord, PublicStation, Station } from '../src/types/venue';

const BOOKINGS_COLLECTION = 'bookings';
const APPLY = process.argv.includes('--apply');
const [ref, ...keys] = process.argv.slice(2).filter(a => !a.startsWith('--'));

function init() {
    const encoded = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64?.trim();
    if (encoded) {
        const sa = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
        return initializeApp({
            credential: cert({ projectId: sa.project_id, clientEmail: sa.client_email, privateKey: sa.private_key }),
            projectId: sa.project_id,
        });
    }
    if (process.env.FIRESTORE_EMULATOR_HOST) {
        return initializeApp({ projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || 'demo-tesabook' });
    }
    throw new Error('Set FIREBASE_SERVICE_ACCOUNT_BASE64 (or FIRESTORE_EMULATOR_HOST).');
}

async function main() {
    if (!ref || keys.length === 0) throw new Error('Usage: release-reserved.ts <RESERVED-ref> <venue::tent> ... [--apply]');
    if (!ref.startsWith('RESERVED-')) throw new Error('Only reservations (RESERVED-…) can be released.');
    if (keys.some(k => !/^[^:]+::[^:]+$/.test(k))) throw new Error('Tents look like nflt-back::4');
    if (new Set(keys).size !== keys.length) throw new Error('A tent is listed twice.');

    const app = init();
    const db = getFirestore(app);
    console.log(`${APPLY ? 'APPLY' : 'DRY RUN'} on project ${app.options.projectId}${process.env.FIRESTORE_EMULATOR_HOST ? ' (emulator)' : ''}\n`);

    const now = Date.now();
    const result = await db.runTransaction(async tx => {
        const bookingRef = db.collection(BOOKINGS_COLLECTION).doc(ref);
        const snap = await tx.get(bookingRef);
        // Refusals are returned, not thrown, so the transaction always ends cleanly.
        if (!snap.exists) return { refused: `No booking ${ref}` };
        const b = snap.data() as BookingRecord;
        if (b.kind !== 'reserved' || b.status !== 'paid') return { refused: `${ref} is not an open reservation (kind ${b.kind}, status ${b.status}).` };
        const held = b.bookedStations ?? [];
        const missing = keys.filter(k => !held.includes(k));
        if (missing.length) return { refused: `${ref} does not hold ${missing.join(', ')} (it holds ${held.join(', ') || 'nothing'}).` };

        const slugs = Array.from(new Set(keys.map(k => k.split('::')[0])));
        const snaps = await tx.getAll(...slugs.flatMap(slug => [db.collection(SECTIONS_COLLECTION).doc(slug), db.collection(STATION_HOLDS_COLLECTION).doc(slug)]));
        const venues = new Map<string, Station[]>();
        const names = new Map<string, string>();
        const before: Record<string, unknown> = {};
        slugs.forEach((slug, i) => {
            const section = snaps[2 * i];
            const holds = snaps[2 * i + 1];
            before[slug] = { section: section.data(), holds: holds.exists ? holds.data() : null };
            names.set(slug, String(section.get('name') ?? slug));
            venues.set(slug, joinStations(section.get('stations') as PublicStation[], (holds.exists ? holds.get('holds') : undefined) as HoldMap | undefined));
        });

        for (const k of keys) {
            const [slug, id] = k.split('::');
            const s = venues.get(slug)!.find(x => x.id === id);
            if (!s || s.status !== 'booked' || s.paymentReference !== ref) return { refused: `${k} is not booked under ${ref}; nothing changed.` };
            s.status = 'available';
            delete s.paymentReference;
            delete s.lockedAt;
        }

        const left = held.filter(k => !keys.includes(k));
        const update: Record<string, unknown> = {
            stations: b.stations.filter(k => !keys.includes(k)),
            bookedStations: left,
            releasedStations: [...((b as { releasedStations?: string[] }).releasedStations ?? []), ...keys],
            updatedAt: now,
        };
        if (left.length === 0) Object.assign(update, { status: 'expired', failureReason: 'RELEASED' });

        if (APPLY) {
            for (const slug of slugs) {
                const parts = splitStations(venues.get(slug)!);
                tx.update(db.collection(SECTIONS_COLLECTION).doc(slug), { stations: parts.stations });
                tx.set(db.collection(STATION_HOLDS_COLLECTION).doc(slug), { holds: parts.holds });
            }
            tx.update(bookingRef, update);
        }
        const label = (k: string) => `${names.get(k.split('::')[0]) ?? k.split('::')[0]} tent ${k.split('::')[1]}`;
        return {
            refused: null,
            name: b.name,
            freed: keys.map(label),
            left: left.map(label),
            freeAfter: slugs.map(slug => `${names.get(slug)} ${venues.get(slug)!.filter(s => s.status === 'available').length} free`),
            before,
        };
    });

    if (result.refused !== null) {
        console.log(`Refused: ${result.refused}`);
        process.exit(1);
    }
    console.log(`Reservation ${ref} ("${result.name}")`);
    console.log(`  free:  ${result.freed.join(', ')}`);
    console.log(`  still reserved: ${result.left.join(', ') || 'none (reservation closed)'}`);
    console.log(`After: ${result.freeAfter.join(', ')}.`);
    if (!APPLY) {
        console.log('\nDry run: nothing was written. Add --apply.');
        return;
    }
    mkdirSync('migration-backups', { recursive: true });
    const file = join('migration-backups', `release-before-${now}.json`);
    writeFileSync(file, JSON.stringify(result.before, null, 2));
    console.log(`\nReleased. The venue documents as they were before are in ${file}.`);
}

main().then(() => process.exit(0), e => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
});
