'use client';

import Image, { type StaticImageData } from 'next/image';
import { useEffect, useRef, type ReactNode } from 'react';

/**
 * The hero: one photograph in a rounded panel, inset from the screen edges, with
 * the heading on top of it. As the page scrolls, the panel opens out until the
 * photograph fills the whole screen, holds for a moment, then scrolls away.
 *
 * The panel is pinned (position: sticky) inside a section taller than the screen;
 * `--p` (0 to 1) is how far it has opened. The opening is a clip-path, so the
 * browser only repaints while scrolling. Under reduced motion the panel stays inset
 * and the section is one screen tall.
 */
export default function HeroStage({ src, alt, children }: { src: StaticImageData; alt: string; children: ReactNode }) {
    const stage = useRef<HTMLElement>(null);

    useEffect(() => {
        const el = stage.current;
        if (!el) return;
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');

        let raf = 0;
        const update = () => {
            raf = 0;
            if (reduce.matches) {
                el.style.setProperty('--p', '0');
                return;
            }
            const travel = el.offsetHeight - window.innerHeight; // how far the pinned panel can scroll
            const scrolled = Math.min(Math.max(-el.getBoundingClientRect().top, 0), travel);
            // Open over the first 70% of the travel, then hold full screen for the rest.
            const p = travel > 0 ? Math.min(1, scrolled / (travel * 0.7)) : 0;
            el.style.setProperty('--p', p.toFixed(4));
        };
        const schedule = () => {
            if (!raf) raf = requestAnimationFrame(update);
        };

        update();
        window.addEventListener('scroll', schedule, { passive: true });
        window.addEventListener('resize', schedule);
        reduce.addEventListener('change', schedule);
        return () => {
            window.removeEventListener('scroll', schedule);
            window.removeEventListener('resize', schedule);
            reduce.removeEventListener('change', schedule);
            if (raf) cancelAnimationFrame(raf);
        };
    }, []);

    return (
        <section ref={stage} className="hero-stage" aria-label="TESA Induction">
            <div className="hero-stage__pin">
                <div className="hero-stage__panel enter-frame">
                    <Image
                        src={src}
                        alt={alt}
                        fill
                        priority
                        placeholder="blur"
                        sizes="100vw"
                        className="hero-stage__photo object-cover"
                    />
                    <div className="hero-stage__shade" aria-hidden />
                    <div className="hero-stage__copy">{children}</div>
                </div>
            </div>
        </section>
    );
}
