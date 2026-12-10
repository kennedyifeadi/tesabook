// Checks how stations are split into public data and server-only holds
// (src/lib/stationData.ts) and the one-off migration plan (src/lib/stationMigration.ts).
// No database involved. Run: npx tsx scripts/test-station-data.ts

import assert from 'node:assert/strict';
import type { Station } from '../src/types/venue';
import { hasPrivateFields, joinStations, splitStations } from '../src/lib/stationData';
import { planVenueMigration, type RawStation } from '../src/lib/stationMigration';
import { CHAIR_PRICE_PER_DOZEN, LOGISTICS_FEE, TABLE_PRICE, TENT_PRICE } from '../src/utils/pricing';

const NOW = 1_800_000_000_000;
const REF = 'TESA-1800000000000-42';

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

const person = {
    email: ' Ada@Example.com ', name: 'Ada', phone: '08012345678', matricNumber: 'u2019/ 123456', tentName: 'Ada Family',
    department: 'Civil', rentals: { chairs: 2, tables: 1 }, fees: { base: 6500, logistics: 3000, rentalTotal: 7000 },
};

console.log('Public stations and holds');

test('split keeps only id and status in public data', () => {
    const stations: Station[] = [
        { id: '1', status: 'available' },
        { id: '2', status: 'locked', lockedAt: NOW, paymentReference: REF },
        { id: '3', status: 'booked', paymentReference: REF, bookedBy: person },
    ];
    const split = splitStations(stations);
    assert.deepEqual(split.stations, [
        { id: '1', status: 'available' }, { id: '2', status: 'locked' }, { id: '3', status: 'booked' },
    ]);
    assert.deepEqual(split.holds, { '2': { paymentReference: REF, lockedAt: NOW }, '3': { paymentReference: REF } });
    assert.ok(split.stations.every(s => !hasPrivateFields(s)));
    assert.ok(!JSON.stringify(split).includes('Ada'), 'no personal data anywhere in the split');
});

test('join puts holds back, and split(join(x)) is stable', () => {
    const joined = joinStations(
        [{ id: '1', status: 'available' }, { id: '2', status: 'locked' }, { id: '3', status: 'booked' }],
        { '2': { paymentReference: REF, lockedAt: NOW }, '3': { paymentReference: REF } }
    );
    assert.deepEqual(joined, [
        { id: '1', status: 'available' },
        { id: '2', status: 'locked', paymentReference: REF, lockedAt: NOW },
        { id: '3', status: 'booked', paymentReference: REF },
    ]);
    const again = splitStations(joined);
    assert.deepEqual(joinStations(again.stations, again.holds), joined);
});

test('join ignores a hold left on an available station', () => {
    const joined = joinStations([{ id: '1', status: 'available' }], { '1': { paymentReference: REF } });
    assert.deepEqual(joined, [{ id: '1', status: 'available' }]);
});

test('join reads old, unmigrated station fields when there is no hold', () => {
    const old = [{ id: '2', status: 'locked', lockedAt: NOW, paymentReference: REF, bookedBy: person }] as unknown as Station[];
    assert.deepEqual(joinStations(old, undefined), [{ id: '2', status: 'locked', paymentReference: REF, lockedAt: NOW }]);
});

test('a hold wins over old fields left on the station', () => {
    const old = [{ id: '2', status: 'locked', paymentReference: 'TESA-1-1' }] as unknown as Station[];
    assert.equal(joinStations(old, { '2': { paymentReference: REF } })[0].paymentReference, REF);
});

console.log('Migration plan');

test('an already clean venue plans no change', () => {
    const plan = planVenueMigration('hall-a', [{ id: '1', status: 'available' }, { id: '2', status: 'available' }], undefined, new Set(), NOW);
    assert.equal(plan.changed, false);
    assert.deepEqual(plan.newBookings, []);
});

test('a migrated venue plans no change the second time', () => {
    const raw: RawStation[] = [{ id: '1', status: 'booked', paymentReference: REF, lockedAt: NOW - 1000, bookedBy: person }];
    const first = planVenueMigration('hall-a', raw, undefined, new Set([REF]), NOW);
    assert.equal(first.changed, true);
    const second = planVenueMigration('hall-a', first.stations as RawStation[], first.holds, new Set([REF]), NOW);
    assert.equal(second.changed, false);
});

test('booked station with an existing booking record: stripped, hold kept, no new record', () => {
    const raw: RawStation[] = [
        { id: '1', status: 'booked', paymentReference: REF, lockedAt: NOW - 1000, bookedBy: person },
        { id: '2', status: 'available', bookedBy: person, paymentReference: 'TESA-1-1' }, // leftovers
    ];
    const plan = planVenueMigration('hall-a', raw, undefined, new Set([REF]), NOW);
    assert.deepEqual(plan.stations, [{ id: '1', status: 'booked' }, { id: '2', status: 'available' }]);
    assert.deepEqual(plan.holds, { '1': { paymentReference: REF, lockedAt: NOW - 1000 } });
    assert.deepEqual(plan.newBookings, []);
    assert.deepEqual(plan.strippedStationIds, ['1', '2']);
    assert.deepEqual(plan.warnings, []);
});

test('booked stations with no booking record become one paid booking per reference', () => {
    const raw: RawStation[] = [
        { id: '1', status: 'booked', paymentReference: REF, lockedAt: NOW - 5000, bookedBy: person },
        { id: '2', status: 'booked', paymentReference: REF, lockedAt: NOW - 4000, bookedBy: person },
    ];
    const plan = planVenueMigration('hall-a', raw, undefined, new Set(), NOW);
    assert.equal(plan.newBookings.length, 1);
    const b = plan.newBookings[0];
    assert.equal(b.paymentReference, REF);
    assert.equal(b.status, 'paid');
    assert.deepEqual(b.stations, ['hall-a::1', 'hall-a::2']);
    assert.deepEqual(b.bookedStations, ['hall-a::1', 'hall-a::2']);
    assert.equal(b.email, 'ada@example.com');
    assert.equal(b.matricNumber, 'U2019/123456');
    assert.equal(b.amountExpected, 2 * TENT_PRICE + 2 * CHAIR_PRICE_PER_DOZEN + TABLE_PRICE + LOGISTICS_FEE);
    assert.equal(b.createdAt, NOW - 5000);
    assert.equal(b.receiptSentAt, NOW, 'never re-send a receipt for an old booking');
    assert.equal(b.migratedAt, NOW);
});

test('a locked station without a reference gets a LEGACY reference and a pending record', () => {
    const raw: RawStation[] = [{ id: '7', status: 'locked', lockedAt: NOW - 1000, bookedBy: person }];
    const plan = planVenueMigration('hall-a', raw, undefined, new Set(), NOW);
    assert.deepEqual(plan.holds, { '7': { paymentReference: 'LEGACY-hall-a-7', lockedAt: NOW - 1000 } });
    assert.equal(plan.newBookings[0].paymentReference, 'LEGACY-hall-a-7');
    assert.equal(plan.newBookings[0].status, 'pending');
    assert.equal(plan.newBookings[0].receiptSentAt, null);
});

test('a held station with no owner at all is reported, not invented', () => {
    const plan = planVenueMigration('hall-a', [{ id: '3', status: 'booked' }], undefined, new Set(), NOW);
    assert.deepEqual(plan.holds, {});
    assert.equal(plan.warnings.length, 1);
});

console.log(`\n${passed} passed`);
