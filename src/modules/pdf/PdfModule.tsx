import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Download,
  Eye,
  EyeOff,
  FileImage,
  FileText,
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
  RotateCw,
  Save,
  ScanText,
  ScrollText,
  Search,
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
import {PDF_TOOL_HINTS} from './pdfEditStrings';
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
const MAX_THUMBNAIL_CACHE = 36;
const THUMB_MAX_WIDTH = 120;
const THUMB_MAX_HEIGHT = 152;
const DEFAULT_THUMB_BASE: PdfPageBaseSize = {width: 595, height: 842, rotate: 0};

/**
 * Virtualized thumbnail sidebar that renders ONLY visible thumbnails sequentially
 * through a single detached offscreen canvas into an LRU cache of JPEG data URLs.
 * Keeps DOM <canvas> count at 0 for the sidebar so live canvases stay strictly <= 7.
 */
const VirtualizedSidebarThumbnails: React.FC<{
  pdfDoc: PDFDocumentProxy;
  numPages: number;
  pageBaseSizes: PdfPageBaseSize[];
  currentPage: number;
  viewRotation: number;
  enabled: boolean;
  scrollRootRef: React.RefObject<HTMLDivElement | null>;
  onSelectPage: (page: number) => void;
}> = React.memo(
  ({
    pdfDoc,
    numPages,
    pageBaseSizes,
    currentPage,
    viewRotation,
    enabled,
    scrollRootRef,
    onSelectPage,
  }) => {
    const [thumbUrls, setThumbUrls] = useState<Record<number, string>>({});
    const [visiblePages, setVisiblePages] = useState<number[]>([]);
    const cacheRef = useRef<Map<number, string>>(new Map());
    const itemRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
    const observerRef = useRef<IntersectionObserver | null>(null);
    const visibleSetRef = useRef<Set<number>>(new Set());

    // Reset cache when document or rotation changes
    useEffect(() => {
      cacheRef.current.clear();
      setThumbUrls({});
    }, [pdfDoc, viewRotation]);

    // Observe only thumbnail cards intersecting the sidebar viewport (+200px margin)
    useEffect(() => {
      const root = scrollRootRef.current;
      visibleSetRef.current.clear();
      if (!root || typeof IntersectionObserver === 'undefined') {
        const initial = Array.from({length: Math.min(numPages, 8)}, (_, i) => i + 1);
        setVisiblePages(initial);
        return;
      }

      const observer = new IntersectionObserver(
        (entries) => {
          let changed = false;
          for (const entry of entries) {
            const attr = (entry.target as HTMLElement).dataset.thumbPage;
            const p = attr ? Number.parseInt(attr, 10) : NaN;
            if (!Number.isFinite(p)) continue;
            if (entry.isIntersecting) {
              if (!visibleSetRef.current.has(p)) {
                visibleSetRef.current.add(p);
                changed = true;
              }
            } else if (visibleSetRef.current.delete(p)) {
              changed = true;
            }
          }
          if (changed) {
            setVisiblePages(Array.from(visibleSetRef.current).sort((a, b) => a - b));
          }
        },
        {root, rootMargin: '200px 0px 200px 0px', threshold: 0.01},
      );

      observerRef.current = observer;
      itemRefs.current.forEach((el) => observer.observe(el));

      return () => {
        observer.disconnect();
        observerRef.current = null;
      };
    }, [numPages, scrollRootRef]);

    const registerThumbRef = useCallback((pageNum: number, el: HTMLButtonElement | null) => {
      const prev = itemRefs.current.get(pageNum);
      if (prev && prev !== el && observerRef.current) {
        observerRef.current.unobserve(prev);
      }
      if (el) {
        itemRefs.current.set(pageNum, el);
        observerRef.current?.observe(el);
      } else {
        itemRefs.current.delete(pageNum);
        visibleSetRef.current.delete(pageNum);
      }
    }, []);

    // Render missing visible thumbnails one-at-a-time on a single detached offscreen canvas
    useEffect(() => {
      if (!enabled || visiblePages.length === 0) return;
      const missing = visiblePages.filter((p) => !cacheRef.current.has(p));
      if (missing.length === 0) return;

      let cancelled = false;
      let activeTask: {cancel: () => void} | null = null;
      const offscreen = document.createElement('canvas');

      const runQueue = async () => {
        for (const p of missing) {
          if (cancelled) break;
          if (cacheRef.current.has(p)) continue;
          try {
            const page = await pdfDoc.getPage(p);
            if (cancelled) break;
            const effectiveRot = normalizeRotation((page.rotate || 0) + viewRotation);
            const unscaled = page.getViewport({scale: 1, rotation: effectiveRot});
            const scale = Math.min(
              THUMB_MAX_WIDTH / Math.max(1, unscaled.width),
              THUMB_MAX_HEIGHT / Math.max(1, unscaled.height),
            );
            const viewport = page.getViewport({scale, rotation: effectiveRot});
            offscreen.width = Math.max(1, Math.floor(viewport.width));
            offscreen.height = Math.max(1, Math.floor(viewport.height));
            const ctx = offscreen.getContext('2d');
            if (!ctx) continue;
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, offscreen.width, offscreen.height);

            const task = page.render({canvasContext: ctx, viewport, canvas: offscreen});
            activeTask = task;
            await task.promise;
            activeTask = null;
            if (cancelled) break;

            const dataUrl = offscreen.toDataURL('image/jpeg', 0.72);
            offscreen.width = 0;
            offscreen.height = 0;

            cacheRef.current.set(p, dataUrl);
            while (cacheRef.current.size > MAX_THUMBNAIL_CACHE) {
              const oldestKey = cacheRef.current.keys().next().value;
              if (oldestKey === undefined) break;
              cacheRef.current.delete(oldestKey);
            }
            setThumbUrls(Object.fromEntries(cacheRef.current));
          } catch {
            // Ignore aborted thumbnail render
          }
        }
      };

      const timer = window.setTimeout(() => {
        void runQueue();
      }, 40);

      return () => {
        cancelled = true;
        window.clearTimeout(timer);
        if (activeTask) {
          try {
            activeTask.cancel();
          } catch {
            // ignore
          }
        }
        offscreen.width = 0;
        offscreen.height = 0;
      };
    }, [enabled, pdfDoc, viewRotation, visiblePages]);

    return (
      <div className="space-y-2.5" data-testid="pdf-sidebar-thumbnails">
        {Array.from({length: numPages}, (_, i) => i + 1).map((p) => {
          const base = pageBaseSizes[p - 1] ?? pageBaseSizes[0] ?? DEFAULT_THUMB_BASE;
          const rot = normalizeRotation(base.rotate + viewRotation);
          const rotW = rot % 180 === 0 ? base.width : base.height;
          const rotH = rot % 180 === 0 ? base.height : base.width;
          const scale = Math.min(THUMB_MAX_WIDTH / rotW, THUMB_MAX_HEIGHT / rotH);
          const boxW = Math.max(24, Math.floor(rotW * scale));
          const boxH = Math.max(24, Math.floor(rotH * scale));
          const thumbSrc = thumbUrls[p];

          return (
            <button
              key={p}
              ref={(el) => registerThumbRef(p, el)}
              data-thumb-page={p}
              type="button"
              onClick={() => onSelectPage(p)}
              className={`flex w-full flex-col items-center rounded-xl border p-2 transition-colors ${
                currentPage === p
                  ? 'border-blue-600 bg-blue-50 dark:border-blue-500 dark:bg-blue-950/40'
                  : 'border-slate-200 bg-white hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800'
              }`}
            >
              <div
                style={{width: `${boxW}px`, height: `${boxH}px`}}
                className="flex items-center justify-center overflow-hidden rounded border border-slate-200 bg-white dark:border-slate-700"
              >
                {thumbSrc ? (
                  <img
                    src={thumbSrc}
                    alt={`Page ${p} thumbnail`}
                    className="h-full w-full object-contain"
                    draggable={false}
                  />
                ) : (
                  <span className="text-[10px] font-medium tabular-nums text-slate-300">{p}</span>
                )}
              </div>
              <span className="mt-1.5 text-[11px] font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                Page {p}
              </span>
            </button>
          );
        })}
      </div>
    );
  },
);
VirtualizedSidebarThumbnails.displayName = 'VirtualizedSidebarThumbnails';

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

  // Sidebar (Thumbnails / Outline)
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [sidebarTab, setSidebarTab] = useState<'thumbnails' | 'outline'>('thumbnails');
  const [outline, setOutline] = useState<PdfOutlineItem[]>([]);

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
      const overlaysActive =
        state.watermark.enabled || state.headerFooter.enabled || state.pageNumbers.enabled;
      const bakeableAnns = currentAnns.filter((a) => a.tool !== 'redact');
      const remainingRedacts = currentAnns.filter((a) => a.tool === 'redact');
      const needsRewrite = Boolean(docEdit?.dirty) || overlaysActive || saveMode === 'flattened';

      let outputBytes = state.pdfBytes;
      if (needsRewrite) {
        try {
          if (activePassword) {
            if (!silent) {
              pushToast('Remove password protection first to save annotations into this PDF.', 'warning');
            }
          } else {
            outputBytes = await savePdfHybrid(state.pdfBytes, bakeableAnns, {
              mode: saveMode,
              watermark: state.watermark,
              headerFooter: state.headerFooter,
              pageNumbers: state.pageNumbers,
            });
            setPdfBytes(outputBytes);
            if (saveMode === 'flattened') {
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
        pushToast(
          saveMode === 'flattened'
            ? 'Saved flattened PDF locally'
            : 'Saved editable PDF annotations locally',
          'success',
        );
      }
    },
    [mode, tab.fileId, tab.name, numPages, activePassword, saveTabBlob, pushToast],
  );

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
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Could not generate flattened PDF copy.',
        'error',
      );
    }
  }, [activePassword, tab.fileId, tab.name, fileRecord?.folderId, createFileFromBytes, pushToast]);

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
      pushSnapshot();
      if (nextPassword !== undefined || summary.toLowerCase().includes('remove')) {
        setActivePassword(nextPassword);
      }
      setPdfBytes(nextBytes);
      pushToast(summary, 'success');
    },
    [pushSnapshot, pushToast, mode],
  );

  const handleUndo = useCallback(() => {
    if (mode !== 'edit') return;
    const store = useEditStore.getState();
    if (store.canUndoDoc(tab.fileId)) {
      store.undo(tab.fileId);
      markTabDirty(tab.fileId, true);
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
  }, [mode, past, pdfBytes, markTabDirty, tab.fileId]);

  const handleRedo = useCallback(() => {
    if (mode !== 'edit') return;
    const store = useEditStore.getState();
    if (store.canRedoDoc(tab.fileId)) {
      store.redo(tab.fileId);
      markTabDirty(tab.fileId, true);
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
  }, [mode, future, pdfBytes, markTabDirty, tab.fileId]);

  const jumpToPage = useCallback(
    (pageNum: number) => {
      const clamped = Math.min(Math.max(1, numPages), Math.max(1, pageNum));
      setCurrentPage(clamped);
      setScrollSignal((s) => s + 1);
    },
    [numPages],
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
  ]);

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
            onClick={() => setFormsModal({open: true, tab: 'signature'})}
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <PenTool className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Sign
          </button>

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
            onClick={() => setSecurityModal({open: true, tab: 'ocr'})}
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <ScanText className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            OCR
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
              onClick={() => setSecurityModal({open: true, tab: 'security'})}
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

      {/* Contextual Floating Property Bar (Phase 0/1) */}
      <PdfPropertyBar fileId={tab.fileId} pageCount={numPages || 1} onToast={pushToast} />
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
              }}
              onOpenSignaturePad={() => setFormsModal({open: true, tab: 'signature'})}
              onToast={pushToast}
            />
          </div>
        )}
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Left Sidebar: Thumbnails & Outline (overlay on <lg viewports so mobile canvas stays full width) */}
        {sidebarOpen && pdfDoc && (
          <aside className="absolute inset-y-0 left-0 z-20 flex w-48 shrink-0 flex-col border-r border-slate-200 bg-white shadow-xl lg:static lg:shadow-none dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-1 border-b border-slate-200 p-1.5 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setSidebarTab('thumbnails')}
                className={`flex-1 rounded-lg py-1.5 text-xs font-semibold ${
                  sidebarTab === 'thumbnails'
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                Pages
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab('outline')}
                className={`flex-1 rounded-lg py-1.5 text-xs font-semibold ${
                  sidebarTab === 'outline'
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                Outline
              </button>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                aria-label="Close pages sidebar"
                className="flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 lg:hidden dark:hover:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div ref={sidebarScrollRef} className="flex-1 overflow-y-auto p-2.5">
              {sidebarTab === 'thumbnails' ? (
                <VirtualizedSidebarThumbnails
                  pdfDoc={pdfDoc}
                  numPages={numPages}
                  pageBaseSizes={pageBaseSizes}
                  currentPage={currentPage}
                  viewRotation={viewRotation}
                  enabled={firstPageRendered}
                  scrollRootRef={sidebarScrollRef}
                  onSelectPage={jumpToPage}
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
          vaultPdfFiles={vaultPdfFiles}
          onApplyBytes={(next, summary) => handleApplyNewBytes(next, summary)}
          onCreateNewPdf={async (name, bytes) => {
            await createFileFromBytes(name, 'pdf', bytes, fileRecord?.folderId ?? null, true);
          }}
          onToast={pushToast}
        />
      )}

      {/* Forms & Signature Modal */}
      {isEditing && pdfBytes && (
        <PdfFormsAndSignModal
          open={formsModal.open}
          initialTab={formsModal.tab}
          onClose={() => setFormsModal((m) => ({...m, open: false}))}
          pdfBytes={pdfBytes}
          onApplyBytes={(next, summary) => handleApplyNewBytes(next, summary)}
          onReadySignature={handleReadySignature}
          onToast={pushToast}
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
    </div>
  );
};

export default PdfModule;
