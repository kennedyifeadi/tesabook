// Ercas Pay webhook: register https://tesabook.vercel.app/api/ercas/webhook
// in the Ercas dashboard (Settings → API Keys & Webhook).
//
// The body is only a trigger. We check its signature, then confirm the payment
// exactly like the callback page does: through the Ercas verify API, against the
// booking we saved at initiate time. Safe to receive the same event many times.

import { NextResponse } from 'next/server';
import { confirmPayment } from '@/lib/paymentConfirm';
import { isValidWebhookSignature, PAYMENT_REFERENCE_RE } from '@/lib/paymentLogic';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
    const rawBody = await request.text();

    const secret = process.env.ERCAS_WEBHOOK_SECRET || process.env.ERCAS_SECRET_KEY || '';
    if (!isValidWebhookSignature(rawBody, request.headers.get('signature'), secret)) {
        console.warn('Ercas webhook refused: missing or invalid signature header');
        return NextResponse.json({ received: false }, { status: 401 });
    }

    let payload: Record<string, unknown>;
    try {
        payload = JSON.parse(rawBody);
    } catch {
        return NextResponse.json({ received: false }, { status: 400 });
    }

    const reference = typeof payload.payment_reference === 'string' ? payload.payment_reference : '';
    if (!PAYMENT_REFERENCE_RE.test(reference)) {
        // Not one of our booking references: acknowledge so Ercas stops retrying.
        return NextResponse.json({ received: true, ignored: true });
    }
    const hint = typeof payload.transaction_reference === 'string' ? payload.transaction_reference : null;

    try {
        const result = await confirmPayment(reference, 'webhook', hint);
        return NextResponse.json({ received: true, status: result.status });
    } catch (e) {
        console.error('Ercas webhook processing failed for', reference, e instanceof Error ? e.message : e);
        // 500 lets Ercas retry; confirmPayment is idempotent.
        return NextResponse.json({ received: false }, { status: 500 });
    }
}
