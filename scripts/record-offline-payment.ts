// Turns a TESA reservation into a paid tent booking for someone who paid TESA
// directly (not through Ercas), and sends them the normal receipt email.
//
// The details are a JSON file kept OUTSIDE the repo (it holds personal data; the repo is public):
//   { "reservedRef": "RESERVED-…", "name": "…", "email": "…", "phone": "…",
//     "matricNumber": "…", "department": "…", "tentName": "…",
//     "chairs": 2, "tables": 4, "expectTotal": 33500 }
// expectTotal is what the person paid; the script refuses if the price works out different.
//
// Dry run (prints the plan, writes nothing, sends nothing):
//   npx tsx --env-file=.env.local scripts/record-offline-payment.ts ../backups/payment.json
// Write it and send the receipt:
//   npx tsx --env-file=.env.local scripts/record-offline-payment.ts ../backups/payment.json --apply
// Add --no-email to write without sending.
// Send (or resend) the receipt of an existing offline booking:
//   npx tsx --env-file=.env.local scripts/record-offline-payment.ts --receipt TESA-… [--force]
// --force sends even if a receipt is already marked as sent.
//
// In one transaction: a new paid booking (same tent, marked paidOffline) is created,
// the tent's hold points to it, and the reservation is closed (status expired,
// failureReason CONVERTED_TO_PAID). The venue's hold document is backed up first.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cert, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { STATION_HOLDS_COLLECTION, SECTIONS_COLLECTION, type HoldMap } from '../src/lib/stationData';
import { isSaneEmail, normalizePhone, PAYMENT_REFERENCE_RE } from '../src/lib/paymentLogic';
import { normalizeEmail, normalizeMatric } from '../src/lib/bookingLimit';
import { CHAIR_PRICE_PER_DOZEN, CLEANING_FEE, LOGISTICS_FEE, TABLE_PRICE, TENT_PRICE, bookingTotal } from '../src/utils/pricing';
import type { BookingRecord } from '../src/types/venue';
import { sendReceiptFor } from './receiptMail';

const BOOKINGS_COLLECTION = 'bookings';
const APPLY = process.argv.includes('--apply');
const SEND = !process.argv.includes('--no-email');
const file = process.argv.slice(2).find(a => !a.startsWith('--'));
const receiptIdx = process.argv.indexOf('--receipt');
const RECEIPT_REF = receiptIdx > 0 ? process.argv[receiptIdx + 1] : undefined;
const FORCE = process.argv.includes('--force');

interface Details {
    reservedRef: string; name: string; email: string; phone: string; matricNumber: string;
    department: string; tentName: string; chairs: number; tables: number; expectTotal: number;
}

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

function readDetails(): Details {
    if (!file) throw new Error('Usage: record-offline-payment.ts <details.json> [--apply] [--no-email]');
    const d = JSON.parse(readFileSync(file, 'utf8')) as Details;
    const email = normalizeEmail(String(d.email ?? ''));
    const phone = normalizePhone(String(d.phone ?? ''));
    const out: Details = {
        reservedRef: String(d.reservedRef ?? '').trim(),
        name: String(d.name ?? '').trim(),
        email,
        phone: phone ?? '',
        matricNumber: normalizeMatric(String(d.matricNumber ?? '')),
        department: String(d.department ?? '').trim(),
        tentName: String(d.tentName ?? '').trim(),
        chairs: Number(d.chairs ?? 0),
        tables: Number(d.tables ?? 0),
        expectTotal: Number(d.expectTotal),
    };
    if (!out.reservedRef.startsWith('RESERVED-')) throw new Error('reservedRef must be a RESERVED-… booking.');
    if (!out.name || !out.tentName || !out.matricNumber || !out.department) throw new Error('name, tentName, matricNumber and department are required.');
    if (!isSaneEmail(email)) throw new Error('Email address is not valid.');
    if (!phone) throw new Error('Phone number is not valid.');
    for (const n of [out.chairs, out.tables]) if (!Number.isInteger(n) || n < 0 || n > 20) throw new Error('chairs and tables must be whole numbers 0..20.');
    if (!Number.isFinite(out.expectTotal)) throw new Error('expectTotal (what they paid) is required.');
    return out;
}

async function main() {
    if (RECEIPT_REF) {
        const app = init();
        await sendOfflineReceipt(getFirestore(app), RECEIPT_REF, FORCE);
        return;
    }
    const d = readDetails();
    const fees = { tents: TENT_PRICE, chairs: d.chairs * CHAIR_PRICE_PER_DOZEN, tables: d.tables * TABLE_PRICE, logistics: LOGISTICS_FEE, cleaning: CLEANING_FEE };
    const total = bookingTotal({ tents: 1, chairs: d.chairs, tables: d.tables });
    if (total !== d.expectTotal) throw new Error(`Price works out to ${total}, but expectTotal is ${d.expectTotal}. Check chairs and tables.`);

    const app = init();
    const db = getFirestore(app);
    console.log(`${APPLY ? 'APPLY' : 'DRY RUN'} on project ${app.options.projectId}${process.env.FIRESTORE_EMULATOR_HOST ? ' (emulator)' : ''}\n`);

    const now = Date.now();
    const newRef = `TESA-${now}-${Math.floor(Math.random() * 1000)}`;
    if (!PAYMENT_REFERENCE_RE.test(newRef)) throw new Error('Bad reference format');

    const result = await db.runTransaction(async tx => {
        const reservedSnap = await tx.get(db.collection(BOOKINGS_COLLECTION).doc(d.reservedRef));
        if (!reservedSnap.exists) throw new Error(`No booking ${d.reservedRef}`);
        const reserved = reservedSnap.data() as BookingRecord;
        if (reserved.kind !== 'reserved' || reserved.status !== 'paid') throw new Error(`${d.reservedRef} is not an open reservation (kind ${reserved.kind}, status ${reserved.status}).`);
        const held = reserved.bookedStations ?? [];
        if (held.length !== 1) throw new Error(`${d.reservedRef} holds ${held.length} tents; this script converts a one-tent reservation.`);
        const stationKey = held[0];
        const [slug, stationId] = stationKey.split('::');

        const [sectionSnap, holdsSnap] = await tx.getAll(db.collection(SECTIONS_COLLECTION).doc(slug), db.collection(STATION_HOLDS_COLLECTION).doc(slug));
        const station = ((sectionSnap.get('stations') ?? []) as { id: string; status: string }[]).find(s => String(s.id) === stationId);
        const holds = (holdsSnap.get('holds') ?? {}) as HoldMap;
        if (station?.status !== 'booked' || holds[stationId]?.paymentReference !== d.reservedRef) {
            throw new Error(`${stationKey} is not booked under ${d.reservedRef}; nothing changed.`);
        }

        // Same person must stay within 3 tents (email or matric), as on the site.
        const others = await tx.get(db.collection(BOOKINGS_COLLECTION).where('status', 'in', ['paid', 'needs_attention', 'pending']));
        const tentsOf = (pred: (b: BookingRecord) => boolean) => others.docs.map(x => x.data() as BookingRecord)
            .filter(b => (b.kind ?? 'tents') === 'tents' && pred(b))
            .reduce((n, b) => n + (b.status === 'pending' ? b.stations.length : (b.bookedStations ?? []).length), 0);
        const byEmail = tentsOf(b => b.email === d.email);
        const byMatric = tentsOf(b => b.matricNumber === d.matricNumber);
        if (byEmail >= 3 || byMatric >= 3) throw new Error(`This person already holds 3 tents (email ${byEmail}, matric ${byMatric}).`);

        const venueName = String(sectionSnap.get('name') ?? slug);
        const booking: BookingRecord & Record<string, unknown> = {
            paymentReference: newRef,
            kind: 'tents',
            stations: [stationKey],
            bookedStations: [stationKey],
            email: d.email,
            matricNumber: d.matricNumber,
            name: d.name,
            phone: d.phone,
            tentName: d.tentName,
            department: d.department,
            chairs: d.chairs,
            tables: d.tables,
            fees,
            amountExpected: total,
            amountPaid: total,
            currency: 'NGN',
            currencyPaid: 'NGN',
            status: 'paid',
            createdAt: now,
            updatedAt: now,
            confirmedAt: now,
            ercasTransactionRef: null,
            channel: 'OFFLINE',
            paidAt: new Date(now).toISOString(),
            // Set by sendReceiptFor once the email is claimed and sent.
            receiptSentAt: null,
            paidOffline: true,
            convertedFrom: d.reservedRef,
        };

        if (APPLY) {
            tx.create(db.collection(BOOKINGS_COLLECTION).doc(newRef), booking);
            tx.set(db.collection(STATION_HOLDS_COLLECTION).doc(slug), { holds: { ...holds, [stationId]: { paymentReference: newRef, lockedAt: now } } });
            tx.update(db.collection(BOOKINGS_COLLECTION).doc(d.reservedRef), {
                status: 'expired',
                failureReason: 'CONVERTED_TO_PAID',
                convertedTo: newRef,
                bookedStations: [],
                updatedAt: now,
            });
        }
        return { slug, holdsBefore: holdsSnap.data() ?? null, label: `${venueName} - Tent ${stationId}`, reservedName: reserved.name, booking };
    });

    console.log(`Reservation ${d.reservedRef} ("${result.reservedName}") at ${result.label}`);
    console.log(`  -> paid booking ${newRef} for ${d.name}, tent name "${d.tentName}"`);
    console.log(`     tent ${fees.tents} + logistics ${fees.logistics} + cleaning ${fees.cleaning} + chairs ${d.chairs} doz ${fees.chairs} + tables ${d.tables} ${fees.tables} = ${total}`);
    console.log(`     receipt: ${SEND ? 'will be emailed' : 'not sent (--no-email)'}`);

    if (!APPLY) {
        console.log('\nDry run: nothing was written or sent. Add --apply.');
        return;
    }
    mkdirSync('migration-backups', { recursive: true });
    const backup = join('migration-backups', `offline-payment-before-${now}.json`);
    writeFileSync(backup, JSON.stringify({ [result.slug]: { holds: result.holdsBefore } }, null, 2));
    console.log(`\nWritten. The hold document as it was before is in ${backup}.`);

    if (!SEND) return;
    await sendOfflineReceipt(db, newRef, false);
}

/** Emails the receipt of a paid offline booking; exits with an error if it fails. */
async function sendOfflineReceipt(db: Firestore, ref: string, force: boolean) {
    const res = await sendReceiptFor(db, ref, {
        force,
        check: b => (b.paidOffline ? null : `${ref} is not an offline booking; use send-missing-receipts.ts for online ones.`),
    });
    if (res.ok) {
        console.log(`Receipt emailed for ${ref}.`);
        return;
    }
    console.log(`Receipt NOT sent for ${ref}: ${res.error}`);
    console.log(`Retry with: npx tsx --env-file=.env.local scripts/record-offline-payment.ts --receipt ${ref}`);
    process.exit(1);
}

main().then(() => process.exit(0), e => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
});
