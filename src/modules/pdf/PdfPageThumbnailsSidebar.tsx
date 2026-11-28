import React, {useCallback, useEffect, useRef, useState} from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import {
  Check,
  Copy,
  FilePlus,
  GripVertical,
  Scissors,
  Trash2,
} from 'lucide-react';
import {
  extractPdfPagesBytes,
  reorderAndTransformPdfBytes,
} from './pdfPure';
import {duplicatePagesBytes} from './pdfPageOps';
import {type PdfPageBaseSize, normalizeRotation} from './pdfViewerUtils';

const MAX_THUMBNAIL_CACHE = 36;
const THUMB_MAX_WIDTH = 120;
const THUMB_MAX_HEIGHT = 152;
const DEFAULT_THUMB_BASE: PdfPageBaseSize = {width: 595, height: 842, rotate: 0};

export interface PdfPageThumbnailsSidebarProps {
  pdfDoc: PDFDocumentProxy;
  pdfBytes: Uint8Array | null;
  fileName: string;
  numPages: number;
  pageBaseSizes: PdfPageBaseSize[];
  currentPage: number;
  viewRotation: number;
  enabled: boolean;
  isEditing: boolean;
  scrollRootRef: React.RefObject<HTMLDivElement | null>;
  onSelectPage: (page: number) => void;
  onApplyBytes: (nextBytes: Uint8Array, summary: string) => void;
  onCreateNewPdf: (name: string, bytes: Uint8Array) => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

/**
 * Virtualized thumbnail sidebar that renders ONLY visible thumbnails sequentially
 * through a single detached offscreen canvas into an LRU cache of JPEG data URLs.
 * Keeps DOM <canvas> count at 0 for the sidebar so live canvases stay strictly <= 7.
 *
 * In Edit mode, supports drag-and-drop thumbnail reorder, multi-select checkboxes,
 * insert blank page, duplicate, extract, and delete (with inline confirm + undo).
 */
export const PdfPageThumbnailsSidebar: React.FC<PdfPageThumbnailsSidebarProps> = React.memo(
  ({
    pdfDoc,
    pdfBytes,
    fileName,
    numPages,
    pageBaseSizes,
    currentPage,
    viewRotation,
    enabled,
    isEditing,
    scrollRootRef,
    onSelectPage,
    onApplyBytes,
    onCreateNewPdf,
    onToast,
  }) => {
    const [thumbUrls, setThumbUrls] = useState<Record<number, string>>({});
    const [visiblePages, setVisiblePages] = useState<number[]>([]);
    const [selectedPages, setSelectedPages] = useState<number[]>([]);
    const [dragSourcePage, setDragSourcePage] = useState<number | null>(null);
    const [dragOverPage, setDragOverPage] = useState<number | null>(null);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [busy, setBusy] = useState(false);

    const cacheRef = useRef<Map<number, string>>(new Map());
    const itemRefs = useRef<Map<number, HTMLDivElement>>(new Map());
    const observerRef = useRef<IntersectionObserver | null>(null);
    const visibleSetRef = useRef<Set<number>>(new Set());

    // Reset cache & selection when document or rotation changes
    useEffect(() => {
      cacheRef.current.clear();
      setThumbUrls({});
      setSelectedPages([]);
      setConfirmDelete(false);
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

    const registerThumbRef = useCallback((pageNum: number, el: HTMLDivElement | null) => {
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

    const togglePageSelect = (pageNum: number) => {
      setConfirmDelete(false);
      setSelectedPages((prev) =>
        prev.includes(pageNum)
          ? prev.filter((p) => p !== pageNum)
          : [...prev, pageNum].sort((a, b) => a - b),
      );
    };

    const effectiveTargets = (): number[] => {
      if (selectedPages.length > 0) return selectedPages;
      return currentPage >= 1 && currentPage <= numPages ? [currentPage] : [];
    };

    const handleDropReorder = async (fromPage: number, toPage: number) => {
      if (!isEditing || !pdfBytes || fromPage === toPage || busy) return;
      const fromIdx = fromPage - 1;
      const toIdx = toPage - 1;
      if (fromIdx < 0 || fromIdx >= numPages || toIdx < 0 || toIdx >= numPages) return;

      setBusy(true);
      try {
        const order = Array.from({length: numPages}, (_, i) => i);
        const [moved] = order.splice(fromIdx, 1);
        order.splice(toIdx, 0, moved);
        const nextBytes = await reorderAndTransformPdfBytes(
          pdfBytes,
          order.map((sourceIndex) => ({sourceIndex, extraRotationDeg: 0})),
        );
        onApplyBytes(nextBytes, `Moved page ${fromPage} to position ${toPage}`);
        onSelectPage(toPage);
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Could not reorder pages.', 'error');
      } finally {
        setBusy(false);
      }
    };

    const handleInsertBlank = async () => {
      if (!pdfBytes || busy) return;
      setBusy(true);
      try {
        const targets = effectiveTargets();
        const insertAfterIdx = targets.length > 0 ? targets[targets.length - 1] - 1 : numPages - 1;
        const specs: Array<{sourceIndex: number | 'blank-a4' | 'blank-letter'; extraRotationDeg: number}> = [];
        for (let i = 0; i < numPages; i++) {
          specs.push({sourceIndex: i, extraRotationDeg: 0});
          if (i === insertAfterIdx) {
            specs.push({sourceIndex: 'blank-a4', extraRotationDeg: 0});
          }
        }
        const nextBytes = await reorderAndTransformPdfBytes(pdfBytes, specs);
        onApplyBytes(nextBytes, `Inserted blank page after page ${insertAfterIdx + 1}`);
        onSelectPage(insertAfterIdx + 2);
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Could not insert blank page.', 'error');
      } finally {
        setBusy(false);
      }
    };

    const handleDuplicate = async () => {
      if (!pdfBytes || busy) return;
      const targets = effectiveTargets();
      if (targets.length === 0) return;
      setBusy(true);
      try {
        const nextBytes = await duplicatePagesBytes(
          pdfBytes,
          targets.map((p) => p - 1),
        );
        onApplyBytes(
          nextBytes,
          `Duplicated ${targets.length} page${targets.length > 1 ? 's' : ''}`,
        );
        setSelectedPages([]);
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Could not duplicate pages.', 'error');
      } finally {
        setBusy(false);
      }
    };

    const handleExtract = async () => {
      if (!pdfBytes || busy) return;
      const targets = effectiveTargets();
      if (targets.length === 0) return;
      setBusy(true);
      try {
        const extracted = await extractPdfPagesBytes(
          pdfBytes,
          targets.map((p) => p - 1),
        );
        const base = fileName.replace(/\.pdf$/i, '');
        await onCreateNewPdf(`${base} (Extracted).pdf`, extracted);
        onToast(`Extracted ${targets.length} page${targets.length > 1 ? 's' : ''} into vault`, 'success');
        setSelectedPages([]);
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Could not extract pages.', 'error');
      } finally {
        setBusy(false);
      }
    };

    const handleConfirmDelete = async () => {
      if (!pdfBytes || busy) return;
      const targets = effectiveTargets();
      if (targets.length === 0) return;
      if (targets.length >= numPages) {
        onToast('A PDF must keep at least 1 page.', 'warning');
        setConfirmDelete(false);
        return;
      }
      setBusy(true);
      try {
        const deleteSet = new Set(targets.map((p) => p - 1));
        const remaining = Array.from({length: numPages}, (_, i) => i).filter(
          (idx) => !deleteSet.has(idx),
        );
        const nextBytes = await reorderAndTransformPdfBytes(
          pdfBytes,
          remaining.map((sourceIndex) => ({sourceIndex, extraRotationDeg: 0})),
        );
        onApplyBytes(
          nextBytes,
          `Deleted ${targets.length} page${targets.length > 1 ? 's' : ''} (Ctrl+Z to undo)`,
        );
        setSelectedPages([]);
        setConfirmDelete(false);
        onSelectPage(Math.min(currentPage, remaining.length));
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Could not delete pages.', 'error');
      } finally {
        setBusy(false);
      }
    };

    const targetCount = effectiveTargets().length;

    return (
      <div className="space-y-2.5" data-testid="pdf-sidebar-thumbnails">
        {/* Edit-mode quick page actions bar */}
        {isEditing && pdfBytes && (
          <div
            data-testid="pdf-sidebar-page-actions"
            className="sticky top-0 z-10 space-y-1.5 rounded-xl border border-slate-200 bg-slate-50/95 p-2 backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900/95"
          >
            <div className="flex items-center justify-between text-[10px] font-semibold text-slate-500 dark:text-slate-400">
              <span>
                {selectedPages.length > 0
                  ? `${selectedPages.length} selected`
                  : `Page ${currentPage} active`}
              </span>
              {selectedPages.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPages([]);
                    setConfirmDelete(false);
                  }}
                  className="text-blue-600 hover:underline dark:text-blue-400"
                >
                  Clear
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleInsertBlank()}
                title="Insert blank A4 page after active/selected page"
                className="inline-flex h-7 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-1.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <FilePlus className="h-3 w-3" /> + Blank
              </button>
              <button
                type="button"
                disabled={busy || targetCount === 0}
                onClick={() => void handleDuplicate()}
                title="Duplicate selected or active page"
                className="inline-flex h-7 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-1.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Copy className="h-3 w-3" /> Duplicate
              </button>
              <button
                type="button"
                disabled={busy || targetCount === 0}
                onClick={() => void handleExtract()}
                title="Extract selected or active page(s) to a new PDF"
                className="inline-flex h-7 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-1.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Scissors className="h-3 w-3" /> Extract
              </button>
              {!confirmDelete ? (
                <button
                  type="button"
                  disabled={busy || targetCount === 0 || numPages <= 1}
                  onClick={() => setConfirmDelete(true)}
                  title="Delete selected or active page(s)"
                  className="inline-flex h-7 items-center justify-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-1.5 text-[10px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
                >
                  <Trash2 className="h-3 w-3" /> Delete
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConfirmDelete()}
                  className="inline-flex h-7 items-center justify-center gap-1 rounded-lg bg-rose-600 px-1.5 text-[10px] font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  Confirm ({targetCount})
                </button>
              )}
            </div>
            <p className="text-[10px] text-slate-400 dark:text-slate-500">
              Drag thumbnails to reorder
            </p>
          </div>
        )}

        {Array.from({length: numPages}, (_, i) => i + 1).map((p) => {
          const base = pageBaseSizes[p - 1] ?? pageBaseSizes[0] ?? DEFAULT_THUMB_BASE;
          const rot = normalizeRotation(base.rotate + viewRotation);
          const rotW = rot % 180 === 0 ? base.width : base.height;
          const rotH = rot % 180 === 0 ? base.height : base.width;
          const scale = Math.min(THUMB_MAX_WIDTH / rotW, THUMB_MAX_HEIGHT / rotH);
          const boxW = Math.max(24, Math.floor(rotW * scale));
          const boxH = Math.max(24, Math.floor(rotH * scale));
          const thumbSrc = thumbUrls[p];
          const isChecked = selectedPages.includes(p);
          const isDropTarget = dragOverPage === p && dragSourcePage !== null && dragSourcePage !== p;

          return (
            <div
              key={p}
              ref={(el) => registerThumbRef(p, el)}
              data-thumb-page={p}
              draggable={isEditing && Boolean(pdfBytes)}
              onDragStart={() => {
                if (!isEditing) return;
                setDragSourcePage(p);
              }}
              onDragOver={(e) => {
                if (!isEditing || dragSourcePage === null) return;
                e.preventDefault();
                if (dragOverPage !== p) setDragOverPage(p);
              }}
              onDragLeave={() => {
                if (dragOverPage === p) setDragOverPage(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragSourcePage !== null && dragSourcePage !== p) {
                  void handleDropReorder(dragSourcePage, p);
                }
                setDragSourcePage(null);
                setDragOverPage(null);
              }}
              onDragEnd={() => {
                setDragSourcePage(null);
                setDragOverPage(null);
              }}
              className={`relative flex w-full flex-col items-center rounded-xl border p-2 transition-colors ${
                isDropTarget
                  ? 'border-blue-500 bg-blue-100/70 ring-2 ring-blue-400/60 dark:bg-blue-950/60'
                  : currentPage === p
                    ? 'border-blue-600 bg-blue-50 dark:border-blue-500 dark:bg-blue-950/40'
                    : isChecked
                      ? 'border-blue-400 bg-blue-50/50 dark:border-blue-700 dark:bg-blue-950/20'
                      : 'border-slate-200 bg-white hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800'
              }`}
            >
              {isEditing && (
                <div className="mb-1 flex w-full items-center justify-between">
                  <button
                    type="button"
                    aria-label={`Select page ${p}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePageSelect(p);
                    }}
                    className={`flex h-4 w-4 items-center justify-center rounded border text-[9px] ${
                      isChecked
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-950'
                    }`}
                  >
                    {isChecked && <Check className="h-2.5 w-2.5" />}
                  </button>
                  <GripVertical className="h-3.5 w-3.5 cursor-grab text-slate-400" />
                </div>
              )}

              <button
                type="button"
                onClick={() => onSelectPage(p)}
                className="flex w-full flex-col items-center"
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
                    <span className="text-[10px] font-medium tabular-nums text-slate-300">
                      {p}
                    </span>
                  )}
                </div>
                <span className="mt-1.5 text-[11px] font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                  Page {p}
                </span>
              </button>
            </div>
          );
        })}
      </div>
    );
  },
);
PdfPageThumbnailsSidebar.displayName = 'PdfPageThumbnailsSidebar';
