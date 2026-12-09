// Proves firestore.rules against the Firestore emulator: browsers may read
// `sections` and nothing else, and may write nothing.
// Run: npm run test:emulator (needs Java; firebase-tools@13 works with Java 17, newer versions need Java 21)

import { readFileSync } from 'node:fs';
import {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment,
    type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
    collection, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc, type Firestore,
} from 'firebase/firestore';

let passed = 0;
async function test(name: string, fn: () => Promise<unknown>) {
    try {
        await fn();
        passed++;
        console.log(`  ok   ${name}`);
    } catch (e) {
        console.log(`  FAIL ${name}`);
        throw e;
    }
}

async function main() {
    const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
    const env: RulesTestEnvironment = await initializeTestEnvironment({
        projectId: 'demo-tesabook',
        firestore: { rules: readFileSync('firestore.rules', 'utf8'), host, port: Number(port) },
    });

    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async ctx => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'sections', 'hall-a'), { name: 'Hall A', capacity: 2, stations: [{ id: '1', status: 'booked' }, { id: '2', status: 'available' }] });
        await setDoc(doc(db, 'stationHolds', 'hall-a'), { holds: { '1': { paymentReference: 'TESA-1800000000000-1' } } });
        await setDoc(doc(db, 'bookings', 'TESA-1800000000000-1'), { email: 'ada@example.com', status: 'paid' });
    });

    const anon = env.unauthenticatedContext().firestore() as unknown as Firestore;
    const signedIn = env.authenticatedContext('some-user').firestore() as unknown as Firestore;

    console.log('Firestore rules (anonymous browser)');
    await test('read one section', () => assertSucceeds(getDoc(doc(anon, 'sections', 'hall-a'))));
    await test('list sections (the live onSnapshot query)', () => assertSucceeds(getDocs(collection(anon, 'sections'))));
    await test('create a section is denied', () => assertFails(setDoc(doc(anon, 'sections', 'new'), { name: 'x' })));
    await test('update a section is denied', () => assertFails(updateDoc(doc(anon, 'sections', 'hall-a'), { stations: [] })));
    await test('delete a section is denied', () => assertFails(deleteDoc(doc(anon, 'sections', 'hall-a'))));
    await test('read a booking is denied', () => assertFails(getDoc(doc(anon, 'bookings', 'TESA-1800000000000-1'))));
    await test('list bookings is denied', () => assertFails(getDocs(collection(anon, 'bookings'))));
    await test('write a booking is denied', () => assertFails(setDoc(doc(anon, 'bookings', 'x'), { status: 'paid' })));
    await test('read station holds is denied', () => assertFails(getDoc(doc(anon, 'stationHolds', 'hall-a'))));
    await test('list station holds is denied', () => assertFails(getDocs(collection(anon, 'stationHolds'))));
    await test('write station holds is denied', () => assertFails(setDoc(doc(anon, 'stationHolds', 'hall-a'), { holds: {} })));
    await test('any other collection is denied', async () => {
        await assertFails(getDoc(doc(anon, 'anything', 'x')));
        await assertFails(setDoc(doc(anon, 'anything', 'x'), { a: 1 }));
    });

    console.log('Firestore rules (signed-in user: no extra rights)');
    await test('read a section', () => assertSucceeds(getDoc(doc(signedIn, 'sections', 'hall-a'))));
    await test('update a section is denied', () => assertFails(updateDoc(doc(signedIn, 'sections', 'hall-a'), { stations: [] })));
    await test('read a booking is denied', () => assertFails(getDoc(doc(signedIn, 'bookings', 'TESA-1800000000000-1'))));

    await env.cleanup();
    console.log(`\n${passed} passed`);
}

main().then(() => process.exit(0), e => {
    console.error(e);
    process.exit(1);
});
