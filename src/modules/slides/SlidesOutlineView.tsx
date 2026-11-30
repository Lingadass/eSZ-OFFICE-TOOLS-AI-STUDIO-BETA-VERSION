import React from 'react';
import {ArrowDown, ArrowUp, ExternalLink, EyeOff, FileText, Plus} from 'lucide-react';
import type {SlideElement, SlideItem, SlideLayoutKind, TextElement} from './slidesTypes';

interface SlidesOutlineViewProps {
  slides: SlideItem[];
  activeSlideId: string;
  readOnly?: boolean;
  onSelectSlide: (slideId: string) => void;
  onOpenSlideNormal: (slideId: string) => void;
  onUpdateElementText: (slideId: string, elementId: string, text: string) => void;
  onUpdateSlideNotes: (slideId: string, notes: string) => void;
  onAddSlide: (layout: SlideLayoutKind) => void;
  onReorderSlides: (fromIndex: number, toIndex: number) => void;
}

function getSlideTextElements(elements: SlideElement[]): {
  titleEl: TextElement | null;
  bodyEls: TextElement[];
} {
  const texts = elements.filter((el): el is TextElement => el.type === 'text');
  if (texts.length === 0) return {titleEl: null, bodyEls: []};
  const explicitTitle = texts.find((t) => t.role === 'title');
  const titleEl = explicitTitle ?? texts[0];
  const bodyEls = texts.filter((t) => t.id !== titleEl.id);
  return {titleEl, bodyEls};
}

export const SlidesOutlineView: React.FC<SlidesOutlineViewProps> = ({
  slides,
  activeSlideId,
  readOnly = false,
  onSelectSlide,
  onOpenSlideNormal,
  onUpdateElementText,
  onUpdateSlideNotes,
  onAddSlide,
  onReorderSlides,
}) => {
  return (
    <div
      data-testid="slides-outline-view"
      className="flex h-full flex-1 flex-col overflow-hidden bg-slate-50 dark:bg-slate-950"
    >
      <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
          <FileText className="h-4 w-4 text-orange-500" />
          <span>Outline View</span>
          <span className="font-normal text-slate-500 dark:text-slate-400">
            (Edits sync live with slide text & speaker notes)
          </span>
        </div>
        {!readOnly && (
          <button
            type="button"
            onClick={() => onAddSlide('title-content')}
            className="inline-flex h-8 items-center gap-1 rounded-md bg-orange-600 px-2.5 text-xs font-semibold text-white hover:bg-orange-700"
          >
            <Plus className="h-3.5 w-3.5" />
            New Slide
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-4 md:p-6">
        <div className="mx-auto max-w-3xl space-y-3">
          {slides.map((slide, idx) => {
            const {titleEl, bodyEls} = getSlideTextElements(slide.elements);
            const active = slide.id === activeSlideId;

            return (
              <section
                key={slide.id}
                onClick={() => onSelectSlide(slide.id)}
                className={`rounded-xl border bg-white p-4 transition-colors dark:bg-slate-900 ${
                  active
                    ? 'border-orange-500 ring-1 ring-orange-400/40'
                    : 'border-slate-200 hover:border-slate-300 dark:border-slate-800 dark:hover:border-slate-700'
                } ${slide.hidden ? 'opacity-70' : ''}`}
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-slate-100 font-mono text-xs font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                      {idx + 1}
                    </span>
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {slide.name || slide.layout}
                    </span>
                    {slide.hidden && (
                      <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                        <EyeOff className="h-3 w-3" />
                        Hidden
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    {!readOnly && (
                      <>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={(e) => {
                            e.stopPropagation();
                            onReorderSlides(idx, idx - 1);
                          }}
                          aria-label={`Move slide ${idx + 1} up`}
                          className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === slides.length - 1}
                          onClick={(e) => {
                            e.stopPropagation();
                            onReorderSlides(idx, idx + 1);
                          }}
                          aria-label={`Move slide ${idx + 1} down`}
                          className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenSlideNormal(slide.id);
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Canvas
                    </button>
                  </div>
                </div>

                {titleEl ? (
                  <input
                    type="text"
                    readOnly={readOnly}
                    aria-label={`Slide ${idx + 1} title`}
                    value={titleEl.text}
                    onChange={(e) => onUpdateElementText(slide.id, titleEl.id, e.target.value)}
                    placeholder="Slide title"
                    className="mb-2 w-full rounded-md border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-sm font-semibold text-slate-900 outline-none focus:border-orange-500 focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                ) : (
                  <p className="mb-2 text-xs italic text-slate-400">
                    No title text box on this slide.
                  </p>
                )}

                {bodyEls.length > 0 && (
                  <div className="mb-2.5 space-y-1.5">
                    {bodyEls.map((el, bIdx) => (
                      <textarea
                        key={el.id}
                        readOnly={readOnly}
                        rows={Math.max(2, Math.min(6, el.text.split('\n').length))}
                        aria-label={`Slide ${idx + 1} body block ${bIdx + 1}`}
                        value={el.text}
                        onChange={(e) => onUpdateElementText(slide.id, el.id, e.target.value)}
                        placeholder="Slide body text…"
                        className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs leading-relaxed text-slate-700 outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                      />
                    ))}
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    Speaker Notes
                  </label>
                  <textarea
                    readOnly={readOnly}
                    rows={2}
                    aria-label={`Slide ${idx + 1} speaker notes`}
                    value={slide.notes}
                    onChange={(e) => onUpdateSlideNotes(slide.id, e.target.value)}
                    placeholder="Add presenter notes for this slide…"
                    className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-600 outline-none focus:border-orange-500 focus:bg-white dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300"
                  />
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default SlidesOutlineView;
