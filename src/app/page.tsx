import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, Download } from 'lucide-react';
import SiteNav from '@/components/SiteNav';
import HeroStage from '@/components/landing/HeroStage';
import TentCounter from '@/components/landing/TentCounter';
import { ceremony, formatPhone, phoneHref, programme, rsvp, type Person } from '@/data/induction';
import { seedVenues } from '@/data/venues';
import { MAX_TENTS_PER_PERSON } from '@/lib/bookingLimit';
import { CHAIR_PRICE_PER_DOZEN, CLEANING_FEE, LOGISTICS_FEE, TABLE_PRICE, TENT_PRICE } from '@/utils/pricing';
// The hero photograph (1080x720). A larger original would look sharper at full screen.
import heroPhoto from '../../public/images/hero-induction.jpg';
import flyer from '../../public/images/induction-flyer.jpg';

export const metadata: Metadata = {
    title: 'TESA Induction 2027: tent booking, Faculty of Technology, UI',
    description:
        'Tents, chairs and tables for the Graduateship Induction Ceremony of the 2025/2026 engineering graduates, Wednesday 6 January 2027, Faculty of Technology, University of Ibadan.',
    openGraph: {
        title: 'TESA Induction 2027: tent booking',
        description: 'Graduateship Induction Ceremony, Wednesday 6 January 2027, 10:00am, Faculty of Technology Large Lecture Theatre, University of Ibadan.',
        images: [{ url: '/images/induction-flyer.jpg', width: 1149, height: 810 }],
    },
};

const naira = (n: number) => `₦${n.toLocaleString('en-NG')}`;

const venueCount = seedVenues.length;
const tentCount = seedVenues.reduce((sum, v) => sum + v.capacity, 0);

const prices = [
    { item: 'Tent', price: naira(TENT_PRICE), unit: 'each' },
    { item: 'Chairs', price: naira(CHAIR_PRICE_PER_DOZEN), unit: 'a dozen' },
    { item: 'Table', price: naira(TABLE_PRICE), unit: 'each' },
    { item: 'Logistics and placement', price: naira(LOGISTICS_FEE), unit: 'a tent' },
    { item: 'Cleaning', price: naira(CLEANING_FEE), unit: 'a tent' },
];

const primaryButton =
    'btn-step inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-brand px-6 text-[15px] font-semibold text-white shadow-sm hover:bg-brand-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand';
const secondaryButton =
    'btn-step inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-slate-300 bg-white px-6 text-[15px] font-semibold text-slate-900 hover:border-slate-400 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand';

function PersonRow({ person }: { person: Person }) {
    return (
        <li className="border-t border-slate-200 pt-4">
            <p className="text-[13px] font-medium text-slate-500">{person.role}</p>
            <p className="mt-1 text-[17px] font-semibold leading-snug tracking-tight text-slate-950">
                {person.name}
                {person.letters ? <span className="font-normal text-slate-500">, {person.letters}</span> : null}
            </p>
            <p className="mt-0.5 text-[15px] leading-snug text-slate-600">{person.title}</p>
            {person.phone ? (
                <a
                    href={phoneHref(person.phone)}
                    className="link-draw mt-1 inline-flex min-h-11 items-center text-[15px] font-medium tabular-nums text-brand"
                >
                    {formatPhone(person.phone)}
                </a>
            ) : null}
        </li>
    );
}

export default function LandingPage() {
    return (
        <div className="bg-white text-slate-950">
            <SiteNav />

            <main>
                {/* Hero: the photograph opens to full screen as the page scrolls. */}
                <HeroStage src={heroPhoto} alt="Graduates in traditional dress celebrating at a Faculty of Technology induction">
                    <p className="enter text-sm font-medium text-white/80" style={{ ['--i' as string]: 0 }}>
                        <time dateTime={ceremony.isoDate}>{ceremony.date}</time>
                    </p>
                    <h1
                        className="enter mx-auto mt-3 text-[clamp(2.25rem,5vw,4.25rem)] font-semibold leading-[1.04] tracking-[-0.035em]"
                        style={{ ['--i' as string]: 1 }}
                    >
                        <span className="block">Tent booking for the</span>
                        <span className="block">TESA Induction</span>
                    </h1>
                    <p
                        className="enter mx-auto mt-4 max-w-[38ch] text-[17px] leading-relaxed text-white/85 text-pretty sm:text-lg"
                        style={{ ['--i' as string]: 2 }}
                    >
                        Tents, chairs and tables for graduates and their families.
                    </p>
                    <div className="enter mt-7 flex flex-col items-center justify-center gap-3 sm:flex-row" style={{ ['--i' as string]: 3 }}>
                        <Link
                            href="/book"
                            className="btn-step inline-flex min-h-12 w-full max-w-xs items-center justify-center gap-2 rounded-full bg-white px-6 text-[15px] font-semibold text-slate-950 shadow-sm hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:w-auto"
                        >
                            Book a tent
                            <ArrowRight aria-hidden className="size-4" />
                        </Link>
                        <a
                            href="#ceremony"
                            className="btn-step inline-flex min-h-12 w-full max-w-xs items-center justify-center rounded-full border border-white/40 bg-white/10 px-6 text-[15px] font-semibold text-white backdrop-blur-md hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:w-auto"
                        >
                            See the programme
                        </a>
                    </div>
                </HeroStage>

                {/* Live count of booked tents. */}
                <TentCounter />

                {/* The ceremony: every detail from the flyer. */}
                <section id="ceremony" className="scroll-mt-20 py-24 sm:py-32">
                    <div className="site-wrap">
                        <div className="grid gap-6 md:grid-cols-12 md:gap-10">
                            <h2 className="text-[clamp(2rem,3.6vw,3.25rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-balance md:col-span-7">
                                {ceremony.name}, {ceremony.dateShort}
                            </h2>
                            <p className="text-[17px] leading-relaxed text-slate-600 text-pretty md:col-span-5 md:pt-2">
                                {ceremony.organisers} induct the {ceremony.cohort} into the Nigerian Society of Engineers.
                            </p>
                        </div>

                        <dl className="mt-12 grid gap-px overflow-hidden rounded-2xl border border-slate-200 bg-slate-200 sm:grid-cols-3">
                            {[
                                { label: 'Date', value: ceremony.date },
                                { label: 'Time', value: ceremony.time },
                                { label: 'Venue', value: ceremony.venue },
                            ].map(f => (
                                <div key={f.label} className="bg-white p-6">
                                    <dt className="text-[13px] font-medium text-slate-500">{f.label}</dt>
                                    <dd className="mt-2 text-xl font-semibold leading-snug tracking-tight">{f.value}</dd>
                                </div>
                            ))}
                        </dl>

                        <ul className="mt-12 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
                            {programme.map(p => (
                                <PersonRow key={p.name} person={p} />
                            ))}
                        </ul>
                        <ul className="mt-8 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
                            {rsvp.map(p => (
                                <PersonRow key={p.name} person={p} />
                            ))}
                        </ul>
                    </div>
                </section>

                {/* Tents: what TESA rents out and what it costs. */}
                <section id="tents" className="scroll-mt-20 bg-brand-soft py-24 sm:py-32">
                    <div className="site-wrap grid gap-12 lg:grid-cols-12 lg:gap-10">
                        <div className="lg:col-span-6">
                            <h2 className="text-[clamp(2rem,3.6vw,3.25rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-balance">
                                Tents, chairs and tables
                            </h2>
                            <p className="mt-5 max-w-xl text-[17px] leading-relaxed text-slate-600 text-pretty">
                                TESA, the Technology Engineering Students&apos; Association, puts up {tentCount} tents at {venueCount} spots
                                around the Faculty for graduates and their families. Choose your spot and tent, then pay online.
                            </p>

                            <dl className="mt-10 divide-y divide-slate-300/70 border-y border-slate-300/70">
                                {prices.map(p => (
                                    <div key={p.item} className="flex items-baseline justify-between gap-4 py-4">
                                        <dt className="text-[17px] font-medium">{p.item}</dt>
                                        <dd className="text-[17px] tabular-nums">
                                            <span className="font-semibold">{p.price}</span>{' '}
                                            <span className="text-slate-500">{p.unit}</span>
                                        </dd>
                                    </div>
                                ))}
                            </dl>
                            <p className="mt-4 text-[15px] text-slate-600">
                                One tent per booking, up to {MAX_TENTS_PER_PERSON} for each email address and matric number. Need
                                more chairs or tables later? Order them with the matric number you booked with and pay only for
                                the chairs and tables.
                            </p>

                            <Link href="/book" className={`${primaryButton} mt-8 w-full sm:w-auto`}>
                                Book a tent
                                <ArrowRight aria-hidden className="size-4" />
                            </Link>
                        </div>

                        <div className="lg:col-span-5 lg:col-start-8">
                            <h3 className="text-[13px] font-medium text-slate-500">Tent spots</h3>
                            <ul className="mt-3 grid grid-cols-1 border-t border-slate-300/70 sm:grid-cols-2 sm:gap-x-8">
                                {[...seedVenues]
                                    .sort((a, b) => b.capacity - a.capacity)
                                    .map(v => (
                                        <li key={v.name} className="flex items-baseline justify-between gap-3 border-b border-slate-300/70 py-3.5">
                                            <span className="font-medium">{v.name.replace(/\b\w/g, c => c.toUpperCase())}</span>
                                            <span className="text-[15px] tabular-nums text-slate-500">{v.capacity} tents</span>
                                        </li>
                                    ))}
                            </ul>
                        </div>
                    </div>
                </section>

                {/* The flyer itself. */}
                <section id="flyer" className="scroll-mt-20 py-24 sm:py-32">
                    <div className="site-wrap grid gap-10 lg:grid-cols-12 lg:items-start lg:gap-10">
                        <div className="lg:col-span-4">
                            <h2 className="text-[clamp(2rem,3.6vw,3.25rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-balance">
                                The invitation flyer
                            </h2>
                            <p className="mt-5 text-[17px] leading-relaxed text-slate-600 text-pretty">
                                The official invitation from the NSE Ibadan Branch and the Faculty of Technology, with the programme and
                                the RSVP contacts.
                            </p>
                            <a href={flyer.src} download="TESA-Induction-2027-flyer.jpg" className={`${secondaryButton} mt-8 w-full sm:w-auto`}>
                                <Download aria-hidden className="size-4" />
                                Download the flyer
                            </a>
                        </div>
                        <div className="group overflow-hidden rounded-2xl border border-slate-200 shadow-[0_24px_60px_-30px_rgba(15,23,42,0.35)] lg:col-span-8">
                            <Image
                                src={flyer}
                                alt={`Invitation flyer: the NSE Ibadan Branch and the Faculty of Technology, University of Ibadan, invite you to the ${ceremony.name} of the ${ceremony.cohort}, ${ceremony.date}, ${ceremony.time}, ${ceremony.venue}.`}
                                sizes="(min-width: 1024px) 55vw, 90vw"
                                className="h-auto w-full transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.02] motion-reduce:transition-none"
                            />
                        </div>
                    </div>
                </section>
            </main>

            <footer className="border-t border-slate-200 pb-10 pt-14">
                <div className="site-wrap">
                    <nav aria-label="Footer" className="flex flex-wrap gap-x-8 gap-y-2">
                        <Link href="/" className="link-draw inline-flex min-h-11 items-center text-[15px] font-medium text-slate-700 hover:text-slate-950">
                            Home
                        </Link>
                        <Link href="/book" className="link-draw inline-flex min-h-11 items-center text-[15px] font-medium text-slate-700 hover:text-slate-950">
                            Book
                        </Link>
                    </nav>
                    <p
                        className="mt-10 text-[clamp(3.25rem,12vw,10.5rem)] font-semibold leading-[0.9] tracking-[-0.055em] text-slate-950"
                    >
                        TESA Induction
                    </p>
                </div>
            </footer>
        </div>
    );
}
