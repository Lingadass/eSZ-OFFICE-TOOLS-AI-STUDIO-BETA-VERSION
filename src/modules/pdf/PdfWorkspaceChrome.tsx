import React from 'react';
import {Link} from 'react-router-dom';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  CopyPlus,
  Download,
  Eye,
  EyeOff,
  FileKey2,
  HardDrive,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type {
  PdfHeaderFooterConfig,
  PdfPageNumberConfig,
  PdfWatermarkConfig,
} from './pdfTypes';
import type {PdfPageBaseSize, PdfSearchMatch} from './pdfViewerUtils';
import type {PdfDigitalSignatureInfo} from './pdfSaveGuard';
import type {PdfSaveFailureState} from './usePdfSaveAndHistory';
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
  saveFailure?: PdfSaveFailureState | null;
  savingInProgress?: boolean;
  onRetrySave?: () => Promise<void>;
  onDownloadRecoveryCopy?: () => void;
  onSaveAsNewVaultFile?: () => Promise<void>;
  onDismissSaveFailure?: () => void;
  passwordDraftNotice?: boolean;
  onOpenPasswordSaveOptions?: () => void;
  undoSaveAvailable?: boolean;
  onUndoLastSave?: () => Promise<void>;
  digitalSignatureInfo?: PdfDigitalSignatureInfo;
  isEditing?: boolean;
  onSaveAsCopy?: () => Promise<void>;
}

export const PdfRecoveryAndWarningBanners: React.FC<PdfRecoveryAndWarningBannersProps> = ({
  recoveredDraftSavedAt,
  onRestoreDraft,
  onDiscardDraft,
  isLargePdf,
  onDismissLargeWarning,
  saveFailure,
  savingInProgress = false,
  onRetrySave,
  onDownloadRecoveryCopy,
  onSaveAsNewVaultFile,
  onDismissSaveFailure,
  passwordDraftNotice = false,
  onOpenPasswordSaveOptions,
  undoSaveAvailable = false,
  onUndoLastSave,
  digitalSignatureInfo,
  isEditing = false,
  onSaveAsCopy,
}) => (
  <>
    {saveFailure && (
      <div
        data-testid="pdf-save-error-banner"
        role="alert"
        className="flex flex-col gap-2 border-b border-rose-300 bg-rose-50 px-4 py-2.5 text-xs text-rose-950 dark:border-rose-900/80 dark:bg-rose-950/60 dark:text-rose-100"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <div>
              <p className="font-bold">Couldn&apos;t save — your edits are still here.</p>
              <p className="mt-0.5 text-rose-800 dark:text-rose-200">{saveFailure.message}</p>
              {saveFailure.isQuotaError && (
                <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] font-semibold">
                  <span className="text-rose-900 dark:text-rose-200">
                    Storage is full. Free space before retrying:
                  </span>
                  <Link
                    to="/settings"
                    className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-rose-700 dark:hover:text-rose-300"
                  >
                    <HardDrive className="h-3.5 w-3.5" />
                    Open Storage Panel
                  </Link>
                  <Link
                    to="/files"
                    className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-rose-700 dark:hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Empty Trash
                  </Link>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {onRetrySave && (
              <button
                type="button"
                data-testid="pdf-save-error-retry"
                disabled={savingInProgress}
                onClick={() => void onRetrySave()}
                className="inline-flex min-h-[30px] items-center gap-1 rounded-lg bg-rose-700 px-3 font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {savingInProgress ? 'Retrying…' : 'Retry'}
              </button>
            )}
            {onDownloadRecoveryCopy && (
              <button
                type="button"
                data-testid="pdf-save-error-download"
                onClick={onDownloadRecoveryCopy}
                className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 font-semibold text-rose-900 hover:bg-rose-100 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-100 dark:hover:bg-rose-950"
              >
                <Download className="h-3.5 w-3.5" />
                Download recovery copy
              </button>
            )}
            {onSaveAsNewVaultFile && (
              <button
                type="button"
                data-testid="pdf-save-error-save-new"
                onClick={() => void onSaveAsNewVaultFile()}
                className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 font-semibold text-rose-900 hover:bg-rose-100 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-100 dark:hover:bg-rose-950"
              >
                <CopyPlus className="h-3.5 w-3.5" />
                Save as new file
              </button>
            )}
            {onDismissSaveFailure && (
              <button
                type="button"
                data-testid="pdf-save-error-dismiss"
                onClick={onDismissSaveFailure}
                className="min-h-[30px] rounded-lg px-2 font-semibold text-rose-800 hover:bg-rose-100 dark:text-rose-200 dark:hover:bg-rose-900/50"
              >
                Dismiss
              </button>
            )}
          </div>
        </div>
      </div>
    )}

    {digitalSignatureInfo?.hasSignedByteRange && (
      <div
        data-testid="pdf-signed-warning-banner"
        role="region"
        aria-label="Digital signature notice"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50/90 px-4 py-2 text-xs text-amber-950 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-100"
      >
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            <strong>Digitally signed PDF</strong>
            {digitalSignatureInfo.signatureCount > 1
              ? ` (${digitalSignatureInfo.signatureCount} signatures)`
              : ''}
            : Editing will invalidate existing digital signatures. Saving defaults to{' '}
            <strong>Save as copy</strong> so the signed original stays intact.
          </span>
        </div>
        {isEditing && onSaveAsCopy && (
          <button
            type="button"
            data-testid="pdf-signed-save-copy-btn"
            onClick={() => void onSaveAsCopy()}
            className="min-h-[28px] rounded-lg bg-amber-700 px-3 font-semibold text-white hover:bg-amber-800"
          >
            Save as copy
          </button>
        )}
      </div>
    )}

    {passwordDraftNotice && isEditing && (
      <div
        data-testid="pdf-password-draft-chip"
        role="status"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-200 bg-indigo-50 px-4 py-1.5 text-xs text-indigo-950 dark:border-indigo-900/70 dark:bg-indigo-950/50 dark:text-indigo-200"
      >
        <span className="inline-flex items-center gap-1.5 font-medium">
          <FileKey2 className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
          Edits kept in draft — password-protected file
        </span>
        {onOpenPasswordSaveOptions && (
          <button
            type="button"
            onClick={onOpenPasswordSaveOptions}
            className="min-h-[26px] rounded-md border border-indigo-300 bg-white px-2.5 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100 dark:border-indigo-700 dark:bg-slate-900 dark:text-indigo-200"
          >
            Save options…
          </button>
        )}
      </div>
    )}

    {undoSaveAvailable && isEditing && onUndoLastSave && (
      <div
        data-testid="pdf-undo-save-banner"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-200 bg-emerald-50/80 px-4 py-1.5 text-xs text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200"
      >
        <span>Verified save complete. Previous version kept locally until your next save.</span>
        <button
          type="button"
          data-testid="pdf-undo-save-btn"
          onClick={() => void onUndoLastSave()}
          className="inline-flex min-h-[26px] items-center gap-1 rounded-md border border-emerald-300 bg-white px-2.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-200"
        >
          <Undo2 className="h-3 w-3" />
          Undo save
        </button>
      </div>
    )}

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

export interface PdfPasswordSaveModalProps {
  open: boolean;
  busy: boolean;
  fileName: string;
  onSaveDecryptedCopy: () => Promise<void>;
  onSaveReencrypted: () => Promise<void>;
  onCancel: () => void;
}

export const PdfPasswordSaveModal: React.FC<PdfPasswordSaveModalProps> = ({
  open,
  busy,
  fileName,
  onSaveDecryptedCopy,
  onSaveReencrypted,
  onCancel,
}) => {
  if (!open) return null;
  return (
    <div
      data-testid="pdf-password-save-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pdf-pw-save-title"
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
            <Lock className="h-5 w-5" />
          </div>
          <div>
            <h2
              id="pdf-pw-save-title"
              className="text-base font-bold text-slate-900 dark:text-slate-100"
            >
              Save password-protected PDF
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              <strong>{fileName}</strong> is encrypted. Choose how to save your pending edits
              without losing work or overwriting unedited bytes:
            </p>
          </div>
        </div>

        <div className="mt-4 space-y-2.5">
          <button
            type="button"
            disabled={busy}
            data-testid="pdf-pw-save-copy-btn"
            onClick={() => void onSaveDecryptedCopy()}
            className="flex w-full flex-col rounded-xl border border-blue-600 bg-blue-700 px-3.5 py-2.5 text-left text-white hover:bg-blue-800 disabled:opacity-50"
          >
            <span className="text-xs font-bold">
              {busy ? 'Working…' : 'Save editable copy without password (Recommended)'}
            </span>
            <span className="mt-0.5 text-[11px] text-blue-100">
              Decrypts a new copy, applies all edits, verifies it, and leaves the encrypted original untouched.
            </span>
          </button>

          <button
            type="button"
            disabled={busy}
            data-testid="pdf-pw-save-reencrypt-btn"
            onClick={() => void onSaveReencrypted()}
            className="flex w-full flex-col rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-left text-slate-900 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <span className="text-xs font-bold">
              Save and re-encrypt with the same password
            </span>
            <span className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
              Decrypts, applies edits, re-encrypts with AES-256, verifies re-opening with your password, then saves atomically.
            </span>
          </button>
        </div>

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            disabled={busy}
            data-testid="pdf-pw-save-cancel-btn"
            onClick={onCancel}
            className="min-h-[36px] rounded-lg border border-slate-200 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Cancel (keep edits in draft)
          </button>
        </div>
      </div>
    </div>
  );
};
