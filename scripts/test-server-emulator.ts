// End-to-end check of the server's Firestore code (Admin SDK) against the
// Firestore emulator. Ercas and email sending are mocked: nothing leaves this machine.
// Run: npm run test:emulator (needs Java; firebase-tools@13 works with Java 17, newer versions need Java 21)
//
// Covers: initiateBooking (lock + booking limit via queries), verifyTransaction
// (paid), expireStaleBookings (release), the admin dashboard join, the cron
// route's auth, the one-off migration on old-style data, and chairs-and-tables
// orders (initiateExtrasOrder).

import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { rmSync } from 'node:fs';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
    console.error('FIRESTORE_EMULATOR_HOST is not set: run this through `firebase emulators:exec`.');
    process.exit(1);
}

// --- environment: emulator only, no real keys ---------------------------------
const PROJECT = 'demo-tesabook';
delete process.env.FIREBASE_SERVICE_ACCOUNT_BASE64;
process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = PROJECT;
process.env.GCLOUD_PROJECT = PROJECT;
process.env.NEXT_PUBLIC_ERCAS_BASE_URL = 'https://ercas.mock';
process.env.ERCAS_SECRET_KEY = 'mock-secret';
process.env.RESEND_API_KEY = 're_mock';
process.env.NEXT_PUBLIC_BASE_URL = 'http://localhost:3000';
process.env.CRON_SECRET = 'cron-secret-for-tests-only';

// `server-only` throws outside Next's server bundle; stand it in with an empty module.
const req = createRequire(__filename);
const serverOnlyPath = req.resolve('server-only');
req.cache[serverOnlyPath] = { id: serverOnlyPath, filename: serverOnlyPath, loaded: true, exports: {} } as NodeJS.Module;

// Emails: count them instead of rendering and sending through Resend.
let emailsSent = 0;
const emailPath = req.resolve('../src/lib/email.tsx');
req.cache[emailPath] = {
    id: emailPath, filename: emailPath, loaded: true,
    exports: {
        sendReceipt: async () => { emailsSent++; return { success: true }; },
        sendNeedsAttentionNotice: async () => { emailsSent++; return { success: true }; },
    },
} as unknown as NodeJS.Module;

// --- Ercas mock (and a guard: no other outside calls) -----------------------------
const realFetch = globalThis.fetch;
const ercasTx = new Map<string, { paymentReference: string; amount: number }>();
const verifyStatus = new Map<string, string>(); // paymentReference → status to report
let txCounter = 0;

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

    if (url === 'https://ercas.mock/payment/initiate') {
        const body = JSON.parse(String(init?.body));
        if (body.customerName === 'Refuse Me') return json({ requestSuccessful: false, responseMessage: 'Merchant config error E-1042' }, 400);
        const transactionReference = `ERCS|20261209|${++txCounter}${String(body.paymentReference).replace(/\D/g, '').slice(-8)}`;
        ercasTx.set(transactionReference, { paymentReference: body.paymentReference, amount: body.amount });
        return json({ requestSuccessful: true, responseBody: { paymentReference: body.paymentReference, checkoutUrl: 'https://checkout.mock/pay', transactionReference } });
    }
    if (url.startsWith('https://ercas.mock/payment/transaction/verify/')) {
        const ref = decodeURIComponent(url.slice('https://ercas.mock/payment/transaction/verify/'.length));
        const tx = ercasTx.get(ref);
        if (!tx) return json({ requestSuccessful: false, responseMessage: 'not found' }, 404);
        return json({
            requestSuccessful: true, responseCode: 'success',
            responseBody: {
                status: verifyStatus.get(tx.paymentReference) ?? 'SUCCESSFUL', amount: tx.amount, currency: 'NGN',
                ercs_reference: ref, channel: 'CARD', paid_at: null, metadata: JSON.stringify({ paymentReference: tx.paymentReference }),
            },
        });
    }
    if (url.startsWith(`http://${process.env.FIRESTORE_EMULATOR_HOST}/`)) return realFetch(input, init);
    throw new Error(`Unexpected outside call in test: ${url}`);
}) as typeof fetch;

// --- tiny test runner ------------------------------------------------------------
let passed = 0;
async function test(name: string, fn: () => Promise<void>) {
    try {
        await fn();
        passed++;
        console.log(`  ok   ${name}`);
    } catch (e) {
        console.log(`  FAIL ${name}`);
        throw e;
    }
}

function form(fields: Record<string, string>): FormData {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    return fd;
}

const ADA = { email: 'ada@example.com', matricNumber: 'U2019/123456', name: 'Ada', tentName: 'Ada Family', department: 'Civil', phone: '08012345678', chairs: '1', tables: '0' };
const BEN = { email: 'ben@example.com', matricNumber: 'U2019/222222', name: 'Ben', tentName: 'Ben Fam', department: 'Mech', phone: '08022222222', chairs: '0', tables: '1' };

async function main() {
    // Dynamic imports, so the server-only stand-in above is in place first.
    const { adminDb } = await import('../src/lib/firebaseAdmin');
    const { initiateBooking, initiateExtrasOrder, verifyTransaction } = await import('../src/actions/payment');
    const { expireStaleBookings } = await import('../src/lib/paymentConfirm');
    const { loadAdminData, loadAdminVenues, loadAttentionItems } = await import('../src/lib/adminData');
    const cron = await import('../src/app/api/cron/cleanup/route');
    const { LOCK_TIMEOUT_MS } = await import('../src/utils/constants');

    const db = adminDb();
    const [host] = [process.env.FIRESTORE_EMULATOR_HOST];
    await realFetch(`http://${host}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });

    const fiveFree = Array.from({ length: 5 }, (_, i) => ({ id: String(i + 1), status: 'available' }));
    await db.collection('sections').doc('hall-a').set({ name: 'Hall A', capacity: 5, stations: fiveFree });
    await db.collection('sections').doc('hall-b').set({ name: 'Hall B', capacity: 5, stations: fiveFree });

    const section = async (slug: string) => (await db.collection('sections').doc(slug).get()).get('stations') as Record<string, unknown>[];
    const holds = async (slug: string) => ((await db.collection('stationHolds').doc(slug).get()).get('holds') || {}) as Record<string, { paymentReference: string }>;
    const bookingDoc = async (ref: string) => (await db.collection('bookings').doc(ref).get()).data()!;
    const refOf = (url: string | undefined) => {
        assert.ok(url);
        return Array.from(ercasTx.values()).at(-1)!.paymentReference;
    };

    console.log('Server Firestore paths (Admin SDK, emulator)');

    let adaRef = '';
    await test('initiate locks the tent; public doc gets only id + status', async () => {
        const r = await initiateBooking(form(ADA), ['hall-a::1']);
        assert.equal(r.success, true, r.error);
        adaRef = refOf(r.paymentUrl);
        const stations = await section('hall-a');
        for (const s of stations) assert.deepEqual(Object.keys(s).sort(), ['id', 'status']);
        assert.deepEqual(stations.slice(0, 3).map(s => s.status), ['locked', 'available', 'available']);
        assert.equal((await holds('hall-a'))['1'].paymentReference, adaRef);
        const b = await bookingDoc(adaRef);
        assert.equal(b.status, 'pending');
        assert.match(b.ercasTransactionRef, /^ERCS\|/);
        assert.equal(b.email, 'ada@example.com');
    });

    await test('two tents in one booking are refused: one tent at a time', async () => {
        const r = await initiateBooking(form(ADA), ['hall-a::2', 'hall-a::3']);
        assert.equal(r.success, false);
        assert.match(r.error ?? '', /one tent at a time/);
        assert.equal((await section('hall-a'))[1].status, 'available', 'nothing was locked');
    });

    await test('the amount sent to Ercas uses the current prices (1 canopy, 1 dozen chairs)', async () => {
        // Written out on purpose: a price change must be a deliberate edit here too.
        // 8,000 canopy + 3,500 chairs + 5,000 logistics and placement + 1,500 cleaning (both per tent)
        const sent = Array.from(ercasTx.values()).find(t => t.paymentReference === adaRef)!;
        assert.equal(sent.amount, 18000);
        const b = await bookingDoc(adaRef);
        assert.equal(b.amountExpected, 18000);
        assert.deepEqual(b.fees, { tents: 8000, chairs: 3500, tables: 0, logistics: 5000, cleaning: 1500 });
        assert.equal(b.kind, 'tents');
    });

    let ada2Ref = '';
    await test('a second tent is its own booking and pays its own logistics and cleaning', async () => {
        const r = await initiateBooking(form({ ...ADA, chairs: '0' }), ['hall-a::2']);
        assert.equal(r.success, true, r.error);
        ada2Ref = refOf(r.paymentUrl);
        assert.equal((await bookingDoc(ada2Ref)).amountExpected, 8000 + 5000 + 1500);
    });

    await test('Ercas refusing the checkout: plain message for the student, tent freed at once', async () => {
        const r = await initiateBooking(form({ ...BEN, name: 'Refuse Me', email: 'refuse@example.com', matricNumber: 'U2019/333333' }), ['hall-b::4']);
        assert.equal(r.success, false);
        assert.match(r.error ?? '', /nothing was charged and your tent is still free/);
        assert.doesNotMatch(r.error ?? '', /E-1042/, 'Ercas wording stays in the log');
        assert.equal((await section('hall-b'))[3].status, 'available');
    });

    await test('booking limit by email (query in the transaction) refuses a 4th tent', async () => {
        const third = await initiateBooking(form({ ...ADA, matricNumber: 'U2019/999999' }), ['hall-b::5']);
        assert.equal(third.success, true, third.error);
        const r = await initiateBooking(form({ ...ADA, matricNumber: 'U2019/999999' }), ['hall-b::1']);
        assert.equal(r.success, false);
        assert.equal(r.error, 'This email address already holds 3 of 3 allowed tents, so no more tents can be booked.');
        assert.equal((await section('hall-b'))[0].status, 'available', 'nothing was locked');
    });

    await test('booking limit by matric refuses too, after a 3rd tent', async () => {
        const ok = await initiateBooking(form({ ...ADA, email: 'other@example.com' }), ['hall-b::3']);
        assert.equal(ok.success, true, ok.error);
        const refused = await initiateBooking(form({ ...ADA, email: 'other@example.com' }), ['hall-b::1']);
        assert.equal(refused.error, 'This matric number already holds 3 of 3 allowed tents, so no more tents can be booked.');
    });

    await test('a locked tent cannot be taken by someone else', async () => {
        const r = await initiateBooking(form(BEN), ['hall-a::1']);
        assert.equal(r.success, false);
        assert.equal(r.error, 'Tent 1 is no longer available.');
    });

    await test('verify (callback) books the tent and sends one receipt', async () => {
        const r = await verifyTransaction(adaRef);
        assert.equal(r.success, true, r.error);
        assert.equal(r.status, 'paid');
        assert.equal(emailsSent, 1);
        assert.deepEqual((await section('hall-a'))[0], { id: '1', status: 'booked' });
        assert.equal((await holds('hall-a'))['1'].paymentReference, adaRef);
        assert.equal((await bookingDoc(adaRef)).status, 'paid');
        const again = await verifyTransaction(adaRef);
        assert.equal(again.status, 'paid');
        assert.equal(emailsSent, 1, 'no second receipt');
        const second = await verifyTransaction(ada2Ref);
        assert.equal(second.status, 'paid');
        assert.equal(emailsSent, 2);
        assert.deepEqual((await section('hall-a'))[1], { id: '2', status: 'booked' });
    });

    let benRef = '';
    await test('cleanup releases an unpaid booking after the timeout', async () => {
        const r = await initiateBooking(form(BEN), ['hall-a::3']);
        assert.equal(r.success, true, r.error);
        benRef = refOf(r.paymentUrl);
        verifyStatus.set(benRef, 'PENDING');
        await db.collection('bookings').doc(benRef).update({ createdAt: Date.now() - LOCK_TIMEOUT_MS - 60_000 });
        const res = await expireStaleBookings();
        assert.equal(res.expired, 1);
        assert.deepEqual((await section('hall-a'))[2], { id: '3', status: 'available' });
        assert.equal((await holds('hall-a'))['3'], undefined);
        assert.equal((await bookingDoc(benRef)).status, 'expired');
        assert.equal((await holds('hall-a'))['1'].paymentReference, adaRef, 'paid tents untouched');
    });

    await test('admin dashboard join puts personal details back, server-side only', async () => {
        const venues = await loadAdminVenues(db);
        const hallA = venues.find(v => v.name === 'Hall A')!;
        const s1 = hallA.stations!.find(s => s.id === '1')!;
        assert.equal(s1.status, 'booked');
        assert.equal(s1.paymentReference, adaRef);
        assert.equal(s1.bookedBy?.email, 'ada@example.com');
        assert.deepEqual(s1.bookedBy?.rentals, { chairs: 1, tables: 0 });
        assert.equal(hallA.stations!.find(s => s.id === '3')!.bookedBy, undefined);
    });

    await test('admin needs-attention list: only flagged bookings, with venue names', async () => {
        const flaggedRef = 'TESA-1700000000000-9';
        await db.collection('bookings').doc(flaggedRef).set({
            ...(await bookingDoc(adaRef)),
            paymentReference: flaggedRef,
            stations: ['hall-a::4', 'hall-b::2'],
            status: 'needs_attention',
            needsAttentionReason: 'stations_taken',
            bookedStations: ['hall-a::4'],
            unassignedStations: ['hall-b::2'],
            amountPaid: 18500,
            confirmedAt: Date.now(),
        });
        try {
            const items = await loadAttentionItems(db);
            assert.deepEqual(items.map(i => i.paymentReference), [flaggedRef], 'paid, pending and expired bookings are not listed');
            assert.deepEqual(items[0].bookedTents, ['Hall A, Tent 4']);
            assert.deepEqual(items[0].unassignedTents, ['Hall B, Tent 2']);
            assert.equal(items[0].email, 'ada@example.com');
        } finally {
            await db.collection('bookings').doc(flaggedRef).delete();
        }
    });

    await test('cron route refuses calls without the secret and runs with it', async () => {
        const denied = await cron.GET(new Request('http://localhost/api/cron/cleanup'));
        assert.equal(denied.status, 401);
        const wrong = await cron.GET(new Request('http://localhost/api/cron/cleanup', { headers: { authorization: 'Bearer nope' } }));
        assert.equal(wrong.status, 401);
        const ok = await cron.GET(new Request('http://localhost/api/cron/cleanup', { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }));
        assert.equal(ok.status, 200);
        assert.equal((await ok.json()).ok, true);
    });

    await test('old-style venue: read tolerantly, then migrated off the public doc', async () => {
        const legacyRef = 'TESA-1700000000000-7';
        const person = { email: 'Cy@Example.com', name: 'Cy', phone: '08033333333', matricNumber: 'u2019/333333', tentName: 'Cy', department: 'Elec', rentals: { chairs: 0, tables: 2 } };
        await db.collection('sections').doc('hall-c').set({
            name: 'Hall C', capacity: 3, stations: [
                { id: '1', status: 'booked', paymentReference: legacyRef, lockedAt: 1_700_000_000_000, bookedBy: person },
                { id: '2', status: 'available', bookedBy: person }, // leftover
                { id: '3', status: 'available' },
            ],
        });

        // Before the migration: the dashboard still shows the old booking.
        let hallC = (await loadAdminVenues(db)).find(v => v.name === 'Hall C')!;
        assert.equal(hallC.stations![0].bookedBy?.name, 'Cy');

        const env = { ...process.env, FIREBASE_SERVICE_ACCOUNT_BASE64: '' };
        const dry = execSync('npx tsx scripts/migrate-private-station-data.ts', { env, encoding: 'utf8' });
        assert.match(dry, /hall-c: 3 stations, 2 with private fields, 1 holds, 1 booking records to create/);
        assert.match(dry, /hall-a: .*\(nothing to do\)/);
        assert.ok(!dry.includes('Cy@Example.com') && !dry.includes('08033333333'), 'dry run prints no personal data');
        assert.equal((await section('hall-c'))[0].bookedBy !== undefined, true, 'dry run wrote nothing');

        execSync('npx tsx scripts/migrate-private-station-data.ts --apply', { env, encoding: 'utf8' });
        assert.deepEqual(await section('hall-c'), [{ id: '1', status: 'booked' }, { id: '2', status: 'available' }, { id: '3', status: 'available' }]);
        assert.deepEqual(await holds('hall-c'), { '1': { paymentReference: legacyRef, lockedAt: 1_700_000_000_000 } });
        const rebuilt = await bookingDoc(legacyRef);
        assert.equal(rebuilt.status, 'paid');
        assert.equal(rebuilt.email, 'cy@example.com');
        assert.deepEqual(rebuilt.bookedStations, ['hall-c::1']);

        hallC = (await loadAdminVenues(db)).find(v => v.name === 'Hall C')!;
        assert.equal(hallC.stations![0].bookedBy?.name, 'Cy', 'dashboard now reads it from bookings');

        const again = execSync('npx tsx scripts/migrate-private-station-data.ts', { env, encoding: 'utf8' });
        assert.match(again, /0 venue\(s\) to change/);
        rmSync('migration-backups', { recursive: true, force: true });
    });

    await test('nothing personal is left in any public sections document', async () => {
        const all = await db.collection('sections').get();
        for (const d of all.docs) {
            for (const s of d.get('stations') as Record<string, unknown>[]) assert.deepEqual(Object.keys(s).sort(), ['id', 'status']);
        }
    });

    console.log('Chairs-and-tables orders');

    const hallABefore = JSON.stringify(await section('hall-a'));
    const bookingCount = async () => (await db.collection('bookings').count().get()).data().count;
    // The extras form has no department field: it comes from the tent booking.
    const { department: _department, ...ADA_EXTRAS } = ADA;
    void _department;

    await test('an order with no chairs and no tables is refused and saves nothing', async () => {
        const before = await bookingCount();
        const none = await initiateExtrasOrder(form({ ...ADA_EXTRAS, chairs: '0', tables: '0' }));
        assert.equal(none.success, false);
        assert.equal(none.error, 'Add at least one dozen chairs or one table.');
        assert.equal(await bookingCount(), before);
    });

    await test('an order needs a matric number with a paid tent booking', async () => {
        const before = await bookingCount();
        const unknown = await initiateExtrasOrder(form({ ...ADA_EXTRAS, matricNumber: 'U2019/000000', chairs: '2' }));
        assert.equal(unknown.success, false);
        assert.match(unknown.error ?? '', /couldn't find a paid tent booking for this matric number/);
        // BEN booked a tent but never paid (it expired): still refused.
        const unpaid = await initiateExtrasOrder(form({ ...BEN, chairs: '2' }));
        assert.match(unpaid.error ?? '', /couldn't find a paid tent booking/);
        assert.equal(await bookingCount(), before);
    });

    let extrasRef = '';
    await test('a matric number with paid tents can order more, even at the 3-tent limit', async () => {
        const r = await initiateExtrasOrder(form({ ...ADA_EXTRAS, chairs: '2', tables: '1' }));
        assert.equal(r.success, true, r.error);
        extrasRef = refOf(r.paymentUrl);
        const b = await bookingDoc(extrasRef);
        assert.equal(b.kind, 'extras');
        assert.deepEqual(b.stations, []);
        assert.deepEqual(b.linkedBookings, [adaRef, ada2Ref], 'only the paid tent bookings, oldest first');
        assert.deepEqual(b.linkedStations, ['hall-a::1', 'hall-a::2']);
        assert.equal(b.department, 'Civil', 'taken from the tent booking');
        assert.equal(b.status, 'pending');
        assert.equal(JSON.stringify(await section('hall-a')), hallABefore, 'no tent touched');
    });

    await test('the order pays only the chairs and tables: no logistics or cleaning again', async () => {
        // 2 x 3,500 chairs + 1 x 3,000 table
        const sent = Array.from(ercasTx.values()).find(t => t.paymentReference === extrasRef)!;
        assert.equal(sent.amount, 10000);
        const b = await bookingDoc(extrasRef);
        assert.equal(b.amountExpected, 10000);
        assert.deepEqual(b.fees, { tents: 0, chairs: 7000, tables: 3000, logistics: 0, cleaning: 0 });
    });

    await test('paying the order confirms it, sends one receipt, and names the tents', async () => {
        const sentBefore = emailsSent;
        const r = await verifyTransaction(extrasRef);
        assert.equal(r.success, true, r.error);
        assert.equal(r.status, 'paid');
        assert.equal(r.kind, 'extras');
        assert.deepEqual(r.linkedTents, ['Hall A - Tent 1', 'Hall A - Tent 2'], 'same labels as the tents of a tent booking');
        assert.equal(r.chairs, 2);
        assert.equal(r.tables, 1);
        assert.deepEqual(r.stations, []);
        assert.equal(emailsSent, sentBefore + 1);
        await verifyTransaction(extrasRef);
        assert.equal(emailsSent, sentBefore + 1, 'no second receipt');
        assert.equal(JSON.stringify(await section('hall-a')), hallABefore, 'still no tent touched');
    });

    await test('the admin dashboard lists the paid order with its tents', async () => {
        const { extrasOrders } = await loadAdminData(db);
        assert.equal(extrasOrders.length, 1);
        const o = extrasOrders[0];
        assert.equal(o.paymentReference, extrasRef);
        assert.deepEqual(o.linkedTents, ['Hall A, Tent 1', 'Hall A, Tent 2']);
        assert.equal(o.tentName, 'Ada Family');
        assert.equal(o.total, 10000);
        assert.equal(o.logisticsFee + o.cleaningFee, 0);
    });

    await test('a failed payment for an order touches no tent and is not listed', async () => {
        const r = await initiateExtrasOrder(form({ ...ADA_EXTRAS, chairs: '1' }));
        assert.equal(r.success, true, r.error);
        const ref = refOf(r.paymentUrl);
        verifyStatus.set(ref, 'FAILED');
        const v = await verifyTransaction(ref);
        assert.equal(v.status, 'failed');
        assert.equal(v.error, 'Payment failed or was cancelled, so the order was not placed.');
        assert.equal(JSON.stringify(await section('hall-a')), hallABefore);
        assert.equal((await loadAdminData(db)).extrasOrders.length, 1);
    });

    console.log(`\n${passed} passed`);
}

main().then(() => process.exit(0), e => {
    console.error(e);
    process.exit(1);
});
