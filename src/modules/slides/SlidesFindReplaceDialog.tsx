import React, {useEffect, useMemo, useRef, useState} from 'react';
import {ChevronDown, ChevronUp, Replace, Search, X} from 'lucide-react';
import {
  findDeckTextMatches,
  type DeckSearchOptions,
  type DeckTextMatch,
} from './slidesRichText';
import type {PresentationDeck} from './slidesTypes';
import {useSlidesModalA11y} from './useSlidesModalA11y';

export interface SlidesFindReplaceDialogProps {
  open: boolean;
  deck: PresentationDeck;
  activeSlideId: string;
  readOnly?: boolean;
  onClose: () => void;
  onSelectMatch: (match: DeckTextMatch) => void;
  onReplaceMatch: (match: DeckTextMatch, replacement: string) => void;
  onReplaceAll: (query: string, replacement: string, opts: DeckSearchOptions) => number;
}

const SlidesFindReplaceDialog: React.FC<SlidesFindReplaceDialogProps> = ({
  open,
  deck,
  activeSlideId,
  readOnly = false,
  onClose,
  onSelectMatch,
  onReplaceMatch,
  onReplaceAll,
}) => {
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [scope, setScope] = useState<'all' | 'current'>('all');
  const [activeIndex, setActiveIndex] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const queryInputRef = useRef<HTMLInputElement | null>(null);

  useSlidesModalA11y({
    open,
    containerRef: dialogRef,
    onClose,
  });

  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => queryInputRef.current?.focus());
    }
  }, [open]);

  const searchOpts = useMemo<DeckSearchOptions>(
    () => ({
      matchCase,
      wholeWord,
      scope,
      activeSlideId,
    }),
    [activeSlideId, matchCase, scope, wholeWord],
  );

  const matches = useMemo(
    () => (query ? findDeckTextMatches(deck, query, searchOpts) : []),
    [deck, query, searchOpts],
  );

  useEffect(() => {
    if (matches.length === 0) {
      setActiveIndex(0);
    } else if (activeIndex >= matches.length) {
      setActiveIndex(0);
    }
  }, [activeIndex, matches.length]);

  if (!open) return null;

  const currentMatch = matches.length > 0 ? matches[Math.min(activeIndex, matches.length - 1)] : null;

  const stepMatch = (delta: number) => {
    if (matches.length === 0) return;
    const nextIdx = (activeIndex + delta + matches.length) % matches.length;
    setActiveIndex(nextIdx);
    setStatusMessage(null);
    onSelectMatch(matches[nextIdx]);
  };

  const handleReplaceCurrent = () => {
    if (readOnly || !currentMatch) return;
    onReplaceMatch(currentMatch, replacement);
    setStatusMessage('Replaced 1 occurrence');
  };

  const handleReplaceAll = () => {
    if (readOnly || !query || matches.length === 0) return;
    const count = onReplaceAll(query, replacement, searchOpts);
    setStatusMessage(
      count === 0
        ? 'No occurrences replaced'
        : `Replaced ${count} occurrence${count === 1 ? '' : 's'}`,
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/35 px-4 pt-16 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="slides-find-replace-title"
        data-testid="slides-find-replace-dialog"
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Search className="h-4 w-4 text-orange-600 dark:text-orange-400" />
            <h2
              id="slides-find-replace-title"
              className="text-sm font-semibold text-slate-900 dark:text-slate-100"
            >
              Find &amp; Replace
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Find and Replace"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 text-xs">
          {/* Find input + live match counter */}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label
                htmlFor="slides-find-input"
                className="font-medium text-slate-700 dark:text-slate-300"
              >
                Find
              </label>
              <span
                aria-live="polite"
                className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400"
              >
                {query
                  ? matches.length > 0
                    ? `${Math.min(activeIndex + 1, matches.length)} of ${matches.length}`
                    : '0 matches'
                  : 'Enter text to search'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                ref={queryInputRef}
                id="slides-find-input"
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                  setStatusMessage(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    stepMatch(e.shiftKey ? -1 : 1);
                  }
                }}
                placeholder="Search across slide text..."
                className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="button"
                disabled={matches.length === 0}
                onClick={() => stepMatch(-1)}
                title="Previous match (Shift+Enter)"
                aria-label="Previous match"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <ChevronUp className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={matches.length === 0}
                onClick={() => stepMatch(1)}
                title="Next match (Enter)"
                aria-label="Next match"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <ChevronDown className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Replace input */}
          <div>
            <label
              htmlFor="slides-replace-input"
              className="mb-1 block font-medium text-slate-700 dark:text-slate-300"
            >
              Replace with
            </label>
            <input
              id="slides-replace-input"
              type="text"
              disabled={readOnly}
              value={replacement}
              onChange={(e) => setReplacement(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !readOnly) {
                  e.preventDefault();
                  handleReplaceCurrent();
                }
              }}
              placeholder="Replacement text (preserves formatting)"
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-orange-500 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          {/* Search options & scope */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={matchCase}
                  onChange={(e) => {
                    setMatchCase(e.target.checked);
                    setActiveIndex(0);
                  }}
                />
                <span>Match case</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={wholeWord}
                  onChange={(e) => {
                    setWholeWord(e.target.checked);
                    setActiveIndex(0);
                  }}
                />
                <span>Whole word</span>
              </label>
            </div>

            <div
              role="group"
              aria-label="Search scope"
              className="inline-flex rounded-lg border border-slate-200 p-0.5 text-[11px] dark:border-slate-700"
            >
              {(
                [
                  ['all', 'All Slides'],
                  ['current', 'Current Slide'],
                ] as const
              ).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  aria-pressed={scope === val}
                  onClick={() => {
                    setScope(val);
                    setActiveIndex(0);
                  }}
                  className={`rounded-md px-2 py-0.5 font-medium ${
                    scope === val
                      ? 'bg-orange-600 text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {/* Match preview card */}
          {currentMatch && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-950">
              <div className="mb-0.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                <span>Slide {currentMatch.slideIndex + 1}</span>
                <button
                  type="button"
                  onClick={() => onSelectMatch(currentMatch)}
                  className="text-orange-600 hover:underline dark:text-orange-400"
                >
                  Jump to match
                </button>
              </div>
              <p className="truncate font-mono text-[11px] text-slate-700 dark:text-slate-300">
                …{currentMatch.preview}…
              </p>
            </div>
          )}

          {statusMessage && (
            <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
              {statusMessage}
            </p>
          )}

          {/* Action buttons */}
          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <button
              type="button"
              disabled={readOnly || !currentMatch}
              onClick={handleReplaceCurrent}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Replace className="h-3.5 w-3.5" />
              Replace
            </button>
            <button
              type="button"
              disabled={readOnly || matches.length === 0}
              onClick={handleReplaceAll}
              className="inline-flex items-center gap-1 rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-40"
            >
              Replace All ({matches.length})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SlidesFindReplaceDialog;
