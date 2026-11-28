import {PDFDocument, StandardFonts, degrees, rgb, type PDFFont} from 'pdf-lib';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import type {PdfAnnotationItem, PdfNormalizedBox, PdfTextAlign, PdfTextEditItem} from './pdfTypes';
import {
  displayPointToPdfPagePoint,
  displayRectToPdfRect,
  pdfPagePointToDisplayPoint,
} from './pdfCoordUtils';
import {normalizeRotation, sanitizePdfExternalUrl} from './pdfViewerUtils';
import {PdfFontManager} from '../docs/pdfFonts';

export interface PdfRawTextRun {
  str: string;
  transform: number[]; // [a, b, c, d, tx, ty]
  width: number;
  height: number;
  fontName?: string;
  hasEOL?: boolean;
}

/** Narrow pdf.js getTextContent().items safely into PdfRawTextRun[] without strict TextItem dir mismatch. */
export function extractRawTextRuns(items: readonly unknown[]): PdfRawTextRun[] {
  const out: PdfRawTextRun[] = [];
  for (const item of items) {
    if (
      item &&
      typeof item === 'object' &&
      'str' in item &&
      typeof (item as {str: unknown}).str === 'string' &&
      'transform' in item &&
      Array.isArray((item as {transform: unknown}).transform)
    ) {
      out.push(item as PdfRawTextRun);
    }
  }
  return out;
}

export interface PdfDetectedTextBlock {
  id: string;
  pageIndex: number;
  bbox: PdfNormalizedBox;
  text: string;
  fontFamily: string;
  originalFontName: string;
  fontMatchNotice?: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  lineCount: number;
}

export interface PdfDetectedUrlLink {
  id: string;
  pageIndex: number;
  url: string;
  label: string;
  bbox: PdfNormalizedBox;
}

export interface PdfDocumentTextMatch {
  id: string;
  pageIndex: number;
  pageNumber: number;
  blockId: string;
  matchedText: string;
  contextSnippet: string;
  fullBlockText: string;
  bbox: PdfNormalizedBox;
  fontFamily: string;
  originalFontName: string;
  fontMatchNotice?: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
}

/**
 * Maps an arbitrary PDF internal font name (e.g. "ABCDEF+Helvetica-Bold", "TimesNewRomanPSMT",
 * "Calibri-Italic", "g_d0_f1") to the closest metric-compatible locally bundled font family.
 */
export function matchPdfFontNameToBundled(
  rawFontName?: string,
  styleFontFamily?: string,
): {
  fontFamily: string;
  bold: boolean;
  italic: boolean;
  isExactMatch: boolean;
  notice?: string;
} {
  const combined = `${rawFontName ?? ''} ${styleFontFamily ?? ''}`.trim();
  const cleanName = (rawFontName ?? '').replace(/^[A-Z]{6}\+/, '').trim();
  const lower = combined.toLowerCase();

  const bold = /(bold|black|heavy|semibold|demi)|[-_](b|bd)\b/i.test(lower);
  const italic = /(italic|oblique|slant)|[-_](i|it)\b/i.test(lower);

  let fontFamily = 'Liberation Sans';
  let isExactMatch = false;

  if (/liberation\s*sans/i.test(lower)) {
    fontFamily = 'Liberation Sans';
    isExactMatch = true;
  } else if (/liberation\s*serif/i.test(lower)) {
    fontFamily = 'Liberation Serif';
    isExactMatch = true;
  } else if (/liberation\s*mono/i.test(lower)) {
    fontFamily = 'Liberation Mono';
    isExactMatch = true;
  } else if (/carlito/i.test(lower)) {
    fontFamily = 'Carlito';
    isExactMatch = true;
  } else if (/caladea/i.test(lower)) {
    fontFamily = 'Caladea';
    isExactMatch = true;
  } else if (/calibri|candara|segoe|aptos/i.test(lower)) {
    fontFamily = 'Carlito';
  } else if (/cambria|constantia|georgia/i.test(lower)) {
    fontFamily = 'Caladea';
  } else if (/courier|consolas|menlo|monaco|mono|fira\s*code|jetbrains/i.test(lower)) {
    fontFamily = 'Liberation Mono';
  } else if (/times|serif|garamond|palatino|baskerville|minion|book|roman/i.test(lower)) {
    fontFamily = 'Liberation Serif';
  } else {
    fontFamily = 'Liberation Sans';
  }

  const notice = isExactMatch
    ? undefined
    : cleanName && !/^g_d\d+_f\d+$/i.test(cleanName)
      ? `Original font "${cleanName}" is not editable offline. Using ${fontFamily} as a close match.`
      : `Using ${fontFamily} as a close match for this PDF font.`;

  return {fontFamily, bold, italic, isExactMatch, notice};
}

/**
 * Pure, testable grouping engine: converts pdf.js textContent runs into editable lines
 * and paragraphs grouped by visual baseline, font family, font size, and horizontal/vertical gaps.
 */
export function groupPdfTextItemsIntoBlocks(
  items: PdfRawTextRun[],
  pageWidthPt: number,
  pageHeightPt: number,
  rotationDeg = 0,
  pageIndex = 0,
  styles?: Record<string, {fontFamily?: string}>,
): PdfDetectedTextBlock[] {
  const safeW = Math.max(1, pageWidthPt);
  const safeH = Math.max(1, pageHeightPt);
  const rot = normalizeRotation(rotationDeg);

  interface NormalizedRun {
    str: string;
    x: number;
    y: number;
    width: number;
    height: number;
    fontSize: number;
    fontName: string;
    fontFamily: string;
    fontMatchNotice?: string;
    bold: boolean;
    italic: boolean;
  }

  const runs: NormalizedRun[] = [];
  for (const item of items) {
    if (!item || typeof item.str !== 'string' || !item.str.trim()) continue;
    const t = item.transform;
    if (!Array.isArray(t) || t.length < 6) continue;

    const fontHeightPt = Math.max(5, Math.hypot(t[2], t[3]) || Math.hypot(t[0], t[1]) || item.height || 11);
    const widthPt = Math.max(2, Math.abs(item.width || item.str.length * fontHeightPt * 0.52));
    const tx = t[4];
    const ty = t[5];

    // Approximate run box in PDF user space (baseline at ty, ascent ~0.85h, descent ~0.2h)
    const pBL = pdfPagePointToDisplayPoint({x: tx, y: ty - fontHeightPt * 0.2}, safeW, safeH, rot);
    const pTR = pdfPagePointToDisplayPoint({x: tx + widthPt, y: ty + fontHeightPt * 0.9}, safeW, safeH, rot);

    const minX = Math.max(0, Math.min(1, Math.min(pBL.x, pTR.x)));
    const maxX = Math.max(0, Math.min(1, Math.max(pBL.x, pTR.x)));
    const minY = Math.max(0, Math.min(1, Math.min(pBL.y, pTR.y)));
    const maxY = Math.max(0, Math.min(1, Math.max(pBL.y, pTR.y)));
    const w = Math.max(0.004, maxX - minX);
    const h = Math.max(0.006, maxY - minY);

    const rawFontName = item.fontName ?? '';
    const styleFamily = rawFontName && styles?.[rawFontName]?.fontFamily;
    const matched = matchPdfFontNameToBundled(rawFontName, styleFamily);

    runs.push({
      str: item.str,
      x: minX,
      y: minY,
      width: w,
      height: h,
      fontSize: Number(fontHeightPt.toFixed(1)),
      fontName: rawFontName,
      fontFamily: matched.fontFamily,
      fontMatchNotice: matched.notice,
      bold: matched.bold,
      italic: matched.italic,
    });
  }

  if (runs.length === 0) return [];

  // 1. Sort top-to-bottom, then left-to-right
  runs.sort((a, b) => {
    const rowTol = Math.max(a.height, b.height) * 0.45;
    if (Math.abs(a.y - b.y) <= rowTol) {
      return a.x - b.x;
    }
    return a.y - b.y;
  });

  // 2. Group runs into visual lines
  interface TextLine {
    runs: NormalizedRun[];
    x: number;
    y: number;
    right: number;
    bottom: number;
    fontSize: number;
    fontFamily: string;
    fontName: string;
    fontMatchNotice?: string;
    bold: boolean;
    italic: boolean;
    text: string;
  }

  const lines: TextLine[] = [];
  for (const run of runs) {
    const prev = lines[lines.length - 1];
    const lineHeight = prev ? prev.bottom - prev.y : run.height;
    const sameBaseline =
      prev &&
      Math.abs(run.y - prev.y) <= Math.max(lineHeight, run.height) * 0.48 &&
      Math.abs(run.fontSize - prev.fontSize) <= Math.max(2, prev.fontSize * 0.25);

    // Avoid merging separate table columns when horizontal gap is wide (> 4x character height)
    const hGap = prev ? run.x - prev.right : 0;
    const maxColGap = Math.max(0.04, (prev ? prev.bottom - prev.y : run.height) * 3.2);

    if (prev && sameBaseline && hGap >= -0.015 && hGap <= maxColGap) {
      prev.runs.push(run);
      const needsSpace =
        hGap > (prev.bottom - prev.y) * 0.14 &&
        !prev.text.endsWith(' ') &&
        !run.str.startsWith(' ');
      prev.text += (needsSpace ? ' ' : '') + run.str;
      prev.x = Math.min(prev.x, run.x);
      prev.y = Math.min(prev.y, run.y);
      prev.right = Math.max(prev.right, run.x + run.width);
      prev.bottom = Math.max(prev.bottom, run.y + run.height);
    } else {
      lines.push({
        runs: [run],
        x: run.x,
        y: run.y,
        right: run.x + run.width,
        bottom: run.y + run.height,
        fontSize: run.fontSize,
        fontFamily: run.fontFamily,
        fontName: run.fontName,
        fontMatchNotice: run.fontMatchNotice,
        bold: run.bold,
        italic: run.italic,
        text: run.str,
      });
    }
  }

  // 3. Merge adjacent lines into paragraph blocks across multi-column layouts
  interface OpenBlock {
    lines: TextLine[];
    x: number;
    y: number;
    right: number;
    bottom: number;
  }
  const openBlocks: OpenBlock[] = [];

  for (const line of lines) {
    let matchedBlock: OpenBlock | null = null;
    for (let i = openBlocks.length - 1; i >= 0; i--) {
      const candidate = openBlocks[i];
      const lastLine = candidate.lines[candidate.lines.length - 1];
      const lineH = Math.max(0.008, lastLine.bottom - lastLine.y);
      const vGap = line.y - lastLine.bottom;
      const sameStyle =
        lastLine.fontFamily === line.fontFamily &&
        Math.abs(lastLine.fontSize - line.fontSize) <= Math.max(1.5, lastLine.fontSize * 0.14) &&
        lastLine.bold === line.bold;
      const similarIndent = Math.abs(line.x - candidate.x) <= Math.max(0.04, lineH * 2.2);
      const horizontalOverlap =
        Math.min(line.right, candidate.right) - Math.max(line.x, candidate.x) > -0.02;

      if (
        sameStyle &&
        similarIndent &&
        horizontalOverlap &&
        vGap >= -lineH * 0.35 &&
        vGap <= lineH * 0.85
      ) {
        matchedBlock = candidate;
        break;
      }
    }

    if (matchedBlock) {
      matchedBlock.lines.push(line);
      matchedBlock.x = Math.min(matchedBlock.x, line.x);
      matchedBlock.y = Math.min(matchedBlock.y, line.y);
      matchedBlock.right = Math.max(matchedBlock.right, line.right);
      matchedBlock.bottom = Math.max(matchedBlock.bottom, line.bottom);
    } else {
      openBlocks.push({
        lines: [line],
        x: line.x,
        y: line.y,
        right: line.right,
        bottom: line.bottom,
      });
    }
  }

  return openBlocks.map((blk, idx) => {
    const first = blk.lines[0];
    return {
      id: `tb_p${pageIndex}_${idx}`,
      pageIndex,
      bbox: {
        x: blk.x,
        y: blk.y,
        width: Math.max(0.01, blk.right - blk.x),
        height: Math.max(0.01, blk.bottom - blk.y),
      },
      text: blk.lines.map((l) => l.text.trimEnd()).join('\n'),
      fontFamily: first.fontFamily,
      originalFontName: first.fontName,
      fontMatchNotice: first.fontMatchNotice,
      fontSize: first.fontSize,
      bold: first.bold,
      italic: first.italic,
      lineCount: blk.lines.length,
    };
  });
}

/**
 * Samples the page background color along the perimeter just outside a normalized bbox
 * on the rendered pdf.js canvas, returning a hex color (defaults safely to #FFFFFF).
 */
export function samplePageBackgroundColor(
  canvas: HTMLCanvasElement | null,
  bbox: PdfNormalizedBox,
): string {
  if (!canvas || canvas.width < 4 || canvas.height < 4) return '#FFFFFF';
  try {
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    if (!ctx) return '#FFFFFF';
    const w = canvas.width;
    const h = canvas.height;
    const x1 = Math.max(1, Math.min(w - 2, Math.floor(bbox.x * w) - 2));
    const y1 = Math.max(1, Math.min(h - 2, Math.floor(bbox.y * h) - 2));
    const x2 = Math.max(1, Math.min(w - 2, Math.ceil((bbox.x + bbox.width) * w) + 2));
    const y2 = Math.max(1, Math.min(h - 2, Math.ceil((bbox.y + bbox.height) * h) + 2));

    const coords: Array<[number, number]> = [
      [x1, y1],
      [x2, y1],
      [x1, y2],
      [x2, y2],
      [Math.floor((x1 + x2) / 2), y1],
      [Math.floor((x1 + x2) / 2), y2],
    ];

    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;
    for (const [sx, sy] of coords) {
      const px = ctx.getImageData(sx, sy, 1, 1).data;
      if (px[3] > 200) {
        rSum += px[0];
        gSum += px[1];
        bSum += px[2];
        count++;
      }
    }
    if (count === 0) return '#FFFFFF';
    const r = Math.round(rSum / count);
    const g = Math.round(gSum / count);
    const b = Math.round(bSum / count);
    return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`.toUpperCase();
  } catch {
    return '#FFFFFF';
  }
}

function parseHexColor(hex?: string) {
  const clean = (hex ?? '#FFFFFF').replace('#', '').trim();
  if (clean.length === 3) {
    const r = Number.parseInt(clean[0] + clean[0], 16) / 255;
    const g = Number.parseInt(clean[1] + clean[1], 16) / 255;
    const b = Number.parseInt(clean[2] + clean[2], 16) / 255;
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return rgb(r, g, b);
  }
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
    const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
    const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return rgb(r, g, b);
  }
  return rgb(0.06, 0.09, 0.16);
}

function wrapTextToWidth(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const paragraphs = text.replace(/\r\n/g, '\n').split('\n');
  const lines: string[] = [];
  const safeMaxW = Math.max(24, maxWidth);

  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      let width = 0;
      try {
        width = font.widthOfTextAtSize(candidate, fontSize);
      } catch {
        width = candidate.length * fontSize * 0.55;
      }
      if (width <= safeMaxW || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines.length > 0 ? lines : [''];
}

/**
 * Commits Phase 2 in-place text edits (`PdfTextEditItem[]`), real selectable page text additions
 * (`add-text`), and whiteout eraser rectangles (`whiteout`) into the PDF page content streams.
 * Embedded metric-compatible bundled fonts keep edited/added text selectable and searchable.
 */
export async function applyTextEditsToPdfBytes(
  pdfBytes: Uint8Array,
  textEdits: PdfTextEditItem[],
  pageContentAnns: PdfAnnotationItem[] = [],
): Promise<Uint8Array> {
  const whiteouts = pageContentAnns.filter((a) => a.tool === 'whiteout');
  const addTexts = pageContentAnns.filter((a) => a.tool === 'add-text');
  if (textEdits.length === 0 && whiteouts.length === 0 && addTexts.length === 0) {
    return pdfBytes;
  }

  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  const fontManager = new PdfFontManager(doc);
  const fallbackFont = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();

  // 1. Apply whiteout eraser rectangles
  for (const wo of whiteouts) {
    const page = pages[wo.pageIndex];
    if (!page) continue;
    const {width: pageW, height: pageH} = page.getSize();
    const rot = normalizeRotation(page.getRotation().angle);
    const [x1, y1, x2, y2] = displayRectToPdfRect(
      {x: wo.x, y: wo.y, width: wo.width, height: wo.height},
      pageW,
      pageH,
      rot,
    );
    page.drawRectangle({
      x: x1,
      y: y1,
      width: Math.max(2, x2 - x1),
      height: Math.max(2, y2 - y1),
      color: parseHexColor(wo.fillColor && wo.fillColor !== 'transparent' ? wo.fillColor : '#FFFFFF'),
      opacity: wo.opacity ?? 1,
    });
  }

  // 2. Apply in-place text edits + add-text items as real selectable PDF text
  const combinedTextOps: Array<{
    pageIndex: number;
    bbox: PdfNormalizedBox;
    text: string;
    fontFamily: string;
    fontSize: number;
    color: string;
    bold: boolean;
    italic: boolean;
    align: PdfTextAlign;
    lineHeight: number;
    coverOriginal: boolean;
    backgroundColor: string;
    invisible: boolean;
  }> = [];

  for (const edit of textEdits) {
    combinedTextOps.push({
      pageIndex: edit.pageIndex,
      bbox: edit.originalBbox,
      text: edit.newText,
      fontFamily: edit.fontFamily || 'Liberation Sans',
      fontSize: Math.max(6, Math.min(96, edit.fontSize || 11)),
      color: edit.color || '#0F172A',
      bold: Boolean(edit.bold),
      italic: Boolean(edit.italic),
      align: edit.align ?? 'left',
      lineHeight: edit.lineHeight ?? 1.25,
      coverOriginal: !edit.isNewParagraph,
      backgroundColor: edit.backgroundColor || '#FFFFFF',
      invisible: Boolean(edit.invisibleTextLayer),
    });
  }

  for (const ann of addTexts) {
    if (!ann.text?.trim()) continue;
    combinedTextOps.push({
      pageIndex: ann.pageIndex,
      bbox: {x: ann.x, y: ann.y, width: Math.max(0.08, ann.width), height: Math.max(0.03, ann.height)},
      text: ann.text,
      fontFamily: ann.fontFamily || 'Liberation Sans',
      fontSize: Math.max(6, Math.min(96, ann.fontSize || 13)),
      color: ann.color || '#0F172A',
      bold: Boolean(ann.bold),
      italic: Boolean(ann.italic),
      align: ann.align ?? 'left',
      lineHeight: ann.lineHeight ?? 1.3,
      coverOriginal: Boolean(ann.fillColor && ann.fillColor !== 'transparent'),
      backgroundColor: ann.fillColor && ann.fillColor !== 'transparent' ? ann.fillColor : '#FFFFFF',
      invisible: (ann.opacity ?? 1) <= 0.01,
    });
  }

  for (const op of combinedTextOps) {
    const page = pages[op.pageIndex];
    if (!page) continue;
    const {width: pageW, height: pageH} = page.getSize();
    const rot = normalizeRotation(page.getRotation().angle);
    const [rx1, ry1, rx2, ry2] = displayRectToPdfRect(op.bbox, pageW, pageH, rot);

    // Cover original run with background-sampled opaque patch (small 1.5pt bleed eliminates edge artifacts)
    if (op.coverOriginal) {
      const pad = 1.5;
      page.drawRectangle({
        x: Math.max(0, rx1 - pad),
        y: Math.max(0, ry1 - pad),
        width: Math.max(4, rx2 - rx1 + pad * 2),
        height: Math.max(4, ry2 - ry1 + pad * 2),
        color: parseHexColor(op.backgroundColor),
        opacity: 1,
      });
    }

    if (!op.text.trim()) continue;

    let font: PDFFont = fallbackFont;
    try {
      font = await fontManager.getFont(op.fontFamily, op.bold, op.italic);
    } catch {
      font = fallbackFont;
    }

    const visualW = rot % 180 === 0 ? op.bbox.width * pageW : op.bbox.width * pageH;
    const lines = wrapTextToWidth(op.text, font, op.fontSize, Math.max(36, visualW + 12));
    const lineStepPt = op.fontSize * op.lineHeight;
    const textColor = parseHexColor(op.color);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;

      let lineW = 0;
      try {
        lineW = font.widthOfTextAtSize(line, op.fontSize);
      } catch {
        lineW = line.length * op.fontSize * 0.55;
      }

      let xOffsetRatio = 0;
      if (op.align === 'center') {
        xOffsetRatio = Math.max(0, (visualW - lineW) / 2) / Math.max(1, rot % 180 === 0 ? pageW : pageH);
      } else if (op.align === 'right') {
        xOffsetRatio = Math.max(0, visualW - lineW) / Math.max(1, rot % 180 === 0 ? pageW : pageH);
      }

      const displayPageH = rot % 180 === 0 ? pageH : pageW;
      const lineDisplayY = op.bbox.y + (op.fontSize * 0.85 + i * lineStepPt) / Math.max(1, displayPageH);
      const pdfOrigin = displayPointToPdfPagePoint(
        {x: op.bbox.x + xOffsetRatio, y: lineDisplayY},
        pageW,
        pageH,
        rot,
      );

      // Draw text rotated to match upright reading orientation on rotated pages
      const safeLine = line.replace(/[\r\n]/g, ' ');
      try {
        page.drawText(safeLine, {
          x: pdfOrigin.x,
          y: pdfOrigin.y,
          size: op.fontSize,
          font,
          color: textColor,
          opacity: op.invisible ? 0.001 : 1,
          rotate: rot !== 0 ? degrees(rot) : undefined,
        });
      } catch {
        const asciiFallback = safeLine.replace(/[^\x20-\x7E]/g, ' ');
        page.drawText(asciiFallback, {
          x: pdfOrigin.x,
          y: pdfOrigin.y,
          size: op.fontSize,
          font: fallbackFont,
          color: textColor,
          opacity: op.invisible ? 0.001 : 1,
          rotate: rot !== 0 ? degrees(rot) : undefined,
        });
      }
    }
  }

  return doc.save();
}

const URL_AND_EMAIL_REGEX =
  /\b(?:https?:\/\/[^\s<>()[\]"']+|www\.[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?:\/[^\s<>()[\]"']*)?|[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/gi;

/**
 * Pure helper to detect clickable URLs & emails inside raw PDF text runs on a page.
 * Strictly validates every detected target through `sanitizePdfExternalUrl` (http:/https:/mailto: only).
 */
export function detectUrlsInTextRuns(
  items: PdfRawTextRun[],
  pageWidthPt: number,
  pageHeightPt: number,
  rotationDeg = 0,
  pageIndex = 0,
): PdfDetectedUrlLink[] {
  const results: PdfDetectedUrlLink[] = [];
  const safeW = Math.max(1, pageWidthPt);
  const safeH = Math.max(1, pageHeightPt);
  const rot = normalizeRotation(rotationDeg);

  for (const item of items) {
    if (!item || typeof item.str !== 'string' || item.str.length < 4) continue;
    const t = item.transform;
    if (!Array.isArray(t) || t.length < 6) continue;

    URL_AND_EMAIL_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = URL_AND_EMAIL_REGEX.exec(item.str)) !== null) {
      const rawToken = match[0].replace(/[.,;:!?)]+$/, '');
      if (!rawToken) continue;
      let candidate = rawToken;
      if (/^www\./i.test(candidate)) {
        candidate = `https://${candidate}`;
      } else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate) && !/^mailto:/i.test(candidate)) {
        candidate = `mailto:${candidate}`;
      }
      const safeUrl = sanitizePdfExternalUrl(candidate);
      if (!safeUrl) continue;

      const fontH = Math.max(6, Math.hypot(t[2], t[3]) || item.height || 11);
      const totalRunW = Math.max(4, Math.abs(item.width || item.str.length * fontH * 0.52));
      const startFrac = match.index / Math.max(1, item.str.length);
      const lenFrac = rawToken.length / Math.max(1, item.str.length);
      const subX = t[4] + totalRunW * startFrac;
      const subW = Math.max(6, totalRunW * lenFrac);

      const p1 = pdfPagePointToDisplayPoint({x: subX, y: t[5] - fontH * 0.2}, safeW, safeH, rot);
      const p2 = pdfPagePointToDisplayPoint({x: subX + subW, y: t[5] + fontH * 0.9}, safeW, safeH, rot);
      const minX = Math.max(0, Math.min(1, Math.min(p1.x, p2.x)));
      const maxX = Math.max(0, Math.min(1, Math.max(p1.x, p2.x)));
      const minY = Math.max(0, Math.min(1, Math.min(p1.y, p2.y)));
      const maxY = Math.max(0, Math.min(1, Math.max(p1.y, p2.y)));

      results.push({
        id: `autolink_p${pageIndex}_${results.length}`,
        pageIndex,
        url: safeUrl,
        label: rawToken,
        bbox: {
          x: minX,
          y: minY,
          width: Math.max(0.01, maxX - minX),
          height: Math.max(0.01, maxY - minY),
        },
      });
    }
  }
  return results;
}

/**
 * Scans all pages of a pdf.js document for unlinked URLs & emails ("Make links clickable").
 */
export async function detectUrlsInPdfDocument(
  pdfDoc: PDFDocumentProxy,
): Promise<PdfDetectedUrlLink[]> {
  const all: PdfDetectedUrlLink[] = [];
  for (let p = 1; p <= pdfDoc.numPages; p++) {
    const page = await pdfDoc.getPage(p);
    const vp = page.getViewport({scale: 1, rotation: 0});
    const content = await page.getTextContent();
    const runs = extractRawTextRuns(content.items);
    const found = detectUrlsInTextRuns(runs, vp.width, vp.height, page.rotate || 0, p - 1);
    all.push(...found);
  }
  return all;
}

/**
 * Scans all pages of a pdf.js document to find text blocks matching a query for
 * Phase 2 "Replace text across document" (with preview & per-match accept).
 */
export async function findTextBlocksForReplace(
  pdfDoc: PDFDocumentProxy,
  query: string,
  options: {matchCase?: boolean; useRegex?: boolean} = {},
): Promise<PdfDocumentTextMatch[]> {
  const needle = query.trim();
  if (!needle) return [];

  let regex: RegExp;
  try {
    const flags = options.matchCase ? 'g' : 'gi';
    regex = options.useRegex
      ? new RegExp(needle, flags)
      : new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
  } catch {
    return [];
  }

  const matches: PdfDocumentTextMatch[] = [];
  for (let p = 1; p <= pdfDoc.numPages; p++) {
    const page = await pdfDoc.getPage(p);
    const vp = page.getViewport({scale: 1, rotation: 0});
    const content = await page.getTextContent();
    const runs = extractRawTextRuns(content.items);
    const blocks = groupPdfTextItemsIntoBlocks(
      runs,
      vp.width,
      vp.height,
      page.rotate || 0,
      p - 1,
      content.styles as Record<string, {fontFamily?: string}> | undefined,
    );

    for (const block of blocks) {
      regex.lastIndex = 0;
      const m = regex.exec(block.text);
      if (!m) continue;
      const idx = m.index;
      const start = Math.max(0, idx - 24);
      const end = Math.min(block.text.length, idx + m[0].length + 28);
      const snippet = `${start > 0 ? '…' : ''}${block.text.slice(start, end).replace(/\s+/g, ' ')}${end < block.text.length ? '…' : ''}`;
      matches.push({
        id: `rep_${p - 1}_${block.id}_${matches.length}`,
        pageIndex: p - 1,
        pageNumber: p,
        blockId: block.id,
        matchedText: m[0],
        contextSnippet: snippet,
        fullBlockText: block.text,
        bbox: block.bbox,
        fontFamily: block.fontFamily,
        originalFontName: block.originalFontName,
        fontMatchNotice: block.fontMatchNotice,
        fontSize: block.fontSize,
        bold: block.bold,
        italic: block.italic,
      });
    }
  }
  return matches;
}
