'use client';

import Image, { type StaticImageData } from 'next/image';
import { useEffect, useRef } from 'react';

/**
 * The one hero picture, inset from the screen edges (never full-bleed).
 * While the hero scrolls away, the photo inside the frame eases from a slight zoom
 * to its natural size; the frame itself never grows or covers the page.
 * Still under reduced motion.
 */
export default function HeroPicture({ src, alt }: { src: StaticImageData; alt: string }) {
    const frame = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const el = frame.current;
        if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

        let raf = 0;
        const update = () => {
            raf = 0;
            // 0 at the top of the page, 1 once the frame's bottom edge reaches the top of the screen.
            const bottomInPage = el.getBoundingClientRect().bottom + window.scrollY;
            const progress = Math.min(1, Math.max(0, window.scrollY / bottomInPage));
            el.style.setProperty('--p', progress.toFixed(4));
        };
        const onScroll = () => {
            if (!raf) raf = requestAnimationFrame(update);
        };
        update();
        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', onScroll);
        return () => {
            window.removeEventListener('scroll', onScroll);
            window.removeEventListener('resize', onScroll);
            if (raf) cancelAnimationFrame(raf);
        };
    }, []);

    return (
        <div
            ref={frame}
            className="enter-frame relative min-h-[15rem] flex-1 overflow-hidden rounded-[1.75rem] bg-slate-200 sm:rounded-[2.25rem]"
            style={{ ['--p' as string]: 0 }}
        >
            <Image
                src={src}
                alt={alt}
                fill
                priority
                placeholder="blur"
                sizes="(min-width: 768px) 80vw, 100vw"
                className="origin-[50%_40%] object-cover object-[50%_35%] will-change-transform motion-reduce:transform-none"
                style={{ transform: 'scale(calc(1.12 - var(--p) * 0.12))' }}
            />
        </div>
    );
}
