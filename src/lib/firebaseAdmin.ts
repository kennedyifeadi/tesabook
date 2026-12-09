// Firebase Admin SDK: the only way the server reads or writes Firestore.
// It bypasses the security rules (firestore.rules), so it must never reach the browser.
//
// Credential: FIREBASE_SERVICE_ACCOUNT_BASE64 = the service-account JSON key file,
// base64-encoded on one line (Firebase console → Project settings → Service accounts
// → Generate new private key). Set it in .env.local and in Vercel; never commit it.
//
// For local tests against the Firestore emulator, set FIRESTORE_EMULATOR_HOST
// instead; no credential is needed then.

import 'server-only';
import { cert, getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

const APP_NAME = 'tesabook-admin';

function readServiceAccount(): { projectId: string; clientEmail: string; privateKey: string } | null {
    const encoded = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64?.trim();
    if (!encoded) return null;

    let parsed: Record<string, unknown>;
    try {
        parsed = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
    } catch {
        throw new Error('FIREBASE_SERVICE_ACCOUNT_BASE64 is not base64-encoded JSON.');
    }
    const { project_id, client_email, private_key } = parsed;
    if (typeof project_id !== 'string' || typeof client_email !== 'string' || typeof private_key !== 'string') {
        throw new Error('FIREBASE_SERVICE_ACCOUNT_BASE64 is missing project_id, client_email or private_key.');
    }
    return { projectId: project_id, clientEmail: client_email, privateKey: private_key };
}

function adminApp(): App {
    if (getApps().some(a => a.name === APP_NAME)) return getApp(APP_NAME);

    const account = readServiceAccount();
    if (account) {
        return initializeApp({ credential: cert(account), projectId: account.projectId }, APP_NAME);
    }
    if (process.env.FIRESTORE_EMULATOR_HOST) {
        const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT || 'demo-tesabook';
        return initializeApp({ projectId }, APP_NAME);
    }
    throw new Error('Firestore is not configured on the server: set FIREBASE_SERVICE_ACCOUNT_BASE64.');
}

let db: Firestore | null = null;

/** The server's Firestore handle. Created on first use, so a build without the key still succeeds. */
export function adminDb(): Firestore {
    if (!db) db = getFirestore(adminApp());
    return db;
}
