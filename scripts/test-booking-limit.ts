// Checks the booking-limit rule in src/lib/bookingLimit.ts. No database involved.
// Run: npx tsx scripts/test-booking-limit.ts

import assert from 'node:assert/strict';
import type { BookingStatus } from '../src/types/venue';
import { checkBookingLimit, MAX_TENTS_PER_PERSON, type LimitBooking } from '../src/lib/bookingLimit';
import { LOCK_TIMEOUT_MS } from '../src/utils/constants';

const NOW = 1_800_000_000_000;
let nextRef = 1;

/**
 * One `bookings` record holding `tents` tents. Settled bookings list their tents
 * in bookedStations; a pending one holds its requested stations while the lock is live.
 */
function booking(status: BookingStatus, email: string, matric: string, tents = 1, over: Partial<LimitBooking> = {}): LimitBooking {
    const stations = Array.from({ length: tents }, (_, i) => `hall-a::${nextRef}-${i}`);
    return {
        paymentReference: `TESA-${NOW}-${nextRef++}`,
        email,
        matricNumber: matric,
        status,
        stations,
        createdAt: NOW - 60_000,
        ...(status === 'paid' || status === 'needs_attention' ? { bookedStations: stations } : {}),
        ...over,
    };
}

const EMAIL = 'ada@example.com';
const MATRIC = 'U2019/123456';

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

console.log(`Booking limit tests (max ${MAX_TENTS_PER_PERSON} per email and per matric)`);

test('0 held + 3 requested is allowed', () => {
    const r = checkBookingLimit([], EMAIL, MATRIC, 3, NOW);
    assert.deepEqual(r, { emailCount: 0, matricCount: 0, allowed: true, message: '' });
});

test('2 held + 1 requested is allowed', () => {
    const held = [booking('paid', EMAIL, MATRIC), booking('paid', EMAIL, MATRIC)];
    assert.equal(checkBookingLimit(held, EMAIL, MATRIC, 1, NOW).allowed, true);
});

test('2 held + 2 requested is refused', () => {
    const held = [booking('paid', EMAIL, MATRIC), booking('pending', EMAIL, MATRIC)];
    const r = checkBookingLimit(held, EMAIL, MATRIC, 2, NOW);
    assert.equal(r.allowed, false);
    assert.equal(r.emailCount, 2);
    assert.equal(r.matricCount, 2);
    assert.equal(r.message, 'This email address and matric number already hold 2 of 3 allowed tents, so you can book 1 more.');
});

test('3 held + 1 requested is refused', () => {
    const r = checkBookingLimit([booking('paid', EMAIL, MATRIC, 3)], EMAIL, MATRIC, 1, NOW);
    assert.equal(r.allowed, false);
    assert.match(r.message, /3 of 3 allowed tents, so no more tents can be booked\./);
});

test('same matric with a different email is refused', () => {
    const held = [booking('paid', 'other@example.com', MATRIC), booking('paid', 'third@example.com', MATRIC)];
    const r = checkBookingLimit(held, 'new@example.com', MATRIC, 2, NOW);
    assert.equal(r.emailCount, 0);
    assert.equal(r.matricCount, 2);
    assert.equal(r.allowed, false);
    assert.equal(r.message, 'This matric number already holds 2 of 3 allowed tents, so you can book 1 more.');
});

test('same email with a different matric is refused', () => {
    const held = [booking('paid', EMAIL, 'U2019/000001'), booking('pending', EMAIL, 'U2019/000002')];
    const r = checkBookingLimit(held, EMAIL, 'U2019/999999', 2, NOW);
    assert.equal(r.emailCount, 2);
    assert.equal(r.matricCount, 0);
    assert.equal(r.allowed, false);
    assert.equal(r.message, 'This email address already holds 2 of 3 allowed tents, so you can book 1 more.');
});

test('email and matric are counted separately, not summed', () => {
    // 1 tent under this email, 1 under this matric, in different bookings: each is at 1, so 2 more fit.
    const held = [booking('paid', EMAIL, 'U2019/000001'), booking('paid', 'other@example.com', MATRIC)];
    const r = checkBookingLimit(held, EMAIL, MATRIC, 2, NOW);
    assert.equal(r.emailCount, 1);
    assert.equal(r.matricCount, 1);
    assert.equal(r.allowed, true);
});

test('an expired lock does not count', () => {
    const expired = booking('pending', EMAIL, MATRIC, 1, { createdAt: NOW - LOCK_TIMEOUT_MS - 1 });
    const r = checkBookingLimit([expired, booking('paid', EMAIL, MATRIC)], EMAIL, MATRIC, 2, NOW);
    assert.equal(r.emailCount, 1);
    assert.equal(r.allowed, true);
});

test('a live lock counts (including exactly at the timeout)', () => {
    const live = booking('pending', EMAIL, MATRIC, 1, { createdAt: NOW - 60_000 });
    const edge = booking('pending', EMAIL, MATRIC, 1, { createdAt: NOW - LOCK_TIMEOUT_MS });
    const r = checkBookingLimit([live, edge], EMAIL, MATRIC, 2, NOW);
    assert.equal(r.emailCount, 2);
    assert.equal(r.matricCount, 2);
    assert.equal(r.allowed, false);
});

test('failed and expired bookings do not count', () => {
    const gone = [booking('failed', EMAIL, MATRIC, 3), booking('expired', EMAIL, MATRIC, 3)];
    const r = checkBookingLimit(gone, EMAIL, MATRIC, 3, NOW);
    assert.deepEqual(r, { emailCount: 0, matricCount: 0, allowed: true, message: '' });
});

test('case and whitespace differences in email and matric still match', () => {
    const held = [
        booking('paid', '  Ada@Example.COM ', 'u2019/ 123456'),
        booking('pending', 'ADA@example.com', ' U 2019/123456 '),
    ];
    const r = checkBookingLimit(held, ' ada@EXAMPLE.com', 'u2019 /123456 ', 2, NOW);
    assert.equal(r.emailCount, 2);
    assert.equal(r.matricCount, 2);
    assert.equal(r.allowed, false);
});

test('tentName is not an identifier', () => {
    // LimitBooking has no tentName at all: three bookings by someone else never count.
    const others = [1, 2, 3].map(() => booking('paid', 'other@example.com', 'U2019/000001'));
    const r = checkBookingLimit(others, EMAIL, MATRIC, 3, NOW);
    assert.equal(r.allowed, true);
});

test('a booking returned by both the email and the matric query counts once', () => {
    const b = booking('paid', EMAIL, MATRIC, 2);
    const r = checkBookingLimit([b, b], EMAIL, MATRIC, 1, NOW);
    assert.equal(r.emailCount, 2);
    assert.equal(r.matricCount, 2);
    assert.equal(r.allowed, true);
});

test('needs_attention counts only the tents it actually got', () => {
    const partly = booking('needs_attention', EMAIL, MATRIC, 3, { bookedStations: ['hall-a::x'] });
    const refunded = booking('needs_attention', EMAIL, MATRIC, 3, { bookedStations: [] });
    const r = checkBookingLimit([partly, refunded], EMAIL, MATRIC, 2, NOW);
    assert.equal(r.emailCount, 1);
    assert.equal(r.allowed, true);
});

test('a multi-tent booking counts every tent', () => {
    const r = checkBookingLimit([booking('pending', EMAIL, MATRIC, 2)], EMAIL, MATRIC, 2, NOW);
    assert.equal(r.emailCount, 2);
    assert.equal(r.allowed, false);
});

console.log(`\n${passed} passed`);
