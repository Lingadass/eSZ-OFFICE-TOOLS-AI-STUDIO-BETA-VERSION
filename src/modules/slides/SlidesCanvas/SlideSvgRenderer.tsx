import React from 'react';
import {resolveImageSrc, sanitizeSlideLinkUrl} from '../slidesMigrate';
import {getSlideTheme} from '../slidesPure';
import {
  ensureTextParagraphs,
  formatRichListMarker,
  paragraphsToPlainText,
  resolveRunStyle,
} from '../slidesRichText';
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
  SlideElementLink,
  SlideItem,
  SlideMasterSettings,
  SlideTheme,
} from '../slidesTypes';

interface SvgRenderContext {
  interactiveLinks?: boolean;
  onNavigateSlide?: (slideRef: string) => void;
}

function wrapWithElementLink(
  node: React.ReactNode,
  link: SlideElementLink | undefined,
  ctx: SvgRenderContext,
  key: string,
): React.ReactNode {
  if (!link || !ctx.interactiveLinks) return node;
  if (link.type === 'url') {
    const safeUrl = sanitizeSlideLinkUrl(link.value);
    if (!safeUrl) return node;
    return (
      <a
        key={key}
        href={safeUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        style={{cursor: 'pointer'}}
      >
        <title>{safeUrl}</title>
        {node}
      </a>
    );
  }
  return (
    <g
      key={key}
      onClick={(e) => {
        e.stopPropagation();
        ctx.onNavigateSlide?.(link.value);
      }}
      style={{cursor: 'pointer'}}
    >
      <title>{`Go to slide ${link.value}`}</title>
      {node}
    </g>
  );
}

function renderSvgElement(
  el: SlideElement,
  theme: SlideTheme,
  scopeId: string,
  assets: Record<string, string> | undefined,
  ctx: SvgRenderContext,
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
        {el.children.map((child) => renderSvgElement(child, theme, scopeId, assets, ctx))}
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
    const paragraphs = ensureTextParagraphs(el);
    const plainText = paragraphsToPlainText(paragraphs);
    const fit = fitTextToSlideBox({
      text: plainText,
      listStyle: el.listStyle,
      customBullet: el.customBullet,
      width: el.width,
      height: el.height,
      fontSize: el.fontSize,
      lineHeight: el.lineHeight ?? 1.35,
      padding: el.padding ?? 4,
      bold: el.bold,
      italic: el.italic,
      fontFamily: el.fontFamily,
      allowAutoShrink: el.autoShrink !== false,
      autoFitMode: el.autoFitMode,
      columns: el.columns,
      spaceBefore: el.spaceBefore,
      spaceAfter: el.spaceAfter,
    });
    const fontScale = el.fontSize > 0 ? fit.fittedFontSize / el.fontSize : 1;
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

    const listCounters: Record<string, number> = {};
    const columns = el.columns === 2 || el.columns === 3 ? el.columns : 1;

    const textNode = (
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
            dir={el.dir ?? 'ltr'}
            style={{
              width: '100%',
              height: '100%',
              display: columns > 1 ? 'block' : 'flex',
              flexDirection: 'column',
              justifyContent,
              columnCount: columns > 1 ? columns : undefined,
              columnGap: columns > 1 ? '16px' : undefined,
              padding: `${el.padding ?? 4}px`,
              lineHeight: fit.fittedLineHeight,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              overflow: 'hidden',
              boxSizing: 'border-box',
            }}
          >
            {paragraphs.map((para, pIdx) => {
              const pList = para.listStyle ?? el.listStyle ?? 'none';
              const pLevel = Math.max(0, Math.min(4, para.level ?? 0));
              const pDir = para.dir ?? el.dir ?? 'ltr';
              const pAlign = para.align ?? el.align ?? (pDir === 'rtl' ? 'right' : 'left');
              const pSpaceBefore = para.spaceBefore ?? (pIdx > 0 ? (el.spaceBefore ?? 0) : 0);
              const pSpaceAfter = para.spaceAfter ?? (el.spaceAfter ?? 0);
              const hasList = pList !== 'none';
              let marker = '';
              if (hasList) {
                const key = `${pList}:${pLevel}`;
                listCounters[key] = (listCounters[key] ?? 0) + 1;
                marker = formatRichListMarker(
                  pList,
                  listCounters[key],
                  pLevel,
                  para.customBullet ?? el.customBullet,
                );
              }
              const indentPx = (para.indent ?? 0) + pLevel * 20;
              return (
                <div
                  key={pIdx}
                  dir={pDir}
                  style={{
                    textAlign: pAlign,
                    marginTop: pSpaceBefore ? `${pSpaceBefore}px` : undefined,
                    marginBottom: pSpaceAfter ? `${pSpaceAfter}px` : undefined,
                    paddingLeft: pDir === 'ltr' && indentPx ? `${indentPx}px` : undefined,
                    paddingRight: pDir === 'rtl' && indentPx ? `${indentPx}px` : undefined,
                    minHeight: '1em',
                  }}
                >
                  {marker && (
                    <span
                      style={{
                        display: 'inline-block',
                        minWidth: '1.25em',
                        fontFamily: getSlideFontCssStack(el.fontFamily),
                        fontSize: `${fit.fittedFontSize}px`,
                        color: el.color,
                      }}
                    >
                      {marker}{' '}
                    </span>
                  )}
                  {para.runs.map((run, rIdx) => {
                    const resolved = resolveRunStyle(run, el);
                    const effSize =
                      resolved.fontSize *
                      fontScale *
                      (resolved.superscript || resolved.subscript ? 0.68 : 1);
                    const textDecoration =
                      [
                        resolved.underline || resolved.link ? 'underline' : '',
                        resolved.strike ? 'line-through' : '',
                      ]
                        .filter(Boolean)
                        .join(' ') || 'none';
                    const runStyle: React.CSSProperties = {
                      fontFamily: getSlideFontCssStack(resolved.fontFamily),
                      fontSize: `${effSize}px`,
                      fontWeight: resolved.bold ? 700 : 400,
                      fontStyle: resolved.italic ? 'italic' : 'normal',
                      textDecoration,
                      color: resolved.color,
                      backgroundColor: resolved.highlight || undefined,
                      letterSpacing: resolved.letterSpacing
                        ? `${resolved.letterSpacing * fontScale}px`
                        : undefined,
                      verticalAlign: resolved.superscript
                        ? 'super'
                        : resolved.subscript
                          ? 'sub'
                          : 'baseline',
                    };
                    const content = applyTextTransform(run.text, el.textTransform);
                    const activeLink = resolved.link;
                    if (activeLink) {
                      const titleText =
                        activeLink.type === 'url'
                          ? sanitizeSlideLinkUrl(activeLink.value) || activeLink.value
                          : `Go to slide ${activeLink.value}`;
                      if (ctx.interactiveLinks && activeLink.type === 'url') {
                        const safeHref = sanitizeSlideLinkUrl(activeLink.value);
                        if (safeHref) {
                          return (
                            <a
                              key={rIdx}
                              href={safeHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={safeHref}
                              onClick={(e) => e.stopPropagation()}
                              style={{...runStyle, cursor: 'pointer'}}
                            >
                              {content}
                            </a>
                          );
                        }
                      }
                      if (ctx.interactiveLinks && activeLink.type === 'slide') {
                        return (
                          <span
                            key={rIdx}
                            role="link"
                            tabIndex={0}
                            title={titleText}
                            onClick={(e) => {
                              e.stopPropagation();
                              ctx.onNavigateSlide?.(activeLink.value);
                            }}
                            style={{...runStyle, cursor: 'pointer'}}
                          >
                            {content}
                          </span>
                        );
                      }
                      return (
                        <span key={rIdx} title={titleText} style={runStyle}>
                          {content}
                        </span>
                      );
                    }
                    return (
                      <span key={rIdx} style={runStyle}>
                        {content}
                      </span>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </foreignObject>
      </g>
    );

    const hasRunLinks = paragraphs.some((p) => p.runs.some((r) => Boolean(r.link)));
    return !hasRunLinks && el.link
      ? wrapWithElementLink(textNode, el.link, ctx, `lnk-${el.id}`)
      : textNode;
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
  interactiveLinks?: boolean;
  onNavigateSlide?: (slideRef: string) => void;
}> = React.memo(
  ({
    slide,
    slideIndex,
    slideCount,
    themeId,
    aspectRatio = '16:9',
    master,
    assets,
    className,
    interactiveLinks = false,
    onNavigateSlide,
  }) => {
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
    const renderCtx: SvgRenderContext = {interactiveLinks, onNavigateSlide};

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

        {slide.elements.map((el) => {
          const rendered = renderSvgElement(el, theme, scopeId, assets, renderCtx);
          if (el.type !== 'text' && el.link && interactiveLinks) {
            return wrapWithElementLink(rendered, el.link, renderCtx, `el-lnk-${el.id}`);
          }
          return rendered;
        })}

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
