import React, {useEffect, useMemo, useRef, useState} from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import {X} from 'lucide-react';
import type {
  PdfHeaderFooterConfig,
  PdfPageNumberConfig,
  PdfPageTextClearance,
  PdfWatermarkConfig,
} from './pdfTypes';
import {
  computeOverlayLayoutForPage,
  computePageTextClearance,
  defaultRotationForWatermarkPosition,
  type RawPdfTextItem,
} from './pdfOverlayLayout';
import {bakeAnnotationsAndOverlays} from './pdfPure';
import {releaseCanvas} from './pdfPhase04Shared';
import {usePdfModalA11y} from './usePdfModalA11y';
import {PdfOverlaysControls} from './PdfOverlaysControls';
import {PdfOverlaysPreviewPane} from './PdfOverlaysPreviewPane';

export type PdfOverlayTab = 'page-numbers' | 'header-footer' | 'watermark';

interface PdfOverlaysModalProps {
  open: boolean;
  initialTab: PdfOverlayTab;
  onClose: () => void;
  fileName: string;
  pdfBytes: Uint8Array;
  pdfDoc: PDFDocumentProxy | null;
  numPages: number;
  initialPage: number;
  activePassword?: string;
  initialWatermark: PdfWatermarkConfig;
  initialHeaderFooter: PdfHeaderFooterConfig;
  initialPageNumbers: PdfPageNumberConfig;
  onApplyBytes: (nextBytes: Uint8Array, summary: string) => void;
  onToast: (message: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

async function extractPageClearance(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
): Promise<PdfPageTextClearance | null> {
  try {
    const page = await pdfDoc.getPage(pageNumber);
    try {
      const viewport = page.getViewport({scale: 1});
      const textContent = await page.getTextContent();
      const rawItems = (textContent.items ?? []) as RawPdfTextItem[];
      return computePageTextClearance(rawItems, viewport.width, viewport.height);
    } finally {
      page.cleanup();
    }
  } catch {
    return null;
  }
}

export const PdfOverlaysModal: React.FC<PdfOverlaysModalProps> = ({
  open,
  initialTab,
  onClose,
  fileName,
  pdfBytes,
  pdfDoc,
  numPages,
  initialPage,
  activePassword,
  initialWatermark,
  initialHeaderFooter,
  initialPageNumbers,
  onApplyBytes,
  onToast,
}) => {
  const [activeTab, setActiveTab] = useState<PdfOverlayTab>(initialTab);
  const [previewPage, setPreviewPage] = useState<number>(Math.max(1, initialPage));
  const [showGuides, setShowGuides] = useState(true);
  const [applying, setApplying] = useState(false);

  const [pn, setPn] = useState<PdfPageNumberConfig>(initialPageNumbers);
  const [hf, setHf] = useState<PdfHeaderFooterConfig>(initialHeaderFooter);
  const [wm, setWm] = useState<PdfWatermarkConfig>(initialWatermark);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pageSizePt, setPageSizePt] = useState<{width: number; height: number}>({
    width: 595,
    height: 842,
  });
  const [previewScale, setPreviewScale] = useState<number>(0.55);
  const [pageClearance, setPageClearance] = useState<PdfPageTextClearance | null>(null);
  const [renderingPreview, setRenderingPreview] = useState(false);

  usePdfModalA11y({open, busy: applying, onClose});

  useEffect(() => {
    if (!open) {
      releaseCanvas(canvasRef.current);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab);
    setPreviewPage(Math.min(Math.max(1, numPages), Math.max(1, initialPage)));

    setPn({
      ...initialPageNumbers,
      enabled: initialTab === 'page-numbers' ? true : initialPageNumbers.enabled,
      fontSize: initialPageNumbers.fontSize ?? 9,
      marginPt: initialPageNumbers.marginPt ?? 24,
      ensureSafeMargins: initialPageNumbers.ensureSafeMargins ?? true,
      skipFirstPage: initialPageNumbers.skipFirstPage ?? false,
    });
    setHf({
      ...initialHeaderFooter,
      enabled: initialTab === 'header-footer' ? true : initialHeaderFooter.enabled,
      headerCenter:
        initialTab === 'header-footer' &&
        !initialHeaderFooter.headerLeft &&
        !initialHeaderFooter.headerCenter &&
        !initialHeaderFooter.headerRight &&
        !initialHeaderFooter.footerLeft &&
        !initialHeaderFooter.footerCenter &&
        !initialHeaderFooter.footerRight
          ? fileName.replace(/\.pdf$/i, '')
          : initialHeaderFooter.headerCenter,
      fontSize: initialHeaderFooter.fontSize ?? 9,
      marginPt: initialHeaderFooter.marginPt ?? 24,
      ensureSafeMargins: initialHeaderFooter.ensureSafeMargins ?? true,
      skipFirstPage: initialHeaderFooter.skipFirstPage ?? false,
    });
    setWm({
      ...initialWatermark,
      enabled: initialTab === 'watermark' ? true : initialWatermark.enabled,
      text: initialWatermark.text || 'CONFIDENTIAL',
      opacity: initialWatermark.opacity ?? 0.16,
      fontSize: initialWatermark.fontSize ?? 42,
      position: initialWatermark.position ?? 'center-diagonal',
      rotationDeg:
        initialWatermark.rotationDeg ??
        defaultRotationForWatermarkPosition(initialWatermark.position ?? 'center-diagonal'),
      color: initialWatermark.color || '#64748B',
      skipFirstPage: initialWatermark.skipFirstPage ?? false,
    });
  }, [
    open,
    initialTab,
    initialPage,
    numPages,
    fileName,
    initialPageNumbers,
    initialHeaderFooter,
    initialWatermark,
  ]);

  useEffect(() => {
    if (!open || !pdfDoc) return;
    let cancelled = false;
    let renderTask: {cancel: () => void; promise: Promise<void>} | null = null;

    const render = async () => {
      setRenderingPreview(true);
      let page: Awaited<ReturnType<PDFDocumentProxy['getPage']>> | null = null;
      try {
        page = await pdfDoc.getPage(previewPage);
        if (cancelled) return;
        const unscaled = page.getViewport({scale: 1});
        const clearance = await extractPageClearance(pdfDoc, previewPage);
        if (cancelled) return;
        setPageSizePt({width: unscaled.width, height: unscaled.height});
        setPageClearance(clearance);

        const maxW = 360;
        const maxH = 440;
        const fitScale = Math.min(maxW / unscaled.width, maxH / unscaled.height);
        setPreviewScale(fitScale);

        const viewport = page.getViewport({scale: fitScale});
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;

        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, viewport.width, viewport.height);

        renderTask = page.render({canvasContext: ctx, viewport, canvas});
        await renderTask.promise;
      } catch {
        // Ignore cancelled renders
      } finally {
        page?.cleanup();
        if (!cancelled) setRenderingPreview(false);
      }
    };

    void render();
    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [open, pdfDoc, previewPage]);

  const liveLayout = useMemo(
    () =>
      computeOverlayLayoutForPage({
        pageIndex: previewPage - 1,
        totalPages: Math.max(1, numPages),
        pageWidth: pageSizePt.width,
        pageHeight: pageSizePt.height,
        watermark: wm,
        headerFooter: hf,
        pageNumbers: pn,
        clearance: pageClearance,
      }),
    [previewPage, numPages, pageSizePt, wm, hf, pn, pageClearance],
  );

  const anyEnabled =
    pn.enabled ||
    (hf.enabled &&
      Boolean(
        hf.headerLeft.trim() ||
          hf.headerCenter.trim() ||
          hf.headerRight.trim() ||
          hf.footerLeft.trim() ||
          hf.footerCenter.trim() ||
          hf.footerRight.trim(),
      )) ||
    (wm.enabled && Boolean(wm.text.trim()));

  const handleApply = async () => {
    if (!anyEnabled) {
      onToast('Enable at least one overlay before applying.', 'warning');
      return;
    }
    if (activePassword) {
      onToast('Remove password protection first before embedding overlays into this PDF.', 'warning');
      return;
    }
    setApplying(true);
    try {
      const pageClearances: Array<PdfPageTextClearance | null> = [];
      if (pdfDoc) {
        const count = Math.min(numPages, pdfDoc.numPages);
        for (let p = 1; p <= count; p++) {
          pageClearances.push(await extractPageClearance(pdfDoc, p));
        }
      }

      const baked = await bakeAnnotationsAndOverlays(pdfBytes, [], {
        watermark: wm,
        headerFooter: hf,
        pageNumbers: pn,
        pageClearances,
      });

      const appliedLabels: string[] = [];
      if (pn.enabled) appliedLabels.push('Page Numbers');
      if (hf.enabled) appliedLabels.push('Header/Footer');
      if (wm.enabled && wm.text.trim()) appliedLabels.push('Watermark');

      onApplyBytes(baked, `Applied ${appliedLabels.join(', ')} inside safe margins`);
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to apply overlays to PDF.', 'error');
    } finally {
      setApplying(false);
    }
  };

  if (!open) return null;

  const previewWidthPx = Math.max(1, Math.floor(pageSizePt.width * previewScale));
  const previewHeightPx = Math.max(1, Math.floor(pageSizePt.height * previewScale));

  const applyHeaderFooterPreset = (preset: 'header-only' | 'footer-only' | 'both' | 'clear') => {
    const baseTitle = fileName.replace(/\.pdf$/i, '');
    const today = new Date().toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
    if (preset === 'clear') {
      setHf((prev) => ({
        ...prev,
        headerLeft: '',
        headerCenter: '',
        headerRight: '',
        footerLeft: '',
        footerCenter: '',
        footerRight: '',
      }));
      return;
    }
    if (preset === 'header-only') {
      setHf((prev) => ({
        ...prev,
        enabled: true,
        headerLeft: baseTitle,
        headerCenter: '',
        headerRight: today,
        footerLeft: '',
        footerCenter: '',
        footerRight: '',
      }));
      return;
    }
    if (preset === 'footer-only') {
      setHf((prev) => ({
        ...prev,
        enabled: true,
        headerLeft: '',
        headerCenter: '',
        headerRight: '',
        footerLeft: baseTitle,
        footerCenter: '',
        footerRight: today,
      }));
      return;
    }
    setHf((prev) => ({
      ...prev,
      enabled: true,
      headerLeft: baseTitle,
      headerCenter: '',
      headerRight: today,
      footerLeft: 'Confidential',
      footerCenter: '',
      footerRight: 'eSZ OFFICE',
    }));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="PDF Page Numbers, Header/Footer and Watermark"
      data-testid="pdf-overlays-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !applying) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Page Numbers, Header &amp; Footer, and Watermark
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Preview placement on any page and verify safe margins before applying to{' '}
              <span className="font-medium text-slate-700 dark:text-slate-300">{fileName}</span>.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close overlays dialog"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body: Left Controls + Right Live Preview */}
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-12">
          <PdfOverlaysControls
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            numPages={numPages}
            pn={pn}
            setPn={setPn}
            hf={hf}
            setHf={setHf}
            wm={wm}
            setWm={setWm}
            onApplyHeaderFooterPreset={applyHeaderFooterPreset}
          />
          <PdfOverlaysPreviewPane
            previewPage={previewPage}
            setPreviewPage={setPreviewPage}
            numPages={numPages}
            showGuides={showGuides}
            setShowGuides={setShowGuides}
            liveLayout={liveLayout}
            pageClearance={pageClearance}
            pageSizePt={pageSizePt}
            previewScale={previewScale}
            previewWidthPx={previewWidthPx}
            previewHeightPx={previewHeightPx}
            canvasRef={canvasRef}
            renderingPreview={renderingPreview}
          />
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-slate-950">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <span>Active on apply:</span>
            {pn.enabled && (
              <span className="rounded bg-blue-100 px-1.5 py-0.5 font-semibold text-blue-800 dark:bg-blue-950 dark:text-blue-300">
                Page Numbers
              </span>
            )}
            {hf.enabled && (
              <span className="rounded bg-blue-100 px-1.5 py-0.5 font-semibold text-blue-800 dark:bg-blue-950 dark:text-blue-300">
                Header/Footer
              </span>
            )}
            {wm.enabled && wm.text.trim() && (
              <span className="rounded bg-blue-100 px-1.5 py-0.5 font-semibold text-blue-800 dark:bg-blue-950 dark:text-blue-300">
                Watermark
              </span>
            )}
            {!anyEnabled && <span className="italic">None selected</span>}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[36px] rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!anyEnabled || applying}
              onClick={() => void handleApply()}
              data-testid="pdf-overlay-apply-btn"
              className="min-h-[36px] rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-45 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              {applying ? 'Applying safely...' : 'Apply to PDF'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
