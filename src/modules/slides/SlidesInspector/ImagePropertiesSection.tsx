import React from 'react';
import type {
  ImageElement,
  ImageMaskShape,
  ImageObjectFit,
  SlideElement,
} from '../slidesTypes';

interface ImagePropertiesSectionProps {
  element: ImageElement;
  disabled: boolean;
  readOnly?: boolean;
  onUpdate: (patch: Partial<SlideElement>) => void;
  onReplaceImage?: (elementId: string) => void;
}

export const ImagePropertiesSection: React.FC<ImagePropertiesSectionProps> = ({
  element,
  disabled,
  readOnly = false,
  onUpdate,
  onReplaceImage,
}) => {
  const crop = element.crop ?? {x: 0, y: 0, width: 1, height: 1};
  const filters = element.filters ?? {};
  const zoomFactor = crop.width > 0 ? Number((1 / crop.width).toFixed(2)) : 1;

  const setZoomCrop = (zoom: number) => {
    const z = Math.max(1, Math.min(3, zoom));
    const nextW = 1 / z;
    const nextH = 1 / z;
    const nextX = Math.max(0, Math.min(1 - nextW, (1 - nextW) / 2));
    const nextY = Math.max(0, Math.min(1 - nextH, (1 - nextH) / 2));
    if (z <= 1.01) {
      onUpdate({crop: undefined});
    } else {
      onUpdate({crop: {x: nextX, y: nextY, width: nextW, height: nextH}});
    }
  };

  return (
    <div className="space-y-2.5 border-t border-slate-200 pt-2.5 dark:border-slate-800">
      {onReplaceImage && !readOnly && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => onReplaceImage(element.id)}
          className="w-full rounded-md border border-slate-300 bg-slate-50 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
        >
          Replace Image…
        </button>
      )}

      {/* Mask Shape */}
      <div>
        <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
          Mask Shape
        </label>
        <div className="grid grid-cols-4 gap-1">
          {(['rect', 'rounded', 'circle', 'pill'] as ImageMaskShape[]).map((mask) => (
            <button
              key={mask}
              type="button"
              disabled={disabled}
              onClick={() => onUpdate({maskShape: mask})}
              className={`rounded border py-1 text-[10px] font-medium capitalize ${
                (element.maskShape ?? 'rect') === mask
                  ? 'border-orange-500 bg-orange-50 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {mask}
            </button>
          ))}
        </div>
      </div>

      {/* Fit Mode & Corner Radius */}
      <div className="grid grid-cols-2 gap-1.5">
        <div>
          <label className="mb-0.5 block text-[10px] text-slate-500">Fit Mode</label>
          <select
            disabled={disabled}
            aria-label="Image fit mode"
            value={element.objectFit ?? 'fill'}
            onChange={(e) => onUpdate({objectFit: e.target.value as ImageObjectFit})}
            className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="fill">Stretch</option>
            <option value="cover">Cover (Crop)</option>
            <option value="contain">Contain</option>
          </select>
        </div>
        <div>
          <label className="mb-0.5 block text-[10px] text-slate-500">Corner Radius</label>
          <input
            type="number"
            min={0}
            max={120}
            disabled={disabled}
            value={element.cornerRadius ?? 0}
            onChange={(e) =>
              onUpdate({cornerRadius: Math.max(0, Number(e.target.value) || 0)})
            }
            className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
          />
        </div>
      </div>

      {/* Non-Destructive Crop Zoom & Pan */}
      <div className="space-y-1.5 rounded-md border border-slate-200 bg-slate-50/70 p-2 dark:border-slate-800 dark:bg-slate-950/50">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
            Crop & Zoom ({zoomFactor.toFixed(1)}×)
          </span>
          {element.crop && !disabled && (
            <button
              type="button"
              onClick={() => onUpdate({crop: undefined})}
              className="text-[10px] font-medium text-orange-600 hover:underline"
            >
              Reset
            </button>
          )}
        </div>
        <input
          type="range"
          min={1}
          max={2.5}
          step={0.1}
          disabled={disabled}
          aria-label="Image crop zoom"
          value={zoomFactor}
          onChange={(e) => setZoomCrop(Number(e.target.value))}
          className="w-full accent-orange-600"
        />
        {element.crop && (
          <div className="grid grid-cols-2 gap-1.5 pt-0.5">
            <label className="text-[10px] text-slate-500">
              Pan X
              <input
                type="range"
                min={0}
                max={Math.max(0.01, 1 - crop.width)}
                step={0.02}
                disabled={disabled}
                value={crop.x}
                onChange={(e) =>
                  onUpdate({crop: {...crop, x: Number(e.target.value)}})
                }
                className="w-full accent-orange-600"
              />
            </label>
            <label className="text-[10px] text-slate-500">
              Pan Y
              <input
                type="range"
                min={0}
                max={Math.max(0.01, 1 - crop.height)}
                step={0.02}
                disabled={disabled}
                value={crop.y}
                onChange={(e) =>
                  onUpdate({crop: {...crop, y: Number(e.target.value)}})
                }
                className="w-full accent-orange-600"
              />
            </label>
          </div>
        )}
      </div>

      {/* Image Filters */}
      <div className="space-y-1.5 rounded-md border border-slate-200 bg-slate-50/70 p-2 dark:border-slate-800 dark:bg-slate-950/50">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
            Adjustments
          </span>
          {element.filters && !disabled && (
            <button
              type="button"
              onClick={() => onUpdate({filters: undefined})}
              className="text-[10px] font-medium text-orange-600 hover:underline"
            >
              Reset
            </button>
          )}
        </div>
        <label className="block text-[10px] text-slate-500">
          Brightness ({Math.round((filters.brightness ?? 0) * 100)}%)
          <input
            type="range"
            min={-0.5}
            max={0.5}
            step={0.05}
            disabled={disabled}
            value={filters.brightness ?? 0}
            onChange={(e) => onUpdate({filters: {...filters, brightness: Number(e.target.value)}})}
            className="w-full accent-orange-600"
          />
        </label>
        <label className="block text-[10px] text-slate-500">
          Contrast ({Math.round(filters.contrast ?? 0)}%)
          <input
            type="range"
            min={-50}
            max={50}
            step={5}
            disabled={disabled}
            value={filters.contrast ?? 0}
            onChange={(e) => onUpdate({filters: {...filters, contrast: Number(e.target.value)}})}
            className="w-full accent-orange-600"
          />
        </label>
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              disabled={disabled}
              checked={(filters.grayscale ?? 0) >= 0.5}
              onChange={(e) =>
                onUpdate({filters: {...filters, grayscale: e.target.checked ? 1 : 0}})
              }
            />
            Grayscale
          </label>
          <label className="flex items-center gap-1 text-[10px] text-slate-500">
            Blur
            <input
              type="number"
              min={0}
              max={12}
              disabled={disabled}
              value={filters.blur ?? 0}
              onChange={(e) =>
                onUpdate({
                  filters: {
                    ...filters,
                    blur: Math.max(0, Math.min(12, Number(e.target.value) || 0)),
                  },
                })
              }
              className="w-12 rounded border border-slate-300 bg-white px-1 py-0.5 text-right font-mono text-[11px] dark:border-slate-700 dark:bg-slate-950"
            />
          </label>
        </div>
      </div>

      {/* Image Border */}
      <div className="grid grid-cols-2 gap-1.5">
        <div>
          <label className="mb-0.5 block text-[10px] text-slate-500">Frame Color</label>
          <input
            type="color"
            disabled={disabled}
            aria-label="Image border color"
            value={
              element.borderColor && element.borderColor !== 'transparent'
                ? element.borderColor
                : '#CBD5E1'
            }
            onChange={(e) =>
              onUpdate({
                borderColor: e.target.value,
                borderWidth: Math.max(2, element.borderWidth || 2),
              })
            }
            className="h-7 w-full cursor-pointer rounded border border-slate-300 dark:border-slate-700"
          />
        </div>
        <div>
          <label className="mb-0.5 block text-[10px] text-slate-500">Frame Width</label>
          <input
            type="number"
            min={0}
            max={20}
            disabled={disabled}
            value={element.borderWidth ?? 0}
            onChange={(e) =>
              onUpdate({borderWidth: Math.max(0, Math.min(20, Number(e.target.value) || 0))})
            }
            className="h-7 w-full rounded border border-slate-300 bg-white px-2 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
          />
        </div>
      </div>
    </div>
  );
};
