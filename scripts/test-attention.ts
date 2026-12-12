// Checks the admin "needs attention" list (src/lib/attention.ts). No database.
// Run: npx tsx scripts/test-attention.ts

import assert from 'node:assert/strict';
import type { BookingRecord } from '../src/types/venue';
import { attentionAction, buildAttentionList, toAttentionItem } from '../src/lib/attention';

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

const NAMES = { 'nlng-front': 'NLNG Front', cbt: 'CBT' };

function booking(over: Partial<BookingRecord>): BookingRecord {
    return {
        paymentReference: 'TESA-1800000000000-1',
        stations: ['nlng-front::3', 'cbt::7'],
        email: 'ada@example.com',
        matricNumber: 'U2019/123456',
        name: 'Ada',
        phone: '08012345678',
        tentName: 'Ada Family',
        department: 'Civil',
        chairs: 1,
        tables: 0,
        fees: { tents: 13000, chairs: 2500, tables: 0, logistics: 3000 },
        amountExpected: 18500,
        currency: 'NGN',
        status: 'needs_attention',
        createdAt: 1_000,
        updatedAt: 2_000,
        ercasTransactionRef: 'ERCS|1|2',
        receiptSentAt: null,
        ...over,
    };
}

console.log('Needs-attention list');

test('stations taken: shows booked and unassigned tents with venue names', () => {
    const item = toAttentionItem(booking({
        needsAttentionReason: 'stations_taken',
        bookedStations: ['nlng-front::3'],
        unassignedStations: ['cbt::7'],
        amountPaid: 18500,
        confirmedAt: 5_000,
    }), NAMES);
    assert.equal(item.reason, 'stations_taken');
    assert.deepEqual(item.bookedTents, ['NLNG Front, Tent 3']);
    assert.deepEqual(item.unassignedTents, ['CBT, Tent 7']);
    assert.equal(item.at, 5_000);
    assert.match(attentionAction(item), /1 tent was taken.*Assign a replacement tent/);
});

test('several tents taken: plural wording', () => {
    const item = toAttentionItem(booking({ needsAttentionReason: 'stations_taken', unassignedStations: ['nlng-front::3', 'cbt::7'] }), NAMES);
    assert.match(attentionAction(item), /2 tents were taken.*replacement tents/);
});

test('short payment: no tents booked, says refund or collect the balance', () => {
    const item = toAttentionItem(booking({ needsAttentionReason: 'amount_mismatch', amountPaid: 9000, currencyPaid: 'NGN' }), NAMES);
    assert.equal(item.amountPaid, 9000);
    assert.deepEqual(item.bookedTents, []);
    assert.deepEqual(item.requestedTents, ['NLNG Front, Tent 3', 'CBT, Tent 7']);
    assert.match(attentionAction(item), /less than the booking cost/);
});

test('wrong currency is named in the action', () => {
    const item = toAttentionItem(booking({ needsAttentionReason: 'amount_mismatch', amountPaid: 18500, currencyPaid: 'USD' }), NAMES);
    assert.match(attentionAction(item), /USD instead of NGN/);
});

test('missing or odd fields never crash; unknown venue falls back to its slug', () => {
    const item = toAttentionItem(booking({
        needsAttentionReason: null,
        stations: ['gone-venue::2', 'bad-key'],
        unassignedStations: undefined,
        amountPaid: undefined,
        confirmedAt: undefined,
    }), NAMES);
    assert.equal(item.reason, 'unknown');
    assert.deepEqual(item.requestedTents, ['gone-venue, Tent 2', 'bad-key']);
    assert.deepEqual(item.unassignedTents, []);
    assert.equal(item.amountPaid, null);
    assert.equal(item.at, 2_000);
    assert.match(attentionAction(item), /Ercas dashboard/);
});

test('list keeps only needs_attention, oldest first', () => {
    const list = buildAttentionList([
        booking({ paymentReference: 'B', confirmedAt: 9_000 }),
        booking({ paymentReference: 'paid', status: 'paid' }),
        booking({ paymentReference: 'A', confirmedAt: 3_000 }),
        booking({ paymentReference: 'pending', status: 'pending' }),
    ], NAMES);
    assert.deepEqual(list.map(i => i.paymentReference), ['A', 'B']);
});

test('a short payment for a chairs-and-tables order says the order was not placed', () => {
    const item = toAttentionItem(booking({
        kind: 'extras', stations: [], linkedStations: ['cbt::7'], status: 'needs_attention', needsAttentionReason: 'amount_mismatch',
        amountPaid: 3500, currencyPaid: 'NGN',
    }), NAMES);
    assert.equal(item.kind, 'extras');
    assert.deepEqual(item.linkedTents, ['CBT, Tent 7']);
    assert.deepEqual(item.requestedTents, []);
    assert.equal(attentionAction(item), 'Paid less than the chairs and tables order cost. It was not placed: refund, or collect the balance and place it by hand.');
});

console.log(`\n${passed} passed`);
