'use client';

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { collection, onSnapshot } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { db } from '@/lib/firebase';
import { SECTIONS_COLLECTION } from '@/lib/stationData';
import type { StationStatus } from '@/types/venue';

/**
 * The live count of booked tents, read straight from `sections` (each tent's id
 * and status only, readable by anyone). Every tent spot is one square in the strip;
 * when a booking is paid somewhere, its square fills and the number rolls up.
 */

interface Spot {
    key: string;
    status: StationStatus;
    /** First spot of its tent area: a slightly wider gap before it. */
    groupStart: boolean;
}

interface Tally {
    spots: Spot[];
    booked: number;
    held: number;
    total: number;
}

function tally(docs: { name?: string; stations?: { id: string | number; status: StationStatus }[] }[]): Tally {
    const venues = [...docs].sort((a, b) => (b.stations?.length ?? 0) - (a.stations?.length ?? 0) || String(a.name).localeCompare(String(b.name)));
    const spots: Spot[] = [];
    let booked = 0;
    let held = 0;
    for (const v of venues) {
        (v.stations ?? []).forEach((s, i) => {
            spots.push({ key: `${v.name}-${s.id}`, status: s.status, groupStart: i === 0 && spots.length > 0 });
            if (s.status === 'booked') booked++;
            else if (s.status === 'locked' || s.status === 'pending') held++;
        });
    }
    return { spots, booked, held, total: spots.length };
}

/** One digit as a column of 0-9 that slides to the right place. */
function Digit({ d }: { d: number }) {
    return (
        <span className="relative inline-block h-[1em] w-[0.6em] overflow-hidden align-top">
            <span className="counter-digit absolute inset-x-0 top-0 flex flex-col" style={{ transform: `translateY(${-d}em)` }}>
                {Array.from({ length: 10 }, (_, n) => (
                    <span key={n} className="block h-[1em] text-center leading-none">
                        {n}
                    </span>
                ))}
            </span>
        </span>
    );
}

export default function TentCounter() {
    const [data, setData] = useState<Tally | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        const unsubscribe = onSnapshot(
            collection(db, SECTIONS_COLLECTION),
            snap => setData(tally(snap.docs.map(d => d.data()))),
            err => {
                console.error('Tent counter:', err);
                setFailed(true);
            },
        );
        return () => unsubscribe();
    }, []);

    if (failed) return null;

    const booked = data?.booked ?? 0;
    const open = data ? data.total - data.booked - data.held : 0;
    const digits = String(booked).split('').map(Number);

    return (
        <section id="live" aria-labelledby="live-title" className="py-20 sm:py-28">
            <div className="site-wrap">
                <div className="flex flex-wrap items-center justify-between gap-4">
                    <h2 id="live-title" className="text-[clamp(1.5rem,2.4vw,2rem)] font-semibold tracking-[-0.02em]">
                        Tents booked so far
                    </h2>
                    <p className="inline-flex items-center gap-2 rounded-full border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-600">
                        <span className="live-dot relative size-2 rounded-full bg-emerald-500" aria-hidden />
                        Updates live
                    </p>
                </div>

                <div className="mt-8 grid gap-8 md:grid-cols-12 md:items-end md:gap-10">
                    <p className="md:col-span-7">
                        <span className="sr-only" aria-live="polite">
                            {data ? `${booked} of ${data.total} tents booked` : 'Loading the tent count'}
                        </span>
                        <span aria-hidden className="flex items-end gap-4 font-semibold tracking-[-0.06em] tabular-nums">
                            <span className={`flex text-[clamp(6rem,15vw,12.5rem)] leading-none text-brand transition-opacity duration-500 ${data ? 'opacity-100' : 'opacity-0'}`}>
                                {digits.map((d, i) => (
                                    <Digit key={digits.length - i} d={d} />
                                ))}
                            </span>
                            <span className="pb-[0.35em] text-[clamp(1.5rem,3vw,2.5rem)] leading-none tracking-[-0.03em] text-slate-400">
                                of {data?.total ?? '…'}
                            </span>
                        </span>
                    </p>
                    <div className="flex flex-col gap-4 md:col-span-5 md:items-end md:pb-4 md:text-right">
                        <p className="text-[17px] leading-relaxed text-slate-600">
                            {data ? (
                                <>
                                    <span className="font-semibold text-slate-950">{open} {open === 1 ? 'tent' : 'tents'}</span> still open
                                    {data.held > 0 && <>, {data.held} being paid for right now</>}.
                                </>
                            ) : (
                                ' '
                            )}
                        </p>
                        <Link
                            href="/book"
                            className="btn-step inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-brand px-6 text-[15px] font-semibold text-white shadow-sm hover:bg-brand-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand sm:w-auto"
                        >
                            Book a tent
                            <ArrowRight aria-hidden className="size-4" />
                        </Link>
                    </div>
                </div>

                {/* Every tent spot, largest area first: filled when booked. */}
                <div aria-hidden className="mt-12 flex min-h-[3.25rem] flex-wrap gap-[5px]">
                    {(data?.spots ?? []).map(s => (
                        <span
                            key={s.key}
                            className={`tent-cell size-[13px] rounded-[3px] sm:size-4 ${s.groupStart ? 'sm:ml-2.5' : ''} ${
                                s.status === 'booked' ? 'bg-brand' : s.status === 'available' ? 'bg-slate-200' : 'bg-brand/30'
                            }`}
                        />
                    ))}
                </div>
                <div aria-hidden className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-500">
                    <span className="inline-flex items-center gap-2">
                        <span className="size-3 rounded-[3px] bg-brand" /> Booked
                    </span>
                    <span className="inline-flex items-center gap-2">
                        <span className="size-3 rounded-[3px] bg-brand/30" /> Being paid for
                    </span>
                    <span className="inline-flex items-center gap-2">
                        <span className="size-3 rounded-[3px] bg-slate-200" /> Open
                    </span>
                </div>
            </div>
        </section>
    );
}
