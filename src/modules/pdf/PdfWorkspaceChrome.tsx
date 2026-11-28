import React from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import {ChevronLeft, ChevronRight, Eye, EyeOff, Lock, Search, X} from 'lucide-react';
import type {
  PdfHeaderFooterConfig,
  PdfPageNumberConfig,
  PdfWatermarkConfig,
} from './pdfTypes';
import type {PdfPageBaseSize, PdfSearchMatch} from './pdfViewerUtils';
import {PDF_UI_STRINGS} from './pdfEditStrings';
import {PdfViewerCanvas} from './PdfViewerCanvas';

export interface PdfSearchBarProps {
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  searchExecutedQuery: string;
  setSearchExecutedQuery: (q: string) => void;
  searchMatchCase: boolean;
  onToggleMatchCase: () => void;
  searchMatches: PdfSearchMatch[];
  setSearchMatches: (m: PdfSearchMatch[]) => void;
  searchHasRun: boolean;
  setSearchHasRun: (v: boolean) => void;
  searchIdx: number;
  searching: boolean;
  onRunSearch: (e?: React.FormEvent) => void;
  onCycleMatch: (delta: number) => void;
  onClose: () => void;
}

export const PdfSearchBar: React.FC<PdfSearchBarProps> = ({
  searchInputRef,
  searchQuery,
  setSearchQuery,
  searchExecutedQuery,
  setSearchExecutedQuery,
  searchMatchCase,
  onToggleMatchCase,
  searchMatches,
  setSearchMatches,
  searchHasRun,
  setSearchHasRun,
  searchIdx,
  searching,
  onRunSearch,
  onCycleMatch,
  onClose,
}) => (
  <form
    onSubmit={onRunSearch}
    data-testid="pdf-search-bar"
    className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-2 dark:border-slate-800 dark:bg-slate-900"
  >
    <Search className="h-4 w-4 text-slate-400" />
    <input
      ref={searchInputRef}
      type="text"
      autoFocus
      aria-label="Find text in PDF"
      value={searchQuery}
      onChange={(e) => {
        setSearchQuery(e.target.value);
        setSearchHasRun(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
          setSearchMatches([]);
          setSearchExecutedQuery('');
          setSearchHasRun(false);
        } else if (e.key === 'Enter' && e.shiftKey && searchMatches.length > 0 && searchQuery === searchExecutedQuery) {
          e.preventDefault();
          onCycleMatch(-1);
        }
      }}
      placeholder="Find text across all pages..."
      className="h-9 min-w-[200px] flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
    />
    <button
      type="button"
      data-testid="pdf-search-match-case"
      aria-label="Match case"
      aria-pressed={searchMatchCase}
      title="Match case"
      onClick={onToggleMatchCase}
      className={`flex h-9 items-center justify-center rounded-lg border px-2.5 text-xs font-bold transition-colors ${
        searchMatchCase
          ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
      }`}
    >
      Aa
    </button>
    <button
      type="submit"
      disabled={searching}
      className="min-h-[36px] rounded-lg bg-blue-700 px-3.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
    >
      {searching ? 'Searching...' : 'Find'}
    </button>
    {searchHasRun && (
      <div className="flex items-center gap-1.5 text-xs tabular-nums text-slate-600 dark:text-slate-300">
        <span data-testid="pdf-search-count">
          {searchMatches.length > 0 ? `${searchIdx + 1} / ${searchMatches.length}` : '0 / 0'}
        </span>
        <button
          type="button"
          disabled={searchMatches.length === 0}
          onClick={() => onCycleMatch(-1)}
          aria-label="Previous search match"
          className="flex h-8 w-8 items-center justify-center rounded border border-slate-200 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={searchMatches.length === 0}
          onClick={() => onCycleMatch(1)}
          aria-label="Next search match"
          className="flex h-8 w-8 items-center justify-center rounded border border-slate-200 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    )}
    <button
      type="button"
      onClick={() => {
        onClose();
        setSearchMatches([]);
        setSearchExecutedQuery('');
        setSearchHasRun(false);
      }}
      aria-label="Close search bar"
      className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
    >
      <X className="h-4 w-4" />
    </button>
  </form>
);

export interface PdfPasswordPromptProps {
  fileName: string;
  passwordInput: string;
  setPasswordInput: (v: string) => void;
  passwordError: string | null;
  setPasswordError: (v: string | null) => void;
  showPassword: boolean;
  setShowPassword: React.Dispatch<React.SetStateAction<boolean>>;
  passwordInputRef: React.RefObject<HTMLInputElement | null>;
  onSubmitPassword: (password: string) => void;
}

export const PdfPasswordPrompt: React.FC<PdfPasswordPromptProps> = ({
  fileName,
  passwordInput,
  setPasswordInput,
  passwordError,
  setPasswordError,
  showPassword,
  setShowPassword,
  passwordInputRef,
  onSubmitPassword,
}) => (
  <div className="flex flex-1 items-center justify-center p-6">
    <form
      data-testid="pdf-password-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!passwordInput) return;
        onSubmitPassword(passwordInput);
      }}
      className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900"
    >
      <Lock className="h-6 w-6 text-blue-700 dark:text-blue-400" />
      <h2 className="mt-3 text-base font-bold text-slate-900 dark:text-slate-100">
        Password Protected PDF
      </h2>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
        Enter the password to unlock <strong>{fileName}</strong> locally on this device.
      </p>
      <div className="relative mt-4">
        <input
          ref={passwordInputRef}
          type={showPassword ? 'text' : 'password'}
          autoFocus
          aria-label="PDF password"
          value={passwordInput}
          onChange={(e) => {
            setPasswordInput(e.target.value);
            if (passwordError) setPasswordError(null);
          }}
          placeholder="PDF password..."
          className={`h-11 w-full rounded-xl border bg-slate-50 pl-3.5 pr-10 text-sm focus:outline-none dark:bg-slate-950 ${
            passwordError
              ? 'border-rose-500 focus:border-rose-600'
              : 'border-slate-200 focus:border-blue-600 dark:border-slate-700'
          }`}
        />
        <button
          type="button"
          onClick={() => setShowPassword((s) => !s)}
          aria-label={showPassword ? 'Hide password' : 'Show password'}
          className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800"
        >
          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
      {passwordError && (
        <p
          role="alert"
          data-testid="pdf-password-error"
          className="mt-2 text-xs font-medium text-rose-600 dark:text-rose-400"
        >
          {passwordError}
        </p>
      )}
      <button
        type="submit"
        disabled={!passwordInput}
        className="mt-3 min-h-[42px] w-full rounded-xl bg-blue-700 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
      >
        Unlock Document
      </button>
    </form>
  </div>
);

export interface PdfPresentationOverlayProps {
  fileId: string;
  pdfDoc: PDFDocumentProxy;
  numPages: number;
  pageBaseSizes: PdfPageBaseSize[];
  currentPage: number;
  scrollSignal: number;
  viewRotation: number;
  darkReading: boolean;
  watermark: PdfWatermarkConfig;
  headerFooter: PdfHeaderFooterConfig;
  pageNumbers: PdfPageNumberConfig;
  searchHighlightSet: Set<number>;
  activeSearchPage: number | null;
  onPageChange: (p: number) => void;
  onJumpToPage: (p: number) => void;
  onBlockedLink: (scheme: string) => void;
  onExit: () => void;
}

export const PdfPresentationOverlay: React.FC<PdfPresentationOverlayProps> = ({
  fileId,
  pdfDoc,
  numPages,
  pageBaseSizes,
  currentPage,
  scrollSignal,
  viewRotation,
  darkReading,
  watermark,
  headerFooter,
  pageNumbers,
  searchHighlightSet,
  activeSearchPage,
  onPageChange,
  onJumpToPage,
  onBlockedLink,
  onExit,
}) => (
  <div
    data-testid="pdf-presentation-overlay"
    className="fixed inset-0 z-50 flex flex-col bg-slate-950"
  >
    <PdfViewerCanvas
      fileId={fileId}
      pdfDoc={pdfDoc}
      numPages={numPages}
      pageBaseSizes={pageBaseSizes}
      currentPage={currentPage}
      scrollSignal={scrollSignal}
      onPageChange={onPageChange}
      onNavigateToPage={onJumpToPage}
      onBlockedLink={onBlockedLink}
      layoutMode="single"
      zoomMode="fit-page"
      zoom={1}
      viewRotation={viewRotation}
      darkReading={darkReading}
      presentationMode
      readOnly
      watermark={watermark}
      headerFooter={headerFooter}
      pageNumbers={pageNumbers}
      searchHighlightPages={searchHighlightSet}
      activeSearchPage={activeSearchPage}
    />
    <div
      data-testid="pdf-presentation-hud"
      className="pointer-events-auto fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-900/90 px-3 py-1.5 text-xs text-slate-100 shadow-2xl backdrop-blur-sm"
    >
      <button
        type="button"
        disabled={currentPage <= 1}
        onClick={() => onJumpToPage(currentPage - 1)}
        aria-label="Previous slide"
        className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-slate-800 disabled:opacity-35"
      >
        <ChevronLeft className="h-4 w-4" />
      </button>
      <span
        data-testid="pdf-presentation-page"
        className="min-w-[84px] text-center font-semibold tabular-nums"
      >
        Page {currentPage} of {numPages}
      </span>
      <button
        type="button"
        disabled={currentPage >= numPages}
        onClick={() => onJumpToPage(currentPage + 1)}
        aria-label="Next slide"
        className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-slate-800 disabled:opacity-35"
      >
        <ChevronRight className="h-4 w-4" />
      </button>
      <span aria-hidden="true" className="mx-1 h-4 w-px bg-slate-700" />
      <button
        type="button"
        onClick={onExit}
        aria-label="Exit presentation mode"
        className="inline-flex h-8 items-center gap-1 rounded-lg bg-slate-800 px-2.5 font-semibold text-slate-100 hover:bg-slate-700"
      >
        <X className="h-3.5 w-3.5" />
        Exit
      </button>
    </div>
  </div>
);

export interface PdfRecoveryAndWarningBannersProps {
  recoveredDraftSavedAt: number | null;
  onRestoreDraft: () => Promise<void>;
  onDiscardDraft: () => Promise<void>;
  isLargePdf: boolean;
  onDismissLargeWarning: () => void;
}

export const PdfRecoveryAndWarningBanners: React.FC<PdfRecoveryAndWarningBannersProps> = ({
  recoveredDraftSavedAt,
  onRestoreDraft,
  onDiscardDraft,
  isLargePdf,
  onDismissLargeWarning,
}) => (
  <>
    {recoveredDraftSavedAt !== null && (
      <div
        data-testid="pdf-recovery-banner"
        role="region"
        aria-label="Recovered PDF edit draft"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200"
      >
        <span>
          <strong>{PDF_UI_STRINGS.recovery.title}:</strong>{' '}
          {PDF_UI_STRINGS.recovery.description} (saved{' '}
          {new Date(recoveredDraftSavedAt).toLocaleTimeString()})
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="pdf-recovery-restore"
            onClick={() => void onRestoreDraft()}
            className="min-h-[30px] rounded-lg bg-amber-700 px-3 font-semibold text-white hover:bg-amber-800"
          >
            {PDF_UI_STRINGS.recovery.restoreBtn}
          </button>
          <button
            type="button"
            data-testid="pdf-recovery-discard"
            onClick={() => void onDiscardDraft()}
            className="min-h-[30px] rounded-lg border border-amber-300 bg-white px-2.5 font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200"
          >
            {PDF_UI_STRINGS.recovery.discardBtn}
          </button>
        </div>
      </div>
    )}

    {isLargePdf && (
      <div
        data-testid="pdf-large-warning"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-200 bg-blue-50 px-4 py-2 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-200"
      >
        <span>
          <strong>{PDF_UI_STRINGS.largeFileWarning.title}:</strong>{' '}
          {PDF_UI_STRINGS.largeFileWarning.description}
        </span>
        <button
          type="button"
          onClick={onDismissLargeWarning}
          className="min-h-[28px] rounded-lg border border-blue-300 bg-white px-2.5 font-semibold text-blue-800 hover:bg-blue-100 dark:border-blue-800 dark:bg-slate-900 dark:text-blue-200"
        >
          {PDF_UI_STRINGS.largeFileWarning.dismissBtn}
        </button>
      </div>
    )}
  </>
);
