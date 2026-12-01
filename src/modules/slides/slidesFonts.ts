import type {PresentationDeck, SlideElement, SlideItem, TextElement} from './slidesTypes';

export type SlideFontCategory = 'sans' | 'serif' | 'mono';

export type SlideFontCatalogGroup = 'bundled' | 'office' | 'system';

export type SlideFontStatusKind =
  | 'bundled'
  | 'metric-mapped'
  | 'custom'
  | 'system-fallback';

export interface SlideFontCatalogEntry {
  family: string;
  group: SlideFontCatalogGroup;
  category: SlideFontCategory;
  substitute?: string;
  note: string;
}

export interface SlideFontStatus {
  canonical: string;
  status: SlideFontStatusKind;
  category: SlideFontCategory;
  substitute?: string;
  badge: string;
  description: string;
}

export interface DeckFontUsage {
  family: string;
  count: number;
  slideIndices: number[];
  status: SlideFontStatusKind;
  substitute?: string;
  badge: string;
  category: SlideFontCategory;
}

export type CustomFontFormat = 'ttf' | 'otf' | 'woff2';

export interface CustomFontPdfPayload {
  family: string;
  format: CustomFontFormat;
  bytes: Uint8Array;
}

export const MAX_CUSTOM_FONT_BYTES = 5 * 1024 * 1024; // 5 MB

const CSS_GENERIC_FONTS = new Set([
  'sans-serif',
  'serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  '-apple-system',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
  'inherit',
  'initial',
  'unset',
  'revert',
]);

/**
 * Self-hosted SIL OFL 1.1 fonts bundled directly in /public/fonts/ (.woff2 + .ttf).
 * Guaranteed 100% offline visual & PDF embedding parity on Linux, Android, macOS, and Windows.
 */
export const BUNDLED_SLIDE_FONTS = [
  'Carlito',
  'Caladea',
  'Liberation Sans',
  'Liberation Serif',
  'Liberation Mono',
] as const;

const BUNDLED_FONT_SET = new Set<string>(BUNDLED_SLIDE_FONTS.map((f) => f.toLowerCase()));

interface MetricSubSpec {
  bundledFamily: (typeof BUNDLED_SLIDE_FONTS)[number];
  exactMetric: boolean;
  category: SlideFontCategory;
}

/**
 * Render-only metric-compatible substitutions for standard Microsoft Office & classic fonts.
 * The deck model and exported PPTX always preserve the canonical family name (e.g. "Calibri"),
 * while on-screen canvas, SVG, and PDF embedding use the bundled metric-compatible font.
 */
export const OFFICE_METRIC_SUBSTITUTES: Readonly<Record<string, MetricSubSpec>> = {
  calibri: {bundledFamily: 'Carlito', exactMetric: true, category: 'sans'},
  'calibri light': {bundledFamily: 'Carlito', exactMetric: true, category: 'sans'},
  cambria: {bundledFamily: 'Caladea', exactMetric: true, category: 'serif'},
  'cambria math': {bundledFamily: 'Caladea', exactMetric: true, category: 'serif'},
  arial: {bundledFamily: 'Liberation Sans', exactMetric: true, category: 'sans'},
  'arial narrow': {bundledFamily: 'Liberation Sans', exactMetric: false, category: 'sans'},
  helvetica: {bundledFamily: 'Liberation Sans', exactMetric: true, category: 'sans'},
  'helvetica neue': {bundledFamily: 'Liberation Sans', exactMetric: false, category: 'sans'},
  'times new roman': {bundledFamily: 'Liberation Serif', exactMetric: true, category: 'serif'},
  times: {bundledFamily: 'Liberation Serif', exactMetric: true, category: 'serif'},
  'courier new': {bundledFamily: 'Liberation Mono', exactMetric: true, category: 'mono'},
  courier: {bundledFamily: 'Liberation Mono', exactMetric: true, category: 'mono'},
  consolas: {bundledFamily: 'Liberation Mono', exactMetric: false, category: 'mono'},
  menlo: {bundledFamily: 'Liberation Mono', exactMetric: false, category: 'mono'},
  monaco: {bundledFamily: 'Liberation Mono', exactMetric: false, category: 'mono'},
  georgia: {bundledFamily: 'Caladea', exactMetric: false, category: 'serif'},
  garamond: {bundledFamily: 'Liberation Serif', exactMetric: false, category: 'serif'},
  palatino: {bundledFamily: 'Liberation Serif', exactMetric: false, category: 'serif'},
  'palatino linotype': {bundledFamily: 'Liberation Serif', exactMetric: false, category: 'serif'},
  'book antiqua': {bundledFamily: 'Liberation Serif', exactMetric: false, category: 'serif'},
  'trebuchet ms': {bundledFamily: 'Carlito', exactMetric: false, category: 'sans'},
  verdana: {bundledFamily: 'Liberation Sans', exactMetric: false, category: 'sans'},
  tahoma: {bundledFamily: 'Liberation Sans', exactMetric: false, category: 'sans'},
  'segoe ui': {bundledFamily: 'Carlito', exactMetric: false, category: 'sans'},
  'plus jakarta sans': {bundledFamily: 'Carlito', exactMetric: false, category: 'sans'},
  'dm sans': {bundledFamily: 'Carlito', exactMetric: false, category: 'sans'},
  impact: {bundledFamily: 'Liberation Sans', exactMetric: false, category: 'sans'},
};

export const SLIDE_FONT_CATALOG: readonly SlideFontCatalogEntry[] = [
  // Office metric-compatible families (canonical PowerPoint names)
  {
    family: 'Calibri',
    group: 'office',
    category: 'sans',
    substitute: 'Carlito',
    note: 'Metric-matched offline via Carlito',
  },
  {
    family: 'Arial',
    group: 'office',
    category: 'sans',
    substitute: 'Liberation Sans',
    note: 'Metric-matched offline via Liberation Sans',
  },
  {
    family: 'Cambria',
    group: 'office',
    category: 'serif',
    substitute: 'Caladea',
    note: 'Metric-matched offline via Caladea',
  },
  {
    family: 'Times New Roman',
    group: 'office',
    category: 'serif',
    substitute: 'Liberation Serif',
    note: 'Metric-matched offline via Liberation Serif',
  },
  {
    family: 'Courier New',
    group: 'office',
    category: 'mono',
    substitute: 'Liberation Mono',
    note: 'Metric-matched offline via Liberation Mono',
  },
  // Bundled SIL OFL offline fonts
  {
    family: 'Carlito',
    group: 'bundled',
    category: 'sans',
    note: 'Bundled offline sans (Calibri metrics)',
  },
  {
    family: 'Caladea',
    group: 'bundled',
    category: 'serif',
    note: 'Bundled offline serif (Cambria metrics)',
  },
  {
    family: 'Liberation Sans',
    group: 'bundled',
    category: 'sans',
    note: 'Bundled offline sans (Arial metrics)',
  },
  {
    family: 'Liberation Serif',
    group: 'bundled',
    category: 'serif',
    note: 'Bundled offline serif (Times metrics)',
  },
  {
    family: 'Liberation Mono',
    group: 'bundled',
    category: 'mono',
    note: 'Bundled offline monospace (Courier metrics)',
  },
  // Classic / System presentation fonts
  {
    family: 'Plus Jakarta Sans',
    group: 'system',
    category: 'sans',
    substitute: 'Carlito',
    note: 'Modern geometric display sans',
  },
  {
    family: 'DM Sans',
    group: 'system',
    category: 'sans',
    substitute: 'Carlito',
    note: 'Clean presentation body sans',
  },
  {
    family: 'Georgia',
    group: 'system',
    category: 'serif',
    substitute: 'Caladea',
    note: 'Classic editorial serif',
  },
  {
    family: 'Trebuchet MS',
    group: 'system',
    category: 'sans',
    substitute: 'Carlito',
    note: 'Humanist presentation sans',
  },
  {
    family: 'Verdana',
    group: 'system',
    category: 'sans',
    substitute: 'Liberation Sans',
    note: 'Wide legible screen sans',
  },
  {
    family: 'Tahoma',
    group: 'system',
    category: 'sans',
    substitute: 'Liberation Sans',
    note: 'Compact UI & slide sans',
  },
  {
    family: 'Segoe UI',
    group: 'system',
    category: 'sans',
    substitute: 'Carlito',
    note: 'Clean modern Windows sans',
  },
];

const SERIF_KEYWORDS = [
  'serif',
  'georgia',
  'times',
  'cambria',
  'caladea',
  'garamond',
  'palatino',
  'book antiqua',
  'baskerville',
  'didot',
  'bodoni',
  'charter',
  'merriweather',
  'playfair',
  'constantia',
  'century',
  'minion',
  'lora',
  'crimson',
];

const MONO_KEYWORDS = [
  'mono',
  'courier',
  'consolas',
  'menlo',
  'monaco',
  'fira code',
  'jetbrains',
  'source code',
  'lucida console',
  'inconsolata',
];

export function cleanSlideFontName(raw: string | undefined): string {
  if (!raw) return '';
  return raw
    .split(',')[0]
    .replace(/['";{}<>]/g, '')
    .trim();
}

export function inferSlideFontCategory(fontName: string | undefined): SlideFontCategory {
  const lower = cleanSlideFontName(fontName).toLowerCase();
  if (!lower) return 'sans';
  const mapped = OFFICE_METRIC_SUBSTITUTES[lower];
  if (mapped) return mapped.category;
  if (MONO_KEYWORDS.some((k) => lower.includes(k))) return 'mono';
  const withoutSansSerif = lower.replace(/sans-serif/g, '');
  if (SERIF_KEYWORDS.some((k) => withoutSansSerif.includes(k))) return 'serif';
  return 'sans';
}

function quoteCssFontToken(name: string): string {
  const clean = name.trim();
  if (!clean) return '';
  if (CSS_GENERIC_FONTS.has(clean.toLowerCase())) return clean;
  if (/[\s]/.test(clean) && !clean.startsWith("'") && !clean.startsWith('"')) {
    return `'${clean}'`;
  }
  return clean;
}

/**
 * Resolves a canonical slide font family into an offline-safe, metric-compatible CSS/Canvas
 * font stack. Preserves the primary name first (so custom or locally installed faces win),
 * immediately followed by the bundled SIL OFL metric-compatible substitute so offline
 * Linux/Android/macOS rendering matches PowerPoint metrics cleanly.
 */
export function resolveSlideFontStack(
  fontFamily: string | undefined,
  customFamilies?: readonly string[],
): string {
  const primary = cleanSlideFontName(fontFamily) || 'Carlito';
  const lower = primary.toLowerCase();
  const isCustom = Boolean(
    customFamilies?.some((f) => cleanSlideFontName(f).toLowerCase() === lower),
  );
  const category = inferSlideFontCategory(primary);
  const sub = !isCustom ? OFFICE_METRIC_SUBSTITUTES[lower] : undefined;

  const candidates: string[] = [primary];

  if (sub && sub.bundledFamily.toLowerCase() !== lower) {
    candidates.push(sub.bundledFamily);
  }

  if (category === 'mono') {
    candidates.push('Liberation Mono', 'Courier New', 'Consolas', 'ui-monospace', 'monospace');
  } else if (category === 'serif') {
    candidates.push('Caladea', 'Liberation Serif', 'Georgia', 'Times New Roman', 'serif');
  } else {
    candidates.push(
      'Carlito',
      'Liberation Sans',
      'DM Sans',
      'Plus Jakarta Sans',
      'Arial',
      'Helvetica',
      'system-ui',
      'sans-serif',
    );
  }

  const seen = new Set<string>();
  const stack: string[] = [];
  for (const entry of candidates) {
    const key = entry.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    stack.push(quoteCssFontToken(entry));
  }
  return stack.join(', ');
}

/**
 * Classifies a font family for UI badges, Font Manager status, and missing-font detection.
 */
export function getSlideFontStatus(
  fontFamily: string | undefined,
  customFamilies?: readonly string[],
): SlideFontStatus {
  const canonical = cleanSlideFontName(fontFamily) || 'Carlito';
  const lower = canonical.toLowerCase();
  const category = inferSlideFontCategory(canonical);

  if (customFamilies?.some((f) => cleanSlideFontName(f).toLowerCase() === lower)) {
    return {
      canonical,
      status: 'custom',
      category,
      badge: 'Custom',
      description: 'Locally installed custom font (stored offline in IndexedDB).',
    };
  }

  if (BUNDLED_FONT_SET.has(lower)) {
    return {
      canonical,
      status: 'bundled',
      category,
      badge: 'Offline',
      description: 'Bundled offline font with exact PDF & canvas embedding.',
    };
  }

  const sub = OFFICE_METRIC_SUBSTITUTES[lower];
  if (sub?.exactMetric) {
    return {
      canonical,
      status: 'metric-mapped',
      category: sub.category,
      substitute: sub.bundledFamily,
      badge: `Mapped → ${sub.bundledFamily}`,
      description: `Preserved as "${canonical}" in PPTX; rendered and PDF-embedded via metric-compatible ${sub.bundledFamily}.`,
    };
  }

  const fallbackBundled =
    sub?.bundledFamily ??
    (category === 'mono'
      ? 'Liberation Mono'
      : category === 'serif'
        ? 'Liberation Serif'
        : 'Carlito');

  return {
    canonical,
    status: 'system-fallback',
    category,
    substitute: fallbackBundled,
    badge: `Fallback → ${fallbackBundled}`,
    description: `Not bundled offline; falls back to ${fallbackBundled} when missing on this device or in PDF export.`,
  };
}

function collectFontsFromElements(
  elements: SlideElement[],
  slideIdx: number,
  usageMap: Map<string, {canonical: string; count: number; slides: Set<number>}>,
): void {
  const record = (raw: string | undefined) => {
    const clean = cleanSlideFontName(raw);
    if (!clean) return;
    const key = clean.toLowerCase();
    const existing = usageMap.get(key);
    if (existing) {
      existing.count += 1;
      existing.slides.add(slideIdx);
    } else {
      usageMap.set(key, {canonical: clean, count: 1, slides: new Set([slideIdx])});
    }
  };

  for (const el of elements) {
    if (el.type === 'group') {
      collectFontsFromElements(el.children, slideIdx, usageMap);
      continue;
    }
    if (el.type !== 'text') continue;

    let hadRunFont = false;
    if (el.paragraphs && el.paragraphs.length > 0) {
      for (const para of el.paragraphs) {
        for (const run of para.runs) {
          if (run.fontFamily) {
            record(run.fontFamily);
            hadRunFont = true;
          }
        }
      }
    }
    if (!hadRunFont || el.fontFamily) {
      record(el.fontFamily);
    }
  }
}

/**
 * Audits every font used across all slides, text elements, rich text runs, and nested groups.
 */
export function collectDeckFonts(
  deck: PresentationDeck,
  customFamilies?: readonly string[],
): DeckFontUsage[] {
  const usageMap = new Map<string, {canonical: string; count: number; slides: Set<number>}>();
  deck.slides.forEach((slide, idx) => {
    collectFontsFromElements(slide.elements, idx, usageMap);
  });

  const entries: DeckFontUsage[] = [];
  for (const item of usageMap.values()) {
    const info = getSlideFontStatus(item.canonical, customFamilies);
    entries.push({
      family: item.canonical,
      count: item.count,
      slideIndices: Array.from(item.slides).sort((a, b) => a - b),
      status: info.status,
      substitute: info.substitute,
      badge: info.badge,
      category: info.category,
    });
  }

  return entries.sort((a, b) => b.count - a.count || a.family.localeCompare(b.family));
}

/**
 * Returns deck fonts that rely on non-exact system fallback (neither bundled,
 * exact Office metric-mapped, nor uploaded as a custom local font).
 */
export function detectMissingDeckFonts(
  deck: PresentationDeck,
  customFamilies?: readonly string[],
): DeckFontUsage[] {
  return collectDeckFonts(deck, customFamilies).filter((u) => u.status === 'system-fallback');
}

function replaceFontInElement(
  el: SlideElement,
  fromLower: string,
  toFont: string,
): {element: SlideElement; count: number} {
  if (el.type === 'group') {
    let groupCount = 0;
    const nextChildren = el.children.map((child) => {
      const res = replaceFontInElement(child, fromLower, toFont);
      groupCount += res.count;
      return res.element;
    });
    if (groupCount === 0) return {element: el, count: 0};
    return {element: {...el, children: nextChildren}, count: groupCount};
  }

  if (el.type !== 'text') return {element: el, count: 0};

  let count = 0;
  let nextEl: TextElement = el;
  const elFontMatches = cleanSlideFontName(el.fontFamily).toLowerCase() === fromLower;
  if (elFontMatches) {
    nextEl = {...nextEl, fontFamily: toFont};
    count += 1;
  }

  if (el.paragraphs && el.paragraphs.length > 0) {
    let parasChanged = false;
    const nextParas = el.paragraphs.map((para) => {
      let runsChanged = false;
      const nextRuns = para.runs.map((run) => {
        if (run.fontFamily && cleanSlideFontName(run.fontFamily).toLowerCase() === fromLower) {
          runsChanged = true;
          count += 1;
          return {...run, fontFamily: toFont};
        }
        return run;
      });
      if (!runsChanged) return para;
      parasChanged = true;
      return {...para, runs: nextRuns};
    });
    if (parasChanged) {
      nextEl = {...nextEl, paragraphs: nextParas};
    }
  }

  return {element: count > 0 ? nextEl : el, count};
}

/**
 * Replaces every occurrence of `fromFont` with `toFont` across all slides, text boxes,
 * rich text runs, and grouped elements. Pure & immutable so it dispatches cleanly as a
 * single undoable `replaceSlides` command.
 */
export function replaceDeckFont(
  slides: SlideItem[],
  fromFont: string,
  toFont: string,
): {slides: SlideItem[]; updatedCount: number} {
  const fromClean = cleanSlideFontName(fromFont);
  const toClean = cleanSlideFontName(toFont);
  if (!fromClean || !toClean || fromClean.toLowerCase() === toClean.toLowerCase()) {
    return {slides, updatedCount: 0};
  }
  const fromLower = fromClean.toLowerCase();
  let updatedCount = 0;

  const nextSlides = slides.map((slide) => {
    let slideCount = 0;
    const nextElements = slide.elements.map((el) => {
      const res = replaceFontInElement(el, fromLower, toClean);
      slideCount += res.count;
      return res.element;
    });
    updatedCount += slideCount;
    return slideCount > 0 ? {...slide, elements: nextElements} : slide;
  });

  return {slides: updatedCount > 0 ? nextSlides : slides, updatedCount};
}

/**
 * Inspects binary magic header bytes to verify real font files (.ttf, .otf, .woff2).
 */
export function detectFontFormatFromBytes(bytes: Uint8Array): CustomFontFormat | null {
  if (!bytes || bytes.byteLength < 12) return null;
  const b0 = bytes[0];
  const b1 = bytes[1];
  const b2 = bytes[2];
  const b3 = bytes[3];

  // WOFF2: 'wOF2' (0x77 0x4F 0x46 0x32)
  if (b0 === 0x77 && b1 === 0x4f && b2 === 0x46 && b3 === 0x32) {
    return 'woff2';
  }
  // OpenType CFF: 'OTTO' (0x4F 0x54 0x54 0x4F)
  if (b0 === 0x4f && b1 === 0x54 && b2 === 0x54 && b3 === 0x4f) {
    return 'otf';
  }
  // TrueType: 0x00 0x01 0x00 0x00, or Apple 'true' (0x74 0x72 0x75 0x65)
  if (
    (b0 === 0x00 && b1 === 0x01 && b2 === 0x00 && b3 === 0x00) ||
    (b0 === 0x74 && b1 === 0x72 && b2 === 0x75 && b3 === 0x65)
  ) {
    return 'ttf';
  }
  return null;
}

/**
 * Sanitizes a user-provided filename or font family name into a safe CSS/PPTX font family name.
 */
export function sanitizeCustomFontName(raw: string): string {
  const baseName = raw
    .replace(/^.*[/\\]/, '')
    .replace(/\.(ttf|otf|woff2)$/i, '');

  const cleaned = baseName
    .replace(/[-_]+/g, ' ')
    // Strip quotes, CSS delimiters, HTML brackets, and ASCII control characters
    // eslint-disable-next-line no-control-regex
    .replace(/['";{}<>\\/\x00-\x1f\x7f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return cleaned.slice(0, 64);
}

export type CustomFontValidationResult =
  | {ok: true; format: CustomFontFormat; family: string; sizeBytes: number}
  | {ok: false; error: string};

export function validateCustomFontUpload(
  fileName: string,
  bytes: Uint8Array,
  familyOverride?: string,
): CustomFontValidationResult {
  if (!bytes || bytes.byteLength === 0) {
    return {ok: false, error: 'Font file is empty.'};
  }
  if (bytes.byteLength > MAX_CUSTOM_FONT_BYTES) {
    return {
      ok: false,
      error: `Font file exceeds the 5 MB limit (${(bytes.byteLength / (1024 * 1024)).toFixed(1)} MB).`,
    };
  }
  const format = detectFontFormatFromBytes(bytes);
  if (!format) {
    return {
      ok: false,
      error: 'Unsupported or invalid font file. Upload a valid .ttf, .otf, or .woff2 font.',
    };
  }
  const family = sanitizeCustomFontName(familyOverride?.trim() || fileName);
  if (!family) {
    return {ok: false, error: 'Could not determine a valid font family name.'};
  }
  if (CSS_GENERIC_FONTS.has(family.toLowerCase())) {
    return {ok: false, error: `"${family}" is a reserved CSS keyword. Choose another font name.`};
  }
  return {ok: true, format, family, sizeBytes: bytes.byteLength};
}
