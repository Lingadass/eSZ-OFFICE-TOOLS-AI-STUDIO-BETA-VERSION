import {
  CURRENT_SLIDES_SCHEMA_VERSION,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  type ChartElement,
  type GroupElement,
  type ImageElement,
  type PresentationDeck,
  type ShapeElement,
  type ShapeKind,
  type SlideAspectRatio,
  type SlideChartKind,
  type SlideElement,
  type SlideElementLink,
  type SlideGuide,
  type SlideItem,
  type SlideLayoutKind,
  type SlideSection,
  type SlideTransitionKind,
  type TableElement,
  type TextElement,
} from './slidesTypes';
import {createBlankDeck, createSlideUid, getSlideTheme} from './slidesPure';

import type {
  ElementShadow,
  ImageCropRect,
  ImageFilters,
  ImageMaskShape,
  ImageObjectFit,
  LinearGradientSpec,
  SlideBackgroundImage,
  SlideListStyle,
  SlideTextParagraph,
  SlideTextRun,
  StrokeDashStyle,
  TextAlignKind,
  TextAutoFitMode,
  TextDirection,
  TextTransformKind,
  TextVerticalAlign,
} from './slidesTypes';
import {ALL_SHAPE_KINDS} from './slidesShapes';

const VALID_LAYOUTS = new Set<SlideLayoutKind>([
  'title',
  'title-content',
  'two-column',
  'section',
  'comparison',
  'image-caption',
  'blank',
]);

const VALID_TRANSITIONS = new Set<SlideTransitionKind>(['none', 'fade', 'slide', 'zoom']);

const VALID_SHAPES = new Set<ShapeKind>(ALL_SHAPE_KINDS);

const VALID_CHARTS = new Set<SlideChartKind>(['bar', 'line', 'pie']);

const SAFE_URL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

export interface MigrateDeckResult {
  deck: PresentationDeck;
  recoveredFromError: boolean;
  migratedFromVersion: number;
  warning?: string;
}

/**
 * Strict URL allowlist for slide element links.
 * Allows only http:, https:, and mailto: URLs; rejects javascript:, data:, vbscript:, file:, etc.
 */
export function sanitizeSlideLinkUrl(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  // Strip ASCII control characters and surrounding whitespace
  let cleaned = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      cleaned += raw[i];
    }
  }
  cleaned = cleaned.trim();
  if (!cleaned || cleaned.startsWith('//')) return null;

  try {
    const parsed = new URL(cleaned);
    if (!SAFE_URL_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export function sanitizeSlideElementLink(raw: unknown): SlideElementLink | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as {type?: unknown; value?: unknown};
  if (candidate.type === 'url' && typeof candidate.value === 'string') {
    const safeUrl = sanitizeSlideLinkUrl(candidate.value);
    return safeUrl ? {type: 'url', value: safeUrl} : undefined;
  }
  if (candidate.type === 'slide' && typeof candidate.value === 'string') {
    const slideRef = candidate.value.trim();
    return slideRef ? {type: 'slide', value: slideRef.slice(0, 128)} : undefined;
  }
  return undefined;
}

/**
 * Sanitizes pasted text by stripping null bytes, unsafe control characters,
 * and basic HTML script/tag noise while preserving Unicode, Tamil, and newlines.
 */
export function sanitizePastedText(raw: string): string {
  if (typeof raw !== 'string') return '';
  let out = raw.replace(/\r\n?/g, '\n');
  // Strip script/style blocks completely if HTML was pasted as text
  out = out.replace(/<\s*(script|style)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
  let cleaned = '';
  for (let i = 0; i < out.length; i += 1) {
    const code = out.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || (code >= 0x20 && code !== 0x7f)) {
      cleaned += out[i];
    }
  }
  return cleaned;
}

/**
 * Deterministic, fast 64-bit content hash for deduplicating embedded data URLs in `deck.assets`.
 */
export function hashAssetDataUrl(dataUrl: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < dataUrl.length; i += 1) {
    const ch = dataUrl.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `asset_${part1}${part2}_${dataUrl.length}`;
}

export function registerDeckAsset(
  existingAssets: Record<string, string> | undefined,
  dataUrl: string,
): {assetId: string; assets: Record<string, string>} {
  const assetId = hashAssetDataUrl(dataUrl);
  const current = existingAssets ?? {};
  if (current[assetId] === dataUrl) {
    return {assetId, assets: current};
  }
  return {
    assetId,
    assets: {
      ...current,
      [assetId]: dataUrl,
    },
  };
}

export function resolveImageSrc(
  el: Pick<ImageElement, 'src' | 'assetId'>,
  assets?: Record<string, string>,
): string {
  if (el.assetId && assets && typeof assets[el.assetId] === 'string' && assets[el.assetId]) {
    return assets[el.assetId];
  }
  return typeof el.src === 'string' ? el.src : '';
}

function asFiniteNumber(val: unknown, fallback: number, min?: number, max?: number): number {
  const n = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  const clampedMin = min !== undefined ? Math.max(min, n) : n;
  return max !== undefined ? Math.min(max, clampedMin) : clampedMin;
}

function asColor(val: unknown, fallback: string): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (!trimmed) return fallback;
  if (trimmed === 'transparent') return 'transparent';
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) return trimmed;
  if (/^rgba?\(\s*\d+(\s*,\s*\d+){2}(\s*,\s*[\d.]+)?\s*\)$/i.test(trimmed)) return trimmed;
  return fallback;
}

function asOptionalString(val: unknown, maxLen = 512): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
}

function isSafeImageDataUrl(src: string): boolean {
  if (!src) return false;
  return /^data:image\/(png|jpe?g|webp|gif|bmp|svg\+xml);base64,/i.test(src.trim());
}

function sanitizeLinearGradient(raw: unknown): LinearGradientSpec | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const from = asColor(obj.from, '');
  const to = asColor(obj.to, '');
  if (!from || !to) return undefined;
  return {
    type: 'linear',
    from,
    to,
    angle: asFiniteNumber(obj.angle, 135, 0, 360),
  };
}

function sanitizeElementShadow(raw: unknown): ElementShadow | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.enabled !== 'boolean') return undefined;
  return {
    enabled: obj.enabled,
    color: asColor(obj.color, '#0F172A'),
    blur: asFiniteNumber(obj.blur, 14, 0, 64),
    offsetX: asFiniteNumber(obj.offsetX, 0, -48, 48),
    offsetY: asFiniteNumber(obj.offsetY, 6, -48, 48),
    opacity: asFiniteNumber(obj.opacity, 0.22, 0.02, 1),
  };
}

function sanitizeImageCrop(raw: unknown): ImageCropRect | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const x = asFiniteNumber(obj.x, 0, 0, 0.9);
  const y = asFiniteNumber(obj.y, 0, 0, 0.9);
  const width = asFiniteNumber(obj.width, 1, 0.1, 1 - x);
  const height = asFiniteNumber(obj.height, 1, 0.1, 1 - y);
  return {x, y, width, height};
}

function sanitizeImageFilters(raw: unknown): ImageFilters | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const out: ImageFilters = {};
  if (typeof obj.brightness === 'number' && Number.isFinite(obj.brightness)) {
    out.brightness = asFiniteNumber(obj.brightness, 0, -0.6, 0.6);
  }
  if (typeof obj.contrast === 'number' && Number.isFinite(obj.contrast)) {
    out.contrast = asFiniteNumber(obj.contrast, 0, -60, 60);
  }
  if (typeof obj.grayscale === 'number' && Number.isFinite(obj.grayscale)) {
    out.grayscale = asFiniteNumber(obj.grayscale, 0, 0, 1);
  }
  if (typeof obj.blur === 'number' && Number.isFinite(obj.blur)) {
    out.blur = asFiniteNumber(obj.blur, 0, 0, 16);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeBackgroundImage(
  raw: unknown,
  assets: Record<string, string>,
): SlideBackgroundImage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const rawSrc = typeof obj.src === 'string' ? obj.src : '';
  const existingAssetId = asOptionalString(obj.assetId, 120);
  let assetId = existingAssetId;
  let src = rawSrc;

  if (rawSrc && isSafeImageDataUrl(rawSrc)) {
    const hash = hashAssetDataUrl(rawSrc);
    assets[hash] = rawSrc;
    assetId = hash;
    src = '';
  } else if (existingAssetId && assets[existingAssetId]) {
    src = '';
  } else if (rawSrc && !rawSrc.startsWith('/assets/')) {
    return undefined;
  }

  if (!assetId && !src) return undefined;
  return {
    ...(assetId ? {assetId} : {}),
    ...(src ? {src} : {}),
    fit: obj.fit === 'contain' ? 'contain' : 'cover',
    opacity: asFiniteNumber(obj.opacity, 1, 0.05, 1),
  };
}

function defaultElementName(type: SlideElement['type'], index: number): string {
  const labels: Record<SlideElement['type'], string> = {
    text: 'Text',
    shape: 'Shape',
    image: 'Image',
    table: 'Table',
    chart: 'Chart',
    group: 'Group',
  };
  return `${labels[type]} ${index + 1}`;
}

function migrateElement(
  raw: unknown,
  index: number,
  assets: Record<string, string>,
  depth = 0,
): SlideElement | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rawType = obj.type;
  if (
    rawType !== 'text' &&
    rawType !== 'shape' &&
    rawType !== 'image' &&
    rawType !== 'table' &&
    rawType !== 'chart' &&
    rawType !== 'group'
  ) {
    return null;
  }

  const id =
    typeof obj.id === 'string' && obj.id.trim().length > 0
      ? obj.id.trim()
      : createSlideUid(rawType.slice(0, 3));
  const x = asFiniteNumber(obj.x, 80, -4000, 8000);
  const y = asFiniteNumber(obj.y, 80, -4000, 8000);
  const width = asFiniteNumber(obj.width, 200, 8, 8000);
  const height = asFiniteNumber(obj.height, 80, 4, 8000);
  const rotation = asFiniteNumber(obj.rotation, 0, -3600, 3600);
  const opacity =
    obj.opacity !== undefined ? asFiniteNumber(obj.opacity, 1, 0, 1) : undefined;
  const name = asOptionalString(obj.name, 120) ?? defaultElementName(rawType, index);
  const locked = typeof obj.locked === 'boolean' ? obj.locked : undefined;
  const hidden = typeof obj.hidden === 'boolean' ? obj.hidden : undefined;
  const groupId = asOptionalString(obj.groupId, 120);
  const flipX = typeof obj.flipX === 'boolean' ? obj.flipX : undefined;
  const flipY = typeof obj.flipY === 'boolean' ? obj.flipY : undefined;
  const altText = asOptionalString(obj.altText, 400);
  const link = sanitizeSlideElementLink(obj.link);
  const lockAspectRatio =
    typeof obj.lockAspectRatio === 'boolean' ? obj.lockAspectRatio : undefined;
  const shadow = sanitizeElementShadow(obj.shadow);

  const base = {
    id,
    x,
    y,
    width,
    height,
    rotation,
    ...(opacity !== undefined ? {opacity} : {}),
    name,
    ...(locked ? {locked} : {}),
    ...(hidden ? {hidden} : {}),
    ...(groupId ? {groupId} : {}),
    zIndex: index,
    ...(flipX ? {flipX} : {}),
    ...(flipY ? {flipY} : {}),
    ...(altText ? {altText} : {}),
    ...(link ? {link} : {}),
    ...(lockAspectRatio ? {lockAspectRatio} : {}),
    ...(shadow ? {shadow} : {}),
  };

  if (rawType === 'text') {
    const role =
      obj.role === 'title' ||
      obj.role === 'subtitle' ||
      obj.role === 'body' ||
      obj.role === 'caption'
        ? obj.role
        : undefined;
    const align: TextAlignKind =
      obj.align === 'left' ||
      obj.align === 'center' ||
      obj.align === 'right' ||
      obj.align === 'justify'
        ? obj.align
        : 'left';
    const validListStyles = new Set<SlideListStyle>([
      'none',
      'bullet',
      'numbered',
      'alpha',
      'roman',
      'dash',
      'custom',
    ]);
    const listStyle: SlideListStyle | undefined =
      typeof obj.listStyle === 'string' && validListStyles.has(obj.listStyle as SlideListStyle)
        ? (obj.listStyle as SlideListStyle)
        : undefined;
    const customBullet = asOptionalString(obj.customBullet, 4);

    const verticalAlign: TextVerticalAlign | undefined =
      obj.verticalAlign === 'top' || obj.verticalAlign === 'middle' || obj.verticalAlign === 'bottom'
        ? obj.verticalAlign
        : undefined;
    const textTransform: TextTransformKind | undefined =
      obj.textTransform === 'none' ||
      obj.textTransform === 'uppercase' ||
      obj.textTransform === 'lowercase' ||
      obj.textTransform === 'capitalize'
        ? obj.textTransform
        : undefined;
    const columns: 1 | 2 | 3 | undefined =
      obj.columns === 2 ? 2 : obj.columns === 3 ? 3 : obj.columns === 1 ? 1 : undefined;
    const autoFitMode: TextAutoFitMode | undefined =
      obj.autoFitMode === 'none' ||
      obj.autoFitMode === 'shrink' ||
      obj.autoFitMode === 'resize-shape'
        ? obj.autoFitMode
        : undefined;
    const dir: TextDirection | undefined =
      obj.dir === 'rtl' || obj.dir === 'ltr' ? obj.dir : undefined;
    const highlight =
      obj.highlight !== undefined && obj.highlight !== 'transparent'
        ? asColor(obj.highlight, '') || undefined
        : undefined;

    // Sanitize Schema v3 paragraphs if present, or derive cleanly from legacy v1/v2 `text`
    const rawText = typeof obj.text === 'string' ? obj.text : '';
    let paragraphs: SlideTextParagraph[];
    if (Array.isArray(obj.paragraphs) && obj.paragraphs.length > 0) {
      paragraphs = [];
      for (const rawPara of obj.paragraphs) {
        if (!rawPara || typeof rawPara !== 'object') continue;
        const pObj = rawPara as Record<string, unknown>;
        const rawRuns = Array.isArray(pObj.runs) ? pObj.runs : [];
        const runs: SlideTextRun[] = [];
        for (const rawRun of rawRuns) {
          if (!rawRun || typeof rawRun !== 'object') continue;
          const rObj = rawRun as Record<string, unknown>;
          const runText = typeof rObj.text === 'string' ? rObj.text : '';
          const runLink = sanitizeSlideElementLink(rObj.link);
          const runFont = asOptionalString(rObj.fontFamily, 80);
          const runColor = typeof rObj.color === 'string' ? asColor(rObj.color, '') || undefined : undefined;
          const runHighlight =
            typeof rObj.highlight === 'string' && rObj.highlight !== 'transparent'
              ? asColor(rObj.highlight, '') || undefined
              : undefined;
          const run: SlideTextRun = {
            text: runText,
            ...(runFont ? {fontFamily: runFont} : {}),
            ...(typeof rObj.fontSize === 'number' && Number.isFinite(rObj.fontSize)
              ? {fontSize: asFiniteNumber(rObj.fontSize, 18, 6, 240)}
              : {}),
            ...(rObj.bold === true ? {bold: true} : {}),
            ...(rObj.italic === true ? {italic: true} : {}),
            ...(rObj.underline === true ? {underline: true} : {}),
            ...(rObj.strike === true ? {strike: true} : {}),
            ...(runColor ? {color: runColor} : {}),
            ...(runHighlight ? {highlight: runHighlight} : {}),
            ...(rObj.superscript === true ? {superscript: true} : {}),
            ...(rObj.superscript !== true && rObj.subscript === true ? {subscript: true} : {}),
            ...(typeof rObj.letterSpacing === 'number' &&
            Number.isFinite(rObj.letterSpacing) &&
            rObj.letterSpacing !== 0
              ? {letterSpacing: asFiniteNumber(rObj.letterSpacing, 0, -4, 24)}
              : {}),
            ...(runLink ? {link: runLink} : {}),
          };
          runs.push(run);
        }
        if (runs.length === 0) runs.push({text: ''});
        const pAlign: TextAlignKind | undefined =
          pObj.align === 'left' ||
          pObj.align === 'center' ||
          pObj.align === 'right' ||
          pObj.align === 'justify'
            ? pObj.align
            : undefined;
        const pListStyle: SlideListStyle | undefined =
          typeof pObj.listStyle === 'string' &&
          pObj.listStyle !== 'none' &&
          validListStyles.has(pObj.listStyle as SlideListStyle)
            ? (pObj.listStyle as SlideListStyle)
            : undefined;
        const pCustomBullet = asOptionalString(pObj.customBullet, 4);
        const pDir: TextDirection | undefined =
          pObj.dir === 'rtl' || pObj.dir === 'ltr' ? pObj.dir : undefined;
        paragraphs.push({
          runs,
          ...(pAlign ? {align: pAlign} : {}),
          ...(typeof pObj.level === 'number' && Number.isFinite(pObj.level) && pObj.level > 0
            ? {level: Math.max(0, Math.min(4, Math.round(pObj.level)))}
            : {}),
          ...(pListStyle ? {listStyle: pListStyle} : {}),
          ...(pCustomBullet ? {customBullet: pCustomBullet} : {}),
          ...(typeof pObj.spaceBefore === 'number' && pObj.spaceBefore > 0
            ? {spaceBefore: asFiniteNumber(pObj.spaceBefore, 0, 0, 120)}
            : {}),
          ...(typeof pObj.spaceAfter === 'number' && pObj.spaceAfter > 0
            ? {spaceAfter: asFiniteNumber(pObj.spaceAfter, 0, 0, 120)}
            : {}),
          ...(typeof pObj.lineHeight === 'number' && Number.isFinite(pObj.lineHeight)
            ? {lineHeight: asFiniteNumber(pObj.lineHeight, 1.35, 0.8, 4)}
            : {}),
          ...(typeof pObj.indent === 'number' && pObj.indent > 0
            ? {indent: asFiniteNumber(pObj.indent, 0, 0, 200)}
            : {}),
          ...(typeof pObj.hangingIndent === 'number' && pObj.hangingIndent > 0
            ? {hangingIndent: asFiniteNumber(pObj.hangingIndent, 0, 0, 100)}
            : {}),
          ...(pDir ? {dir: pDir} : {}),
        });
      }
      if (paragraphs.length === 0) {
        paragraphs = [{runs: [{text: rawText}]}];
      }
    } else {
      paragraphs = rawText
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map((line) => ({
          runs: [{text: line}],
          ...(listStyle && listStyle !== 'none' ? {listStyle} : {}),
          ...(customBullet ? {customBullet} : {}),
        }));
    }

    const syncedText = paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join('\n');

    const el: TextElement = {
      ...base,
      type: 'text',
      text: syncedText,
      paragraphs,
      fontFamily: asOptionalString(obj.fontFamily, 80) ?? 'DM Sans',
      fontSize: asFiniteNumber(obj.fontSize, 20, 6, 240),
      ...(typeof obj.bold === 'boolean' ? {bold: obj.bold} : {}),
      ...(typeof obj.italic === 'boolean' ? {italic: obj.italic} : {}),
      ...(typeof obj.underline === 'boolean' ? {underline: obj.underline} : {}),
      ...(typeof obj.strikethrough === 'boolean' ? {strikethrough: obj.strikethrough} : {}),
      ...(highlight ? {highlight} : {}),
      ...(obj.superscript === true ? {superscript: true} : {}),
      ...(obj.superscript !== true && obj.subscript === true ? {subscript: true} : {}),
      align,
      ...(verticalAlign ? {verticalAlign} : {}),
      ...(obj.letterSpacing !== undefined
        ? {letterSpacing: asFiniteNumber(obj.letterSpacing, 0, -4, 24)}
        : {}),
      ...(textTransform ? {textTransform} : {}),
      color: asColor(obj.color, '#0F172A'),
      ...(obj.fill !== undefined ? {fill: asColor(obj.fill, 'transparent')} : {}),
      ...(obj.borderColor !== undefined
        ? {borderColor: asColor(obj.borderColor, 'transparent')}
        : {}),
      ...(obj.borderWidth !== undefined
        ? {borderWidth: asFiniteNumber(obj.borderWidth, 0, 0, 16)}
        : {}),
      ...(obj.cornerRadius !== undefined
        ? {cornerRadius: asFiniteNumber(obj.cornerRadius, 4, 0, 80)}
        : {}),
      ...(obj.padding !== undefined ? {padding: asFiniteNumber(obj.padding, 4, 0, 80)} : {}),
      ...(obj.lineHeight !== undefined
        ? {lineHeight: asFiniteNumber(obj.lineHeight, 1.35, 0.8, 4)}
        : {}),
      ...(typeof obj.spaceBefore === 'number' && obj.spaceBefore > 0
        ? {spaceBefore: asFiniteNumber(obj.spaceBefore, 0, 0, 120)}
        : {}),
      ...(typeof obj.spaceAfter === 'number' && obj.spaceAfter > 0
        ? {spaceAfter: asFiniteNumber(obj.spaceAfter, 0, 0, 120)}
        : {}),
      ...(listStyle ? {listStyle} : {}),
      ...(customBullet ? {customBullet} : {}),
      ...(columns ? {columns} : {}),
      ...(autoFitMode ? {autoFitMode} : {}),
      ...(dir ? {dir} : {}),
      ...(typeof obj.spellCheck === 'boolean' ? {spellCheck: obj.spellCheck} : {}),
      ...(role ? {role} : {}),
      ...(typeof obj.autoShrink === 'boolean' ? {autoShrink: obj.autoShrink} : {}),
      ...(typeof obj.originalFontSize === 'number' && Number.isFinite(obj.originalFontSize)
        ? {originalFontSize: obj.originalFontSize}
        : {}),
      ...(typeof obj.hasOverflow === 'boolean' ? {hasOverflow: obj.hasOverflow} : {}),
    };
    return el;
  }

  if (rawType === 'shape') {
    const shapeKind: ShapeKind =
      typeof obj.shapeKind === 'string' && VALID_SHAPES.has(obj.shapeKind as ShapeKind)
        ? (obj.shapeKind as ShapeKind)
        : 'rect';
    const dashStyle: StrokeDashStyle | undefined =
      obj.dashStyle === 'solid' || obj.dashStyle === 'dashed' || obj.dashStyle === 'dotted'
        ? obj.dashStyle
        : undefined;
    const gradientFill = sanitizeLinearGradient(obj.gradientFill);
    const el: ShapeElement = {
      ...base,
      type: 'shape',
      shapeKind,
      fill: asColor(obj.fill, '#1D4ED8'),
      ...(gradientFill ? {gradientFill} : {}),
      stroke: asColor(obj.stroke, 'transparent'),
      strokeWidth: asFiniteNumber(obj.strokeWidth, 0, 0, 32),
      ...(dashStyle ? {dashStyle} : {}),
      ...(obj.cornerRadius !== undefined
        ? {cornerRadius: asFiniteNumber(obj.cornerRadius, 0, 0, 200)}
        : {}),
      ...(typeof obj.label === 'string' ? {label: obj.label} : {}),
      ...(obj.labelColor !== undefined ? {labelColor: asColor(obj.labelColor, '#FFFFFF')} : {}),
      ...(obj.labelFontSize !== undefined
        ? {labelFontSize: asFiniteNumber(obj.labelFontSize, 15, 8, 96)}
        : {}),
      ...(typeof obj.labelBold === 'boolean' ? {labelBold: obj.labelBold} : {}),
    };
    return el;
  }

  if (rawType === 'image') {
    const rawSrc = typeof obj.src === 'string' ? obj.src : '';
    const existingAssetId = asOptionalString(obj.assetId, 120);
    let assetId = existingAssetId;
    let src = rawSrc;

    if (rawSrc && isSafeImageDataUrl(rawSrc)) {
      const hash = hashAssetDataUrl(rawSrc);
      assets[hash] = rawSrc;
      assetId = hash;
      src = '';
    } else if (existingAssetId && assets[existingAssetId]) {
      src = '';
    } else if (rawSrc && !isSafeImageDataUrl(rawSrc)) {
      // Keep non-data-url safe only if http/https is NOT injected (offline app: blank out unsafe schemes)
      src = rawSrc.startsWith('/assets/') ? rawSrc : '';
    }

    const alt = asOptionalString(obj.alt, 300) ?? altText ?? 'Slide image';
    const objectFit: ImageObjectFit | undefined =
      obj.objectFit === 'fill' || obj.objectFit === 'cover' || obj.objectFit === 'contain'
        ? obj.objectFit
        : undefined;
    const maskShape: ImageMaskShape | undefined =
      obj.maskShape === 'rect' ||
      obj.maskShape === 'rounded' ||
      obj.maskShape === 'circle' ||
      obj.maskShape === 'pill'
        ? obj.maskShape
        : undefined;
    const crop = sanitizeImageCrop(obj.crop);
    const filters = sanitizeImageFilters(obj.filters);

    const el: ImageElement = {
      ...base,
      type: 'image',
      src,
      ...(assetId ? {assetId} : {}),
      alt,
      ...(altText ? {altText} : {altText: alt}),
      ...(obj.cornerRadius !== undefined
        ? {cornerRadius: asFiniteNumber(obj.cornerRadius, 0, 0, 200)}
        : {}),
      ...(objectFit ? {objectFit} : {}),
      ...(crop ? {crop} : {}),
      ...(maskShape ? {maskShape} : {}),
      ...(filters ? {filters} : {}),
      ...(obj.borderColor !== undefined
        ? {borderColor: asColor(obj.borderColor, 'transparent')}
        : {}),
      ...(obj.borderWidth !== undefined
        ? {borderWidth: asFiniteNumber(obj.borderWidth, 0, 0, 24)}
        : {}),
    };
    return el;
  }

  if (rawType === 'table') {
    const rawRows = Array.isArray(obj.rows) ? obj.rows : [];
    const rows: string[][] = rawRows
      .filter((r): r is unknown[] => Array.isArray(r))
      .map((r) => r.map((cell) => (typeof cell === 'string' ? cell : String(cell ?? ''))));
    const safeRows =
      rows.length > 0 && rows[0].length > 0
        ? rows
        : [
            ['Column 1', 'Column 2'],
            ['Cell 1', 'Cell 2'],
          ];
    const el: TableElement = {
      ...base,
      type: 'table',
      rows: safeRows,
      headerBg: asColor(obj.headerBg, '#1D4ED8'),
      headerColor: asColor(obj.headerColor, '#FFFFFF'),
      cellBg: asColor(obj.cellBg, '#F8FAFC'),
      cellColor: asColor(obj.cellColor, '#0F172A'),
      borderColor: asColor(obj.borderColor, '#CBD5E1'),
      fontSize: asFiniteNumber(obj.fontSize, 14, 8, 48),
    };
    return el;
  }

  if (rawType === 'chart') {
    const chartKind: SlideChartKind =
      typeof obj.chartKind === 'string' && VALID_CHARTS.has(obj.chartKind as SlideChartKind)
        ? (obj.chartKind as SlideChartKind)
        : 'bar';
    const labels = Array.isArray(obj.labels)
      ? obj.labels.map((l, i) => (typeof l === 'string' ? l : `Item ${i + 1}`))
      : ['Q1', 'Q2', 'Q3'];
    const values = Array.isArray(obj.values)
      ? obj.values.map((v) => asFiniteNumber(v, 0))
      : [20, 40, 60];
    const colors = Array.isArray(obj.colors)
      ? obj.colors.map((c) => asColor(c, '#1D4ED8'))
      : ['#1D4ED8', '#0284C7', '#0F766E'];
    const el: ChartElement = {
      ...base,
      type: 'chart',
      chartKind,
      title: typeof obj.title === 'string' ? obj.title : 'Chart',
      labels: labels.length > 0 ? labels : ['A'],
      values: values.length > 0 ? values : [10],
      colors: colors.length > 0 ? colors : ['#1D4ED8'],
    };
    return el;
  }

  // GroupElement (guard max nesting depth to prevent pathological recursion)
  if (depth >= 8) return null;
  const rawChildren = Array.isArray(obj.children) ? obj.children : [];
  const children = rawChildren
    .map((child, childIdx) => migrateElement(child, childIdx, assets, depth + 1))
    .filter((child): child is SlideElement => child !== null);

  if (children.length === 0) return null;

  const group: GroupElement = {
    ...base,
    type: 'group',
    children,
  };
  return group;
}

function migrateGuides(raw: unknown): SlideGuide[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const guides: SlideGuide[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const orientation =
      obj.orientation === 'horizontal' || obj.orientation === 'vertical'
        ? obj.orientation
        : null;
    if (!orientation) continue;
    const maxPos = orientation === 'vertical' ? SLIDE_WIDTH : SLIDE_HEIGHT * 2;
    const position = asFiniteNumber(obj.position, 0, 0, maxPos);
    const id = asOptionalString(obj.id, 80) ?? createSlideUid('guide');
    guides.push({id, orientation, position});
  }
  return guides.length > 0 ? guides : undefined;
}

function migrateSections(raw: unknown): SlideSection[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const seen = new Set<string>();
  const sections: SlideSection[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = asOptionalString(obj.id, 80) ?? createSlideUid('sec');
    if (seen.has(id)) continue;
    seen.add(id);
    sections.push({
      id,
      name: asOptionalString(obj.name, 120) ?? 'Section',
      ...(typeof obj.collapsed === 'boolean' ? {collapsed: obj.collapsed} : {}),
    });
  }
  return sections.length > 0 ? sections : undefined;
}

/**
 * Migrates any saved Slides deck (v1, unversioned, partial, or corrupt) into a valid v2
 * PresentationDeck. Never throws; on corrupt data falls back to a clean blank deck with
 * `recoveredFromError: true` and a user-facing warning message. Idempotent by design.
 */
export function migrateDeck(raw: unknown, fallbackTitle = 'Untitled Presentation'): MigrateDeckResult {
  try {
    if (!raw || typeof raw !== 'object') {
      const blank = createBlankDeck(fallbackTitle);
      return {
        deck: {...blank, schemaVersion: CURRENT_SLIDES_SCHEMA_VERSION, assets: {}},
        recoveredFromError: true,
        migratedFromVersion: 0,
        warning: 'The saved presentation data was unreadable. Recovered with a clean blank deck.',
      };
    }

    // Unwrap PersistedSlidesMeta wrapper if passed directly
    const root = raw as Record<string, unknown>;
    const unwrapped =
      root.deck && typeof root.deck === 'object' ? (root.deck as Record<string, unknown>) : root;

    const migratedFromVersion =
      typeof unwrapped.schemaVersion === 'number'
        ? unwrapped.schemaVersion
        : typeof root.version === 'number'
          ? root.version
          : 1;

    const themeId =
      typeof unwrapped.themeId === 'string' && unwrapped.themeId.trim()
        ? getSlideTheme(unwrapped.themeId).id
        : 'executive-slate';
    const theme = getSlideTheme(themeId);

    const aspectRatio: SlideAspectRatio = unwrapped.aspectRatio === '4:3' ? '4:3' : '16:9';
    const title = asOptionalString(unwrapped.title, 200) ?? fallbackTitle;

    const rawMaster =
      unwrapped.master && typeof unwrapped.master === 'object'
        ? (unwrapped.master as Record<string, unknown>)
        : {};
    const master = {
      footerText: typeof rawMaster.footerText === 'string' ? rawMaster.footerText : 'eSZ OFFICE',
      showSlideNumbers:
        typeof rawMaster.showSlideNumbers === 'boolean' ? rawMaster.showSlideNumbers : true,
      showAccentBar:
        typeof rawMaster.showAccentBar === 'boolean' ? rawMaster.showAccentBar : true,
    };

    // Preserve valid existing assets
    const assets: Record<string, string> = {};
    if (unwrapped.assets && typeof unwrapped.assets === 'object') {
      for (const [k, v] of Object.entries(unwrapped.assets as Record<string, unknown>)) {
        if (typeof v === 'string' && isSafeImageDataUrl(v)) {
          assets[k] = v;
        }
      }
    }

    const sections = migrateSections(unwrapped.sections);
    const validSectionIds = new Set((sections ?? []).map((s) => s.id));

    const rawSlides = Array.isArray(unwrapped.slides) ? unwrapped.slides : [];
    const slides: SlideItem[] = [];
    const seenSlideIds = new Set<string>();

    for (const rawSlide of rawSlides) {
      if (!rawSlide || typeof rawSlide !== 'object') continue;
      const sObj = rawSlide as Record<string, unknown>;
      let slideId = asOptionalString(sObj.id, 120) ?? createSlideUid('slide');
      if (seenSlideIds.has(slideId)) {
        slideId = createSlideUid('slide');
      }
      seenSlideIds.add(slideId);

      const layout: SlideLayoutKind =
        typeof sObj.layout === 'string' && VALID_LAYOUTS.has(sObj.layout as SlideLayoutKind)
          ? (sObj.layout as SlideLayoutKind)
          : 'blank';
      const transition: SlideTransitionKind =
        typeof sObj.transition === 'string' &&
        VALID_TRANSITIONS.has(sObj.transition as SlideTransitionKind)
          ? (sObj.transition as SlideTransitionKind)
          : 'none';
      const background = asColor(sObj.background, theme.background);
      const notes = typeof sObj.notes === 'string' ? sObj.notes : '';
      const rawEls = Array.isArray(sObj.elements) ? sObj.elements : [];
      const elements: SlideElement[] = [];
      for (let idx = 0; idx < rawEls.length; idx += 1) {
        const migrated = migrateElement(rawEls[idx], elements.length, assets, 0);
        if (migrated) {
          elements.push({...migrated, zIndex: elements.length});
        }
      }

      const sectionId =
        typeof sObj.sectionId === 'string' && validSectionIds.has(sObj.sectionId)
          ? sObj.sectionId
          : undefined;
      const guides = migrateGuides(sObj.guides);
      const name = asOptionalString(sObj.name, 120);

      const backgroundGradient = sanitizeLinearGradient(sObj.backgroundGradient);
      const backgroundImage = sanitizeBackgroundImage(sObj.backgroundImage, assets);

      slides.push({
        id: slideId,
        layout,
        background,
        ...(backgroundGradient ? {backgroundGradient} : {}),
        ...(backgroundImage ? {backgroundImage} : {}),
        transition,
        notes,
        elements,
        ...(sObj.hidden === true ? {hidden: true} : {}),
        ...(sectionId ? {sectionId} : {}),
        ...(name ? {name} : {}),
        ...(guides ? {guides} : {}),
      });
    }

    if (slides.length === 0) {
      const blank = createBlankDeck(title, themeId);
      const normalized = migrateDeck(
        {...blank, schemaVersion: CURRENT_SLIDES_SCHEMA_VERSION},
        title,
      );
      return {
        deck: normalized.deck,
        recoveredFromError: true,
        migratedFromVersion,
        warning: 'The presentation contained no valid slides. Recovered with a starter slide.',
      };
    }

    const activeSlideId =
      typeof unwrapped.activeSlideId === 'string' &&
      slides.some((s) => s.id === unwrapped.activeSlideId)
        ? unwrapped.activeSlideId
        : slides[0].id;

    // Garbage-collect unreferenced assets so deck.assets stays lean and deterministic
    const usedAssetIds = new Set<string>();
    const collectAssets = (els: SlideElement[]) => {
      for (const el of els) {
        if (el.type === 'image' && el.assetId) {
          usedAssetIds.add(el.assetId);
        } else if (el.type === 'group') {
          collectAssets(el.children);
        }
      }
    };
    for (const s of slides) {
      if (s.backgroundImage?.assetId) usedAssetIds.add(s.backgroundImage.assetId);
      collectAssets(s.elements);
    }

    const prunedAssets: Record<string, string> = {};
    for (const id of usedAssetIds) {
      if (assets[id]) prunedAssets[id] = assets[id];
    }

    const deck: PresentationDeck = {
      title,
      themeId,
      aspectRatio,
      master,
      slides,
      activeSlideId,
      ...(sections ? {sections} : {}),
      schemaVersion: CURRENT_SLIDES_SCHEMA_VERSION,
      assets: prunedAssets,
    };

    return {
      deck,
      recoveredFromError: false,
      migratedFromVersion,
    };
  } catch {
    const blank = createBlankDeck(fallbackTitle);
    return {
      deck: {...blank, schemaVersion: CURRENT_SLIDES_SCHEMA_VERSION, assets: {}},
      recoveredFromError: true,
      migratedFromVersion: 0,
      warning: 'An error occurred while reading this presentation. Recovered with a clean deck.',
    };
  }
}

/**
 * Recursively projects GroupElement children into flat slide-space elements for
 * PPTX/PDF export and text previews, honoring visibility flags.
 */
export function flattenSlideElementsForExport(
  elements: SlideElement[],
  opts?: {includeHidden?: boolean},
  offsetX = 0,
  offsetY = 0,
  parentRotation = 0,
  parentOpacity = 1,
): Exclude<SlideElement, GroupElement>[] {
  const includeHidden = opts?.includeHidden ?? false;
  const out: Exclude<SlideElement, GroupElement>[] = [];

  for (const el of elements) {
    if (!includeHidden && el.hidden) continue;
    const effectiveOpacity = (el.opacity ?? 1) * parentOpacity;

    if (el.type === 'group') {
      const groupCx = offsetX + el.x + el.width / 2;
      const groupCy = offsetY + el.y + el.height / 2;
      const rad = ((el.rotation || 0) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);

      for (const child of el.children) {
        if (!includeHidden && child.hidden) continue;
        // Child position is in group-local coordinates relative to (el.x, el.y)
        const childLocalCx = child.x + child.width / 2 - el.width / 2;
        const childLocalCy = child.y + child.height / 2 - el.height / 2;
        const rotCx = groupCx + childLocalCx * cos - childLocalCy * sin;
        const rotCy = groupCy + childLocalCx * sin + childLocalCy * cos;
        const worldX = rotCx - child.width / 2;
        const worldY = rotCy - child.height / 2;

        const projectedChild: SlideElement = {
          ...child,
          x: worldX,
          y: worldY,
          rotation: ((child.rotation || 0) + (el.rotation || 0) + parentRotation) % 360,
          opacity: (child.opacity ?? 1) * effectiveOpacity,
        };

        if (projectedChild.type === 'group') {
          out.push(
            ...flattenSlideElementsForExport(
              [projectedChild],
              opts,
              0,
              0,
              0,
              1,
            ),
          );
        } else {
          out.push(projectedChild);
        }
      }
      continue;
    }

    out.push({
      ...el,
      x: el.x + offsetX,
      y: el.y + offsetY,
      rotation: ((el.rotation || 0) + parentRotation) % 360,
      ...(effectiveOpacity !== 1 ? {opacity: effectiveOpacity} : {}),
    });
  }

  return out;
}
