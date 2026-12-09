'use client';
import { useState } from 'react';
import { seedDatabase } from '@/app/seed/actions';
import { SEED_CONFIRMATION_PHRASE } from '@/app/seed/confirmation';

export default function SeederButton() {
    const [loading, setLoading] = useState(false);
    const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
    const [confirmation, setConfirmation] = useState('');

    const confirmed = confirmation === SEED_CONFIRMATION_PHRASE;

    const handleSeed = async () => {
        if (!confirmed) return;
        setLoading(true);
        setStatus({ ok: true, text: 'Seeding...' });
        try {
            const results = await seedDatabase(confirmation);
            const firstError = results.find(r => r.status === 'error');

            if (firstError) {
                setStatus({ ok: false, text: `Failed (${firstError.name}): ${firstError.error || 'Unknown error'}` });
            } else {
                setStatus({ ok: true, text: 'Seeding complete! Check Firestore.' });
                setConfirmation('');
            }
        } catch (error) {
            setStatus({ ok: false, text: `System Error: ${error instanceof Error ? error.message : String(error)}` });
            console.error(error);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="flex flex-col items-center gap-4">
            <label htmlFor="seed-confirmation" className="text-sm text-slate-600">
                Type <code className="bg-rose-50 px-1 py-0.5 rounded text-rose-700 font-semibold">{SEED_CONFIRMATION_PHRASE}</code> to enable the button
            </label>
            <input
                id="seed-confirmation"
                type="text"
                value={confirmation}
                onChange={(e) => setConfirmation(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-center text-slate-900 focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-200"
            />
            <button
                onClick={handleSeed}
                disabled={loading || !confirmed}
                className="bg-rose-600 text-white px-6 py-3 rounded-xl font-medium disabled:opacity-50 disabled:cursor-not-allowed hover:bg-rose-700 transition shadow-sm"
            >
                {loading ? 'Seeding...' : 'Erase all bookings and reseed'}
            </button>
            {status && <p className={`mt-2 text-sm ${status.ok ? 'text-emerald-600' : 'text-rose-500'}`}>{status.text}</p>}
        </div>
    );
}
