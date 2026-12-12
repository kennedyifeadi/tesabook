'use client';

import { useEffect, useRef, useState, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { verifyTransaction } from '@/actions/payment';

type Result = Awaited<ReturnType<typeof verifyTransaction>>;
type ViewState = 'loading' | 'paid' | 'attention' | 'pending' | 'error';

const AUTO_RETRIES = 4;
const RETRY_DELAY_MS = 5000;

function CallbackContent() {
    const searchParams = useSearchParams();
    const router = useRouter();
    const [checked, setChecked] = useState<ViewState>('loading');
    const [result, setResult] = useState<Result | null>(null);
    const [checkedMessage, setCheckedMessage] = useState('');
    // Bumping this re-runs the check (auto-retry while pending, or the "Check again" button).
    const [attempt, setAttempt] = useState(0);
    const autoRetries = useRef(0);

    const reference = searchParams.get('reference');
    // Ercas's own transaction reference. Only a hint: the server checks the payment
    // against the booking it saved, never against the URL alone.
    const ercasRef = searchParams.get('transRef');

    const view: ViewState = reference ? checked : 'error';
    const message = reference ? checkedMessage : 'Missing payment reference';

    useEffect(() => {
        if (!reference) return;
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | null = null;

        verifyTransaction(reference, ercasRef || undefined)
            .then(res => {
                if (cancelled) return;
                setResult(res);
                if (res.status === 'paid') {
                    setChecked('paid');
                } else if (res.status === 'needs_attention') {
                    setChecked('attention');
                } else if (res.status === 'pending') {
                    setChecked('pending');
                    setCheckedMessage(res.error || "We're still confirming your payment.");
                    if (autoRetries.current < AUTO_RETRIES) {
                        autoRetries.current += 1;
                        timer = setTimeout(() => setAttempt(a => a + 1), RETRY_DELAY_MS);
                    }
                } else {
                    setChecked('error');
                    setCheckedMessage(res.error || 'Payment verification failed');
                }
            })
            .catch(() => {
                if (cancelled) return;
                setChecked('pending');
                setCheckedMessage("We couldn't reach the server. Please refresh in a moment.");
            });

        return () => {
            cancelled = true;
            if (timer) clearTimeout(timer);
        };
    }, [reference, ercasRef, attempt]);

    const checkAgain = () => {
        autoRetries.current = AUTO_RETRIES; // manual from here on
        setChecked('loading');
        setAttempt(a => a + 1);
    };

    const card = 'bg-white p-8 rounded-xl shadow-sm text-center max-w-md w-full';

    if (view === 'loading') {
        return (
            <div className="min-h-screen flex items-center justify-center bg-slate-50">
                <div className={`${card} border border-slate-100`}>
                    <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-indigo-600 mx-auto mb-4"></div>
                    <h2 className="text-xl font-semibold text-slate-800">Verifying Payment</h2>
                    <p className="text-slate-500 mt-2">Please wait while we confirm your booking...</p>
                </div>
            </div>
        );
    }

    if (view === 'pending') {
        return (
            <div className="min-h-screen flex items-center justify-center bg-slate-50">
                <div className={`${card} border-t-4 border-amber-400`}>
                    <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-amber-500 mx-auto mb-4"></div>
                    <h2 className="text-2xl font-bold text-slate-800 mb-2">Still confirming</h2>
                    <p className="text-slate-600 mb-2">{message}</p>
                    <p className="text-slate-500 text-sm mb-6">
                        Don&apos;t pay again. If your payment went through, {result?.kind === 'extras' ? 'your order stands' : 'your tent stays reserved'} and you&apos;ll get an email receipt.
                    </p>
                    {reference && <p className="text-xs text-slate-400 mb-4">Ref: {reference}</p>}
                    <button
                        onClick={checkAgain}
                        className="w-full py-3 px-4 bg-slate-900 hover:bg-slate-800 text-white rounded-lg font-medium transition-colors"
                    >
                        Check again
                    </button>
                </div>
            </div>
        );
    }

    if (view === 'error') {
        return (
            <div className="min-h-screen flex items-center justify-center bg-slate-50">
                <div className={`${card} border-t-4 border-red-500`}>
                    <div className="h-16 w-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
                        <svg className="w-8 h-8 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </div>
                    <h2 className="text-2xl font-bold text-slate-800 mb-2">Payment Not Completed</h2>
                    <p className="text-slate-600 mb-6">{message}</p>
                    {reference && <p className="text-xs text-slate-400 mb-4">Ref: {reference}</p>}
                    <button
                        onClick={() => router.push('/book')}
                        className="w-full py-3 px-4 bg-slate-900 hover:bg-slate-800 text-white rounded-lg font-medium transition-colors"
                    >
                        Try Again
                    </button>
                </div>
            </div>
        );
    }

    if (view === 'attention') {
        return (
            <div className="min-h-screen flex items-center justify-center bg-slate-50">
                <div className={`${card} shadow-lg border-t-4 border-amber-500`}>
                    <h2 className="text-2xl font-bold text-slate-800 mb-2">Payment Received</h2>
                    <p className="text-slate-600 mb-4">
                        Thank you, we have your payment. {result?.kind === 'extras'
                            ? 'An admin needs to review this chairs and tables order and will contact you.'
                            : result?.unassignedStations?.length
                            ? 'Some of the tents you picked were taken while your payment was being confirmed, so an admin will assign you a tent and contact you.'
                            : 'An admin needs to review this booking and will contact you.'}{' '}
                        You don&apos;t need to pay again. We&apos;ve sent you an email.
                    </p>
                    <div className="bg-slate-50 rounded-lg p-4 mb-6 text-left text-sm text-slate-600 space-y-1">
                        {typeof result?.amountPaid === 'number' && (
                            <p><span className="font-semibold">Amount Paid:</span> ₦{result.amountPaid.toLocaleString()}</p>
                        )}
                        {!!result?.stations?.length && (
                            <p><span className="font-semibold">Booked:</span> {result.stations.join(', ')}</p>
                        )}
                        <p><span className="font-semibold">Ref:</span> {result?.paymentReference}</p>
                    </div>
                    <button
                        onClick={() => router.push('/book')}
                        className="w-full py-3 px-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-medium transition-colors"
                    >
                        Return to Home
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50">
            <div className={`${card} shadow-lg border-t-4 border-green-500`}>
                <div className="h-16 w-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
                    <svg className="w-8 h-8 text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                </div>
                <h2 className="text-2xl font-bold text-slate-800 mb-2">
                    {result?.kind === 'extras' ? 'Order Confirmed!' : 'Booking Confirmed!'}
                </h2>
                <p className="text-slate-600 mb-6">
                    {result?.kind === 'extras'
                        ? 'Thank you! Your chairs and tables are ordered and we will bring them to your tent. A receipt has been sent to your email.'
                        : 'Thank you! Your tent has been reserved. A receipt has been sent to your email.'}
                </p>
                <div className="bg-slate-50 rounded-lg p-4 mb-6 text-left text-sm text-slate-600 space-y-1">
                    {typeof result?.amountPaid === 'number' && (
                        <p><span className="font-semibold">Amount Paid:</span> ₦{result.amountPaid.toLocaleString()}</p>
                    )}
                    {!!result?.stations?.length && (
                        <p><span className="font-semibold">Tents:</span> {result.stations.join(', ')}</p>
                    )}
                    {result?.kind === 'extras' && (
                        <p>
                            <span className="font-semibold">Ordered:</span> {result.chairs ?? 0} dozen chairs, {result.tables ?? 0} tables
                            {result.linkedTents?.length ? ` for ${result.linkedTents.join(', ')}` : ''}
                        </p>
                    )}
                    <p><span className="font-semibold">Ref:</span> {result?.paymentReference}</p>
                </div>
                <button
                    onClick={() => router.push('/book')}
                    className="w-full py-3 px-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-medium transition-colors"
                >
                    Return to Home
                </button>
            </div>
        </div>
    );
}

export default function PaymentCallbackPage() {
    return (
        <Suspense fallback={<div>Loading...</div>}>
            <CallbackContent />
        </Suspense>
    );
}
