'use client';

import { useEffect, useRef } from 'react';
import { motion, useSpring } from 'framer-motion';
import styles from './HeroName.module.css';

const spring = { stiffness: 140, damping: 18, mass: 0.7 };

export function HeroName() {
    const headingRef = useRef<HTMLHeadingElement>(null);
    const x = useSpring(0, spring);
    const y = useSpring(0, spring);
    const rotateX = useSpring(0, spring);
    const rotateY = useSpring(0, spring);

    useEffect(() => {
        const heading = headingRef.current;
        if (!heading) return;

        const letters = Array.from(heading.querySelectorAll<HTMLElement>('[data-letter]'));
        const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
        let frame = 0;
        let clientX = 0;
        let clientY = 0;

        const reset = () => {
            cancelAnimationFrame(frame);
            frame = 0;
            heading.dataset.active = 'false';
            x.set(0);
            y.set(0);
            rotateX.set(0);
            rotateY.set(0);
            letters.forEach(letter => {
                letter.style.setProperty('--letter-x', '0px');
                letter.style.setProperty('--letter-y', '0px');
                letter.style.setProperty('--letter-rotate', '0deg');
                letter.style.setProperty('--letter-scale', '1');
            });
        };

        const update = () => {
            frame = 0;
            const bounds = heading.getBoundingClientRect();
            const pointerX = clientX - bounds.left;
            const pointerY = clientY - bounds.top;
            const horizontal = Math.max(-1, Math.min(1, (pointerX / bounds.width - 0.5) * 2));
            const vertical = Math.max(-1, Math.min(1, (pointerY / bounds.height - 0.5) * 2));
            const radius = Math.min(190, bounds.width * 0.4);

            // Read the untransformed layout before changing styles, avoiding feedback as letters move.
            const positions = letters.map(letter => ({
                left: letter.offsetLeft,
                top: letter.offsetTop,
                width: letter.offsetWidth,
                height: letter.offsetHeight,
            }));

            heading.dataset.active = 'true';
            x.set(horizontal * 8);
            y.set(vertical * 4);
            rotateX.set(-vertical * 6);
            rotateY.set(horizontal * 7);

            letters.forEach((letter, index) => {
                const position = positions[index];
                const dx = pointerX - position.left - position.width / 2;
                const dy = pointerY - position.top - position.height / 2;
                const proximity = Math.pow(Math.max(0, 1 - Math.hypot(dx, dy) / radius), 2);
                letter.style.setProperty('--letter-x', `${dx * proximity * 0.055}px`);
                letter.style.setProperty('--letter-y', `${-proximity * 17}px`);
                letter.style.setProperty('--letter-rotate', `${dx / radius * proximity * 9}deg`);
                letter.style.setProperty('--letter-scale', `${1 + proximity * 0.07}`);
            });
        };

        const move = (event: PointerEvent) => {
            if (event.pointerType !== 'mouse' || reducedMotion.matches) return;
            clientX = event.clientX;
            clientY = event.clientY;
            if (!frame) frame = requestAnimationFrame(update);
        };

        const visibility = () => { if (document.hidden) reset(); };
        heading.addEventListener('pointermove', move, { passive: true });
        heading.addEventListener('pointerleave', reset);
        heading.addEventListener('pointercancel', reset);
        window.addEventListener('blur', reset);
        window.addEventListener('resize', reset);
        window.addEventListener('scroll', reset, { passive: true });
        document.addEventListener('visibilitychange', visibility);
        reducedMotion.addEventListener('change', reset);

        return () => {
            cancelAnimationFrame(frame);
            heading.removeEventListener('pointermove', move);
            heading.removeEventListener('pointerleave', reset);
            heading.removeEventListener('pointercancel', reset);
            window.removeEventListener('blur', reset);
            window.removeEventListener('resize', reset);
            window.removeEventListener('scroll', reset);
            document.removeEventListener('visibilitychange', visibility);
            reducedMotion.removeEventListener('change', reset);
        };
    }, [x, y, rotateX, rotateY]);

    return (
        <motion.h1
            ref={headingRef}
            aria-label="Hiruna Dissanayake"
            data-active="false"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 1, ease: [0.16, 1, 0.3, 1], delay: 0.2 }}
            className={`${styles.heading} text-[clamp(2rem,12vw,3rem)] sm:text-7xl md:text-8xl lg:text-9xl font-display font-black leading-[0.85] tracking-tighter mb-8`}
        >
            <motion.span aria-hidden="true" className={styles.name} style={{ x, y, rotateX, rotateY }}>
                {['HIRUNA', 'DISSANAYAKE'].map(name => (
                    <span key={name} className={styles.line}>
                        {Array.from(name).map((letter, index) => (
                            <span key={`${name}-${index}`} data-letter={letter} className={styles.letter}>
                                {letter}
                            </span>
                        ))}
                    </span>
                ))}
            </motion.span>
        </motion.h1>
    );
}
