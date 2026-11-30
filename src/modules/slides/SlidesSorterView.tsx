import React, {useState} from 'react';
import {Copy, Eye, EyeOff, LayoutGrid, Plus, Trash2} from 'lucide-react';
import {LazySlideThumbnail} from './SlidesFilmstrip';
import type {
  SlideAspectRatio,
  SlideItem,
  SlideLayoutKind,
  SlideMasterSettings,
  SlideSection,
} from './slidesTypes';

interface SlidesSorterViewProps {
  slides: SlideItem[];
  activeSlideId: string;
  selectedSlideIds: string[];
  sections?: SlideSection[];
  themeId: string;
  aspectRatio?: SlideAspectRatio;
  master: SlideMasterSettings;
  assets?: Record<string, string>;
  readOnly?: boolean;
  onSelectSlide: (id: string, opts?: {shiftKey?: boolean; metaOrCtrlKey?: boolean}) => void;
  onOpenSlideNormal: (id: string) => void;
  onAddSlide: (layout: SlideLayoutKind) => void;
  onDuplicateSlides: (slideIds: string[]) => void;
  onDeleteSlides: (slideIds: string[]) => void;
  onToggleHideSlide: (id: string) => void;
  onMoveSlides: (slideIds: string[], targetIndex: number) => void;
  onContextMenuSlide?: (slideId: string, clientX: number, clientY: number) => void;
}

export const SlidesSorterView: React.FC<SlidesSorterViewProps> = ({
  slides,
  activeSlideId,
  selectedSlideIds,
  sections = [],
  themeId,
  aspectRatio = '16:9',
  master,
  assets,
  readOnly = false,
  onSelectSlide,
  onOpenSlideNormal,
  onAddSlide,
  onDuplicateSlides,
  onDeleteSlides,
  onToggleHideSlide,
  onMoveSlides,
  onContextMenuSlide,
}) => {
  const [dragIds, setDragIds] = useState<string[] | null>(null);
  const [dropIdx, setDropIdx] = useState<number | null>(null);

  const selectedSet = new Set(
    selectedSlideIds.length > 0 ? selectedSlideIds : [activeSlideId],
  );
  const sectionMap = new Map(sections.map((s) => [s.id, s.name]));

  const canDeleteSelected = slides.length > selectedSet.size;

  return (
    <div
      data-testid="slides-sorter-view"
      className="flex h-full flex-1 flex-col overflow-hidden bg-slate-100/90 dark:bg-slate-950"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
          <LayoutGrid className="h-4 w-4 text-orange-500" />
          <span>Slide Sorter</span>
          <span className="font-normal text-slate-500 dark:text-slate-400">
            ({slides.length} slides · {selectedSet.size} selected · double-click to edit)
          </span>
        </div>

        {!readOnly && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onAddSlide('title-content')}
              className="inline-flex h-8 items-center gap-1 rounded-md bg-orange-600 px-2.5 text-xs font-semibold text-white hover:bg-orange-700"
            >
              <Plus className="h-3.5 w-3.5" />
              New Slide
            </button>
            <button
              type="button"
              onClick={() => onDuplicateSlides(Array.from(selectedSet))}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Copy className="h-3.5 w-3.5" />
              Duplicate
            </button>
            <button
              type="button"
              disabled={!canDeleteSelected}
              onClick={() => onDeleteSlides(Array.from(selectedSet))}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-40 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-5">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {slides.map((slide, idx) => {
            const isSelected = selectedSet.has(slide.id);
            const isActive = slide.id === activeSlideId;
            const sectionName = slide.sectionId ? sectionMap.get(slide.sectionId) : undefined;

            return (
              <div
                key={slide.id}
                draggable={!readOnly}
                onDragStart={(e) => {
                  if (readOnly) return;
                  const moving = isSelected ? Array.from(selectedSet) : [slide.id];
                  setDragIds(moving);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={(e) => {
                  if (readOnly) return;
                  e.preventDefault();
                  setDropIdx(idx);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (!readOnly && dragIds && dragIds.length > 0) {
                    onMoveSlides(dragIds, idx);
                  }
                  setDragIds(null);
                  setDropIdx(null);
                }}
                onDragEnd={() => {
                  setDragIds(null);
                  setDropIdx(null);
                }}
                onContextMenu={(e) => {
                  if (!onContextMenuSlide) return;
                  e.preventDefault();
                  onContextMenuSlide(slide.id, e.clientX, e.clientY);
                }}
                className={`group rounded-xl border bg-white p-2.5 shadow-sm transition-all dark:bg-slate-900 ${
                  dropIdx === idx ? 'ring-2 ring-orange-500 ring-offset-2 dark:ring-offset-slate-950' : ''
                } ${
                  isActive
                    ? 'border-orange-500 ring-2 ring-orange-400/40'
                    : isSelected
                      ? 'border-orange-400 bg-orange-50/40 dark:border-orange-600 dark:bg-orange-950/20'
                      : 'border-slate-200 hover:border-slate-300 dark:border-slate-800 dark:hover:border-slate-700'
                } ${slide.hidden ? 'opacity-65' : ''}`}
              >
                <div className="mb-1.5 flex items-center justify-between gap-1 text-[11px]">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="font-mono font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                      {idx + 1}
                    </span>
                    {sectionName && (
                      <span className="truncate rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {sectionName}
                      </span>
                    )}
                  </div>
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => onToggleHideSlide(slide.id)}
                      title={slide.hidden ? 'Unhide slide' : 'Hide slide'}
                      aria-label={slide.hidden ? `Unhide slide ${idx + 1}` : `Hide slide ${idx + 1}`}
                      className={`rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800 ${
                        slide.hidden ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'
                      }`}
                    >
                      {slide.hidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={(e) =>
                    onSelectSlide(slide.id, {
                      shiftKey: e.shiftKey,
                      metaOrCtrlKey: e.metaKey || e.ctrlKey,
                    })
                  }
                  onDoubleClick={() => onOpenSlideNormal(slide.id)}
                  aria-label={`Slide ${idx + 1}${slide.name ? `: ${slide.name}` : ''}`}
                  className="block w-full text-left"
                >
                  <LazySlideThumbnail
                    slide={slide}
                    slideIndex={idx}
                    slideCount={slides.length}
                    themeId={themeId}
                    aspectRatio={aspectRatio}
                    master={master}
                    assets={assets}
                  />
                </button>

                <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                  <span className="truncate">{slide.name || slide.layout}</span>
                  <span className="shrink-0 font-mono">{slide.elements.length} obj</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default SlidesSorterView;
