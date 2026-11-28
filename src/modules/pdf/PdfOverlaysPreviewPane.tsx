import React from 'react';
import {AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, ShieldCheck} from 'lucide-react';
import type {PdfPageTextClearance} from './pdfTypes';
import type {ComputedPageOverlayLayout} from './pdfOverlayLayout';

export interface PdfOverlaysPreviewPaneProps {
  previewPage: number;
  setPreviewPage: React.Dispatch<React.SetStateAction<number>>;
  numPages: number;
  showGuides: boolean;
  setShowGuides: React.Dispatch<React.SetStateAction<boolean>>;
  liveLayout: ComputedPageOverlayLayout;
  pageClearance: PdfPageTextClearance | null;
  pageSizePt: {width: number; height: number};
  previewScale: number;
  previewWidthPx: number;
  previewHeightPx: number;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  renderingPreview: boolean;
}

export const PdfOverlaysPreviewPane: React.FC<PdfOverlaysPreviewPaneProps> = ({
  previewPage,
  setPreviewPage,
  numPages,
  showGuides,
  setShowGuides,
  liveLayout,
  pageClearance,
  pageSizePt,
  previewScale,
  previewWidthPx,
  previewHeightPx,
  canvasRef,
  renderingPreview,
}) => {
  return (
    <div className="flex flex-col bg-slate-100/80 p-4 lg:col-span-6 dark:bg-slate-950/70">
      {/* Preview Top Controls */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={previewPage <= 1}
            onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
            aria-label="Preview previous page"
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span
            data-testid="pdf-overlay-preview-page"
            className="text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200"
          >
            Preview: Page {previewPage} of {numPages || 1}
          </span>
          <button
            type="button"
            disabled={previewPage >= numPages}
            onClick={() => setPreviewPage((p) => Math.min(numPages, p + 1))}
            aria-label="Preview next page"
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-400">
          <input
            type="checkbox"
            checked={showGuides}
            onChange={(e) => setShowGuides(e.target.checked)}
            className="h-3.5 w-3.5 accent-blue-600"
          />
          <span>Safe margin guides</span>
        </label>
      </div>

      {/* Safe Margin Clearance Badge */}
      <div
        data-testid="pdf-overlay-clearance-status"
        data-status={liveLayout.clearanceStatus}
        className={`mb-3 flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
          liveLayout.clearanceStatus === 'overlap-risk'
            ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200'
            : liveLayout.clearanceStatus === 'reframed'
              ? 'border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-200'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200'
        }`}
      >
        {liveLayout.clearanceStatus === 'overlap-risk' ? (
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
        ) : liveLayout.clearanceStatus === 'reframed' ? (
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
        ) : (
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
        )}
        <div className="min-w-0">
          <div className="font-semibold">{liveLayout.clearanceMessage}</div>
          {pageClearance?.hasText && (
            <div className="mt-0.5 text-[11px] opacity-80 tabular-nums">
              Measured text clearance — Top: {Math.round(pageClearance.topClearancePt)} pt · Bottom:{' '}
              {Math.round(pageClearance.bottomClearancePt)} pt
            </div>
          )}
        </div>
      </div>

      {/* Live Page Canvas + Exact Scaled Overlay Layer */}
      <div className="flex flex-1 items-center justify-center overflow-auto py-1">
        <div
          data-testid="pdf-overlay-live-preview"
          className="relative overflow-hidden rounded-md bg-white shadow-lg ring-1 ring-slate-300 dark:ring-slate-700"
          style={{width: `${previewWidthPx}px`, height: `${previewHeightPx}px`}}
        >
          {/* Underlying PDF page canvas (mirrors vector safe-margin reframe when active) */}
          <div
            className="absolute inset-0 origin-top-left"
            style={
              liveLayout.reframe.needed
                ? {
                    transform: `translate(${liveLayout.reframe.offsetX * previewScale}px, ${
                      (pageSizePt.height -
                        liveLayout.reframe.offsetY -
                        pageSizePt.height * liveLayout.reframe.scale) *
                      previewScale
                    }px) scale(${liveLayout.reframe.scale})`,
                  }
                : undefined
            }
          >
            <canvas ref={canvasRef} className="block" />
          </div>

          {/* Safe Margin Boundary Guides */}
          {showGuides && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              {liveLayout.topBandPt > 0 && (
                <div
                  className="absolute inset-x-0 top-0 border-b border-dashed border-emerald-500/70 bg-emerald-500/5"
                  style={{height: `${liveLayout.topBandPt * previewScale}px`}}
                />
              )}
              {liveLayout.bottomBandPt > 0 && (
                <div
                  className="absolute inset-x-0 bottom-0 border-t border-dashed border-emerald-500/70 bg-emerald-500/5"
                  style={{height: `${liveLayout.bottomBandPt * previewScale}px`}}
                />
              )}
              <div
                className="absolute inset-y-0 left-0 border-r border-dashed border-slate-400/35"
                style={{width: `${liveLayout.safeMarginX * previewScale}px`}}
              />
              <div
                className="absolute inset-y-0 right-0 border-l border-dashed border-slate-400/35"
                style={{width: `${liveLayout.safeMarginX * previewScale}px`}}
              />
            </div>
          )}

          {/* Watermark Preview */}
          {liveLayout.watermarkItem && (
            <div
              aria-hidden="true"
              data-testid="pdf-preview-watermark"
              className="pointer-events-none absolute whitespace-nowrap font-bold uppercase tracking-wider select-none"
              style={{
                left: `${liveLayout.watermarkItem.centerX * previewScale}px`,
                top: `${liveLayout.watermarkItem.previewTopY * previewScale}px`,
                fontSize: `${Math.max(7, liveLayout.watermarkItem.fontSize * previewScale)}px`,
                color: liveLayout.watermarkItem.color,
                opacity: liveLayout.watermarkItem.opacity,
                transform: `translate(-50%, -50%) rotate(${-liveLayout.watermarkItem.rotationDeg}deg)`,
                lineHeight: 1,
              }}
            >
              {liveLayout.watermarkItem.text}
            </div>
          )}

          {/* Header & Footer Preview Items */}
          {[...liveLayout.headerItems, ...liveLayout.footerItems].map((item, idx) => (
            <div
              key={`hf_${idx}`}
              aria-hidden="true"
              data-testid="pdf-preview-header-footer"
              className="pointer-events-none absolute whitespace-nowrap text-slate-600 select-none"
              style={{
                left: `${item.x * previewScale}px`,
                top: `${item.topY * previewScale}px`,
                fontSize: `${Math.max(6, item.fontSize * previewScale)}px`,
                lineHeight: 1.1,
              }}
            >
              {item.text}
            </div>
          ))}

          {/* Page Number Preview Item */}
          {liveLayout.pageNumberItem && (
            <div
              aria-hidden="true"
              data-testid="pdf-preview-page-number"
              className="pointer-events-none absolute whitespace-nowrap font-medium text-slate-700 select-none"
              style={{
                left: `${liveLayout.pageNumberItem.x * previewScale}px`,
                top: `${liveLayout.pageNumberItem.topY * previewScale}px`,
                fontSize: `${Math.max(6, liveLayout.pageNumberItem.fontSize * previewScale)}px`,
                lineHeight: 1.1,
              }}
            >
              {liveLayout.pageNumberItem.text}
            </div>
          )}

          {renderingPreview && (
            <div className="absolute inset-0 flex items-center justify-center bg-white/50 text-xs font-medium text-slate-500">
              Rendering page...
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
