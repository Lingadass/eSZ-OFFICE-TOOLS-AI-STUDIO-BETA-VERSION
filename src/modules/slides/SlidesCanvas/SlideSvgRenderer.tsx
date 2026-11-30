import React from 'react';
import {resolveImageSrc} from '../slidesMigrate';
import {formatListDisplayText, getSlideTheme} from '../slidesPure';
import {
  fitTextToSlideBox,
  getSlideDimensions,
  getSlideFontCssStack,
} from '../slidesTextFit';
import type {
  SlideAspectRatio,
  SlideElement,
  SlideItem,
  SlideMasterSettings,
  SlideTheme,
} from '../slidesTypes';

function renderSvgElement(
  el: SlideElement,
  theme: SlideTheme,
  assets?: Record<string, string>,
): React.ReactNode {
  if (el.hidden) return null;

  const flipTransform =
    el.flipX || el.flipY
      ? ` translate(${el.flipX ? el.width : 0}, ${el.flipY ? el.height : 0}) scale(${el.flipX ? -1 : 1}, ${el.flipY ? -1 : 1})`
      : '';
  const baseTransform = `translate(${el.x}, ${el.y}) rotate(${el.rotation || 0})${flipTransform}`;

  if (el.type === 'group') {
    return (
      <g key={el.id} transform={baseTransform} opacity={el.opacity ?? 1}>
        {el.children.map((child) => renderSvgElement(child, theme, assets))}
      </g>
    );
  }

  if (el.type === 'shape') {
    const strokeColor = el.stroke && el.stroke !== 'transparent' ? el.stroke : 'none';
    return (
      <g key={el.id} transform={baseTransform} opacity={el.opacity ?? 1}>
        {(el.shapeKind === 'rect' || el.shapeKind === 'rounded-rect') && (
          <rect
            width={el.width}
            height={el.height}
            rx={el.shapeKind === 'rounded-rect' ? (el.cornerRadius ?? 12) : 0}
            fill={el.fill}
            stroke={strokeColor}
            strokeWidth={el.strokeWidth}
          />
        )}
        {el.shapeKind === 'ellipse' && (
          <ellipse
            cx={el.width / 2}
            cy={el.height / 2}
            rx={el.width / 2}
            ry={el.height / 2}
            fill={el.fill}
            stroke={strokeColor}
            strokeWidth={el.strokeWidth}
          />
        )}
        {el.shapeKind === 'triangle' && (
          <polygon
            points={`${el.width / 2},4 ${el.width - 4},${el.height - 4} 4,${el.height - 4}`}
            fill={el.fill}
            stroke={strokeColor}
            strokeWidth={el.strokeWidth}
          />
        )}
        {el.shapeKind === 'diamond' && (
          <polygon
            points={`${el.width / 2},2 ${el.width - 2},${el.height / 2} ${el.width / 2},${el.height - 2} 2,${el.height / 2}`}
            fill={el.fill}
            stroke={strokeColor}
            strokeWidth={el.strokeWidth}
          />
        )}
        {el.shapeKind === 'arrow-right' && (
          <polygon
            points={`0,${el.height * 0.28} ${el.width * 0.68},${el.height * 0.28} ${el.width * 0.68},0 ${el.width},${el.height / 2} ${el.width * 0.68},${el.height} ${el.width * 0.68},${el.height * 0.72} 0,${el.height * 0.72}`}
            fill={el.fill}
          />
        )}
        {el.shapeKind === 'line' && (
          <line
            x1={0}
            y1={el.height / 2}
            x2={el.width}
            y2={el.height / 2}
            stroke={el.fill || theme.primary}
            strokeWidth={Math.max(3, el.strokeWidth || 3)}
            strokeLinecap="round"
          />
        )}
        {el.label && el.shapeKind !== 'line' && (
          <text
            x={el.width / 2}
            y={el.height / 2 + 5}
            textAnchor="middle"
            fontSize={15}
            fontWeight={700}
            fontFamily="Plus Jakarta Sans, sans-serif"
            fill={el.labelColor || '#FFFFFF'}
          >
            {el.label}
          </text>
        )}
      </g>
    );
  }

  if (el.type === 'text') {
    const display = formatListDisplayText(el.text, el.listStyle);
    const fit = fitTextToSlideBox({
      text: el.text,
      listStyle: el.listStyle,
      width: el.width,
      height: el.height,
      fontSize: el.fontSize,
      lineHeight: el.lineHeight ?? 1.35,
      padding: el.padding ?? 4,
      bold: el.bold,
      italic: el.italic,
      fontFamily: el.fontFamily,
      allowAutoShrink: el.autoShrink !== false,
    });
    const fontStack = getSlideFontCssStack(el.fontFamily);
    return (
      <g key={el.id} transform={baseTransform} opacity={el.opacity ?? 1}>
        {el.fill && el.fill !== 'transparent' && (
          <rect width={el.width} height={el.height} rx={4} fill={el.fill} />
        )}
        <foreignObject x={0} y={0} width={el.width} height={el.height}>
          <div
            style={{
              width: '100%',
              height: '100%',
              padding: `${el.padding ?? 4}px`,
              fontFamily: fontStack,
              fontSize: `${fit.fittedFontSize}px`,
              fontWeight: el.bold ? 700 : 400,
              fontStyle: el.italic ? 'italic' : 'normal',
              textDecoration: el.underline ? 'underline' : 'none',
              textAlign: el.align ?? 'left',
              color: el.color,
              lineHeight: fit.fittedLineHeight,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              overflow: 'hidden',
              boxSizing: 'border-box',
            }}
          >
            {display}
          </div>
        </foreignObject>
      </g>
    );
  }

  if (el.type === 'image') {
    const src = resolveImageSrc(el, assets);
    if (!src) {
      return (
        <g key={el.id} transform={baseTransform} opacity={el.opacity ?? 1}>
          <rect
            width={el.width}
            height={el.height}
            rx={el.cornerRadius ?? 8}
            fill="#E2E8F0"
            stroke="#94A3B8"
            strokeDasharray="6 4"
          />
        </g>
      );
    }
    return (
      <g key={el.id} transform={baseTransform} opacity={el.opacity ?? 1}>
        <image
          href={src}
          x={0}
          y={0}
          width={el.width}
          height={el.height}
          preserveAspectRatio="none"
        />
      </g>
    );
  }

  if (el.type === 'table') {
    const rCount = Math.max(1, el.rows.length);
    const cCount = Math.max(1, el.rows[0]?.length ?? 1);
    const rh = el.height / rCount;
    const cw = el.width / cCount;
    return (
      <g key={el.id} transform={baseTransform} opacity={el.opacity ?? 1}>
        {el.rows.map((row, rIdx) =>
          row.map((cell, cIdx) => (
            <g key={`${rIdx}-${cIdx}`} transform={`translate(${cIdx * cw}, ${rIdx * rh})`}>
              <rect
                width={cw}
                height={rh}
                fill={rIdx === 0 ? el.headerBg : el.cellBg}
                stroke={el.borderColor}
                strokeWidth={1}
              />
              <text
                x={8}
                y={rh / 2 + 4}
                fontSize={Math.min(14, el.fontSize)}
                fontWeight={rIdx === 0 ? 700 : 400}
                fill={rIdx === 0 ? el.headerColor : el.cellColor}
              >
                {cell.slice(0, 26)}
              </text>
            </g>
          )),
        )}
      </g>
    );
  }

  if (el.type === 'chart') {
    const vals = el.values.length > 0 ? el.values : [10, 20, 30];
    const maxVal = Math.max(1, ...vals);
    const plotW = Math.max(40, el.width - 56);
    const plotH = Math.max(40, el.height - 76);
    return (
      <g key={el.id} transform={baseTransform} opacity={el.opacity ?? 1}>
        <rect
          width={el.width}
          height={el.height}
          rx={10}
          fill="#FFFFFF"
          stroke="#E2E8F0"
          strokeWidth={1.2}
        />
        <text x={16} y={26} fontSize={14} fontWeight={700} fill="#0F172A">
          {el.title}
        </text>
        {el.chartKind === 'bar' &&
          vals.map((v, i) => {
            const slot = plotW / vals.length;
            const bw = Math.max(12, slot * 0.56);
            const bh = Math.max(4, (Math.max(0, v) / maxVal) * plotH);
            return (
              <g key={i}>
                <rect
                  x={32 + i * slot + (slot - bw) / 2}
                  y={42 + plotH - bh}
                  width={bw}
                  height={bh}
                  rx={3}
                  fill={el.colors[i % el.colors.length] ?? theme.primary}
                />
                <text
                  x={32 + i * slot + slot / 2}
                  y={42 + plotH + 18}
                  textAnchor="middle"
                  fontSize={11}
                  fill="#475569"
                >
                  {(el.labels[i] ?? '').slice(0, 11)}
                </text>
              </g>
            );
          })}
        {el.chartKind === 'line' && (
          <polyline
            fill="none"
            stroke={el.colors[0] ?? theme.primary}
            strokeWidth={3}
            points={vals
              .map((v, i) => {
                const px = 32 + ((i + 0.5) / vals.length) * plotW;
                const py = 42 + plotH - (Math.max(0, v) / maxVal) * plotH;
                return `${px},${py}`;
              })
              .join(' ')}
          />
        )}
        {el.chartKind === 'pie' && (
          <circle
            cx={el.width / 2}
            cy={el.height / 2 + 12}
            r={Math.min(plotW, plotH) * 0.42}
            fill={el.colors[0] ?? theme.primary}
          />
        )}
      </g>
    );
  }

  return null;
}

/**
 * Pure vector SVG slide renderer used for Filmstrip thumbnails, Slide Sorter, and Presenter View.
 */
export const SlideSvgRenderer: React.FC<{
  slide: SlideItem;
  slideIndex: number;
  slideCount: number;
  themeId: string;
  aspectRatio?: SlideAspectRatio;
  master: SlideMasterSettings;
  assets?: Record<string, string>;
  className?: string;
}> = React.memo(
  ({slide, slideIndex, slideCount, themeId, aspectRatio = '16:9', master, assets, className}) => {
    const theme = getSlideTheme(themeId);
    const dims = getSlideDimensions(aspectRatio);
    const slideW = dims.width;
    const slideH = dims.height;

    return (
      <svg
        viewBox={`0 0 ${slideW} ${slideH}`}
        className={className ?? 'h-full w-full select-none'}
        role="img"
        aria-label={`Slide ${slideIndex + 1}`}
      >
        <rect width={slideW} height={slideH} fill={slide.background || '#FFFFFF'} />
        {master.showAccentBar && <rect width={slideW} height={6} fill={theme.primary} />}

        {slide.elements.map((el) => renderSvgElement(el, theme, assets))}

        {master.footerText.trim() && (
          <text x={42} y={slideH - 16} fontSize={11} fill={theme.mutedColor}>
            {master.footerText}
          </text>
        )}
        {master.showSlideNumbers && (
          <text
            x={slideW - 42}
            y={slideH - 16}
            textAnchor="end"
            fontSize={11}
            fill={theme.mutedColor}
          >
            {slideIndex + 1} / {slideCount}
          </text>
        )}
      </svg>
    );
  },
);
SlideSvgRenderer.displayName = 'SlideSvgRenderer';
