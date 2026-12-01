import {flattenSlideElementsForExport} from './slidesMigrate';
import {isLineLikeShape} from './slidesShapes';
import {getSlideDimensions} from './slidesTextFit';
import type {
  ElementShadow,
  ImageCropRect,
  ImageElement,
  LinearGradientSpec,
  PresentationDeck,
  ShapeElement,
  SlideElement,
  SlideItem,
  SlidesExportFidelityIssue,
  SlidesExportFidelityReport,
  TextElement,
} from './slidesTypes';

export interface PptxFidelityOptions {
  includeHiddenSlides?: boolean;
  includeHiddenElements?: boolean;
}

export interface PptxPostProcessResult {
  bytes: Uint8Array;
  report: SlidesExportFidelityReport;
}

const EMU_PER_INCH = 914400;

function stripHex(hex: string | undefined, fallback = '0F172A'): string {
  if (!hex) return fallback;
  const clean = hex.trim().replace(/^#/, '').toUpperCase();
  if (/^[0-9A-F]{6}$/.test(clean)) return clean;
  if (/^[0-9A-F]{3}$/.test(clean)) {
    return `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`;
  }
  return fallback;
}

export function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function cssAngleToOoxmlAng(angleDeg: number): number {
  const normalized = ((Number.isFinite(angleDeg) ? angleDeg : 135) % 360 + 360) % 360;
  return Math.round(normalized * 60000);
}

export function buildGradFillXml(grad: LinearGradientSpec, opacity?: number): string {
  const fromHex = stripHex(grad.from, 'FFFFFF');
  const toHex = stripHex(grad.to, 'E2E8F0');
  const ang = cssAngleToOoxmlAng(grad.angle);
  const alphaXml =
    opacity !== undefined && opacity >= 0 && opacity < 0.999
      ? `<a:alpha val="${Math.max(0, Math.min(100000, Math.round(opacity * 100000)))}"/>`
      : '';
  return `<a:gradFill flip="none" rotWithShape="1"><a:gsLst><a:gs pos="0"><a:srgbClr val="${fromHex}">${alphaXml}</a:srgbClr></a:gs><a:gs pos="100000"><a:srgbClr val="${toHex}">${alphaXml}</a:srgbClr></a:gs></a:gsLst><a:lin ang="${ang}" scaled="1"/></a:gradFill>`;
}

export function buildSrcRectXml(crop: ImageCropRect): string {
  const clamp01 = (n: number) => Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0));
  const x = clamp01(crop.x);
  const y = clamp01(crop.y);
  const w = Math.max(0.05, Math.min(1 - x, clamp01(crop.width)));
  const h = Math.max(0.05, Math.min(1 - y, clamp01(crop.height)));
  const l = Math.round(x * 100000);
  const t = Math.round(y * 100000);
  const r = Math.max(0, Math.round((1 - x - w) * 100000));
  const b = Math.max(0, Math.round((1 - y - h) * 100000));
  return `<a:srcRect l="${l}" t="${t}" r="${r}" b="${b}"/>`;
}

export function buildOuterShadowXml(shadow: ElementShadow): string {
  const blurRad = Math.max(0, Math.round((shadow.blur ?? 14) * 9525));
  const dist = Math.max(0, Math.round(Math.hypot(shadow.offsetX ?? 0, shadow.offsetY ?? 6) * 9525));
  const angleDeg =
    ((Math.atan2(shadow.offsetY ?? 6, shadow.offsetX ?? 0) * 180) / Math.PI + 360) % 360;
  const dir = Math.round(angleDeg * 60000);
  const color = stripHex(shadow.color, '0F172A');
  const alpha = Math.max(0, Math.min(100000, Math.round((shadow.opacity ?? 0.22) * 100000)));
  return `<a:effectLst><a:outerShdw blurRad="${blurRad}" dist="${dist}" dir="${dir}" algn="ctr" rotWithShape="0"><a:srgbClr val="${color}"><a:alpha val="${alpha}"/></a:srgbClr></a:outerShdw></a:effectLst>`;
}

function injectSlideBackgroundGradient(slideXml: string, grad: LinearGradientSpec): string {
  const bgXml = `<p:bg><p:bgPr>${buildGradFillXml(grad)}<a:effectLst/></p:bgPr></p:bg>`;
  if (/<p:bg\b[^>]*>[\s\S]*?<\/p:bg>/.test(slideXml)) {
    return slideXml.replace(/<p:bg\b[^>]*>[\s\S]*?<\/p:bg>/, bgXml);
  }
  return slideXml.replace(/(<p:cSld\b[^>]*>)/, `$1${bgXml}`);
}

function injectFlipAndRotation(
  blockXml: string,
  flipX?: boolean,
  flipY?: boolean,
  rotation?: number,
): string {
  return blockXml.replace(/<a:xfrm([^>]*)>/, (_match, rawAttrs: string) => {
    let attrs = rawAttrs;
    if (flipX) {
      if (/\bflipH="/.test(attrs)) attrs = attrs.replace(/\bflipH="[^"]*"/, 'flipH="1"');
      else attrs += ' flipH="1"';
    }
    if (flipY) {
      if (/\bflipV="/.test(attrs)) attrs = attrs.replace(/\bflipV="[^"]*"/, 'flipV="1"');
      else attrs += ' flipV="1"';
    }
    if (rotation && Math.abs(rotation) > 0.01 && !/\brot="/.test(attrs)) {
      const rotVal = Math.round((((rotation % 360) + 360) % 360) * 60000);
      attrs += ` rot="${rotVal}"`;
    }
    return `<a:xfrm${attrs}>`;
  });
}

function injectAltTextDescr(blockXml: string, altText?: string): string {
  if (!altText || !altText.trim()) return blockXml;
  const escaped = escapeXmlAttr(altText.trim());
  return blockXml.replace(/<p:cNvPr\b([^>]*?)(\/?)>/, (_match, rawAttrs: string, selfClose: string) => {
    let attrs = rawAttrs;
    if (/\bdescr="/.test(attrs)) {
      attrs = attrs.replace(/\bdescr="[^"]*"/, `descr="${escaped}"`);
    } else {
      attrs += ` descr="${escaped}"`;
    }
    return `<p:cNvPr${attrs}${selfClose}>`;
  });
}

function injectAlphaOnSolidFill(spPrXml: string, opacity: number): string {
  const alphaVal = Math.max(0, Math.min(100000, Math.round(opacity * 100000)));
  return spPrXml.replace(
    /(<a:solidFill>\s*<a:srgbClr\b[^>]*val="[0-9A-Fa-f]{6}")(?:\s*\/>|>([\s\S]*?)<\/a:srgbClr>)/g,
    (_m, openTag: string, inner?: string) => {
      const cleanedInner = (inner ?? '').replace(/<a:alpha\b[^>]*\/>/g, '');
      return `${openTag}>${cleanedInner}<a:alpha val="${alphaVal}"/></a:srgbClr>`;
    },
  );
}

function ensureDashStyle(spPrXml: string, dashStyle?: ShapeElement['dashStyle']): string {
  if (!dashStyle) return spPrXml;
  const prst =
    dashStyle === 'dashed' ? 'dash' : dashStyle === 'dotted' ? 'sysDot' : 'solid';
  if (!/<a:ln\b/.test(spPrXml)) return spPrXml;
  if (/<a:prstDash\b/.test(spPrXml)) {
    return spPrXml.replace(/<a:prstDash\b[^>]*\/>/, `<a:prstDash val="${prst}"/>`);
  }
  return spPrXml.replace(/(<\/a:ln>)/, `<a:prstDash val="${prst}"/>$1`);
}

function ensureOuterShadow(spPrXml: string, shadow?: ElementShadow): string {
  if (!shadow?.enabled) return spPrXml;
  if (/<a:outerShdw\b/.test(spPrXml)) return spPrXml;
  const effectXml = buildOuterShadowXml(shadow);
  if (/<a:effectLst\b[^>]*\/>/.test(spPrXml)) {
    return spPrXml.replace(/<a:effectLst\b[^>]*\/>/, effectXml);
  }
  if (/<a:effectLst\b[^>]*>[\s\S]*?<\/a:effectLst>/.test(spPrXml)) {
    return spPrXml.replace(/<a:effectLst\b[^>]*>[\s\S]*?<\/a:effectLst>/, effectXml);
  }
  return spPrXml.replace(/(<\/p:spPr>)/, `${effectXml}$1`);
}

function patchSpXmlForShapeOrText(
  spXml: string,
  el: ShapeElement | TextElement,
  nativeFeatures: Set<string>,
): string {
  let out = spXml;
  if (el.flipX || el.flipY || el.rotation) {
    out = injectFlipAndRotation(out, el.flipX, el.flipY, el.rotation);
    if (el.flipX || el.flipY) nativeFeatures.add('flipH/flipV');
    if (el.rotation) nativeFeatures.add('rotation');
  }
  if (el.altText) {
    out = injectAltTextDescr(out, el.altText);
    nativeFeatures.add('altText (descr)');
  }

  out = out.replace(/<p:spPr\b[^>]*>[\s\S]*?<\/p:spPr>/, (spPr) => {
    let next = spPr;
    if (el.type === 'shape' && el.gradientFill && !isLineLikeShape(el.shapeKind)) {
      const gradXml = buildGradFillXml(el.gradientFill, el.opacity);
      if (/<a:solidFill>[\s\S]*?<\/a:solidFill>/.test(next)) {
        next = next.replace(/<a:solidFill>[\s\S]*?<\/a:solidFill>/, gradXml);
      } else if (/<a:noFill\s*\/>/.test(next)) {
        next = next.replace(/<a:noFill\s*\/>/, gradXml);
      } else if (/<\/a:prstGeom>/.test(next)) {
        next = next.replace(/(<\/a:prstGeom>)/, `$1${gradXml}`);
      } else {
        next = next.replace(/(<\/p:spPr>)/, `${gradXml}$1`);
      }
      nativeFeatures.add('shape gradientFill (a:gradFill)');
    } else if (el.opacity !== undefined && el.opacity < 0.999) {
      next = injectAlphaOnSolidFill(next, el.opacity);
      nativeFeatures.add('opacity (a:alpha)');
    }

    if (el.type === 'shape' && el.dashStyle) {
      next = ensureDashStyle(next, el.dashStyle);
      if (el.dashStyle !== 'solid') nativeFeatures.add('stroke dash (a:prstDash)');
    }

    if (el.shadow?.enabled) {
      next = ensureOuterShadow(next, el.shadow);
      nativeFeatures.add('drop shadow (a:outerShdw)');
    }

    return next;
  });

  // For text elements: inject columns (numCol), RTL paragraph attributes, opacity alpha, and track rich features
  if (el.type === 'text') {
    if (el.columns && el.columns > 1) {
      out = out.replace(/<a:bodyPr\b([^>]*?)(\/?)>/, (_m, rawAttrs: string, selfClose: string) => {
        let attrs = rawAttrs;
        if (/\bnumCol="/.test(attrs)) {
          attrs = attrs.replace(/\bnumCol="[^"]*"/, `numCol="${el.columns}"`);
        } else {
          attrs += ` numCol="${el.columns}"`;
        }
        if (!/\bspcCol="/.test(attrs)) {
          attrs += ' spcCol="152400"';
        }
        return `<a:bodyPr${attrs}${selfClose}>`;
      });
      nativeFeatures.add('text columns (numCol)');
    }

    const needsRtl =
      el.dir === 'rtl' || Boolean(el.paragraphs?.some((p) => p.dir === 'rtl'));
    if (needsRtl) {
      out = out.replace(/<a:pPr\b([^>]*?)(\/?)>/g, (_m, rawAttrs: string, selfClose: string) => {
        if (/\brtl="/.test(rawAttrs)) return `<a:pPr${rawAttrs}${selfClose}>`;
        return `<a:pPr${rawAttrs} rtl="1"${selfClose}>`;
      });
      if (!/\brtl="1"/.test(out)) {
        out = out.replace(/<a:p>/g, '<a:p><a:pPr rtl="1"/>');
      }
      nativeFeatures.add('RTL text direction (rtl="1")');
    }

    if (/<a:highlight\b/.test(out)) {
      nativeFeatures.add('text highlight (a:highlight)');
    }
    if (/\bbaseline="-?\d+"/.test(out)) {
      nativeFeatures.add('superscript/subscript (baseline)');
    }
    if (/\balgn="just"/.test(out)) {
      nativeFeatures.add('justified alignment (algn="just")');
    }

    if (el.opacity !== undefined && el.opacity < 0.999) {
      const alphaVal = Math.max(0, Math.min(100000, Math.round(el.opacity * 100000)));
      out = out.replace(/<p:txBody>[\s\S]*?<\/p:txBody>/, (txBody) =>
        txBody.replace(
          /(<a:solidFill>\s*<a:srgbClr\b[^>]*val="[0-9A-Fa-f]{6}")(?:\s*\/>|>([\s\S]*?)<\/a:srgbClr>)/g,
          (_m, openTag: string, inner?: string) => {
            const cleanedInner = (inner ?? '').replace(/<a:alpha\b[^>]*\/>/g, '');
            return `${openTag}>${cleanedInner}<a:alpha val="${alphaVal}"/></a:srgbClr>`;
          },
        ),
      );
      nativeFeatures.add('opacity (a:alpha)');
    }
  }

  return out;
}

function patchPicXmlForImage(
  picXml: string,
  el: ImageElement,
  nativeFeatures: Set<string>,
): string {
  let out = picXml;
  if (el.flipX || el.flipY || el.rotation) {
    out = injectFlipAndRotation(out, el.flipX, el.flipY, el.rotation);
    if (el.flipX || el.flipY) nativeFeatures.add('flipH/flipV');
    if (el.rotation) nativeFeatures.add('rotation');
  }
  const descr = el.altText?.trim() || el.alt?.trim();
  if (descr) {
    out = injectAltTextDescr(out, descr);
    nativeFeatures.add('altText (descr)');
  }

  // Inject <a:srcRect> into <p:blipFill> when crop is set
  if (el.crop) {
    const srcRectXml = buildSrcRectXml(el.crop);
    out = out.replace(/<p:blipFill\b[^>]*>[\s\S]*?<\/p:blipFill>/, (blipFill) => {
      if (/<a:srcRect\b[^>]*\/>/.test(blipFill)) {
        return blipFill.replace(/<a:srcRect\b[^>]*\/>/, srcRectXml);
      }
      if (/<a:stretch>/.test(blipFill)) {
        return blipFill.replace(/<a:stretch>/, `${srcRectXml}<a:stretch>`);
      }
      return blipFill.replace(/<\/p:blipFill>/, `${srcRectXml}</p:blipFill>`);
    });
    nativeFeatures.add('image crop (a:srcRect)');
  }

  // Inject opacity via <a:alphaModFix amt="..."/> inside <a:blip>
  if (el.opacity !== undefined && el.opacity < 0.999) {
    const amt = Math.max(0, Math.min(100000, Math.round(el.opacity * 100000)));
    out = out.replace(/<a:blip\b([^>]*?)(\/?)>/, (_m, attrs: string, selfClose: string) => {
      if (selfClose === '/') {
        return `<a:blip${attrs}><a:alphaModFix amt="${amt}"/></a:blip>`;
      }
      return `<a:blip${attrs}><a:alphaModFix amt="${amt}"/>`;
    });
    nativeFeatures.add('opacity (a:alphaModFix)');
  }

  // Ensure shadow and optional border in <p:spPr>
  out = out.replace(/<p:spPr\b[^>]*>[\s\S]*?<\/p:spPr>/, (spPr) => {
    let next = spPr;
    if (el.shadow?.enabled) {
      next = ensureOuterShadow(next, el.shadow);
      nativeFeatures.add('drop shadow (a:outerShdw)');
    }
    if (el.borderColor && el.borderColor !== 'transparent' && (el.borderWidth ?? 0) > 0) {
      const lnW = Math.round(Math.max(0.75, (el.borderWidth ?? 1) * 0.75) * 12700);
      const lnXml = `<a:ln w="${lnW}"><a:solidFill><a:srgbClr val="${stripHex(el.borderColor, '0F172A')}"/></a:solidFill></a:ln>`;
      if (!/<a:ln\b/.test(next)) {
        next = next.replace(/<\/p:spPr>/, `${lnXml}</p:spPr>`);
      }
      nativeFeatures.add('image border (a:ln)');
    }
    return next;
  });

  return out;
}

function getBoxFromXml(blockXml: string): {x: number; y: number; cx: number; cy: number} | null {
  const off = blockXml.match(/<a:off\b[^>]*\bx="(-?\d+)"[^>]*\by="(-?\d+)"/);
  const ext = blockXml.match(/<a:ext\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
  if (!off || !ext) return null;
  return {
    x: Number(off[1]),
    y: Number(off[2]),
    cx: Number(ext[1]),
    cy: Number(ext[2]),
  };
}

function expectedEmuForElement(
  el: SlideElement,
  slideW: number,
  slideH: number,
  inchW: number,
  inchH: number,
): {x: number; y: number; cx: number; cy: number} {
  const x = Math.round(((el.x / slideW) * inchW) * EMU_PER_INCH);
  const y = Math.round(((el.y / slideH) * inchH) * EMU_PER_INCH);
  const cx = Math.round(Math.max(0.15, (el.width / slideW) * inchW) * EMU_PER_INCH);
  const cy = Math.round(Math.max(0.15, (el.height / slideH) * inchH) * EMU_PER_INCH);
  return {x, y, cx, cy};
}

function collectElementApproximations(
  slideIndex: number,
  el: SlideElement,
  issues: SlidesExportFidelityIssue[],
): void {
  const label = el.name || `${el.type} (${el.id.slice(0, 8)})`;
  if (el.type === 'shape' && el.shapeKind === 'curved-line') {
    issues.push({
      slideIndex,
      elementId: el.id,
      elementLabel: label,
      feature: 'Curved Bézier connector',
      reason: 'PowerPoint preset line geometry approximates custom canvas Bézier control points.',
      fallback: 'Exported as standard PPTX connector line with matching bounds and dash style.',
    });
  }
  if (el.type === 'image') {
    const f = el.filters;
    const activeFilters: string[] = [];
    if (f?.blur && f.blur > 0) activeFilters.push(`blur (${f.blur}px)`);
    if (f?.brightness && Math.abs(f.brightness) > 0.01) activeFilters.push('brightness');
    if (f?.contrast && Math.abs(f.contrast) > 0.5) activeFilters.push('contrast');
    if (f?.grayscale && f.grayscale > 0.01) activeFilters.push('grayscale');
    if (activeFilters.length > 0) {
      issues.push({
        slideIndex,
        elementId: el.id,
        elementLabel: label,
        feature: `Image filters (${activeFilters.join(', ')})`,
        reason: 'OOXML picture nodes do not natively replicate CSS/Canvas filter pipelines identically.',
        fallback: 'Original crisp image exported with crop, flip, opacity, and alt text preserved.',
      });
    }
    if (el.maskShape === 'rounded' || el.maskShape === 'pill') {
      issues.push({
        slideIndex,
        elementId: el.id,
        elementLabel: label,
        feature: `Image mask (${el.maskShape})`,
        reason: 'PowerPoint image rounding uses a standard ellipse/rounded preset rather than arbitrary px radius.',
        fallback: 'Exported with closest native PowerPoint mask geometry.',
      });
    }
  }
}

/**
 * Post-processes a PptxGenJS-generated .pptx ZIP archive via JSZip to inject native OOXML
 * features PptxGenJS omits (linear gradients on shapes & slide backgrounds, image srcRect crop,
 * flipH/flipV, alt-text descr, opacity alpha/alphaModFix, dash styles, outer shadows), and
 * builds an honest Export Fidelity Report listing any approximated properties.
 */
export async function postProcessPptxZip(
  pptxBytes: Uint8Array,
  deck: PresentationDeck,
  options?: PptxFidelityOptions,
): Promise<PptxPostProcessResult> {
  const JSZipMod = await import('jszip');
  const JSZipCtor =
    (JSZipMod as unknown as {default?: typeof JSZipMod}).default ?? JSZipMod;
  const zip = await JSZipCtor.loadAsync(pptxBytes);

  const dims = getSlideDimensions(deck.aspectRatio);
  const includeHiddenSlides = options?.includeHiddenSlides ?? true;
  const includeHiddenElements = options?.includeHiddenElements ?? false;
  const exportSlides = includeHiddenSlides
    ? deck.slides
    : deck.slides.filter((s) => !s.hidden);
  const finalSlides: SlideItem[] = exportSlides.length > 0 ? exportSlides : deck.slides;

  const nativeFeatures = new Set<string>();
  const approximations: SlidesExportFidelityIssue[] = [];
  let exportedElements = 0;

  for (let sIdx = 0; sIdx < finalSlides.length; sIdx += 1) {
    const slideItem = finalSlides[sIdx];
    const slidePath = `ppt/slides/slide${sIdx + 1}.xml`;
    const file = zip.files[slidePath];
    if (!file) continue;

    let xml = await file.async('string');

    // 1. Slide background gradient
    if (slideItem.backgroundGradient && !slideItem.backgroundImage) {
      xml = injectSlideBackgroundGradient(xml, slideItem.backgroundGradient);
      nativeFeatures.add('slide background gradient (a:gradFill)');
    }

    const flatElements = flattenSlideElementsForExport(slideItem.elements, {
      includeHidden: includeHiddenElements,
    });
    exportedElements += flatElements.length;

    for (const el of flatElements) {
      collectElementApproximations(sIdx, el, approximations);
    }

    const spTargets = flatElements.filter(
      (el): el is ShapeElement | TextElement => el.type === 'shape' || el.type === 'text',
    );
    const picTargets = flatElements.filter((el): el is ImageElement => el.type === 'image');

    // Match <p:sp> blocks by EMU bounding box proximity (fallback to sequential order),
    // skipping master accent bar and footer/slide-number boxes.
    const usedSpIndices = new Set<number>();
    const spMatches = Array.from(xml.matchAll(/<p:sp\b[^>]*>[\s\S]*?<\/p:sp>/g));
    if (spMatches.length > 0 && spTargets.length > 0) {
      let rebuilt = '';
      let cursor = 0;
      for (const m of spMatches) {
        const start = m.index ?? 0;
        const full = m[0];
        rebuilt += xml.slice(cursor, start);
        cursor = start + full.length;

        const box = getBoxFromXml(full);
        const isMasterBar =
          box && box.x === 0 && box.y === 0 && box.cy <= 80000 && box.cx >= dims.inchW * EMU_PER_INCH * 0.9;
        if (isMasterBar) {
          rebuilt += full;
          continue;
        }

        // Find best matching target element by EMU distance
        let bestIdx = -1;
        let bestDist = Infinity;
        if (box) {
          for (let i = 0; i < spTargets.length; i += 1) {
            if (usedSpIndices.has(i)) continue;
            const exp = expectedEmuForElement(
              spTargets[i],
              dims.width,
              dims.height,
              dims.inchW,
              dims.inchH,
            );
            const dist =
              Math.abs(box.x - exp.x) +
              Math.abs(box.y - exp.y) +
              Math.abs(box.cx - exp.cx) +
              Math.abs(box.cy - exp.cy);
            if (dist < bestDist) {
              bestDist = dist;
              bestIdx = i;
            }
          }
        }
        // Only apply if matched within reasonable EMU tolerance (~0.25 inch total delta)
        if (bestIdx >= 0 && bestDist <= 240000) {
          usedSpIndices.add(bestIdx);
          rebuilt += patchSpXmlForShapeOrText(full, spTargets[bestIdx], nativeFeatures);
        } else {
          rebuilt += full;
        }
      }
      rebuilt += xml.slice(cursor);
      xml = rebuilt;
    }

    // Match <p:pic> blocks in order / EMU proximity
    const usedPicIndices = new Set<number>();
    const picMatches = Array.from(xml.matchAll(/<p:pic\b[^>]*>[\s\S]*?<\/p:pic>/g));
    if (picMatches.length > 0 && picTargets.length > 0) {
      let rebuilt = '';
      let cursor = 0;
      for (const m of picMatches) {
        const start = m.index ?? 0;
        const full = m[0];
        rebuilt += xml.slice(cursor, start);
        cursor = start + full.length;

        const box = getBoxFromXml(full);
        let bestIdx = -1;
        let bestDist = Infinity;
        if (box) {
          for (let i = 0; i < picTargets.length; i += 1) {
            if (usedPicIndices.has(i)) continue;
            const exp = expectedEmuForElement(
              picTargets[i],
              dims.width,
              dims.height,
              dims.inchW,
              dims.inchH,
            );
            const dist =
              Math.abs(box.x - exp.x) +
              Math.abs(box.y - exp.y) +
              Math.abs(box.cx - exp.cx) +
              Math.abs(box.cy - exp.cy);
            if (dist < bestDist) {
              bestDist = dist;
              bestIdx = i;
            }
          }
        }
        if (bestIdx >= 0 && bestDist <= 240000) {
          usedPicIndices.add(bestIdx);
          rebuilt += patchPicXmlForImage(full, picTargets[bestIdx], nativeFeatures);
        } else {
          rebuilt += full;
        }
      }
      rebuilt += xml.slice(cursor);
      xml = rebuilt;
    }

    zip.file(slidePath, xml);
  }

  const outBytes = await zip.generateAsync({type: 'uint8array'});
  return {
    bytes: outBytes,
    report: {
      format: 'pptx',
      exportedSlides: finalSlides.length,
      exportedElements,
      nativeFeaturesApplied: Array.from(nativeFeatures),
      approximations,
    },
  };
}

/**
 * Verifies a generated .pptx byte array by opening the ZIP archive and checking
 * presentation.xml and expected slide XML files.
 */
export async function verifyPptxArchiveBytes(
  bytes: Uint8Array,
  expectedSlideCount: number,
): Promise<boolean> {
  if (bytes.byteLength < 100 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    return false;
  }
  try {
    const JSZipMod = await import('jszip');
    const JSZipCtor =
      (JSZipMod as unknown as {default?: typeof JSZipMod}).default ?? JSZipMod;
    const zip = await JSZipCtor.loadAsync(bytes);
    if (!zip.files['ppt/presentation.xml']) return false;
    const slideFiles = Object.keys(zip.files).filter((n) =>
      /^ppt\/slides\/slide\d+\.xml$/i.test(n),
    );
    if (slideFiles.length < Math.max(1, expectedSlideCount)) return false;
    const firstXml = await zip.files[slideFiles[0]].async('string');
    return firstXml.includes('<p:sld');
  } catch {
    return false;
  }
}
