// Emails the receipt of every paid booking that never got one (receiptSentAt empty),
// for example after a period when the sending domain was not verified.
//
// Dry run (lists them, sends nothing):
//   npx tsx --env-file=.env.local scripts/send-missing-receipts.ts
// Send:
//   npx tsx --env-file=.env.local scripts/send-missing-receipts.ts --apply
//
// Covers tent bookings and chairs-and-tables orders with status paid. Reservations
// (nothing paid) and bookings needing attention (they get a different email) are skipped.
// Each booking is claimed before sending, so it is never emailed twice, even if the
// script is run again or the website retries at the same time. Failures are listed
// and left unclaimed, so running the script again retries just those.

import { cert, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import type { BookingRecord } from '../src/types/venue';
import { sendReceiptFor } from './receiptMail';

const APPLY = process.argv.includes('--apply');
// Resend allows a few requests a second; stay well under it.
const PAUSE_MS = 600;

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
    const app = init();
    const db = getFirestore(app);
    console.log(`${APPLY ? 'SEND' : 'DRY RUN'} on project ${app.options.projectId}${process.env.FIRESTORE_EMULATOR_HOST ? ' (emulator)' : ''}`);
    console.log(`From: ${process.env.EMAIL_FROM ?? '(default)'}\n`);

    const snap = await db.collection('bookings').where('status', '==', 'paid').get();
    const missing = snap.docs
        .map(d => d.data() as BookingRecord)
        .filter(b => b.kind !== 'reserved' && !b.receiptSentAt)
        .sort((a, b) => (a.confirmedAt ?? a.createdAt) - (b.confirmedAt ?? b.createdAt));

    const tents = missing.filter(b => b.kind !== 'extras').length;
    console.log(`${missing.length} receipt(s) missing: ${tents} tent booking(s), ${missing.length - tents} chairs-and-tables order(s), to ${new Set(missing.map(b => b.email)).size} address(es).`);
    if (!APPLY) {
        console.log('\nDry run: nothing was sent. Add --apply to send.');
        return;
    }

    let sent = 0;
    const failed: string[] = [];
    for (const [i, b] of missing.entries()) {
        const res = await sendReceiptFor(db, b.paymentReference);
        if (res.ok) sent++;
        else failed.push(`${b.paymentReference}: ${res.error}`);
        process.stdout.write(`\r${i + 1}/${missing.length} done, ${sent} sent, ${failed.length} failed`);
        await new Promise(r => setTimeout(r, PAUSE_MS));
    }
    console.log(`\n\nSent ${sent} of ${missing.length}.`);
    if (failed.length > 0) {
        console.log(`Failed (${failed.length}); run again to retry these:\n  ${failed.join('\n  ')}`);
        process.exit(1);
    }
}

main().then(() => process.exit(0), e => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
});
