import React from 'react';
import {FileText, Hash, Sparkles} from 'lucide-react';
import type {
  PdfHeaderFooterConfig,
  PdfPageNumberConfig,
  PdfPageNumberFormat,
  PdfPageNumberPosition,
  PdfWatermarkConfig,
  PdfWatermarkPosition,
} from './pdfTypes';
import {defaultRotationForWatermarkPosition} from './pdfOverlayLayout';
import type {PdfOverlayTab} from './PdfOverlaysModal';

const PAGE_NUMBER_PRESETS: Array<{id: PdfPageNumberPosition; label: string; short: string}> = [
  {id: 'top-left', label: 'Top Left', short: 'TL'},
  {id: 'top-center', label: 'Top Center', short: 'TC'},
  {id: 'top-right', label: 'Top Right', short: 'TR'},
  {id: 'bottom-left', label: 'Bottom Left', short: 'BL'},
  {id: 'bottom-center', label: 'Bottom Center', short: 'BC'},
  {id: 'bottom-right', label: 'Bottom Right', short: 'BR'},
];

const WATERMARK_POSITIONS: Array<{
  id: PdfWatermarkPosition;
  label: string;
  hint: string;
}> = [
  {id: 'center-diagonal', label: 'Center Diagonal', hint: '45° translucent center'},
  {id: 'center-horizontal', label: 'Center Horizontal', hint: '0° translucent center'},
  {id: 'top-margin', label: 'Top Safe Margin', hint: 'Inside top margin band'},
  {id: 'bottom-margin', label: 'Bottom Safe Margin', hint: 'Inside bottom margin band'},
  {id: 'bottom-right', label: 'Bottom Right Stamp', hint: 'Corner stamp inside margin'},
];

const WATERMARK_CHIPS = ['CONFIDENTIAL', 'DRAFT', 'INTERNAL USE', 'REVIEW COPY', 'FINAL'];

export interface PdfOverlaysControlsProps {
  activeTab: PdfOverlayTab;
  setActiveTab: (tab: PdfOverlayTab) => void;
  numPages: number;
  pn: PdfPageNumberConfig;
  setPn: React.Dispatch<React.SetStateAction<PdfPageNumberConfig>>;
  hf: PdfHeaderFooterConfig;
  setHf: React.Dispatch<React.SetStateAction<PdfHeaderFooterConfig>>;
  wm: PdfWatermarkConfig;
  setWm: React.Dispatch<React.SetStateAction<PdfWatermarkConfig>>;
  onApplyHeaderFooterPreset: (preset: 'header-only' | 'footer-only' | 'both' | 'clear') => void;
}

export const PdfOverlaysControls: React.FC<PdfOverlaysControlsProps> = ({
  activeTab,
  setActiveTab,
  numPages,
  pn,
  setPn,
  hf,
  setHf,
  wm,
  setWm,
  onApplyHeaderFooterPreset,
}) => {
  return (
    <div className="flex flex-col border-b border-slate-200 p-4 lg:col-span-6 lg:border-b-0 lg:border-r dark:border-slate-800">
      {/* Tabs */}
      <div className="mb-4 grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-950">
        {(
          [
            {id: 'page-numbers', label: 'Page Numbers', Icon: Hash, active: pn.enabled},
            {id: 'header-footer', label: 'Header / Footer', Icon: FileText, active: hf.enabled},
            {id: 'watermark', label: 'Watermark', Icon: Sparkles, active: wm.enabled},
          ] as const
        ).map(({id, label, Icon, active}) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            data-testid={`pdf-overlay-tab-${id}`}
            className={`flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition-colors ${
              activeTab === id
                ? 'bg-white text-blue-700 shadow-xs dark:bg-slate-800 dark:text-blue-400'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{label}</span>
            {active && (
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500"
                title="Enabled"
              />
            )}
          </button>
        ))}
      </div>

      {/* Tab 1: Page Numbers */}
      {activeTab === 'page-numbers' && (
        <div className="space-y-4">
          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950">
            <div>
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                Include Page Numbers
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Placed inside safe top or bottom margin bands
              </div>
            </div>
            <input
              type="checkbox"
              checked={pn.enabled}
              onChange={(e) => setPn((prev) => ({...prev, enabled: e.target.checked}))}
              className="h-4 w-4 accent-blue-600"
            />
          </label>

          <div>
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Position Preset
            </span>
            <div className="mt-1.5 grid grid-cols-3 gap-1.5">
              {PAGE_NUMBER_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`pn-pos-${preset.id}`}
                  onClick={() => setPn((prev) => ({...prev, enabled: true, position: preset.id}))}
                  className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
                    pn.position === preset.id
                      ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Format</span>
              <select
                aria-label="Page number format"
                value={pn.format}
                onChange={(e) =>
                  setPn((prev) => ({
                    ...prev,
                    format: e.target.value as PdfPageNumberFormat,
                  }))
                }
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="page-of-total">Page 1 of {numPages || 1}</option>
                <option value="slash">1 / {numPages || 1}</option>
                <option value="number">1, 2, 3</option>
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                Start Number
              </span>
              <input
                type="number"
                min={1}
                max={9999}
                value={pn.startNumber}
                onChange={(e) =>
                  setPn((prev) => ({
                    ...prev,
                    startNumber: Math.max(1, Number.parseInt(e.target.value, 10) || 1),
                  }))
                }
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 text-xs">
              <span className="flex justify-between font-semibold text-slate-700 dark:text-slate-300">
                <span>Font Size</span>
                <span className="tabular-nums text-slate-500">{pn.fontSize ?? 9} pt</span>
              </span>
              <input
                type="range"
                min={8}
                max={14}
                step={1}
                value={pn.fontSize ?? 9}
                onChange={(e) => setPn((prev) => ({...prev, fontSize: Number(e.target.value)}))}
                className="w-full accent-blue-600"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="flex justify-between font-semibold text-slate-700 dark:text-slate-300">
                <span>Safe Margin Inset</span>
                <span className="tabular-nums text-slate-500">{pn.marginPt ?? 24} pt</span>
              </span>
              <input
                type="range"
                min={18}
                max={48}
                step={2}
                value={pn.marginPt ?? 24}
                onChange={(e) => setPn((prev) => ({...prev, marginPt: Number(e.target.value)}))}
                className="w-full accent-blue-600"
              />
            </label>
          </div>

          <div className="space-y-2 pt-1">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={Boolean(pn.skipFirstPage)}
                onChange={(e) => setPn((prev) => ({...prev, skipFirstPage: e.target.checked}))}
                className="h-4 w-4 accent-blue-600"
              />
              <span>Skip cover / first page</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={pn.ensureSafeMargins !== false}
                onChange={(e) =>
                  setPn((prev) => ({...prev, ensureSafeMargins: e.target.checked}))
                }
                className="h-4 w-4 accent-blue-600"
              />
              <span>Auto-inset page content if existing text reaches margin edge</span>
            </label>
          </div>
        </div>
      )}

      {/* Tab 2: Header & Footer */}
      {activeTab === 'header-footer' && (
        <div className="space-y-3.5">
          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950">
            <div>
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                Include Header &amp; Footer
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Auto-measured Left / Center / Right slots never overlap each other
              </div>
            </div>
            <input
              type="checkbox"
              checked={hf.enabled}
              onChange={(e) => setHf((prev) => ({...prev, enabled: e.target.checked}))}
              className="h-4 w-4 accent-blue-600"
            />
          </label>

          <div>
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Quick Position Presets
            </span>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => onApplyHeaderFooterPreset('header-only')}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                Header Only
              </button>
              <button
                type="button"
                onClick={() => onApplyHeaderFooterPreset('footer-only')}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                Footer Only
              </button>
              <button
                type="button"
                onClick={() => onApplyHeaderFooterPreset('both')}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                Header &amp; Footer
              </button>
              <button
                type="button"
                onClick={() => onApplyHeaderFooterPreset('clear')}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400"
              >
                Clear
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Top Header (Safe Top Band)
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              <input
                type="text"
                value={hf.headerLeft}
                onChange={(e) =>
                  setHf((prev) => ({...prev, enabled: true, headerLeft: e.target.value}))
                }
                placeholder="Left"
                aria-label="Header left text"
                className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="text"
                value={hf.headerCenter}
                onChange={(e) =>
                  setHf((prev) => ({...prev, enabled: true, headerCenter: e.target.value}))
                }
                placeholder="Center"
                aria-label="Header center text"
                className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="text"
                value={hf.headerRight}
                onChange={(e) =>
                  setHf((prev) => ({...prev, enabled: true, headerRight: e.target.value}))
                }
                placeholder="Right"
                aria-label="Header right text"
                className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Bottom Footer (Safe Bottom Band)
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              <input
                type="text"
                value={hf.footerLeft}
                onChange={(e) =>
                  setHf((prev) => ({...prev, enabled: true, footerLeft: e.target.value}))
                }
                placeholder="Left"
                aria-label="Footer left text"
                className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="text"
                value={hf.footerCenter}
                onChange={(e) =>
                  setHf((prev) => ({...prev, enabled: true, footerCenter: e.target.value}))
                }
                placeholder="Center"
                aria-label="Footer center text"
                className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="text"
                value={hf.footerRight}
                onChange={(e) =>
                  setHf((prev) => ({...prev, enabled: true, footerRight: e.target.value}))
                }
                placeholder="Right"
                aria-label="Footer right text"
                className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 text-xs">
              <span className="flex justify-between font-semibold text-slate-700 dark:text-slate-300">
                <span>Font Size</span>
                <span className="tabular-nums text-slate-500">{hf.fontSize ?? 9} pt</span>
              </span>
              <input
                type="range"
                min={7}
                max={13}
                step={1}
                value={hf.fontSize ?? 9}
                onChange={(e) => setHf((prev) => ({...prev, fontSize: Number(e.target.value)}))}
                className="w-full accent-blue-600"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="flex justify-between font-semibold text-slate-700 dark:text-slate-300">
                <span>Safe Margin Inset</span>
                <span className="tabular-nums text-slate-500">{hf.marginPt ?? 24} pt</span>
              </span>
              <input
                type="range"
                min={18}
                max={48}
                step={2}
                value={hf.marginPt ?? 24}
                onChange={(e) => setHf((prev) => ({...prev, marginPt: Number(e.target.value)}))}
                className="w-full accent-blue-600"
              />
            </label>
          </div>

          <div className="space-y-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={Boolean(hf.skipFirstPage)}
                onChange={(e) => setHf((prev) => ({...prev, skipFirstPage: e.target.checked}))}
                className="h-4 w-4 accent-blue-600"
              />
              <span>Skip cover / first page</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={hf.ensureSafeMargins !== false}
                onChange={(e) =>
                  setHf((prev) => ({...prev, ensureSafeMargins: e.target.checked}))
                }
                className="h-4 w-4 accent-blue-600"
              />
              <span>Auto-inset page content if existing text reaches margin edge</span>
            </label>
          </div>
        </div>
      )}

      {/* Tab 3: Watermark */}
      {activeTab === 'watermark' && (
        <div className="space-y-3.5">
          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950">
            <div>
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                Include Watermark
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Translucent center or safe margin-band stamp
              </div>
            </div>
            <input
              type="checkbox"
              checked={wm.enabled}
              onChange={(e) => setWm((prev) => ({...prev, enabled: e.target.checked}))}
              className="h-4 w-4 accent-blue-600"
            />
          </label>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Watermark Text
            </label>
            <input
              type="text"
              value={wm.text}
              onChange={(e) =>
                setWm((prev) => ({...prev, enabled: true, text: e.target.value}))
              }
              placeholder="CONFIDENTIAL"
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="flex flex-wrap gap-1 pt-0.5">
              {WATERMARK_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setWm((prev) => ({...prev, enabled: true, text: chip}))}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Position Preset
            </span>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
              {WATERMARK_POSITIONS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`wm-pos-${preset.id}`}
                  onClick={() =>
                    setWm((prev) => ({
                      ...prev,
                      enabled: true,
                      position: preset.id,
                      rotationDeg: defaultRotationForWatermarkPosition(preset.id),
                    }))
                  }
                  className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                    (wm.position ?? 'center-diagonal') === preset.id
                      ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                  }`}
                >
                  <div className="text-xs font-semibold">{preset.label}</div>
                  <div className="text-[10px] opacity-75">{preset.hint}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <label className="space-y-1 text-xs">
              <span className="flex justify-between font-semibold text-slate-700 dark:text-slate-300">
                <span>Opacity</span>
                <span className="tabular-nums text-slate-500">
                  {Math.round(wm.opacity * 100)}%
                </span>
              </span>
              <input
                type="range"
                min={0.06}
                max={0.45}
                step={0.02}
                value={wm.opacity}
                onChange={(e) => setWm((prev) => ({...prev, opacity: Number(e.target.value)}))}
                className="w-full accent-blue-600"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="flex justify-between font-semibold text-slate-700 dark:text-slate-300">
                <span>Size</span>
                <span className="tabular-nums text-slate-500">{wm.fontSize} pt</span>
              </span>
              <input
                type="range"
                min={14}
                max={68}
                step={2}
                value={wm.fontSize}
                onChange={(e) => setWm((prev) => ({...prev, fontSize: Number(e.target.value)}))}
                className="w-full accent-blue-600"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="block font-semibold text-slate-700 dark:text-slate-300">Color</span>
              <input
                type="color"
                value={wm.color}
                onChange={(e) => setWm((prev) => ({...prev, color: e.target.value}))}
                className="h-8 w-full cursor-pointer rounded-lg border border-slate-200 bg-transparent p-0.5 dark:border-slate-700"
              />
            </label>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={Boolean(wm.skipFirstPage)}
              onChange={(e) => setWm((prev) => ({...prev, skipFirstPage: e.target.checked}))}
              className="h-4 w-4 accent-blue-600"
            />
            <span>Skip cover / first page</span>
          </label>
        </div>
      )}
    </div>
  );
};
