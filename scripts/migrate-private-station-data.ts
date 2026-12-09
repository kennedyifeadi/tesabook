// One-off: move personal and payment data off the public `sections` documents.
// Planning lives in src/lib/stationMigration.ts (tested by scripts/test-station-data.ts).
//
// Dry run (reads only, prints what it would change; no personal data is printed):
//   npx tsx --env-file=.env.local scripts/migrate-private-station-data.ts
// Apply (only with the owner's OK, after a backup export):
//   npx tsx --env-file=.env.local scripts/migrate-private-station-data.ts --apply
//
// Needs FIREBASE_SERVICE_ACCOUNT_BASE64 (or FIRESTORE_EMULATOR_HOST for a test run).
// Safe to run more than once: a migrated venue plans no changes.
// Before writing, --apply saves the affected documents to migration-backups/
// (git-ignored). That file holds personal data: delete it once you're happy.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cert, initializeApp } from 'firebase-admin/app';
import { getFirestore, type DocumentReference } from 'firebase-admin/firestore';
import { planVenueMigration, type RawStation } from '../src/lib/stationMigration';
import { SECTIONS_COLLECTION, STATION_HOLDS_COLLECTION, type HoldMap } from '../src/lib/stationData';

const BOOKINGS_COLLECTION = 'bookings';
const APPLY = process.argv.includes('--apply');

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

/** Every payment reference a venue's stations point to (or would be given). */
function candidateRefs(slug: string, stations: RawStation[], holds: HoldMap | undefined): string[] {
    const refs = new Set<string>();
    for (const s of stations) {
        if (typeof s.paymentReference === 'string' && s.paymentReference) refs.add(s.paymentReference.trim());
        refs.add(`LEGACY-${slug}-${s.id}`);
    }
    for (const h of Object.values(holds || {})) refs.add(h.paymentReference);
    return Array.from(refs);
}

async function main() {
    const app = init();
    const db = getFirestore(app);
    console.log(`${APPLY ? 'APPLY' : 'DRY RUN'} on project ${app.options.projectId}${process.env.FIRESTORE_EMULATOR_HOST ? ' (emulator)' : ''}\n`);

    const [sections, holdDocs, bookingIds] = await Promise.all([
        db.collection(SECTIONS_COLLECTION).get(),
        db.collection(STATION_HOLDS_COLLECTION).get(),
        db.collection(BOOKINGS_COLLECTION).select().get(),
    ]);
    const holdsBySlug = new Map(holdDocs.docs.map(d => [d.id, d.get('holds') as HoldMap | undefined]));
    const existing = new Set(bookingIds.docs.map(d => d.id));
    const now = Date.now();

    const toChange: string[] = [];
    let totalStripped = 0;
    let totalBookings = 0;
    for (const doc of sections.docs) {
        const raw = (doc.get('stations') || []) as RawStation[];
        const plan = planVenueMigration(doc.id, raw, holdsBySlug.get(doc.id), existing, now);
        totalStripped += plan.strippedStationIds.length;
        totalBookings += plan.newBookings.length;
        console.log(
            `${doc.id}: ${raw.length} stations, ${plan.strippedStationIds.length} with private fields, ` +
            `${Object.keys(plan.holds).length} holds, ${plan.newBookings.length} booking records to create` +
            (plan.changed ? '' : '  (nothing to do)')
        );
        plan.warnings.forEach(w => console.log(`  WARNING: ${w}`));
        if (plan.changed) toChange.push(doc.id);
    }
    console.log(`\n${toChange.length} venue(s) to change, ${totalStripped} station(s) to strip, ${totalBookings} booking record(s) to create.`);

    if (!APPLY) {
        console.log('Dry run: nothing written. Re-run with --apply to migrate.');
        return;
    }
    if (toChange.length === 0) {
        console.log('Nothing to migrate.');
        return;
    }

    // Local backup of exactly what is about to change (contains personal data).
    const backupDir = join(process.cwd(), 'migration-backups');
    mkdirSync(backupDir, { recursive: true });
    const backupFile = join(backupDir, `stations-${new Date(now).toISOString().replace(/[:.]/g, '-')}.json`);
    const backup = Object.fromEntries(toChange.map(slug => [slug, {
        section: sections.docs.find(d => d.id === slug)!.data(),
        stationHolds: holdsBySlug.get(slug) ?? null,
    }]));
    writeFileSync(backupFile, JSON.stringify(backup, null, 2));
    console.log(`Backup written to ${backupFile} (personal data: delete it when done).`);

    for (const slug of toChange) {
        // Re-read and re-plan inside a transaction, so a booking made meanwhile is not overwritten.
        const result = await db.runTransaction(async tx => {
            const sectionRef = db.collection(SECTIONS_COLLECTION).doc(slug);
            const holdsRef = db.collection(STATION_HOLDS_COLLECTION).doc(slug);
            const [sectionSnap, holdsSnap] = await tx.getAll(sectionRef, holdsRef);
            if (!sectionSnap.exists) return 'venue vanished';

            const raw = (sectionSnap.get('stations') || []) as RawStation[];
            const holds = holdsSnap.exists ? (holdsSnap.get('holds') as HoldMap | undefined) : undefined;
            const bookingRefs: DocumentReference[] = candidateRefs(slug, raw, holds)
                .map(ref => db.collection(BOOKINGS_COLLECTION).doc(ref));
            const bookingSnaps = bookingRefs.length ? await tx.getAll(...bookingRefs) : [];
            const present = new Set(bookingSnaps.filter(s => s.exists).map(s => s.id));

            const plan = planVenueMigration(slug, raw, holds, present, Date.now());
            if (!plan.changed) return 'already migrated';

            tx.update(sectionRef, { stations: plan.stations });
            tx.set(holdsRef, { holds: plan.holds });
            for (const booking of plan.newBookings) {
                tx.create(db.collection(BOOKINGS_COLLECTION).doc(booking.paymentReference), booking);
            }
            return `stripped ${plan.strippedStationIds.length}, holds ${Object.keys(plan.holds).length}, created ${plan.newBookings.length} booking(s)`;
        });
        console.log(`${slug}: ${result}`);
    }
    console.log('\nDone. Run the dry run again: it should report nothing to do.');
}

main().then(() => process.exit(0), e => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
});
