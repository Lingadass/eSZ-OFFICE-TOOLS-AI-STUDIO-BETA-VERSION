import React, {useEffect, useState} from 'react';
import {ChevronLeft, ChevronRight, Sparkles, X} from 'lucide-react';
import {getSetting, setSetting} from '../../core/storage/fileRepository';
import {PDF_UI_STRINGS} from './pdfEditStrings';
import {REPLAY_PDF_COACH_EVENT} from './pdfCommandBus';

export const PDF_COACH_DISMISSED_KEY = 'pdf_coach_marks_dismissed_v1';

export interface PdfCoachMarksProps {
  visible: boolean;
}

export const PdfCoachMarks: React.FC<PdfCoachMarksProps> = ({visible}) => {
  const [checked, setChecked] = useState(false);
  const [dismissed, setDismissed] = useState(true);
  const [stepIdx, setStepIdx] = useState(0);

  const steps = PDF_UI_STRINGS.coachMarks.steps;

  useEffect(() => {
    let cancelled = false;
    const hydrate = async () => {
      try {
        const stored = await getSetting<boolean>(PDF_COACH_DISMISSED_KEY, false);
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
      void setSetting(PDF_COACH_DISMISSED_KEY, false).catch(() => undefined);
    };
    window.addEventListener(REPLAY_PDF_COACH_EVENT, onReplay);
    return () => window.removeEventListener(REPLAY_PDF_COACH_EVENT, onReplay);
  }, []);

  const handleDismiss = () => {
    setDismissed(true);
    void setSetting(PDF_COACH_DISMISSED_KEY, true).catch(() => undefined);
  };

  if (!visible || !checked || dismissed) return null;

  const step = steps[stepIdx] ?? steps[0];
  const isLast = stepIdx >= steps.length - 1;

  return (
    <aside
      data-testid="pdf-coach-marks"
      role="region"
      aria-label="PDF editor first-run tips"
      className="pointer-events-auto fixed bottom-20 right-4 z-40 w-[330px] max-w-[calc(100vw-2rem)] rounded-2xl border border-blue-200 bg-white/95 p-4 shadow-2xl backdrop-blur-md md:bottom-5 dark:border-blue-800/70 dark:bg-slate-900/95"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
          <Sparkles className="h-3.5 w-3.5" />
          <span>
            {PDF_UI_STRINGS.coachMarks.badge} · {stepIdx + 1}/{steps.length}
          </span>
        </div>
        <button
          type="button"
          data-testid="pdf-coach-dismiss"
          onClick={handleDismiss}
          aria-label="Dismiss PDF editor tips"
          className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <h3 className="mt-2 text-sm font-bold text-slate-900 dark:text-slate-100">
        {step.title}
      </h3>
      <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
        {step.body}
      </p>

      <div className="mt-3.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1" aria-hidden="true">
          {steps.map((_, idx) => (
            <span
              key={idx}
              className={`h-1.5 rounded-full transition-all ${
                idx === stepIdx
                  ? 'w-5 bg-blue-600 dark:bg-blue-400'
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
              {PDF_UI_STRINGS.coachMarks.prevLabel}
            </button>
          )}
          <button
            type="button"
            data-testid="pdf-coach-next"
            onClick={() => {
              if (isLast) handleDismiss();
              else setStepIdx((i) => Math.min(steps.length - 1, i + 1));
            }}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            {isLast ? PDF_UI_STRINGS.coachMarks.doneLabel : PDF_UI_STRINGS.coachMarks.nextLabel}
            {!isLast && <ChevronRight className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>
    </aside>
  );
};
