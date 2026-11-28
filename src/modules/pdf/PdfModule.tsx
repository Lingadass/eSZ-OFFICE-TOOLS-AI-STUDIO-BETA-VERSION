import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import {
  BookOpen,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Download,
  Eye,
  EyeOff,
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
  Paperclip,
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
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {OfficeFileRecord, TabMode, WorkspaceTab} from '../../core/types';
import {
  getSetting,
  loadFileBlob,
  setSetting,
  updateFileLastPage,
} from '../../core/storage/fileRepository';
import {formatBytes} from '../../core/storage/fileRules';
import {useWorkspaceStore} from '../../core/workspace/useWorkspaceStore';
import {ViewModeMobileBar, ViewModeToolbar} from '../../shell/ViewModeToolbar';
import {ensurePdfJsWorker, ensureValidPdfBytes} from './pdfEngine';
import {savePdfHybrid} from './pdfAnnotWriter';
import {readPdfAnnotationsFromBytes} from './pdfAnnotReader';
import type {
  PdfAnnotationItem,
  PdfHeaderFooterConfig,
  PdfLayoutMode,
  PdfPageNumberConfig,
  PdfSaveMode,
  PdfWatermarkConfig,
  PdfZoomMode,
} from './pdfTypes';
import {PdfViewerCanvas} from './PdfViewerCanvas';
import {PdfToolRail} from './PdfToolRail';
import {PdfPropertyBar} from './PdfPropertyBar';
import {PdfCommentsPanel} from './PdfCommentsPanel';
import {useEditStore} from './useEditStore';
import {PDF_TOOL_HINTS, PDF_UI_STRINGS} from './pdfEditStrings';
import {
  type PdfCommandId,
  REPLAY_PDF_COACH_EVENT,
  consumePendingPdfCommand,
  subscribePdfCommand,
} from './pdfCommandBus';
import {
  type PdfOutlineItem,
  type PdfPageBaseSize,
  type PdfSearchMatch,
  clampPdfZoom,
  extractPdfOutline,
  findTextOccurrences,
  getRememberedPdfZoomKey,
  loadAllPdfPageBaseSizes,
  normalizeRotation,
  parseRememberedPdfZoom,
  serializeRememberedPdfZoom,
} from './pdfViewerUtils';
import {PdfOrganizeModal} from './PdfOrganizeModal';
import {PdfFormsAndSignModal} from './PdfFormsAndSignModal';
import {PdfSecurityAndConvertModal} from './PdfSecurityAndConvertModal';
import {PdfOverlaysModal, type PdfOverlayTab} from './PdfOverlaysModal';
import {PdfPageThumbnailsSidebar} from './PdfPageThumbnailsSidebar';
import {PdfBookmarksEditor} from './PdfBookmarksEditor';
import {PdfFindReplaceRedactModal} from './PdfFindReplaceRedactModal';
import {PdfFormDesigner} from './PdfFormDesigner';
import {PdfAttachmentsAndLayersPanel} from './PdfAttachmentsAndLayersPanel';
import {PdfCompareModal} from './PdfCompareModal';
import {PdfOptimizeAndAuditModal} from './PdfOptimizeAndAuditModal';
import {PdfCoachMarks} from './PdfCoachMarks';
import {PdfVersionSnapshotsModal} from './PdfVersionSnapshotsModal';
import {usePdfSafetyAndRecovery, type PdfVersionSnapshotMeta} from './usePdfSafetyAndRecovery';
import {usePdfForms} from './usePdfForms';
import {applyTextEditsToPdfBytes, detectUrlsInPdfDocument} from './pdfTextEdit';
import {applyImageEditsToPdfBytes} from './pdfImageEdit';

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

interface PdfSnapshot {
  bytes: Uint8Array;
  annotations: PdfAnnotationItem[];
}

const OUTLINE_INDENT_CLASSES = ['pl-2.5', 'pl-5', 'pl-7', 'pl-9', 'pl-11', 'pl-12', 'pl-14'] as const;
const DEFAULT_THUMB_BASE: PdfPageBaseSize = {width: 595, height: 842, rotate: 0};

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
  const passwordInputRef = useRef<HTMLInputElement | null>(null);
  const zoomHydratedFileIdRef = useRef<string | null>(null);
  const searchRunIdRef = useRef(0);
  const suppressNextPageBlurRef = useRef(false);
  const presentationEnteredFullscreenRef = useRef(false);
  const prePresentationStateRef = useRef<{
    layoutMode: PdfLayoutMode;
    zoomMode: PdfZoomMode;
  } | null>(null);

  // Core PDF binary & pdf.js document state
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageBaseSizes, setPageBaseSizes] = useState<PdfPageBaseSize[]>([]);
  const [firstPageRendered, setFirstPageRendered] = useState(false);
  const [passwordNeeded, setPasswordNeeded] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [activePassword, setActivePassword] = useState<string | undefined>(undefined);
  const [passwordAttemptNonce, setPasswordAttemptNonce] = useState(0);

  // Undo / Redo snapshot stacks
  const [past, setPast] = useState<PdfSnapshot[]>([]);
  const [future, setFuture] = useState<PdfSnapshot[]>([]);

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

  // Sidebar (Thumbnails / Outline / Attachments / Layers)
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [sidebarTab, setSidebarTab] = useState<'thumbnails' | 'outline' | 'attachments' | 'layers'>(
    'thumbnails',
  );
  const [outline, setOutline] = useState<PdfOutlineItem[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [optimizeAuditModal, setOptimizeAuditModal] = useState<{
    open: boolean;
    tab: 'optimize' | 'audit';
  }>({open: false, tab: 'optimize'});

  // Search state (match-level highlights + case sensitivity)
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchExecutedQuery, setSearchExecutedQuery] = useState('');
  const [searchMatchCase, setSearchMatchCase] = useState(false);
  const [searchMatches, setSearchMatches] = useState<PdfSearchMatch[]>([]);
  const [searchHasRun, setSearchHasRun] = useState(false);
  const [searchIdx, setSearchIdx] = useState(0);
  const [searching, setSearching] = useState(false);

  // Phase 0/1 Edit Store subscription (per-document annotations, >=150-step undo/redo, active tool)
  const editDoc = useEditStore((s) => s.docs[tab.fileId]);
  const annotations = useMemo(
    () => editDoc?.history.present.annotations ?? [],
    [editDoc?.history.present.annotations],
  );
  const activeTool = editDoc?.activeTool ?? 'select';
  const editCanUndo = (editDoc?.history.past.length ?? 0) > 0;
  const editCanRedo = (editDoc?.history.future.length ?? 0) > 0;
  const editDirty = Boolean(editDoc?.dirty);

  // Comments side panel & Save mode dropdown
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [focusedCommentId, setFocusedCommentId] = useState<string | null>(null);
  const [saveMenuOpen, setSaveMenuOpen] = useState(false);

  // Overlays studio modal (Page Numbers / Header & Footer / Watermark with live preview)
  const [overlaysModal, setOverlaysModal] = useState<{open: boolean; tab: PdfOverlayTab}>({
    open: false,
    tab: 'page-numbers',
  });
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

  // Modals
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
  const [committingContentEdits, setCommittingContentEdits] = useState(false);

  // Phase 5: Version Snapshots modal & screen-reader live announcement state
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [srAnnouncement, setSrAnnouncement] = useState('');
  const announceSr = useCallback((msg: string) => {
    setSrAnnouncement('');
    window.setTimeout(() => setSrAnnouncement(msg), 15);
  }, []);

  // Phase 5: 5s IndexedDB edit autosave, crash recovery, pre-destructive version snapshots & large-PDF guard
  const safetyRecovery = usePdfSafetyAndRecovery({
    fileId: tab.fileId,
    fileName: tab.name,
    isEditing,
    pdfBytes,
    numPages,
  });

  // Refs for latest state inside autosave handler
  const latestStateRef = useRef({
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

  // Load binary blob for this tab and hydrate editable PDF annotations
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setPasswordNeeded(false);
    setPasswordError(null);
    setPasswordInput('');
    setShowPassword(false);
    useEditStore.getState().resetDoc(tab.fileId);
    setPast([]);
    setFuture([]);
    setSearchMatches([]);
    setSearchExecutedQuery('');
    setSearchHasRun(false);
    setHandTool(false);
    setPresentationMode(false);
    setActivePassword(undefined);

    const loadInitial = async () => {
      try {
        const rawBlob = await loadFileBlob(tab.fileId);
        if (cancelled) return;
        const blobToUse = rawBlob ?? new Blob([''], {type: 'application/pdf'});
        const validBytes = await ensureValidPdfBytes(blobToUse, tab.name);
        if (cancelled) return;

        // Hydrate editable PDF annotations (both eSZ lossless & standard ISO 32000 third-party annotations)
        try {
          const imported = await readPdfAnnotationsFromBytes(validBytes);
          if (!cancelled) {
            useEditStore.getState().hydratePdfAnnotations(tab.fileId, imported);
          }
        } catch {
          if (!cancelled) {
            useEditStore.getState().hydratePdfAnnotations(tab.fileId, []);
          }
        }

        // Keep upgraded PDF bytes purely in memory on open so view mode never writes or changes updatedAt.
        setPdfBytes(validBytes);
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Unable to open PDF file.');
          setLoading(false);
        }
      }
    };

    void loadInitial();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.fileId, tab.discardNonce]);

  // Remember zoom: hydrate per-document zoom preference on open
  useEffect(() => {
    let cancelled = false;
    zoomHydratedFileIdRef.current = null;

    const hydrateZoom = async () => {
      try {
        const storedRaw = await getSetting<string>(getRememberedPdfZoomKey(tab.fileId), '');
        if (cancelled) return;
        const parsed = parseRememberedPdfZoom(storedRaw);
        if (parsed) {
          setZoomMode(parsed.zoomMode);
          setZoom(parsed.zoom);
        } else {
          setZoomMode('fit-width');
          setZoom(1.1);
        }
      } catch {
        // Fallback safely to default fit-width
      } finally {
        if (!cancelled) {
          zoomHydratedFileIdRef.current = tab.fileId;
        }
      }
    };

    void hydrateZoom();
    return () => {
      cancelled = true;
    };
  }, [tab.fileId]);

  // Remember zoom: persist zoomMode & zoom whenever the user adjusts zoom
  useEffect(() => {
    if (zoomHydratedFileIdRef.current !== tab.fileId || presentationMode) return;
    const timer = window.setTimeout(() => {
      void setSetting(
        getRememberedPdfZoomKey(tab.fileId),
        serializeRememberedPdfZoom({zoomMode, zoom}),
      );
    }, 180);
    return () => window.clearTimeout(timer);
  }, [tab.fileId, zoomMode, zoom, presentationMode]);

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

  // Parse pdfBytes with pdf.js whenever bytes or activePassword changes
  useEffect(() => {
    if (!pdfBytes) return;
    const signal = {cancelled: false};
    ensurePdfJsWorker();

    const task = pdfjsLib.getDocument({
      data: new Uint8Array(pdfBytes),
      password: activePassword,
    });

    const openWithPdfJs = async () => {
      setLoading(true);
      setLoadError(null);
      setFirstPageRendered(false);
      setPageBaseSizes([]);
      try {
        const doc = await task.promise;
        if (signal.cancelled) {
          await task.destroy();
          return;
        }

        const initialPage = Math.min(
          doc.numPages,
          Math.max(1, latestStateRef.current.currentPage || fileRecord?.lastPage || 1),
        );

        // Probe page 1 immediately so first-page rendering begins right away, then fill all real
        // mixed page sizes upfront in batches so scrollbar & Page X of Y stay exact across 200+ pages.
        const sizesPromise = loadAllPdfPageBaseSizes(doc, {
          signal,
          onFirstPageReady: (firstSize) => {
            if (signal.cancelled) return;
            const seeded = Array.from({length: doc.numPages}, () => ({...firstSize}));
            setPageBaseSizes(seeded);
            setPdfDoc(doc);
            setNumPages(doc.numPages);
            setPasswordNeeded(false);
            setPasswordError(null);
            setCurrentPage(initialPage);
            setPageInput(String(initialPage));
            if (initialPage === 1) {
              setLoading(false);
            }
          },
          onProgress: (allSizes) => {
            if (signal.cancelled) return;
            setPageBaseSizes(allSizes);
            if (initialPage > 1) {
              setLoading(false);
              setScrollSignal((s) => s + 1);
            }
          },
        });

        // Extract full bookmark outline (named & explicit destinations) concurrently
        void extractPdfOutline(doc, 250).then((items) => {
          if (!signal.cancelled) {
            setOutline(items);
          }
        });

        await sizesPromise;
        if (!signal.cancelled) {
          setLoading(false);
        }
      } catch (err: unknown) {
        if (signal.cancelled) return;
        const pwErr = err as {name?: string; code?: number};
        if (pwErr?.name === 'PasswordException') {
          setPasswordNeeded(true);
          setLoadError(null);
          if (pwErr.code === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD) {
            setPasswordError('Incorrect password. Please try again.');
            setPasswordInput('');
            window.setTimeout(() => passwordInputRef.current?.focus(), 0);
          } else {
            setPasswordError(null);
          }
        } else {
          setLoadError(err instanceof Error ? err.message : 'Failed to render PDF document.');
        }
        setLoading(false);
      }
    };

    void openWithPdfJs();

    return () => {
      signal.cancelled = true;
      void task.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfBytes, activePassword, passwordAttemptNonce]);

  // Sync page input & remember last viewed page in Dexie only when user navigates away from stored page (never touches updatedAt)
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

  const hasActiveOverlays = watermark.enabled || headerFooter.enabled || pageNumbers.enabled;

  // Persist current PDF bytes using Hybrid Save Pipeline (default: 'editable' real PDF annotations)
  const commitSaveToVault = useCallback(
    async (silent = false, saveMode: PdfSaveMode = 'editable') => {
      if (mode !== 'edit') return;
      const state = latestStateRef.current;
      if (!state.pdfBytes) return;

      const storeState = useEditStore.getState();
      const docEdit = storeState.docs[tab.fileId];
      const currentAnns = docEdit?.history.present.annotations ?? [];
      const currentTextEdits = docEdit?.history.present.textEdits ?? [];
      const currentImageEdits = docEdit?.history.present.imageEdits ?? [];
      const overlaysActive =
        state.watermark.enabled || state.headerFooter.enabled || state.pageNumbers.enabled;
      const contentAnns = currentAnns.filter((a) => a.tool === 'add-text' || a.tool === 'whiteout');
      const hasContentEdits =
        currentTextEdits.length > 0 || currentImageEdits.length > 0 || contentAnns.length > 0;
      const bakeableAnns = currentAnns.filter(
        (a) => a.tool !== 'redact' && a.tool !== 'add-text' && a.tool !== 'whiteout',
      );
      const remainingRedacts = currentAnns.filter((a) => a.tool === 'redact');
      const needsRewrite =
        Boolean(docEdit?.dirty) || overlaysActive || hasContentEdits || saveMode === 'flattened';

      let outputBytes = state.pdfBytes;
      if (needsRewrite) {
        try {
          if (activePassword) {
            if (!silent) {
              pushToast('Remove password protection first to save annotations into this PDF.', 'warning');
            }
          } else {
            let workingBytes = state.pdfBytes;
            if (currentTextEdits.length > 0 || contentAnns.length > 0) {
              workingBytes = await applyTextEditsToPdfBytes(
                workingBytes,
                currentTextEdits,
                contentAnns,
              );
            }
            if (currentImageEdits.length > 0) {
              workingBytes = await applyImageEditsToPdfBytes(workingBytes, currentImageEdits);
            }
            outputBytes = await savePdfHybrid(workingBytes, bakeableAnns, {
              mode: saveMode,
              watermark: state.watermark,
              headerFooter: state.headerFooter,
              pageNumbers: state.pageNumbers,
            });
            setPdfBytes(outputBytes);
            if (hasContentEdits) {
              storeState.clearTextEdits(tab.fileId);
              storeState.clearImageEdits(tab.fileId);
              if (contentAnns.length > 0) {
                const kept = currentAnns.filter(
                  (a) => a.tool !== 'add-text' && a.tool !== 'whiteout',
                );
                storeState.replaceAnnotations(
                  tab.fileId,
                  saveMode === 'flattened' ? remainingRedacts : kept,
                  false,
                );
              }
            } else if (saveMode === 'flattened') {
              storeState.replaceAnnotations(tab.fileId, remainingRedacts, false);
            }
            storeState.markClean(tab.fileId);
            if (overlaysActive) {
              setWatermark((w) => ({...w, enabled: false}));
              setHeaderFooter((h) => ({...h, enabled: false}));
              setPageNumbers((p) => ({...p, enabled: false}));
            }
          }
        } catch (err) {
          pushToast(
            err instanceof Error ? err.message : 'Could not save annotations into PDF.',
            'error',
          );
          return;
        }
      }

      const blob = new Blob([new Uint8Array(outputBytes)], {type: 'application/pdf'});
      const ok = await saveTabBlob(
        tab.fileId,
        blob,
        `${tab.name} (${numPages || 1} pages)`,
        state.currentPage,
      );
      if (ok && !silent) {
        void safetyRecovery.clearRecoveryDraft();
        const saveMsg =
          saveMode === 'flattened'
            ? PDF_UI_STRINGS.announcements.savedFlattened
            : PDF_UI_STRINGS.announcements.savedEditable;
        pushToast(saveMsg, 'success');
        announceSr(saveMsg);
      } else if (ok && silent) {
        void safetyRecovery.clearRecoveryDraft();
      }
    },
    [mode, tab.fileId, tab.name, numPages, activePassword, saveTabBlob, pushToast, safetyRecovery, announceSr],
  );

  // Phase 5: Save As Copy (never overwrite the original file in the vault)
  const handleSaveEditableCopy = useCallback(async () => {
    setSaveMenuOpen(false);
    const state = latestStateRef.current;
    if (!state.pdfBytes) return;
    try {
      const currentAnns = useEditStore.getState().docs[tab.fileId]?.history.present.annotations ?? [];
      const writableAnns = currentAnns.filter((a) => a.tool !== 'redact');
      const copyBytes = activePassword
        ? state.pdfBytes
        : await savePdfHybrid(state.pdfBytes, writableAnns, {
            mode: 'editable',
            watermark: state.watermark,
            headerFooter: state.headerFooter,
            pageNumbers: state.pageNumbers,
          });
      const base = tab.name.replace(/\.pdf$/i, '');
      const copyName = `${base} (Copy).pdf`;
      await createFileFromBytes(copyName, 'pdf', copyBytes, fileRecord?.folderId ?? null, true);
      pushToast(`Saved copy "${copyName}" — original untouched`, 'success');
      announceSr(PDF_UI_STRINGS.announcements.savedCopy(copyName));
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Could not save a copy of this PDF.',
        'error',
      );
    }
  }, [activePassword, tab.fileId, tab.name, fileRecord?.folderId, createFileFromBytes, pushToast, announceSr]);

  // Save a separate flattened copy into the local vault (keeps working document editable)
  const handleSaveFlattenedCopy = useCallback(async () => {
    setSaveMenuOpen(false);
    const state = latestStateRef.current;
    if (!state.pdfBytes) return;
    if (activePassword) {
      pushToast('Remove password protection first to create a flattened copy.', 'warning');
      return;
    }
    try {
      await safetyRecovery.captureSnapshot('Before Save Flattened Copy', state.pdfBytes);
      const currentAnns = useEditStore.getState().docs[tab.fileId]?.history.present.annotations ?? [];
      const bakeableAnns = currentAnns.filter((a) => a.tool !== 'redact');
      const flatBytes = await savePdfHybrid(state.pdfBytes, bakeableAnns, {
        mode: 'flattened',
        watermark: state.watermark,
        headerFooter: state.headerFooter,
        pageNumbers: state.pageNumbers,
      });
      const base = tab.name.replace(/\.pdf$/i, '');
      const copyName = `${base} (Flattened).pdf`;
      await createFileFromBytes(copyName, 'pdf', flatBytes, fileRecord?.folderId ?? null, true);
      pushToast(`Saved flattened copy "${copyName}"`, 'success');
      announceSr(PDF_UI_STRINGS.announcements.savedCopy(copyName));
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Could not generate flattened PDF copy.',
        'error',
      );
    }
  }, [activePassword, tab.fileId, tab.name, fileRecord?.folderId, createFileFromBytes, pushToast, safetyRecovery, announceSr]);

  // Export a flattened PDF file directly to the device (ideal for printing/sharing)
  const handleExportFlattenedToDevice = useCallback(async () => {
    setSaveMenuOpen(false);
    const state = latestStateRef.current;
    if (!state.pdfBytes) return;
    try {
      const currentAnns = useEditStore.getState().docs[tab.fileId]?.history.present.annotations ?? [];
      const bakeableAnns = currentAnns.filter((a) => a.tool !== 'redact');
      const flatBytes = activePassword
        ? state.pdfBytes
        : await savePdfHybrid(state.pdfBytes, bakeableAnns, {
            mode: 'flattened',
            watermark: state.watermark,
            headerFooter: state.headerFooter,
            pageNumbers: state.pageNumbers,
          });
      const base = tab.name.replace(/\.pdf$/i, '');
      const url = URL.createObjectURL(new Blob([new Uint8Array(flatBytes)], {type: 'application/pdf'}));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${base}-flattened.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      pushToast('Exported flattened PDF for print/sharing', 'success');
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Could not export flattened PDF.',
        'error',
      );
    }
  }, [activePassword, tab.fileId, tab.name, pushToast]);

  // Register binary save handler so WorkspaceView's 5s autosave and Export use it safely
  useEffect(() => {
    registerBinarySaveHandler(tab.fileId, () => commitSaveToVault(true, 'editable'));
    return () => {
      registerBinarySaveHandler(tab.fileId, null);
    };
  }, [tab.fileId, registerBinarySaveHandler, commitSaveToVault]);

  // Snapshot helpers for whole-PDF binary Undo/Redo (Organize, Protect, Overlays)
  const pushSnapshot = useCallback(() => {
    if (!pdfBytes || mode !== 'edit') return;
    const currentAnns = useEditStore.getState().docs[tab.fileId]?.history.present.annotations ?? [];
    setPast((prev) => [...prev.slice(-24), {bytes: pdfBytes, annotations: currentAnns}]);
    setFuture([]);
    markTabDirty(tab.fileId, true);
  }, [pdfBytes, markTabDirty, tab.fileId, mode]);

  const handleApplyNewBytes = useCallback(
    (nextBytes: Uint8Array, summary: string, nextPassword?: string) => {
      if (mode !== 'edit') return;
      const lower = summary.toLowerCase();
      if (
        pdfBytes &&
        (lower.includes('redact') ||
          lower.includes('flatten') ||
          lower.includes('optimiz') ||
          lower.includes('compress') ||
          lower.includes('scrub'))
      ) {
        void safetyRecovery.captureSnapshot(`Auto backup before: ${summary.slice(0, 48)}`, pdfBytes);
      }
      pushSnapshot();
      if (nextPassword !== undefined || lower.includes('remove')) {
        setActivePassword(nextPassword);
      }
      setPdfBytes(nextBytes);
      pushToast(summary, 'success');
      announceSr(summary);
    },
    [pushSnapshot, pushToast, mode, pdfBytes, safetyRecovery, announceSr],
  );

  // Phase 5: Restore a Version Snapshot or Revert to Original
  const handleRestoreSnapshot = useCallback(
    async (snap: PdfVersionSnapshotMeta) => {
      const bytes = await safetyRecovery.loadSnapshotBytes(snap.id);
      if (!bytes) {
        pushToast('Snapshot bytes could not be loaded from local storage.', 'error');
        return;
      }
      if (!isEditing) onEnterEdit();
      if (pdfBytes) {
        await safetyRecovery.captureSnapshot(`Before restoring "${snap.label.slice(0, 32)}"`, pdfBytes);
      }
      try {
        const imported = await readPdfAnnotationsFromBytes(bytes);
        useEditStore.getState().hydratePdfAnnotations(tab.fileId, imported);
      } catch {
        useEditStore.getState().hydratePdfAnnotations(tab.fileId, []);
      }
      setPdfBytes(bytes);
      markTabDirty(tab.fileId, true);
      const msg = snap.isOriginal
        ? PDF_UI_STRINGS.announcements.revertedOriginal
        : PDF_UI_STRINGS.announcements.snapshotRestored(snap.label);
      pushToast(msg, 'success');
      announceSr(msg);
    },
    [safetyRecovery, isEditing, onEnterEdit, pdfBytes, tab.fileId, markTabDirty, pushToast, announceSr],
  );

  const handleRevertToOriginal = useCallback(async () => {
    const orig = safetyRecovery.snapshots.find((s) => s.isOriginal);
    if (!orig) {
      pushToast('Original baseline snapshot is not available for this document.', 'info');
      return;
    }
    await handleRestoreSnapshot(orig);
  }, [safetyRecovery.snapshots, handleRestoreSnapshot, pushToast]);

  // Phase 2: Auto-detect URLs & emails across document ("Make links clickable")
  const handleAutoDetectLinks = useCallback(async () => {
    if (!pdfDoc || mode !== 'edit') return;
    try {
      const detected = await detectUrlsInPdfDocument(pdfDoc);
      if (detected.length === 0) {
        pushToast('No plain-text URLs or email addresses were detected in this PDF.', 'info');
        return;
      }
      const store = useEditStore.getState();
      const existing = store.docs[tab.fileId]?.history.present.annotations ?? [];
      const toAdd = detected
        .filter((d) => {
          return !existing.some(
            (a) =>
              a.tool === 'link' &&
              a.pageIndex === d.pageIndex &&
              a.linkTarget?.type === 'url' &&
              a.linkTarget.value === d.url &&
              Math.abs(a.x - d.bbox.x) < 0.04 &&
              Math.abs(a.y - d.bbox.y) < 0.04,
          );
        })
        .map((d) => ({
          pageIndex: d.pageIndex,
          tool: 'link' as const,
          x: d.bbox.x,
          y: d.bbox.y,
          width: d.bbox.width,
          height: d.bbox.height,
          color: '#2563EB',
          opacity: 0.9,
          strokeWidth: 1,
          linkTarget: {type: 'url' as const, value: d.url},
          text: d.label,
        }));
      if (toAdd.length === 0) {
        pushToast('All detected URLs and emails already have clickable links.', 'info');
        return;
      }
      store.addAnnotations(tab.fileId, toAdd);
      pushToast(
        `Created ${toAdd.length} clickable link${toAdd.length > 1 ? 's' : ''} from detected URLs/emails`,
        'success',
      );
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Failed to scan document for links.',
        'error',
      );
    }
  }, [pdfDoc, mode, tab.fileId, pushToast]);

  // Phase 2: Commit pending content edits (in-place text edits, add-text, whiteout, image edits) into PDF bytes
  const handleCommitContentEdits = useCallback(async () => {
    if (mode !== 'edit' || !pdfBytes || committingContentEdits) return;
    if (activePassword) {
      pushToast('Remove password protection first to apply content edits.', 'warning');
      return;
    }
    const store = useEditStore.getState();
    const docEdit = store.docs[tab.fileId];
    const currentAnns = docEdit?.history.present.annotations ?? [];
    const currentTextEdits = docEdit?.history.present.textEdits ?? [];
    const currentImageEdits = docEdit?.history.present.imageEdits ?? [];
    const contentAnns = currentAnns.filter((a) => a.tool === 'add-text' || a.tool === 'whiteout');
    const totalCount = currentTextEdits.length + currentImageEdits.length + contentAnns.length;
    if (totalCount === 0) return;

    setCommittingContentEdits(true);
    try {
      await safetyRecovery.captureSnapshot('Auto backup before Content Edits', pdfBytes);
      pushSnapshot();
      let nextBytes = pdfBytes;
      if (currentTextEdits.length > 0 || contentAnns.length > 0) {
        nextBytes = await applyTextEditsToPdfBytes(nextBytes, currentTextEdits, contentAnns);
      }
      if (currentImageEdits.length > 0) {
        nextBytes = await applyImageEditsToPdfBytes(nextBytes, currentImageEdits);
      }
      store.clearTextEdits(tab.fileId);
      store.clearImageEdits(tab.fileId);
      if (contentAnns.length > 0) {
        store.replaceAnnotations(
          tab.fileId,
          currentAnns.filter((a) => a.tool !== 'add-text' && a.tool !== 'whiteout'),
          false,
        );
      }
      setPdfBytes(nextBytes);
      markTabDirty(tab.fileId, true);
      pushToast(
        `Applied ${totalCount} content edit${totalCount > 1 ? 's' : ''} into PDF page streams`,
        'success',
      );
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Failed to commit content edits.',
        'error',
      );
    } finally {
      setCommittingContentEdits(false);
    }
  }, [mode, pdfBytes, committingContentEdits, activePassword, tab.fileId, pushSnapshot, markTabDirty, pushToast, safetyRecovery]);

  const handleUndo = useCallback(() => {
    if (mode !== 'edit') return;
    const store = useEditStore.getState();
    if (store.canUndoDoc(tab.fileId)) {
      store.undo(tab.fileId);
      markTabDirty(tab.fileId, true);
      announceSr(PDF_UI_STRINGS.announcements.undoApplied);
      return;
    }
    if (past.length === 0 || !pdfBytes) return;
    const prev = past[past.length - 1];
    const currentAnns = store.docs[tab.fileId]?.history.present.annotations ?? [];
    setFuture((f) => [{bytes: pdfBytes, annotations: currentAnns}, ...f.slice(0, 24)]);
    setPast((p) => p.slice(0, -1));
    setPdfBytes(prev.bytes);
    store.replaceAnnotations(tab.fileId, prev.annotations, false);
    markTabDirty(tab.fileId, true);
    announceSr(PDF_UI_STRINGS.announcements.undoApplied);
  }, [mode, past, pdfBytes, markTabDirty, tab.fileId, announceSr]);

  const handleRedo = useCallback(() => {
    if (mode !== 'edit') return;
    const store = useEditStore.getState();
    if (store.canRedoDoc(tab.fileId)) {
      store.redo(tab.fileId);
      markTabDirty(tab.fileId, true);
      announceSr(PDF_UI_STRINGS.announcements.redoApplied);
      return;
    }
    if (future.length === 0 || !pdfBytes) return;
    const next = future[0];
    const currentAnns = store.docs[tab.fileId]?.history.present.annotations ?? [];
    setPast((p) => [...p.slice(-24), {bytes: pdfBytes, annotations: currentAnns}]);
    setFuture((f) => f.slice(1));
    setPdfBytes(next.bytes);
    store.replaceAnnotations(tab.fileId, next.annotations, false);
    markTabDirty(tab.fileId, true);
    announceSr(PDF_UI_STRINGS.announcements.redoApplied);
  }, [mode, future, pdfBytes, markTabDirty, tab.fileId, announceSr]);

  const jumpToPage = useCallback(
    (pageNum: number) => {
      const clamped = Math.min(Math.max(1, numPages), Math.max(1, pageNum));
      setCurrentPage(clamped);
      setScrollSignal((s) => s + 1);
    },
    [numPages],
  );

  // Phase 3: Forms & Signatures state hook (keeps PdfModule.tsx lean)
  const pdfForms = usePdfForms({
    pdfBytes,
    pdfDoc,
    fileName: tab.name,
    currentPage,
    isEditing,
    onApplyBytes: (next, summary) => handleApplyNewBytes(next, summary),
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
  }, [pdfDoc, layoutMode, zoomMode]);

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

  // Keyboard shortcuts (Viewer + full Phase 0/1 Edit shortcuts)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (presentationMode) {
        if (e.key === 'Escape') {
          e.preventDefault();
          exitPresentationMode();
          return;
        }
        if (
          e.key === 'ArrowRight' ||
          e.key === 'ArrowDown' ||
          e.key === 'PageDown' ||
          e.key === ' '
        ) {
          e.preventDefault();
          jumpToPage(currentPage + 1);
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') {
          e.preventDefault();
          jumpToPage(currentPage - 1);
          return;
        }
        if (e.key === 'Home') {
          e.preventDefault();
          jumpToPage(1);
          return;
        }
        if (e.key === 'End') {
          e.preventDefault();
          jumpToPage(numPages);
          return;
        }
        return;
      }

      const mod = e.metaKey || e.ctrlKey;
      const keyLower = e.key.toLowerCase();

      if (mod && keyLower === 's') {
        if (!isEditing) return;
        e.preventDefault();
        void commitSaveToVault(false, 'editable');
        return;
      }
      if (mod && keyLower === 'f') {
        e.preventDefault();
        setSearchOpen(true);
        window.setTimeout(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }, 0);
        return;
      }

      if (inInput) return;

      // H toggles Hand tool in both View and Edit modes
      if (!mod && !e.altKey && keyLower === 'h') {
        e.preventDefault();
        setHandTool((prev) => {
          const next = !prev;
          if (next) useEditStore.getState().setActiveTool(tab.fileId, 'select');
          return next;
        });
        return;
      }

      if (!isEditing) return;

      const store = useEditStore.getState();
      const docState = store.docs[tab.fileId];
      const selIds = docState?.selectedIds ?? [];

      // Undo / Redo (Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y)
      if (mod && keyLower === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (mod && keyLower === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      // Copy / Cut / Paste / Duplicate / Select All / Group / Ungroup
      if (mod && keyLower === 'c' && selIds.length > 0) {
        e.preventDefault();
        const count = store.copySelected(tab.fileId);
        if (count > 0) pushToast(`Copied ${count} annotation${count > 1 ? 's' : ''}`, 'info');
        return;
      }
      if (mod && keyLower === 'x' && selIds.length > 0) {
        e.preventDefault();
        store.cutSelected(tab.fileId);
        return;
      }
      if (mod && keyLower === 'v' && (docState?.clipboard.length ?? 0) > 0) {
        e.preventDefault();
        store.pasteClipboard(tab.fileId, Math.max(0, currentPage - 1));
        return;
      }
      if (mod && keyLower === 'd' && selIds.length > 0) {
        e.preventDefault();
        store.duplicateSelected(tab.fileId);
        return;
      }
      if (mod && keyLower === 'a') {
        const pageHasAnns = (docState?.history.present.annotations ?? []).some(
          (a) => a.pageIndex === Math.max(0, currentPage - 1),
        );
        if (pageHasAnns) {
          e.preventDefault();
          store.selectAllOnPage(tab.fileId, Math.max(0, currentPage - 1));
          return;
        }
      }
      if (mod && keyLower === 'g' && selIds.length > 0) {
        e.preventDefault();
        if (e.shiftKey) store.ungroupSelected(tab.fileId);
        else store.groupSelected(tab.fileId);
        return;
      }

      if (mod || e.altKey) return;

      // Single-key tool shortcuts
      const toolKeyMap: Record<string, Parameters<typeof store.setActiveTool>[1]> = {
        v: 'select',
        e: 'edit-text',
        t: 'text',
        p: 'freehand',
        r: 'rect',
        o: 'ellipse',
        l: 'line',
        n: 'sticky',
        m: 'highlight',
      };
      if (toolKeyMap[keyLower]) {
        e.preventDefault();
        setHandTool(false);
        store.setActiveTool(tab.fileId, toolKeyMap[keyLower]);
        announceSr(PDF_UI_STRINGS.announcements.toolSelected(toolKeyMap[keyLower]));
        return;
      }

      // Delete / Backspace selected annotations
      if ((e.key === 'Delete' || e.key === 'Backspace') && selIds.length > 0) {
        e.preventDefault();
        store.deleteAnnotations(tab.fileId, selIds);
        return;
      }

      // Arrow nudge (1px, or 10px with Shift)
      if (
        selIds.length > 0 &&
        (e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight' ||
          e.key === 'ArrowUp' ||
          e.key === 'ArrowDown')
      ) {
        e.preventDefault();
        const stepPx = e.shiftKey ? 10 : 1;
        const base = pageBaseSizes[currentPage - 1] ?? pageBaseSizes[0] ?? DEFAULT_THUMB_BASE;
        const dxNorm =
          e.key === 'ArrowLeft' ? -stepPx / base.width : e.key === 'ArrowRight' ? stepPx / base.width : 0;
        const dyNorm =
          e.key === 'ArrowUp' ? -stepPx / base.height : e.key === 'ArrowDown' ? stepPx / base.height : 0;
        store.nudgeSelected(tab.fileId, dxNorm, dyNorm);
        return;
      }

      // Z-order [ and ]
      if ((e.key === '[' || e.key === ']') && selIds.length > 0) {
        e.preventDefault();
        store.reorderZIndex(tab.fileId, selIds, e.key === ']' ? 'forward' : 'backward');
        return;
      }

      // Escape: cancel format painter / deselect / return to select tool
      if (e.key === 'Escape') {
        if (docState?.formatPainterStyle) {
          store.cancelFormatPainter(tab.fileId);
          return;
        }
        if (selIds.length > 0) {
          store.clearSelection(tab.fileId);
          return;
        }
        if (docState && docState.activeTool !== 'select') {
          store.setActiveTool(tab.fileId, 'select');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isEditing,
    presentationMode,
    currentPage,
    numPages,
    pageBaseSizes,
    tab.fileId,
    commitSaveToVault,
    handleUndo,
    handleRedo,
    jumpToPage,
    exitPresentationMode,
    pushToast,
    announceSr,
  ]);

  // Phase 5: Command Palette (Ctrl+K) listener for all PDF actions
  const executePdfCommand = useCallback(
    (cmdId: PdfCommandId) => {
      const store = useEditStore.getState();
      const ensureEdit = () => {
        if (!isEditing) onEnterEdit();
      };

      switch (cmdId) {
        case 'pdf.enter-edit':
          ensureEdit();
          break;
        case 'pdf.tool.hand':
          setHandTool((prev) => {
            const next = !prev;
            if (next) store.setActiveTool(tab.fileId, 'select');
            announceSr(PDF_UI_STRINGS.announcements.handMode(next));
            return next;
          });
          break;
        case 'pdf.tool.select':
        case 'pdf.tool.edit-text':
        case 'pdf.tool.text':
        case 'pdf.tool.highlight':
        case 'pdf.tool.sticky':
        case 'pdf.tool.freehand':
        case 'pdf.tool.rect':
        case 'pdf.tool.ellipse':
        case 'pdf.tool.line':
        case 'pdf.tool.redact': {
          const tool = cmdId.replace('pdf.tool.', '') as Parameters<typeof store.setActiveTool>[1];
          ensureEdit();
          setHandTool(false);
          store.setActiveTool(tab.fileId, tool);
          announceSr(PDF_UI_STRINGS.announcements.toolSelected(tool));
          break;
        }
        case 'pdf.modal.organize':
          ensureEdit();
          setOrganizeOpen(true);
          break;
        case 'pdf.modal.forms':
          setFormsModal({open: true, tab: 'forms'});
          break;
        case 'pdf.modal.sign':
          setFormsModal({open: true, tab: 'signature'});
          break;
        case 'pdf.modal.overlays':
          ensureEdit();
          setOverlaysModal({open: true, tab: 'page-numbers'});
          break;
        case 'pdf.modal.find-replace':
          ensureEdit();
          setFindReplaceModal({open: true, tab: 'replace'});
          break;
        case 'pdf.modal.search-redact':
          ensureEdit();
          setFindReplaceModal({open: true, tab: 'redact'});
          break;
        case 'pdf.modal.security':
          ensureEdit();
          setSecurityModal({open: true, tab: 'security'});
          break;
        case 'pdf.modal.convert':
          ensureEdit();
          setSecurityModal({open: true, tab: 'convert'});
          break;
        case 'pdf.modal.ocr':
          ensureEdit();
          setSecurityModal({open: true, tab: 'ocr'});
          break;
        case 'pdf.modal.compare':
          setCompareOpen(true);
          break;
        case 'pdf.modal.optimize':
          setOptimizeAuditModal({open: true, tab: 'optimize'});
          break;
        case 'pdf.modal.audit':
          setOptimizeAuditModal({open: true, tab: 'audit'});
          break;
        case 'pdf.modal.versions':
        case 'pdf.action.revert-original':
          setVersionsOpen(true);
          break;
        case 'pdf.action.save':
          ensureEdit();
          void commitSaveToVault(false, 'editable');
          break;
        case 'pdf.action.save-copy':
          void handleSaveEditableCopy();
          break;
        case 'pdf.action.save-flattened-copy':
          void handleSaveFlattenedCopy();
          break;
        case 'pdf.action.toggle-stylus-first': {
          const next = !store.stylusFirstMode;
          store.setStylusFirstMode(next);
          pushToast(
            next
              ? PDF_UI_STRINGS.stylusFirst.activeHint
              : PDF_UI_STRINGS.stylusFirst.inactiveHint,
            'info',
          );
          announceSr(PDF_UI_STRINGS.announcements.stylusMode(next));
          break;
        }
        case 'pdf.action.replay-coach':
          ensureEdit();
          window.dispatchEvent(new CustomEvent(REPLAY_PDF_COACH_EVENT));
          break;
      }
    },
    [
      isEditing,
      onEnterEdit,
      tab.fileId,
      announceSr,
      commitSaveToVault,
      handleSaveEditableCopy,
      handleSaveFlattenedCopy,
      pushToast,
    ],
  );

  useEffect(() => {
    const pending = consumePendingPdfCommand();
    if (pending) executePdfCommand(pending);
    return subscribePdfCommand(executePdfCommand);
  }, [executePdfCommand]);

  // Clipboard image paste (Ctrl+V with an image in OS clipboard) in Edit mode
  useEffect(() => {
    if (!isEditing || presentationMode) return;
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (!blob) continue;
          e.preventDefault();
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === 'string') {
              useEditStore.getState().addAnnotation(tab.fileId, {
                pageIndex: Math.max(0, currentPage - 1),
                tool: 'image',
                x: 0.25,
                y: 0.25,
                width: 0.36,
                height: 0.26,
                color: '#0F172A',
                opacity: 1,
                strokeWidth: 1,
                lockAspectRatio: true,
                imageDataUrl: reader.result,
              });
              pushToast(`Pasted image onto page ${currentPage}`, 'success');
            }
          };
          reader.readAsDataURL(blob);
          return;
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [isEditing, presentationMode, tab.fileId, currentPage, pushToast]);

  // Fullscreen listener (syncs state and exits presentation mode if browser fullscreen exits)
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

  // Auto-collapse sidebar on narrow screens so mobile canvas stays unobstructed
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

  const handlePrint = async () => {
    if (!pdfBytes) return;
    if (isEditing && tab.dirty) {
      await commitSaveToVault(true, 'editable');
    }
    const baseBytes = latestStateRef.current.pdfBytes ?? pdfBytes;
    const currentAnns = useEditStore.getState().docs[tab.fileId]?.history.present.annotations ?? [];
    const bakeableAnns = currentAnns.filter((a) => a.tool !== 'redact');
    let bytesToPrint = baseBytes;
    if (!activePassword && (bakeableAnns.length > 0 || hasActiveOverlays)) {
      try {
        bytesToPrint = await savePdfHybrid(baseBytes, bakeableAnns, {
          mode: 'flattened',
          watermark,
          headerFooter,
          pageNumbers,
        });
      } catch {
        bytesToPrint = baseBytes;
      }
    }
    const url = URL.createObjectURL(
      new Blob([new Uint8Array(bytesToPrint)], {type: 'application/pdf'}),
    );
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.src = url;
    document.body.appendChild(iframe);
    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        pushToast('Use Export to download and print on this browser.', 'info');
      }
      window.setTimeout(() => {
        iframe.remove();
        URL.revokeObjectURL(url);
      }, 60_000);
    };
  };

  // Search across all PDF pages via pdf.js textContent (exact match-level indexing + match case)
  const executeSearch = useCallback(
    async (rawQuery: string, matchCase: boolean) => {
      const runId = ++searchRunIdRef.current;
      const needle = rawQuery;
      if (!pdfDoc || !needle.trim()) {
        setSearchMatches([]);
        setSearchExecutedQuery('');
        setSearchHasRun(false);
        setSearchIdx(0);
        setSearching(false);
        return;
      }

      setSearching(true);
      setSearchExecutedQuery(needle);
      try {
        const matches: PdfSearchMatch[] = [];
        for (let p = 1; p <= pdfDoc.numPages; p++) {
          if (searchRunIdRef.current !== runId) return;
          const page = await pdfDoc.getPage(p);
          const content = await page.getTextContent();
          const text = content.items.map((item) => ('str' in item ? item.str : '')).join('');
          const occurrences = findTextOccurrences(text, needle, matchCase);
          for (let i = 0; i < occurrences.length; i++) {
            matches.push({
              pageNumber: p,
              matchIndexOnPage: i,
              globalIndex: matches.length,
            });
          }
        }
        if (searchRunIdRef.current !== runId) return;
        setSearchMatches(matches);
        setSearchHasRun(true);
        setSearchIdx(0);
        if (matches.length > 0) {
          jumpToPage(matches[0].pageNumber);
        } else {
          pushToast(`No matches for "${needle.trim()}"`, 'info');
        }
      } finally {
        if (searchRunIdRef.current === runId) {
          setSearching(false);
        }
      }
    },
    [pdfDoc, jumpToPage, pushToast],
  );

  const cycleSearchMatch = useCallback(
    (delta: number) => {
      if (searchMatches.length === 0) return;
      const nextIdx = (searchIdx + delta + searchMatches.length) % searchMatches.length;
      setSearchIdx(nextIdx);
      jumpToPage(searchMatches[nextIdx].pageNumber);
    },
    [searchMatches, searchIdx, jumpToPage],
  );

  const runSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (
      searchHasRun &&
      searchMatches.length > 0 &&
      searchQuery === searchExecutedQuery
    ) {
      cycleSearchMatch(1);
      return;
    }
    await executeSearch(searchQuery, searchMatchCase);
  };

  const handleToggleMatchCase = () => {
    const nextCase = !searchMatchCase;
    setSearchMatchCase(nextCase);
    if (searchQuery.trim()) {
      void executeSearch(searchQuery, nextCase);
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
  }, []);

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
    if (clamped !== currentPage) {
      jumpToPage(clamped);
    }
  }, [pageInput, currentPage, numPages, jumpToPage]);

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

  return (
    <div
      ref={rootRef}
      className="flex h-full min-h-0 flex-col bg-slate-50 dark:bg-slate-950"
    >

      {!isEditing ? (
        <ViewModeToolbar
          fileName={tab.name}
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
          onZoomReset={() =>
            setZoomMode((m) => (m === 'fit-width' ? 'fit-page' : 'fit-width'))
          }
          isFavorite={Boolean(fileRecord?.isFavorite)}
          onToggleFavorite={onToggleFavorite}
          onSearch={() => setSearchOpen((s) => !s)}
          searchActive={searchOpen}
          onPrint={() => void handlePrint()}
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
                onClick={enterPresentationMode}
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
                onClick={() => void toggleFullscreen()}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                title="Fullscreen"
                className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 xl:flex dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {isFullscreen ? (
                  <Minimize2 className="h-3.5 w-3.5" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" />
                )}
              </button>
            </>
          }
        />
      ) : (
        <>
          {/* Row 1: Compact Single-Row PDF Viewer & Action Toolbar */}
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
            aria-label={fileRecord?.isFavorite ? 'Remove from favourites' : 'Add to favourites'}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Star
              className={`h-4 w-4 ${
                fileRecord?.isFavorite ? 'fill-amber-400 text-amber-500' : ''
              }`}
            />
          </button>

          {/* Page Nav */}
          {pageNavControl}

          {/* Zoom & Fit Controls */}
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
              {zoomMode === 'fit-width'
                ? 'Fit'
                : zoomMode === 'fit-page'
                  ? 'Page'
                  : `${Math.round(zoom * 100)}%`}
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
                if (next) useEditStore.getState().setActiveTool(tab.fileId, 'select');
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

          {/* Layout Mode */}
          <div className="hidden shrink-0 items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 p-0.5 xl:flex dark:border-slate-700 dark:bg-slate-950">
            {(
              [
                ['single', 'Single page view', FileText],
                ['continuous', 'Continuous scroll view', ScrollText],
                ['two-page', 'Two-page spread view', Columns2],
              ] as const
            ).map(([mode, label, Icon]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setLayoutMode(mode)}
                aria-label={label}
                title={label}
                className={`flex h-7 w-7 items-center justify-center rounded-md ${
                  layoutMode === mode
                    ? 'bg-white text-blue-700 shadow-xs dark:bg-slate-800 dark:text-blue-400'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            ))}
          </div>

          {/* Presentation, Rotate View, Dark Reading, Search, Fullscreen, Print */}
          <button
            type="button"
            data-testid="pdf-presentation-btn"
            onClick={enterPresentationMode}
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
            onClick={() => void toggleFullscreen()}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            title="Fullscreen"
            className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 2xl:flex dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => void handlePrint()}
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
            onClick={() => setOrganizeOpen(true)}
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <Layers className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Organize
          </button>

          <button
            type="button"
            data-testid="pdf-forms-toggle"
            onClick={() => {
              const next = !pdfForms.formsDesignerOpen;
              pdfForms.setFormsDesignerOpen(next);
              if (next) setCommentsOpen(false);
            }}
            className={`inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-xs font-semibold transition-colors ${
              pdfForms.formsDesignerOpen
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <CheckSquare className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Forms
            {pdfForms.fields.length > 0 && (
              <span className="rounded bg-blue-100 px-1 text-[10px] font-bold tabular-nums text-blue-700 dark:bg-blue-900/60 dark:text-blue-200">
                {pdfForms.fields.length}
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="pdf-btn-sign"
            onClick={() => setFormsModal({open: true, tab: 'signature'})}
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <PenTool className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Sign
          </button>

          {pdfForms.unsignedSignatureFields.length > 0 && (
            <button
              type="button"
              data-testid="pdf-toolbar-sign-here"
              onClick={pdfForms.handleJumpToNextSignatureField}
              className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-amber-500 px-2 text-xs font-semibold text-slate-950 hover:bg-amber-400"
            >
              <PenTool className="h-3.5 w-3.5" />
              Sign Here ({pdfForms.unsignedSignatureFields.length})
            </button>
          )}

          <button
            type="button"
            onClick={async () => {
              if (!activePassword && (annotations.some((a) => a.tool !== 'redact') || hasActiveOverlays)) {
                await commitSaveToVault(true);
              }
              setSecurityModal({open: true, tab: 'security'});
            }}
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <Lock className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Protect
          </button>

          <button
            type="button"
            onClick={() => setSecurityModal({open: true, tab: 'convert'})}
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <FileImage className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Convert
          </button>

          <button
            type="button"
            data-testid="pdf-btn-find-replace"
            onClick={() => setFindReplaceModal({open: true, tab: 'replace'})}
            title="Find & Replace Text / Search & Redact (PII Presets)"
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <Replace className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            <span className="hidden lg:inline">Replace</span>
          </button>

          <button
            type="button"
            onClick={() => setSecurityModal({open: true, tab: 'ocr'})}
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <ScanText className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            OCR
          </button>

          <button
            type="button"
            data-testid="pdf-btn-compare"
            onClick={() => setCompareOpen(true)}
            title="Compare two PDFs (Visual Diff & Text Diff)"
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <FileDiff className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            <span className="hidden lg:inline">Compare</span>
          </button>

          <button
            type="button"
            data-testid="pdf-btn-optimize"
            onClick={() => setOptimizeAuditModal({open: true, tab: 'optimize'})}
            title="Optimize PDF size (Web / Print / Smallest)"
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <Gauge className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            <span className="hidden lg:inline">Optimize</span>
          </button>

          <button
            type="button"
            data-testid="pdf-btn-audit"
            onClick={() => setOptimizeAuditModal({open: true, tab: 'audit'})}
            title="PDF/A archival check & Accessibility checker"
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            <span className="hidden xl:inline">Check</span>
          </button>

          <button
            type="button"
            data-testid="pdf-btn-page-numbers"
            onClick={() => setOverlaysModal({open: true, tab: 'page-numbers'})}
            title="Page numbers, Header/Footer & Watermark"
            className="hidden min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 xl:inline-flex dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Hash className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Page #
          </button>

          <button
            type="button"
            data-testid="pdf-btn-header-footer"
            onClick={() => setOverlaysModal({open: true, tab: 'header-footer'})}
            title="Header & Footer"
            className="hidden min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 2xl:inline-flex dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <FileText className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Header/Footer
          </button>

          <button
            type="button"
            data-testid="pdf-btn-watermark"
            onClick={() => setOverlaysModal({open: true, tab: 'watermark'})}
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

          {pendingRedactions.length > 0 && (
            <button
              type="button"
              onClick={() => setFindReplaceModal({open: true, tab: 'redact'})}
              className="inline-flex min-h-[32px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-rose-700 px-2.5 text-xs font-semibold text-white hover:bg-rose-800"
            >
              Commit {pendingRedactions.length} Redaction{pendingRedactions.length > 1 ? 's' : ''}
            </button>
          )}

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              disabled={!editCanUndo && past.length === 0}
              onClick={handleUndo}
              aria-label="Undo PDF change"
              title="Undo (Ctrl+Z)"
              className="flex h-8 w-7 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!editCanRedo && future.length === 0}
              onClick={handleRedo}
              aria-label="Redo PDF change"
              title="Redo (Ctrl+Shift+Z)"
              className="flex h-8 w-7 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Hybrid Save Split Button (Editable default + Flattened copy / print export) */}
          <div ref={saveMenuRef} className="relative flex shrink-0 items-center">
            <button
              type="button"
              data-testid="pdf-save-btn"
              onClick={() => void commitSaveToVault(false, 'editable')}
              className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-l-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              <Save className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
              Save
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
                className="fixed z-50 w-56 rounded-xl border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-900"
              >
                <button
                  type="button"
                  onClick={() => {
                    setSaveMenuOpen(false);
                    void commitSaveToVault(false, 'editable');
                  }}
                  className="flex w-full flex-col px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    Save (Keep Editable)
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Standard PDF annotations, editable on reopen
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="pdf-save-copy-btn"
                  onClick={() => void handleSaveEditableCopy()}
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
                  onClick={() => void handleSaveFlattenedCopy()}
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
                  onClick={() => void handleExportFlattenedToDevice()}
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
                    setVersionsOpen(true);
                  }}
                  className="flex w-full flex-col px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <span className="text-xs font-semibold text-blue-700 dark:text-blue-400">
                    {PDF_UI_STRINGS.safety.versionsMenuLabel}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {PDF_UI_STRINGS.safety.versionsMenuHint} ({safetyRecovery.snapshots.length})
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

      {/* Contextual Floating Property Bar (Phase 0/1/2) */}
      <PdfPropertyBar
        fileId={tab.fileId}
        pageCount={numPages || 1}
        onAutoDetectLinks={() => void handleAutoDetectLinks()}
        onCommitContentEdits={() => void handleCommitContentEdits()}
        isCommittingContent={committingContentEdits}
        onToast={pushToast}
      />
        </>
      )}

      {/* Inline Search Bar (with highlights, next/previous, and Match Case) */}
      {searchOpen && !presentationMode && (
        <form
          onSubmit={(e) => void runSearch(e)}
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
                setSearchOpen(false);
                setSearchMatches([]);
                setSearchExecutedQuery('');
                setSearchHasRun(false);
              } else if (e.key === 'Enter' && e.shiftKey && searchMatches.length > 0 && searchQuery === searchExecutedQuery) {
                e.preventDefault();
                cycleSearchMatch(-1);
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
            onClick={handleToggleMatchCase}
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
                {searchMatches.length > 0
                  ? `${searchIdx + 1} / ${searchMatches.length}`
                  : '0 / 0'}
              </span>
              <button
                type="button"
                disabled={searchMatches.length === 0}
                onClick={() => cycleSearchMatch(-1)}
                aria-label="Previous search match"
                className="flex h-8 w-8 items-center justify-center rounded border border-slate-200 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={searchMatches.length === 0}
                onClick={() => cycleSearchMatch(1)}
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
              setSearchOpen(false);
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
      )}



      {/* Phase 5: Screen-reader live region for tool, undo/redo, and save announcements */}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="pdf-sr-live"
        className="sr-only"
      >
        {srAnnouncement}
      </div>

      {/* Phase 5: Unsaved PDF Edit Draft Crash-Recovery Banner */}
      {safetyRecovery.recoveredDraft && !presentationMode && (
        <div
          data-testid="pdf-recovery-banner"
          role="region"
          aria-label="Recovered PDF edit draft"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200"
        >
          <span>
            <strong>{PDF_UI_STRINGS.recovery.title}:</strong>{' '}
            {PDF_UI_STRINGS.recovery.description} (saved{' '}
            {new Date(safetyRecovery.recoveredDraft.savedAt).toLocaleTimeString()})
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="pdf-recovery-restore"
              onClick={async () => {
                if (!isEditing) onEnterEdit();
                await safetyRecovery.restoreRecoveredDraft();
                markTabDirty(tab.fileId, true);
                pushToast('Restored unsaved PDF edit draft', 'success');
              }}
              className="min-h-[30px] rounded-lg bg-amber-700 px-3 font-semibold text-white hover:bg-amber-800"
            >
              {PDF_UI_STRINGS.recovery.restoreBtn}
            </button>
            <button
              type="button"
              data-testid="pdf-recovery-discard"
              onClick={() => void safetyRecovery.discardRecoveredDraft()}
              className="min-h-[30px] rounded-lg border border-amber-300 bg-white px-2.5 font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200"
            >
              {PDF_UI_STRINGS.recovery.discardBtn}
            </button>
          </div>
        </div>
      )}

      {/* Phase 5: Non-blocking Large-PDF (>25 MB or >150 pages) Warning */}
      {safetyRecovery.isLargePdf && !presentationMode && (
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
            onClick={safetyRecovery.dismissLargeWarning}
            className="min-h-[28px] rounded-lg border border-blue-300 bg-white px-2.5 font-semibold text-blue-800 hover:bg-blue-100 dark:border-blue-800 dark:bg-slate-900 dark:text-blue-200"
          >
            {PDF_UI_STRINGS.largeFileWarning.dismissBtn}
          </button>
        </div>
      )}

      {/* Main Split Workspace: Left Tool Rail (Edit) + Sidebar + Viewer Canvas + Comments Panel */}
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
              onAutoDetectLinks={() => void handleAutoDetectLinks()}
              onOpenFindReplaceRedact={(initialTab) =>
                setFindReplaceModal({open: true, tab: initialTab ?? 'replace'})
              }
              onToast={pushToast}
              onAnnounce={announceSr}
            />
          </div>
        )}
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Left Sidebar: Thumbnails, Outline, Attachments & Layers */}
        {sidebarOpen && pdfDoc && (
          <aside className="absolute inset-y-0 left-0 z-20 flex w-52 shrink-0 flex-col border-r border-slate-200 bg-white shadow-xl lg:static lg:shadow-none dark:border-slate-800 dark:bg-slate-900">
            <div className="grid grid-cols-4 items-center gap-0.5 border-b border-slate-200 p-1.5 dark:border-slate-800">
              <button
                type="button"
                data-testid="pdf-sidebar-tab-thumbnails"
                onClick={() => setSidebarTab('thumbnails')}
                className={`rounded-lg py-1.5 text-[11px] font-semibold ${
                  sidebarTab === 'thumbnails'
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                Pages
              </button>
              <button
                type="button"
                data-testid="pdf-sidebar-tab-outline"
                onClick={() => setSidebarTab('outline')}
                className={`rounded-lg py-1.5 text-[11px] font-semibold ${
                  sidebarTab === 'outline'
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                Outline
              </button>
              <button
                type="button"
                data-testid="pdf-sidebar-tab-attachments"
                onClick={() => setSidebarTab('attachments')}
                title="Embedded file attachments"
                className={`inline-flex items-center justify-center gap-0.5 rounded-lg py-1.5 text-[11px] font-semibold ${
                  sidebarTab === 'attachments'
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                <Paperclip className="h-3 w-3" />
                <span className="sr-only">Attachments</span>
              </button>
              <button
                type="button"
                data-testid="pdf-sidebar-tab-layers"
                onClick={() => setSidebarTab('layers')}
                title="Optional Content Groups (Layers)"
                className={`inline-flex items-center justify-center gap-0.5 rounded-lg py-1.5 text-[11px] font-semibold ${
                  sidebarTab === 'layers'
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                <Layers className="h-3 w-3" />
                <span className="sr-only">Layers</span>
              </button>
            </div>

            <div ref={sidebarScrollRef} className="flex-1 overflow-y-auto p-2.5">
              {sidebarTab === 'thumbnails' ? (
                <PdfPageThumbnailsSidebar
                  pdfDoc={pdfDoc}
                  pdfBytes={pdfBytes}
                  fileName={tab.name}
                  numPages={numPages}
                  pageBaseSizes={pageBaseSizes}
                  currentPage={currentPage}
                  viewRotation={viewRotation}
                  enabled={firstPageRendered}
                  isEditing={isEditing}
                  scrollRootRef={sidebarScrollRef}
                  onSelectPage={jumpToPage}
                  onApplyBytes={(next, summary) => handleApplyNewBytes(next, summary)}
                  onCreateNewPdf={async (name, bytes) => {
                    await createFileFromBytes(name, 'pdf', bytes, fileRecord?.folderId ?? null, true);
                  }}
                  onToast={pushToast}
                />
              ) : sidebarTab === 'attachments' || sidebarTab === 'layers' ? (
                <PdfAttachmentsAndLayersPanel
                  mode={sidebarTab}
                  pdfBytes={pdfBytes}
                  isEditing={isEditing}
                  onApplyBytes={(next, summary) => handleApplyNewBytes(next, summary)}
                  onToast={pushToast}
                />
              ) : isEditing && pdfBytes && pdfDoc ? (
                <PdfBookmarksEditor
                  pdfBytes={pdfBytes}
                  pdfDoc={pdfDoc}
                  outline={outline}
                  currentPage={currentPage}
                  numPages={numPages}
                  onJumpToPage={jumpToPage}
                  onApplyBytes={(next, summary) => handleApplyNewBytes(next, summary)}
                  onToast={pushToast}
                />
              ) : outline.length === 0 ? (
                <div className="p-3 text-center text-xs text-slate-500 dark:text-slate-400">
                  <BookOpen className="mx-auto mb-2 h-5 w-5 text-slate-400" />
                  This PDF has no embedded bookmark outline.
                </div>
              ) : (
                <ul className="space-y-1" data-testid="pdf-sidebar-outline">
                  {outline.map((item, idx) => {
                    const indentClass =
                      OUTLINE_INDENT_CLASSES[
                        Math.min(OUTLINE_INDENT_CLASSES.length - 1, Math.max(0, item.depth))
                      ];
                    return (
                      <li key={`${item.title}_${idx}`}>
                        <button
                          type="button"
                          disabled={!item.pageNumber}
                          onClick={() => item.pageNumber && jumpToPage(item.pageNumber)}
                          data-outline-page={item.pageNumber ?? ''}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg py-2 pr-2.5 text-left text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800 ${indentClass}`}
                        >
                          <span className="truncate">{item.title}</span>
                          {item.pageNumber && (
                            <span className="shrink-0 text-[11px] tabular-nums text-slate-400">
                              {item.pageNumber}
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </aside>
        )}

        {/* Center Canvas / States */}
        {passwordNeeded ? (
          <div className="flex flex-1 items-center justify-center p-6">
            <form
              data-testid="pdf-password-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!passwordInput) return;
                setPasswordError(null);
                setActivePassword(passwordInput);
                setPasswordAttemptNonce((n) => n + 1);
              }}
              className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900"
            >
              <Lock className="h-6 w-6 text-blue-700 dark:text-blue-400" />
              <h2 className="mt-3 text-base font-bold text-slate-900 dark:text-slate-100">
                Password Protected PDF
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Enter the password to unlock <strong>{tab.name}</strong> locally on this device.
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

        {/* Right Side Comments Panel (Phase 1) */}
        {commentsOpen && !presentationMode && pdfDoc && (
          <PdfCommentsPanel
            fileId={tab.fileId}
            fileName={tab.name}
            currentPage={currentPage}
            focusedAnnotationId={focusedCommentId}
            onJumpToPage={jumpToPage}
            onClose={() => setCommentsOpen(false)}
            onToast={pushToast}
          />
        )}

        {/* Right Side Form Designer Panel (Phase 3) */}
        {isEditing && pdfForms.formsDesignerOpen && !presentationMode && pdfDoc && (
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
        )}
        </div>
      </div>

      {/* Subtle Edit-mode Status Hint Strip */}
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
            {annotations.length > 0 ? ` · ${annotations.length} annotation${annotations.length > 1 ? 's' : ''}` : ''}
          </span>
        </div>
      )}

      {/* Distraction-free Presentation Mode Overlay */}
      {presentationMode && pdfDoc && (
        <div
          data-testid="pdf-presentation-overlay"
          className="fixed inset-0 z-50 flex flex-col bg-slate-950"
        >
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
              onClick={() => jumpToPage(currentPage - 1)}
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
              onClick={() => jumpToPage(currentPage + 1)}
              aria-label="Next slide"
              className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-slate-800 disabled:opacity-35"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <span aria-hidden="true" className="mx-1 h-4 w-px bg-slate-700" />
            <button
              type="button"
              onClick={exitPresentationMode}
              aria-label="Exit presentation mode"
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-slate-800 px-2.5 font-semibold text-slate-100 hover:bg-slate-700"
            >
              <X className="h-3.5 w-3.5" />
              Exit
            </button>
          </div>
        </div>
      )}

      {!isEditing && (
        <ViewModeMobileBar
          moduleType="pdf"
          onEdit={onEnterEdit}
          onSearch={() => setSearchOpen((s) => !s)}
          onExport={onExportDevice}
        />
      )}

      {/* Organize Modal */}
      {isEditing && pdfBytes && (
        <PdfOrganizeModal
          open={organizeOpen}
          onClose={() => setOrganizeOpen(false)}
          fileName={tab.name}
          pdfBytes={pdfBytes}
          pdfDoc={pdfDoc}
          initialPage={currentPage}
          vaultPdfFiles={vaultPdfFiles}
          onApplyBytes={(next, summary) => handleApplyNewBytes(next, summary)}
          onCreateNewPdf={async (name, bytes) => {
            await createFileFromBytes(name, 'pdf', bytes, fileRecord?.folderId ?? null, true);
          }}
          onToast={pushToast}
        />
      )}

      {/* Phase 2: Find & Replace Text / Search & Redact Modal */}
      {isEditing && pdfBytes && (
        <PdfFindReplaceRedactModal
          open={findReplaceModal.open}
          initialTab={findReplaceModal.tab}
          fileId={tab.fileId}
          pdfBytes={pdfBytes}
          pdfDoc={pdfDoc}
          activePassword={activePassword}
          pendingRedactions={pendingRedactions}
          onClose={() => setFindReplaceModal((m) => ({...m, open: false}))}
          onJumpToPage={jumpToPage}
          onApplyBytes={(next, summary) => handleApplyNewBytes(next, summary)}
          onToast={pushToast}
        />
      )}

      {/* Forms & Signature Modal */}
      {pdfBytes && (
        <PdfFormsAndSignModal
          open={formsModal.open}
          initialTab={formsModal.tab}
          onClose={() => {
            setFormsModal((m) => ({...m, open: false}));
            pdfForms.setPendingSignFieldId(null);
          }}
          pdfBytes={pdfBytes}
          onApplyBytes={(next, summary) => handleApplyNewBytes(next, summary)}
          onReadySignature={handleReadySignature}
          onToast={pushToast}
          liveFields={pdfForms.fields}
          targetSignatureFieldId={pdfForms.pendingSignFieldId}
          unsignedSignatureFields={pdfForms.unsignedSignatureFields}
          onStampSignatureField={pdfForms.stampSignatureIntoField}
          onOpenFormDesigner={() => {
            if (!isEditing) onEnterEdit();
            pdfForms.setFormsDesignerOpen(true);
            setCommentsOpen(false);
          }}
          onAutoFillForm={pdfForms.handleAutoFill}
          onExportFormData={pdfForms.handleExportFormData}
          onImportFormData={(file) => void pdfForms.handleImportFormData(file)}
        />
      )}

      {/* Security, Convert & OCR Modal */}
      {isEditing && pdfBytes && (
        <PdfSecurityAndConvertModal
          open={securityModal.open}
          initialTab={securityModal.tab}
          onClose={() => setSecurityModal((m) => ({...m, open: false}))}
          fileName={tab.name}
          numPages={numPages}
          pdfBytes={pdfBytes}
          currentPassword={activePassword}
          pendingRedactions={pendingRedactions}
          onApplyBytes={(next, summary, nextPw) => handleApplyNewBytes(next, summary, nextPw)}
          onClearRedactions={() => {
            const store = useEditStore.getState();
            const currentAnns = store.docs[tab.fileId]?.history.present.annotations ?? [];
            store.replaceAnnotations(
              tab.fileId,
              currentAnns.filter((a) => a.tool !== 'redact'),
              false,
            );
          }}
          onCreateNewPdf={async (name, bytes) => {
            await createFileFromBytes(name, 'pdf', bytes, fileRecord?.folderId ?? null, true);
          }}
          onCreateVaultFile={async (name, moduleType, bytes) => {
            await createFileFromBytes(name, moduleType, bytes, fileRecord?.folderId ?? null, true);
          }}
          onToast={pushToast}
        />
      )}

      {/* Phase 4: Compare Two PDFs Modal */}
      {pdfBytes && (
        <PdfCompareModal
          open={compareOpen}
          onClose={() => setCompareOpen(false)}
          fileName={tab.name}
          pdfBytes={pdfBytes}
          vaultPdfFiles={vaultPdfFiles}
          onToast={pushToast}
        />
      )}

      {/* Phase 4: Optimize Presets, PDF/A Check & Accessibility Checker */}
      {pdfBytes && (
        <PdfOptimizeAndAuditModal
          open={optimizeAuditModal.open}
          initialTab={optimizeAuditModal.tab}
          onClose={() => setOptimizeAuditModal((m) => ({...m, open: false}))}
          fileName={tab.name}
          pdfBytes={pdfBytes}
          onApplyBytes={(next, summary) => handleApplyNewBytes(next, summary)}
          onCreateNewPdf={async (name, bytes) => {
            await createFileFromBytes(name, 'pdf', bytes, fileRecord?.folderId ?? null, true);
          }}
          onToast={pushToast}
        />
      )}

      {/* Page Numbers, Header/Footer & Watermark Studio with Live Preview */}
      {isEditing && pdfBytes && (
        <PdfOverlaysModal
          open={overlaysModal.open}
          initialTab={overlaysModal.tab}
          onClose={() => setOverlaysModal((m) => ({...m, open: false}))}
          fileName={tab.name}
          pdfBytes={pdfBytes}
          pdfDoc={pdfDoc}
          numPages={numPages}
          initialPage={currentPage}
          activePassword={activePassword}
          initialWatermark={watermark}
          initialHeaderFooter={headerFooter}
          initialPageNumbers={pageNumbers}
          onApplyBytes={(next, summary) => handleApplyNewBytes(next, summary)}
          onToast={pushToast}
        />
      )}

      {/* Phase 5: First-run dismissible PDF Editor Coach Marks */}
      <PdfCoachMarks visible={isEditing && !presentationMode && Boolean(pdfDoc)} />

      {/* Phase 5: Version Snapshots & Revert to Original Modal */}
      <PdfVersionSnapshotsModal
        open={versionsOpen}
        onClose={() => setVersionsOpen(false)}
        fileName={tab.name}
        snapshots={safetyRecovery.snapshots}
        onRestoreSnapshot={handleRestoreSnapshot}
        onRevertToOriginal={handleRevertToOriginal}
        onCaptureManualSnapshot={async () => {
          if (!pdfBytes) return;
          await safetyRecovery.captureSnapshot('Manual Snapshot', pdfBytes);
          pushToast('Saved PDF version snapshot locally', 'success');
        }}
      />
    </div>
  );
};

export default PdfModule;
