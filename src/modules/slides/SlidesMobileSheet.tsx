import React, {useState} from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  Layers,
  Play,
  Plus,
  Redo2,
  SlidersHorizontal,
  Square,
  Type,
  Undo2,
  X,
} from 'lucide-react';
import type {ShapeKind} from './slidesTypes';

interface SlidesMobileSheetProps {
  slideIndex: number;
  slideCount: number;
  canUndo: boolean;
  canRedo: boolean;
  readOnly: boolean;
  onPrevSlide: () => void;
  onNextSlide: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onAddSlide: () => void;
  onAddText: () => void;
  onAddShape: (kind: ShapeKind) => void;
  onPickImage: () => void;
  onToggleFilmstrip: () => void;
  onToggleInspector: () => void;
  onPresent: () => void;
}

export const SlidesMobileSheet: React.FC<SlidesMobileSheetProps> = ({
  slideIndex,
  slideCount,
  canUndo,
  canRedo,
  readOnly,
  onPrevSlide,
  onNextSlide,
  onUndo,
  onRedo,
  onAddSlide,
  onAddText,
  onAddShape,
  onPickImage,
  onToggleFilmstrip,
  onToggleInspector,
  onPresent,
}) => {
  const [insertOpen, setInsertOpen] = useState(false);

  return (
    <div className="md:hidden">
      {/* Slide-up Insert Sheet */}
      {insertOpen && !readOnly && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Insert onto slide"
          className="fixed inset-x-0 bottom-14 z-40 rounded-t-2xl border-t border-slate-200 bg-white p-4 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
              Add to Slide
            </span>
            <button
              type="button"
              onClick={() => setInsertOpen(false)}
              aria-label="Close insert sheet"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                onAddText();
                setInsertOpen(false);
              }}
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <Type className="h-4 w-4 text-orange-600" />
              Text Box
            </button>
            <button
              type="button"
              onClick={() => {
                onAddShape('rounded-rect');
                setInsertOpen(false);
              }}
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <Square className="h-4 w-4 text-blue-600" />
              Shape
            </button>
            <button
              type="button"
              onClick={() => {
                onPickImage();
                setInsertOpen(false);
              }}
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <ImageIcon className="h-4 w-4 text-emerald-600" />
              Image
            </button>
            <button
              type="button"
              onClick={() => {
                onAddSlide();
                setInsertOpen(false);
              }}
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-orange-600 px-3 text-xs font-semibold text-white"
            >
              <Plus className="h-4 w-4" />
              New Slide
            </button>
          </div>
        </div>
      )}

      {/* Fixed Mobile Bottom Bar (44px+ touch targets) */}
      <nav
        aria-label="Mobile slide actions"
        data-testid="slides-mobile-bar"
        className="flex shrink-0 items-center justify-between gap-1 border-t border-slate-200 bg-white px-2 py-1 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            disabled={slideIndex <= 0}
            onClick={onPrevSlide}
            aria-label="Previous slide"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 disabled:opacity-35 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={onToggleFilmstrip}
            aria-label="Toggle slides filmstrip"
            className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2 font-mono text-xs font-semibold tabular-nums text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Layers className="h-3.5 w-3.5 text-orange-600" />
            {slideIndex + 1}/{slideCount}
          </button>
          <button
            type="button"
            disabled={slideIndex >= slideCount - 1}
            onClick={onNextSlide}
            aria-label="Next slide"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 disabled:opacity-35 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>

        <div className="flex items-center gap-0.5">
          {!readOnly && (
            <>
              <button
                type="button"
                disabled={!canUndo}
                onClick={onUndo}
                aria-label="Undo"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 disabled:opacity-35 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Undo2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={!canRedo}
                onClick={onRedo}
                aria-label="Redo"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 disabled:opacity-35 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Redo2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setInsertOpen((v) => !v)}
                aria-label="Insert onto slide"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg bg-orange-600 text-white hover:bg-orange-700"
              >
                <Plus className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={onToggleInspector}
                aria-label="Toggle inspector"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <SlidersHorizontal className="h-4 w-4" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onPresent}
            aria-label="Present slide show"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-orange-700 hover:bg-orange-50 dark:text-orange-400 dark:hover:bg-orange-950/50"
          >
            <Play className="h-4 w-4 fill-current" />
          </button>
        </div>
      </nav>
    </div>
  );
};
