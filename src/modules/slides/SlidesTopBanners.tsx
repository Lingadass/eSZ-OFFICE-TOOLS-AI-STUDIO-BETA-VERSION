import React from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  PanelLeft,
  Play,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react';
import {ViewModeToolbar} from '../../shell/ViewModeToolbar';
import type {SlidesSaveErrorState} from './useSlidesFileIO';

export interface SlidesBannersProps {
  saveError: SlidesSaveErrorState | null;
  savingDeck: boolean;
  recoveredDraft: {savedAt: number} | null;
  onRetrySave: () => void;
  onDownloadRecoveryCopy: () => void;
  onDismissSaveError: () => void;
  onRestoreRecoveredDraft: () => void;
  onDiscardRecoveredDraft: () => void;
}

export const SlidesTopBanners: React.FC<SlidesBannersProps> = ({
  saveError,
  savingDeck,
  recoveredDraft,
  onRetrySave,
  onDownloadRecoveryCopy,
  onDismissSaveError,
  onRestoreRecoveredDraft,
  onDiscardRecoveredDraft,
}) => (
  <>
    {saveError && (
      <div
        role="alert"
        data-testid="slides-save-error-banner"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-red-300 bg-red-50 px-4 py-2 text-xs text-red-950 dark:border-red-800 dark:bg-red-950/70 dark:text-red-100"
      >
        <span className="flex items-center gap-2 font-medium">
          <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
          <span>
            <strong>Couldn&apos;t save — your edits are still here.</strong>{' '}
            <span className="opacity-85">{saveError.message}</span>
          </span>
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={savingDeck}
            onClick={onRetrySave}
            className="inline-flex items-center gap-1 rounded-md bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
          >
            <RefreshCw className={`h-3 w-3 ${savingDeck ? 'animate-spin' : ''}`} />
            {savingDeck ? 'Retrying…' : 'Retry'}
          </button>
          <button
            type="button"
            onClick={onDownloadRecoveryCopy}
            className="inline-flex items-center gap-1 rounded-md border border-red-400/70 bg-white/80 px-2.5 py-1 text-xs font-medium text-red-900 hover:bg-white dark:border-red-700 dark:bg-red-900/50 dark:text-red-100"
          >
            <Download className="h-3 w-3" />
            Download recovery copy
          </button>
          <button
            type="button"
            onClick={onDismissSaveError}
            aria-label="Dismiss save error banner"
            className="rounded p-1 text-red-700 hover:bg-red-100 dark:text-red-200 dark:hover:bg-red-900/50"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    )}

    {recoveredDraft && (
      <div
        role="status"
        data-testid="slides-recovery-banner"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-100"
      >
        <span className="flex items-center gap-2 font-medium">
          <RotateCcw className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          Unsaved offline recovery draft found ({new Date(recoveredDraft.savedAt).toLocaleTimeString()}).
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRestoreRecoveredDraft}
            className="rounded-md bg-amber-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-700"
          >
            Restore Draft
          </button>
          <button
            type="button"
            onClick={onDiscardRecoveredDraft}
            className="rounded-md border border-amber-400/60 px-2.5 py-1 text-xs font-medium hover:bg-amber-100 dark:hover:bg-amber-900/50"
          >
            Discard
          </button>
        </div>
      </div>
    )}
  </>
);

export interface SlidesViewHeaderProps {
  fileName: string;
  zoomPct: number;
  isFavorite: boolean;
  showFilmstrip: boolean;
  activeSlideIndex: number;
  slideCount: number;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onZoomReset: () => void;
  onToggleFavorite: () => void;
  onPrint: () => void;
  onExport: () => void;
  onEdit: () => void;
  onToggleFilmstrip: () => void;
  onPrevSlide: () => void;
  onNextSlide: () => void;
  onPresent: () => void;
}

export const SlidesViewHeader: React.FC<SlidesViewHeaderProps> = ({
  fileName,
  zoomPct,
  isFavorite,
  showFilmstrip,
  activeSlideIndex,
  slideCount,
  onZoomOut,
  onZoomIn,
  onZoomReset,
  onToggleFavorite,
  onPrint,
  onExport,
  onEdit,
  onToggleFilmstrip,
  onPrevSlide,
  onNextSlide,
  onPresent,
}) => (
  <ViewModeToolbar
    fileName={fileName}
    moduleType="slides"
    zoomLabel={`${zoomPct}%`}
    onZoomOut={onZoomOut}
    onZoomIn={onZoomIn}
    onZoomReset={onZoomReset}
    isFavorite={isFavorite}
    onToggleFavorite={onToggleFavorite}
    onPrint={onPrint}
    onExport={onExport}
    exportLabel="Export or download presentation"
    onEdit={onEdit}
    leadingSlot={
      <button
        type="button"
        onClick={onToggleFilmstrip}
        aria-label="Toggle slide thumbnails"
        aria-pressed={showFilmstrip}
        title="Toggle slide thumbnails"
        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
          showFilmstrip
            ? 'border-orange-500 bg-orange-50 text-orange-700 dark:border-orange-500 dark:bg-orange-950/60 dark:text-orange-300'
            : 'border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
        }`}
      >
        <PanelLeft className="h-3.5 w-3.5" />
      </button>
    }
    navigationSlot={
      <div className="flex shrink-0 items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-950">
        <button
          type="button"
          disabled={activeSlideIndex <= 0}
          onClick={onPrevSlide}
          aria-label="Previous slide"
          className="flex h-7 w-7 items-center justify-center rounded-md text-slate-700 hover:bg-slate-200/70 disabled:opacity-35 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
        <span className="whitespace-nowrap px-1.5 text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200">
          {activeSlideIndex + 1} / {slideCount}
        </span>
        <button
          type="button"
          disabled={activeSlideIndex >= slideCount - 1}
          onClick={onNextSlide}
          aria-label="Next slide"
          className="flex h-7 w-7 items-center justify-center rounded-md text-slate-700 hover:bg-slate-200/70 disabled:opacity-35 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    }
    extraActionsSlot={
      <button
        type="button"
        data-testid="slides-present-btn"
        onClick={onPresent}
        aria-label="Present slide show (F5)"
        title="Present slide show (F5)"
        className="hidden h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 sm:inline-flex dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
      >
        <Play className="h-3.5 w-3.5 fill-current" />
        Present
      </button>
    }
  />
);

export interface SlidesNotesPanelProps {
  fileId: string;
  activeSlideIndex: number;
  notes: string;
  isEditing: boolean;
  onChangeNotes: (notes: string) => void;
}

export const SlidesNotesPanel: React.FC<SlidesNotesPanelProps> = ({
  fileId,
  activeSlideIndex,
  notes,
  isEditing,
  onChangeNotes,
}) => (
  <div
    data-testid="slides-notes-panel"
    className="shrink-0 border-t border-slate-200 bg-white px-4 py-2 dark:border-slate-800 dark:bg-slate-900"
  >
    <div className="mb-1 flex items-center justify-between">
      <label
        htmlFor={`speaker-notes-${fileId}`}
        className="text-[11px] font-semibold text-slate-500 dark:text-slate-400"
      >
        Speaker Notes — Slide {activeSlideIndex + 1}
      </label>
      {isEditing && (
        <span className="hidden text-[11px] text-slate-400 sm:inline">
          Double-click text to edit · Hold Alt to bypass snapping · Ctrl+F to find · Ctrl+K for actions
        </span>
      )}
    </div>
    {isEditing ? (
      <textarea
        id={`speaker-notes-${fileId}`}
        rows={2}
        value={notes}
        onChange={(e) => onChangeNotes(e.target.value)}
        placeholder="Click to add speaker notes for Presenter Mode..."
        className="w-full resize-none rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-orange-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
      />
    ) : (
      <div
        id={`speaker-notes-${fileId}`}
        className="max-h-20 min-h-[38px] overflow-y-auto rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs whitespace-pre-wrap text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
      >
        {notes.trim() || 'No speaker notes for this slide.'}
      </div>
    )}
  </div>
);
