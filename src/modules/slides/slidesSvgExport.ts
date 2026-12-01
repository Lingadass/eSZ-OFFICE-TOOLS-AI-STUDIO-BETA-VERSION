import {resolveSlideFontStack} from './slidesFonts';
import {flattenSlideElementsForExport, resolveImageSrc} from './slidesMigrate';
import {getSlideTheme} from './slidesPure';
import {layoutRichTextElement, paragraphsToPlainText} from './slidesRichText';
import {
  buildImageCssFilter,
  getCurvedConnectorSvgPath,
  getEffectiveCornerRadius,
  getShapePolygonPoints,
  getStrokeDashArray,
  gradientAngleToSvgCoords,
  isLineLikeShape,
  polygonPointsToSvgString,
} from './slidesShapes';
import {fitTextToSlideBox, getSlideDimensions} from './slidesTextFit';
import type {PresentationDeck, SlideElement, SlideItem, SlideTheme} from './slidesTypes';

function escXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function safeCssColor(color: string | undefined, fallback = '#0F172A'): string {
  if (!color) return fallback;
  const trimmed = color.trim();
  if (/^#[0-9A-Fa-f]{3,8}$/.test(trimmed) || trimmed === 'transparent' || trimmed === 'none') {
    return trimmed;
  }
  return fallback;
}

function renderElementSvg(
  el: SlideElement,
  theme: SlideTheme,
  scopeId: string,
  assets?: Record<string, string>,
): string {
  if (el.hidden) return '';

  const flipTransform =
    el.flipX || el.flipY
      ? ` translate(${el.flipX ? el.width : 0}, ${el.flipY ? el.height : 0}) scale(${el.flipX ? -1 : 1}, ${el.flipY ? -1 : 1})`
      : '';
  const transform = `translate(${el.x}, ${el.y}) rotate(${el.rotation || 0})${flipTransform}`;
  const opacity = el.opacity ?? 1;
  const shadowId = el.shadow?.enabled ? `${scopeId}-sh-${escXml(el.id)}` : '';
  const shadowDef = el.shadow?.enabled
    ? `<defs><filter id="${shadowId}" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="${el.shadow.offsetX ?? 0}" dy="${el.shadow.offsetY ?? 6}" stdDeviation="${Math.max(0.5, (el.shadow.blur ?? 14) / 2.2).toFixed(2)}" flood-color="${safeCssColor(el.shadow.color, '#0F172A')}" flood-opacity="${el.shadow.opacity ?? 0.22}"/></filter></defs>`
    : '';
  const filterAttr = shadowId ? ` filter="url(#${shadowId})"` : '';

  if (el.type === 'shape') {
    const strokeColor =
      el.stroke && el.stroke !== 'transparent' ? safeCssColor(el.stroke) : 'none';
    const dashArr = getStrokeDashArray(el.dashStyle, el.strokeWidth);
    const dashAttr = dashArr ? ` stroke-dasharray="${dashArr.join(' ')}"` : '';
    const gradId = el.gradientFill ? `${scopeId}-gr-${escXml(el.id)}` : '';
    const gradCoords = el.gradientFill ? gradientAngleToSvgCoords(el.gradientFill.angle) : null;
    const gradDef =
      el.gradientFill && gradId && gradCoords
        ? `<defs><linearGradient id="${gradId}" x1="${gradCoords.x1}" y1="${gradCoords.y1}" x2="${gradCoords.x2}" y2="${gradCoords.y2}"><stop offset="0%" stop-color="${safeCssColor(el.gradientFill.from, '#1D4ED8')}"/><stop offset="100%" stop-color="${safeCssColor(el.gradientFill.to, '#0EA5E9')}"/></linearGradient></defs>`
        : '';
    const fillAttr = gradId
      ? `url(#${gradId})`
      : el.fill && el.fill !== 'transparent'
        ? safeCssColor(el.fill)
        : 'none';
    const poly = getShapePolygonPoints(el.shapeKind, el.width, el.height);
    const lineLike = isLineLikeShape(el.shapeKind);

    let geom = '';
    if (el.shapeKind === 'rect' || el.shapeKind === 'rounded-rect') {
      const rx = el.shapeKind === 'rounded-rect' ? (el.cornerRadius ?? 12) : (el.cornerRadius ?? 0);
      geom = `<rect width="${el.width}" height="${el.height}" rx="${rx}" fill="${fillAttr}" stroke="${strokeColor}" stroke-width="${el.strokeWidth}"${dashAttr}/>`;
    } else if (el.shapeKind === 'ellipse') {
      geom = `<ellipse cx="${el.width / 2}" cy="${el.height / 2}" rx="${el.width / 2}" ry="${el.height / 2}" fill="${fillAttr}" stroke="${strokeColor}" stroke-width="${el.strokeWidth}"${dashAttr}/>`;
    } else if (poly) {
      geom = `<polygon points="${polygonPointsToSvgString(poly)}" fill="${fillAttr}" stroke="${strokeColor}" stroke-width="${el.strokeWidth}" stroke-linejoin="round"${dashAttr}/>`;
    } else if (el.shapeKind === 'line') {
      const lineStroke = strokeColor !== 'none' ? strokeColor : safeCssColor(el.fill, theme.primary);
      geom = `<line x1="0" y1="${el.height / 2}" x2="${el.width}" y2="${el.height / 2}" stroke="${lineStroke}" stroke-width="${Math.max(3, el.strokeWidth || 3)}" stroke-linecap="round"${dashAttr}/>`;
    } else if (el.shapeKind === 'curved-line') {
      const lineStroke = strokeColor !== 'none' ? strokeColor : safeCssColor(el.fill, theme.primary);
      geom = `<path d="${getCurvedConnectorSvgPath(el.width, el.height)}" fill="none" stroke="${lineStroke}" stroke-width="${Math.max(3, el.strokeWidth || 3)}" stroke-linecap="round"${dashAttr}/>`;
    }

    const labelY = el.shapeKind === 'callout' ? el.height * 0.38 : el.height / 2;
    const labelFontStack = escXml(resolveSlideFontStack(theme.headingFont));
    const labelXml =
      el.label && !lineLike
        ? `<text x="${el.width / 2}" y="${labelY + (el.labelFontSize ?? 15) * 0.34}" text-anchor="middle" font-size="${el.labelFontSize ?? 15}" font-weight="${el.labelBold === false ? 400 : 700}" font-family="${labelFontStack}" fill="${safeCssColor(el.labelColor, '#FFFFFF')}">${escXml(el.label)}</text>`
        : '';

    return `<g transform="${transform}" opacity="${opacity}"${filterAttr}>${shadowDef}${gradDef}${geom}${labelXml}</g>`;
  }

  if (el.type === 'text') {
    const plain = el.paragraphs ? paragraphsToPlainText(el.paragraphs) : el.text;
    const fit = fitTextToSlideBox({
      text: plain,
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
    const layout = layoutRichTextElement(el, fontScale);
    const hasBoxFill = Boolean(el.fill && el.fill !== 'transparent');
    const hasBoxBorder = Boolean(
      el.borderColor && el.borderColor !== 'transparent' && (el.borderWidth ?? 0) > 0,
    );
    const boxRect =
      hasBoxFill || hasBoxBorder
        ? `<rect width="${el.width}" height="${el.height}" rx="${el.cornerRadius ?? 4}" fill="${hasBoxFill ? safeCssColor(el.fill) : 'none'}" stroke="${hasBoxBorder ? safeCssColor(el.borderColor) : 'none'}" stroke-width="${hasBoxBorder ? (el.borderWidth ?? 1) : 0}"/>`
        : '';

    const textClipId = `${scopeId}-txtclip-${escXml(el.id)}`;
    const segXml = layout.segments
      .map((seg) => {
        const baselineY = seg.y + seg.fontSize * 0.88;
        const fill = safeCssColor(seg.color, '#0F172A');
        const hlXml = seg.highlight
          ? `<rect x="${seg.x.toFixed(2)}" y="${seg.y.toFixed(2)}" width="${seg.width.toFixed(2)}" height="${seg.height.toFixed(2)}" rx="2" fill="${safeCssColor(seg.highlight, '#FEF08A')}"/>`
          : '';
        const letterAttr = seg.letterSpacing ? ` letter-spacing="${seg.letterSpacing.toFixed(2)}"` : '';
        const txtXml = `<text x="${seg.x.toFixed(2)}" y="${baselineY.toFixed(2)}" font-family="${escXml(seg.fontStack)}" font-size="${seg.fontSize.toFixed(2)}" font-weight="${seg.bold ? 700 : 400}" font-style="${seg.italic ? 'italic' : 'normal'}" fill="${fill}"${letterAttr}>${escXml(seg.text)}</text>`;
        const uLine = seg.underline
          ? `<line x1="${seg.x.toFixed(2)}" y1="${(baselineY + 2).toFixed(2)}" x2="${(seg.x + seg.width).toFixed(2)}" y2="${(baselineY + 2).toFixed(2)}" stroke="${fill}" stroke-width="${Math.max(1, seg.fontSize * 0.06).toFixed(2)}"/>`
          : '';
        const sLine = seg.strike
          ? `<line x1="${seg.x.toFixed(2)}" y1="${(seg.y + seg.fontSize * 0.56).toFixed(2)}" x2="${(seg.x + seg.width).toFixed(2)}" y2="${(seg.y + seg.fontSize * 0.56).toFixed(2)}" stroke="${fill}" stroke-width="${Math.max(1, seg.fontSize * 0.06).toFixed(2)}"/>`
          : '';
        return `${hlXml}${txtXml}${uLine}${sLine}`;
      })
      .join('');

    return `<g transform="${transform}" opacity="${opacity}"${filterAttr}>${shadowDef}<defs><clipPath id="${textClipId}"><rect width="${el.width}" height="${el.height}"/></clipPath></defs>${boxRect}<g clip-path="url(#${textClipId})">${segXml}</g></g>`;
  }

  if (el.type === 'image') {
    const src = resolveImageSrc(el, assets);
    if (!src) return '';
    const radius = getEffectiveCornerRadius(el.maskShape, el.cornerRadius, el.width, el.height);
    const isCircle = el.maskShape === 'circle';
    const clipId = `${scopeId}-clip-${escXml(el.id)}`;
    const cssFilter = buildImageCssFilter(el.filters);
    const clipShape = isCircle
      ? `<ellipse cx="${el.width / 2}" cy="${el.height / 2}" rx="${el.width / 2}" ry="${el.height / 2}"/>`
      : `<rect width="${el.width}" height="${el.height}" rx="${radius}"/>`;

    const cropX = el.crop ? el.crop.x : 0;
    const cropY = el.crop ? el.crop.y : 0;
    const cropW = el.crop ? Math.max(0.05, el.crop.width) : 1;
    const cropH = el.crop ? Math.max(0.05, el.crop.height) : 1;
    const imgW = el.width / cropW;
    const imgH = el.height / cropH;
    const imgX = -cropX * imgW;
    const imgY = -cropY * imgH;
    const preserve =
      el.objectFit === 'cover'
        ? 'xMidYMid slice'
        : el.objectFit === 'contain'
          ? 'xMidYMid meet'
          : 'none';
    const styleAttr = cssFilter ? ` style="filter:${escXml(cssFilter)}"` : '';
    const titleXml = el.altText || el.alt ? `<title>${escXml(el.altText || el.alt)}</title>` : '';

    return `<g transform="${transform}" opacity="${opacity}"${filterAttr}>${titleXml}${shadowDef}<defs><clipPath id="${clipId}">${clipShape}</clipPath></defs><g clip-path="url(#${clipId})"><image href="${escXml(src)}" x="${imgX.toFixed(2)}" y="${imgY.toFixed(2)}" width="${imgW.toFixed(2)}" height="${imgH.toFixed(2)}" preserveAspectRatio="${preserve}"${styleAttr}/></g></g>`;
  }

  if (el.type === 'table') {
    const rCount = Math.max(1, el.rows.length);
    const cCount = Math.max(1, el.rows[0]?.length ?? 1);
    const rh = el.height / rCount;
    const cw = el.width / cCount;
    const tableFontStack = escXml(resolveSlideFontStack(theme.bodyFont));
    const cells = el.rows
      .map((row, rIdx) =>
        row
          .map(
            (cell, cIdx) =>
              `<g transform="translate(${cIdx * cw}, ${rIdx * rh})"><rect width="${cw}" height="${rh}" fill="${safeCssColor(rIdx === 0 ? el.headerBg : el.cellBg, '#FFFFFF')}" stroke="${safeCssColor(el.borderColor, '#CBD5E1')}" stroke-width="1"/><text x="8" y="${rh / 2 + 4}" font-family="${tableFontStack}" font-size="${Math.min(14, el.fontSize)}" font-weight="${rIdx === 0 ? 700 : 400}" fill="${safeCssColor(rIdx === 0 ? el.headerColor : el.cellColor, '#0F172A')}">${escXml(cell)}</text></g>`,
          )
          .join(''),
      )
      .join('');
    return `<g transform="${transform}" opacity="${opacity}"${filterAttr}>${shadowDef}${cells}</g>`;
  }

  if (el.type === 'chart') {
    const vals = el.values.length > 0 ? el.values : [10, 20, 30];
    const maxVal = Math.max(1, ...vals);
    const plotW = Math.max(40, el.width - 56);
    const plotH = Math.max(40, el.height - 76);
    const bars =
      el.chartKind === 'bar'
        ? vals
            .map((v, i) => {
              const slot = plotW / vals.length;
              const bw = Math.max(12, slot * 0.56);
              const bh = Math.max(4, (Math.max(0, v) / maxVal) * plotH);
              return `<rect x="${32 + i * slot + (slot - bw) / 2}" y="${42 + plotH - bh}" width="${bw}" height="${bh}" rx="3" fill="${safeCssColor(el.colors[i % el.colors.length], theme.primary)}"/>`;
            })
            .join('')
        : el.chartKind === 'line'
          ? `<polyline fill="none" stroke="${safeCssColor(el.colors[0], theme.primary)}" stroke-width="3" points="${vals
              .map((v, i) => `${32 + ((i + 0.5) / vals.length) * plotW},${42 + plotH - (Math.max(0, v) / maxVal) * plotH}`)
              .join(' ')}"/>`
          : `<circle cx="${el.width / 2}" cy="${el.height / 2 + 12}" r="${Math.min(plotW, plotH) * 0.42}" fill="${safeCssColor(el.colors[0], theme.primary)}"/>`;
    return `<g transform="${transform}" opacity="${opacity}"${filterAttr}>${shadowDef}<rect width="${el.width}" height="${el.height}" rx="10" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="1.2"/><text x="16" y="26" font-size="14" font-weight="700" fill="#0F172A">${escXml(el.title || 'Chart')}</text>${bars}</g>`;
  }

  return '';
}

/**
 * Serializes a single SlideItem to a standalone vector SVG document matching the Konva canvas
 * for gradients, drop shadows, image crop, masks, filters, opacity, and flips.
 */
export function slideToSvgString(
  slide: SlideItem,
  slideIndex: number,
  slideCount: number,
  deck: PresentationDeck,
  includeHiddenElements = false,
): string {
  const theme = getSlideTheme(deck.themeId);
  const dims = getSlideDimensions(deck.aspectRatio);
  const scopeId = `sl-${slideIndex + 1}`;

  const bgGradId = slide.backgroundGradient ? `${scopeId}-bg-grad` : '';
  const bgCoords = slide.backgroundGradient
    ? gradientAngleToSvgCoords(slide.backgroundGradient.angle)
    : null;
  const bgDef =
    slide.backgroundGradient && bgGradId && bgCoords
      ? `<defs><linearGradient id="${bgGradId}" x1="${bgCoords.x1}" y1="${bgCoords.y1}" x2="${bgCoords.x2}" y2="${bgCoords.y2}"><stop offset="0%" stop-color="${safeCssColor(slide.backgroundGradient.from, '#FFFFFF')}"/><stop offset="100%" stop-color="${safeCssColor(slide.backgroundGradient.to, '#E2E8F0')}"/></linearGradient></defs>`
      : '';
  const bgFill = bgGradId ? `url(#${bgGradId})` : safeCssColor(slide.background, '#FFFFFF');
  const accentBar = deck.master.showAccentBar
    ? `<rect width="${dims.width}" height="6" fill="${safeCssColor(theme.primary, '#1D4ED8')}"/>`
    : '';
  const flatEls = flattenSlideElementsForExport(slide.elements, {
    includeHidden: includeHiddenElements,
  });
  const body = flatEls.map((el) => renderElementSvg(el, theme, scopeId, deck.assets)).join('');
  const footerFontStack = escXml(resolveSlideFontStack(theme.bodyFont));
  const footer = deck.master.footerText.trim()
    ? `<text x="42" y="${dims.height - 16}" font-family="${footerFontStack}" font-size="11" fill="${safeCssColor(theme.mutedColor, '#64748B')}">${escXml(deck.master.footerText)}</text>`
    : '';
  const slideNum = deck.master.showSlideNumbers
    ? `<text x="${dims.width - 42}" y="${dims.height - 16}" text-anchor="end" font-family="${footerFontStack}" font-size="11" fill="${safeCssColor(theme.mutedColor, '#64748B')}">${slideIndex + 1} / ${slideCount}</text>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dims.width} ${dims.height}" width="${dims.width}" height="${dims.height}">${bgDef}<rect width="${dims.width}" height="${dims.height}" fill="${bgFill}"/>${accentBar}${body}${footer}${slideNum}</svg>`;
}

export function deckToSvgStrings(
  deck: PresentationDeck,
  options?: {includeHiddenSlides?: boolean; includeHiddenElements?: boolean},
): string[] {
  const includeHiddenSlides = options?.includeHiddenSlides ?? false;
  const exportSlides = includeHiddenSlides
    ? deck.slides
    : deck.slides.filter((s) => !s.hidden);
  const finalSlides = exportSlides.length > 0 ? exportSlides : deck.slides;
  return finalSlides.map((slide, idx) =>
    slideToSvgString(slide, idx, finalSlides.length, deck, options?.includeHiddenElements ?? false),
  );
}
