import React from 'react';
import {AlertTriangle, Strikethrough} from 'lucide-react';
import {getSlideTheme} from '../slidesPure';
import {getThemeColorSwatches} from '../slidesShapes';
import {fitTextToSlideBox, getSlideDimensions} from '../slidesTextFit';
import type {
  SlideAspectRatio,
  SlideElement,
  TextElement,
  TextTransformKind,
  TextVerticalAlign,
} from '../slidesTypes';

interface TextPropertiesSectionProps {
  element: TextElement;
  themeId?: string;
  aspectRatio?: SlideAspectRatio;
  disabled: boolean;
  onUpdate: (patch: Partial<SlideElement>) => void;
}

export const TextPropertiesSection: React.FC<TextPropertiesSectionProps> = ({
  element,
  themeId = 'executive-slate',
  aspectRatio = '16:9',
  disabled,
  onUpdate,
}) => {
  const dims = getSlideDimensions(aspectRatio);
  const theme = getSlideTheme(themeId);
  const swatches = getThemeColorSwatches(theme);

  const selectedTextFit = fitTextToSlideBox({
    text: element.text,
    listStyle: element.listStyle,
    width: element.width,
    height: element.height,
    fontSize: element.fontSize,
    lineHeight: element.lineHeight ?? 1.35,
    padding: element.padding ?? 4,
    bold: element.bold,
    italic: element.italic,
    fontFamily: element.fontFamily,
    allowAutoShrink: element.autoShrink !== false,
  });

  return (
    <div className="space-y-2.5 border-t border-slate-200 pt-2.5 dark:border-slate-800">
      <div>
        <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
          Text Content
        </label>
        <textarea
          disabled={disabled}
          aria-label="Selected text content"
          rows={3}
          value={element.text}
          onChange={(e) => onUpdate({text: e.target.value})}
          className="w-full rounded-md border border-slate-300 bg-white p-2 text-xs dark:border-slate-700 dark:bg-slate-950"
        />
      </div>

      {/* Typography Details: Line Height, Letter Spacing, Case & Strikethrough */}
      <div className="grid grid-cols-2 gap-1.5">
        <label className="flex items-center gap-1 rounded border border-slate-200 px-2 py-1 dark:border-slate-800">
          <span className="text-[10px] font-semibold text-slate-400">LINE</span>
          <input
            type="number"
            step={0.1}
            min={0.9}
            max={3}
            disabled={disabled}
            aria-label="Line height"
            value={Number((element.lineHeight ?? 1.35).toFixed(2))}
            onChange={(e) =>
              onUpdate({lineHeight: Math.max(0.9, Math.min(3, Number(e.target.value) || 1.35))})
            }
            className="w-full bg-transparent text-right font-mono text-xs tabular-nums outline-none"
          />
        </label>
        <label className="flex items-center gap-1 rounded border border-slate-200 px-2 py-1 dark:border-slate-800">
          <span className="text-[10px] font-semibold text-slate-400">TRACK</span>
          <input
            type="number"
            step={0.5}
            min={-2}
            max={16}
            disabled={disabled}
            aria-label="Letter spacing"
            value={element.letterSpacing ?? 0}
            onChange={(e) =>
              onUpdate({letterSpacing: Math.max(-2, Math.min(16, Number(e.target.value) || 0))})
            }
            className="w-full bg-transparent text-right font-mono text-xs tabular-nums outline-none"
          />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <div>
          <label className="mb-0.5 block text-[10px] text-slate-500">Vertical Align</label>
          <div className="grid grid-cols-3 gap-0.5 rounded-md border border-slate-200 p-0.5 dark:border-slate-700">
            {(['top', 'middle', 'bottom'] as TextVerticalAlign[]).map((va) => (
              <button
                key={va}
                type="button"
                disabled={disabled}
                onClick={() => onUpdate({verticalAlign: va})}
                className={`rounded py-0.5 text-[10px] capitalize ${
                  (element.verticalAlign ?? 'top') === va
                    ? 'bg-orange-600 font-semibold text-white'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {va.slice(0, 3)}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className="mb-0.5 block text-[10px] text-slate-500">Case / Strike</label>
          <div className="flex gap-1">
            <select
              disabled={disabled}
              aria-label="Text transform"
              value={element.textTransform ?? 'none'}
              onChange={(e) => onUpdate({textTransform: e.target.value as TextTransformKind})}
              className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-1 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="none">Normal</option>
              <option value="uppercase">UPPER</option>
              <option value="lowercase">lower</option>
              <option value="capitalize">Title</option>
            </select>
            <button
              type="button"
              disabled={disabled}
              aria-label="Strikethrough"
              aria-pressed={Boolean(element.strikethrough)}
              onClick={() => onUpdate({strikethrough: !element.strikethrough})}
              className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border ${
                element.strikethrough
                  ? 'border-orange-400 bg-orange-50 text-orange-700 dark:border-orange-700 dark:bg-orange-950/60 dark:text-orange-300'
                  : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <Strikethrough className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Text Fill, Box Fill & Box Border */}
      <div className="grid grid-cols-3 gap-1.5">
        <div>
          <label className="mb-0.5 block text-[10px] text-slate-500">Text</label>
          <input
            type="color"
            disabled={disabled}
            aria-label="Inspector text color"
            value={element.color}
            onChange={(e) => onUpdate({color: e.target.value})}
            className="h-7 w-full cursor-pointer rounded border border-slate-300 dark:border-slate-700"
          />
        </div>
        <div>
          <div className="mb-0.5 flex items-center justify-between text-[10px] text-slate-500">
            <span>Box Fill</span>
            {element.fill && element.fill !== 'transparent' && !disabled && (
              <button
                type="button"
                onClick={() => onUpdate({fill: 'transparent'})}
                className="text-[9px] text-orange-600 hover:underline"
              >
                None
              </button>
            )}
          </div>
          <input
            type="color"
            disabled={disabled}
            aria-label="Inspector text box background"
            value={element.fill && element.fill !== 'transparent' ? element.fill : '#FFFFFF'}
            onChange={(e) => onUpdate({fill: e.target.value})}
            className="h-7 w-full cursor-pointer rounded border border-slate-300 dark:border-slate-700"
          />
        </div>
        <div>
          <div className="mb-0.5 flex items-center justify-between text-[10px] text-slate-500">
            <span>Border</span>
            {(element.borderWidth ?? 0) > 0 && !disabled && (
              <button
                type="button"
                onClick={() => onUpdate({borderColor: 'transparent', borderWidth: 0})}
                className="text-[9px] text-orange-600 hover:underline"
              >
                None
              </button>
            )}
          </div>
          <input
            type="color"
            disabled={disabled}
            aria-label="Text box border color"
            value={
              element.borderColor && element.borderColor !== 'transparent'
                ? element.borderColor
                : '#CBD5E1'
            }
            onChange={(e) =>
              onUpdate({
                borderColor: e.target.value,
                borderWidth: Math.max(1, element.borderWidth || 1.5),
              })
            }
            className="h-7 w-full cursor-pointer rounded border border-slate-300 dark:border-slate-700"
          />
        </div>
      </div>

      {/* Quick Theme Text Swatches */}
      <div className="flex flex-wrap gap-1">
        {swatches.map((hex) => (
          <button
            key={hex}
            type="button"
            disabled={disabled}
            title={`Text color ${hex}`}
            aria-label={`Set text color ${hex}`}
            onClick={() => onUpdate({color: hex})}
            className="h-4 w-4 rounded-sm border border-black/15 transition-transform hover:scale-110"
            style={{backgroundColor: hex}}
          />
        ))}
      </div>

      {/* Auto-shrink & Overflow */}
      <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-[11px] text-slate-700 dark:text-slate-300">
        <input
          type="checkbox"
          disabled={disabled}
          checked={element.autoShrink !== false}
          onChange={(e) => onUpdate({autoShrink: e.target.checked})}
        />
        Auto-shrink text to fit box
      </label>

      {(selectedTextFit.wasAutoShrunk ||
        (element.originalFontSize && element.originalFontSize > element.fontSize)) &&
        !selectedTextFit.stillOverflows && (
          <div className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">
            Auto-fitted to{' '}
            <span className="font-mono font-semibold">{selectedTextFit.fittedFontSize}px</span>
          </div>
        )}

      {selectedTextFit.stillOverflows && (
        <div className="space-y-1.5 rounded-md border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          <div className="flex items-start gap-1.5">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>Text exceeds box height even at minimum font size.</span>
          </div>
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              onUpdate({
                height: Math.min(
                  Math.max(element.height, selectedTextFit.recommendedHeight),
                  Math.max(element.height, dims.height - element.y - 12),
                ),
                hasOverflow: false,
              })
            }
            className="w-full rounded bg-amber-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
          >
            Expand box to fit
          </button>
        </div>
      )}
    </div>
  );
};
