// Reserve tents for people TESA is holding a spot for, who have not paid.
// Each person gets the lowest-numbered free tents in their area, marked booked,
// and a `bookings` record (kind 'reserved', amount 0) so the admin dashboard
// shows who it is for. Nothing is charged and no email is sent.
//
// The list is a JSON file kept OUTSIDE the repo (it holds names; the repo is public):
//   [{ "name": "Ada Obi", "area": "CBT", "tents": 1 }, ...]
// `area` is the tent area's name as shown on the site (case and spaces ignored).
// `name` may be left out for a reservation with no name yet.
//
// Dry run (reads only, prints the plan):
//   npx tsx --env-file=.env.local scripts/reserve-tents.ts <list.json>
// Apply (only with the owner's OK):
//   npx tsx --env-file=.env.local scripts/reserve-tents.ts <list.json> --apply
//
// Needs FIREBASE_SERVICE_ACCOUNT_BASE64 (or FIRESTORE_EMULATOR_HOST for a test run).
// Before writing, --apply saves the venue documents it changes to migration-backups/
// (git-ignored). Running the same list again reserves nothing twice: anyone (or an
// unnamed reservation) who already has a reservation in that area is skipped. To add
// more unnamed tents to an area that has some, give them a name.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cert, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { joinStations, SECTIONS_COLLECTION, splitStations, STATION_HOLDS_COLLECTION, type HoldMap } from '../src/lib/stationData';
import type { BookingRecord, PublicStation, Station } from '../src/types/venue';

const BOOKINGS_COLLECTION = 'bookings';
const APPLY = process.argv.includes('--apply');
const listPath = process.argv.slice(2).find(a => !a.startsWith('--'));
const UNNAMED = 'Reserved by TESA (no name yet)';

interface Entry { name?: string; area: string; tents?: number }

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

const key = (s: string) => s.toLowerCase().replace(/\s+/g, '');

async function main() {
    if (!listPath) throw new Error('Usage: reserve-tents.ts <list.json> [--apply]');
    const entries = JSON.parse(readFileSync(listPath, 'utf8')) as Entry[];
    for (const e of entries) {
        if (!e.area || typeof e.area !== 'string') throw new Error(`Entry without an area: ${JSON.stringify(e)}`);
        const n = e.tents ?? 1;
        if (!Number.isInteger(n) || n < 1 || n > 10) throw new Error(`Bad tent count for ${e.name ?? 'an unnamed entry'}: ${e.tents}`);
    }

    const app = init();
    const db = getFirestore(app);
    console.log(`${APPLY ? 'APPLY' : 'DRY RUN'} on project ${app.options.projectId}${process.env.FIRESTORE_EMULATOR_HOST ? ' (emulator)' : ''}\n`);

    const sections = await db.collection(SECTIONS_COLLECTION).get();
    const slugByName = new Map(sections.docs.map(d => [key(String(d.get('name') ?? d.id)), d.id]));
    const nameBySlug = new Map(sections.docs.map(d => [d.id, String(d.get('name') ?? d.id)]));
    const slugOf = (area: string) => {
        const slug = slugByName.get(key(area));
        if (!slug) throw new Error(`No tent area called "${area}". Areas: ${[...nameBySlug.values()].join(', ')}`);
        return slug;
    };
    const plannedSlugs = Array.from(new Set(entries.map(e => slugOf(e.area))));

    const existing = (await db.collection(BOOKINGS_COLLECTION).where('kind', '==', 'reserved').get()).docs.map(d => d.data() as BookingRecord);
    const alreadyReserved = (name: string, slug: string) =>
        existing.some(b => b.name === name && b.stations.some(s => s.startsWith(`${slug}::`)));

    const now = Date.now();
    const result = await db.runTransaction(async tx => {
        // All reads first.
        const refs = plannedSlugs.flatMap(slug => [db.collection(SECTIONS_COLLECTION).doc(slug), db.collection(STATION_HOLDS_COLLECTION).doc(slug)]);
        const snaps = await tx.getAll(...refs);
        const venues = new Map<string, Station[]>();
        const before: Record<string, unknown> = {};
        plannedSlugs.forEach((slug, i) => {
            const section = snaps[2 * i];
            const holds = snaps[2 * i + 1];
            before[slug] = { section: section.data(), holds: holds.exists ? holds.data() : null };
            venues.set(slug, joinStations(section.get('stations') as PublicStation[], (holds.exists ? holds.get('holds') : undefined) as HoldMap | undefined));
        });

        const lines: string[] = [];
        const bookings: BookingRecord[] = [];
        let problems = 0;
        entries.forEach((e, i) => {
            const slug = slugOf(e.area);
            const name = e.name?.trim() || UNNAMED;
            const n = e.tents ?? 1;
            if (alreadyReserved(name, slug)) {
                lines.push(`skip  ${name} at ${nameBySlug.get(slug)}: already reserved there`);
                return;
            }
            const stations = venues.get(slug)!;
            const free = stations.filter(s => s.status === 'available').slice(0, n);
            if (free.length < n) {
                problems++;
                lines.push(`FAIL  ${name} at ${nameBySlug.get(slug)}: wants ${n}, only ${free.length} free`);
                return;
            }
            const paymentReference = `RESERVED-${now}-${i + 1}`;
            for (const s of free) {
                s.status = 'booked';
                s.paymentReference = paymentReference;
                s.lockedAt = now;
            }
            const keys = free.map(s => `${slug}::${s.id}`);
            bookings.push({
                paymentReference,
                kind: 'reserved',
                stations: keys,
                bookedStations: keys,
                email: '',
                matricNumber: '',
                name,
                phone: '',
                tentName: name === UNNAMED ? '' : name,
                department: '',
                chairs: 0,
                tables: 0,
                fees: { tents: 0, chairs: 0, tables: 0, logistics: 0, cleaning: 0 },
                amountExpected: 0,
                currency: 'NGN',
                status: 'paid',
                createdAt: now,
                updatedAt: now,
                confirmedAt: now,
                ercasTransactionRef: null,
                // Never send a receipt: nothing was paid.
                receiptSentAt: now,
            });
            lines.push(`ok    ${name} at ${nameBySlug.get(slug)}: tent ${free.map(s => s.id).join(', ')}`);
        });

        if (APPLY && problems === 0 && bookings.length > 0) {
            for (const slug of plannedSlugs) {
                const split = splitStations(venues.get(slug)!);
                tx.update(db.collection(SECTIONS_COLLECTION).doc(slug), { stations: split.stations });
                tx.set(db.collection(STATION_HOLDS_COLLECTION).doc(slug), { holds: split.holds });
            }
            for (const b of bookings) tx.create(db.collection(BOOKINGS_COLLECTION).doc(b.paymentReference), b);
        }
        const freeAfter = plannedSlugs.map(slug => `${nameBySlug.get(slug)} ${venues.get(slug)!.filter(s => s.status === 'available').length} free`);
        return { lines, problems, count: bookings.reduce((n, b) => n + b.stations.length, 0), before, freeAfter };
    });

    console.log(result.lines.join('\n'));
    console.log(`\n${result.count} tent(s) to reserve. After: ${result.freeAfter.join(', ')}.`);
    if (result.problems > 0) {
        console.log(`\n${result.problems} problem(s): nothing was written.`);
        process.exit(1);
    }
    if (!APPLY) {
        console.log('\nDry run: nothing was written. Add --apply to reserve.');
        return;
    }
    if (result.count > 0) {
        mkdirSync('migration-backups', { recursive: true });
        const file = join('migration-backups', `reserve-before-${now}.json`);
        writeFileSync(file, JSON.stringify(result.before, null, 2));
        console.log(`\nReserved. The venue documents as they were before are in ${file}.`);
    }
}

main().then(() => process.exit(0), e => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
});
