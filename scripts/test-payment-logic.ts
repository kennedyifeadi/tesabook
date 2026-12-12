// Checks the Ercas payment decisions in src/lib/paymentLogic.ts with mocked
// Ercas responses and an in-memory copy of the Firestore data. No network, no database.
// Run: npx tsx scripts/test-payment-logic.ts

import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import type { BookingRecord, Station } from '../src/types/venue';
import {
    bookedByFromBooking,
    interpretVerifyResponse,
    isValidWebhookSignature,
    normalizePhone,
    parseExtraCount,
    planExpire,
    planOutcome,
    type Plan,
    type VenueState,
    type VerifyCall,
    type VerifyOutcome,
} from '../src/lib/paymentLogic';
import { LOCK_TIMEOUT_MS } from '../src/utils/constants';
import { CLEANING_FEE, LOGISTICS_FEE, TENT_FEES, bookingTotal, extrasOrderTotal } from '../src/utils/pricing';
import { groupBookings, summarizeBookings } from '../src/utils/bookingSummary';

const NOW = 1_800_000_000_000;
const REF = 'TESA-1800000000000-42';
const ERCS = 'ERCS|20261209120000|1800000000001';
const OTHER_ERCS = 'ERCS|20261209120500|1800000000999';

let passed = 0;
function test(name: string, fn: () => void) {
    try {
        fn();
        passed++;
        console.log(`  ok   ${name}`);
    } catch (e) {
        console.log(`  FAIL ${name}`);
        throw e;
    }
}

// --- fixtures --------------------------------------------------------------

function makeBooking(over: Partial<BookingRecord> = {}): BookingRecord {
    return {
        paymentReference: REF,
        stations: ['hall-a::1', 'hall-a::2'],
        email: 'ada@example.com',
        matricNumber: 'U2019/123456',
        name: 'Ada',
        phone: '08012345678',
        tentName: 'Ada Family',
        department: 'Civil',
        chairs: 1,
        tables: 1,
        fees: { tents: 13000, chairs: 2500, tables: 2000, logistics: 3000 },
        amountExpected: 20500,
        currency: 'NGN',
        status: 'pending',
        createdAt: NOW - 60_000,
        updatedAt: NOW - 60_000,
        ercasTransactionRef: ERCS,
        receiptSentAt: null,
        ...over,
    };
}

function lockedBy(ref: string, id: string): Station {
    return { id, status: 'locked', lockedAt: NOW - 60_000, paymentReference: ref };
}

function venuesWith(stations: Station[]): Record<string, VenueState> {
    return { 'hall-a': { name: 'Hall A', stations } };
}

function ercas(responseBody: Record<string, unknown>, extra: Partial<{ httpOk: boolean; httpStatus: number; requestSuccessful: boolean }> = {}): VerifyCall {
    return {
        httpOk: extra.httpOk ?? true,
        httpStatus: extra.httpStatus ?? 200,
        body: { requestSuccessful: extra.requestSuccessful ?? true, responseCode: 'success', responseMessage: 'Transaction fetched successfully', responseBody },
    };
}

/** Shape taken from the docs' "Verify Transaction (Successful)" example. */
function verifyBody(over: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        domain: 'live', status: 'SUCCESSFUL', ercs_reference: ERCS, tx_reference: 'CSHM|WLTP|48606GWR',
        amount: 20500, description: null, paid_at: '2026-12-09T12:01:00.000000Z', created_at: '2026-12-09T12:00:00.000000Z',
        channel: 'CARD', currency: 'NGN', metadata: JSON.stringify({ paymentReference: REF }), fee: 1.4, fee_bearer: 'customer',
        settled_amount: 20500, customer: { name: 'Ada', phone_number: '08012345678', email: 'ada@example.com', reference: 'abc' },
        ...over,
    };
}

/** Apply a plan to the in-memory state, like the Firestore transaction does. */
function apply(booking: BookingRecord, venues: Record<string, VenueState>, plan: Plan) {
    const nextVenues = { ...venues };
    for (const [slug, stations] of Object.entries(plan.venueUpdates)) nextVenues[slug] = { ...nextVenues[slug], stations };
    return { booking: plan.bookingUpdate ? { ...booking, ...plan.bookingUpdate } : booking, venues: nextVenues };
}

const station = (v: Record<string, VenueState>, id: string) => v['hall-a'].stations.find(s => s.id === id)!;

// --- reading the verify response ---------------------------------------------

console.log('Ercas verify response');

test('docs-shaped successful response for our booking is paid', () => {
    const o = interpretVerifyResponse(ercas(verifyBody()), makeBooking(), ERCS);
    assert.equal(o.kind, 'paid');
});

test('reference mismatch: someone else\'s ercs_reference is refused', () => {
    const o = interpretVerifyResponse(ercas(verifyBody({ ercs_reference: OTHER_ERCS, metadata: null })), makeBooking(), OTHER_ERCS);
    assert.equal(o.kind, 'mismatch');
});

test('reference mismatch: merchant paymentReference of another booking is refused', () => {
    const o = interpretVerifyResponse(ercas(verifyBody({ paymentReference: 'TESA-1800000000000-7' })), makeBooking(), ERCS);
    assert.equal(o.kind, 'mismatch');
});

test('reference mismatch: metadata paymentReference of another booking is refused', () => {
    const o = interpretVerifyResponse(ercas(verifyBody({ metadata: JSON.stringify({ paymentReference: 'TESA-1-1' }) })), makeBooking(), ERCS);
    assert.equal(o.kind, 'mismatch');
});

test('URL transRef cannot confirm a booking with no saved Ercas ref unless Ercas names our reference', () => {
    const booking = makeBooking({ ercasTransactionRef: null });
    const unbound = interpretVerifyResponse(ercas(verifyBody({ ercs_reference: OTHER_ERCS, metadata: null })), booking, OTHER_ERCS);
    assert.equal(unbound.kind, 'mismatch');
    const bound = interpretVerifyResponse(ercas(verifyBody({ paymentReference: REF })), booking, ERCS);
    assert.equal(bound.kind, 'paid');
});

test('amount too low is refused (wrong_amount, not paid)', () => {
    const o = interpretVerifyResponse(ercas(verifyBody({ amount: 100 })), makeBooking(), ERCS);
    assert.equal(o.kind, 'wrong_amount');
});

test('wrong currency is refused', () => {
    const o = interpretVerifyResponse(ercas(verifyBody({ currency: 'USD' })), makeBooking(), ERCS);
    assert.equal(o.kind, 'wrong_amount');
});

test('amount above expected is accepted', () => {
    assert.equal(interpretVerifyResponse(ercas(verifyBody({ amount: 20600 })), makeBooking(), ERCS).kind, 'paid');
});

test('FAILED and CANCELLED are failures', () => {
    assert.equal(interpretVerifyResponse(ercas(verifyBody({ status: 'FAILED' })), makeBooking(), ERCS).kind, 'failed');
    assert.equal(interpretVerifyResponse(ercas(verifyBody({ status: 'CANCELLED' })), makeBooking(), ERCS).kind, 'failed');
});

test('PENDING, unknown or missing status stays pending', () => {
    for (const status of ['PENDING', 'PROCESSING', 'something-new', undefined]) {
        const o = interpretVerifyResponse(ercas(verifyBody({ status })), makeBooking(), ERCS);
        assert.equal(o.kind, 'pending', String(status));
    }
});

test('network error, HTTP 500, requestSuccessful=false, non-JSON all stay pending', () => {
    assert.equal(interpretVerifyResponse({ networkError: 'ETIMEDOUT' }, makeBooking(), ERCS).kind, 'pending');
    assert.equal(interpretVerifyResponse(ercas(verifyBody(), { httpOk: false, httpStatus: 500 }), makeBooking(), ERCS).kind, 'pending');
    assert.equal(interpretVerifyResponse(ercas(verifyBody(), { requestSuccessful: false }), makeBooking(), ERCS).kind, 'pending');
    assert.equal(interpretVerifyResponse({ httpOk: true, httpStatus: 200, body: null }, makeBooking(), ERCS).kind, 'pending');
});

test('SUCCESSFUL without requestSuccessful=true is never paid, and cleanup keeps the tent', () => {
    const o = interpretVerifyResponse(ercas(verifyBody(), { requestSuccessful: false }), makeBooking(), ERCS);
    assert.deepEqual([o.kind, o.kind === 'pending' && o.reason], ['pending', 'ercas_error']);
});

test('Ercas error with an empty responseBody (e.g. not found) is an error, not a failure', () => {
    const notFound: VerifyCall = { httpOk: true, httpStatus: 200, body: { requestSuccessful: false, responseCode: '07', responseMessage: 'Transaction not found', responseBody: {} } };
    const o = interpretVerifyResponse(notFound, makeBooking(), ERCS);
    assert.deepEqual([o.kind, o.kind === 'pending' && o.reason], ['pending', 'ercas_error']);
});

test('abandoned checkout (live shape: requestSuccessful=false, UNCOMPLETED) is in progress, so cleanup can expire it', () => {
    const uncompleted: VerifyCall = {
        httpOk: true, httpStatus: 200,
        body: { requestSuccessful: false, responseCode: 'uncompleted', responseMessage: 'This payment was not completed', responseBody: verifyBody({ status: 'UNCOMPLETED', paid_at: null }) },
    };
    const o = interpretVerifyResponse(uncompleted, makeBooking(), ERCS);
    // expireStaleBookings skips only 'network' and 'ercas_error'; 'in_progress' goes on to planExpire.
    assert.deepEqual([o.kind, o.kind === 'pending' && o.reason], ['pending', 'in_progress']);
    const venues = venuesWith([lockedBy(REF, '1')]);
    const old = makeBooking({ createdAt: NOW - LOCK_TIMEOUT_MS - 1000 });
    assert.equal(planOutcome(old, venues, o, NOW, 'cleanup').bookingUpdate, null);
    const s = apply(old, venues, planExpire(old, venues, NOW));
    assert.equal(s.booking.status, 'expired');
    assert.equal(station(s.venues, '1').status, 'available');
});

test('FAILED with requestSuccessful=false still releases (a clear failure)', () => {
    const o = interpretVerifyResponse(ercas(verifyBody({ status: 'FAILED' }), { requestSuccessful: false }), makeBooking(), ERCS);
    assert.equal(o.kind, 'failed');
});

test('a failure for someone else\'s transaction is a mismatch, not a failure', () => {
    const o = interpretVerifyResponse(ercas(verifyBody({ status: 'FAILED', ercs_reference: OTHER_ERCS })), makeBooking(), ERCS);
    assert.equal(o.kind, 'mismatch');
});

// --- applying outcomes -----------------------------------------------------

console.log('Confirm / fail decisions');

const PAID: VerifyOutcome = { kind: 'paid', status: 'SUCCESSFUL', amount: 20500, currency: 'NGN', paidAt: null, channel: 'CARD' };

test('paid: locked stations become booked with no personal data on them, receipt once', () => {
    const venues = venuesWith([lockedBy(REF, '1'), lockedBy(REF, '2'), { id: '3', status: 'available' }]);
    const plan = planOutcome(makeBooking(), venues, PAID, NOW, 'callback');
    assert.equal(plan.email, 'receipt');
    const s = apply(makeBooking(), venues, plan);
    assert.equal(s.booking.status, 'paid');
    assert.equal(s.booking.receiptSentAt, NOW);
    assert.deepEqual(s.booking.bookedStations, ['hall-a::1', 'hall-a::2']);
    assert.equal(station(s.venues, '1').status, 'booked');
    assert.equal(station(s.venues, '1').paymentReference, REF);
    // Personal details live only in bookings/{ref}; the station keeps just who holds it.
    assert.deepEqual(station(s.venues, '1'), { id: '1', status: 'booked', paymentReference: REF, lockedAt: NOW - 60_000 });
    assert.equal(station(s.venues, '3').status, 'available');
});

test('admin dashboard details are built from the booking record', () => {
    assert.deepEqual(bookedByFromBooking(makeBooking()), {
        email: 'ada@example.com', name: 'Ada', phone: '08012345678', matricNumber: 'U2019/123456', tentName: 'Ada Family',
        department: 'Civil', rentals: { chairs: 1, tables: 1 },
        fees: { base: 6500, logistics: 3000, cleaning: 0, rentalTotal: 4500, total: 20500 },
    });
});

test('second confirm is a no-op with no second email', () => {
    const venues = venuesWith([lockedBy(REF, '1'), lockedBy(REF, '2')]);
    const first = apply(makeBooking(), venues, planOutcome(makeBooking(), venues, PAID, NOW, 'callback'));
    const second = planOutcome(first.booking, first.venues, PAID, NOW + 5000, 'webhook');
    assert.equal(second.email, null);
    assert.equal(second.bookingUpdate, null);
    assert.deepEqual(second.venueUpdates, {});
});

test('a paid booking is never downgraded by a later failure, error or mismatch', () => {
    const venues = venuesWith([lockedBy(REF, '1'), lockedBy(REF, '2')]);
    const s = apply(makeBooking(), venues, planOutcome(makeBooking(), venues, PAID, NOW, 'callback'));
    for (const o of [
        { kind: 'failed', status: 'FAILED' },
        { kind: 'pending', reason: 'network' },
        { kind: 'mismatch', reason: 'x' },
        { kind: 'wrong_amount', status: 'SUCCESSFUL', amount: 1, currency: 'NGN', paidAt: null, channel: null, reason: 'x' },
    ] as VerifyOutcome[]) {
        const p = planOutcome(s.booking, s.venues, o, NOW + 1, 'callback');
        assert.equal(p.bookingUpdate, null, o.kind);
        assert.deepEqual(p.venueUpdates, {}, o.kind);
        assert.equal(p.email, null, o.kind);
    }
});

test('a failed status releases the locked stations (and only ours)', () => {
    const venues = venuesWith([lockedBy(REF, '1'), lockedBy(REF, '2'), lockedBy('TESA-1-1', '3')]);
    const s = apply(makeBooking(), venues, planOutcome(makeBooking(), venues, { kind: 'failed', status: 'CANCELLED' }, NOW, 'callback'));
    assert.equal(s.booking.status, 'failed');
    assert.deepEqual(station(s.venues, '1'), { id: '1', status: 'available' });
    assert.deepEqual(station(s.venues, '2'), { id: '2', status: 'available' });
    assert.equal(station(s.venues, '3').status, 'locked');
});

test('failure never touches a booked station', () => {
    const booked: Station = { ...lockedBy(REF, '1'), status: 'booked' };
    const venues = venuesWith([booked, lockedBy(REF, '2')]);
    const s = apply(makeBooking(), venues, planOutcome(makeBooking(), venues, { kind: 'failed', status: 'FAILED' }, NOW, 'callback'));
    assert.equal(station(s.venues, '1').status, 'booked');
});

test('unknown status or network error leaves the booking pending and stations locked', () => {
    const venues = venuesWith([lockedBy(REF, '1'), lockedBy(REF, '2')]);
    for (const o of [{ kind: 'pending', reason: 'network' }, { kind: 'pending', reason: 'in_progress' }, { kind: 'mismatch', reason: 'x' }] as VerifyOutcome[]) {
        const p = planOutcome(makeBooking(), venues, o, NOW, 'callback');
        assert.equal(p.bookingUpdate, null);
        assert.deepEqual(p.venueUpdates, {});
        assert.equal(p.email, null);
    }
});

test('amount too low: not booked, stations released, flagged for an admin, no receipt', () => {
    const venues = venuesWith([lockedBy(REF, '1'), lockedBy(REF, '2')]);
    const o = interpretVerifyResponse(ercas(verifyBody({ amount: 100 })), makeBooking(), ERCS);
    const plan = planOutcome(makeBooking(), venues, o, NOW, 'callback');
    const s = apply(makeBooking(), venues, plan);
    assert.equal(plan.email, null);
    assert.equal(s.booking.status, 'needs_attention');
    assert.equal(s.booking.needsAttentionReason, 'amount_mismatch');
    assert.equal(s.booking.amountPaid, 100);
    assert.equal(station(s.venues, '1').status, 'available');
});

test('paid after the lock expired: free stations are re-booked', () => {
    const expired = makeBooking({ status: 'expired' });
    const venues = venuesWith([{ id: '1', status: 'available' }, { id: '2', status: 'available' }]);
    const plan = planOutcome(expired, venues, PAID, NOW, 'webhook');
    const s = apply(expired, venues, plan);
    assert.equal(s.booking.status, 'paid');
    assert.equal(plan.email, 'receipt');
    assert.equal(station(s.venues, '1').status, 'booked');
    assert.equal(station(s.venues, '2').paymentReference, REF);
    assert.equal(station(s.venues, '2').bookedBy, undefined);
});

test('paid after the lock expired: a taken station marks needs_attention and keeps the payment', () => {
    const expired = makeBooking({ status: 'expired' });
    const someoneElse: Station = { ...lockedBy('TESA-1-1', '2'), status: 'booked' };
    const venues = venuesWith([{ id: '1', status: 'available' }, someoneElse]);
    const plan = planOutcome(expired, venues, PAID, NOW, 'webhook');
    const s = apply(expired, venues, plan);
    assert.equal(s.booking.status, 'needs_attention');
    assert.equal(s.booking.needsAttentionReason, 'stations_taken');
    assert.deepEqual(s.booking.bookedStations, ['hall-a::1']);
    assert.deepEqual(s.booking.unassignedStations, ['hall-a::2']);
    assert.equal(s.booking.amountPaid, 20500);
    assert.equal(plan.email, 'needs_attention');
    assert.equal(station(s.venues, '2').paymentReference, 'TESA-1-1'); // untouched
    // and it is idempotent
    const again = planOutcome(s.booking, s.venues, PAID, NOW + 1, 'callback');
    assert.equal(again.email, null);
    assert.equal(again.bookingUpdate, null);
});

test('a receipt that failed to send is retried once on the next run', () => {
    const venues = venuesWith([lockedBy(REF, '1'), lockedBy(REF, '2')]);
    const s = apply(makeBooking(), venues, planOutcome(makeBooking(), venues, PAID, NOW, 'callback'));
    const unsent = { ...s.booking, receiptSentAt: null }; // the email wrapper reset the guard
    const retry = planOutcome(unsent, s.venues, { kind: 'pending', reason: 'already_settled' }, NOW + 1, 'callback');
    assert.equal(retry.email, 'receipt');
    assert.equal(retry.after.receiptSentAt, NOW + 1);
});

// --- cleanup ---------------------------------------------------------------

console.log('Cleanup');

test('expire releases only a pending booking past LOCK_TIMEOUT_MS', () => {
    const venues = venuesWith([lockedBy(REF, '1'), lockedBy(REF, '2')]);
    const fresh = makeBooking({ createdAt: NOW - LOCK_TIMEOUT_MS + 1000 });
    assert.equal(planExpire(fresh, venues, NOW).bookingUpdate, null);
    const old = makeBooking({ createdAt: NOW - LOCK_TIMEOUT_MS - 1000 });
    const s = apply(old, venues, planExpire(old, venues, NOW));
    assert.equal(s.booking.status, 'expired');
    assert.equal(station(s.venues, '1').status, 'available');
});

test('expire never touches booked stations or a paid booking', () => {
    const booked: Station = { ...lockedBy(REF, '1'), status: 'booked' };
    const venues = venuesWith([booked, lockedBy(REF, '2')]);
    const old = makeBooking({ createdAt: 0 });
    const s = apply(old, venues, planExpire(old, venues, NOW));
    assert.equal(station(s.venues, '1').status, 'booked');
    assert.equal(planExpire(makeBooking({ createdAt: 0, status: 'paid' }), venues, NOW).bookingUpdate, null);
});

test('LOCK_TIMEOUT_MS covers the 90-minute Ercas checkout', () => {
    assert.ok(LOCK_TIMEOUT_MS > 90 * 60 * 1000);
});

// --- input and webhook -----------------------------------------------------

console.log('Input validation and webhook signature');

test('chairs/tables must be whole numbers 0..20', () => {
    assert.equal(parseExtraCount('0'), 0);
    assert.equal(parseExtraCount('20'), 20);
    assert.equal(parseExtraCount(''), 0);
    assert.equal(parseExtraCount('21'), null);
    assert.equal(parseExtraCount('-1'), null);
    assert.equal(parseExtraCount('2.5'), null);
    assert.equal(parseExtraCount('1e3'), null);
});

test('phone keeps digits, 10 to 15 of them', () => {
    assert.equal(normalizePhone('0801 234 5678'), '08012345678');
    assert.equal(normalizePhone('+234-801-234-5678'), '+2348012345678');
    assert.equal(normalizePhone('12345'), null);
    assert.equal(normalizePhone('0801abc5678'), null);
});

test('webhook signature: HMAC-SHA512 of the raw body (hex or base64) is accepted, anything else refused', () => {
    const body = JSON.stringify({ payment_reference: REF, status: 'SUCCESSFUL' });
    const mac = createHmac('sha512', 'secret').update(body).digest();
    assert.ok(isValidWebhookSignature(body, mac.toString('hex'), 'secret'));
    assert.ok(isValidWebhookSignature(body, mac.toString('hex').toUpperCase(), 'secret'));
    assert.ok(isValidWebhookSignature(body, mac.toString('base64'), 'secret'));
    assert.ok(!isValidWebhookSignature(body + ' ', mac.toString('hex'), 'secret'));
    assert.ok(!isValidWebhookSignature(body, mac.toString('hex'), 'other'));
    assert.ok(!isValidWebhookSignature(body, null, 'secret'));
    assert.ok(!isValidWebhookSignature(body, mac.toString('hex'), ''));
});

// --- chairs-and-tables orders and the per-tent fees ----------------------------

console.log('Chairs-and-tables orders');

const EXTRAS = makeBooking({
    kind: 'extras',
    stations: [],
    linkedBookings: ['TESA-1700000000000-1'],
    linkedStations: ['hall-a::4'],
    chairs: 2,
    tables: 1,
    fees: { tents: 0, chairs: 7000, tables: 3000, logistics: 0, cleaning: 0 },
    amountExpected: 10000,
});
const EXTRAS_PAID: VerifyOutcome = { ...PAID, amount: 10000 };

test('each tent pays logistics and placement (5,000) and cleaning (1,500); more chairs and tables later pay neither', () => {
    assert.equal(LOGISTICS_FEE, 5000);
    assert.equal(CLEANING_FEE, 1500);
    assert.equal(TENT_FEES, 6500);
    assert.equal(bookingTotal({ tents: 1, chairs: 1 }), 8000 + 6500 + 3500);
    assert.equal(bookingTotal({ tents: 2 }), 2 * (8000 + 6500), 'fees are per tent');
    assert.equal(extrasOrderTotal({ chairs: 2, tables: 1 }), 7000 + 3000);
    assert.equal(extrasOrderTotal({ chairs: 0, tables: 0 }), 0, 'nothing to buy, nothing to pay');
});

test('a paid order is confirmed with a receipt and touches no tent', () => {
    const venues = venuesWith([lockedBy('someone-else', '1'), { id: '2', status: 'available' }]);
    const plan = planOutcome(EXTRAS, venues, EXTRAS_PAID, NOW, 'callback');
    assert.equal(plan.email, 'receipt');
    assert.deepEqual(plan.venueUpdates, {});
    const s = apply(EXTRAS, venues, plan);
    assert.equal(s.booking.status, 'paid');
    assert.deepEqual(s.booking.bookedStations, []);
    assert.equal(s.booking.needsAttentionReason, null);
});

test('a short payment for an order is flagged for an admin, with no email', () => {
    const o = interpretVerifyResponse(ercas(verifyBody({ amount: 3500 })), EXTRAS, ERCS);
    const plan = planOutcome(EXTRAS, venuesWith([]), o, NOW, 'callback');
    assert.equal(plan.email, null);
    assert.equal(plan.bookingUpdate?.status, 'needs_attention');
    assert.equal(plan.bookingUpdate?.needsAttentionReason, 'amount_mismatch');
});

test('a failed or expired order releases nothing', () => {
    const failed = planOutcome(EXTRAS, venuesWith([]), { kind: 'failed', status: 'FAILED' } as VerifyOutcome, NOW, 'callback');
    assert.equal(failed.bookingUpdate?.status, 'failed');
    assert.deepEqual(failed.venueUpdates, {});
    const expired = planExpire({ ...EXTRAS, createdAt: NOW - LOCK_TIMEOUT_MS - 1 }, venuesWith([]), NOW);
    assert.equal(expired.bookingUpdate?.status, 'expired');
    assert.deepEqual(expired.venueUpdates, {});
});

test('admin totals use the fees each booking was charged, and count orders', () => {
    const booked = makeBooking({ fees: { tents: 16000, chairs: 3500, tables: 0, logistics: 10000, cleaning: 3000 }, chairs: 1, tables: 0, amountExpected: 32500 });
    const bookedBy = bookedByFromBooking(booked);
    const venues = [{ name: 'Hall A', id: 'hall-a', capacity: 5, stations: [
        { id: '1', status: 'booked' as const, paymentReference: REF, bookedBy },
        { id: '2', status: 'booked' as const, paymentReference: REF, bookedBy },
    ] }];
    const [b] = groupBookings(venues);
    assert.equal(b.total, 32500);
    assert.equal(b.tentTotal, 16000);
    assert.equal(b.logisticsFee, 10000);
    assert.equal(b.cleaningFee, 3000);

    // An older booking, charged one 5,500 fee for logistics and cleaning, keeps its own total.
    const old = bookedByFromBooking(makeBooking({ fees: { tents: 16000, chairs: 0, tables: 0, logistics: 5500 }, chairs: 0, tables: 0, amountExpected: 21500 }));
    const [o] = groupBookings([{ name: 'Hall A', id: 'hall-a', capacity: 5, stations: [
        { id: '1', status: 'booked' as const, paymentReference: 'OLD', bookedBy: old },
        { id: '2', status: 'booked' as const, paymentReference: 'OLD', bookedBy: old },
    ] }]);
    assert.equal(o.total, 21500);
    assert.equal(o.cleaningFee, 0);
    assert.equal(o.tentTotal, 16000);

    const totals = summarizeBookings([b], [{
        paymentReference: 'X', name: 'Ada', email: 'a@example.com', phone: '08012345678', matricNumber: 'U1', department: 'Civil',
        tentName: 'Ada Family', linkedTents: ['Hall A, Tent 1'], chairs: 2, tables: 1, rentalTotal: 10000, logisticsFee: 0, cleaningFee: 0, total: 10000,
    }]);
    assert.deepEqual(totals, { bookings: 1, extrasOrders: 1, reservedTents: 0, tents: 2, chairs: 3, tables: 1, revenue: 42500 });
});

test('a tent TESA reserved shows in the admin dashboard as reserved, with no money', () => {
    const reserved = makeBooking({
        kind: 'reserved', stations: ['hall-a::1'], bookedStations: ['hall-a::1'], email: '', matricNumber: '', name: 'Ada Obi',
        chairs: 0, tables: 0, fees: { tents: 0, chairs: 0, tables: 0, logistics: 0, cleaning: 0 }, amountExpected: 0, status: 'paid',
    });
    const bookedBy = bookedByFromBooking(reserved);
    assert.equal(bookedBy.reserved, true);
    assert.equal(bookedByFromBooking(makeBooking()).reserved, undefined, 'paid bookings are not marked');
    const [b] = groupBookings([{ name: 'Hall A', id: 'hall-a', capacity: 5, stations: [{ id: '1', status: 'booked' as const, paymentReference: REF, bookedBy }] }]);
    assert.equal(b.reserved, true);
    assert.equal(b.total, 0);
    assert.deepEqual(summarizeBookings([b]), { bookings: 1, extrasOrders: 0, reservedTents: 1, tents: 1, chairs: 0, tables: 0, revenue: 0 });
});

console.log(`\nAll ${passed} tests passed.`);
