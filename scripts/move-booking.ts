// Moves paid tent bookings to another tent area (for students who picked the wrong one).
//
// Dry run (prints the plan, writes nothing):
//   npx tsx --env-file=.env.local scripts/move-booking.ts TESA-123-4="NFLT Back" TESA-567-8="NFLT Back#12"
// Write it:
//   npx tsx --env-file=.env.local scripts/move-booking.ts ... --apply
//
// Each argument is <paymentReference>=<area name>, optionally #<tent number> for a
// specific tent; without one the lowest free tent in that area is used.
// Only a paid tent booking that still holds its tent can be moved. Its old tent
// becomes free, the new one booked, and chairs-and-tables orders linked to the old
// tent are pointed at the new one. All in one transaction. Before writing, --apply
// saves the venue documents it changes to migration-backups/ (git-ignored).
// No receipt is re-sent: tell the student their new tent yourself.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cert, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { joinStations, SECTIONS_COLLECTION, splitStations, STATION_HOLDS_COLLECTION, type HoldMap } from '../src/lib/stationData';
import type { BookingRecord, PublicStation, Station } from '../src/types/venue';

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

const key = (s: string) => s.toLowerCase().replace(/\s+/g, '');
const split = (k: string) => { const [slug, id] = k.split('::'); return { slug, id }; };

interface Move { ref: string; area: string; tent?: string }

function parseMoves(): Move[] {
    const args = process.argv.slice(2).filter(a => !a.startsWith('--'));
    if (args.length === 0) throw new Error('Usage: move-booking.ts <paymentReference>=<area>[#tent] ... [--apply]');
    return args.map(a => {
        const eq = a.indexOf('=');
        if (eq < 1) throw new Error(`Expected <paymentReference>=<area>, got: ${a}`);
        const [area, tent] = a.slice(eq + 1).split('#');
        return { ref: a.slice(0, eq).trim(), area: area.trim(), tent: tent?.trim() || undefined };
    });
}

async function main() {
    const moves = parseMoves();
    if (new Set(moves.map(m => m.ref)).size !== moves.length) throw new Error('A booking is listed twice.');

    const app = init();
    const db = getFirestore(app);
    console.log(`${APPLY ? 'APPLY' : 'DRY RUN'} on project ${app.options.projectId}${process.env.FIRESTORE_EMULATOR_HOST ? ' (emulator)' : ''}\n`);

    const sections = await db.collection(SECTIONS_COLLECTION).get();
    const slugByName = new Map(sections.docs.map(d => [key(String(d.get('name') ?? d.id)), d.id]));
    const nameBySlug = new Map(sections.docs.map(d => [d.id, String(d.get('name') ?? d.id)]));
    const slugOf = (area: string) => {
        const slug = slugByName.get(key(area)) ?? (nameBySlug.has(area) ? area : undefined);
        if (!slug) throw new Error(`No tent area called "${area}". Areas: ${[...nameBySlug.values()].join(', ')}`);
        return slug;
    };
    const label = (k: string) => { const { slug, id } = split(k); return `${nameBySlug.get(slug) ?? slug} tent ${id}`; };

    const now = Date.now();
    const result = await db.runTransaction(async tx => {
        // --- All reads first ---
        const bookingSnaps = await tx.getAll(...moves.map(m => db.collection(BOOKINGS_COLLECTION).doc(m.ref)));
        const lines: string[] = [];
        let problems = 0;
        const fail = (msg: string) => { problems++; lines.push(`FAIL  ${msg}`); };

        const bookings = bookingSnaps.map((s, i) => {
            if (!s.exists) { fail(`${moves[i].ref}: no such booking`); return null; }
            const b = s.data() as BookingRecord;
            if ((b.kind ?? 'tents') !== 'tents') { fail(`${b.paymentReference}: not a tent booking (${b.kind})`); return null; }
            if (b.status !== 'paid') { fail(`${b.paymentReference}: status is ${b.status}, only paid bookings are moved`); return null; }
            const booked = b.bookedStations ?? [];
            if (booked.length !== 1) { fail(`${b.paymentReference}: holds ${booked.length} tents, expected 1`); return null; }
            return b;
        });

        const slugs = new Set<string>();
        moves.forEach((m, i) => {
            const b = bookings[i];
            if (b) slugs.add(split(b.bookedStations![0]).slug);
            slugs.add(slugOf(m.area));
        });
        const slugList = [...slugs];
        const venueSnaps = await tx.getAll(...slugList.flatMap(slug => [db.collection(SECTIONS_COLLECTION).doc(slug), db.collection(STATION_HOLDS_COLLECTION).doc(slug)]));
        const venues = new Map<string, Station[]>();
        const before: Record<string, unknown> = {};
        slugList.forEach((slug, i) => {
            const section = venueSnaps[2 * i];
            const holds = venueSnaps[2 * i + 1];
            if (!section.exists) throw new Error(`Venue ${slug} has no document`);
            before[slug] = { section: section.data(), holds: holds.exists ? holds.data() : null };
            venues.set(slug, joinStations(section.get('stations') as PublicStation[], (holds.exists ? holds.get('holds') : undefined) as HoldMap | undefined));
        });

        const oldKeys = bookings.filter((b): b is BookingRecord => !!b).map(b => b.bookedStations![0]);
        const linkedSnap = oldKeys.length
            ? await tx.get(db.collection(BOOKINGS_COLLECTION).where('linkedStations', 'array-contains-any', oldKeys.slice(0, 30)))
            : null;

        // --- Plan ---
        const bookingUpdates: { ref: string; data: Record<string, unknown> }[] = [];
        const keyMoves = new Map<string, string>();
        moves.forEach((m, i) => {
            const b = bookings[i];
            if (!b) return;
            const from = b.bookedStations![0];
            const { slug: fromSlug, id: fromId } = split(from);
            const toSlug = slugOf(m.area);
            const fromStation = venues.get(fromSlug)!.find(s => s.id === fromId);
            if (!fromStation || fromStation.status !== 'booked' || fromStation.paymentReference !== b.paymentReference) {
                fail(`${b.paymentReference} (${b.name}): ${label(from)} is not booked under this booking`);
                return;
            }
            const target = m.tent
                ? venues.get(toSlug)!.find(s => s.id === m.tent)
                : venues.get(toSlug)!.find(s => s.status === 'available');
            if (!target || target.status !== 'available') {
                fail(`${b.paymentReference} (${b.name}): ${m.tent ? `${nameBySlug.get(toSlug)} tent ${m.tent} is not free` : `no free tent in ${nameBySlug.get(toSlug)}`}`);
                return;
            }
            const to = `${toSlug}::${target.id}`;

            target.status = 'booked';
            target.paymentReference = b.paymentReference;
            target.lockedAt = now;
            fromStation.status = 'available';
            delete fromStation.paymentReference;
            delete fromStation.lockedAt;

            keyMoves.set(from, to);
            bookingUpdates.push({
                ref: b.paymentReference,
                data: {
                    stations: b.stations.map(s => (s === from ? to : s)),
                    bookedStations: [to],
                    movedFrom: [...((b as { movedFrom?: string[] }).movedFrom ?? []), from],
                    movedAt: now,
                    updatedAt: now,
                },
            });
            lines.push(`ok    ${b.name}: ${label(from)} -> ${label(to)}`);
        });

        for (const d of linkedSnap?.docs ?? []) {
            const o = d.data() as BookingRecord;
            const linked = o.linkedStations ?? [];
            if (!linked.some(k => keyMoves.has(k))) continue;
            bookingUpdates.push({ ref: o.paymentReference, data: { linkedStations: linked.map(k => keyMoves.get(k) ?? k), updatedAt: now } });
            lines.push(`      + ${o.status} chairs/tables order ${o.paymentReference} now points to ${linked.map(k => label(keyMoves.get(k) ?? k)).join(', ')}`);
        }

        // --- Writes ---
        if (APPLY && problems === 0 && keyMoves.size > 0) {
            for (const slug of slugList) {
                const parts = splitStations(venues.get(slug)!);
                tx.update(db.collection(SECTIONS_COLLECTION).doc(slug), { stations: parts.stations });
                tx.set(db.collection(STATION_HOLDS_COLLECTION).doc(slug), { holds: parts.holds });
            }
            for (const u of bookingUpdates) tx.update(db.collection(BOOKINGS_COLLECTION).doc(u.ref), u.data);
        }
        const freeAfter = slugList.map(slug => `${nameBySlug.get(slug)} ${venues.get(slug)!.filter(s => s.status === 'available').length} free`);
        return { lines, problems, count: keyMoves.size, before, freeAfter };
    });

    console.log(result.lines.join('\n'));
    console.log(`\n${result.count} booking(s) to move. After: ${result.freeAfter.join(', ')}.`);
    if (result.problems > 0) {
        console.log(`\n${result.problems} problem(s): nothing was written.`);
        process.exit(1);
    }
    if (!APPLY) {
        console.log('\nDry run: nothing was written. Add --apply to move.');
        return;
    }
    if (result.count > 0) {
        mkdirSync('migration-backups', { recursive: true });
        const file = join('migration-backups', `move-before-${now}.json`);
        writeFileSync(file, JSON.stringify(result.before, null, 2));
        console.log(`\nMoved. The venue documents as they were before are in ${file}.`);
    }
}

main().then(() => process.exit(0), e => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
});
