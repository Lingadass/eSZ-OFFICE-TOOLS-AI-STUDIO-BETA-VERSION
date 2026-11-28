import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import type {PDFDocumentProxy, PDFPageProxy, RenderTask} from 'pdfjs-dist';
import type {
  PdfHeaderFooterConfig,
  PdfLayoutMode,
  PdfPageNumberConfig,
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
import {PdfEditLayer} from './PdfEditLayer';
import {PdfFormOverlayLayer} from './PdfFormOverlayLayer';
import {useEditStore} from './useEditStore';
import type {PdfFormFieldInfo, PdfNormalizedBox} from './pdfTypes';

export interface PdfViewerFormOverlayProps {
  fields: PdfFormFieldInfo[];
  highlightFields: boolean;
  designerActive: boolean;
  selectedFieldId: string | null;
  validationErrors: Map<string, string>;
  onSelectField: (fieldId: string | null) => void;
  onChangeValue: (fieldId: string, value: string | boolean) => void;
  onUpdateRect: (fieldId: string, rect: PdfNormalizedBox) => void;
  onClickSignatureField: (field: PdfFormFieldInfo) => void;
  onTabNavigate: (fieldId: string, backwards: boolean) => void;
}

const DEFAULT_BASE_SIZE: PdfPageBaseSize = {width: 595, height: 842, rotate: 0};

interface PdfViewerCanvasProps {
  fileId: string;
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
  watermark: PdfWatermarkConfig;
  headerFooter: PdfHeaderFooterConfig;
  pageNumbers: PdfPageNumberConfig;
  searchHighlightPages: Set<number>;
  activeSearchPage: number | null;
  searchQuery?: string;
  searchMatchCase?: boolean;
  activeSearchMatchOnPage?: {pageNumber: number; matchIndexOnPage: number} | null;
  readOnly?: boolean;
  onOpenComments?: (annotationId?: string) => void;
  onToast?: (message: string, variant?: 'success' | 'error' | 'info') => void;
  formOverlay?: PdfViewerFormOverlayProps;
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
  interactiveLinks: boolean;
  hideNonFormAnnotations: boolean;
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
    interactiveLinks,
    hideNonFormAnnotations,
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
                annotationMode: hideNonFormAnnotations
                  ? pdfjsLib.AnnotationMode.ENABLE_FORMS
                  : pdfjsLib.AnnotationMode.ENABLE,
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
      hideNonFormAnnotations,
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
                      interactiveLinks ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'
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
                      interactiveLinks ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'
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
                    interactiveLinks ? 'pointer-events-auto cursor-not-allowed' : 'pointer-events-none'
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
  fileId: string;
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  totalPages: number;
  baseSize: PdfPageBaseSize;
  metrics: PdfPageDisplayMetrics;
  shouldRender: boolean;
  darkReading: boolean;
  hideNonFormAnnotations: boolean;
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
  onOpenComments?: (annotationId?: string) => void;
  onToast?: (message: string, variant?: 'success' | 'error' | 'info') => void;
  formOverlay?: PdfViewerFormOverlayProps;
  registerPageElement: (pageNum: number, el: HTMLDivElement | null) => void;
}

const PdfPageSlot: React.FC<PageSlotProps> = React.memo(
  ({
    fileId,
    pdfDoc,
    pageNumber,
    totalPages,
    baseSize,
    metrics,
    shouldRender,
    darkReading,
    hideNonFormAnnotations,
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
    onOpenComments,
    onToast,
    formOverlay,
    registerPageElement,
  }) => {
    const pageSheetRef = useRef<HTMLDivElement | null>(null);
    const activeTool = useEditStore((s) => s.docs[fileId]?.activeTool ?? 'select');
    const isEditing = !readOnly;

    const setRefs = useCallback(
      (el: HTMLDivElement | null) => {
        registerPageElement(pageNumber, el);
      },
      [pageNumber, registerPageElement],
    );

    const isMarkupTool =
      activeTool === 'highlight' ||
      activeTool === 'underline' ||
      activeTool === 'strikethrough' ||
      activeTool === 'squiggly';
    const isDrawingMode = isEditing && !handTool && activeTool !== 'select' && !isMarkupTool;
    const interactiveTextAndLinks = !isDrawingMode && !handTool;
    const interactiveLinks = readOnly && !handTool;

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
          ref={pageSheetRef}
          className={`esz-pdf-page relative rounded-md bg-white shadow-md ring-1 transition-shadow ${
            isEditing ? 'overflow-visible' : 'overflow-hidden'
          } ${isDrawingMode ? 'select-none' : ''} ${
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
              interactiveLinks={interactiveLinks}
              hideNonFormAnnotations={hideNonFormAnnotations}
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
              className="flex h-full w-full items-center justify-center rounded-md bg-white text-xs font-medium tabular-nums text-slate-300"
            >
              Page {pageNumber}
            </div>
          )}

          {/* Live Watermark, Header/Footer, and Page Number Overlay Preview */}
          {liveOverlayLayout?.watermarkItem && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-20 overflow-hidden rounded-md"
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

          {/* Phase 0/1/2 Virtualized Interactive Edit & Annotation Layer */}
          {shouldRender && (
            <PdfEditLayer
              fileId={fileId}
              pdfDoc={pdfDoc}
              pageNumber={pageNumber}
              pageIndex={pageNumber - 1}
              cssWidth={metrics.cssWidth}
              cssHeight={metrics.cssHeight}
              pageWidthPt={baseSize.width}
              pageHeightPt={baseSize.height}
              scale={metrics.scale}
              isEditing={isEditing}
              handTool={handTool}
              pageSheetRef={pageSheetRef}
              onJumpToPage={onNavigateToPage}
              onOpenComments={onOpenComments}
              onToast={onToast}
            />
          )}

          {/* Phase 3: Inline Interactive Form Filling & Form Designer Layer */}
          {shouldRender && formOverlay && formOverlay.fields.length > 0 && (
            <PdfFormOverlayLayer
              pageIndex={pageNumber - 1}
              cssWidth={metrics.cssWidth}
              cssHeight={metrics.cssHeight}
              scale={metrics.scale}
              fields={formOverlay.fields}
              highlightFields={formOverlay.highlightFields}
              designerActive={formOverlay.designerActive}
              selectedFieldId={formOverlay.selectedFieldId}
              validationErrors={formOverlay.validationErrors}
              handTool={handTool}
              onSelectField={formOverlay.onSelectField}
              onChangeValue={formOverlay.onChangeValue}
              onUpdateRect={formOverlay.onUpdateRect}
              onClickSignatureField={formOverlay.onClickSignatureField}
              onTabNavigate={formOverlay.onTabNavigate}
            />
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
  fileId,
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
  watermark,
  headerFooter,
  pageNumbers,
  searchHighlightPages,
  activeSearchPage,
  searchQuery = '',
  searchMatchCase = false,
  activeSearchMatchOnPage = null,
  readOnly = false,
  onOpenComments,
  onToast,
  formOverlay,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const observerRef = useRef<IntersectionObserver | null>(null);
  const intersectingPagesRef = useRef<Set<number>>(new Set());

  const [containerSize, setContainerSize] = useState({width: 820, height: 680});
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

  // Use ENABLE_FORMS whenever editable annotations are hydrated or user is editing, avoiding duplicate rendering
  const hydratedCount = useEditStore((s) => s.docs[fileId]?.history.present.annotations.length ?? 0);
  const hideNonFormAnnotations = !readOnly || hydratedCount > 0;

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
              fileId={fileId}
              pdfDoc={pdfDoc}
              pageNumber={pageNumber}
              totalPages={numPages}
              baseSize={pageBaseSizes[pageNumber - 1] ?? pageBaseSizes[0] ?? DEFAULT_BASE_SIZE}
              metrics={pageMetricsList[pageNumber - 1] ?? {
                rotation: 0,
                scale: 1,
                cssWidth: 595,
                cssHeight: 842,
              }}
              shouldRender={renderedPageSet.has(pageNumber)}
              darkReading={darkReading}
              hideNonFormAnnotations={hideNonFormAnnotations}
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
              onOpenComments={onOpenComments}
              onToast={onToast}
              formOverlay={formOverlay}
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
    </div>
  );
};
