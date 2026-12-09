// Checks the booking-limit rule in src/lib/bookingLimit.ts. No database involved.
// Run: npx tsx scripts/test-booking-limit.ts

import assert from 'node:assert/strict';
import type { Station } from '../src/types/venue';
import { checkBookingLimit, MAX_TENTS_PER_PERSON } from '../src/lib/bookingLimit';
import { LOCK_TIMEOUT_MS } from '../src/utils/constants';

const NOW = 1_800_000_000_000;
let nextId = 1;

function station(status: Station['status'], email: string, matric: string, lockedAt?: number): Station {
    return {
        id: String(nextId++),
        status,
        ...(lockedAt !== undefined ? { lockedAt } : {}),
        bookedBy: { email, matricNumber: matric, name: 'Test', phone: '0', tentName: 'Tent' },
    };
}

const free = (): Station => ({ id: String(nextId++), status: 'available' });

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
    const r = checkBookingLimit([[free(), free()], []], EMAIL, MATRIC, 3, NOW);
    assert.deepEqual(r, { emailCount: 0, matricCount: 0, allowed: true, message: '' });
});

test('2 held + 1 requested is allowed', () => {
    const venues = [[station('booked', EMAIL, MATRIC)], [station('booked', EMAIL, MATRIC)]];
    assert.equal(checkBookingLimit(venues, EMAIL, MATRIC, 1, NOW).allowed, true);
});

test('2 held + 2 requested is refused', () => {
    const venues = [[station('booked', EMAIL, MATRIC)], [station('pending', EMAIL, MATRIC)]];
    const r = checkBookingLimit(venues, EMAIL, MATRIC, 2, NOW);
    assert.equal(r.allowed, false);
    assert.equal(r.emailCount, 2);
    assert.equal(r.matricCount, 2);
    assert.equal(r.message, 'This email address and matric number already hold 2 of 3 allowed tents, so you can book 1 more.');
});

test('3 held + 1 requested is refused', () => {
    const venues = [[station('booked', EMAIL, MATRIC), station('booked', EMAIL, MATRIC), station('booked', EMAIL, MATRIC)]];
    const r = checkBookingLimit(venues, EMAIL, MATRIC, 1, NOW);
    assert.equal(r.allowed, false);
    assert.match(r.message, /3 of 3 allowed tents, so no more tents can be booked\./);
});

test('same matric with a different email is refused', () => {
    const venues = [[station('booked', 'other@example.com', MATRIC), station('booked', 'third@example.com', MATRIC)]];
    const r = checkBookingLimit(venues, 'new@example.com', MATRIC, 2, NOW);
    assert.equal(r.emailCount, 0);
    assert.equal(r.matricCount, 2);
    assert.equal(r.allowed, false);
    assert.equal(r.message, 'This matric number already holds 2 of 3 allowed tents, so you can book 1 more.');
});

test('same email with a different matric is refused', () => {
    const venues = [[station('booked', EMAIL, 'U2019/000001')], [station('pending', EMAIL, 'U2019/000002')]];
    const r = checkBookingLimit(venues, EMAIL, 'U2019/999999', 2, NOW);
    assert.equal(r.emailCount, 2);
    assert.equal(r.matricCount, 0);
    assert.equal(r.allowed, false);
    assert.equal(r.message, 'This email address already holds 2 of 3 allowed tents, so you can book 1 more.');
});

test('email and matric are counted separately, not summed', () => {
    // 1 tent under this email, 1 under this matric, on different stations: each is at 1, so 2 more fit.
    const venues = [[station('booked', EMAIL, 'U2019/000001'), station('booked', 'other@example.com', MATRIC)]];
    const r = checkBookingLimit(venues, EMAIL, MATRIC, 2, NOW);
    assert.equal(r.emailCount, 1);
    assert.equal(r.matricCount, 1);
    assert.equal(r.allowed, true);
});

test('an expired lock does not count', () => {
    const expired = station('locked', EMAIL, MATRIC, NOW - LOCK_TIMEOUT_MS - 1);
    const r = checkBookingLimit([[expired, station('booked', EMAIL, MATRIC)]], EMAIL, MATRIC, 2, NOW);
    assert.equal(r.emailCount, 1);
    assert.equal(r.allowed, true);
});

test('a live lock counts (including exactly at the 15-minute mark)', () => {
    const live = station('locked', EMAIL, MATRIC, NOW - 60_000);
    const edge = station('locked', EMAIL, MATRIC, NOW - LOCK_TIMEOUT_MS);
    const r = checkBookingLimit([[live, edge]], EMAIL, MATRIC, 2, NOW);
    assert.equal(r.emailCount, 2);
    assert.equal(r.matricCount, 2);
    assert.equal(r.allowed, false);
});

test('an available station with leftover bookedBy does not count', () => {
    const leftovers = [station('available', EMAIL, MATRIC), station('available', EMAIL, MATRIC), station('available', EMAIL, MATRIC)];
    const r = checkBookingLimit([leftovers], EMAIL, MATRIC, 3, NOW);
    assert.deepEqual(r, { emailCount: 0, matricCount: 0, allowed: true, message: '' });
});

test('case and whitespace differences in email and matric still match', () => {
    const venues = [
        [station('booked', '  Ada@Example.COM ', 'u2019/ 123456')],
        [station('pending', 'ADA@example.com', ' U 2019/123456 ')],
    ];
    const r = checkBookingLimit(venues, ' ada@EXAMPLE.com', 'u2019 /123456 ', 2, NOW);
    assert.equal(r.emailCount, 2);
    assert.equal(r.matricCount, 2);
    assert.equal(r.allowed, false);
});

test('tentName is not an identifier', () => {
    const s = station('booked', 'other@example.com', 'U2019/000001');
    s.bookedBy!.tentName = 'Tent';
    const r = checkBookingLimit([[s, s, s]], EMAIL, MATRIC, 3, NOW);
    assert.equal(r.allowed, true);
});

console.log(`\n${passed} passed`);
