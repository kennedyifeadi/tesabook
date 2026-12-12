import { AlertTriangle, Mail, Phone, Hash } from 'lucide-react';
import { attentionAction, type AttentionItem } from '@/lib/attention';

const naira = (amount: number | null) =>
    amount === null
        ? 'unknown'
        : new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(amount);

const when = (ts: number) =>
    ts ? new Date(ts).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' }) : 'N/A';

function TentList({ label, tents, tone }: { label: string; tents: string[]; tone: 'ok' | 'warn' | 'muted' }) {
    if (tents.length === 0) return null;
    const colour = tone === 'ok' ? 'text-emerald-700' : tone === 'warn' ? 'text-amber-800 font-semibold' : 'text-slate-600';
    return (
        <p className="text-sm">
            <span className="text-slate-500">{label}: </span>
            <span className={colour}>{tents.join(' · ')}</span>
        </p>
    );
}

/**
 * Paid bookings that could not be completed automatically. Hidden when there are none.
 * `items` is null when they could not be loaded: say so rather than show nothing.
 */
export default function AttentionPanel({ items }: { items: AttentionItem[] | null }) {
    if (items === null) {
        return (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800">
                Could not load the payments that need attention. Refresh the page to try again.
            </div>
        );
    }
    if (items.length === 0) return null;

    return (
        <section aria-labelledby="attention-heading" className="rounded-2xl border border-amber-200 bg-amber-50/60 overflow-hidden">
            <div className="px-6 py-4 border-b border-amber-200 flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-600 mt-0.5 shrink-0" aria-hidden />
                <div>
                    <h2 id="attention-heading" className="text-lg font-bold text-amber-900">
                        {items.length} {items.length === 1 ? 'payment needs' : 'payments need'} your attention
                    </h2>
                    <p className="text-sm text-amber-800">
                        These students paid, but their booking could not be completed automatically. They have been emailed
                        that an admin will contact them.
                    </p>
                </div>
            </div>

            <ul className="divide-y divide-amber-100">
                {items.map(item => (
                    <li key={item.paymentReference} className="px-6 py-4 bg-white/70 space-y-3">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                            <p className="font-semibold text-slate-900">
                                {item.name || 'Unnamed'}
                                {item.tentName ? <span className="font-normal text-slate-500"> · {item.tentName}</span> : null}
                            </p>
                            <p className="text-xs text-slate-500 tabular-nums">Confirmed {when(item.at)}</p>
                        </div>

                        <p className="text-sm text-amber-900 bg-amber-100/70 rounded-lg px-3 py-2">{attentionAction(item)}</p>

                        <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
                            <div className="space-y-1">
                                <TentList label="Booked" tents={item.bookedTents} tone="ok" />
                                <TentList label="Needs a tent" tents={item.unassignedTents} tone="warn" />
                                {item.reason === 'amount_mismatch' ? (
                                    <TentList label="Requested (released)" tents={item.requestedTents} tone="muted" />
                                ) : null}
                                <p className="text-sm">
                                    <span className="text-slate-500">Paid: </span>
                                    <span className="tabular-nums text-slate-900">
                                        {naira(item.amountPaid)}
                                        {item.currencyPaid && item.currencyPaid !== 'NGN' ? ` (${item.currencyPaid})` : ''}
                                    </span>
                                    <span className="text-slate-500"> of </span>
                                    <span className="tabular-nums text-slate-900">{naira(item.amountExpected)}</span>
                                </p>
                                {item.kind === 'extras' ? (
                                    <p className="text-sm text-slate-600">
                                        Chairs and tables order: {item.chairs} dozen chairs, {item.tables} tables
                                        {item.linkedTents.length ? ` for ${item.linkedTents.join(' · ')}` : ''}
                                    </p>
                                ) : item.chairs > 0 || item.tables > 0 ? (
                                    <p className="text-sm text-slate-600">
                                        Extras: {item.chairs} dozen chairs, {item.tables} tables
                                    </p>
                                ) : null}
                            </div>

                            <div className="space-y-1 text-sm min-w-0">
                                {item.email ? (
                                    <a href={`mailto:${item.email}`} className="flex items-center gap-2 text-indigo-700 hover:underline break-all">
                                        <Mail className="w-4 h-4 shrink-0 text-slate-400" aria-hidden />
                                        {item.email}
                                    </a>
                                ) : null}
                                {item.phone ? (
                                    <a href={`tel:${item.phone}`} className="flex items-center gap-2 text-indigo-700 hover:underline">
                                        <Phone className="w-4 h-4 shrink-0 text-slate-400" aria-hidden />
                                        {item.phone}
                                    </a>
                                ) : null}
                                <p className="flex items-center gap-2 text-slate-700">
                                    <Hash className="w-4 h-4 shrink-0 text-slate-400" aria-hidden />
                                    {item.matricNumber || 'No matric'}{item.department ? ` · ${item.department}` : ''}
                                </p>
                            </div>
                        </div>

                        <p className="text-xs text-slate-500 break-all select-all">
                            Ref {item.paymentReference}
                            {item.ercasTransactionRef ? ` · Ercas ${item.ercasTransactionRef}` : ''}
                        </p>
                    </li>
                ))}
            </ul>
        </section>
    );
}
