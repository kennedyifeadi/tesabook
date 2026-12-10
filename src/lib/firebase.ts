// Browser Firestore client: READ-ONLY, for the live availability grid
// (src/hooks/useRealTimeSections.ts). The Firestore rules (firestore.rules) let
// browsers read `sections` and nothing else, and write nothing at all.
// Server code must use the Admin SDK in src/lib/firebaseAdmin.ts instead.
import { initializeApp, getApps, getApp } from "firebase/app";
import { connectFirestoreEmulator, getFirestore } from "firebase/firestore";
import { getAnalytics, isSupported, type Analytics } from "firebase/analytics";

const firebaseConfig = {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
    measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID
};

const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();
const db = getFirestore(app);

// Local testing only: NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 points the
// browser at the Firestore emulator instead of the live database. Never set on Vercel.
const emulatorHost = process.env.NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST;
const flag = globalThis as { __tesaEmulatorConnected?: boolean };
if (emulatorHost && !flag.__tesaEmulatorConnected) {
    const [host, port] = emulatorHost.split(":");
    connectFirestoreEmulator(db, host, Number(port));
    flag.__tesaEmulatorConnected = true;
}

let analytics: Analytics | null = null;
if (typeof window !== "undefined") {
    isSupported().then((supported) => {
        if (supported) {
            analytics = getAnalytics(app);
        }
    });
}

export { app, db, analytics };
