import React, {useCallback, useEffect, useState} from 'react';
import {AnimatePresence, motion} from 'motion/react';

export const REPLAY_INTRO_EVENT = 'esz:replay-intro';

const APP_LOGO_SRC = '/assets/aistudio/eSZ_Office_Tools_Neon_Icon_caf386d0.png';
const BRAND_LOGO_SRC = '/assets/aistudio/2_03975b8c.png';

/** Total visible hold before exit fade starts (ms); total intro ~4.2s including fade-out. */
const INTRO_HOLD_MS = 3700;
const REDUCED_MOTION_HOLD_MS = 1800;

interface AppIntroSplashProps {
  visible: boolean;
  onFinish: () => void;
}

export const AppIntroSplash: React.FC<AppIntroSplashProps> = ({visible, onFinish}) => {
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const handleDismiss = useCallback(() => {
    onFinish();
  }, [onFinish]);

  useEffect(() => {
    if (!visible) return;
    const duration = prefersReducedMotion ? REDUCED_MOTION_HOLD_MS : INTRO_HOLD_MS;
    const timer = window.setTimeout(() => {
      onFinish();
    }, duration);
    return () => window.clearTimeout(timer);
  }, [visible, prefersReducedMotion, onFinish]);

  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleDismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, handleDismiss]);

  const easeOutExpo: [number, number, number, number] = [0.16, 1, 0.3, 1];

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="esz-app-intro"
          role="dialog"
          aria-modal="true"
          aria-label="eSZ OFFICE application intro"
          data-testid="app-intro-splash"
          initial={{opacity: 1}}
          animate={{opacity: 1}}
          exit={
            prefersReducedMotion
              ? {opacity: 0, transition: {duration: 0.25}}
              : {opacity: 0, scale: 1.02, transition: {duration: 0.5, ease: easeOutExpo}}
          }
          className="fixed inset-0 z-[100] flex flex-col items-center justify-center overflow-hidden bg-[#05030A] px-6 text-white select-none"
        >
          {/* Subtle obsidian-violet ambient studio radial behind the emblem */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_42%,rgba(124,58,237,0.22)_0%,rgba(88,28,135,0.08)_36%,rgba(5,3,10,0)_72%)]"
          />

          {/* Skip control */}
          <button
            type="button"
            onClick={handleDismiss}
            data-testid="app-intro-skip"
            className="absolute right-5 top-5 z-10 inline-flex min-h-[40px] items-center rounded-lg px-3.5 text-xs font-medium tracking-wide text-slate-400 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-400"
          >
            Skip
          </button>

          {/* Centerpiece Stack */}
          <div className="relative z-10 flex w-full max-w-md flex-col items-center text-center">
            {/* 1. Application Logo */}
            <motion.div
              initial={prefersReducedMotion ? {opacity: 1} : {opacity: 0, scale: 0.84, y: 12}}
              animate={{opacity: 1, scale: 1, y: 0}}
              transition={{duration: 0.75, ease: easeOutExpo}}
              className="relative"
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-3 rounded-[30px] bg-violet-600/25 blur-xl"
              />
              <img
                src={APP_LOGO_SRC}
                alt="eSZ OFFICE application logo"
                referrerPolicy="no-referrer"
                className="relative h-28 w-28 rounded-[26px] object-cover shadow-2xl ring-1 ring-violet-400/40 sm:h-32 sm:w-32"
              />
            </motion.div>

            {/* Application Title */}
            <motion.div
              initial={prefersReducedMotion ? {opacity: 1} : {opacity: 0, y: 12}}
              animate={{opacity: 1, y: 0}}
              transition={{delay: prefersReducedMotion ? 0 : 0.35, duration: 0.6, ease: easeOutExpo}}
              className="mt-5"
            >
              <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
                eSZ OFFICE
              </h1>
              <p className="mt-1 text-xs font-medium tracking-wide text-slate-400">
                Offline PDF, Docs, Sheets &amp; Slides Suite
              </p>
            </motion.div>

            {/* 2. Expanding Hairline Divider */}
            <motion.div
              aria-hidden="true"
              initial={prefersReducedMotion ? {scaleX: 1, opacity: 1} : {scaleX: 0, opacity: 0}}
              animate={{scaleX: 1, opacity: 1}}
              transition={{delay: prefersReducedMotion ? 0 : 0.85, duration: 0.65, ease: easeOutExpo}}
              className="my-7 h-px w-48 origin-center bg-gradient-to-r from-transparent via-violet-400/60 to-transparent"
            />

            {/* 3. Creator Credit: Created by LINGADASS K */}
            <motion.div
              initial={prefersReducedMotion ? {opacity: 1} : {opacity: 0, y: 10}}
              animate={{opacity: 1, y: 0}}
              transition={{delay: prefersReducedMotion ? 0 : 1.15, duration: 0.6, ease: easeOutExpo}}
              className="flex flex-col items-center"
            >
              <span className="text-xs font-medium tracking-wide text-slate-400">
                Created by
              </span>
              <span
                data-testid="app-intro-creator"
                className="mt-1 font-display text-lg font-semibold tracking-[0.14em] text-slate-100 sm:text-xl"
              >
                LINGADASS K
              </span>
            </motion.div>

            {/* 4. Brand Logo & Name: eSportZignal · eSZ */}
            <motion.div
              initial={prefersReducedMotion ? {opacity: 1} : {opacity: 0, y: 12}}
              animate={{opacity: 1, y: 0}}
              transition={{delay: prefersReducedMotion ? 0 : 1.8, duration: 0.65, ease: easeOutExpo}}
              className="mt-7 flex items-center gap-3.5"
            >
              <img
                src={BRAND_LOGO_SRC}
                alt="eSportZignal eSZ brand logo"
                referrerPolicy="no-referrer"
                className="h-12 w-12 shrink-0 rounded-full object-cover shadow-lg ring-1 ring-violet-400/50 sm:h-14 sm:w-14"
              />
              <div className="flex flex-col items-start text-left leading-tight">
                <div
                  data-testid="app-intro-brand"
                  className="font-display text-base font-bold tracking-wide text-white sm:text-lg"
                >
                  <span>eSport</span>
                  <span className="text-violet-400">Z</span>
                  <span>ignal</span>
                </div>
                <div className="mt-0.5 flex items-center gap-2 text-xs font-medium text-slate-400">
                  <span className="font-semibold tracking-wider text-violet-300">eSZ</span>
                  <span aria-hidden="true">·</span>
                  <span>Create · Play · Innovate</span>
                </div>
              </div>
            </motion.div>
          </div>

          {/* Subtle bottom progress hairline */}
          <div
            aria-hidden="true"
            className="absolute bottom-8 left-1/2 h-0.5 w-40 -translate-x-1/2 overflow-hidden rounded-full bg-white/10"
          >
            <motion.div
              initial={{scaleX: 0}}
              animate={{scaleX: 1}}
              transition={{
                duration: (prefersReducedMotion ? REDUCED_MOTION_HOLD_MS : INTRO_HOLD_MS) / 1000,
                ease: 'linear',
              }}
              className="h-full w-full origin-left bg-gradient-to-r from-violet-500 via-fuchsia-400 to-violet-300"
            />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
