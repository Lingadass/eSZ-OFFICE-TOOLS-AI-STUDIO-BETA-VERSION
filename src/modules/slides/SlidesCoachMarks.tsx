import React, {useEffect, useState} from 'react';
import {ChevronLeft, ChevronRight, Sparkles, X} from 'lucide-react';
import {getSetting, setSetting} from '../../core/storage/fileRepository';
import {REPLAY_SLIDES_COACH_EVENT, SLIDES_COACH_DISMISSED_KEY} from './slidesCommandBus';

export interface SlidesCoachMarksProps {
  visible: boolean;
}

const SLIDES_COACH_STEPS = [
  {
    title: 'Multi-select & Smart Drag',
    body: 'Drag across the canvas to marquee-select multiple objects, or hold Shift while clicking. Hold Alt while dragging to bypass snapping, and hold Shift while rotating to snap to 15° steps.',
  },
  {
    title: 'Group, Align & Layers',
    body: 'Press Ctrl+G to group selected objects and Ctrl+Shift+G to ungroup. Open the Layers tab in the right inspector to drag-reorder stacking order, rename objects, or lock and hide layers.',
  },
  {
    title: 'Slide Sorter, Outline & Sections',
    body: 'Switch between Normal, Sorter Grid, and Editable Outline views from the toolbar. Organize long decks into collapsible Sections and mark optional slides as Hidden.',
  },
  {
    title: 'Offline Autosave & Command Palette',
    body: 'Every edit is saved locally in IndexedDB with crash recovery. Press Ctrl+K anytime to jump to any slide action, insert objects, or drop an image straight onto the slide.',
  },
] as const;

export const SlidesCoachMarks: React.FC<SlidesCoachMarksProps> = ({visible}) => {
  const [checked, setChecked] = useState(false);
  const [dismissed, setDismissed] = useState(true);
  const [stepIdx, setStepIdx] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const hydrate = async () => {
      try {
        const stored = await getSetting<boolean>(SLIDES_COACH_DISMISSED_KEY, false);
        if (!cancelled) {
          setDismissed(Boolean(stored));
          setChecked(true);
        }
      } catch {
        if (!cancelled) {
          setDismissed(false);
          setChecked(true);
        }
      }
    };
    void hydrate();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onReplay = () => {
      setStepIdx(0);
      setDismissed(false);
      void setSetting(SLIDES_COACH_DISMISSED_KEY, false).catch(() => undefined);
    };
    window.addEventListener(REPLAY_SLIDES_COACH_EVENT, onReplay);
    return () => window.removeEventListener(REPLAY_SLIDES_COACH_EVENT, onReplay);
  }, []);

  const handleDismiss = () => {
    setDismissed(true);
    void setSetting(SLIDES_COACH_DISMISSED_KEY, true).catch(() => undefined);
  };

  if (!visible || !checked || dismissed) return null;

  const step = SLIDES_COACH_STEPS[stepIdx] ?? SLIDES_COACH_STEPS[0];
  const isLast = stepIdx >= SLIDES_COACH_STEPS.length - 1;

  return (
    <aside
      data-testid="slides-coach-marks"
      role="region"
      aria-label="Slides editor first-run tips"
      className="pointer-events-auto fixed bottom-20 right-4 z-40 w-[330px] max-w-[calc(100vw-2rem)] rounded-2xl border border-orange-200 bg-white/95 p-4 shadow-2xl backdrop-blur-md md:bottom-5 dark:border-orange-800/70 dark:bg-slate-900/95"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-orange-700 dark:text-orange-400">
          <Sparkles className="h-3.5 w-3.5" />
          <span>
            Slides Tips · {stepIdx + 1}/{SLIDES_COACH_STEPS.length}
          </span>
        </div>
        <button
          type="button"
          data-testid="slides-coach-dismiss"
          onClick={handleDismiss}
          aria-label="Dismiss Slides editor tips"
          className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <h3 className="mt-2 text-sm font-bold text-slate-900 dark:text-slate-100">{step.title}</h3>
      <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
        {step.body}
      </p>

      <div className="mt-3.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1" aria-hidden="true">
          {SLIDES_COACH_STEPS.map((_, idx) => (
            <span
              key={idx}
              className={`h-1.5 rounded-full transition-all ${
                idx === stepIdx
                  ? 'w-5 bg-orange-600 dark:bg-orange-400'
                  : 'w-1.5 bg-slate-200 dark:bg-slate-700'
              }`}
            />
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          {stepIdx > 0 && (
            <button
              type="button"
              onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Back
            </button>
          )}
          <button
            type="button"
            data-testid="slides-coach-next"
            onClick={() => {
              if (isLast) handleDismiss();
              else setStepIdx((i) => Math.min(SLIDES_COACH_STEPS.length - 1, i + 1));
            }}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-orange-600 px-3 text-xs font-semibold text-white hover:bg-orange-700 dark:bg-orange-600 dark:hover:bg-orange-500"
          >
            {isLast ? 'Got it' : 'Next'}
            {!isLast && <ChevronRight className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>
    </aside>
  );
};
