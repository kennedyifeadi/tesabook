// Emails a student their up-to-date receipt with a short note about what TESA changed
// (for example after move-booking.ts). Subject: "Updated: Booking Confirmed - <ref>".
//
// Preview (prints the email's text, sends nothing):
//   npx tsx --env-file=.env.local scripts/send-update-email.ts TESA-123-4 "Your tent has moved from CBT tent 21 to Agric Back tent 3."
// Send:
//   npx tsx --env-file=.env.local scripts/send-update-email.ts TESA-123-4 "…" --apply

import { cert, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import type { BookingRecord } from '../src/types/venue';
import { buildReceipt, sendReceiptFor } from './receiptMail';

const APPLY = process.argv.includes('--apply');
const [ref, notice] = process.argv.slice(2).filter(a => !a.startsWith('--'));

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
    if (!ref || !notice?.trim()) throw new Error('Usage: send-update-email.ts <paymentReference> "<what changed>" [--apply]');
    const db = getFirestore(init());
    const snap = await db.collection('bookings').doc(ref).get();
    if (!snap.exists) throw new Error(`No booking ${ref}`);
    const b = snap.data() as BookingRecord;
    if (b.status !== 'paid' || b.kind === 'reserved') throw new Error(`${ref} is not a paid booking (${b.kind ?? 'tents'}, ${b.status}).`);

    const { subject, html } = await buildReceipt(db, b, notice.trim());
    const text = html
        .replace(/<style[\s\S]*?<\/style>/g, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/[​-‏͏­]/g, '')
        .replace(/&nbsp;/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"')
        .replace(/\s+/g, ' ').trim();
    console.log(`To: ${b.email}\nFrom: ${process.env.EMAIL_FROM ?? '(default)'}\nSubject: ${subject}\n`);
    console.log(text.slice(text.indexOf('TESA Induction', 60)));
    if (!APPLY) {
        console.log('\nPreview only: nothing was sent. Add --apply to send.');
        return;
    }
    const res = await sendReceiptFor(db, ref, { force: true, notice: notice.trim() });
    if (!res.ok) {
        console.log(`\nNOT sent: ${res.error}`);
        process.exit(1);
    }
    console.log('\nSent.');
}

main().then(() => process.exit(0), e => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
});
