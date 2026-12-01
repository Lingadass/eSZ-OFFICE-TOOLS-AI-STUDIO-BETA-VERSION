import React, {Suspense, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {OfficeFileRecord, TabMode, WorkspaceTab} from '../../core/types';
import {updateFileLastPage} from '../../core/storage/fileRepository';
import {formatBytes} from '../../core/storage/fileRules';
import {useWorkspaceStore} from '../../core/workspace/useWorkspaceStore';
import {ViewModeMobileBar} from '../../shell/ViewModeToolbar';
import type {
  PdfHeaderFooterConfig,
  PdfLayoutMode,
  PdfPageNumberConfig,
  PdfWatermarkConfig,
  PdfZoomMode,
} from './pdfTypes';
import {PdfViewerCanvas} from './PdfViewerCanvas';
import {PdfToolRail} from './PdfToolRail';
import {useEditStore} from './useEditStore';
import {PDF_TOOL_HINTS, PDF_UI_STRINGS} from './pdfEditStrings';
import {clampPdfZoom} from './pdfViewerUtils';
import type {PdfOverlayTab} from './PdfOverlaysModal';
import {usePdfSafetyAndRecovery} from './usePdfSafetyAndRecovery';
import {usePdfForms} from './usePdfForms';

const PdfCommentsPanel = React.lazy(() =>
  import('./PdfCommentsPanel').then((m) => ({default: m.PdfCommentsPanel})),
);
const PdfFormDesigner = React.lazy(() =>
  import('./PdfFormDesigner').then((m) => ({default: m.PdfFormDesigner})),
);
import {type LatestPdfStateSnapshot, usePdfSaveAndHistory} from './usePdfSaveAndHistory';
import {usePdfDocumentLoader} from './usePdfDocumentLoader';
import {usePdfShortcutsAndCommands} from './usePdfShortcutsAndCommands';
import {PdfTopToolbar} from './PdfTopToolbar';
import {PdfLeftSidebar} from './PdfLeftSidebar';
import {
  PdfPasswordPrompt,
  PdfPasswordSaveModal,
  PdfPresentationOverlay,
  PdfRecoveryAndWarningBanners,
  PdfSearchBar,
} from './PdfWorkspaceChrome';
import {PdfModalsHost} from './PdfModalsHost';

export interface OfficeModuleProps {
  tab: WorkspaceTab;
  mode: TabMode;
  fileRecord?: OfficeFileRecord;
  canUndo: boolean;
  canRedo: boolean;
  onChangeContent: (next: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onSaveNow: () => void;
  onExportDevice: () => void;
  onToggleFavorite: () => void;
  onDismissRecovery: () => void;
  onEnterEdit: () => void;
  onDoneEditing: () => void;
  onRequestExitEdit: () => void;
}

const PdfModule: React.FC<OfficeModuleProps> = ({
  tab,
  mode,
  fileRecord,
  onExportDevice,
  onToggleFavorite,
  onEnterEdit,
  onDoneEditing,
}) => {
  const isEditing = mode === 'edit';
  const {
    files,
    saveTabBlob,
    markTabDirty,
    registerBinarySaveHandler,
    createFileFromBytes,
    pushToast,
  } = useWorkspaceStore();

  const rootRef = useRef<HTMLDivElement | null>(null);
  const sidebarScrollRef = useRef<HTMLDivElement | null>(null);
  const saveMenuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const suppressNextPageBlurRef = useRef(false);
  const presentationEnteredFullscreenRef = useRef(false);
  const prePresentationStateRef = useRef<{
    layoutMode: PdfLayoutMode;
    zoomMode: PdfZoomMode;
  } | null>(null);

  // Viewer navigation & display settings
  const [currentPage, setCurrentPage] = useState<number>(fileRecord?.lastPage ?? 1);
  const [pageInput, setPageInput] = useState<string>(String(fileRecord?.lastPage ?? 1));
  const [scrollSignal, setScrollSignal] = useState(0);
  const [layoutMode, setLayoutMode] = useState<PdfLayoutMode>('continuous');
  const [zoomMode, setZoomMode] = useState<PdfZoomMode>('fit-width');
  const [zoom, setZoom] = useState(1.1);
  const [viewRotation, setViewRotation] = useState(0);
  const [darkReading, setDarkReading] = useState(false);
  const [handTool, setHandTool] = useState(false);
  const [presentationMode, setPresentationMode] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Sidebar & Modals state
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [sidebarTab, setSidebarTab] = useState<'thumbnails' | 'outline' | 'attachments' | 'layers'>(
    'thumbnails',
  );
  const [compareOpen, setCompareOpen] = useState(false);
  const [optimizeAuditModal, setOptimizeAuditModal] = useState<{
    open: boolean;
    tab: 'optimize' | 'audit';
  }>({open: false, tab: 'optimize'});
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [focusedCommentId, setFocusedCommentId] = useState<string | null>(null);
  const [saveMenuOpen, setSaveMenuOpen] = useState(false);
  const [overlaysModal, setOverlaysModal] = useState<{open: boolean; tab: PdfOverlayTab}>({
    open: false,
    tab: 'page-numbers',
  });
  const [organizeOpen, setOrganizeOpen] = useState(false);
  const [formsModal, setFormsModal] = useState<{open: boolean; tab: 'forms' | 'signature'}>({
    open: false,
    tab: 'signature',
  });
  const [securityModal, setSecurityModal] = useState<{
    open: boolean;
    tab: 'security' | 'convert' | 'ocr';
  }>({open: false, tab: 'security'});
  const [findReplaceModal, setFindReplaceModal] = useState<{
    open: boolean;
    tab: 'replace' | 'redact';
  }>({open: false, tab: 'replace'});
  const [versionsOpen, setVersionsOpen] = useState(false);

  // Edit Store subscription
  const editDoc = useEditStore((s) => s.docs[tab.fileId]);
  const annotations = useMemo(
    () => editDoc?.history.present.annotations ?? [],
    [editDoc?.history.present.annotations],
  );
  const activeTool = editDoc?.activeTool ?? 'select';
  const editCanUndo = (editDoc?.history.past.length ?? 0) > 0;
  const editCanRedo = (editDoc?.history.future.length ?? 0) > 0;
  const editDirty = Boolean(editDoc?.dirty);

  // Overlays configuration
  const [watermark, setWatermark] = useState<PdfWatermarkConfig>({
    enabled: false,
    text: 'CONFIDENTIAL',
    opacity: 0.16,
    fontSize: 42,
    rotationDeg: 45,
    color: '#64748B',
    position: 'center-diagonal',
  });
  const [headerFooter, setHeaderFooter] = useState<PdfHeaderFooterConfig>({
    enabled: false,
    headerLeft: '',
    headerCenter: '',
    headerRight: '',
    footerLeft: '',
    footerCenter: '',
    footerRight: '',
    fontSize: 9,
    marginPt: 24,
    ensureSafeMargins: true,
  });
  const [pageNumbers, setPageNumbers] = useState<PdfPageNumberConfig>({
    enabled: false,
    position: 'bottom-center',
    format: 'page-of-total',
    startNumber: 1,
    fontSize: 9,
    marginPt: 24,
    ensureSafeMargins: true,
  });

  // Screen-reader announcements
  const [srAnnouncement, setSrAnnouncement] = useState('');
  const announceSr = useCallback((msg: string) => {
    setSrAnnouncement('');
    window.setTimeout(() => setSrAnnouncement(msg), 15);
  }, []);

  const latestCurrentPageRef = useRef(currentPage);
  latestCurrentPageRef.current = currentPage;
  const resetBinaryHistoryRef = useRef<() => void>(() => undefined);
  const jumpToPageRef = useRef<(p: number) => void>(() => undefined);

  const docLoader = usePdfDocumentLoader({
    fileId: tab.fileId,
    fileName: tab.name,
    discardNonce: tab.discardNonce ?? 0,
    lastPage: fileRecord?.lastPage,
    presentationMode,
    setHandTool,
    setPresentationMode,
    resetBinaryHistory: () => resetBinaryHistoryRef.current(),
    latestCurrentPageRef,
    setCurrentPage,
    setPageInput,
    setScrollSignal,
    zoomMode,
    setZoomMode,
    zoom,
    setZoom,
    jumpToPage: (p) => jumpToPageRef.current(p),
    pushToast,
  });

  const {
    loading,
    loadError,
    pdfBytes,
    setPdfBytes,
    pdfDoc,
    numPages,
    pageBaseSizes,
    firstPageRendered,
    setFirstPageRendered,
    outline,
    passwordNeeded,
    passwordInput,
    setPasswordInput,
    passwordError,
    setPasswordError,
    showPassword,
    setShowPassword,
    activePassword,
    setActivePassword,
    digitalSignatureInfo,
    passwordInputRef,
    submitPassword,
    searchOpen,
    setSearchOpen,
    searchQuery,
    setSearchQuery,
    searchExecutedQuery,
    setSearchExecutedQuery,
    searchMatchCase,
    searchMatches,
    setSearchMatches,
    searchHasRun,
    setSearchHasRun,
    searchIdx,
    searching,
    cycleSearchMatch,
    runSearch,
    handleToggleMatchCase,
  } = docLoader;

  const jumpToPage = useCallback(
    (pageNum: number) => {
      const clamped = Math.min(Math.max(1, numPages), Math.max(1, pageNum));
      setCurrentPage(clamped);
      setScrollSignal((s) => s + 1);
    },
    [numPages],
  );
  jumpToPageRef.current = jumpToPage;

  // Phase 5: autosave, crash recovery, version snapshots & large-PDF guard
  const safetyRecovery = usePdfSafetyAndRecovery({
    fileId: tab.fileId,
    fileName: tab.name,
    isEditing,
    pdfBytes,
    numPages,
  });

  const latestStateRef = useRef<LatestPdfStateSnapshot>({
    pdfBytes,
    annotations,
    watermark,
    headerFooter,
    pageNumbers,
    currentPage,
  });
  latestStateRef.current = {
    pdfBytes,
    annotations,
    watermark,
    headerFooter,
    pageNumbers,
    currentPage,
  };

  const hasActiveOverlays = watermark.enabled || headerFooter.enabled || pageNumbers.enabled;

  // Save, history, snapshots, content commits, auto-detect links & print hook
  const saveHistory = usePdfSaveAndHistory({
    fileId: tab.fileId,
    fileName: tab.name,
    folderId: fileRecord?.folderId ?? null,
    mode,
    isEditing,
    tabDirty: tab.dirty,
    pdfBytes,
    setPdfBytes,
    pdfDoc,
    numPages,
    activePassword,
    setActivePassword,
    watermark,
    setWatermark,
    headerFooter,
    setHeaderFooter,
    pageNumbers,
    setPageNumbers,
    hasActiveOverlays,
    latestStateRef,
    setSaveMenuOpen,
    onEnterEdit,
    saveTabBlob,
    markTabDirty,
    registerBinarySaveHandler,
    createFileFromBytes,
    pushToast,
    announceSr,
    safetyRecovery,
  });
  resetBinaryHistoryRef.current = saveHistory.resetBinaryHistory;

  // Load persisted PDF editing defaults & custom stamps from IndexedDB once
  useEffect(() => {
    void useEditStore.getState().loadPersistedPrefs();
  }, []);

  // Sync edit store dirty flag to workspace tab dirty indicator
  useEffect(() => {
    if (isEditing && editDirty) {
      markTabDirty(tab.fileId, true);
    }
  }, [isEditing, editDirty, markTabDirty, tab.fileId]);

  // Close Save menu on outside click
  useEffect(() => {
    if (!saveMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (saveMenuRef.current && !saveMenuRef.current.contains(e.target as Node)) {
        setSaveMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [saveMenuOpen]);

  // Reset edit-only drawers/tools whenever switching into read-only view mode
  useEffect(() => {
    if (!isEditing) {
      const store = useEditStore.getState();
      store.setActiveTool(tab.fileId, 'select');
      store.clearSelection(tab.fileId);
      store.cancelFormatPainter(tab.fileId);
      setSaveMenuOpen(false);
      setOverlaysModal((m) => ({...m, open: false}));
      setOrganizeOpen(false);
      setFormsModal((m) => ({...m, open: false}));
      setSecurityModal((m) => ({...m, open: false}));
    }
  }, [isEditing, tab.fileId]);

  // Sync page input & remember last viewed page in Dexie
  useEffect(() => {
    setPageInput(String(currentPage));
    if (
      numPages > 0 &&
      currentPage >= 1 &&
      currentPage <= numPages &&
      currentPage !== (fileRecord?.lastPage ?? 1)
    ) {
      void updateFileLastPage(tab.fileId, currentPage);
    }
  }, [currentPage, numPages, tab.fileId, fileRecord?.lastPage]);

  // Forms & Signatures state hook
  const pdfForms = usePdfForms({
    pdfBytes,
    pdfDoc,
    fileName: tab.name,
    currentPage,
    isEditing,
    onApplyBytes: (next, summary) => saveHistory.handleApplyNewBytes(next, summary),
    onJumpToPage: jumpToPage,
    onOpenSignatureModal: () => {
      if (!isEditing) onEnterEdit();
      setFormsModal({open: true, tab: 'signature'});
    },
    onToast: pushToast,
  });

  useEffect(() => {
    if (pdfForms.formDirty) {
      markTabDirty(tab.fileId, true);
    }
  }, [pdfForms.formDirty, markTabDirty, tab.fileId]);

  const formOverlayProps = useMemo(
    () => ({
      fields: pdfForms.fields,
      highlightFields: pdfForms.highlightFields,
      designerActive: isEditing && pdfForms.formsDesignerOpen,
      selectedFieldId: pdfForms.selectedFieldId,
      validationErrors: pdfForms.validationErrors,
      onSelectField: pdfForms.setSelectedFieldId,
      onChangeValue: pdfForms.updateFieldValue,
      onUpdateRect: pdfForms.updateFieldRect,
      onClickSignatureField: pdfForms.handleClickSignatureField,
      onTabNavigate: pdfForms.handleTabNavigate,
    }),
    [
      pdfForms.fields,
      pdfForms.highlightFields,
      isEditing,
      pdfForms.formsDesignerOpen,
      pdfForms.selectedFieldId,
      pdfForms.validationErrors,
      pdfForms.setSelectedFieldId,
      pdfForms.updateFieldValue,
      pdfForms.updateFieldRect,
      pdfForms.handleClickSignatureField,
      pdfForms.handleTabNavigate,
    ],
  );

  const handleCanvasZoomChange = useCallback((nextZoom: number) => {
    setZoomMode('custom');
    setZoom(clampPdfZoom(nextZoom));
  }, []);

  const enterPresentationMode = useCallback(() => {
    if (!pdfDoc) return;
    prePresentationStateRef.current = {layoutMode, zoomMode};
    presentationEnteredFullscreenRef.current = false;
    setHandTool(false);
    setSearchOpen(false);
    setPresentationMode(true);
    if (!document.fullscreenElement && rootRef.current?.requestFullscreen) {
      rootRef.current
        .requestFullscreen()
        .then(() => {
          presentationEnteredFullscreenRef.current = true;
        })
        .catch(() => {
          presentationEnteredFullscreenRef.current = false;
        });
    }
  }, [pdfDoc, layoutMode, zoomMode, setSearchOpen]);

  const exitPresentationMode = useCallback(() => {
    setPresentationMode(false);
    const prev = prePresentationStateRef.current;
    if (prev) {
      setLayoutMode(prev.layoutMode);
      setZoomMode(prev.zoomMode);
      prePresentationStateRef.current = null;
    }
    setScrollSignal((s) => s + 1);
    if (presentationEnteredFullscreenRef.current && document.fullscreenElement) {
      presentationEnteredFullscreenRef.current = false;
      void document.exitFullscreen().catch(() => undefined);
    }
  }, []);

  usePdfShortcutsAndCommands({
    fileId: tab.fileId,
    isEditing,
    presentationMode,
    currentPage,
    numPages,
    pageBaseSizes,
    searchInputRef,
    setSearchOpen,
    setHandTool,
    setOrganizeOpen,
    setFormsModal,
    setOverlaysModal,
    setFindReplaceModal,
    setSecurityModal,
    setCompareOpen,
    setOptimizeAuditModal,
    setVersionsOpen,
    onEnterEdit,
    commitSaveToVault: saveHistory.commitSaveToVault,
    handleSaveEditableCopy: saveHistory.handleSaveEditableCopy,
    handleSaveFlattenedCopy: saveHistory.handleSaveFlattenedCopy,
    handleUndo: saveHistory.handleUndo,
    handleRedo: saveHistory.handleRedo,
    jumpToPage,
    exitPresentationMode,
    pushToast,
    announceSr,
  });

  useEffect(() => {
    const onFs = () => {
      const fsActive = Boolean(document.fullscreenElement);
      setIsFullscreen(fsActive);
      if (!fsActive && presentationEnteredFullscreenRef.current) {
        presentationEnteredFullscreenRef.current = false;
        exitPresentationMode();
      }
    };
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, [exitPresentationMode]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => {
      if (!e.matches) setSidebarOpen(false);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const toggleFullscreen = async () => {
    if (!document.fullscreenElement && rootRef.current) {
      await rootRef.current.requestFullscreen().catch(() => undefined);
    } else if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => undefined);
    }
  };

  const handleBlockedLink = useCallback(
    (scheme: string) => {
      pushToast(`Blocked unsafe link (${scheme}:)`, 'warning');
    },
    [pushToast],
  );

  const handleFirstPageRendered = useCallback(() => {
    setFirstPageRendered(true);
  }, [setFirstPageRendered]);

  const handleReadySignature = (dataUrl: string, placeImmediately: boolean) => {
    const store = useEditStore.getState();
    if (placeImmediately) {
      store.addAnnotation(tab.fileId, {
        pageIndex: Math.max(0, currentPage - 1),
        tool: 'signature',
        x: 0.58,
        y: 0.78,
        width: 0.28,
        height: 0.1,
        color: '#0F172A',
        opacity: 1,
        strokeWidth: 1,
        lockAspectRatio: true,
        imageDataUrl: dataUrl,
      });
      pushToast(`Placed signature on page ${currentPage}`, 'success');
    } else {
      setHandTool(false);
      store.setPendingImageDataUrl(tab.fileId, dataUrl);
      store.setActiveTool(tab.fileId, 'signature');
      pushToast('Click on the PDF page where you want to place your signature.', 'info');
    }
  };

  const vaultPdfFiles = useMemo(
    () => files.filter((f) => f.moduleType === 'pdf' && f.id !== tab.fileId),
    [files, tab.fileId],
  );
  const pendingRedactions = useMemo(
    () => annotations.filter((a) => a.tool === 'redact'),
    [annotations],
  );
  const searchHighlightSet = useMemo(
    () => new Set(searchMatches.map((m) => m.pageNumber)),
    [searchMatches],
  );
  const activeSearchMatch = searchMatches.length > 0 ? searchMatches[searchIdx] ?? null : null;
  const activeSearchPage = activeSearchMatch ? activeSearchMatch.pageNumber : null;

  const zoomDisplayLabel =
    zoomMode === 'fit-width'
      ? 'Fit'
      : zoomMode === 'fit-page'
        ? 'Page'
        : `${Math.round(zoom * 100)}%`;

  const commitPageInput = useCallback(() => {
    const trimmed = pageInput.trim();
    if (!trimmed) {
      setPageInput(String(currentPage));
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(parsed) || numPages <= 0) {
      setPageInput(String(currentPage));
      return;
    }
    const clamped = Math.min(numPages, Math.max(1, parsed));
    setPageInput(String(clamped));
    if (clamped !== currentPage) jumpToPage(clamped);
  }, [pageInput, currentPage, numPages, jumpToPage]);

  return (
    <div ref={rootRef} className="flex h-full min-h-0 flex-col bg-slate-50 dark:bg-slate-950">
      <PdfTopToolbar
        fileId={tab.fileId}
        fileName={tab.name}
        isFavorite={Boolean(fileRecord?.isFavorite)}
        isEditing={isEditing}
        numPages={numPages}
        currentPage={currentPage}
        pageInput={pageInput}
        setPageInput={setPageInput}
        commitPageInput={commitPageInput}
        suppressNextPageBlurRef={suppressNextPageBlurRef}
        jumpToPage={jumpToPage}
        zoomMode={zoomMode}
        setZoomMode={setZoomMode}
        zoom={zoom}
        setZoom={setZoom}
        zoomDisplayLabel={zoomDisplayLabel}
        layoutMode={layoutMode}
        setLayoutMode={setLayoutMode}
        viewRotation={viewRotation}
        setViewRotation={setViewRotation}
        darkReading={darkReading}
        setDarkReading={setDarkReading}
        handTool={handTool}
        setHandTool={setHandTool}
        sidebarOpen={sidebarOpen}
        setSidebarOpen={setSidebarOpen}
        searchOpen={searchOpen}
        setSearchOpen={setSearchOpen}
        commentsOpen={commentsOpen}
        setCommentsOpen={setCommentsOpen}
        isFullscreen={isFullscreen}
        onToggleFullscreen={() => void toggleFullscreen()}
        onEnterPresentation={enterPresentationMode}
        onPrint={() => void saveHistory.handlePrint()}
        onExportDevice={onExportDevice}
        onToggleFavorite={onToggleFavorite}
        onEnterEdit={onEnterEdit}
        onDoneEditing={onDoneEditing}
        annotations={annotations}
        pendingRedactionsCount={pendingRedactions.length}
        hasActiveOverlays={hasActiveOverlays}
        activePassword={activePassword}
        formsDesignerOpen={pdfForms.formsDesignerOpen}
        setFormsDesignerOpen={pdfForms.setFormsDesignerOpen}
        formsCount={pdfForms.fields.length}
        unsignedSignatureCount={pdfForms.unsignedSignatureFields.length}
        onJumpToNextSignatureField={pdfForms.handleJumpToNextSignatureField}
        onOpenOrganize={() => setOrganizeOpen(true)}
        onOpenSignatureModal={() => setFormsModal({open: true, tab: 'signature'})}
        onOpenSecurityModal={(t) => setSecurityModal({open: true, tab: t})}
        onOpenFindReplaceModal={(t) => setFindReplaceModal({open: true, tab: t})}
        onOpenCompareModal={() => setCompareOpen(true)}
        onOpenOptimizeAuditModal={(t) => setOptimizeAuditModal({open: true, tab: t})}
        onOpenOverlaysModal={(t) => setOverlaysModal({open: true, tab: t})}
        onOpenVersionsModal={() => setVersionsOpen(true)}
        snapshotsCount={safetyRecovery.snapshots.length}
        canUndo={editCanUndo || saveHistory.past.length > 0}
        canRedo={editCanRedo || saveHistory.future.length > 0}
        onUndo={saveHistory.handleUndo}
        onRedo={saveHistory.handleRedo}
        saveMenuOpen={saveMenuOpen}
        setSaveMenuOpen={setSaveMenuOpen}
        saveMenuRef={saveMenuRef}
        onCommitSave={saveHistory.commitSaveToVault}
        onSaveEditableCopy={saveHistory.handleSaveEditableCopy}
        onSaveFlattenedCopy={saveHistory.handleSaveFlattenedCopy}
        onExportFlattenedToDevice={saveHistory.handleExportFlattenedToDevice}
        onAutoDetectLinks={() => void saveHistory.handleAutoDetectLinks()}
        onCommitContentEdits={() => void saveHistory.handleCommitContentEdits()}
        isCommittingContent={saveHistory.committingContentEdits}
        hasDigitalSignature={digitalSignatureInfo.hasSignedByteRange}
        savingInProgress={saveHistory.savingInProgress}
        onToast={pushToast}
      />

      {searchOpen && !presentationMode && (
        <PdfSearchBar
          searchInputRef={searchInputRef}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          searchExecutedQuery={searchExecutedQuery}
          setSearchExecutedQuery={setSearchExecutedQuery}
          searchMatchCase={searchMatchCase}
          onToggleMatchCase={handleToggleMatchCase}
          searchMatches={searchMatches}
          setSearchMatches={setSearchMatches}
          searchHasRun={searchHasRun}
          setSearchHasRun={setSearchHasRun}
          searchIdx={searchIdx}
          searching={searching}
          onRunSearch={(e) => void runSearch(e)}
          onCycleMatch={cycleSearchMatch}
          onClose={() => setSearchOpen(false)}
        />
      )}

      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="pdf-sr-live"
        className="sr-only"
      >
        {srAnnouncement}
      </div>

      {!presentationMode && (
        <PdfRecoveryAndWarningBanners
          recoveredDraftSavedAt={safetyRecovery.recoveredDraft?.savedAt ?? null}
          onRestoreDraft={async () => {
            if (!isEditing) onEnterEdit();
            await safetyRecovery.restoreRecoveredDraft();
            markTabDirty(tab.fileId, true);
            pushToast('Restored unsaved PDF edit draft', 'success');
          }}
          onDiscardDraft={safetyRecovery.discardRecoveredDraft}
          isLargePdf={safetyRecovery.isLargePdf}
          onDismissLargeWarning={safetyRecovery.dismissLargeWarning}
          saveFailure={saveHistory.saveFailure}
          savingInProgress={saveHistory.savingInProgress}
          onRetrySave={saveHistory.handleRetrySave}
          onDownloadRecoveryCopy={saveHistory.handleDownloadRecoveryCopy}
          onSaveAsNewVaultFile={saveHistory.handleSaveAsNewVaultFile}
          onDismissSaveFailure={saveHistory.handleDismissSaveFailure}
          passwordDraftNotice={saveHistory.passwordDraftNotice}
          onOpenPasswordSaveOptions={() => void saveHistory.commitSaveToVault(false, 'editable')}
          undoSaveAvailable={saveHistory.undoSaveAvailable}
          onUndoLastSave={saveHistory.handleUndoLastSave}
          digitalSignatureInfo={digitalSignatureInfo}
          isEditing={isEditing}
          onSaveAsCopy={saveHistory.handleSaveEditableCopy}
        />
      )}

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
        {isEditing && !presentationMode && pdfDoc && (
          <div className="order-last shrink-0 md:order-first md:flex">
            <PdfToolRail
              fileId={tab.fileId}
              handTool={handTool}
              onToggleHandTool={(next) => {
                setHandTool(next);
                if (next) useEditStore.getState().setActiveTool(tab.fileId, 'select');
                announceSr(PDF_UI_STRINGS.announcements.handMode(next));
              }}
              onOpenSignaturePad={() => setFormsModal({open: true, tab: 'signature'})}
              onAutoDetectLinks={() => void saveHistory.handleAutoDetectLinks()}
              onOpenFindReplaceRedact={(initialTab) =>
                setFindReplaceModal({open: true, tab: initialTab ?? 'replace'})
              }
              onToast={pushToast}
              onAnnounce={announceSr}
            />
          </div>
        )}

        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          {sidebarOpen && pdfDoc && (
            <PdfLeftSidebar
              sidebarTab={sidebarTab}
              setSidebarTab={setSidebarTab}
              sidebarScrollRef={sidebarScrollRef}
              pdfDoc={pdfDoc}
              pdfBytes={pdfBytes}
              fileName={tab.name}
              numPages={numPages}
              pageBaseSizes={pageBaseSizes}
              currentPage={currentPage}
              viewRotation={viewRotation}
              firstPageRendered={firstPageRendered}
              isEditing={isEditing}
              outline={outline}
              onSelectPage={jumpToPage}
              onApplyBytes={(next, summary) => {
                void saveHistory.handleApplyNewBytes(next, summary);
              }}
              onCreateNewPdf={async (name, bytes) => {
                await saveHistory.handleCreateVerifiedPdf(
                  name,
                  'pdf',
                  bytes,
                  fileRecord?.folderId ?? null,
                  true,
                );
              }}
              onToast={pushToast}
            />
          )}

          {passwordNeeded ? (
            <PdfPasswordPrompt
              fileName={tab.name}
              passwordInput={passwordInput}
              setPasswordInput={setPasswordInput}
              passwordError={passwordError}
              setPasswordError={setPasswordError}
              showPassword={showPassword}
              setShowPassword={setShowPassword}
              passwordInputRef={passwordInputRef}
              onSubmitPassword={submitPassword}
            />
          ) : loadError ? (
            <div className="flex flex-1 items-center justify-center p-6">
              <div className="max-w-md rounded-2xl border border-rose-200 bg-white p-6 text-center dark:border-rose-900 dark:bg-slate-900">
                <p className="text-sm font-bold text-rose-700 dark:text-rose-400">
                  Could not open PDF
                </p>
                <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">{loadError}</p>
              </div>
            </div>
          ) : loading || !pdfDoc ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8">
              <div className="h-10 w-64 animate-pulse rounded-xl bg-slate-200 dark:bg-slate-800" />
              <div className="h-[460px] w-full max-w-lg animate-pulse rounded-xl bg-slate-200/80 dark:bg-slate-800/60" />
            </div>
          ) : presentationMode ? (
            <div className="flex-1" />
          ) : (
            <PdfViewerCanvas
              fileId={tab.fileId}
              pdfDoc={pdfDoc}
              numPages={numPages}
              pageBaseSizes={pageBaseSizes}
              currentPage={currentPage}
              scrollSignal={scrollSignal}
              onPageChange={setCurrentPage}
              onNavigateToPage={jumpToPage}
              onBlockedLink={handleBlockedLink}
              onFirstPageRendered={handleFirstPageRendered}
              layoutMode={layoutMode}
              zoomMode={zoomMode}
              zoom={zoom}
              onZoomChange={handleCanvasZoomChange}
              viewRotation={viewRotation}
              darkReading={darkReading}
              handTool={handTool}
              readOnly={!isEditing}
              onOpenComments={(annId) => {
                if (annId) setFocusedCommentId(annId);
                setCommentsOpen(true);
              }}
              onToast={pushToast}
              watermark={watermark}
              headerFooter={headerFooter}
              pageNumbers={pageNumbers}
              searchHighlightPages={searchHighlightSet}
              activeSearchPage={activeSearchPage}
              searchQuery={searchOpen ? searchExecutedQuery : ''}
              searchMatchCase={searchMatchCase}
              activeSearchMatchOnPage={
                searchOpen && activeSearchMatch
                  ? {
                      pageNumber: activeSearchMatch.pageNumber,
                      matchIndexOnPage: activeSearchMatch.matchIndexOnPage,
                    }
                  : null
              }
              formOverlay={formOverlayProps}
            />
          )}

          {commentsOpen && !presentationMode && pdfDoc && (
            <Suspense fallback={null}>
              <PdfCommentsPanel
                fileId={tab.fileId}
                fileName={tab.name}
                currentPage={currentPage}
                focusedAnnotationId={focusedCommentId}
                onJumpToPage={jumpToPage}
                onClose={() => setCommentsOpen(false)}
                onToast={pushToast}
              />
            </Suspense>
          )}

          {isEditing && pdfForms.formsDesignerOpen && !presentationMode && pdfDoc && (
            <Suspense fallback={null}>
              <PdfFormDesigner
                fields={pdfForms.fields}
                selectedField={pdfForms.selectedField}
                highlightFields={pdfForms.highlightFields}
                formDirty={pdfForms.formDirty}
                savingForm={pdfForms.savingForm}
                detectingFields={pdfForms.detectingFields}
                unsignedSignatureCount={pdfForms.unsignedSignatureFields.length}
                validationErrorCount={pdfForms.validationErrors.size}
                autofillProfile={pdfForms.autofillProfile}
                onToggleHighlight={() => pdfForms.setHighlightFields((h) => !h)}
                onSelectField={pdfForms.setSelectedFieldId}
                onAddField={pdfForms.addNewField}
                onUpdateFieldProps={pdfForms.updateFieldProps}
                onDeleteField={pdfForms.deleteField}
                onAutoDetect={() => void pdfForms.handleAutoDetectFields()}
                onAutoFill={pdfForms.handleAutoFill}
                onSaveProfile={pdfForms.handleSaveAutofillProfile}
                onJumpToPage={jumpToPage}
                onJumpToNextSignature={pdfForms.handleJumpToNextSignatureField}
                onExportData={pdfForms.handleExportFormData}
                onImportData={(file) => void pdfForms.handleImportFormData(file)}
                onClearForm={pdfForms.handleClearForm}
                onSaveForm={(flatten) => void pdfForms.handleSaveFormToPdf(flatten)}
                onClose={() => pdfForms.setFormsDesignerOpen(false)}
              />
            </Suspense>
          )}
        </div>
      </div>

      {isEditing && !presentationMode && pdfDoc && (
        <div
          data-testid="pdf-edit-status-hint"
          className="hidden shrink-0 items-center justify-between border-t border-slate-200 bg-white px-3 py-1 text-[11px] text-slate-500 md:flex dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400"
        >
          <span className="truncate">
            {handTool
              ? 'Hand tool: drag to pan · press V for Select or H to exit Hand tool.'
              : PDF_TOOL_HINTS[activeTool]}
          </span>
          <span className="ml-4 shrink-0 tabular-nums">
            {pdfBytes ? formatBytes(pdfBytes.byteLength) : ''}
            {annotations.length > 0
              ? ` · ${annotations.length} annotation${annotations.length > 1 ? 's' : ''}`
              : ''}
          </span>
        </div>
      )}

      {presentationMode && pdfDoc && (
        <PdfPresentationOverlay
          fileId={tab.fileId}
          pdfDoc={pdfDoc}
          numPages={numPages}
          pageBaseSizes={pageBaseSizes}
          currentPage={currentPage}
          scrollSignal={scrollSignal}
          viewRotation={viewRotation}
          darkReading={darkReading}
          watermark={watermark}
          headerFooter={headerFooter}
          pageNumbers={pageNumbers}
          searchHighlightSet={searchHighlightSet}
          activeSearchPage={activeSearchPage}
          onPageChange={setCurrentPage}
          onJumpToPage={jumpToPage}
          onBlockedLink={handleBlockedLink}
          onExit={exitPresentationMode}
        />
      )}

      {!isEditing && (
        <ViewModeMobileBar
          moduleType="pdf"
          onEdit={onEnterEdit}
          onSearch={() => setSearchOpen((s) => !s)}
          onExport={onExportDevice}
        />
      )}

      <PdfModalsHost
        fileId={tab.fileId}
        fileName={tab.name}
        folderId={fileRecord?.folderId ?? null}
        isEditing={isEditing}
        presentationMode={presentationMode}
        pdfBytes={pdfBytes}
        pdfDoc={pdfDoc}
        numPages={numPages}
        currentPage={currentPage}
        activePassword={activePassword}
        vaultPdfFiles={vaultPdfFiles}
        pendingRedactions={pendingRedactions}
        watermark={watermark}
        headerFooter={headerFooter}
        pageNumbers={pageNumbers}
        organizeOpen={organizeOpen}
        setOrganizeOpen={setOrganizeOpen}
        findReplaceModal={findReplaceModal}
        setFindReplaceModal={setFindReplaceModal}
        formsModal={formsModal}
        setFormsModal={setFormsModal}
        securityModal={securityModal}
        setSecurityModal={setSecurityModal}
        compareOpen={compareOpen}
        setCompareOpen={setCompareOpen}
        optimizeAuditModal={optimizeAuditModal}
        setOptimizeAuditModal={setOptimizeAuditModal}
        overlaysModal={overlaysModal}
        setOverlaysModal={setOverlaysModal}
        versionsOpen={versionsOpen}
        setVersionsOpen={setVersionsOpen}
        snapshots={safetyRecovery.snapshots}
        onRestoreSnapshot={saveHistory.handleRestoreSnapshot}
        onRevertToOriginal={saveHistory.handleRevertToOriginal}
        onCaptureManualSnapshot={async () => {
          if (!pdfBytes) return;
          await safetyRecovery.captureSnapshot('Manual Snapshot', pdfBytes);
          pushToast('Saved PDF version snapshot locally', 'success');
        }}
        onApplyBytes={saveHistory.handleApplyNewBytes}
        onCreateFileFromBytes={saveHistory.handleCreateVerifiedPdf}
        onJumpToPage={jumpToPage}
        onReadySignature={handleReadySignature}
        onEnterEdit={onEnterEdit}
        setCommentsOpen={setCommentsOpen}
        pdfForms={pdfForms}
        onToast={pushToast}
      />

      <PdfPasswordSaveModal
        open={saveHistory.passwordSaveModal.open}
        busy={saveHistory.passwordSaveModal.busy}
        fileName={tab.name}
        onSaveDecryptedCopy={saveHistory.handlePasswordSaveDecryptedCopy}
        onSaveReencrypted={saveHistory.handlePasswordSaveReencrypted}
        onCancel={saveHistory.handlePasswordSaveCancel}
      />
    </div>
  );
};

export default PdfModule;
