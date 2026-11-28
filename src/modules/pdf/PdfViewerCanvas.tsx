import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import type {PDFDocumentProxy, PDFPageProxy, RenderTask} from 'pdfjs-dist';
import {StickyNote, Trash2} from 'lucide-react';
import type {
  PdfAnnotationItem,
  PdfAnnotationTool,
  PdfHeaderFooterConfig,
  PdfLayoutMode,
  PdfPageNumberConfig,
  PdfPoint,
  PdfWatermarkConfig,
  PdfZoomMode,
} from './pdfTypes';
import {computeOverlayLayoutForPage} from './pdfOverlayLayout';
import {
  MAX_LIVE_CANVASES,
  type PdfPageBaseSize,
  type PdfPageDisplayMetrics,
  type ResolvedPdfLink,
  applySearchHighlightsToTextLayer,
  clampPdfZoom,
  computePageDisplayMetrics,
  computeSafeCanvasRenderParams,
  computeZoomScrollPosition,
  extractBlockedScheme,
  pickCurrentPageFromObservations,
  resolvePdfDestinationToPage,
  sanitizePdfExternalUrl,
  selectBufferedPages,
} from './pdfViewerUtils';

const DEFAULT_BASE_SIZE: PdfPageBaseSize = {width: 595, height: 842, rotate: 0};

interface PdfViewerCanvasProps {
  pdfDoc: PDFDocumentProxy;
  numPages: number;
  pageBaseSizes: PdfPageBaseSize[];
  currentPage: number;
  scrollSignal: number;
  onPageChange: (page: number) => void;
  onNavigateToPage: (page: number) => void;
  onBlockedLink?: (scheme: string) => void;
  onFirstPageRendered?: () => void;
  layoutMode: PdfLayoutMode;
  zoomMode: PdfZoomMode;
  zoom: number;
  onZoomChange?: (nextZoom: number) => void;
  viewRotation: number;
  darkReading: boolean;
  handTool?: boolean;
  presentationMode?: boolean;
  activeTool: PdfAnnotationTool;
  toolColor: string;
  toolOpacity: number;
  toolStrokeWidth: number;
  pendingStampText: string;
  pendingImageDataUrl: string | null;
  onConsumePendingImage: () => void;
  annotations: PdfAnnotationItem[];
  selectedAnnotationId: string | null;
  onSelectAnnotation: (id: string | null) => void;
  onAddAnnotation: (ann: PdfAnnotationItem) => void;
  onDeleteAnnotation: (id: string) => void;
  watermark: PdfWatermarkConfig;
  headerFooter: PdfHeaderFooterConfig;
  pageNumbers: PdfPageNumberConfig;
  searchHighlightPages: Set<number>;
  activeSearchPage: number | null;
  searchQuery?: string;
  searchMatchCase?: boolean;
  activeSearchMatchOnPage?: {pageNumber: number; matchIndexOnPage: number} | null;
  readOnly?: boolean;
}

interface DraftBox {
  pageIndex: number;
  startX: number;
  startY: number;
  currX: number;
  currY: number;
  points: PdfPoint[];
}

interface TextPromptState {
  pageIndex: number;
  x: number;
  y: number;
  tool: 'text' | 'sticky';
  value: string;
}

function makeAnnId(): string {
  return `ann_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

interface RawPdfAnnotation {
  id?: string;
  subtype?: string;
  rect?: number[];
  dest?: unknown;
  url?: string;
  unsafeUrl?: string;
  action?: string;
}

interface RenderedPageLayersProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  metrics: PdfPageDisplayMetrics;
  darkReading: boolean;
  interactiveTextAndLinks: boolean;
  searchQuery: string;
  searchMatchCase: boolean;
  activeMatchIndexOnPage: number | null;
  onNavigateToPage: (page: number) => void;
  onBlockedLink?: (scheme: string) => void;
  onFirstPageRendered?: () => void;
}

/**
 * Mounted ONLY for pages inside the active virtualized buffer (strictly capped at MAX_LIVE_CANVASES).
 * Owns the <canvas>, pdf.js TextLayer (rotation-aware + search highlight marks), and LinkLayer.
 * Immediately cancels in-flight render/text tasks and clears GPU canvas backing store on unmount.
 */
const PdfRenderedPageLayers: React.FC<RenderedPageLayersProps> = React.memo(
  ({
    pdfDoc,
    pageNumber,
    metrics,
    darkReading,
    interactiveTextAndLinks,
    searchQuery,
    searchMatchCase,
    activeMatchIndexOnPage,
    onNavigateToPage,
    onBlockedLink,
    onFirstPageRendered,
  }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const textLayerRef = useRef<HTMLDivElement | null>(null);
    const pageProxyRef = useRef<PDFPageProxy | null>(null);
    const renderTaskRef = useRef<RenderTask | null>(null);
    const textLayerTaskRef = useRef<pdfjsLib.TextLayer | null>(null);
    const onFirstPageRenderedRef = useRef(onFirstPageRendered);
    onFirstPageRenderedRef.current = onFirstPageRendered;
    const [links, setLinks] = useState<ResolvedPdfLink[]>([]);
    const [rendered, setRendered] = useState(false);
    const [textLayerVersion, setTextLayerVersion] = useState(0);

    useEffect(() => {
      let cancelled = false;
      const canvas = canvasRef.current;
      const textLayerDiv = textLayerRef.current;
      setRendered(false);

      const renderAll = async () => {
        try {
          const page = await pdfDoc.getPage(pageNumber);
          if (cancelled) return;
          pageProxyRef.current = page;

          const viewport = page.getViewport({
            scale: metrics.scale,
            rotation: metrics.rotation,
          });

          // 1. Render Canvas with browser/mobile-safe pixel cap
          if (canvas && !cancelled) {
            const ctx = canvas.getContext('2d');
            if (ctx) {
              if (renderTaskRef.current) {
                try {
                  renderTaskRef.current.cancel();
                } catch {
                  // ignore cancellation errors
                }
                renderTaskRef.current = null;
              }

              const isMobile =
                typeof window !== 'undefined' &&
                (window.innerWidth < 768 ||
                  (typeof window.matchMedia === 'function' &&
                    window.matchMedia('(pointer: coarse)').matches));

              const renderParams = computeSafeCanvasRenderParams({
                cssWidth: metrics.cssWidth,
                cssHeight: metrics.cssHeight,
                devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
                isMobile,
              });

              canvas.width = renderParams.pixelWidth;
              canvas.height = renderParams.pixelHeight;
              canvas.style.width = `${metrics.cssWidth}px`;
              canvas.style.height = `${metrics.cssHeight}px`;
              canvas.dataset.outputScale = renderParams.outputScale.toFixed(3);
              canvas.dataset.canvasCapped = renderParams.wasCapped ? 'true' : 'false';

              ctx.save();
              ctx.setTransform(1, 0, 0, 1, 0, 0);
              ctx.fillStyle = '#FFFFFF';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              ctx.restore();

              const transform =
                Math.abs(renderParams.outputScale - 1) > 1e-3
                  ? [renderParams.outputScale, 0, 0, renderParams.outputScale, 0, 0]
                  : undefined;

              const task = page.render({
                canvasContext: ctx,
                viewport,
                canvas,
                transform,
              });
              renderTaskRef.current = task;
              await task.promise;
              renderTaskRef.current = null;
              if (cancelled) return;
              setRendered(true);
              if (pageNumber === 1) {
                onFirstPageRenderedRef.current?.();
              }
            }
          }

          // 2. Render pdf.js v6 TextLayer (handles 0/90/180/270 via setLayerDimensions + data-main-rotation)
          if (textLayerDiv && !cancelled) {
            if (textLayerTaskRef.current) {
              try {
                textLayerTaskRef.current.cancel();
              } catch {
                // ignore
              }
              textLayerTaskRef.current = null;
            }
            const textContent = await page.getTextContent();
            if (cancelled) return;

            textLayerDiv.replaceChildren();
            const textLayer = new pdfjsLib.TextLayer({
              textContentSource: textContent,
              container: textLayerDiv,
              viewport,
            });
            textLayerTaskRef.current = textLayer;
            await textLayer.render();
            textLayerTaskRef.current = null;
            if (cancelled) return;
            setTextLayerVersion((v) => v + 1);
          }

          // 3. Extract & resolve Link annotations (named destinations, explicit destination arrays, safe external URLs)
          const rawAnns = (await page.getAnnotations({intent: 'display'})) as RawPdfAnnotation[];
          if (cancelled) return;

          const resolvedLinks: ResolvedPdfLink[] = [];
          for (let idx = 0; idx < rawAnns.length; idx++) {
            const ann = rawAnns[idx];
            if (ann.subtype !== 'Link' || !Array.isArray(ann.rect) || ann.rect.length < 4) {
              continue;
            }
            const [vx1, vy1] = viewport.convertToViewportPoint(ann.rect[0], ann.rect[1]);
            const [vx2, vy2] = viewport.convertToViewportPoint(ann.rect[2], ann.rect[3]);
            const left = Math.min(vx1, vx2);
            const top = Math.min(vy1, vy2);
            const width = Math.abs(vx2 - vx1);
            const height = Math.abs(vy2 - vy1);
            if (width < 1 || height < 1) continue;

            const linkId = ann.id || `link_${pageNumber}_${idx}`;

            // Block JavaScript actions explicitly
            if (typeof ann.action === 'string' && ann.action.toLowerCase() === 'javascript') {
              resolvedLinks.push({
                id: linkId,
                left,
                top,
                width,
                height,
                kind: 'blocked',
                blockedScheme: 'javascript',
              });
              continue;
            }

            // Internal destination (named string OR explicit destination array)
            if (ann.dest) {
              const targetPage = await resolvePdfDestinationToPage(pdfDoc, ann.dest);
              if (cancelled) return;
              if (targetPage !== null) {
                resolvedLinks.push({
                  id: linkId,
                  left,
                  top,
                  width,
                  height,
                  kind: 'internal',
                  targetPage,
                });
              }
              continue;
            }

            // External URI (strict allowlist: http, https, mailto ONLY)
            const rawUrl = ann.url ?? ann.unsafeUrl;
            if (typeof rawUrl === 'string' && rawUrl.trim()) {
              const safeHref = sanitizePdfExternalUrl(rawUrl);
              if (safeHref) {
                resolvedLinks.push({
                  id: linkId,
                  left,
                  top,
                  width,
                  height,
                  kind: 'external',
                  href: safeHref,
                });
              } else {
                resolvedLinks.push({
                  id: linkId,
                  left,
                  top,
                  width,
                  height,
                  kind: 'blocked',
                  blockedScheme: extractBlockedScheme(rawUrl),
                });
              }
            }
          }

          if (!cancelled) {
            setLinks(resolvedLinks);
          }
        } catch (err) {
          if (err instanceof Error && err.name === 'RenderingCancelledException') {
            return;
          }
        }
      };

      void renderAll();

      return () => {
        cancelled = true;
        if (renderTaskRef.current) {
          try {
            renderTaskRef.current.cancel();
          } catch {
            // ignore
          }
          renderTaskRef.current = null;
        }
        if (textLayerTaskRef.current) {
          try {
            textLayerTaskRef.current.cancel();
          } catch {
            // ignore
          }
          textLayerTaskRef.current = null;
        }
        if (textLayerDiv) {
          textLayerDiv.replaceChildren();
        }
      };
    }, [
      pdfDoc,
      pageNumber,
      metrics.scale,
      metrics.rotation,
      metrics.cssWidth,
      metrics.cssHeight,
    ]);

    // Apply or clear search highlights in the rendered TextLayer without re-rendering canvas
    useEffect(() => {
      const textLayerDiv = textLayerRef.current;
      if (!textLayerDiv || textLayerVersion === 0) return;
      applySearchHighlightsToTextLayer(
        textLayerDiv,
        searchQuery,
        searchMatchCase,
        activeMatchIndexOnPage,
      );
      if (activeMatchIndexOnPage !== null && searchQuery) {
        const activeMark = textLayerDiv.querySelector<HTMLElement>('mark[data-active-match="true"]');
        if (activeMark) {
          activeMark.scrollIntoView({behavior: 'smooth', block: 'nearest', inline: 'nearest'});
        }
      }
    }, [textLayerVersion, searchQuery, searchMatchCase, activeMatchIndexOnPage]);

    // Release GPU canvas backing store and pdf.js page operator caches immediately on buffer eviction
    useEffect(() => {
      const canvas = canvasRef.current;
      return () => {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
        if (pageProxyRef.current) {
          try {
            pageProxyRef.current.cleanup();
          } catch {
            // ignore cleanup errors if document was already destroyed
          }
          pageProxyRef.current = null;
        }
      };
    }, []);

    return (
      <>
        {/* Rendered PDF.js page canvas */}
        <canvas
          ref={canvasRef}
          data-page-canvas={pageNumber}
          data-rendered={rendered ? 'true' : 'false'}
          className="block rounded-md"
          style={darkReading ? {filter: 'invert(0.9) hue-rotate(180deg)'} : undefined}
        />

        {/* Rotation-aware selectable TextLayer (pdf.js v6) */}
        <div
          ref={textLayerRef}
          data-testid={`pdf-text-layer-${pageNumber}`}
          className={`textLayer ${interactiveTextAndLinks ? 'pointer-events-auto' : 'pointer-events-none'}`}
          onPointerDown={(e) => {
            e.currentTarget.classList.add('selecting');
          }}
          onPointerUp={(e) => {
            e.currentTarget.classList.remove('selecting');
          }}
        />

        {/* Resolved Link Annotation Layer (internal destinations + allowlisted external links) */}
        {links.length > 0 && (
          <div
            data-testid={`pdf-link-layer-${pageNumber}`}
            className="pointer-events-none absolute inset-0 z-20"
          >
            {links.map((link) => {
              const boxStyle: React.CSSProperties = {
                left: `${link.left}px`,
                top: `${link.top}px`,
                width: `${link.width}px`,
                height: `${link.height}px`,
              };

              if (link.kind === 'internal' && link.targetPage) {
                return (
                  <button
                    key={link.id}
                    type="button"
                    data-pdf-link-kind="internal"
                    data-target-page={link.targetPage}
                    title={`Go to page ${link.targetPage}`}
                    aria-label={`Jump to page ${link.targetPage}`}
                    style={boxStyle}
                    onClick={(e) => {
                      e.stopPropagation();
                      onNavigateToPage(link.targetPage!);
                    }}
                    className={`absolute rounded-xs transition-colors hover:bg-blue-500/15 hover:ring-1 hover:ring-blue-500/50 focus-visible:outline-2 focus-visible:outline-blue-600 ${
                      interactiveTextAndLinks ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'
                    }`}
                  />
                );
              }

              if (link.kind === 'external' && link.href) {
                return (
                  <a
                    key={link.id}
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-pdf-link-kind="external"
                    title={link.href}
                    aria-label={`Open external link ${link.href}`}
                    style={boxStyle}
                    onClick={(e) => e.stopPropagation()}
                    className={`absolute block rounded-xs transition-colors hover:bg-blue-500/15 hover:ring-1 hover:ring-blue-500/50 focus-visible:outline-2 focus-visible:outline-blue-600 ${
                      interactiveTextAndLinks ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'
                    }`}
                  />
                );
              }

              return (
                <button
                  key={link.id}
                  type="button"
                  data-pdf-link-kind="blocked"
                  data-blocked-scheme={link.blockedScheme ?? 'unknown'}
                  title={`Blocked link (${link.blockedScheme ?? 'unsupported'} scheme)`}
                  aria-label="Blocked unsafe link"
                  style={boxStyle}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onBlockedLink?.(link.blockedScheme ?? 'unknown');
                  }}
                  className={`absolute rounded-xs transition-colors hover:bg-rose-500/15 hover:ring-1 hover:ring-rose-500/40 ${
                    interactiveTextAndLinks ? 'pointer-events-auto cursor-not-allowed' : 'pointer-events-none'
                  }`}
                />
              );
            })}
          </div>
        )}
      </>
    );
  },
);
PdfRenderedPageLayers.displayName = 'PdfRenderedPageLayers';

interface PageSlotProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  totalPages: number;
  metrics: PdfPageDisplayMetrics;
  shouldRender: boolean;
  darkReading: boolean;
  activeTool: PdfAnnotationTool;
  toolColor: string;
  toolOpacity: number;
  toolStrokeWidth: number;
  pendingStampText: string;
  pendingImageDataUrl: string | null;
  onConsumePendingImage: () => void;
  annotations: PdfAnnotationItem[];
  selectedAnnotationId: string | null;
  onSelectAnnotation: (id: string | null) => void;
  onAddAnnotation: (ann: PdfAnnotationItem) => void;
  onDeleteAnnotation: (id: string) => void;
  onOpenTextPrompt: (prompt: TextPromptState) => void;
  onNavigateToPage: (page: number) => void;
  onBlockedLink?: (scheme: string) => void;
  onFirstPageRendered?: () => void;
  watermark: PdfWatermarkConfig;
  headerFooter: PdfHeaderFooterConfig;
  pageNumbers: PdfPageNumberConfig;
  isSearchMatch: boolean;
  isActiveSearchMatch: boolean;
  searchQuery: string;
  searchMatchCase: boolean;
  activeMatchIndexOnPage: number | null;
  handTool: boolean;
  presentationMode: boolean;
  readOnly?: boolean;
  registerPageElement: (pageNum: number, el: HTMLDivElement | null) => void;
}

const PdfPageSlot: React.FC<PageSlotProps> = React.memo(
  ({
    pdfDoc,
    pageNumber,
    totalPages,
    metrics,
    shouldRender,
    darkReading,
    activeTool,
    toolColor,
    toolOpacity,
    toolStrokeWidth,
    pendingStampText,
    pendingImageDataUrl,
    onConsumePendingImage,
    annotations,
    selectedAnnotationId,
    onSelectAnnotation,
    onAddAnnotation,
    onDeleteAnnotation,
    onOpenTextPrompt,
    onNavigateToPage,
    onBlockedLink,
    onFirstPageRendered,
    watermark,
    headerFooter,
    pageNumbers,
    isSearchMatch,
    isActiveSearchMatch,
    searchQuery,
    searchMatchCase,
    activeMatchIndexOnPage,
    handTool,
    presentationMode,
    readOnly = false,
    registerPageElement,
  }) => {
    const overlayRef = useRef<HTMLDivElement | null>(null);
    const [draft, setDraft] = useState<DraftBox | null>(null);

    const setRefs = useCallback(
      (el: HTMLDivElement | null) => {
        registerPageElement(pageNumber, el);
      },
      [pageNumber, registerPageElement],
    );

    const isDrawingMode = !readOnly && !handTool && activeTool !== 'select';
    const interactiveTextAndLinks = !isDrawingMode && !handTool;

    const getRelativeCoords = (clientX: number, clientY: number): PdfPoint => {
      const rect = overlayRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) return {x: 0.5, y: 0.5};
      const x = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const y = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
      return {x, y};
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (readOnly) return;
      if (activeTool === 'select') {
        if (e.target === overlayRef.current) {
          onSelectAnnotation(null);
        }
        return;
      }

      e.preventDefault();
      const pt = getRelativeCoords(e.clientX, e.clientY);
      const pageIndex = pageNumber - 1;

      if (activeTool === 'text' || activeTool === 'sticky') {
        onOpenTextPrompt({
          pageIndex,
          x: pt.x,
          y: pt.y,
          tool: activeTool,
          value: '',
        });
        return;
      }

      if (activeTool === 'stamp') {
        onAddAnnotation({
          id: makeAnnId(),
          pageIndex,
          tool: 'stamp',
          x: Math.min(0.72, pt.x),
          y: Math.min(0.88, pt.y),
          width: 0.24,
          height: 0.06,
          color: toolColor,
          opacity: 0.9,
          strokeWidth: 2,
          text: pendingStampText || 'APPROVED',
        });
        return;
      }

      if ((activeTool === 'image' || activeTool === 'signature') && pendingImageDataUrl) {
        onAddAnnotation({
          id: makeAnnId(),
          pageIndex,
          tool: activeTool,
          x: Math.min(0.65, pt.x),
          y: Math.min(0.82, pt.y),
          width: activeTool === 'signature' ? 0.28 : 0.3,
          height: activeTool === 'signature' ? 0.1 : 0.18,
          color: toolColor,
          opacity: 1,
          strokeWidth: 1,
          imageDataUrl: pendingImageDataUrl,
        });
        onConsumePendingImage();
        return;
      }

      e.currentTarget.setPointerCapture(e.pointerId);
      setDraft({
        pageIndex,
        startX: pt.x,
        startY: pt.y,
        currX: pt.x,
        currY: pt.y,
        points: [pt],
      });
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (readOnly || !draft) return;
      const pt = getRelativeCoords(e.clientX, e.clientY);
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              currX: pt.x,
              currY: pt.y,
              points: activeTool === 'freehand' ? [...prev.points, pt] : prev.points,
            }
          : null,
      );
    };

    const handlePointerUp = () => {
      if (readOnly || !draft || activeTool === 'select') return;
      const x = Math.min(draft.startX, draft.currX);
      const y = Math.min(draft.startY, draft.currY);
      const width = Math.abs(draft.currX - draft.startX);
      const height = Math.abs(draft.currY - draft.startY);

      if (activeTool === 'freehand') {
        if (draft.points.length > 1) {
          const xs = draft.points.map((p) => p.x);
          const ys = draft.points.map((p) => p.y);
          onAddAnnotation({
            id: makeAnnId(),
            pageIndex: draft.pageIndex,
            tool: 'freehand',
            x: Math.min(...xs),
            y: Math.min(...ys),
            width: Math.max(0.02, Math.max(...xs) - Math.min(...xs)),
            height: Math.max(0.02, Math.max(...ys) - Math.min(...ys)),
            color: toolColor,
            opacity: toolOpacity,
            strokeWidth: toolStrokeWidth,
            points: draft.points,
          });
        }
        setDraft(null);
        return;
      }

      if (activeTool === 'arrow') {
        if (Math.hypot(draft.currX - draft.startX, draft.currY - draft.startY) > 0.015) {
          onAddAnnotation({
            id: makeAnnId(),
            pageIndex: draft.pageIndex,
            tool: 'arrow',
            x: draft.startX,
            y: draft.startY,
            width: draft.currX - draft.startX,
            height: draft.currY - draft.startY,
            color: toolColor,
            opacity: toolOpacity,
            strokeWidth: toolStrokeWidth,
          });
        }
        setDraft(null);
        return;
      }

      if (
        activeTool === 'highlight' ||
        activeTool === 'underline' ||
        activeTool === 'strikethrough' ||
        activeTool === 'rect' ||
        activeTool === 'ellipse' ||
        activeTool === 'redact'
      ) {
        if (width > 0.01 || height > 0.01) {
          onAddAnnotation({
            id: makeAnnId(),
            pageIndex: draft.pageIndex,
            tool: activeTool,
            x,
            y,
            width: Math.max(0.02, width),
            height: Math.max(0.018, height),
            color: activeTool === 'redact' ? '#000000' : toolColor,
            opacity:
              activeTool === 'highlight'
                ? Math.min(0.45, toolOpacity)
                : activeTool === 'redact'
                  ? 1
                  : toolOpacity,
            strokeWidth: toolStrokeWidth,
          });
        }
      }

      setDraft(null);
    };

    const pageAnns = useMemo(
      () => annotations.filter((a) => a.pageIndex === pageNumber - 1),
      [annotations, pageNumber],
    );

    const previewScale = metrics.cssWidth / 595;
    const liveOverlayLayout = useMemo(() => {
      if (!shouldRender) return null;
      if (!watermark.enabled && !headerFooter.enabled && !pageNumbers.enabled) {
        return null;
      }
      const baseHeightPt =
        metrics.cssWidth > 0 ? (metrics.cssHeight / metrics.cssWidth) * 595 : 842;
      return computeOverlayLayoutForPage({
        pageIndex: pageNumber - 1,
        totalPages,
        pageWidth: 595,
        pageHeight: baseHeightPt,
        watermark,
        headerFooter,
        pageNumbers,
      });
    }, [
      shouldRender,
      watermark,
      headerFooter,
      pageNumbers,
      pageNumber,
      totalPages,
      metrics.cssWidth,
      metrics.cssHeight,
    ]);

    const sheetStyle = useMemo(
      () =>
        ({
          width: `${metrics.cssWidth}px`,
          height: `${metrics.cssHeight}px`,
          '--total-scale-factor': String(metrics.scale),
        }) as React.CSSProperties,
      [metrics.cssWidth, metrics.cssHeight, metrics.scale],
    );

    return (
      <div
        ref={setRefs}
        data-page-number={pageNumber}
        data-testid={`pdf-page-wrapper-${pageNumber}`}
        data-page-rendered={shouldRender ? 'true' : 'false'}
        className="mx-auto flex shrink-0 flex-col items-center gap-2"
      >
        <div
          className={`esz-pdf-page relative overflow-hidden rounded-md bg-white shadow-md ring-1 transition-shadow ${
            isDrawingMode ? 'select-none' : ''
          } ${
            isActiveSearchMatch
              ? 'ring-2 ring-amber-500'
              : isSearchMatch
                ? 'ring-2 ring-blue-500/70'
                : 'ring-slate-300 dark:ring-slate-700'
          }`}
          style={sheetStyle}
        >
          {shouldRender ? (
            <PdfRenderedPageLayers
              pdfDoc={pdfDoc}
              pageNumber={pageNumber}
              metrics={metrics}
              darkReading={darkReading}
              interactiveTextAndLinks={interactiveTextAndLinks}
              searchQuery={searchQuery}
              searchMatchCase={searchMatchCase}
              activeMatchIndexOnPage={activeMatchIndexOnPage}
              onNavigateToPage={onNavigateToPage}
              onBlockedLink={onBlockedLink}
              onFirstPageRendered={onFirstPageRendered}
            />
          ) : (
            <div
              aria-hidden="true"
              className="flex h-full w-full items-center justify-center bg-white text-xs font-medium tabular-nums text-slate-300"
            >
              Page {pageNumber}
            </div>
          )}

          {/* Live Watermark, Header/Footer, and Page Number Overlay Preview */}
          {liveOverlayLayout?.watermarkItem && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
            >
              <span
                className="absolute whitespace-nowrap font-bold uppercase tracking-wider select-none"
                style={{
                  left: `${liveOverlayLayout.watermarkItem.centerX * previewScale}px`,
                  top: `${liveOverlayLayout.watermarkItem.previewTopY * previewScale}px`,
                  color: liveOverlayLayout.watermarkItem.color,
                  opacity: liveOverlayLayout.watermarkItem.opacity,
                  fontSize: `${Math.max(10, Math.round(liveOverlayLayout.watermarkItem.fontSize * previewScale))}px`,
                  transform: `translate(-50%, -50%) rotate(${-liveOverlayLayout.watermarkItem.rotationDeg}deg)`,
                  lineHeight: 1,
                }}
              >
                {liveOverlayLayout.watermarkItem.text}
              </span>
            </div>
          )}

          {liveOverlayLayout &&
            [...liveOverlayLayout.headerItems, ...liveOverlayLayout.footerItems].map((item, idx) => (
              <div
                key={`draft_hf_${idx}`}
                aria-hidden="true"
                className="pointer-events-none absolute z-20 whitespace-nowrap text-slate-600 select-none"
                style={{
                  left: `${item.x * previewScale}px`,
                  top: `${item.topY * previewScale}px`,
                  fontSize: `${Math.max(8, item.fontSize * previewScale)}px`,
                  lineHeight: 1.1,
                }}
              >
                {item.text}
              </div>
            ))}

          {liveOverlayLayout?.pageNumberItem && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute z-20 whitespace-nowrap font-medium text-slate-700 select-none"
              style={{
                left: `${liveOverlayLayout.pageNumberItem.x * previewScale}px`,
                top: `${liveOverlayLayout.pageNumberItem.topY * previewScale}px`,
                fontSize: `${Math.max(8, liveOverlayLayout.pageNumberItem.fontSize * previewScale)}px`,
                lineHeight: 1.1,
              }}
            >
              {liveOverlayLayout.pageNumberItem.text}
            </div>
          )}

          {/* Interactive Annotation Surface (passes through pointer events in View / Select mode so text & links work) */}
          {(shouldRender || pageAnns.length > 0) && (
            <div
              ref={overlayRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={() => setDraft(null)}
              className={`absolute inset-0 z-30 ${
                isDrawingMode
                  ? 'pointer-events-auto cursor-crosshair touch-none'
                  : 'pointer-events-none'
              }`}
            >
              {(pageAnns.length > 0 || (draft && draft.pageIndex === pageNumber - 1)) && (
                <svg
                  className="pointer-events-none absolute inset-0 h-full w-full"
                  viewBox={`0 0 ${metrics.cssWidth} ${metrics.cssHeight}`}
                >
                  {pageAnns.map((ann) => {
                    const px = ann.x * metrics.cssWidth;
                    const py = ann.y * metrics.cssHeight;
                    const pw = ann.width * metrics.cssWidth;
                    const ph = ann.height * metrics.cssHeight;

                    if (ann.tool === 'highlight') {
                      return (
                        <rect
                          key={ann.id}
                          x={px}
                          y={py}
                          width={pw}
                          height={ph}
                          fill={ann.color}
                          fillOpacity={ann.opacity ?? 0.35}
                          rx={2}
                        />
                      );
                    }
                    if (ann.tool === 'underline') {
                      return (
                        <line
                          key={ann.id}
                          x1={px}
                          y1={py + ph}
                          x2={px + pw}
                          y2={py + ph}
                          stroke={ann.color}
                          strokeWidth={Math.max(2, ann.strokeWidth)}
                        />
                      );
                    }
                    if (ann.tool === 'strikethrough') {
                      return (
                        <line
                          key={ann.id}
                          x1={px}
                          y1={py + ph / 2}
                          x2={px + pw}
                          y2={py + ph / 2}
                          stroke={ann.color}
                          strokeWidth={Math.max(2, ann.strokeWidth)}
                        />
                      );
                    }
                    if (ann.tool === 'rect') {
                      return (
                        <rect
                          key={ann.id}
                          x={px}
                          y={py}
                          width={pw}
                          height={ph}
                          fill="none"
                          stroke={ann.color}
                          strokeWidth={Math.max(2, ann.strokeWidth)}
                        />
                      );
                    }
                    if (ann.tool === 'ellipse') {
                      return (
                        <ellipse
                          key={ann.id}
                          cx={px + pw / 2}
                          cy={py + ph / 2}
                          rx={Math.max(2, pw / 2)}
                          ry={Math.max(2, ph / 2)}
                          fill="none"
                          stroke={ann.color}
                          strokeWidth={Math.max(2, ann.strokeWidth)}
                        />
                      );
                    }
                    if (ann.tool === 'arrow') {
                      const x1 = ann.x * metrics.cssWidth;
                      const y1 = ann.y * metrics.cssHeight;
                      const x2 = (ann.x + ann.width) * metrics.cssWidth;
                      const y2 = (ann.y + ann.height) * metrics.cssHeight;
                      const angle = Math.atan2(y2 - y1, x2 - x1);
                      const head = 10;
                      return (
                        <g key={ann.id}>
                          <line
                            x1={x1}
                            y1={y1}
                            x2={x2}
                            y2={y2}
                            stroke={ann.color}
                            strokeWidth={Math.max(2, ann.strokeWidth)}
                          />
                          <polygon
                            points={`${x2},${y2} ${x2 - head * Math.cos(angle - Math.PI / 6)},${y2 - head * Math.sin(angle - Math.PI / 6)} ${x2 - head * Math.cos(angle + Math.PI / 6)},${y2 - head * Math.sin(angle + Math.PI / 6)}`}
                            fill={ann.color}
                          />
                        </g>
                      );
                    }
                    if (ann.tool === 'freehand' && ann.points && ann.points.length > 1) {
                      const d = ann.points
                        .map(
                          (p, idx) =>
                            `${idx === 0 ? 'M' : 'L'} ${p.x * metrics.cssWidth} ${p.y * metrics.cssHeight}`,
                        )
                        .join(' ');
                      return (
                        <path
                          key={ann.id}
                          d={d}
                          fill="none"
                          stroke={ann.color}
                          strokeWidth={Math.max(2, ann.strokeWidth)}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeOpacity={ann.opacity}
                        />
                      );
                    }
                    if (ann.tool === 'redact') {
                      return (
                        <rect
                          key={ann.id}
                          x={px}
                          y={py}
                          width={pw}
                          height={ph}
                          fill="#000000"
                          fillOpacity={0.92}
                          stroke="#EF4444"
                          strokeWidth={1}
                          strokeDasharray="4 2"
                        />
                      );
                    }
                    return null;
                  })}

                  {/* Active Draft Shape Preview */}
                  {draft && draft.pageIndex === pageNumber - 1 && (
                    <>
                      {activeTool === 'freehand' && draft.points.length > 1 && (
                        <path
                          d={draft.points
                            .map(
                              (p, idx) =>
                                `${idx === 0 ? 'M' : 'L'} ${p.x * metrics.cssWidth} ${p.y * metrics.cssHeight}`,
                            )
                            .join(' ')}
                          fill="none"
                          stroke={toolColor}
                          strokeWidth={Math.max(2, toolStrokeWidth)}
                          strokeLinecap="round"
                        />
                      )}
                      {activeTool === 'arrow' && (
                        <line
                          x1={draft.startX * metrics.cssWidth}
                          y1={draft.startY * metrics.cssHeight}
                          x2={draft.currX * metrics.cssWidth}
                          y2={draft.currY * metrics.cssHeight}
                          stroke={toolColor}
                          strokeWidth={Math.max(2, toolStrokeWidth)}
                        />
                      )}
                      {(activeTool === 'highlight' ||
                        activeTool === 'underline' ||
                        activeTool === 'strikethrough' ||
                        activeTool === 'rect' ||
                        activeTool === 'ellipse' ||
                        activeTool === 'redact') && (
                        <rect
                          x={Math.min(draft.startX, draft.currX) * metrics.cssWidth}
                          y={Math.min(draft.startY, draft.currY) * metrics.cssHeight}
                          width={Math.abs(draft.currX - draft.startX) * metrics.cssWidth}
                          height={Math.abs(draft.currY - draft.startY) * metrics.cssHeight}
                          fill={activeTool === 'redact' ? '#000000' : toolColor}
                          fillOpacity={activeTool === 'redact' ? 0.75 : 0.25}
                          stroke={activeTool === 'redact' ? '#EF4444' : toolColor}
                          strokeWidth={1.5}
                          strokeDasharray="4 2"
                        />
                      )}
                    </>
                  )}
                </svg>
              )}

              {/* HTML Annotation Items */}
              {pageAnns.map((ann) => {
                const isSelected = ann.id === selectedAnnotationId;
                const left = `${ann.x * 100}%`;
                const top = `${ann.y * 100}%`;
                const width = `${Math.max(4, ann.width * 100)}%`;
                const height = `${Math.max(3, ann.height * 100)}%`;

                return (
                  <div
                    key={ann.id}
                    onClick={(e) => {
                      if (readOnly) return;
                      e.stopPropagation();
                      onSelectAnnotation(ann.id);
                    }}
                    style={{
                      left:
                        ann.tool === 'arrow' && ann.width < 0
                          ? `${(ann.x + ann.width) * 100}%`
                          : left,
                      top:
                        ann.tool === 'arrow' && ann.height < 0
                          ? `${(ann.y + ann.height) * 100}%`
                          : top,
                      width:
                        ann.tool === 'arrow'
                          ? `${Math.max(4, Math.abs(ann.width) * 100)}%`
                          : width,
                      height:
                        ann.tool === 'arrow'
                          ? `${Math.max(3, Math.abs(ann.height) * 100)}%`
                          : height,
                    }}
                    className={`absolute ${
                      !readOnly && activeTool === 'select'
                        ? 'pointer-events-auto cursor-pointer'
                        : 'pointer-events-none'
                    } ${isSelected && !readOnly ? 'ring-2 ring-blue-600 ring-offset-1' : ''}`}
                  >
                    {ann.tool === 'text' && (
                      <div
                        className="px-1 text-xs font-medium leading-snug break-words"
                        style={{color: ann.color}}
                      >
                        {ann.text}
                      </div>
                    )}

                    {ann.tool === 'sticky' && (
                      <div className="flex min-w-[140px] max-w-[200px] items-start gap-1.5 rounded-lg border border-amber-400 bg-amber-100/95 p-2 text-[11px] text-slate-900 shadow-sm">
                        <StickyNote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
                        <span className="break-words">{ann.text}</span>
                      </div>
                    )}

                    {ann.tool === 'stamp' && (
                      <div
                        className="flex h-full w-full items-center justify-center rounded border-2 px-2 text-xs font-bold uppercase tracking-wider"
                        style={{borderColor: ann.color, color: ann.color}}
                      >
                        {ann.text}
                      </div>
                    )}

                    {(ann.tool === 'image' || ann.tool === 'signature') && ann.imageDataUrl && (
                      <img
                        src={ann.imageDataUrl}
                        alt={ann.tool === 'signature' ? 'PDF signature' : 'Embedded image'}
                        className="h-full w-full object-contain"
                      />
                    )}

                    {isSelected && !readOnly && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteAnnotation(ann.id);
                        }}
                        aria-label="Delete selected annotation"
                        className="absolute -right-3 -top-3 flex h-7 w-7 items-center justify-center rounded-full bg-rose-600 text-white shadow hover:bg-rose-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Per-page number badge placed cleanly outside the PDF canvas sheet */}
        {!presentationMode && (
          <div
            data-testid="pdf-page-badge"
            data-page-badge={pageNumber}
            className="inline-flex items-center rounded-md border border-slate-300/80 bg-white/95 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-slate-600 shadow-2xs dark:border-slate-700 dark:bg-slate-900/90 dark:text-slate-300"
          >
            Page {pageNumber} of {totalPages}
          </div>
        )}
      </div>
    );
  },
);
PdfPageSlot.displayName = 'PdfPageSlot';

export const PdfViewerCanvas: React.FC<PdfViewerCanvasProps> = ({
  pdfDoc,
  numPages,
  pageBaseSizes,
  currentPage,
  scrollSignal,
  onPageChange,
  onNavigateToPage,
  onBlockedLink,
  onFirstPageRendered,
  layoutMode,
  zoomMode,
  zoom,
  onZoomChange,
  viewRotation,
  darkReading,
  handTool = false,
  presentationMode = false,
  activeTool,
  toolColor,
  toolOpacity,
  toolStrokeWidth,
  pendingStampText,
  pendingImageDataUrl,
  onConsumePendingImage,
  annotations,
  selectedAnnotationId,
  onSelectAnnotation,
  onAddAnnotation,
  onDeleteAnnotation,
  watermark,
  headerFooter,
  pageNumbers,
  searchHighlightPages,
  activeSearchPage,
  searchQuery = '',
  searchMatchCase = false,
  activeSearchMatchOnPage = null,
  readOnly = false,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const observerRef = useRef<IntersectionObserver | null>(null);
  const intersectingPagesRef = useRef<Set<number>>(new Set());

  const [containerSize, setContainerSize] = useState({width: 820, height: 680});
  const [textPrompt, setTextPrompt] = useState<TextPromptState | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [renderedPages, setRenderedPages] = useState<number[]>(() =>
    selectBufferedPages({
      layoutMode,
      numPages,
      anchorPage: currentPage,
      visiblePages: [currentPage],
      maxLiveCanvases: MAX_LIVE_CANVASES,
    }),
  );

  const suppressObserverRef = useRef(false);
  const currentPageRef = useRef(currentPage);
  currentPageRef.current = currentPage;
  const lastHandledScrollSignalRef = useRef(scrollSignal);
  const onZoomChangeRef = useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;

  const panStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startScrollLeft: number;
    startScrollTop: number;
  } | null>(null);

  const pendingZoomAnchorRef = useRef<{
    prevScrollLeft: number;
    prevScrollTop: number;
    prevScale: number;
    focalOffsetX: number;
    focalOffsetY: number;
  } | null>(null);
  const prevEffectiveScaleRef = useRef<number | null>(null);

  useEffect(() => {
    if (readOnly) {
      setTextPrompt(null);
    }
  }, [readOnly]);

  // Measure scroll container via ResizeObserver
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const updateSize = () => {
      const nextW = el.clientWidth || 820;
      const nextH = el.clientHeight || 680;
      setContainerSize((prev) =>
        prev.width === nextW && prev.height === nextH ? prev : {width: nextW, height: nextH},
      );
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Precompute exact reserved CSS dimensions for all pages upfront so scrollbar & Page X of Y stay exact
  const pageMetricsList = useMemo<PdfPageDisplayMetrics[]>(() => {
    const list: PdfPageDisplayMetrics[] = new Array(numPages);
    for (let i = 0; i < numPages; i++) {
      const baseSize = pageBaseSizes[i] ?? pageBaseSizes[0] ?? DEFAULT_BASE_SIZE;
      list[i] = computePageDisplayMetrics({
        baseSize,
        viewRotation,
        containerWidth: containerSize.width,
        containerHeight: containerSize.height,
        layoutMode,
        zoomMode,
        zoom,
      });
    }
    return list;
  }, [numPages, pageBaseSizes, viewRotation, containerSize.width, containerSize.height, layoutMode, zoomMode, zoom]);

  const pageMetricsRef = useRef(pageMetricsList);
  pageMetricsRef.current = pageMetricsList;

  const currentEffectiveScale =
    pageMetricsList[Math.max(0, Math.min(numPages - 1, currentPage - 1))]?.scale ?? zoom;

  // Preserve scroll focal point cleanly after Ctrl+Wheel, 2-finger pinch, or toolbar zoom changes
  useLayoutEffect(() => {
    const root = scrollContainerRef.current;
    const prevScale = prevEffectiveScaleRef.current;
    prevEffectiveScaleRef.current = currentEffectiveScale;

    if (!root || prevScale === null || Math.abs(currentEffectiveScale - prevScale) < 1e-4) {
      pendingZoomAnchorRef.current = null;
      return;
    }

    const anchor = pendingZoomAnchorRef.current;
    pendingZoomAnchorRef.current = null;

    const nextPos = computeZoomScrollPosition({
      prevScrollLeft: anchor ? anchor.prevScrollLeft : root.scrollLeft,
      prevScrollTop: anchor ? anchor.prevScrollTop : root.scrollTop,
      prevScale: anchor ? anchor.prevScale : prevScale,
      nextScale: currentEffectiveScale,
      focalOffsetX: anchor ? anchor.focalOffsetX : root.clientWidth / 2,
      focalOffsetY: anchor ? anchor.focalOffsetY : root.clientHeight / 2,
    });

    root.scrollLeft = nextPos.scrollLeft;
    root.scrollTop = nextPos.scrollTop;
  }, [currentEffectiveScale, zoom, zoomMode]);

  // Native Ctrl+Wheel (desktop & trackpad pinch) and 2-finger Touch Pinch zoom keeping scroll position
  useEffect(() => {
    const root = scrollContainerRef.current;
    if (!root || presentationMode) return;

    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      if (!onZoomChangeRef.current) return;
      e.preventDefault();

      const anchorIdx = Math.max(0, Math.min(pageMetricsRef.current.length - 1, currentPageRef.current - 1));
      const prevScale = pageMetricsRef.current[anchorIdx]?.scale ?? 1;
      const clampedDelta = Math.max(-120, Math.min(120, e.deltaY));
      const factor = Math.exp(-clampedDelta * 0.0025);
      const nextScale = clampPdfZoom(prevScale * factor);
      if (Math.abs(nextScale - prevScale) < 0.002) return;

      const rect = root.getBoundingClientRect();
      pendingZoomAnchorRef.current = {
        prevScrollLeft: root.scrollLeft,
        prevScrollTop: root.scrollTop,
        prevScale,
        focalOffsetX: e.clientX - rect.left,
        focalOffsetY: e.clientY - rect.top,
      };
      onZoomChangeRef.current(nextScale);
    };

    let pinchStart: {
      distance: number;
      startScale: number;
    } | null = null;

    const getTouchDistance = (t1: Touch, t2: Touch) =>
      Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2 && onZoomChangeRef.current) {
        const dist = getTouchDistance(e.touches[0], e.touches[1]);
        if (dist > 10) {
          const anchorIdx = Math.max(
            0,
            Math.min(pageMetricsRef.current.length - 1, currentPageRef.current - 1),
          );
          pinchStart = {
            distance: dist,
            startScale: pageMetricsRef.current[anchorIdx]?.scale ?? 1,
          };
        }
      } else {
        pinchStart = null;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !pinchStart || !onZoomChangeRef.current) return;
      e.preventDefault();
      const currDist = getTouchDistance(e.touches[0], e.touches[1]);
      if (currDist <= 10) return;

      const anchorIdx = Math.max(
        0,
        Math.min(pageMetricsRef.current.length - 1, currentPageRef.current - 1),
      );
      const prevScale = pageMetricsRef.current[anchorIdx]?.scale ?? pinchStart.startScale;
      const nextScale = clampPdfZoom(pinchStart.startScale * (currDist / pinchStart.distance));
      if (Math.abs(nextScale - prevScale) < 0.01) return;

      const rect = root.getBoundingClientRect();
      const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;

      pendingZoomAnchorRef.current = {
        prevScrollLeft: root.scrollLeft,
        prevScrollTop: root.scrollTop,
        prevScale,
        focalOffsetX: midX - rect.left,
        focalOffsetY: midY - rect.top,
      };
      onZoomChangeRef.current(nextScale);
    };

    const clearPinch = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchStart = null;
      }
    };

    root.addEventListener('wheel', handleWheel, {passive: false});
    root.addEventListener('touchstart', handleTouchStart, {passive: true});
    root.addEventListener('touchmove', handleTouchMove, {passive: false});
    root.addEventListener('touchend', clearPinch, {passive: true});
    root.addEventListener('touchcancel', clearPinch, {passive: true});

    return () => {
      root.removeEventListener('wheel', handleWheel);
      root.removeEventListener('touchstart', handleTouchStart);
      root.removeEventListener('touchmove', handleTouchMove);
      root.removeEventListener('touchend', clearPinch);
      root.removeEventListener('touchcancel', clearPinch);
    };
  }, [presentationMode]);

  // Hand tool (pan-by-drag) pointer handlers
  const handlePanPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!handTool || e.button !== 0) return;
    const root = scrollContainerRef.current;
    if (!root) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic pointer events without capture support
    }
    panStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startScrollLeft: root.scrollLeft,
      startScrollTop: root.scrollTop,
    };
    setIsPanning(true);
  };

  const handlePanPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pan = panStateRef.current;
    if (!pan || !handTool) return;
    const root = scrollContainerRef.current;
    if (!root) return;
    root.scrollLeft = pan.startScrollLeft - (e.clientX - pan.startX);
    root.scrollTop = pan.startScrollTop - (e.clientY - pan.startY);
  };

  const handlePanPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const pan = panStateRef.current;
    if (!pan) return;
    panStateRef.current = null;
    setIsPanning(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const syncBufferAndCurrentPage = useCallback(
    (forceAnchor?: number) => {
      const root = scrollContainerRef.current;
      if (layoutMode !== 'continuous') {
        const next = selectBufferedPages({
          layoutMode,
          numPages,
          anchorPage: forceAnchor ?? currentPageRef.current,
          visiblePages: [],
          maxLiveCanvases: MAX_LIVE_CANVASES,
        });
        setRenderedPages((prev) =>
          prev.length === next.length && prev.every((p, idx) => p === next[idx]) ? prev : next,
        );
        return;
      }

      const rootRect = root?.getBoundingClientRect();
      const observations = new Map<
        number,
        {ratio: number; top: number; bottom: number; height: number}
      >();
      const trulyVisible: number[] = [];

      if (rootRect && rootRect.height > 0) {
        intersectingPagesRef.current.forEach((pageNum) => {
          const el = pageElementsRef.current.get(pageNum);
          if (!el) return;
          const rect = el.getBoundingClientRect();
          const visTop = Math.max(rect.top, rootRect.top);
          const visBottom = Math.min(rect.bottom, rootRect.bottom);
          const visH = Math.max(0, visBottom - visTop);
          const ratio = rect.height > 0 ? visH / rect.height : 0;
          if (ratio > 0) {
            trulyVisible.push(pageNum);
            observations.set(pageNum, {
              ratio,
              top: rect.top,
              bottom: rect.bottom,
              height: rect.height,
            });
          }
        });
      }

      let anchor = forceAnchor ?? currentPageRef.current;
      if (!suppressObserverRef.current && root && rootRect && observations.size > 0 && forceAnchor === undefined) {
        const atBottom =
          root.scrollHeight > root.clientHeight + 24 &&
          root.scrollTop + root.clientHeight >= root.scrollHeight - 16;
        const detected =
          atBottom && observations.has(numPages)
            ? numPages
            : pickCurrentPageFromObservations(observations, rootRect.top, rootRect.height);
        if (detected !== null) {
          anchor = detected;
          if (detected !== currentPageRef.current) {
            currentPageRef.current = detected;
            onPageChange(detected);
          }
        }
      }

      const nextBuffer = selectBufferedPages({
        layoutMode: 'continuous',
        numPages,
        anchorPage: anchor,
        visiblePages: trulyVisible.length > 0 ? trulyVisible : Array.from(intersectingPagesRef.current),
        maxLiveCanvases: MAX_LIVE_CANVASES,
      });

      setRenderedPages((prev) =>
        prev.length === nextBuffer.length && prev.every((p, idx) => p === nextBuffer[idx])
          ? prev
          : nextBuffer,
      );
    },
    [layoutMode, numPages, onPageChange],
  );

  // Unified IntersectionObserver: tracks BOTH visible current page and active virtualized render buffer
  useEffect(() => {
    intersectingPagesRef.current.clear();

    if (layoutMode !== 'continuous') {
      syncBufferAndCurrentPage(currentPageRef.current);
      return;
    }

    const root = scrollContainerRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') {
      syncBufferAndCurrentPage(currentPageRef.current);
      return;
    }

    let rafId: number | null = null;
    const scheduleSync = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        syncBufferAndCurrentPage();
      });
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const pageAttr = (entry.target as HTMLElement).dataset.pageNumber;
          const pageNum = pageAttr ? Number.parseInt(pageAttr, 10) : NaN;
          if (!Number.isFinite(pageNum)) continue;
          if (entry.isIntersecting) {
            intersectingPagesRef.current.add(pageNum);
          } else {
            intersectingPagesRef.current.delete(pageNum);
          }
        }
        scheduleSync();
      },
      {
        root,
        rootMargin: '420px 0px 420px 0px',
        threshold: [0, 0.1, 0.25, 0.5, 0.75, 1],
      },
    );

    observerRef.current = observer;
    pageElementsRef.current.forEach((el) => observer.observe(el));

    // Also update focal page smoothly while scrolling within intersecting pages (O(intersecting), never O(200))
    const onScroll = () => scheduleSync();
    root.addEventListener('scroll', onScroll, {passive: true});
    scheduleSync();

    return () => {
      observer.disconnect();
      observerRef.current = null;
      root.removeEventListener('scroll', onScroll);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [layoutMode, numPages, syncBufferAndCurrentPage]);

  const registerPageElement = useCallback((pageNum: number, el: HTMLDivElement | null) => {
    const prev = pageElementsRef.current.get(pageNum);
    if (prev && prev !== el && observerRef.current) {
      observerRef.current.unobserve(prev);
    }
    if (el) {
      pageElementsRef.current.set(pageNum, el);
      observerRef.current?.observe(el);
    } else {
      pageElementsRef.current.delete(pageNum);
      intersectingPagesRef.current.delete(pageNum);
    }
  }, []);

  // Re-sync rendered pages when currentPage changes in single / two-page mode
  useEffect(() => {
    if (layoutMode !== 'continuous') {
      syncBufferAndCurrentPage(currentPage);
    }
  }, [layoutMode, currentPage, numPages, syncBufferAndCurrentPage]);

  // Programmatic jump via scrollSignal (bookmark, internal link, Next/Prev, search jump, page input)
  useEffect(() => {
    if (scrollSignal === lastHandledScrollSignalRef.current) return;
    lastHandledScrollSignalRef.current = scrollSignal;

    if (layoutMode !== 'continuous') {
      syncBufferAndCurrentPage(currentPage);
      return;
    }

    const root = scrollContainerRef.current;
    const el = pageElementsRef.current.get(currentPage);
    if (!el || !root) {
      syncBufferAndCurrentPage(currentPage);
      return;
    }

    const rootRect = root.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const isLongJump = Math.abs(elRect.top - rootRect.top) > Math.max(400, root.clientHeight * 1.5);

    // Immediately evict stale intersecting pages and prioritize rendering around destination
    if (isLongJump) {
      intersectingPagesRef.current.clear();
    }
    syncBufferAndCurrentPage(currentPage);

    suppressObserverRef.current = true;
    el.scrollIntoView({behavior: isLongJump ? 'auto' : 'smooth', block: 'start'});
    const timer = window.setTimeout(
      () => {
        suppressObserverRef.current = false;
        syncBufferAndCurrentPage(currentPage);
      },
      isLongJump ? 120 : 420,
    );
    return () => window.clearTimeout(timer);
  }, [scrollSignal, layoutMode, currentPage, syncBufferAndCurrentPage]);

  const renderedPageSet = useMemo(() => new Set(renderedPages), [renderedPages]);

  const displayedSlots = useMemo(() => {
    if (layoutMode === 'continuous') {
      return Array.from({length: numPages}, (_, i) => i + 1);
    }
    if (layoutMode === 'two-page') {
      const left = currentPage % 2 === 1 ? currentPage : Math.max(1, currentPage - 1);
      return left + 1 <= numPages ? [left, left + 1] : [left];
    }
    return [Math.min(numPages, Math.max(1, currentPage))];
  }, [layoutMode, numPages, currentPage]);

  const handleConfirmTextPrompt = (e: React.FormEvent) => {
    e.preventDefault();
    if (!textPrompt || !textPrompt.value.trim()) {
      setTextPrompt(null);
      return;
    }
    onAddAnnotation({
      id: makeAnnId(),
      pageIndex: textPrompt.pageIndex,
      tool: textPrompt.tool,
      x: Math.min(0.8, textPrompt.x),
      y: Math.min(0.88, textPrompt.y),
      width: textPrompt.tool === 'sticky' ? 0.24 : 0.28,
      height: textPrompt.tool === 'sticky' ? 0.1 : 0.05,
      color: textPrompt.tool === 'sticky' ? '#B45309' : toolColor,
      opacity: 1,
      strokeWidth: 1,
      text: textPrompt.value.trim(),
    });
    setTextPrompt(null);
  };

  return (
    <div
      className={`relative flex-1 overflow-hidden ${
        presentationMode ? 'bg-slate-950' : 'bg-slate-200/75 dark:bg-slate-950'
      }`}
    >
      <div
        ref={scrollContainerRef}
        data-testid="pdf-scroll-container"
        data-live-canvas-cap={MAX_LIVE_CANVASES}
        data-hand-tool={handTool ? 'true' : 'false'}
        onPointerDown={handlePanPointerDown}
        onPointerMove={handlePanPointerMove}
        onPointerUp={handlePanPointerEnd}
        onPointerCancel={handlePanPointerEnd}
        className={`h-full w-full overflow-auto ${
          presentationMode ? 'flex items-center justify-center p-4' : 'px-4 py-6 pb-14 sm:px-6'
        } ${handTool ? (isPanning ? 'cursor-grabbing select-none' : 'cursor-grab select-none') : ''}`}
      >
        <div
          className={
            layoutMode === 'two-page'
              ? 'mx-auto flex flex-col items-center justify-center gap-6 lg:flex-row lg:items-start'
              : 'mx-auto flex flex-col items-center gap-7'
          }
        >
          {displayedSlots.map((pageNumber) => (
            <PdfPageSlot
              key={pageNumber}
              pdfDoc={pdfDoc}
              pageNumber={pageNumber}
              totalPages={numPages}
              metrics={pageMetricsList[pageNumber - 1] ?? {
                rotation: 0,
                scale: 1,
                cssWidth: 595,
                cssHeight: 842,
              }}
              shouldRender={renderedPageSet.has(pageNumber)}
              darkReading={darkReading}
              activeTool={activeTool}
              toolColor={toolColor}
              toolOpacity={toolOpacity}
              toolStrokeWidth={toolStrokeWidth}
              pendingStampText={pendingStampText}
              pendingImageDataUrl={pendingImageDataUrl}
              onConsumePendingImage={onConsumePendingImage}
              annotations={annotations}
              selectedAnnotationId={selectedAnnotationId}
              onSelectAnnotation={onSelectAnnotation}
              onAddAnnotation={onAddAnnotation}
              onDeleteAnnotation={onDeleteAnnotation}
              onOpenTextPrompt={setTextPrompt}
              onNavigateToPage={onNavigateToPage}
              onBlockedLink={onBlockedLink}
              onFirstPageRendered={onFirstPageRendered}
              watermark={watermark}
              headerFooter={headerFooter}
              pageNumbers={pageNumbers}
              isSearchMatch={searchHighlightPages.has(pageNumber)}
              isActiveSearchMatch={activeSearchPage === pageNumber}
              searchQuery={searchQuery}
              searchMatchCase={searchMatchCase}
              activeMatchIndexOnPage={
                activeSearchMatchOnPage && activeSearchMatchOnPage.pageNumber === pageNumber
                  ? activeSearchMatchOnPage.matchIndexOnPage
                  : null
              }
              handTool={handTool}
              presentationMode={presentationMode}
              readOnly={readOnly}
              registerPageElement={registerPageElement}
            />
          ))}
        </div>
      </div>

      {/* Scroll-following floating Page X of Y indicator */}
      {numPages > 0 && !presentationMode && (
        <div
          data-testid="pdf-page-indicator"
          aria-live="polite"
          className="pointer-events-none absolute bottom-3 right-4 z-10 rounded-lg border border-slate-300/90 bg-slate-900/85 px-3 py-1.5 text-xs font-semibold tabular-nums text-white shadow-md backdrop-blur-xs dark:border-slate-700 dark:bg-slate-800/90"
        >
          Page {currentPage} of {numPages}
        </div>
      )}

      {/* Inline Text / Sticky Note Entry Modal */}
      {textPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
          <form
            onSubmit={handleConfirmTextPrompt}
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {textPrompt.tool === 'sticky' ? 'Add Sticky Note' : 'Add Text Annotation'}
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Page {textPrompt.pageIndex + 1} (stored on-device)
            </p>
            <textarea
              autoFocus
              rows={3}
              value={textPrompt.value}
              onChange={(e) => setTextPrompt({...textPrompt, value: e.target.value})}
              placeholder={
                textPrompt.tool === 'sticky'
                  ? 'Write your review note...'
                  : 'Enter text to place on page...'
              }
              className="mt-3 w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setTextPrompt(null)}
                className="min-h-[40px] rounded-xl border border-slate-200 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 dark:bg-blue-600"
              >
                Place on Page
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
