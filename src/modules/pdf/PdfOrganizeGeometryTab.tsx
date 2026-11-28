import React from 'react';
import {Crop, Maximize2, SlidersHorizontal} from 'lucide-react';
import {PDF_PAGE_SIZE_PRESETS} from './pdfPageOps';
import type {PdfPageCropBox} from './pdfTypes';

export type GeometryScope = 'current' | 'all' | 'range';
export type CropDragEdge = 'top' | 'right' | 'bottom' | 'left';

export interface PdfOrganizeGeometryTabProps {
  numPages: number;
  busy: boolean;
  geometryTool: 'crop' | 'resize' | 'deskew';
  setGeometryTool: (tool: 'crop' | 'resize' | 'deskew') => void;
  previewPage: number;
  setPreviewPage: (page: number) => void;
  geometryScope: GeometryScope;
  setGeometryScope: (scope: GeometryScope) => void;
  geometryRange: string;
  setGeometryRange: (range: string) => void;
  cropBox: PdfPageCropBox;
  setCropBox: React.Dispatch<React.SetStateAction<PdfPageCropBox>>;
  resizePreset: string;
  setResizePreset: (preset: string) => void;
  customWidthMm: number;
  setCustomWidthMm: (w: number) => void;
  customHeightMm: number;
  setCustomHeightMm: (h: number) => void;
  scaleContent: boolean;
  setScaleContent: (scale: boolean) => void;
  deskewAngle: number;
  setDeskewAngle: (angle: number) => void;
  previewCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  previewContainerRef: React.RefObject<HTMLDivElement | null>;
  draggingEdgeRef: React.MutableRefObject<CropDragEdge | null>;
  onCropPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  onApplyCrop: () => Promise<void>;
  onApplyResize: () => Promise<void>;
  onApplyDeskew: () => Promise<void>;
}

export const PdfOrganizeGeometryTab: React.FC<PdfOrganizeGeometryTabProps> = ({
  numPages,
  busy,
  geometryTool,
  setGeometryTool,
  previewPage,
  setPreviewPage,
  geometryScope,
  setGeometryScope,
  geometryRange,
  setGeometryRange,
  cropBox,
  setCropBox,
  resizePreset,
  setResizePreset,
  customWidthMm,
  setCustomWidthMm,
  customHeightMm,
  setCustomHeightMm,
  scaleContent,
  setScaleContent,
  deskewAngle,
  setDeskewAngle,
  previewCanvasRef,
  previewContainerRef,
  draggingEdgeRef,
  onCropPointerMove,
  onApplyCrop,
  onApplyResize,
  onApplyDeskew,
}) => {
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      {/* Live Interactive Page Preview */}
      <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-slate-100/80 p-4 dark:border-slate-800 dark:bg-slate-950">
        <div className="mb-3 flex w-full items-center justify-between text-xs text-slate-600 dark:text-slate-300">
          <span className="font-semibold">
            {geometryTool === 'crop'
              ? 'Drag blue edges to adjust CropBox'
              : geometryTool === 'deskew'
                ? `Straighten preview (${deskewAngle > 0 ? '+' : ''}${deskewAngle.toFixed(1)}°)`
                : 'Page Preview'}
          </span>
          <div className="flex items-center gap-1.5">
            <label htmlFor="geometry-preview-page" className="text-[11px] text-slate-500">
              Page
            </label>
            <input
              id="geometry-preview-page"
              type="number"
              min={1}
              max={Math.max(1, numPages)}
              value={previewPage}
              onChange={(e) =>
                setPreviewPage(
                  Math.min(Math.max(1, Number(e.target.value) || 1), Math.max(1, numPages)),
                )
              }
              className="h-7 w-14 rounded-lg border border-slate-200 bg-white px-2 text-center text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900"
            />
            <span className="text-[11px] text-slate-400">/ {numPages}</span>
          </div>
        </div>

        <div
          ref={previewContainerRef}
          data-testid="pdf-crop-preview-container"
          onPointerMove={onCropPointerMove}
          onPointerUp={() => {
            draggingEdgeRef.current = null;
          }}
          onPointerLeave={() => {
            draggingEdgeRef.current = null;
          }}
          className="relative inline-block select-none overflow-hidden rounded border border-slate-300 bg-white shadow-md dark:border-slate-700"
        >
          <canvas
            ref={previewCanvasRef}
            style={{
              transform:
                geometryTool === 'deskew' && Math.abs(deskewAngle) >= 0.05
                  ? `rotate(${deskewAngle}deg)`
                  : undefined,
              transition: 'transform 80ms linear',
            }}
            className="block max-h-[390px] max-w-[340px]"
          />

          {geometryTool === 'crop' && (
            <div className="pointer-events-none absolute inset-0">
              <div
                className="absolute inset-x-0 top-0 bg-slate-950/45"
                style={{height: `${cropBox.top * 100}%`}}
              />
              <div
                className="absolute inset-x-0 bottom-0 bg-slate-950/45"
                style={{height: `${cropBox.bottom * 100}%`}}
              />
              <div
                className="absolute left-0 bg-slate-950/45"
                style={{
                  top: `${cropBox.top * 100}%`,
                  bottom: `${cropBox.bottom * 100}%`,
                  width: `${cropBox.left * 100}%`,
                }}
              />
              <div
                className="absolute right-0 bg-slate-950/45"
                style={{
                  top: `${cropBox.top * 100}%`,
                  bottom: `${cropBox.bottom * 100}%`,
                  width: `${cropBox.right * 100}%`,
                }}
              />

              <div
                style={{
                  top: `${cropBox.top * 100}%`,
                  right: `${cropBox.right * 100}%`,
                  bottom: `${cropBox.bottom * 100}%`,
                  left: `${cropBox.left * 100}%`,
                }}
                className="absolute border-2 border-blue-500"
              >
                <button
                  type="button"
                  aria-label="Drag top crop edge"
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    draggingEdgeRef.current = 'top';
                  }}
                  className="pointer-events-auto absolute -top-2 left-1/2 h-3.5 w-10 -translate-x-1/2 cursor-ns-resize rounded-full border border-white bg-blue-600 shadow"
                />
                <button
                  type="button"
                  aria-label="Drag bottom crop edge"
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    draggingEdgeRef.current = 'bottom';
                  }}
                  className="pointer-events-auto absolute -bottom-2 left-1/2 h-3.5 w-10 -translate-x-1/2 cursor-ns-resize rounded-full border border-white bg-blue-600 shadow"
                />
                <button
                  type="button"
                  aria-label="Drag left crop edge"
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    draggingEdgeRef.current = 'left';
                  }}
                  className="pointer-events-auto absolute -left-2 top-1/2 h-10 w-3.5 -translate-y-1/2 cursor-ew-resize rounded-full border border-white bg-blue-600 shadow"
                />
                <button
                  type="button"
                  aria-label="Drag right crop edge"
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    draggingEdgeRef.current = 'right';
                  }}
                  className="pointer-events-auto absolute -right-2 top-1/2 h-10 w-3.5 -translate-y-1/2 cursor-ew-resize rounded-full border border-white bg-blue-600 shadow"
                />
              </div>
            </div>
          )}

          {geometryTool === 'deskew' && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                backgroundImage:
                  'linear-gradient(to right, rgba(37,99,235,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(37,99,235,0.22) 1px, transparent 1px)',
                backgroundSize: '28px 28px',
              }}
            />
          )}
        </div>
      </div>

      {/* Right Controls Panel */}
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-950">
          {(
            [
              ['crop', 'Crop', Crop],
              ['resize', 'Resize', Maximize2],
              ['deskew', 'Deskew', SlidersHorizontal],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              data-geometry-tool={id}
              onClick={() => setGeometryTool(id)}
              className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors ${
                geometryTool === id
                  ? 'bg-blue-700 text-white dark:bg-blue-600'
                  : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
          <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Apply To
          </span>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['current', `Page ${previewPage}`],
                ['all', `All (${numPages})`],
                ['range', 'Range'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setGeometryScope(id)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                  geometryScope === id
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {geometryScope === 'range' && (
            <input
              type="text"
              value={geometryRange}
              onChange={(e) => setGeometryRange(e.target.value)}
              placeholder="e.g. 1-3, 5"
              className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          )}
        </div>

        {geometryTool === 'crop' && (
          <div className="space-y-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                Crop Margins (% inset)
              </h3>
              <button
                type="button"
                onClick={() => setCropBox({top: 0, right: 0, bottom: 0, left: 0})}
                className="text-[11px] font-semibold text-blue-600 hover:underline dark:text-blue-400"
              >
                Reset
              </button>
            </div>
            {(
              [
                ['top', 'Top'],
                ['right', 'Right'],
                ['bottom', 'Bottom'],
                ['left', 'Left'],
              ] as const
            ).map(([side, label]) => (
              <label key={side} className="block space-y-1 text-xs">
                <div className="flex justify-between text-slate-600 dark:text-slate-300">
                  <span>{label}</span>
                  <span className="tabular-nums font-semibold">
                    {Math.round(cropBox[side] * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={45}
                  step={1}
                  value={Math.round(cropBox[side] * 100)}
                  onChange={(e) =>
                    setCropBox((prev) => ({
                      ...prev,
                      [side]: Math.max(0, Math.min(0.45, Number(e.target.value) / 100)),
                    }))
                  }
                  className="w-full accent-blue-600"
                />
              </label>
            ))}
            <button
              type="button"
              disabled={busy}
              onClick={() => void onApplyCrop()}
              className="mt-1 min-h-[40px] w-full rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              {busy ? 'Cropping...' : 'Apply Page Crop'}
            </button>
          </div>
        )}

        {geometryTool === 'resize' && (
          <div className="space-y-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
            <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
              Target Page Size
            </h3>
            <select
              aria-label="Target page size preset"
              value={resizePreset}
              onChange={(e) => setResizePreset(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              {PDF_PAGE_SIZE_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
              <option value="custom">Custom (millimeters)</option>
            </select>

            {resizePreset === 'custom' && (
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Width (mm)
                  <input
                    type="number"
                    min={40}
                    max={1200}
                    value={customWidthMm}
                    onChange={(e) => setCustomWidthMm(Math.max(40, Number(e.target.value) || 210))}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
                <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Height (mm)
                  <input
                    type="number"
                    min={40}
                    max={1200}
                    value={customHeightMm}
                    onChange={(e) => setCustomHeightMm(Math.max(40, Number(e.target.value) || 297))}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
              </div>
            )}

            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={scaleContent}
                onChange={(e) => setScaleContent(e.target.checked)}
                className="h-4 w-4 accent-blue-600"
              />
              Scale existing content proportionally to fit
            </label>

            <button
              type="button"
              disabled={busy}
              onClick={() => void onApplyResize()}
              className="min-h-[40px] w-full rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              {busy ? 'Resizing...' : 'Apply Page Resize'}
            </button>
          </div>
        )}

        {geometryTool === 'deskew' && (
          <div className="space-y-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                Deskew Angle (-15° to +15°)
              </h3>
              <button
                type="button"
                onClick={() => setDeskewAngle(0)}
                className="text-[11px] font-semibold text-blue-600 hover:underline dark:text-blue-400"
              >
                Reset 0°
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Use the blue alignment grid to straighten crooked scanned pages before committing.
            </p>
            <input
              type="range"
              aria-label="Deskew angle in degrees"
              min={-15}
              max={15}
              step={0.5}
              value={deskewAngle}
              onChange={(e) => setDeskewAngle(Number(e.target.value))}
              className="w-full accent-blue-600"
            />
            <div className="flex items-center justify-between text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200">
              <span>-15°</span>
              <span className="rounded bg-blue-50 px-2 py-0.5 text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                {deskewAngle > 0 ? '+' : ''}
                {deskewAngle.toFixed(1)}°
              </span>
              <span>+15°</span>
            </div>
            <button
              type="button"
              disabled={busy || Math.abs(deskewAngle) < 0.05}
              onClick={() => void onApplyDeskew()}
              className="min-h-[40px] w-full rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              {busy ? 'Deskewing...' : 'Apply Deskew'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
