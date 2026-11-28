import type {PDFDocumentProxy, PDFPageProxy} from 'pdfjs-dist';
import type {PdfLayoutMode, PdfZoomMode} from './pdfTypes';

export const MAX_LIVE_CANVASES = 7;

// Conservative browser-safe canvas limits (iOS Safari / mobile GPUs cap around ~5–16M px & 4096px side)
export const DESKTOP_MAX_CANVAS_DIM = 8192;
export const DESKTOP_MAX_CANVAS_PIXELS = 16_777_216; // 4096 * 4096
export const MOBILE_MAX_CANVAS_DIM = 4096;
export const MOBILE_MAX_CANVAS_PIXELS = 5_242_880; // ~2290 * 2290 (safe for iOS/Android WebKit)

export interface PdfPageBaseSize {
  /** Unrotated page width in PDF points (scale = 1) */
  width: number;
  /** Unrotated page height in PDF points (scale = 1) */
  height: number;
  /** Native PDF /Rotate value (0, 90, 180, or 270) */
  rotate: number;
}

export interface PdfPageDisplayMetrics {
  /** Effective rotation = (page.rotate + viewRotation) % 360 */
  rotation: number;
  /** Effective pdf.js scale applied to this page */
  scale: number;
  /** Laid-out CSS width in integer px (matches pdf.js round(down, ..., 1px)) */
  cssWidth: number;
  /** Laid-out CSS height in integer px (matches pdf.js round(down, ..., 1px)) */
  cssHeight: number;
}

export interface SafeCanvasRenderParams {
  pixelWidth: number;
  pixelHeight: number;
  outputScale: number;
  wasCapped: boolean;
}

export interface PdfOutlineItem {
  title: string;
  pageNumber: number | null;
  depth: number;
}

export interface ResolvedPdfLink {
  id: string;
  left: number;
  top: number;
  width: number;
  height: number;
  kind: 'internal' | 'external' | 'blocked';
  targetPage?: number;
  href?: string;
  blockedScheme?: string;
}

export function normalizeRotation(deg: number): number {
  const mod = ((Math.round(deg) % 360) + 360) % 360;
  if (mod === 90 || mod === 180 || mod === 270) return mod;
  return 0;
}

/**
 * Strictly validates external URLs extracted from PDF link annotations.
 * Allows ONLY http:, https:, and mailto: schemes.
 * Blocks javascript:, data:, vbscript:, file:, blob:, protocol-relative, and malformed URLs.
 */
export function sanitizePdfExternalUrl(rawUrl: string | null | undefined): string | null {
  if (typeof rawUrl !== 'string') return null;
  // Strip ASCII control characters and surrounding whitespace (prevents obfuscated "java\tscript:")
  // eslint-disable-next-line no-control-regex
  const cleaned = rawUrl.replace(/[\u0000-\u001F\u007F]+/g, '').trim();
  if (!cleaned) return null;
  // Reject protocol-relative URLs (e.g. //evil.example)
  if (cleaned.startsWith('//')) return null;

  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return null;
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol === 'http:' || protocol === 'https:') {
    if (!parsed.hostname) return null;
    return parsed.href;
  }
  if (protocol === 'mailto:') {
    // Must contain at least a recipient or query param after mailto:
    const remainder = cleaned.slice('mailto:'.length).trim();
    if (!remainder) return null;
    return parsed.href;
  }
  return null;
}

/**
 * Extracts a human-readable blocked scheme label for diagnostics/toasts without executing it.
 */
export function extractBlockedScheme(rawUrl: string | null | undefined): string {
  if (typeof rawUrl !== 'string') return 'unknown';
  // eslint-disable-next-line no-control-regex
  const cleaned = rawUrl.replace(/[\u0000-\u001F\u007F]+/g, '').trim();
  const match = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(cleaned);
  return match ? match[1].toLowerCase() : 'invalid';
}

/**
 * Resolves either a PDF named destination (string) or an explicit destination array
 * (containing either a Ref object { num, gen } or a 0-based integer page index)
 * into a 1-based page number.
 */
export async function resolvePdfDestinationToPage(
  pdfDoc: Pick<PDFDocumentProxy, 'getDestination' | 'getPageIndex' | 'numPages'>,
  dest: unknown,
): Promise<number | null> {
  if (!dest) return null;

  let resolvedDest: unknown = dest;
  if (typeof resolvedDest === 'string') {
    try {
      resolvedDest = await pdfDoc.getDestination(resolvedDest);
    } catch {
      return null;
    }
  }

  if (!Array.isArray(resolvedDest) || resolvedDest.length === 0) {
    return null;
  }

  const refOrIndex = resolvedDest[0];
  let pageIndex: number | null = null;

  if (typeof refOrIndex === 'number' && Number.isInteger(refOrIndex)) {
    pageIndex = refOrIndex;
  } else if (refOrIndex && typeof refOrIndex === 'object') {
    try {
      pageIndex = await pdfDoc.getPageIndex(
        refOrIndex as Parameters<PDFDocumentProxy['getPageIndex']>[0],
      );
    } catch {
      return null;
    }
  }

  if (pageIndex === null || !Number.isInteger(pageIndex)) return null;
  const pageNumber = pageIndex + 1;
  if (pageNumber < 1 || pageNumber > pdfDoc.numPages) return null;
  return pageNumber;
}

interface RawOutlineNode {
  title?: string;
  dest?: unknown;
  items?: RawOutlineNode[];
}

/**
 * Recursively extracts PDF bookmarks / outline items (resolving both named and explicit destinations).
 */
export async function extractPdfOutline(
  pdfDoc: Pick<PDFDocumentProxy, 'getDestination' | 'getPageIndex' | 'numPages'> & {
    getOutline: () => Promise<unknown[] | null>;
  },
  maxItems = 250,
): Promise<PdfOutlineItem[]> {
  let rawOutline: RawOutlineNode[] | null = null;
  try {
    rawOutline = (await pdfDoc.getOutline()) as RawOutlineNode[] | null;
  } catch {
    return [];
  }
  if (!rawOutline || rawOutline.length === 0) return [];

  const result: PdfOutlineItem[] = [];
  const walk = async (nodes: RawOutlineNode[], depth: number) => {
    for (const item of nodes) {
      if (result.length >= maxItems) return;
      const pageNumber = await resolvePdfDestinationToPage(pdfDoc, item.dest);
      result.push({
        title: (item.title || 'Section').trim() || 'Section',
        pageNumber,
        depth,
      });
      if (Array.isArray(item.items) && item.items.length > 0 && depth < 6) {
        await walk(item.items, depth + 1);
      }
    }
  };

  await walk(rawOutline, 0);
  return result;
}

/**
 * Extracts raw page dimensions and rotation from a PDFPageProxy without parsing content streams.
 */
export function getPageBaseSizeFromProxy(
  page: Pick<PDFPageProxy, 'view' | 'rotate'> & {userUnit?: number},
): PdfPageBaseSize {
  const view = Array.isArray(page.view) && page.view.length >= 4 ? page.view : [0, 0, 595, 842];
  const userUnit =
    typeof page.userUnit === 'number' && Number.isFinite(page.userUnit) && page.userUnit > 0
      ? page.userUnit
      : 1;
  const width = Math.max(1, Math.abs(view[2] - view[0]) * userUnit);
  const height = Math.max(1, Math.abs(view[3] - view[1]) * userUnit);
  const rotate = normalizeRotation(page.rotate || 0);
  return {width, height, rotate};
}

/**
 * Reads all page base sizes upfront so every page reserves its real height before rendering.
 * Probes page 1 first (and invokes onFirstPageReady immediately) so first-page rendering
 * starts without waiting for remaining pages on large 200+ page PDFs.
 */
export async function loadAllPdfPageBaseSizes(
  pdfDoc: Pick<PDFDocumentProxy, 'numPages' | 'getPage'>,
  options: {
    signal?: {cancelled: boolean};
    onFirstPageReady?: (firstSize: PdfPageBaseSize) => void;
    onProgress?: (sizes: PdfPageBaseSize[]) => void;
    batchSize?: number;
  } = {},
): Promise<PdfPageBaseSize[]> {
  const numPages = pdfDoc.numPages;
  if (numPages <= 0) return [];

  const firstPage = await pdfDoc.getPage(1);
  if (options.signal?.cancelled) return [];
  const firstSize = getPageBaseSizeFromProxy(firstPage);
  options.onFirstPageReady?.(firstSize);

  // Initialize every slot with page 1's size as an immediate fallback until probed
  const sizes: PdfPageBaseSize[] = Array.from({length: numPages}, () => ({...firstSize}));
  if (numPages === 1) {
    options.onProgress?.(sizes);
    return sizes;
  }

  const batchSize = Math.max(4, options.batchSize ?? 20);
  for (let start = 2; start <= numPages; start += batchSize) {
    if (options.signal?.cancelled) return sizes;
    const end = Math.min(numPages, start + batchSize - 1);
    const promises: Array<Promise<void>> = [];
    for (let p = start; p <= end; p++) {
      promises.push(
        pdfDoc
          .getPage(p)
          .then((page) => {
            sizes[p - 1] = getPageBaseSizeFromProxy(page);
          })
          .catch(() => {
            // Keep fallback dimensions if an individual page dictionary is malformed
          }),
      );
    }
    await Promise.all(promises);
    if (options.signal?.cancelled) return sizes;
  }

  options.onProgress?.(sizes);
  return sizes;
}

/**
 * Computes exact laid-out CSS dimensions & scale for a page given its base size,
 * view rotation, container dimensions, layout mode, and zoom configuration.
 * Both placeholders and rendered canvases use this exact function so heights never drift.
 */
export function computePageDisplayMetrics(params: {
  baseSize: PdfPageBaseSize;
  viewRotation: number;
  containerWidth: number;
  containerHeight: number;
  layoutMode: PdfLayoutMode;
  zoomMode: PdfZoomMode;
  zoom: number;
}): PdfPageDisplayMetrics {
  const {baseSize, viewRotation, containerWidth, containerHeight, layoutMode, zoomMode, zoom} = params;
  const rotation = normalizeRotation(baseSize.rotate + viewRotation);
  const rotatedWidth = rotation % 180 === 0 ? baseSize.width : baseSize.height;
  const rotatedHeight = rotation % 180 === 0 ? baseSize.height : baseSize.width;

  const availWidth = Math.max(
    240,
    layoutMode === 'two-page'
      ? Math.floor((containerWidth - 72) / 2)
      : containerWidth - 48,
  );
  const availHeight = Math.max(280, containerHeight - 56);

  let scale = zoom;
  if (zoomMode === 'fit-width') {
    scale = Math.min(4, Math.max(0.25, availWidth / rotatedWidth));
  } else if (zoomMode === 'fit-page') {
    scale = Math.min(
      4,
      Math.max(0.25, Math.min(availWidth / rotatedWidth, availHeight / rotatedHeight)),
    );
  } else {
    scale = Math.min(5, Math.max(0.25, zoom));
  }

  // Match pdf.js setLayerDimensions round(down, scale * pageDim, 1px)
  const cssWidth = Math.max(1, Math.floor(rotatedWidth * scale));
  const cssHeight = Math.max(1, Math.floor(rotatedHeight * scale));

  return {
    rotation,
    scale,
    cssWidth,
    cssHeight,
  };
}

/**
 * Caps canvas backing-store dimensions and total pixel count so high zoom or mobile viewports
 * never exceed browser GPU/canvas limits or trigger silent blank canvases.
 */
export function computeSafeCanvasRenderParams(params: {
  cssWidth: number;
  cssHeight: number;
  devicePixelRatio: number;
  isMobile?: boolean;
  maxDim?: number;
  maxPixels?: number;
}): SafeCanvasRenderParams {
  const cssW = Math.max(1, params.cssWidth);
  const cssH = Math.max(1, params.cssHeight);
  const isMobile = Boolean(params.isMobile);
  const maxDim = params.maxDim ?? (isMobile ? MOBILE_MAX_CANVAS_DIM : DESKTOP_MAX_CANVAS_DIM);
  const maxPixels =
    params.maxPixels ?? (isMobile ? MOBILE_MAX_CANVAS_PIXELS : DESKTOP_MAX_CANVAS_PIXELS);

  const desiredScale = Math.min(Math.max(1, params.devicePixelRatio || 1), isMobile ? 1.75 : 2);
  let outputScale = desiredScale;

  if (cssW * outputScale > maxDim) {
    outputScale = maxDim / cssW;
  }
  if (cssH * outputScale > maxDim) {
    outputScale = Math.min(outputScale, maxDim / cssH);
  }
  const area = cssW * outputScale * (cssH * outputScale);
  if (area > maxPixels) {
    outputScale = outputScale * Math.sqrt(maxPixels / area);
  }

  // Never go below a sane minimum floor unless dimensions themselves exceed maxDim
  outputScale = Math.max(0.1, outputScale);
  const pixelWidth = Math.max(1, Math.floor(cssW * outputScale));
  const pixelHeight = Math.max(1, Math.floor(cssH * outputScale));
  const wasCapped = outputScale < desiredScale - 1e-4;

  return {
    pixelWidth,
    pixelHeight,
    outputScale,
    wasCapped,
  };
}

/**
 * Selects which page numbers should hold live rendered canvases at any moment,
 * strictly enforcing the maxLiveCanvases cap (default 7).
 */
export function selectBufferedPages(params: {
  layoutMode: PdfLayoutMode;
  numPages: number;
  anchorPage: number;
  visiblePages: number[];
  maxLiveCanvases?: number;
}): number[] {
  const {layoutMode, numPages, anchorPage, visiblePages} = params;
  const cap = Math.max(1, params.maxLiveCanvases ?? MAX_LIVE_CANVASES);
  if (numPages <= 0) return [];

  const clampedAnchor = Math.min(numPages, Math.max(1, anchorPage));

  if (layoutMode === 'single') {
    return [clampedAnchor];
  }

  if (layoutMode === 'two-page') {
    const left = clampedAnchor % 2 === 1 ? clampedAnchor : Math.max(1, clampedAnchor - 1);
    return left + 1 <= numPages && cap >= 2 ? [left, left + 1] : [left];
  }

  const chosen: number[] = [];
  const seen = new Set<number>();

  const add = (p: number) => {
    if (p < 1 || p > numPages || seen.has(p) || chosen.length >= cap) return;
    seen.add(p);
    chosen.push(p);
  };

  // 1. Anchor page always gets highest priority
  add(clampedAnchor);

  // 2. Currently visible pages ordered by proximity to anchorPage
  const sortedVisible = [...visiblePages]
    .filter((p) => p >= 1 && p <= numPages)
    .sort((a, b) => Math.abs(a - clampedAnchor) - Math.abs(b - clampedAnchor));
  for (const p of sortedVisible) {
    add(p);
  }

  // 3. Symmetric lookahead/lookbehind buffer until cap is reached (e.g. ±1, ±2, ±3 -> 7 pages max)
  for (let delta = 1; chosen.length < cap && delta <= cap; delta++) {
    add(clampedAnchor + delta);
    add(clampedAnchor - delta);
  }

  return chosen.sort((a, b) => a - b);
}

/**
 * Picks the best current page from IntersectionObserver metrics (highest intersection ratio,
 * breaking ties by closest center to viewport focal line).
 */
export function pickCurrentPageFromObservations(
  observations: ReadonlyMap<number, {ratio: number; top: number; bottom: number; height: number}>,
  viewportTop: number,
  viewportHeight: number,
): number | null {
  if (observations.size === 0) return null;
  const focusY = viewportTop + viewportHeight * 0.35;

  let bestPage: number | null = null;
  let bestScore = -Infinity;

  observations.forEach((obs, pageNum) => {
    if (obs.ratio <= 0 || obs.height <= 0) return;
    const containsFocus = obs.top <= focusY && obs.bottom >= focusY;
    const centerDist = Math.abs((obs.top + obs.bottom) / 2 - focusY);
    // Strongly prefer the page intersecting the 35% focal line, then higher visible fraction
    const score = (containsFocus ? 10 : 0) + obs.ratio * 2 - centerDist / Math.max(1, viewportHeight * 10);
    if (score > bestScore) {
      bestScore = score;
      bestPage = pageNum;
    }
  });

  return bestPage;
}

export const MIN_PDF_ZOOM = 0.25;
export const MAX_PDF_ZOOM = 4.0;

export function clampPdfZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.round(Math.min(MAX_PDF_ZOOM, Math.max(MIN_PDF_ZOOM, zoom)) * 1000) / 1000;
}

/**
 * Computes the new scrollLeft/scrollTop after changing zoom so the content point
 * under (focalOffsetX, focalOffsetY) in the scroll viewport stays visually anchored.
 */
export function computeZoomScrollPosition(params: {
  prevScrollLeft: number;
  prevScrollTop: number;
  prevScale: number;
  nextScale: number;
  focalOffsetX: number;
  focalOffsetY: number;
}): {scrollLeft: number; scrollTop: number} {
  const {prevScrollLeft, prevScrollTop, prevScale, nextScale, focalOffsetX, focalOffsetY} = params;
  if (!Number.isFinite(prevScale) || prevScale <= 0 || !Number.isFinite(nextScale) || nextScale <= 0) {
    return {scrollLeft: Math.max(0, prevScrollLeft), scrollTop: Math.max(0, prevScrollTop)};
  }
  const ratio = nextScale / prevScale;
  const scrollLeft = Math.max(0, (prevScrollLeft + focalOffsetX) * ratio - focalOffsetX);
  const scrollTop = Math.max(0, (prevScrollTop + focalOffsetY) * ratio - focalOffsetY);
  return {scrollLeft, scrollTop};
}

export interface PdfSearchMatch {
  pageNumber: number;
  matchIndexOnPage: number;
  globalIndex: number;
}

export interface TextOccurrence {
  start: number;
  end: number;
}

/**
 * Finds all non-overlapping occurrences of query inside text (case-sensitive or case-insensitive).
 */
export function findTextOccurrences(
  text: string,
  query: string,
  matchCase: boolean,
): TextOccurrence[] {
  if (!query || !text) return [];
  const haystack = matchCase ? text : text.toLowerCase();
  const needle = matchCase ? query : query.toLowerCase();
  if (!needle) return [];

  const matches: TextOccurrence[] = [];
  let cursor = 0;
  while (cursor <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, cursor);
    if (idx === -1) break;
    matches.push({start: idx, end: idx + needle.length});
    cursor = idx + needle.length;
  }
  return matches;
}

/**
 * Unwraps any existing search highlight <mark> tags inside a pdf.js TextLayer
 * back into clean text nodes without altering span positioning or CSS variables.
 */
export function clearSearchHighlightsFromTextLayer(textLayerEl: HTMLElement): void {
  const marks = textLayerEl.querySelectorAll('mark.esz-pdf-search-match');
  if (marks.length === 0) return;
  const parentsToNormalize = new Set<Node>();
  marks.forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    parent.removeChild(mark);
    parentsToNormalize.add(parent);
  });
  parentsToNormalize.forEach((parent) => parent.normalize());
}

/**
 * Highlights all occurrences of `query` inside a rendered pdf.js TextLayer using safe
 * DOM node creation (never innerHTML). Supports matches spanning adjacent text spans.
 * Returns the number of matches highlighted on this page.
 */
export function applySearchHighlightsToTextLayer(
  textLayerEl: HTMLElement,
  query: string,
  matchCase: boolean,
  activeMatchIndexOnPage: number | null,
): number {
  clearSearchHighlightsFromTextLayer(textLayerEl);
  const trimmed = query;
  if (!trimmed) return 0;

  // Collect all leaf text nodes inside textLayer (excluding .endOfContent)
  const segments: Array<{node: Text; start: number; end: number}> = [];
  let fullText = '';

  const walker = document.createTreeWalker(textLayerEl, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parentEl = node.parentElement;
      if (!parentEl || parentEl.classList.contains('endOfContent')) {
        return NodeFilter.FILTER_REJECT;
      }
      return node.nodeValue && node.nodeValue.length > 0
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT;
    },
  });

  let current = walker.nextNode();
  while (current) {
    const textNode = current as Text;
    const val = textNode.nodeValue ?? '';
    const start = fullText.length;
    fullText += val;
    segments.push({node: textNode, start, end: fullText.length});
    current = walker.nextNode();
  }

  if (segments.length === 0) return 0;
  const occurrences = findTextOccurrences(fullText, trimmed, matchCase);
  if (occurrences.length === 0) return 0;

  // Group match slices per text node, then split each text node in a single clean pass
  const slicesByNode = new Map<
    Text,
    Array<{localStart: number; localEnd: number; matchIndex: number}>
  >();

  let segIdx = 0;
  for (let mIdx = 0; mIdx < occurrences.length; mIdx++) {
    const occ = occurrences[mIdx];
    while (segIdx < segments.length && segments[segIdx].end <= occ.start) {
      segIdx++;
    }
    for (let s = segIdx; s < segments.length && segments[s].start < occ.end; s++) {
      const seg = segments[s];
      const localStart = Math.max(0, occ.start - seg.start);
      const localEnd = Math.min(seg.end - seg.start, occ.end - seg.start);
      if (localEnd <= localStart) continue;
      const list = slicesByNode.get(seg.node) ?? [];
      list.push({localStart, localEnd, matchIndex: mIdx});
      slicesByNode.set(seg.node, list);
    }
  }

  slicesByNode.forEach((slices, textNode) => {
    const parent = textNode.parentNode;
    if (!parent) return;
    const raw = textNode.nodeValue ?? '';
    const frag = document.createDocumentFragment();
    let pos = 0;

    for (const slice of slices) {
      if (slice.localStart > pos) {
        frag.appendChild(document.createTextNode(raw.slice(pos, slice.localStart)));
      }
      const mark = document.createElement('mark');
      const isActive = activeMatchIndexOnPage !== null && slice.matchIndex === activeMatchIndexOnPage;
      mark.className = isActive
        ? 'esz-pdf-search-match esz-pdf-search-match-active'
        : 'esz-pdf-search-match';
      mark.dataset.searchMatchIdx = String(slice.matchIndex);
      if (isActive) {
        mark.dataset.activeMatch = 'true';
      }
      mark.appendChild(document.createTextNode(raw.slice(slice.localStart, slice.localEnd)));
      frag.appendChild(mark);
      pos = slice.localEnd;
    }

    if (pos < raw.length) {
      frag.appendChild(document.createTextNode(raw.slice(pos)));
    }
    parent.replaceChild(frag, textNode);
  });

  return occurrences.length;
}

export interface RememberedPdfZoom {
  zoomMode: PdfZoomMode;
  zoom: number;
}

export function getRememberedPdfZoomKey(fileId: string): string {
  return `pdf_zoom_${fileId}`;
}

export function serializeRememberedPdfZoom(pref: RememberedPdfZoom): string {
  return JSON.stringify({
    zoomMode: pref.zoomMode,
    zoom: clampPdfZoom(pref.zoom),
  });
}

export function parseRememberedPdfZoom(raw: unknown): RememberedPdfZoom | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as {zoomMode?: unknown; zoom?: unknown};
    const mode = parsed.zoomMode;
    if (mode !== 'custom' && mode !== 'fit-width' && mode !== 'fit-page') {
      return null;
    }
    if (typeof parsed.zoom !== 'number' || !Number.isFinite(parsed.zoom)) {
      return null;
    }
    return {zoomMode: mode, zoom: clampPdfZoom(parsed.zoom)};
  } catch {
    return null;
  }
}

