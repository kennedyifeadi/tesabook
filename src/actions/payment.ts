'use server';

import { adminDb } from '@/lib/firebaseAdmin';
import { readVenuesInTx, writeVenueInTx } from '@/lib/venueStore';
import { BookingRecord, Station } from '@/types/venue';
import { checkBookingLimit, MAX_TENTS_PER_PERSON, normalizeEmail, normalizeMatric } from '@/lib/bookingLimit';
import {
    BOOKINGS_COLLECTION,
    confirmPayment,
    failBooking,
    isPlausibleErcasRef,
    type PaymentStatusView,
} from '@/lib/paymentConfirm';
import {
    BOOKING_CURRENCY,
    isSaneEmail,
    isSettled,
    MAX_EXTRAS,
    normalizePhone,
    parseExtraCount,
    PAYMENT_REFERENCE_RE,
} from '@/lib/paymentLogic';

// Prices come from the one price list the pages show (src/utils/pricing.ts).
import { CHAIR_PRICE_PER_DOZEN as CHAIR_PRICE, CLEANING_FEE, LOGISTICS_FEE, TABLE_PRICE, TENT_PRICE, TENTS_PER_BOOKING } from '@/utils/pricing';

const MAX_TEXT = 120;

interface BookingResult {
    success: boolean;
    paymentUrl?: string;
    error?: string;
}

interface VerifyResult extends Partial<PaymentStatusView> {
    success: boolean;
    error?: string;
}

function text(formData: FormData, field: string): string {
    return String(formData.get(field) ?? '').trim();
}

/** The person's details, as every order asks for them. */
interface Person {
    email: string;
    matricNumber: string;
    tentName: string;
    name: string;
    department: string;
    phone: string;
    chairs: number;
    tables: number;
}

/** Validates the fields every order shares. Never trust the client. */
function readPerson(formData: FormData, opts: { departmentOptional?: boolean } = {}): { person: Person } | { error: string } {
    const email = normalizeEmail(text(formData, 'email'));
    const matricNumber = normalizeMatric(text(formData, 'matricNumber'));
    const tentName = text(formData, 'tentName');
    const name = text(formData, 'name');
    const department = text(formData, 'department');
    const phone = normalizePhone(text(formData, 'phone'));
    const chairs = parseExtraCount(formData.get('chairs'));
    const tables = parseExtraCount(formData.get('tables'));

    if (!email || !name || !tentName || !matricNumber || (!department && !opts.departmentOptional)) {
        return { error: "Please fill in every field." };
    }
    if ([name, tentName, department, matricNumber].some(v => v.length > MAX_TEXT)) {
        return { error: `Each field must be at most ${MAX_TEXT} characters.` };
    }
    if (!isSaneEmail(email)) {
        return { error: "Please enter a valid email address." };
    }
    if (!phone) {
        return { error: "Please enter a valid phone number (digits only, 10 to 15 of them)." };
    }
    if (chairs === null || tables === null) {
        return { error: `Chairs and tables must be whole numbers from 0 to ${MAX_EXTRAS}.` };
    }
    return { person: { email, matricNumber, tentName, name, department, phone, chairs, tables } };
}

function ercasConfig(): { ercasBaseUrl: string; baseUrl: string } | null {
    const ercasBaseUrl = process.env.NEXT_PUBLIC_ERCAS_BASE_URL;
    if (!process.env.ERCAS_SECRET_KEY || !ercasBaseUrl) {
        console.error("CRITICAL: ERCAS_SECRET_KEY or NEXT_PUBLIC_ERCAS_BASE_URL is missing.");
        return null;
    }
    return { ercasBaseUrl, baseUrl: process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000' };
}

function newPaymentReference(): string {
    return `TESA-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

/** The record both kinds of order start from: status pending, no Ercas reference yet. */
function pendingRecord(
    paymentReference: string,
    person: Person,
    fees: BookingRecord['fees'],
    extra: Pick<BookingRecord, 'kind' | 'stations'> & Partial<Pick<BookingRecord, 'linkedBookings' | 'linkedStations'>>
): BookingRecord {
    const now = Date.now();
    const amountExpected = fees.tents + fees.chairs + fees.tables + fees.logistics + (fees.cleaning ?? 0);
    return {
        paymentReference,
        ...extra,
        ...person,
        fees,
        amountExpected,
        currency: BOOKING_CURRENCY,
        status: 'pending',
        createdAt: now,
        updatedAt: now,
        ercasTransactionRef: null,
        receiptSentAt: null,
    };
}

/**
 * Asks Ercas for a checkout page for a saved pending booking. If none can be made,
 * the booking is failed at once (which frees any tents it locked).
 */
async function startCheckout(
    booking: BookingRecord,
    description: string,
    config: { ercasBaseUrl: string; baseUrl: string },
    failure: string
): Promise<BookingResult> {
    const { paymentReference } = booking;
    const payload = {
        amount: booking.amountExpected,
        paymentReference,
        paymentMethods: "card,bank-transfer,ussd,qrcode",
        customerName: booking.name,
        customerEmail: booking.email,
        customerPhoneNumber: booking.phone,
        redirectUrl: `${config.baseUrl}/payment/callback`,
        currency: BOOKING_CURRENCY,
        description,
        // Returned by Ercas in verify and webhooks: a second way to tie the payment to us.
        metadata: { paymentReference },
    };

    let checkoutUrl: string | null = null;
    let transactionRef: string | null = null;

    try {
        const response = await fetch(`${config.ercasBaseUrl}/payment/initiate`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${process.env.ERCAS_SECRET_KEY}`,
                'Content-Type': 'application/json',
                'Accept': 'application/json'
            },
            body: JSON.stringify(payload),
            cache: 'no-store',
            signal: AbortSignal.timeout(20_000),
        });

        const rawText = await response.text();
        let data: { requestSuccessful?: boolean; responseMessage?: string; responseBody?: Record<string, unknown> } | null = null;
        try {
            data = JSON.parse(rawText);
        } catch {
            console.error(`Ercas initiate returned non-JSON (HTTP ${response.status}) for ${paymentReference}`);
        }

        const body = data?.responseBody;
        if (response.ok && data?.requestSuccessful && body) {
            const echoedRef = body.paymentReference;
            const url = body.checkoutUrl;
            const txRef = body.transactionReference;
            if (echoedRef !== undefined && echoedRef !== paymentReference) {
                console.error(`Ercas initiate echoed a different paymentReference for ${paymentReference}`);
            } else if (typeof url !== 'string' || !url.startsWith('https://')) {
                console.error(`Ercas initiate returned no usable checkoutUrl for ${paymentReference}`);
            } else if (!isPlausibleErcasRef(txRef)) {
                console.error(`Ercas initiate returned no transactionReference for ${paymentReference}`);
            } else {
                checkoutUrl = url;
                transactionRef = txRef;
            }
        } else if (data) {
            // Ercas's own wording goes to the log only; the student sees `failure`.
            console.error(`Ercas initiate refused ${paymentReference} (HTTP ${response.status}): ${data.responseMessage ?? ''}`);
        }
    } catch (e) {
        console.error(`Ercas initiate error for ${paymentReference}:`, e instanceof Error ? e.message : e);
    }

    if (checkoutUrl && transactionRef) {
        try {
            // Verification will only accept a payment carrying this reference.
            await adminDb().collection(BOOKINGS_COLLECTION).doc(paymentReference).update({ ercasTransactionRef: transactionRef, updatedAt: Date.now() });
            return { success: true, paymentUrl: checkoutUrl };
        } catch (e) {
            console.error(`Could not save Ercas reference for ${paymentReference}:`, e instanceof Error ? e.message : e);
        }
    }

    // The student never got a checkout link, so nothing can be paid: free the tents now.
    try {
        await failBooking(paymentReference, 'INITIATE_FAILED');
    } catch (e) {
        console.error(`Could not release ${paymentReference} after initiate failure:`, e instanceof Error ? e.message : e);
    }
    return { success: false, error: failure };
}

/** A tent booking: one tent with its logistics and cleaning, and optional chairs and tables. */
export async function initiateBooking(formData: FormData, requestedStations: string[]): Promise<BookingResult> {
    const read = readPerson(formData);
    if ('error' in read) return { success: false, error: read.error };
    const { person } = read;

    const selectedStations = Array.from(new Set(
        (Array.isArray(requestedStations) ? requestedStations : [])
            .filter(id => typeof id === 'string' && /^[^:]+::[^:]+$/.test(id) && id.length <= 100)
    ));
    if (selectedStations.length === 0) {
        return { success: false, error: "Please pick at least one tent." };
    }
    if (selectedStations.length > TENTS_PER_BOOKING) {
        // Logistics and cleaning are paid per tent, so each tent is its own booking.
        return { success: false, error: `You can book one tent at a time (up to ${MAX_TENTS_PER_PERSON} in all). Book this one, then come back for the next.` };
    }

    const config = ercasConfig();
    if (!config) return { success: false, error: "Server Configuration Error" };

    // --- Price, worked out on the server only ---
    const paymentReference = newPaymentReference();
    const booking = pendingRecord(paymentReference, person, {
        tents: selectedStations.length * TENT_PRICE,
        chairs: person.chairs * CHAIR_PRICE,
        tables: person.tables * TABLE_PRICE,
        logistics: selectedStations.length * LOGISTICS_FEE,
        cleaning: selectedStations.length * CLEANING_FEE,
    }, { kind: 'tents', stations: selectedStations });
    const { email, matricNumber } = person;

    // --- Lock the stations and save the booking record, atomically ---
    try {
        const db = adminDb();
        const bookings = db.collection(BOOKINGS_COLLECTION);

        const bySlug: { [slug: string]: string[] } = {};
        selectedStations.forEach(id => {
            const [slug, stationId] = id.split('::');
            (bySlug[slug] ??= []).push(stationId);
        });

        await db.runTransaction(async (transaction) => {
            // Every read happens before any write (Firestore requires it).
            // This person's bookings, by email and by matric number. Reading them in the
            // transaction means a second booking for the same person can't slip past the limit.
            const byEmail = await transaction.get(bookings.where('email', '==', email));
            const byMatric = await transaction.get(bookings.where('matricNumber', '==', matricNumber));
            const venues = await readVenuesInTx(db, transaction, Object.keys(bySlug));

            // Booking limit (src/lib/bookingLimit.ts), counted in the same transaction as the lock.
            // Chairs-and-tables orders hold no tents, so they never count towards it.
            const limit = checkBookingLimit(
                [...byEmail.docs, ...byMatric.docs].map(d => d.data() as BookingRecord),
                email,
                matricNumber,
                selectedStations.length,
                Date.now()
            );
            if (!limit.allowed) {
                throw new Error(limit.message);
            }

            for (const [slug, stationIds] of Object.entries(bySlug)) {
                const venue = venues[slug];
                if (!venue) throw new Error(`Venue ${slug} not found`);
                const stations = venue.stations || [];
                for (const stationId of stationIds) {
                    const station = stations.find(s => s.id === stationId);
                    if (!station) throw new Error(`Tent ${stationId} not found`);
                    if (station.status !== 'available') {
                        throw new Error(`Tent ${stationId} is no longer available.`);
                    }
                }
            }

            // The public venue doc only learns "locked"; who locked it goes to stationHolds,
            // and the personal details stay in bookings/{paymentReference}.
            const lockedAt = Date.now();
            for (const [slug, stationIds] of Object.entries(bySlug)) {
                const updated = venues[slug].stations.map(s => stationIds.includes(s.id)
                    ? ({ id: s.id, status: 'locked', lockedAt, paymentReference } as Station)
                    : s);
                writeVenueInTx(db, transaction, slug, updated);
            }

            transaction.create(bookings.doc(paymentReference), booking);
        });
    } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        console.error("Booking lock failed:", message);
        return { success: false, error: message };
    }

    // --- Ercas: create the checkout ---
    let description = `Convocation Booking - ${selectedStations.length} Tent (${person.tentName})`;
    if (person.chairs > 0) description += `, ${person.chairs} Dozen Chairs`;
    if (person.tables > 0) description += `, ${person.tables} Tables`;
    description += ` + Logistics, Placement & Cleaning`;

    return startCheckout(
        booking,
        description,
        config,
        "We couldn't reach the payment service, so nothing was charged and your tent is still free. Please try again in a minute."
    );
}

/**
 * More chairs and tables later, tied to the matric number a tent was booked with.
 * That matric number must hold a paid tent booking. It pays only for the chairs and
 * tables: logistics and cleaning were paid with the tent.
 */
export async function initiateExtrasOrder(formData: FormData): Promise<BookingResult> {
    const read = readPerson(formData, { departmentOptional: true });
    if ('error' in read) return { success: false, error: read.error };
    const { person } = read;

    if (person.chairs === 0 && person.tables === 0) {
        return { success: false, error: "Add at least one dozen chairs or one table." };
    }

    const config = ercasConfig();
    if (!config) return { success: false, error: "Server Configuration Error" };

    const paymentReference = newPaymentReference();
    let booking: BookingRecord;
    try {
        const db = adminDb();
        // The tent bookings this order is tied to: paid, with at least one tent booked.
        const byMatric = await db.collection(BOOKINGS_COLLECTION).where('matricNumber', '==', person.matricNumber).get();
        const tentBookings = byMatric.docs
            .map(d => d.data() as BookingRecord)
            .filter(b => (b.kind ?? 'tents') === 'tents' && isSettled(b) && (b.bookedStations?.length ?? 0) > 0)
            .sort((a, b) => a.createdAt - b.createdAt);
        if (tentBookings.length === 0) {
            return {
                success: false,
                error: "We couldn't find a paid tent booking for this matric number. Use the matric number you booked your tent with.",
            };
        }

        booking = pendingRecord(paymentReference, {
            ...person,
            department: person.department || tentBookings[0].department,
        }, {
            tents: 0,
            chairs: person.chairs * CHAIR_PRICE,
            tables: person.tables * TABLE_PRICE,
            logistics: 0,
            cleaning: 0,
        }, {
            kind: 'extras',
            stations: [],
            linkedBookings: tentBookings.map(b => b.paymentReference),
            linkedStations: tentBookings.flatMap(b => b.bookedStations ?? []),
        });
        await db.collection(BOOKINGS_COLLECTION).doc(paymentReference).create(booking);
    } catch (e) {
        console.error("Chairs-and-tables order failed to save:", e instanceof Error ? e.message : e);
        return { success: false, error: "We couldn't save your order just now. Please try again in a minute." };
    }

    const parts = [
        person.chairs > 0 ? `${person.chairs} Dozen Chairs` : null,
        person.tables > 0 ? `${person.tables} Tables` : null,
    ].filter(Boolean).join(', ');

    return startCheckout(
        booking,
        `More Chairs and Tables - ${parts} for ${person.tentName} (${person.matricNumber})`,
        config,
        "We couldn't reach the payment service, so nothing was charged. Please try again in a minute."
    );
}

/**
 * Called by /payment/callback after Ercas redirects the student back.
 * Everything is decided from our `bookings` record and Ercas's own verify
 * response; `transRef` from the URL is only a fallback hint. Idempotent.
 */
export async function verifyTransaction(merchantReference: string, ercasReference?: string): Promise<VerifyResult> {
    if (typeof merchantReference !== 'string' || !PAYMENT_REFERENCE_RE.test(merchantReference)) {
        return { success: false, status: 'not_found', error: "Invalid payment reference" };
    }

    try {
        const view = await confirmPayment(merchantReference, 'callback', ercasReference ?? null);
        switch (view.status) {
            case 'paid':
                return { success: true, ...view };
            case 'needs_attention':
                // Money received: show it as received, not as a failure.
                return { success: true, ...view };
            case 'not_found':
                return { success: false, ...view, error: "No booking found for this reference." };
            case 'pending':
                return { success: false, ...view, error: "We're still confirming your payment with Ercas. Please refresh in a moment." };
            case 'failed':
                return { success: false, ...view, error: view.kind === 'extras' ? "Payment failed or was cancelled, so the order was not placed." : "Payment failed or was cancelled. Your tents have been released." };
            case 'expired':
                return { success: false, ...view, error: "This booking expired before a payment was confirmed. If you were charged, please contact the organisers with your reference." };
        }
    } catch (e) {
        console.error("Verification error for", merchantReference, e instanceof Error ? e.message : e);
        return { success: false, status: 'pending', error: "We couldn't check your payment just now. Please refresh in a moment." };
    }
}
