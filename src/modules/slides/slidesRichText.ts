import {sanitizePastedText, sanitizeSlideLinkUrl} from './slidesMigrate';
import {applyTextTransform} from './slidesShapes';
import {classifyFontCategory, getSlideFontCssStack} from './slidesTextFit';
import type {
  PresentationDeck,
  SlideElement,
  SlideElementLink,
  SlideItem,
  SlideListStyle,
  SlideTextParagraph,
  SlideTextRun,
  TextAlignKind,
  TextDirection,
  TextElement,
} from './slidesTypes';

export type RunStylePatch = Partial<Omit<SlideTextRun, 'text'>>;
export type ParagraphPropsPatch = Partial<Omit<SlideTextParagraph, 'runs'>>;

function linksEqual(a?: SlideElementLink, b?: SlideElementLink): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.type === b.type && a.value === b.value;
}

export function runsHaveSameStyle(a: SlideTextRun, b: SlideTextRun): boolean {
  return (
    a.fontFamily === b.fontFamily &&
    a.fontSize === b.fontSize &&
    Boolean(a.bold) === Boolean(b.bold) &&
    Boolean(a.italic) === Boolean(b.italic) &&
    Boolean(a.underline) === Boolean(b.underline) &&
    Boolean(a.strike) === Boolean(b.strike) &&
    a.color === b.color &&
    a.highlight === b.highlight &&
    Boolean(a.superscript) === Boolean(b.superscript) &&
    Boolean(a.subscript) === Boolean(b.subscript) &&
    (a.letterSpacing ?? 0) === (b.letterSpacing ?? 0) &&
    linksEqual(a.link, b.link)
  );
}

function cleanRun(run: SlideTextRun): SlideTextRun {
  const out: SlideTextRun = {text: typeof run.text === 'string' ? run.text : ''};
  if (run.fontFamily) out.fontFamily = run.fontFamily;
  if (typeof run.fontSize === 'number' && Number.isFinite(run.fontSize)) {
    out.fontSize = Math.max(6, Math.min(240, run.fontSize));
  }
  if (run.bold) out.bold = true;
  if (run.italic) out.italic = true;
  if (run.underline) out.underline = true;
  if (run.strike) out.strike = true;
  if (run.color) out.color = run.color;
  if (run.highlight && run.highlight !== 'transparent') out.highlight = run.highlight;
  if (run.superscript) out.superscript = true;
  else if (run.subscript) out.subscript = true;
  if (typeof run.letterSpacing === 'number' && Number.isFinite(run.letterSpacing) && run.letterSpacing !== 0) {
    out.letterSpacing = Math.max(-4, Math.min(24, run.letterSpacing));
  }
  if (run.link) out.link = run.link;
  return out;
}

/**
 * Coalesces adjacent runs with identical formatting and guarantees at least one run per paragraph.
 */
export function normalizeParagraphs(paragraphs: SlideTextParagraph[]): SlideTextParagraph[] {
  if (!Array.isArray(paragraphs) || paragraphs.length === 0) {
    return [{runs: [{text: ''}]}];
  }
  return paragraphs.map((p) => {
    const merged: SlideTextRun[] = [];
    for (const rawRun of p.runs ?? []) {
      const r = cleanRun(rawRun);
      if (r.text.length === 0 && (p.runs?.length ?? 0) > 1) continue;
      const prev = merged[merged.length - 1];
      if (prev && runsHaveSameStyle(prev, r)) {
        prev.text += r.text;
      } else {
        merged.push(r);
      }
    }
    if (merged.length === 0) {
      merged.push({text: ''});
    }
    const out: SlideTextParagraph = {runs: merged};
    if (p.align) out.align = p.align;
    if (typeof p.level === 'number' && p.level > 0) {
      out.level = Math.max(0, Math.min(4, Math.round(p.level)));
    }
    if (p.listStyle && p.listStyle !== 'none') out.listStyle = p.listStyle;
    if (p.customBullet) out.customBullet = p.customBullet.slice(0, 4);
    if (typeof p.spaceBefore === 'number' && p.spaceBefore > 0) {
      out.spaceBefore = Math.max(0, Math.min(120, p.spaceBefore));
    }
    if (typeof p.spaceAfter === 'number' && p.spaceAfter > 0) {
      out.spaceAfter = Math.max(0, Math.min(120, p.spaceAfter));
    }
    if (typeof p.lineHeight === 'number' && Number.isFinite(p.lineHeight)) {
      out.lineHeight = Math.max(0.8, Math.min(4, p.lineHeight));
    }
    if (typeof p.indent === 'number' && p.indent > 0) {
      out.indent = Math.max(0, Math.min(200, p.indent));
    }
    if (typeof p.hangingIndent === 'number' && p.hangingIndent > 0) {
      out.hangingIndent = Math.max(0, Math.min(100, p.hangingIndent));
    }
    if (p.dir === 'rtl' || p.dir === 'ltr') out.dir = p.dir;
    return out;
  });
}

export function textToParagraphs(
  text: string,
  defaults?: {
    align?: TextAlignKind;
    listStyle?: SlideListStyle;
    customBullet?: string;
    dir?: TextDirection;
    spaceBefore?: number;
    spaceAfter?: number;
  },
): SlideTextParagraph[] {
  const lines = (typeof text === 'string' ? text : '').replace(/\r\n?/g, '\n').split('\n');
  return normalizeParagraphs(
    lines.map((line) => ({
      runs: [{text: line}],
      ...(defaults?.align ? {align: defaults.align} : {}),
      ...(defaults?.listStyle && defaults.listStyle !== 'none'
        ? {listStyle: defaults.listStyle}
        : {}),
      ...(defaults?.customBullet ? {customBullet: defaults.customBullet} : {}),
      ...(defaults?.dir ? {dir: defaults.dir} : {}),
      ...(defaults?.spaceBefore ? {spaceBefore: defaults.spaceBefore} : {}),
      ...(defaults?.spaceAfter ? {spaceAfter: defaults.spaceAfter} : {}),
    })),
  );
}

export function paragraphsToPlainText(paragraphs: SlideTextParagraph[] | undefined): string {
  if (!Array.isArray(paragraphs) || paragraphs.length === 0) return '';
  return paragraphs.map((p) => (p.runs ?? []).map((r) => r.text).join('')).join('\n');
}

export function ensureTextParagraphs(el: Pick<TextElement, 'text' | 'paragraphs' | 'align' | 'listStyle' | 'customBullet' | 'dir' | 'spaceBefore' | 'spaceAfter'>): SlideTextParagraph[] {
  if (Array.isArray(el.paragraphs) && el.paragraphs.length > 0) {
    return normalizeParagraphs(el.paragraphs);
  }
  return textToParagraphs(el.text, {
    align: el.align,
    listStyle: el.listStyle,
    customBullet: el.customBullet,
    dir: el.dir,
    spaceBefore: el.spaceBefore,
    spaceAfter: el.spaceAfter,
  });
}

export function hasMixedRichRuns(el: Pick<TextElement, 'paragraphs'>): boolean {
  if (!Array.isArray(el.paragraphs) || el.paragraphs.length === 0) return false;
  for (const p of el.paragraphs) {
    if (p.level || p.spaceBefore || p.spaceAfter || p.dir === 'rtl' || p.align === 'justify') {
      return true;
    }
    if (p.listStyle && p.listStyle !== 'none' && p.listStyle !== 'bullet' && p.listStyle !== 'numbered') {
      return true;
    }
    if (p.runs.length > 1) return true;
    for (const r of p.runs) {
      if (
        r.bold !== undefined ||
        r.italic !== undefined ||
        r.underline !== undefined ||
        r.strike !== undefined ||
        r.color !== undefined ||
        r.highlight !== undefined ||
        r.superscript ||
        r.subscript ||
        r.fontFamily !== undefined ||
        r.fontSize !== undefined ||
        r.letterSpacing !== undefined ||
        r.link !== undefined
      ) {
        return true;
      }
    }
  }
  return false;
}

export function getTotalTextLength(paragraphs: SlideTextParagraph[]): number {
  return paragraphsToPlainText(paragraphs).length;
}

/**
 * Resolves effective run styling by falling back from run override to parent TextElement defaults.
 */
export function resolveRunStyle(
  run: SlideTextRun,
  el: Pick<
    TextElement,
    | 'fontFamily'
    | 'fontSize'
    | 'bold'
    | 'italic'
    | 'underline'
    | 'strikethrough'
    | 'color'
    | 'highlight'
    | 'superscript'
    | 'subscript'
    | 'letterSpacing'
  >,
) {
  const superscript = run.superscript ?? (run.subscript ? false : Boolean(el.superscript));
  const subscript = !superscript && (run.subscript ?? Boolean(el.subscript));
  return {
    fontFamily: run.fontFamily ?? el.fontFamily ?? 'DM Sans',
    fontSize: run.fontSize ?? el.fontSize ?? 18,
    bold: run.bold ?? Boolean(el.bold),
    italic: run.italic ?? Boolean(el.italic),
    underline: run.underline ?? Boolean(el.underline),
    strike: run.strike ?? Boolean(el.strikethrough),
    color: run.color ?? el.color ?? '#0F172A',
    highlight: run.highlight ?? el.highlight,
    superscript,
    subscript,
    letterSpacing: run.letterSpacing ?? el.letterSpacing ?? 0,
    link: run.link,
  };
}

/**
 * Maps a flat character selection range `[start, end]` to all touched paragraph indices.
 */
export function getParagraphIndicesForRange(
  paragraphs: SlideTextParagraph[],
  start: number,
  end: number,
): number[] {
  const s = Math.max(0, Math.min(start, end));
  const e = Math.max(s, Math.max(start, end));
  const indices: number[] = [];
  let cursor = 0;
  for (let i = 0; i < paragraphs.length; i += 1) {
    const paraLen = paragraphs[i].runs.reduce((sum, r) => sum + r.text.length, 0);
    const pStart = cursor;
    const pEnd = cursor + paraLen;
    if (e >= pStart && s <= pEnd) {
      indices.push(i);
    }
    cursor = pEnd + 1; // +1 for newline separator
  }
  return indices.length > 0 ? indices : [0];
}

/**
 * Splits runs cleanly at `[start, end]` across paragraph boundaries, applies `patch`, and coalesces.
 */
export function applyRunStyleToRange(
  paragraphs: SlideTextParagraph[],
  start: number,
  end: number,
  patch: RunStylePatch,
): SlideTextParagraph[] {
  const norm = normalizeParagraphs(paragraphs);
  const totalLen = getTotalTextLength(norm);
  let s = Math.max(0, Math.min(start, end));
  let e = Math.max(s, Math.min(totalLen, Math.max(start, end)));
  // If selection is collapsed (empty), apply to the entire text element for intuitive button clicks
  if (s === e) {
    s = 0;
    e = totalLen;
  }

  let cursor = 0;
  const next = norm.map((para) => {
    const nextRuns: SlideTextRun[] = [];
    for (const run of para.runs) {
      const rStart = cursor;
      const rEnd = cursor + run.text.length;
      cursor = rEnd;

      if (rEnd <= s || rStart >= e || run.text.length === 0) {
        nextRuns.push({...run});
        continue;
      }

      const localStart = Math.max(0, s - rStart);
      const localEnd = Math.min(run.text.length, e - rStart);

      if (localStart > 0) {
        nextRuns.push({...run, text: run.text.slice(0, localStart)});
      }
      const patched: SlideTextRun = {
        ...run,
        ...patch,
        text: run.text.slice(localStart, localEnd),
      };
      if (patch.superscript) patched.subscript = undefined;
      if (patch.subscript) patched.superscript = undefined;
      nextRuns.push(patched);
      if (localEnd < run.text.length) {
        nextRuns.push({...run, text: run.text.slice(localEnd)});
      }
    }
    cursor += 1; // newline separator
    return {...para, runs: nextRuns};
  });

  return normalizeParagraphs(next);
}

/**
 * Clears all run-level formatting overrides within `[start, end]`.
 */
export function clearRunFormatting(
  paragraphs: SlideTextParagraph[],
  start: number,
  end: number,
): SlideTextParagraph[] {
  return applyRunStyleToRange(paragraphs, start, end, {
    fontFamily: undefined,
    fontSize: undefined,
    bold: undefined,
    italic: undefined,
    underline: undefined,
    strike: undefined,
    color: undefined,
    highlight: undefined,
    superscript: undefined,
    subscript: undefined,
    letterSpacing: undefined,
  });
}

function applyCaseMode(text: string, mode: 'upper' | 'lower' | 'title'): string {
  if (mode === 'upper') return text.toUpperCase();
  if (mode === 'lower') return text.toLowerCase();
  return text.replace(/\S+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
}

/**
 * Transforms text casing within `[start, end]` while preserving per-run formatting.
 */
export function transformRichTextCase(
  paragraphs: SlideTextParagraph[],
  start: number,
  end: number,
  mode: 'upper' | 'lower' | 'title',
): SlideTextParagraph[] {
  const norm = normalizeParagraphs(paragraphs);
  const totalLen = getTotalTextLength(norm);
  let s = Math.max(0, Math.min(start, end));
  let e = Math.max(s, Math.min(totalLen, Math.max(start, end)));
  if (s === e) {
    s = 0;
    e = totalLen;
  }

  let cursor = 0;
  const next = norm.map((para) => {
    const nextRuns: SlideTextRun[] = [];
    for (const run of para.runs) {
      const rStart = cursor;
      const rEnd = cursor + run.text.length;
      cursor = rEnd;
      if (rEnd <= s || rStart >= e || run.text.length === 0) {
        nextRuns.push({...run});
        continue;
      }
      const localStart = Math.max(0, s - rStart);
      const localEnd = Math.min(run.text.length, e - rStart);
      const transformed =
        run.text.slice(0, localStart) +
        applyCaseMode(run.text.slice(localStart, localEnd), mode) +
        run.text.slice(localEnd);
      nextRuns.push({...run, text: transformed});
    }
    cursor += 1;
    return {...para, runs: nextRuns};
  });
  return normalizeParagraphs(next);
}

/**
 * Extracts run-level style at a given character offset (for Format Painter or toolbar active state).
 */
export function extractRunFormatAtOffset(
  el: TextElement,
  offset: number,
): RunStylePatch {
  const paragraphs = ensureTextParagraphs(el);
  let cursor = 0;
  for (const para of paragraphs) {
    for (const run of para.runs) {
      const rStart = cursor;
      const rEnd = cursor + run.text.length;
      cursor = rEnd;
      if (offset >= rStart && offset <= rEnd) {
        const resolved = resolveRunStyle(run, el);
        return {
          fontFamily: resolved.fontFamily,
          fontSize: resolved.fontSize,
          bold: resolved.bold,
          italic: resolved.italic,
          underline: resolved.underline,
          strike: resolved.strike,
          color: resolved.color,
          highlight: resolved.highlight,
          superscript: resolved.superscript,
          subscript: resolved.subscript,
          letterSpacing: resolved.letterSpacing,
        };
      }
    }
    cursor += 1;
  }
  return {
    fontFamily: el.fontFamily,
    fontSize: el.fontSize,
    bold: Boolean(el.bold),
    italic: Boolean(el.italic),
    underline: Boolean(el.underline),
    strike: Boolean(el.strikethrough),
    color: el.color,
    highlight: el.highlight,
    superscript: Boolean(el.superscript),
    subscript: Boolean(el.subscript),
    letterSpacing: el.letterSpacing ?? 0,
  };
}

export function changeParagraphIndentLevel(
  paragraphs: SlideTextParagraph[],
  paraIndices: number[],
  delta: number,
): SlideTextParagraph[] {
  const target = new Set(paraIndices);
  return normalizeParagraphs(
    paragraphs.map((p, idx) => {
      if (!target.has(idx)) return p;
      const nextLevel = Math.max(0, Math.min(4, (p.level ?? 0) + delta));
      return {...p, level: nextLevel};
    }),
  );
}

export function updateParagraphProps(
  paragraphs: SlideTextParagraph[],
  paraIndices: number[],
  patch: ParagraphPropsPatch,
): SlideTextParagraph[] {
  const target = new Set(paraIndices);
  return normalizeParagraphs(
    paragraphs.map((p, idx) => (target.has(idx) ? {...p, ...patch} : p)),
  );
}

export function toAlphaMarker(index1Based: number): string {
  let n = Math.max(1, index1Based);
  let out = '';
  while (n > 0) {
    n -= 1;
    out = String.fromCharCode(97 + (n % 26)) + out;
    n = Math.floor(n / 26);
  }
  return `${out}.`;
}

export function toRomanMarker(index1Based: number): string {
  const pairs: Array<[number, string]> = [
    [1000, 'm'],
    [900, 'cm'],
    [500, 'd'],
    [400, 'cd'],
    [100, 'c'],
    [90, 'xc'],
    [50, 'l'],
    [40, 'xl'],
    [10, 'x'],
    [9, 'ix'],
    [5, 'v'],
    [4, 'iv'],
    [1, 'i'],
  ];
  let n = Math.max(1, Math.min(3999, index1Based));
  let out = '';
  for (const [val, sym] of pairs) {
    while (n >= val) {
      out += sym;
      n -= val;
    }
  }
  return `${out}.`;
}

export function formatRichListMarker(
  listStyle: SlideListStyle | undefined,
  index1Based: number,
  level = 0,
  customBullet?: string,
): string {
  if (!listStyle || listStyle === 'none') return '';
  switch (listStyle) {
    case 'bullet': {
      const glyphs = ['•', '◦', '▪', '‣', '•'];
      return glyphs[Math.max(0, Math.min(glyphs.length - 1, level))];
    }
    case 'dash':
      return '–';
    case 'numbered':
      return `${index1Based}.`;
    case 'alpha':
      return toAlphaMarker(index1Based);
    case 'roman':
      return toRomanMarker(index1Based);
    case 'custom':
      return (customBullet?.trim() || '▸').slice(0, 3);
    default:
      return '';
  }
}

function parseCssColorSafe(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(trimmed)) return trimmed.toUpperCase();
  const rgbMatch = trimmed.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i);
  if (rgbMatch) {
    const toHex = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
    return `#${toHex(Number(rgbMatch[1]))}${toHex(Number(rgbMatch[2]))}${toHex(Number(rgbMatch[3]))}`.toUpperCase();
  }
  const named: Record<string, string> = {
    yellow: '#FEF08A',
    red: '#DC2626',
    blue: '#2563EB',
    green: '#16A34A',
    black: '#0F172A',
    white: '#FFFFFF',
    gray: '#64748B',
    grey: '#64748B',
    orange: '#EA580C',
    purple: '#7C3AED',
  };
  return named[trimmed.toLowerCase()];
}

function parseStyleAttr(styleText: string | null | undefined): Partial<SlideTextRun> {
  if (!styleText) return {};
  const patch: Partial<SlideTextRun> = {};
  const decls = styleText.split(';');
  for (const decl of decls) {
    const colon = decl.indexOf(':');
    if (colon <= 0) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const val = decl.slice(colon + 1).trim();
    if (!val) continue;
    if (prop === 'font-weight') {
      if (val === 'bold' || val === 'bolder' || Number(val) >= 600) patch.bold = true;
    } else if (prop === 'font-style' && val.includes('italic')) {
      patch.italic = true;
    } else if (prop === 'text-decoration' || prop === 'text-decoration-line') {
      if (val.includes('underline')) patch.underline = true;
      if (val.includes('line-through')) patch.strike = true;
    } else if (prop === 'color') {
      const hex = parseCssColorSafe(val);
      if (hex) patch.color = hex;
    } else if (prop === 'background-color' || prop === 'background') {
      const hex = parseCssColorSafe(val);
      if (hex && hex !== '#FFFFFF') patch.highlight = hex;
    } else if (prop === 'font-size') {
      const px = parseFloat(val);
      if (Number.isFinite(px) && px >= 8 && px <= 144) {
        patch.fontSize = Math.round(val.endsWith('pt') ? px * 1.333 : px);
      }
    } else if (prop === 'font-family') {
      const first = val.split(',')[0].replace(/['"]/g, '').trim();
      if (first && /^[A-Za-z0-9\s-]{2,60}$/.test(first)) patch.fontFamily = first;
    }
  }
  return patch;
}

const BLOCK_TAGS = new Set([
  'p',
  'div',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'pre',
]);
const STRIP_SUBTREE_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'noscript',
  'template',
]);

function decodeBasicHtmlEntities(str: string): string {
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)));
}

/**
 * Safely converts clipboard HTML into normalized SlideTextParagraphs.
 * - Uses detached DOMParser in browser environments (never touches live DOM or innerHTML).
 * - Uses a strict zero-eval tokenizer fallback in Node/headless test environments.
 * - Strips scripts, styles, event handlers, and non-http(s)/mailto links.
 */
export function sanitizePastedHtmlToParagraphs(html: string): SlideTextParagraph[] {
  if (typeof html !== 'string' || !html.trim()) return [{runs: [{text: ''}]}];

  // Browser path: detached DOMParser (inert document, zero script execution)
  if (typeof DOMParser !== 'undefined') {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const paragraphs: SlideTextParagraph[] = [];
    let currentRuns: SlideTextRun[] = [];
    let currentMeta: ParagraphPropsPatch = {};

    const flush = () => {
      if (currentRuns.length > 0) {
        paragraphs.push({...currentMeta, runs: currentRuns});
        currentRuns = [];
        currentMeta = {};
      }
    };

    const walk = (node: Node, inherited: RunStylePatch, listCtx?: SlideListStyle, level = 0) => {
      if (node.nodeType === 3) {
        const cleanText = sanitizePastedText(node.textContent ?? '');
        if (cleanText.length > 0) {
          currentRuns.push({...inherited, text: cleanText});
        }
        return;
      }
      if (node.nodeType !== 1) return;
      const el = node as HTMLElement;
      const tag = el.tagName.toLowerCase();
      if (STRIP_SUBTREE_TAGS.has(tag)) return;

      if (tag === 'br') {
        flush();
        if (paragraphs.length === 0) paragraphs.push({runs: [{text: ''}]});
        return;
      }

      const nextStyle: RunStylePatch = {...inherited, ...parseStyleAttr(el.getAttribute('style'))};
      if (tag === 'b' || tag === 'strong' || tag === 'h1' || tag === 'h2' || tag === 'h3') {
        nextStyle.bold = true;
      }
      if (tag === 'i' || tag === 'em') nextStyle.italic = true;
      if (tag === 'u') nextStyle.underline = true;
      if (tag === 's' || tag === 'del' || tag === 'strike') nextStyle.strike = true;
      if (tag === 'sup') {
        nextStyle.superscript = true;
        nextStyle.subscript = undefined;
      }
      if (tag === 'sub') {
        nextStyle.subscript = true;
        nextStyle.superscript = undefined;
      }
      if (tag === 'mark' && !nextStyle.highlight) nextStyle.highlight = '#FEF08A';
      if (tag === 'a') {
        const safeHref = sanitizeSlideLinkUrl(el.getAttribute('href') ?? '');
        if (safeHref) {
          nextStyle.link = {type: 'url', value: safeHref};
          nextStyle.underline = true;
        }
      }

      if (tag === 'ul' || tag === 'ol') {
        const nextList: SlideListStyle = tag === 'ol' ? 'numbered' : 'bullet';
        const nextLvl = listCtx ? Math.min(4, level + 1) : 0;
        for (const child of Array.from(el.childNodes)) {
          walk(child, nextStyle, nextList, nextLvl);
        }
        return;
      }

      const isBlock = BLOCK_TAGS.has(tag);
      if (isBlock) {
        flush();
        currentMeta = {};
        if (tag === 'li' && listCtx) {
          currentMeta.listStyle = listCtx;
          if (level > 0) currentMeta.level = level;
        }
        const alignAttr = el.style?.textAlign?.toLowerCase();
        if (alignAttr === 'left' || alignAttr === 'center' || alignAttr === 'right' || alignAttr === 'justify') {
          currentMeta.align = alignAttr;
        }
        const dirAttr = (el.getAttribute('dir') || el.style?.direction || '').toLowerCase();
        if (dirAttr === 'rtl' || dirAttr === 'ltr') currentMeta.dir = dirAttr;
      }

      for (const child of Array.from(el.childNodes)) {
        walk(child, nextStyle, listCtx, level);
      }

      if (isBlock) {
        if (currentRuns.length === 0) currentRuns.push({text: ''});
        flush();
      }
    };

    walk(doc.body, {});
    flush();
    return normalizeParagraphs(paragraphs);
  }

  // Node / non-DOM fallback tokenizer (strictly inert, strips scripts/styles/event handlers)
  let cleaned = html
    .replace(/<\s*(script|style|iframe|object|embed|svg|noscript|template)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const paragraphs: SlideTextParagraph[] = [];
  let currentRuns: SlideTextRun[] = [];
  let currentMeta: ParagraphPropsPatch = {};
  const styleStack: RunStylePatch[] = [{}];
  const listStack: SlideListStyle[] = [];

  const flush = () => {
    if (currentRuns.length > 0) {
      paragraphs.push({...currentMeta, runs: currentRuns});
      currentRuns = [];
      currentMeta = {};
    }
  };

  const tokenRe = /(<\/?[a-zA-Z][a-zA-Z0-9]*\b[^>]*\/?>)|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(cleaned)) !== null) {
    const tagToken = m[1];
    const textToken = m[2];
    if (textToken !== undefined) {
      const decoded = sanitizePastedText(decodeBasicHtmlEntities(textToken));
      if (decoded.length > 0) {
        const curStyle = styleStack[styleStack.length - 1] ?? {};
        currentRuns.push({...curStyle, text: decoded});
      }
      continue;
    }
    if (!tagToken) continue;

    const isClose = tagToken.startsWith('</');
    const isSelfClose = tagToken.endsWith('/>');
    const nameMatch = tagToken.match(/^<\/?\s*([a-zA-Z][a-zA-Z0-9]*)/);
    if (!nameMatch) continue;
    const tag = nameMatch[1].toLowerCase();

    if (tag === 'br') {
      flush();
      continue;
    }

    if (isClose) {
      if (tag === 'ul' || tag === 'ol') {
        listStack.pop();
      }
      if (BLOCK_TAGS.has(tag)) {
        flush();
      }
      if (styleStack.length > 1) styleStack.pop();
      continue;
    }

    const styleAttrMatch = tagToken.match(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const styleStr = styleAttrMatch?.[1] ?? styleAttrMatch?.[2] ?? '';
    const hrefMatch = tagToken.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const hrefStr = hrefMatch?.[1] ?? hrefMatch?.[2] ?? '';

    const parent = styleStack[styleStack.length - 1] ?? {};
    const next: RunStylePatch = {...parent, ...parseStyleAttr(styleStr)};
    if (tag === 'b' || tag === 'strong' || tag === 'h1' || tag === 'h2' || tag === 'h3') next.bold = true;
    if (tag === 'i' || tag === 'em') next.italic = true;
    if (tag === 'u') next.underline = true;
    if (tag === 's' || tag === 'del' || tag === 'strike') next.strike = true;
    if (tag === 'sup') {
      next.superscript = true;
      next.subscript = undefined;
    }
    if (tag === 'sub') {
      next.subscript = true;
      next.superscript = undefined;
    }
    if (tag === 'mark' && !next.highlight) next.highlight = '#FEF08A';
    if (tag === 'a' && hrefStr) {
      const safeHref = sanitizeSlideLinkUrl(decodeBasicHtmlEntities(hrefStr));
      if (safeHref) {
        next.link = {type: 'url', value: safeHref};
        next.underline = true;
      }
    }

    if (tag === 'ul' || tag === 'ol') {
      listStack.push(tag === 'ol' ? 'numbered' : 'bullet');
    }
    if (BLOCK_TAGS.has(tag)) {
      flush();
      currentMeta = {};
      if (tag === 'li' && listStack.length > 0) {
        currentMeta.listStyle = listStack[listStack.length - 1];
        if (listStack.length > 1) currentMeta.level = Math.min(4, listStack.length - 1);
      }
    }

    if (!isSelfClose) {
      styleStack.push(next);
    }
  }
  flush();

  return normalizeParagraphs(paragraphs);
}

// ── Deck-Wide Find & Replace ────────────────────────────────────────────────

export interface DeckTextMatch {
  slideId: string;
  slideIndex: number;
  elementId: string;
  start: number;
  end: number;
  matchedText: string;
  preview: string;
}

export interface DeckSearchOptions {
  matchCase?: boolean;
  wholeWord?: boolean;
  scope?: 'current' | 'all';
  activeSlideId?: string;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildSearchRegex(query: string, opts?: DeckSearchOptions): RegExp | null {
  if (!query) return null;
  const escaped = escapeRegExp(query);
  const pattern = opts?.wholeWord ? `\\b${escaped}\\b` : escaped;
  return new RegExp(pattern, opts?.matchCase ? 'g' : 'gi');
}

function collectTextElementsFromList(elements: SlideElement[]): TextElement[] {
  const out: TextElement[] = [];
  for (const el of elements) {
    if (el.type === 'text') out.push(el);
    else if (el.type === 'group') out.push(...collectTextElementsFromList(el.children));
  }
  return out;
}

export function findDeckTextMatches(
  deck: PresentationDeck,
  query: string,
  opts?: DeckSearchOptions,
): DeckTextMatch[] {
  const re = buildSearchRegex(query, opts);
  if (!re) return [];

  const matches: DeckTextMatch[] = [];
  deck.slides.forEach((slide, slideIndex) => {
    if (opts?.scope === 'current' && opts.activeSlideId && slide.id !== opts.activeSlideId) {
      return;
    }
    const textEls = collectTextElementsFromList(slide.elements);
    for (const el of textEls) {
      const plain = el.paragraphs ? paragraphsToPlainText(el.paragraphs) : el.text;
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(plain)) !== null) {
        if (m[0].length === 0) {
          re.lastIndex += 1;
          continue;
        }
        const start = m.index;
        const end = start + m[0].length;
        const snippetStart = Math.max(0, start - 18);
        const snippetEnd = Math.min(plain.length, end + 18);
        matches.push({
          slideId: slide.id,
          slideIndex,
          elementId: el.id,
          start,
          end,
          matchedText: m[0],
          preview: plain.slice(snippetStart, snippetEnd).replace(/\n/g, ' '),
        });
      }
    }
  });
  return matches;
}

/**
 * Replaces a single flat character range `[start, end]` inside rich paragraphs while preserving
 * the formatting of the first character at `start`.
 */
export function replaceRangeInParagraphs(
  paragraphs: SlideTextParagraph[],
  start: number,
  end: number,
  replacement: string,
): SlideTextParagraph[] {
  const norm = normalizeParagraphs(paragraphs);
  let cursor = 0;
  let inserted = false;
  const result: SlideTextParagraph[] = [];
  let carryingIntoPrev = false;

  for (let pIdx = 0; pIdx < norm.length; pIdx += 1) {
    const para = norm[pIdx];
    const pLen = para.runs.reduce((s, r) => s + r.text.length, 0);
    const pStart = cursor;
    const pEnd = cursor + pLen;
    cursor = pEnd + 1;

    if (pEnd < start || pStart > end) {
      result.push({
        ...para,
        runs: para.runs.map((r) => ({...r})),
      });
      continue;
    }

    const nextRuns: SlideTextRun[] = [];
    let runCursor = pStart;
    for (const run of para.runs) {
      const rStart = runCursor;
      const rEnd = runCursor + run.text.length;
      runCursor = rEnd;

      if (rEnd <= start || rStart >= end) {
        nextRuns.push({...run});
        continue;
      }

      const before = start > rStart ? run.text.slice(0, start - rStart) : '';
      const after = end < rEnd ? run.text.slice(end - rStart) : '';

      if (before) nextRuns.push({...run, text: before});
      if (!inserted) {
        nextRuns.push({...run, text: replacement});
        inserted = true;
      }
      if (after) nextRuns.push({...run, text: after});
    }

    if (!inserted && start === pEnd && end === pEnd) {
      const lastRun = para.runs[para.runs.length - 1] ?? {text: ''};
      nextRuns.push({...lastRun, text: replacement});
      inserted = true;
    }

    if (carryingIntoPrev && result.length > 0) {
      result[result.length - 1].runs.push(...nextRuns);
    } else {
      result.push({...para, runs: nextRuns.length > 0 ? nextRuns : [{text: ''}]});
    }
    carryingIntoPrev = end > pEnd;
  }

  return normalizeParagraphs(result);
}

function mapElementsRecursive(
  elements: SlideElement[],
  mapper: (el: TextElement) => TextElement,
): SlideElement[] {
  return elements.map((el) => {
    if (el.type === 'text') return mapper(el);
    if (el.type === 'group') {
      return {...el, children: mapElementsRecursive(el.children, mapper)};
    }
    return el;
  });
}

export function replaceSingleDeckMatch(
  slides: SlideItem[],
  match: DeckTextMatch,
  replacement: string,
): SlideItem[] {
  return slides.map((slide) => {
    if (slide.id !== match.slideId) return slide;
    return {
      ...slide,
      elements: mapElementsRecursive(slide.elements, (el) => {
        if (el.id !== match.elementId) return el;
        const paras = ensureTextParagraphs(el);
        const updatedParas = replaceRangeInParagraphs(paras, match.start, match.end, replacement);
        return {
          ...el,
          paragraphs: updatedParas,
          text: paragraphsToPlainText(updatedParas),
        };
      }),
    };
  });
}

export function replaceAllDeckMatches(
  deck: PresentationDeck,
  query: string,
  replacement: string,
  opts?: DeckSearchOptions,
): {slides: SlideItem[]; replacedCount: number} {
  const matches = findDeckTextMatches(deck, query, opts);
  if (matches.length === 0) return {slides: deck.slides, replacedCount: 0};

  // Group matches by slideId + elementId and apply in reverse offset order so indices stay valid
  const byEl = new Map<string, DeckTextMatch[]>();
  for (const m of matches) {
    const key = `${m.slideId}::${m.elementId}`;
    const arr = byEl.get(key) ?? [];
    arr.push(m);
    byEl.set(key, arr);
  }

  const nextSlides = deck.slides.map((slide) => {
    let touched = false;
    const nextElements = mapElementsRecursive(slide.elements, (el) => {
      const list = byEl.get(`${slide.id}::${el.id}`);
      if (!list || list.length === 0) return el;
      touched = true;
      let paras = ensureTextParagraphs(el);
      for (let i = list.length - 1; i >= 0; i -= 1) {
        paras = replaceRangeInParagraphs(paras, list[i].start, list[i].end, replacement);
      }
      return {
        ...el,
        paragraphs: paras,
        text: paragraphsToPlainText(paras),
      };
    });
    return touched ? {...slide, elements: nextElements} : slide;
  });

  return {slides: nextSlides, replacedCount: matches.length};
}

// ── Rich Text Line & Column Layout Engine (shared by Konva & SVG/PDF) ──────

export interface PositionedRichSegment {
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  fontFamily: string;
  fontStack: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  color: string;
  highlight?: string;
  superscript: boolean;
  subscript: boolean;
  letterSpacing: number;
  link?: SlideElementLink;
  isMarker?: boolean;
}

export interface RichTextLayoutResult {
  segments: PositionedRichSegment[];
  totalHeight: number;
  overflows: boolean;
  columnCount: 1 | 2 | 3;
}

let cachedRichMeasureCtx: CanvasRenderingContext2D | null | undefined;

function getMeasureCtx(): CanvasRenderingContext2D | null {
  if (cachedRichMeasureCtx !== undefined) return cachedRichMeasureCtx;
  if (typeof document === 'undefined') {
    cachedRichMeasureCtx = null;
    return null;
  }
  try {
    cachedRichMeasureCtx = document.createElement('canvas').getContext('2d');
  } catch {
    cachedRichMeasureCtx = null;
  }
  return cachedRichMeasureCtx;
}

function measureRunTextWidth(
  text: string,
  fontSize: number,
  bold: boolean,
  italic: boolean,
  fontFamily: string,
  letterSpacing: number,
): number {
  if (!text) return 0;
  const ctx = getMeasureCtx();
  const stack = getSlideFontCssStack(fontFamily);
  if (ctx) {
    ctx.font = `${italic ? 'italic ' : ''}${bold ? '700 ' : '400 '}${fontSize}px ${stack}`;
    return ctx.measureText(text).width + Math.max(0, text.length - 1) * letterSpacing;
  }
  const cat = classifyFontCategory(fontFamily);
  const factor = cat === 'mono' ? 0.62 : cat === 'serif' ? 0.54 : 0.56;
  const weight = bold ? 1.07 : 1.0;
  return text.length * fontSize * factor * weight + Math.max(0, text.length - 1) * letterSpacing;
}

interface RawLinePiece {
  text: string;
  width: number;
  style: ReturnType<typeof resolveRunStyle>;
  effectiveFontSize: number;
  fontStack: string;
  isSpace: boolean;
}

interface BuiltLine {
  pieces: RawLinePiece[];
  width: number;
  lineHeightPx: number;
  maxFontSize: number;
  align: TextAlignKind;
  dir: TextDirection;
  indentPx: number;
  isLastInParagraph: boolean;
  marker?: {
    text: string;
    xOffset: number;
    style: ReturnType<typeof resolveRunStyle>;
    fontStack: string;
    fontSize: number;
  };
  spaceBefore: number;
  spaceAfter: number;
}

/**
 * Lays out multi-run rich text paragraphs with list markers, indent levels, hanging indents,
 * justify word spacing, LTR/RTL direction, and 1–3 column flow.
 */
export function layoutRichTextElement(
  el: TextElement,
  fontScale = 1,
): RichTextLayoutResult {
  const pad = Math.max(0, el.padding ?? 4);
  const columns: 1 | 2 | 3 = el.columns === 2 || el.columns === 3 ? el.columns : 1;
  const colGap = columns > 1 ? 16 : 0;
  const innerW = Math.max(24, el.width - pad * 2);
  const innerH = Math.max(12, el.height - pad * 2);
  const colW = Math.max(24, (innerW - colGap * (columns - 1)) / columns);
  const paragraphs = ensureTextParagraphs(el);
  const baseLineHeight = el.lineHeight ?? 1.35;

  const builtLines: BuiltLine[] = [];
  const listCounters: Record<string, number> = {};

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx += 1) {
    const para = paragraphs[pIdx];
    const align: TextAlignKind = para.align ?? el.align ?? 'left';
    const dir: TextDirection = para.dir ?? el.dir ?? 'ltr';
    const level = Math.max(0, Math.min(4, para.level ?? 0));
    const listStyle = para.listStyle ?? el.listStyle ?? 'none';
    const customBullet = para.customBullet ?? el.customBullet;
    const paraLineH = para.lineHeight ?? baseLineHeight;
    const spaceBefore = para.spaceBefore ?? (pIdx > 0 ? (el.spaceBefore ?? 0) : 0);
    const spaceAfter = para.spaceAfter ?? (el.spaceAfter ?? 0);

    const hasList = listStyle !== 'none';
    const indentPx = (para.indent ?? 0) + level * 20 + (hasList ? (para.hangingIndent ?? 20) : 0);
    const maxLineW = Math.max(24, colW - indentPx);

    let markerText = '';
    if (hasList) {
      const counterKey = `${listStyle}:${level}`;
      listCounters[counterKey] = (listCounters[counterKey] ?? 0) + 1;
      markerText = formatRichListMarker(listStyle, listCounters[counterKey], level, customBullet);
    }

    // Tokenize paragraph runs into word/whitespace pieces
    const tokens: RawLinePiece[] = [];
    for (const run of para.runs) {
      const resolved = resolveRunStyle(run, el);
      const scaledSize = Math.max(7, resolved.fontSize * fontScale);
      const effSize = resolved.superscript || resolved.subscript ? scaledSize * 0.68 : scaledSize;
      const fontStack = getSlideFontCssStack(resolved.fontFamily);
      const transformed = applyTextTransform(run.text, el.textTransform);
      const parts = transformed.split(/(\s+)/);
      for (const part of parts) {
        if (!part) continue;
        const w = measureRunTextWidth(
          part,
          effSize,
          resolved.bold,
          resolved.italic,
          resolved.fontFamily,
          resolved.letterSpacing * fontScale,
        );
        tokens.push({
          text: part,
          width: w,
          style: resolved,
          effectiveFontSize: effSize,
          fontStack,
          isSpace: /^\s+$/.test(part),
        });
      }
    }

    const firstStyle = resolveRunStyle(para.runs[0] ?? {text: ''}, el);
    const firstScaledSize = Math.max(7, firstStyle.fontSize * fontScale);
    const firstStack = getSlideFontCssStack(firstStyle.fontFamily);

    // Wrap tokens onto lines
    const paraLines: RawLinePiece[][] = [];
    let current: RawLinePiece[] = [];
    let curW = 0;

    for (const tok of tokens) {
      if (current.length === 0 && tok.isSpace) continue;
      if (curW + tok.width <= maxLineW || current.length === 0) {
        current.push(tok);
        curW += tok.width;
      } else {
        while (current.length > 0 && current[current.length - 1].isSpace) {
          current.pop();
        }
        paraLines.push(current);
        current = tok.isSpace ? [] : [tok];
        curW = tok.isSpace ? 0 : tok.width;
      }
    }
    while (current.length > 0 && current[current.length - 1].isSpace) {
      current.pop();
    }
    paraLines.push(current);

    paraLines.forEach((pieces, lIdx) => {
      const maxFs =
        pieces.length > 0
          ? Math.max(...pieces.map((pc) => pc.style.fontSize * fontScale))
          : firstScaledSize;
      const lineW = pieces.reduce((sum, pc) => sum + pc.width, 0);
      builtLines.push({
        pieces,
        width: lineW,
        lineHeightPx: maxFs * paraLineH,
        maxFontSize: maxFs,
        align,
        dir,
        indentPx,
        isLastInParagraph: lIdx === paraLines.length - 1,
        marker:
          lIdx === 0 && markerText
            ? {
                text: markerText,
                xOffset: Math.max(0, indentPx - (para.hangingIndent ?? 20)),
                style: firstStyle,
                fontStack: firstStack,
                fontSize: firstScaledSize,
              }
            : undefined,
        spaceBefore: lIdx === 0 ? spaceBefore : 0,
        spaceAfter: lIdx === paraLines.length - 1 ? spaceAfter : 0,
      });
    });
  }

  // Flow lines across 1..3 columns
  const columnLines: BuiltLine[][] = Array.from({length: columns}, () => []);
  if (columns === 1) {
    columnLines[0] = builtLines;
  } else {
    const totalH = builtLines.reduce(
      (sum, l) => sum + l.spaceBefore + l.lineHeightPx + l.spaceAfter,
      0,
    );
    const targetColH = Math.max(innerH, totalH / columns);
    let colIdx = 0;
    let colY = 0;
    for (const line of builtLines) {
      const h = line.spaceBefore + line.lineHeightPx + line.spaceAfter;
      if (colY > 0 && colY + h > targetColH && colIdx < columns - 1) {
        colIdx += 1;
        colY = 0;
      }
      columnLines[colIdx].push(line);
      colY += h;
    }
  }

  const colHeights = columnLines.map((lines) =>
    lines.reduce((sum, l) => sum + l.spaceBefore + l.lineHeightPx + l.spaceAfter, 0),
  );
  const maxColHeight = Math.max(0, ...colHeights);

  // Vertical alignment offset (only when content fits inside box)
  let baseOffsetY = 0;
  if (maxColHeight < innerH) {
    if (el.verticalAlign === 'middle') baseOffsetY = (innerH - maxColHeight) / 2;
    else if (el.verticalAlign === 'bottom') baseOffsetY = innerH - maxColHeight;
  }

  const segments: PositionedRichSegment[] = [];
  columnLines.forEach((lines, colIdx) => {
    const colStartX = pad + colIdx * (colW + colGap);
    let y = pad + baseOffsetY;

    for (const line of lines) {
      y += line.spaceBefore;
      const availLineW = Math.max(24, colW - line.indentPx);
      const effectiveAlign: TextAlignKind =
        line.align === 'left' && line.dir === 'rtl' ? 'right' : line.align;

      // Render list marker
      if (line.marker) {
        const markerX =
          line.dir === 'rtl'
            ? colStartX + colW - line.marker.xOffset - 16
            : colStartX + line.marker.xOffset;
        segments.push({
          x: markerX,
          y,
          width: 18,
          height: line.lineHeightPx,
          text: line.marker.text,
          fontFamily: line.marker.style.fontFamily,
          fontStack: line.marker.fontStack,
          fontSize: line.marker.fontSize,
          bold: line.marker.style.bold,
          italic: line.marker.style.italic,
          underline: false,
          strike: false,
          color: line.marker.style.color,
          superscript: false,
          subscript: false,
          letterSpacing: 0,
          isMarker: true,
        });
      }

      let startX =
        line.dir === 'rtl'
          ? colStartX + colW - line.indentPx - line.width
          : colStartX + line.indentPx;

      if (effectiveAlign === 'center') {
        startX = colStartX + line.indentPx + Math.max(0, (availLineW - line.width) / 2);
      } else if (effectiveAlign === 'right') {
        startX = colStartX + colW - (line.dir === 'rtl' ? line.indentPx : 0) - line.width;
      }

      // Justify extra spacing distributed across space tokens on non-last paragraph lines
      const spaceTokens = line.pieces.filter((pc) => pc.isSpace).length;
      const extraPerSpace =
        effectiveAlign === 'justify' &&
        !line.isLastInParagraph &&
        spaceTokens > 0 &&
        availLineW > line.width
          ? (availLineW - line.width) / spaceTokens
          : 0;

      let curX = startX;
      for (const pc of line.pieces) {
        const segW = pc.width + (pc.isSpace ? extraPerSpace : 0);
        if (!pc.isSpace || pc.style.highlight || pc.style.underline || pc.style.strike) {
          const yShift = pc.style.superscript
            ? -line.maxFontSize * 0.22
            : pc.style.subscript
              ? line.maxFontSize * 0.28
              : 0;
          segments.push({
            x: curX,
            y: y + yShift,
            width: Math.max(1, segW),
            height: pc.effectiveFontSize * 1.25,
            text: pc.text,
            fontFamily: pc.style.fontFamily,
            fontStack: pc.fontStack,
            fontSize: pc.effectiveFontSize,
            bold: pc.style.bold,
            italic: pc.style.italic,
            underline: pc.style.underline,
            strike: pc.style.strike,
            color: pc.style.color,
            highlight: pc.style.highlight,
            superscript: pc.style.superscript,
            subscript: pc.style.subscript,
            letterSpacing: pc.style.letterSpacing * fontScale,
            link: pc.style.link,
          });
        }
        curX += segW;
      }

      y += line.lineHeightPx + line.spaceAfter;
    }
  });

  return {
    segments,
    totalHeight: Math.ceil(maxColHeight + pad * 2),
    overflows: maxColHeight > innerH + 2,
    columnCount: columns,
  };
}
