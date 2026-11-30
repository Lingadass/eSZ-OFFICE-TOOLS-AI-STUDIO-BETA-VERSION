import React from 'react';
import {resolveImageSrc} from '../slidesMigrate';
import {formatListDisplayText, getSlideTheme} from '../slidesPure';
import {
  applyTextTransform,
  buildImageCssFilter,
  getCurvedConnectorSvgPath,
  getEffectiveCornerRadius,
  getShapePolygonPoints,
  getStrokeDashArray,
  gradientAngleToSvgCoords,
  isLineLikeShape,
  polygonPointsToSvgString,
} from '../slidesShapes';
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
  scopeId: string,
  assets?: Record<string, string>,
): React.ReactNode {
  if (el.hidden) return null;

  const flipTransform =
    el.flipX || el.flipY
      ? ` translate(${el.flipX ? el.width : 0}, ${el.flipY ? el.height : 0}) scale(${el.flipX ? -1 : 1}, ${el.flipY ? -1 : 1})`
      : '';
  const baseTransform = `translate(${el.x}, ${el.y}) rotate(${el.rotation || 0})${flipTransform}`;
  const shadowFilterId = el.shadow?.enabled ? `${scopeId}-sh-${el.id}` : undefined;

  const shadowDef = el.shadow?.enabled ? (
    <defs>
      <filter id={shadowFilterId} x="-30%" y="-30%" width="160%" height="160%">
        <feDropShadow
          dx={el.shadow.offsetX ?? 0}
          dy={el.shadow.offsetY ?? 6}
          stdDeviation={Math.max(0.5, (el.shadow.blur ?? 14) / 2.2)}
          floodColor={el.shadow.color || '#0F172A'}
          floodOpacity={el.shadow.opacity ?? 0.22}
        />
      </filter>
    </defs>
  ) : null;

  if (el.type === 'group') {
    return (
      <g key={el.id} transform={baseTransform} opacity={el.opacity ?? 1}>
        {el.children.map((child) => renderSvgElement(child, theme, scopeId, assets))}
      </g>
    );
  }

  if (el.type === 'shape') {
    const strokeColor = el.stroke && el.stroke !== 'transparent' ? el.stroke : 'none';
    const dashArr = getStrokeDashArray(el.dashStyle, el.strokeWidth);
    const strokeDasharray = dashArr ? dashArr.join(' ') : undefined;
    const gradId = el.gradientFill ? `${scopeId}-gr-${el.id}` : undefined;
    const gradCoords = el.gradientFill ? gradientAngleToSvgCoords(el.gradientFill.angle) : null;
    const fillAttr = gradId
      ? `url(#${gradId})`
      : el.fill && el.fill !== 'transparent'
        ? el.fill
        : 'none';
    const polygonPoints = getShapePolygonPoints(el.shapeKind, el.width, el.height);
    const lineLike = isLineLikeShape(el.shapeKind);
    const labelY = el.shapeKind === 'callout' ? el.height * 0.38 : el.height / 2;

    return (
      <g
        key={el.id}
        transform={baseTransform}
        opacity={el.opacity ?? 1}
        filter={shadowFilterId ? `url(#${shadowFilterId})` : undefined}
      >
        {shadowDef}
        {el.gradientFill && gradId && gradCoords && (
          <defs>
            <linearGradient
              id={gradId}
              x1={gradCoords.x1}
              y1={gradCoords.y1}
              x2={gradCoords.x2}
              y2={gradCoords.y2}
            >
              <stop offset="0%" stopColor={el.gradientFill.from} />
              <stop offset="100%" stopColor={el.gradientFill.to} />
            </linearGradient>
          </defs>
        )}

        {(el.shapeKind === 'rect' || el.shapeKind === 'rounded-rect') && (
          <rect
            width={el.width}
            height={el.height}
            rx={el.shapeKind === 'rounded-rect' ? (el.cornerRadius ?? 12) : (el.cornerRadius ?? 0)}
            fill={fillAttr}
            stroke={strokeColor}
            strokeWidth={el.strokeWidth}
            strokeDasharray={strokeDasharray}
          />
        )}

        {el.shapeKind === 'ellipse' && (
          <ellipse
            cx={el.width / 2}
            cy={el.height / 2}
            rx={el.width / 2}
            ry={el.height / 2}
            fill={fillAttr}
            stroke={strokeColor}
            strokeWidth={el.strokeWidth}
            strokeDasharray={strokeDasharray}
          />
        )}

        {polygonPoints && (
          <polygon
            points={polygonPointsToSvgString(polygonPoints)}
            fill={fillAttr}
            stroke={strokeColor}
            strokeWidth={el.strokeWidth}
            strokeLinejoin="round"
            strokeDasharray={strokeDasharray}
          />
        )}

        {el.shapeKind === 'line' && (
          <line
            x1={0}
            y1={el.height / 2}
            x2={el.width}
            y2={el.height / 2}
            stroke={strokeColor !== 'none' ? strokeColor : el.fill || theme.primary}
            strokeWidth={Math.max(3, el.strokeWidth || 3)}
            strokeLinecap="round"
            strokeDasharray={strokeDasharray}
          />
        )}

        {el.shapeKind === 'curved-line' && (
          <path
            d={getCurvedConnectorSvgPath(el.width, el.height)}
            fill="none"
            stroke={strokeColor !== 'none' ? strokeColor : el.fill || theme.primary}
            strokeWidth={Math.max(3, el.strokeWidth || 3)}
            strokeLinecap="round"
            strokeDasharray={strokeDasharray}
          />
        )}

        {el.label && !lineLike && (
          <text
            x={el.width / 2}
            y={labelY + (el.labelFontSize ?? 15) * 0.34}
            textAnchor="middle"
            fontSize={el.labelFontSize ?? 15}
            fontWeight={el.labelBold === false ? 400 : 700}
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
    const display = applyTextTransform(
      formatListDisplayText(el.text, el.listStyle),
      el.textTransform,
    );
    const fit = fitTextToSlideBox({
      text: display,
      listStyle: 'none',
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
    const textDecoration =
      [el.underline ? 'underline' : '', el.strikethrough ? 'line-through' : '']
        .filter(Boolean)
        .join(' ') || 'none';
    const hasBoxFill = Boolean(el.fill && el.fill !== 'transparent');
    const hasBoxBorder = Boolean(
      el.borderColor && el.borderColor !== 'transparent' && (el.borderWidth ?? 0) > 0,
    );
    const justifyContent =
      el.verticalAlign === 'middle'
        ? 'center'
        : el.verticalAlign === 'bottom'
          ? 'flex-end'
          : 'flex-start';

    return (
      <g
        key={el.id}
        transform={baseTransform}
        opacity={el.opacity ?? 1}
        filter={shadowFilterId ? `url(#${shadowFilterId})` : undefined}
      >
        {shadowDef}
        {(hasBoxFill || hasBoxBorder) && (
          <rect
            width={el.width}
            height={el.height}
            rx={el.cornerRadius ?? 4}
            fill={hasBoxFill ? el.fill : 'none'}
            stroke={hasBoxBorder ? el.borderColor : 'none'}
            strokeWidth={hasBoxBorder ? (el.borderWidth ?? 1) : 0}
          />
        )}
        <foreignObject x={0} y={0} width={el.width} height={el.height}>
          <div
            style={{
              width: '100%',
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              justifyContent,
              padding: `${el.padding ?? 4}px`,
              fontFamily: fontStack,
              fontSize: `${fit.fittedFontSize}px`,
              fontWeight: el.bold ? 700 : 400,
              fontStyle: el.italic ? 'italic' : 'normal',
              textDecoration,
              letterSpacing: el.letterSpacing ? `${el.letterSpacing}px` : undefined,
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
    const radius = getEffectiveCornerRadius(el.maskShape, el.cornerRadius, el.width, el.height);
    const isCircleMask = el.maskShape === 'circle';
    const clipId = `${scopeId}-clip-${el.id}`;
    const cssFilter = buildImageCssFilter(el.filters);
    const hasBorder = Boolean(
      el.borderColor && el.borderColor !== 'transparent' && (el.borderWidth ?? 0) > 0,
    );
    const preserveAspectRatio =
      el.objectFit === 'cover'
        ? 'xMidYMid slice'
        : el.objectFit === 'contain'
          ? 'xMidYMid meet'
          : 'none';

    if (!src) {
      return (
        <g key={el.id} transform={baseTransform} opacity={el.opacity ?? 1}>
          <rect
            width={el.width}
            height={el.height}
            rx={radius || 8}
            fill="#E2E8F0"
            stroke="#94A3B8"
            strokeDasharray="6 4"
          />
        </g>
      );
    }

    // Approximate normalized crop inside SVG clip viewport
    const cropX = el.crop ? el.crop.x : 0;
    const cropY = el.crop ? el.crop.y : 0;
    const cropW = el.crop ? Math.max(0.1, el.crop.width) : 1;
    const cropH = el.crop ? Math.max(0.1, el.crop.height) : 1;
    const imgW = el.width / cropW;
    const imgH = el.height / cropH;
    const imgX = -cropX * imgW;
    const imgY = -cropY * imgH;

    return (
      <g
        key={el.id}
        transform={baseTransform}
        opacity={el.opacity ?? 1}
        filter={shadowFilterId ? `url(#${shadowFilterId})` : undefined}
      >
        {shadowDef}
        <defs>
          <clipPath id={clipId}>
            {isCircleMask ? (
              <ellipse
                cx={el.width / 2}
                cy={el.height / 2}
                rx={el.width / 2}
                ry={el.height / 2}
              />
            ) : (
              <rect width={el.width} height={el.height} rx={radius} />
            )}
          </clipPath>
        </defs>
        <g clipPath={`url(#${clipId})`}>
          <image
            href={src}
            x={imgX}
            y={imgY}
            width={imgW}
            height={imgH}
            preserveAspectRatio={preserveAspectRatio}
            style={cssFilter ? {filter: cssFilter} : undefined}
          />
        </g>
        {hasBorder &&
          (isCircleMask ? (
            <ellipse
              cx={el.width / 2}
              cy={el.height / 2}
              rx={Math.max(2, el.width / 2 - (el.borderWidth ?? 0) / 2)}
              ry={Math.max(2, el.height / 2 - (el.borderWidth ?? 0) / 2)}
              fill="none"
              stroke={el.borderColor}
              strokeWidth={el.borderWidth}
            />
          ) : (
            <rect
              width={el.width}
              height={el.height}
              rx={radius}
              fill="none"
              stroke={el.borderColor}
              strokeWidth={el.borderWidth}
            />
          ))}
      </g>
    );
  }

  if (el.type === 'table') {
    const rCount = Math.max(1, el.rows.length);
    const cCount = Math.max(1, el.rows[0]?.length ?? 1);
    const rh = el.height / rCount;
    const cw = el.width / cCount;
    return (
      <g
        key={el.id}
        transform={baseTransform}
        opacity={el.opacity ?? 1}
        filter={shadowFilterId ? `url(#${shadowFilterId})` : undefined}
      >
        {shadowDef}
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
      <g
        key={el.id}
        transform={baseTransform}
        opacity={el.opacity ?? 1}
        filter={shadowFilterId ? `url(#${shadowFilterId})` : undefined}
      >
        {shadowDef}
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
    const scopeId = `sl-${slide.id}-${slideIndex}`;
    const bgGradId = slide.backgroundGradient ? `${scopeId}-bg-grad` : undefined;
    const bgGradCoords = slide.backgroundGradient
      ? gradientAngleToSvgCoords(slide.backgroundGradient.angle)
      : null;
    const bgImgSrc = slide.backgroundImage
      ? resolveImageSrc(
          {src: slide.backgroundImage.src ?? '', assetId: slide.backgroundImage.assetId},
          assets,
        )
      : '';

    return (
      <svg
        viewBox={`0 0 ${slideW} ${slideH}`}
        className={className ?? 'h-full w-full select-none'}
        role="img"
        aria-label={`Slide ${slideIndex + 1}`}
      >
        {slide.backgroundGradient && bgGradId && bgGradCoords && (
          <defs>
            <linearGradient
              id={bgGradId}
              x1={bgGradCoords.x1}
              y1={bgGradCoords.y1}
              x2={bgGradCoords.x2}
              y2={bgGradCoords.y2}
            >
              <stop offset="0%" stopColor={slide.backgroundGradient.from} />
              <stop offset="100%" stopColor={slide.backgroundGradient.to} />
            </linearGradient>
          </defs>
        )}

        <rect
          width={slideW}
          height={slideH}
          fill={bgGradId ? `url(#${bgGradId})` : slide.background || '#FFFFFF'}
        />

        {bgImgSrc && slide.backgroundImage && (
          <image
            href={bgImgSrc}
            x={0}
            y={0}
            width={slideW}
            height={slideH}
            opacity={slide.backgroundImage.opacity ?? 1}
            preserveAspectRatio={
              slide.backgroundImage.fit === 'contain' ? 'xMidYMid meet' : 'xMidYMid slice'
            }
          />
        )}

        {master.showAccentBar && <rect width={slideW} height={6} fill={theme.primary} />}

        {slide.elements.map((el) => renderSvgElement(el, theme, scopeId, assets))}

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
