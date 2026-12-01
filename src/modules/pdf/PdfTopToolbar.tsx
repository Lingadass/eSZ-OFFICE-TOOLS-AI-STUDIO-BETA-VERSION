import React from 'react';
import {
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Download,
  FileDiff,
  FileImage,
  FileText,
  Gauge,
  Hand,
  Hash,
  Layers,
  Lock,
  Maximize2,
  MessageSquare,
  Minimize2,
  Moon,
  PanelLeft,
  PenTool,
  Presentation,
  Printer,
  Redo2,
  Replace,
  RotateCw,
  Save,
  ScanText,
  ScrollText,
  Search,
  ShieldCheck,
  Star,
  Sun,
  Undo2,
  Wand2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {ViewModeToolbar} from '../../shell/ViewModeToolbar';
import type {PdfAnnotationItem, PdfLayoutMode, PdfSaveMode, PdfZoomMode} from './pdfTypes';
import {clampPdfZoom} from './pdfViewerUtils';
import {useEditStore} from './useEditStore';
import {PDF_UI_STRINGS} from './pdfEditStrings';
import {PdfPropertyBar} from './PdfPropertyBar';
import type {PdfOverlayTab} from './PdfOverlaysModal';

export interface PdfTopToolbarProps {
  fileId: string;
  fileName: string;
  isFavorite: boolean;
  isEditing: boolean;
  numPages: number;
  currentPage: number;
  pageInput: string;
  setPageInput: (v: string) => void;
  commitPageInput: () => void;
  suppressNextPageBlurRef: React.MutableRefObject<boolean>;
  jumpToPage: (pageNum: number) => void;
  zoomMode: PdfZoomMode;
  setZoomMode: React.Dispatch<React.SetStateAction<PdfZoomMode>>;
  zoom: number;
  setZoom: React.Dispatch<React.SetStateAction<number>>;
  zoomDisplayLabel: string;
  layoutMode: PdfLayoutMode;
  setLayoutMode: (m: PdfLayoutMode) => void;
  viewRotation: number;
  setViewRotation: React.Dispatch<React.SetStateAction<number>>;
  darkReading: boolean;
  setDarkReading: React.Dispatch<React.SetStateAction<boolean>>;
  handTool: boolean;
  setHandTool: React.Dispatch<React.SetStateAction<boolean>>;
  sidebarOpen: boolean;
  setSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>;
  searchOpen: boolean;
  setSearchOpen: React.Dispatch<React.SetStateAction<boolean>>;
  commentsOpen: boolean;
  setCommentsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onEnterPresentation: () => void;
  onPrint: () => void;
  onExportDevice: () => void;
  onToggleFavorite: () => void;
  onEnterEdit: () => void;
  onDoneEditing: () => void;
  annotations: PdfAnnotationItem[];
  pendingRedactionsCount: number;
  hasActiveOverlays: boolean;
  activePassword: string | undefined;
  formsDesignerOpen: boolean;
  setFormsDesignerOpen: (open: boolean) => void;
  formsCount: number;
  unsignedSignatureCount: number;
  onJumpToNextSignatureField: () => void;
  onOpenOrganize: () => void;
  onOpenSignatureModal: () => void;
  onOpenSecurityModal: (tab: 'security' | 'convert' | 'ocr') => void;
  onOpenFindReplaceModal: (tab: 'replace' | 'redact') => void;
  onOpenCompareModal: () => void;
  onOpenOptimizeAuditModal: (tab: 'optimize' | 'audit') => void;
  onOpenOverlaysModal: (tab: PdfOverlayTab) => void;
  onOpenVersionsModal: () => void;
  snapshotsCount: number;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  saveMenuOpen: boolean;
  setSaveMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  saveMenuRef: React.RefObject<HTMLDivElement | null>;
  onCommitSave: (silent?: boolean, saveMode?: PdfSaveMode) => Promise<void>;
  onSaveEditableCopy: () => Promise<void>;
  onSaveFlattenedCopy: () => Promise<void>;
  onExportFlattenedToDevice: () => Promise<void>;
  onAutoDetectLinks: () => void;
  onCommitContentEdits: () => void;
  isCommittingContent: boolean;
  hasDigitalSignature?: boolean;
  savingInProgress?: boolean;
  onToast: (msg: string, variant?: 'success' | 'error' | 'info' | 'warning') => void;
}

export const PdfTopToolbar: React.FC<PdfTopToolbarProps> = ({
  fileId,
  fileName,
  isFavorite,
  isEditing,
  numPages,
  currentPage,
  pageInput,
  setPageInput,
  commitPageInput,
  suppressNextPageBlurRef,
  jumpToPage,
  zoomMode,
  setZoomMode,
  zoom,
  setZoom,
  zoomDisplayLabel,
  layoutMode,
  setLayoutMode,
  setViewRotation,
  darkReading,
  setDarkReading,
  handTool,
  setHandTool,
  sidebarOpen,
  setSidebarOpen,
  searchOpen,
  setSearchOpen,
  commentsOpen,
  setCommentsOpen,
  isFullscreen,
  onToggleFullscreen,
  onEnterPresentation,
  onPrint,
  onExportDevice,
  onToggleFavorite,
  onEnterEdit,
  onDoneEditing,
  annotations,
  pendingRedactionsCount,
  hasActiveOverlays,
  activePassword,
  formsDesignerOpen,
  setFormsDesignerOpen,
  formsCount,
  unsignedSignatureCount,
  onJumpToNextSignatureField,
  onOpenOrganize,
  onOpenSignatureModal,
  onOpenSecurityModal,
  onOpenFindReplaceModal,
  onOpenCompareModal,
  onOpenOptimizeAuditModal,
  onOpenOverlaysModal,
  onOpenVersionsModal,
  snapshotsCount,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  saveMenuOpen,
  setSaveMenuOpen,
  saveMenuRef,
  onCommitSave,
  onSaveEditableCopy,
  onSaveFlattenedCopy,
  onExportFlattenedToDevice,
  onAutoDetectLinks,
  onCommitContentEdits,
  isCommittingContent,
  hasDigitalSignature = false,
  savingInProgress = false,
  onToast,
}) => {
  const pageNavControl = (
    <div className="flex shrink-0 items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 px-0.5 py-0.5 dark:border-slate-700 dark:bg-slate-950">
      <button
        type="button"
        disabled={currentPage <= 1}
        onClick={() => jumpToPage(currentPage - 1)}
        aria-label="Previous page"
        className="flex h-7 w-7 items-center justify-center rounded-md text-slate-700 hover:bg-slate-200/70 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800"
      >
        <ChevronLeft className="h-4 w-4" />
      </button>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          commitPageInput();
        }}
        className="flex items-center gap-1 px-1 text-xs tabular-nums"
      >
        <span className="hidden text-slate-500 sm:inline dark:text-slate-400">Page</span>
        <input
          type="text"
          inputMode="numeric"
          aria-label="Current page number"
          value={pageInput}
          onChange={(e) => setPageInput(e.target.value.replace(/[^0-9]/g, ''))}
          onFocus={(e) => {
            suppressNextPageBlurRef.current = false;
            e.currentTarget.select();
          }}
          onBlur={() => {
            if (suppressNextPageBlurRef.current) {
              suppressNextPageBlurRef.current = false;
              return;
            }
            commitPageInput();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              suppressNextPageBlurRef.current = true;
              setPageInput(String(currentPage));
              e.currentTarget.blur();
            }
          }}
          className="h-6 w-11 rounded border border-slate-200 bg-white text-center text-xs font-semibold text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        />
        <span className="text-slate-500 dark:text-slate-400">of {numPages || 1}</span>
      </form>
      <button
        type="button"
        disabled={currentPage >= numPages}
        onClick={() => jumpToPage(currentPage + 1)}
        aria-label="Next page"
        className="flex h-7 w-7 items-center justify-center rounded-md text-slate-700 hover:bg-slate-200/70 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800"
      >
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  );

  if (!isEditing) {
    return (
      <ViewModeToolbar
        fileName={fileName}
        moduleType="pdf"
        zoomLabel={zoomDisplayLabel}
        onZoomOut={() => {
          setZoomMode('custom');
          setZoom((z) => clampPdfZoom(Number((z - 0.15).toFixed(2))));
        }}
        onZoomIn={() => {
          setZoomMode('custom');
          setZoom((z) => clampPdfZoom(Number((z + 0.15).toFixed(2))));
        }}
        onZoomReset={() => setZoomMode((m) => (m === 'fit-width' ? 'fit-page' : 'fit-width'))}
        isFavorite={isFavorite}
        onToggleFavorite={onToggleFavorite}
        onSearch={() => setSearchOpen((s) => !s)}
        searchActive={searchOpen}
        onPrint={onPrint}
        onExport={onExportDevice}
        exportLabel="Download PDF"
        onEdit={onEnterEdit}
        leadingSlot={
          <button
            type="button"
            onClick={() => setSidebarOpen((o) => !o)}
            aria-label="Toggle thumbnails and outline sidebar"
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-slate-700 transition-colors dark:text-slate-200 ${
              sidebarOpen
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                : 'border-slate-200 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800'
            }`}
          >
            <PanelLeft className="h-4 w-4" />
          </button>
        }
        navigationSlot={pageNavControl}
        extraActionsSlot={
          <>
            <button
              type="button"
              data-testid="pdf-hand-tool-btn"
              aria-pressed={handTool}
              onClick={() => setHandTool((h) => !h)}
              aria-label="Hand tool (pan)"
              title="Hand tool — drag to pan (H)"
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                handTool
                  ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                  : 'border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <Hand className="h-3.5 w-3.5" />
            </button>
            <div className="hidden shrink-0 items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 p-0.5 md:flex dark:border-slate-700 dark:bg-slate-950">
              {(
                [
                  ['single', 'Single page view', FileText],
                  ['continuous', 'Continuous scroll view', ScrollText],
                  ['two-page', 'Two-page spread view', Columns2],
                ] as const
              ).map(([viewModeOption, label, Icon]) => (
                <button
                  key={viewModeOption}
                  type="button"
                  onClick={() => setLayoutMode(viewModeOption)}
                  aria-label={label}
                  title={label}
                  className={`flex h-7 w-7 items-center justify-center rounded-md ${
                    layoutMode === viewModeOption
                      ? 'bg-white text-blue-700 shadow-xs dark:bg-slate-800 dark:text-blue-400'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                </button>
              ))}
            </div>
            <button
              type="button"
              data-testid="pdf-presentation-btn"
              onClick={onEnterPresentation}
              aria-label="Presentation mode"
              title="Presentation mode"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Presentation className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewRotation((r) => (r + 90) % 360)}
              aria-label="Rotate view 90 degrees clockwise"
              title="Rotate view"
              className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 lg:flex dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setDarkReading((d) => !d)}
              aria-label="Toggle PDF dark reading mode"
              title="Dark reading mode"
              className={`hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors lg:flex ${
                darkReading
                  ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                  : 'border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              {darkReading ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
            {annotations.length > 0 && (
              <button
                type="button"
                onClick={() => setCommentsOpen((o) => !o)}
                aria-label="Toggle comments panel"
                title="Comments & markup summary"
                className={`flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2 text-xs font-semibold transition-colors ${
                  commentsOpen
                    ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                <span className="tabular-nums">{annotations.length}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onToggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              title="Fullscreen"
              className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 xl:flex dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>
          </>
        }
      />
    );
  }

  return (
    <>
      <div className="flex shrink-0 items-center justify-between gap-1.5 overflow-x-auto border-b border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-900">
        {/* Left: Sidebar toggle + Page Navigation + Zoom */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setSidebarOpen((o) => !o)}
            aria-label="Toggle thumbnails and outline sidebar"
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-slate-700 transition-colors dark:text-slate-200 ${
              sidebarOpen
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                : 'border-slate-200 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800'
            }`}
          >
            <PanelLeft className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onToggleFavorite}
            aria-label={isFavorite ? 'Remove from favourites' : 'Add to favourites'}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Star className={`h-4 w-4 ${isFavorite ? 'fill-amber-400 text-amber-500' : ''}`} />
          </button>

          {pageNavControl}

          <div className="flex shrink-0 items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 px-0.5 py-0.5 dark:border-slate-700 dark:bg-slate-950">
            <button
              type="button"
              onClick={() => {
                setZoomMode('custom');
                setZoom((z) => clampPdfZoom(Number((z - 0.15).toFixed(2))));
              }}
              aria-label="Zoom out"
              className="flex h-7 w-7 items-center justify-center rounded-md text-slate-700 hover:bg-slate-200/70 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoomMode((m) => (m === 'fit-width' ? 'fit-page' : 'fit-width'))}
              className="min-h-[28px] whitespace-nowrap rounded-md px-1.5 text-xs font-semibold tabular-nums text-slate-700 hover:bg-slate-200/70 dark:text-slate-200 dark:hover:bg-slate-800"
              title="Toggle Fit Width / Fit Page"
            >
              {zoomDisplayLabel}
            </button>
            <button
              type="button"
              onClick={() => {
                setZoomMode('custom');
                setZoom((z) => clampPdfZoom(Number((z + 0.15).toFixed(2))));
              }}
              aria-label="Zoom in"
              className="flex h-7 w-7 items-center justify-center rounded-md text-slate-700 hover:bg-slate-200/70 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            data-testid="pdf-hand-tool-btn"
            aria-pressed={handTool}
            onClick={() => {
              setHandTool((prev) => {
                const next = !prev;
                if (next) useEditStore.getState().setActiveTool(fileId, 'select');
                return next;
              });
            }}
            aria-label="Hand tool (pan)"
            title="Hand tool — drag to pan (H)"
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
              handTool
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                : 'border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <Hand className="h-3.5 w-3.5" />
          </button>

          <div className="hidden shrink-0 items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 p-0.5 xl:flex dark:border-slate-700 dark:bg-slate-950">
            {(
              [
                ['single', 'Single page view', FileText],
                ['continuous', 'Continuous scroll view', ScrollText],
                ['two-page', 'Two-page spread view', Columns2],
              ] as const
            ).map(([m, label, Icon]) => (
              <button
                key={m}
                type="button"
                onClick={() => setLayoutMode(m)}
                aria-label={label}
                title={label}
                className={`flex h-7 w-7 items-center justify-center rounded-md ${
                  layoutMode === m
                    ? 'bg-white text-blue-700 shadow-xs dark:bg-slate-800 dark:text-blue-400'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            ))}
          </div>

          <button
            type="button"
            data-testid="pdf-presentation-btn"
            onClick={onEnterPresentation}
            aria-label="Presentation mode"
            title="Presentation mode"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Presentation className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setViewRotation((r) => (r + 90) % 360)}
            aria-label="Rotate view 90 degrees clockwise"
            title="Rotate view"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RotateCw className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setDarkReading((d) => !d)}
            aria-label="Toggle PDF dark reading mode"
            title="Dark reading mode"
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
              darkReading
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                : 'border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            {darkReading ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => setSearchOpen((s) => !s)}
            aria-label="Search inside PDF"
            title="Search text (Ctrl+F)"
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
              searchOpen
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                : 'border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <Search className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            title="Fullscreen"
            className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 2xl:flex dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={onPrint}
            aria-label="Print PDF"
            title="Print PDF"
            className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 xl:flex dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Printer className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Right: Feature Modals, Undo/Redo, Save, Export */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onOpenOrganize}
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <Layers className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Organize
          </button>

          <button
            type="button"
            data-testid="pdf-forms-toggle"
            onClick={() => {
              const next = !formsDesignerOpen;
              setFormsDesignerOpen(next);
              if (next) setCommentsOpen(false);
            }}
            className={`inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-xs font-semibold transition-colors ${
              formsDesignerOpen
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <CheckSquare className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Forms
            {formsCount > 0 && (
              <span className="rounded bg-blue-100 px-1 text-[10px] font-bold tabular-nums text-blue-700 dark:bg-blue-900/60 dark:text-blue-200">
                {formsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="pdf-btn-sign"
            onClick={onOpenSignatureModal}
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <PenTool className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Sign
          </button>

          {unsignedSignatureCount > 0 && (
            <button
              type="button"
              data-testid="pdf-toolbar-sign-here"
              onClick={onJumpToNextSignatureField}
              className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-amber-500 px-2 text-xs font-semibold text-slate-950 hover:bg-amber-400"
            >
              <PenTool className="h-3.5 w-3.5" />
              Sign Here ({unsignedSignatureCount})
            </button>
          )}

          <button
            type="button"
            onClick={async () => {
              if (!activePassword && (annotations.some((a) => a.tool !== 'redact') || hasActiveOverlays)) {
                await onCommitSave(true);
              }
              onOpenSecurityModal('security');
            }}
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <Lock className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Protect
          </button>

          <button
            type="button"
            onClick={() => onOpenSecurityModal('convert')}
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <FileImage className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Convert
          </button>

          <button
            type="button"
            data-testid="pdf-btn-find-replace"
            onClick={() => onOpenFindReplaceModal('replace')}
            title="Find & Replace Text / Search & Redact (PII Presets)"
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <Replace className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            <span className="hidden lg:inline">Replace</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenSecurityModal('ocr')}
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <ScanText className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            OCR
          </button>

          <button
            type="button"
            data-testid="pdf-btn-compare"
            onClick={onOpenCompareModal}
            title="Compare two PDFs (Visual Diff & Text Diff)"
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <FileDiff className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            <span className="hidden lg:inline">Compare</span>
          </button>

          <button
            type="button"
            data-testid="pdf-btn-optimize"
            onClick={() => onOpenOptimizeAuditModal('optimize')}
            title="Optimize PDF size (Web / Print / Smallest)"
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <Gauge className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            <span className="hidden lg:inline">Optimize</span>
          </button>

          <button
            type="button"
            data-testid="pdf-btn-audit"
            onClick={() => onOpenOptimizeAuditModal('audit')}
            title="PDF/A archival check & Accessibility checker"
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            <span className="hidden xl:inline">Check</span>
          </button>

          <button
            type="button"
            data-testid="pdf-btn-page-numbers"
            onClick={() => onOpenOverlaysModal('page-numbers')}
            title="Page numbers, Header/Footer & Watermark"
            className="hidden min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 xl:inline-flex dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Hash className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Page #
          </button>

          <button
            type="button"
            data-testid="pdf-btn-header-footer"
            onClick={() => onOpenOverlaysModal('header-footer')}
            title="Header & Footer"
            className="hidden min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 2xl:inline-flex dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <FileText className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Header/Footer
          </button>

          <button
            type="button"
            data-testid="pdf-btn-watermark"
            onClick={() => onOpenOverlaysModal('watermark')}
            title="Watermark"
            className="hidden min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 2xl:inline-flex dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Wand2 className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Watermark
          </button>

          <button
            type="button"
            data-testid="pdf-comments-toggle"
            onClick={() => setCommentsOpen((o) => !o)}
            aria-label="Toggle comments panel"
            title="Comments & annotation list"
            className={`inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-xs font-semibold transition-colors ${
              commentsOpen
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            <span className="hidden sm:inline">Comments</span>
            {annotations.length > 0 && (
              <span className="rounded bg-blue-100 px-1 text-[10px] font-bold tabular-nums text-blue-700 dark:bg-blue-900/60 dark:text-blue-200">
                {annotations.length}
              </span>
            )}
          </button>

          {pendingRedactionsCount > 0 && (
            <button
              type="button"
              onClick={() => onOpenFindReplaceModal('redact')}
              className="inline-flex min-h-[32px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-rose-700 px-2.5 text-xs font-semibold text-white hover:bg-rose-800"
            >
              Commit {pendingRedactionsCount} Redaction{pendingRedactionsCount > 1 ? 's' : ''}
            </button>
          )}

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              disabled={!canUndo}
              onClick={onUndo}
              aria-label="Undo PDF change"
              title="Undo (Ctrl+Z)"
              className="flex h-8 w-7 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={onRedo}
              aria-label="Redo PDF change"
              title="Redo (Ctrl+Shift+Z)"
              className="flex h-8 w-7 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Hybrid Save Split Button */}
          <div ref={saveMenuRef} className="relative flex shrink-0 items-center">
            <button
              type="button"
              data-testid="pdf-save-btn"
              disabled={savingInProgress}
              title={
                hasDigitalSignature
                  ? 'Save as copy to preserve existing digital signatures'
                  : 'Verify and save changes'
              }
              onClick={() =>
                void (hasDigitalSignature
                  ? onSaveEditableCopy()
                  : onCommitSave(false, 'editable'))
              }
              className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-l-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              <Save className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
              {savingInProgress ? 'Saving…' : hasDigitalSignature ? 'Save Copy' : 'Save'}
            </button>
            <button
              type="button"
              data-testid="pdf-save-menu-btn"
              onClick={() => setSaveMenuOpen((o) => !o)}
              aria-label="More save and flatten options"
              className="flex h-8 w-6 items-center justify-center rounded-r-lg border border-l-0 border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
            {saveMenuOpen && (() => {
              const rect = saveMenuRef.current?.getBoundingClientRect();
              const top = rect ? rect.bottom + 6 : 96;
              const right = rect ? Math.max(8, window.innerWidth - rect.right) : 16;
              return (
                <div
                  data-testid="pdf-save-menu"
                  style={{top: `${top}px`, right: `${right}px`}}
                  className="fixed z-50 w-60 rounded-xl border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-900"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSaveMenuOpen(false);
                      void onCommitSave(false, 'editable');
                    }}
                    className="flex w-full flex-col px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      Save (Keep Editable)
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {hasDigitalSignature
                        ? 'Warning: overwrites file & invalidates digital signatures'
                        : 'Standard PDF annotations, editable on reopen'}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="pdf-save-copy-btn"
                    onClick={() => void onSaveEditableCopy()}
                    className="flex w-full flex-col px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      {PDF_UI_STRINGS.safety.saveCopyLabel}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {PDF_UI_STRINGS.safety.saveCopyHint}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="pdf-save-flattened-copy-btn"
                    onClick={() => void onSaveFlattenedCopy()}
                    className="flex w-full flex-col px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      Save Flattened Copy
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Bakes markup permanently into a new vault file
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void onExportFlattenedToDevice()}
                    className="flex w-full flex-col px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      Export Flattened for Print
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Downloads a print-ready flattened PDF
                    </span>
                  </button>
                  <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                  <button
                    type="button"
                    data-testid="pdf-versions-btn"
                    onClick={() => {
                      setSaveMenuOpen(false);
                      onOpenVersionsModal();
                    }}
                    className="flex w-full flex-col px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <span className="text-xs font-semibold text-blue-700 dark:text-blue-400">
                      {PDF_UI_STRINGS.safety.versionsMenuLabel}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {PDF_UI_STRINGS.safety.versionsMenuHint} ({snapshotsCount})
                    </span>
                  </button>
                </div>
              );
            })()}
          </div>

          <button
            type="button"
            onClick={onExportDevice}
            aria-label="Export PDF to device"
            title="Export PDF"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onDoneEditing}
            aria-label="Done editing"
            title="Save and return to View mode"
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            <Check className="h-3.5 w-3.5" />
            Done
          </button>
        </div>
      </div>

      <PdfPropertyBar
        fileId={fileId}
        pageCount={numPages || 1}
        onAutoDetectLinks={onAutoDetectLinks}
        onCommitContentEdits={onCommitContentEdits}
        isCommittingContent={isCommittingContent}
        onToast={onToast}
      />
    </>
  );
};
