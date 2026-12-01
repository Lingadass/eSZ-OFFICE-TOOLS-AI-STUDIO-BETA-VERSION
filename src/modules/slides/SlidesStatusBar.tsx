import React from 'react';
import {
  AlertTriangle,
  MessageSquareText,
  PanelLeft,
  PanelRight,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {SlideAspectRatio} from './slidesTypes';

interface SlidesStatusBarProps {
  activeSlideIndex: number;
  slideCount: number;
  aspectRatio: SlideAspectRatio;
  themeName: string;
  overflowCount: number;
  isEditing: boolean;
  showFilmstrip: boolean;
  showNotes: boolean;
  showInspector: boolean;
  zoomPct: number;
  onToggleFilmstrip: () => void;
  onToggleNotes: () => void;
  onToggleInspector: () => void;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onClickOverflow: () => void;
}

export const SlidesStatusBar: React.FC<SlidesStatusBarProps> = ({
  activeSlideIndex,
  slideCount,
  aspectRatio,
  themeName,
  overflowCount,
  isEditing,
  showFilmstrip,
  showNotes,
  showInspector,
  zoomPct,
  onToggleFilmstrip,
  onToggleNotes,
  onToggleInspector,
  onZoomOut,
  onZoomIn,
  onClickOverflow,
}) => (
  <footer className="hidden shrink-0 items-center justify-between gap-2 border-t border-slate-200 bg-white px-3 py-1 text-xs text-slate-600 md:flex dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
    <div className="flex min-w-0 items-center gap-2">
      <button
        type="button"
        onClick={onToggleFilmstrip}
        aria-label="Toggle slides filmstrip"
        aria-pressed={showFilmstrip}
        className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium ${
          showFilmstrip
            ? 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300'
            : 'hover:bg-slate-100 dark:hover:bg-slate-800'
        }`}
      >
        <PanelLeft className="h-3.5 w-3.5" />
        <span>Slides</span>
      </button>
      <span className="font-mono text-[11px] tabular-nums">
        Slide {activeSlideIndex + 1} of {slideCount}
      </span>
      <span className="text-slate-300 dark:text-slate-700">·</span>
      <span data-testid="slides-aspect-ratio" className="font-mono text-[11px] text-slate-500">
        {aspectRatio}
      </span>
      <span className="text-slate-300 dark:text-slate-700">·</span>
      <span className="truncate text-[11px] text-slate-500">Theme: {themeName}</span>
      {overflowCount > 0 && (
        <button
          type="button"
          data-testid="slides-overflow-warning"
          onClick={onClickOverflow}
          className="inline-flex h-5 shrink-0 items-center gap-1 rounded border border-amber-300 bg-amber-50 px-1.5 text-[11px] font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
        >
          <AlertTriangle className="h-3 w-3 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>Text overflow ({overflowCount})</span>
        </button>
      )}
    </div>

    <div className="flex items-center gap-1.5">
      <button
        type="button"
        onClick={onToggleNotes}
        aria-label="Toggle speaker notes panel"
        aria-pressed={showNotes}
        className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium ${
          showNotes
            ? 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300'
            : 'hover:bg-slate-100 dark:hover:bg-slate-800'
        }`}
      >
        <MessageSquareText className="h-3.5 w-3.5" />
        <span>Notes</span>
      </button>

      {isEditing && (
        <button
          type="button"
          onClick={onToggleInspector}
          aria-label="Toggle inspector sidebar"
          aria-pressed={showInspector}
          className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium ${
            showInspector
              ? 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <PanelRight className="h-3.5 w-3.5" />
          <span>Inspector</span>
        </button>
      )}

      <div className="mx-1 h-3.5 w-px bg-slate-200 dark:bg-slate-700" />

      <button
        type="button"
        onClick={onZoomOut}
        aria-label="Zoom out slide"
        className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-slate-100 dark:hover:bg-slate-800"
      >
        <ZoomOut className="h-3.5 w-3.5" />
      </button>
      <span className="w-9 text-center font-mono text-[11px] tabular-nums">{zoomPct}%</span>
      <button
        type="button"
        onClick={onZoomIn}
        aria-label="Zoom in slide"
        className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-slate-100 dark:hover:bg-slate-800"
      >
        <ZoomIn className="h-3.5 w-3.5" />
      </button>
    </div>
  </footer>
);
