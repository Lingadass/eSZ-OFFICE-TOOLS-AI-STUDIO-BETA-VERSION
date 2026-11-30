import React from 'react';
import {getSlideTheme} from '../slidesPure';
import {
  SHAPE_CATALOG,
  getCurvedConnectorSvgPath,
  getShapePolygonPoints,
  getThemeColorSwatches,
  isLineLikeShape,
  polygonPointsToSvgString,
} from '../slidesShapes';
import type {ShapeElement, ShapeKind, SlideElement, StrokeDashStyle} from '../slidesTypes';

interface ShapePropertiesSectionProps {
  element: ShapeElement;
  themeId?: string;
  disabled: boolean;
  onUpdate: (patch: Partial<SlideElement>) => void;
}

export const ShapeGlyph: React.FC<{kind: ShapeKind; className?: string}> = ({
  kind,
  className = 'h-4 w-4',
}) => {
  const poly = getShapePolygonPoints(kind, 24, 24);
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      {kind === 'rect' && <rect x={2} y={5} width={20} height={14} fill="currentColor" />}
      {kind === 'rounded-rect' && (
        <rect x={2} y={5} width={20} height={14} rx={4} fill="currentColor" />
      )}
      {kind === 'ellipse' && <ellipse cx={12} cy={12} rx={10} ry={8} fill="currentColor" />}
      {poly && <polygon points={polygonPointsToSvgString(poly)} fill="currentColor" />}
      {kind === 'line' && (
        <line x1={2} y1={12} x2={22} y2={12} stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" />
      )}
      {kind === 'curved-line' && (
        <path
          d={getCurvedConnectorSvgPath(24, 24)}
          fill="none"
          stroke="currentColor"
          strokeWidth={2.5}
          strokeLinecap="round"
        />
      )}
    </svg>
  );
};

export const ShapePropertiesSection: React.FC<ShapePropertiesSectionProps> = ({
  element,
  themeId = 'executive-slate',
  disabled,
  onUpdate,
}) => {
  const theme = getSlideTheme(themeId);
  const swatches = getThemeColorSwatches(theme);
  const lineLike = isLineLikeShape(element.shapeKind);
  const fillMode: 'solid' | 'gradient' = element.gradientFill ? 'gradient' : 'solid';

  return (
    <div className="space-y-2.5 border-t border-slate-200 pt-2.5 dark:border-slate-800">
      {/* Shape Type Switcher */}
      <div>
        <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
          Shape Geometry
        </label>
        <div className="grid grid-cols-6 gap-1">
          {SHAPE_CATALOG.map((item) => {
            const active = element.shapeKind === item.kind;
            return (
              <button
                key={item.kind}
                type="button"
                disabled={disabled}
                title={item.label}
                aria-label={`Change shape to ${item.label}`}
                aria-pressed={active}
                onClick={() => onUpdate({shapeKind: item.kind})}
                className={`inline-flex h-7 items-center justify-center rounded border transition-colors ${
                  active
                    ? 'border-orange-500 bg-orange-50 text-orange-700 dark:border-orange-500 dark:bg-orange-950/60 dark:text-orange-300'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <ShapeGlyph kind={item.kind} className="h-3.5 w-3.5" />
              </button>
            );
          })}
        </div>
      </div>

      {/* Fill: Solid vs Linear Gradient */}
      {!lineLike && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">Fill</span>
            <div className="inline-flex rounded-md border border-slate-200 p-0.5 text-[10px] dark:border-slate-700">
              <button
                type="button"
                disabled={disabled}
                onClick={() => onUpdate({gradientFill: undefined})}
                className={`rounded px-1.5 py-0.5 ${
                  fillMode === 'solid'
                    ? 'bg-orange-600 font-semibold text-white'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                Solid
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  onUpdate({
                    gradientFill: element.gradientFill ?? {
                      type: 'linear',
                      from: element.fill || theme.primary,
                      to: theme.accent,
                      angle: 135,
                    },
                  })
                }
                className={`rounded px-1.5 py-0.5 ${
                  fillMode === 'gradient'
                    ? 'bg-orange-600 font-semibold text-white'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                Gradient
              </button>
            </div>
          </div>

          {fillMode === 'solid' ? (
            <>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  disabled={disabled}
                  aria-label="Shape fill color"
                  value={element.fill && element.fill !== 'transparent' ? element.fill : '#1D4ED8'}
                  onChange={(e) => onUpdate({fill: e.target.value, gradientFill: undefined})}
                  className="h-7 w-10 cursor-pointer rounded border border-slate-300 dark:border-slate-700"
                />
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onUpdate({fill: 'transparent', gradientFill: undefined})}
                  className="rounded border border-slate-200 px-2 py-1 text-[10px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  No Fill
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {swatches.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    disabled={disabled}
                    title={`Shape fill ${hex}`}
                    onClick={() => onUpdate({fill: hex, gradientFill: undefined})}
                    className="h-4 w-4 rounded-sm border border-black/15 transition-transform hover:scale-110"
                    style={{backgroundColor: hex}}
                  />
                ))}
              </div>
            </>
          ) : (
            <div className="space-y-1.5">
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="color"
                  disabled={disabled}
                  aria-label="Shape gradient start"
                  value={element.gradientFill?.from ?? theme.primary}
                  onChange={(e) =>
                    onUpdate({
                      gradientFill: {
                        type: 'linear',
                        from: e.target.value,
                        to: element.gradientFill?.to ?? theme.accent,
                        angle: element.gradientFill?.angle ?? 135,
                      },
                    })
                  }
                  className="h-7 w-full cursor-pointer rounded border border-slate-300 dark:border-slate-700"
                />
                <input
                  type="color"
                  disabled={disabled}
                  aria-label="Shape gradient end"
                  value={element.gradientFill?.to ?? theme.accent}
                  onChange={(e) =>
                    onUpdate({
                      gradientFill: {
                        type: 'linear',
                        from: element.gradientFill?.from ?? theme.primary,
                        to: e.target.value,
                        angle: element.gradientFill?.angle ?? 135,
                      },
                    })
                  }
                  className="h-7 w-full cursor-pointer rounded border border-slate-300 dark:border-slate-700"
                />
              </div>
              <input
                type="range"
                min={0}
                max={360}
                step={15}
                disabled={disabled}
                aria-label="Shape gradient angle"
                value={element.gradientFill?.angle ?? 135}
                onChange={(e) =>
                  onUpdate({
                    gradientFill: {
                      type: 'linear',
                      from: element.gradientFill?.from ?? theme.primary,
                      to: element.gradientFill?.to ?? theme.accent,
                      angle: Number(e.target.value),
                    },
                  })
                }
                className="w-full accent-orange-600"
              />
            </div>
          )}
        </div>
      )}

      {/* Stroke Color, Width & Dash Style */}
      <div className="space-y-1.5">
        <div className="grid grid-cols-2 gap-1.5">
          <div>
            <label className="mb-0.5 block text-[10px] text-slate-500">
              {lineLike ? 'Line Color' : 'Stroke Color'}
            </label>
            <input
              type="color"
              disabled={disabled}
              aria-label="Shape stroke color"
              value={
                element.stroke && element.stroke !== 'transparent'
                  ? element.stroke
                  : lineLike
                    ? element.fill || theme.primary
                    : '#0F172A'
              }
              onChange={(e) =>
                onUpdate(
                  lineLike
                    ? {fill: e.target.value, stroke: e.target.value, strokeWidth: Math.max(2, element.strokeWidth || 3)}
                    : {stroke: e.target.value, strokeWidth: Math.max(2, element.strokeWidth || 2)},
                )
              }
              className="h-7 w-full cursor-pointer rounded border border-slate-300 dark:border-slate-700"
            />
          </div>
          <div>
            <label className="mb-0.5 block text-[10px] text-slate-500">Stroke Width</label>
            <input
              type="number"
              min={0}
              max={24}
              disabled={disabled}
              aria-label="Stroke width"
              value={element.strokeWidth}
              onChange={(e) =>
                onUpdate({strokeWidth: Math.max(0, Math.min(24, Number(e.target.value) || 0))})
              }
              className="h-7 w-full rounded border border-slate-300 bg-white px-2 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1">
          {(['solid', 'dashed', 'dotted'] as StrokeDashStyle[]).map((style) => (
            <button
              key={style}
              type="button"
              disabled={disabled}
              onClick={() => onUpdate({dashStyle: style})}
              className={`rounded border py-1 text-[10px] font-medium capitalize ${
                (element.dashStyle ?? 'solid') === style
                  ? 'border-orange-500 bg-orange-50 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {style}
            </button>
          ))}
        </div>
      </div>

      {/* Corner Radius for Rect / Rounded Rect */}
      {(element.shapeKind === 'rect' || element.shapeKind === 'rounded-rect') && (
        <div>
          <label className="mb-0.5 block text-[10px] text-slate-500">Corner Radius (px)</label>
          <input
            type="number"
            min={0}
            max={120}
            disabled={disabled}
            value={element.cornerRadius ?? (element.shapeKind === 'rounded-rect' ? 12 : 0)}
            onChange={(e) =>
              onUpdate({cornerRadius: Math.max(0, Math.min(120, Number(e.target.value) || 0))})
            }
            className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
          />
        </div>
      )}

      {/* Shape Label */}
      {!lineLike && (
        <div className="space-y-1.5">
          <label className="block text-[10px] text-slate-500">Shape Label</label>
          <input
            type="text"
            disabled={disabled}
            value={element.label ?? ''}
            onChange={(e) => onUpdate({label: e.target.value})}
            placeholder="Optional centered label"
            className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
          />
          {element.label && (
            <div className="flex items-center gap-1.5">
              <input
                type="color"
                disabled={disabled}
                aria-label="Shape label color"
                value={element.labelColor || '#FFFFFF'}
                onChange={(e) => onUpdate({labelColor: e.target.value})}
                className="h-7 w-8 shrink-0 cursor-pointer rounded border border-slate-300 dark:border-slate-700"
              />
              <input
                type="number"
                min={10}
                max={64}
                disabled={disabled}
                aria-label="Shape label size"
                value={element.labelFontSize ?? 15}
                onChange={(e) =>
                  onUpdate({
                    labelFontSize: Math.max(10, Math.min(64, Number(e.target.value) || 15)),
                  })
                }
                className="h-7 w-16 rounded border border-slate-300 bg-white px-2 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
              />
              <button
                type="button"
                disabled={disabled}
                onClick={() => onUpdate({labelBold: element.labelBold === false})}
                className={`h-7 flex-1 rounded border text-[11px] font-bold ${
                  element.labelBold !== false
                    ? 'border-orange-500 bg-orange-50 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300'
                    : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                Bold
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
