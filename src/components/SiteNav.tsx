'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import tesaLogo from '../../public/images/tesa-logo.png';

/** How far the page scrolls before the bar lifts off the top. */
const DETACH_AT = 24;

/**
 * The site's top bar. At the top of the page it is a full-width white bar; once
 * the page scrolls it lifts off the edge into a smaller, rounded, frosted-white bar.
 * Logo on the left, Home and Book on the right.
 */
export default function SiteNav() {
    const pathname = usePathname();
    const [detached, setDetached] = useState(false);

    useEffect(() => {
        const update = () => setDetached(window.scrollY > DETACH_AT);
        update();
        window.addEventListener('scroll', update, { passive: true });
        return () => window.removeEventListener('scroll', update);
    }, []);

    const onBook = pathname?.startsWith('/book');

    return (
        <header className="fixed inset-x-0 top-0 z-50 flex justify-center pointer-events-none">
            <div
                data-detached={detached || undefined}
                className={[
                    'pointer-events-auto flex items-center justify-center',
                    'transition-[width,margin,height,border-radius,background-color,box-shadow,border-color] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
                    'motion-reduce:transition-none',
                    detached
                        ? 'mt-3 h-14 w-[min(44rem,calc(100%-1.5rem))] rounded-full border border-slate-200/80 bg-white/75 shadow-[0_8px_30px_-12px_rgba(15,23,42,0.25)] backdrop-blur-xl backdrop-saturate-150'
                        : 'mt-0 h-[72px] w-full rounded-none border border-transparent bg-white',
                ].join(' ')}
            >
                <nav
                    aria-label="Main"
                    className={[
                        'flex items-center justify-between transition-[width,padding] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
                        detached ? 'w-full px-2 sm:px-3' : 'w-full px-(--gutter)',
                    ].join(' ')}
                >
                    {/* Faculty logo: replace the wordmark with the logo file when it arrives. */}
                    <Link
                        href="/"
                        className="group flex min-h-11 items-center gap-2.5 rounded-full pl-2 pr-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
                        aria-label="TESA Induction, home"
                    >
                        <Image
                            src={tesaLogo}
                            alt=""
                            priority
                            sizes="40px"
                            className="size-10 shrink-0 transition-transform duration-500 group-hover:rotate-[30deg]"
                        />
                        <span className="leading-tight">
                            <span className="block text-[15px] font-semibold tracking-tight text-slate-950">TESA Induction</span>
                            <span
                                className={[
                                    'block whitespace-nowrap text-xs text-slate-500 transition-[opacity,max-height] duration-300 motion-reduce:transition-none max-[399px]:hidden',
                                    detached ? 'max-h-0 opacity-0 sm:max-h-4 sm:opacity-100' : 'max-h-4 opacity-100',
                                ].join(' ')}
                            >
                                Faculty of Technology, UI
                            </span>
                        </span>
                    </Link>

                    <div className="flex items-center gap-1">
                        <Link
                            href="/"
                            aria-current={pathname === '/' ? 'page' : undefined}
                            className="nav-link inline-flex min-h-11 items-center rounded-full px-4 text-sm font-medium text-slate-600 transition-colors hover:text-slate-950 aria-[current=page]:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
                        >
                            <span>Home</span>
                        </Link>
                        <Link
                            href="/book"
                            aria-current={onBook ? 'page' : undefined}
                            className="btn-step inline-flex min-h-11 items-center rounded-full bg-brand px-5 text-sm font-semibold text-white shadow-sm hover:bg-brand-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
                        >
                            Book
                        </Link>
                    </div>
                </nav>
            </div>
        </header>
    );
}
