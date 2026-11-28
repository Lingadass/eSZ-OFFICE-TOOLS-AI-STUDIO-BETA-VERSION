import * as pdfjsLib from 'pdfjs-dist';
import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRef,
  PDFStream,
  PDFString,
} from 'pdf-lib';
import {
  compressPdfWithQpdf,
  ensurePdfJsWorker,
  linearizePdfWithQpdf,
} from './pdfEngine';
import {extractRawTextRuns, type PdfRawTextRun} from './pdfTextEdit';
import {htmlToDocxBytes} from '../docs/docsPure';
import {createBlankWorkbook, workbookToXlsxBytes} from '../sheets/sheetsPure';
import {
  createBlankDeck,
  createSlideFromLayout,
  createSlideUid,
  deckToPptxBytes,
  getSlideTheme,
} from '../slides/slidesPure';
import type {SlideItem} from '../slides/slidesTypes';

// Safe Promise.try polyfill for Node 22 / older runtimes used by pdfjs-dist v5
if (typeof (Promise as {try?: unknown}).try !== 'function') {
  (Promise as unknown as {try: <T>(fn: (...args: unknown[]) => T | PromiseLike<T>, ...args: unknown[]) => Promise<T>}).try =
    (fn, ...args) =>
      new Promise((resolve, reject) => {
        try {
          resolve(fn(...args));
        } catch (err) {
          reject(err);
        }
      });
}

function openPdfJsTask(bytes: Uint8Array) {
  ensurePdfJsWorker();
  return pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    useWorkerFetch: false,
  });
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodePdfStr(obj: unknown): string {
  if (obj instanceof PDFString) return obj.decodeText();
  if (obj instanceof PDFHexString) return obj.decodeText();
  if (obj instanceof PDFName) return obj.decodeText();
  return '';
}

function groupRunsIntoTextLines(runs: PdfRawTextRun[]): Array<{text: string; fontSize: number; y: number}> {
  const visible = runs.filter((r) => r.str && r.str.trim().length > 0);
  if (visible.length === 0) return [];

  const sorted = [...visible].sort((a, b) => {
    const ay = a.transform[5] ?? 0;
    const by = b.transform[5] ?? 0;
    if (Math.abs(ay - by) > 4) return by - ay; // top-down in PDF bottom-left coords
    return (a.transform[4] ?? 0) - (b.transform[4] ?? 0);
  });

  const lines: Array<{items: PdfRawTextRun[]; y: number; fontSize: number}> = [];
  for (const r of sorted) {
    const ry = r.transform[5] ?? 0;
    const fs = Math.max(7, Math.hypot(r.transform[0] ?? 10, r.transform[1] ?? 0) || r.height || 10);
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - ry) <= Math.max(4, last.fontSize * 0.45)) {
      last.items.push(r);
    } else {
      lines.push({items: [r], y: ry, fontSize: fs});
    }
  }

  return lines.map((line) => {
    line.items.sort((a, b) => (a.transform[4] ?? 0) - (b.transform[4] ?? 0));
    let out = '';
    for (let i = 0; i < line.items.length; i++) {
      const curr = line.items[i];
      if (i > 0) {
        const prev = line.items[i - 1];
        const prevEnd = (prev.transform[4] ?? 0) + (prev.width || 0);
        const gap = (curr.transform[4] ?? 0) - prevEnd;
        if (gap > Math.max(2, line.fontSize * 0.18) && !out.endsWith(' ') && !curr.str.startsWith(' ')) {
          out += ' ';
        }
      }
      out += curr.str;
    }
    return {
      text: out.replace(/\s+/g, ' ').trim(),
      fontSize: line.fontSize,
      y: line.y,
    };
  });
}

/* -------------------------------------------------------------------------- */
/* 1. Compare Two PDFs (Text Diff + Visual Diff Kernel)                       */
/* -------------------------------------------------------------------------- */

export interface PdfTextDiffLine {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

export interface PdfPageCompareResult {
  pageNumber: number;
  lines: PdfTextDiffLine[];
  addedCount: number;
  removedCount: number;
  hasChanges: boolean;
}

export interface PdfCompareReport {
  pageCountA: number;
  pageCountB: number;
  totalAdded: number;
  totalRemoved: number;
  changedPages: number[];
  pages: PdfPageCompareResult[];
}

/**
 * Computes a deterministic LCS line-by-line diff between two page text arrays.
 */
export function comparePdfTextLines(
  linesA: string[],
  linesB: string[],
): PdfTextDiffLine[] {
  const a = linesA.map((s) => s.trim()).filter(Boolean);
  const b = linesB.map((s) => s.trim()).filter(Boolean);
  const m = a.length;
  const n = b.length;

  // Guard huge pages with greedy window fallback
  if (m * n > 250_000) {
    const out: PdfTextDiffLine[] = [];
    const maxLen = Math.max(m, n);
    for (let i = 0; i < maxLen; i++) {
      if (a[i] === b[i] && a[i] !== undefined) {
        out.push({kind: 'same', text: a[i]});
      } else {
        if (a[i] !== undefined) out.push({kind: 'removed', text: a[i]});
        if (b[i] !== undefined) out.push({kind: 'added', text: b[i]});
      }
    }
    return out;
  }

  const dp: Uint16Array[] = Array.from({length: m + 1}, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const out: PdfTextDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({kind: 'same', text: a[i]});
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({kind: 'removed', text: a[i]});
      i++;
    } else {
      out.push({kind: 'added', text: b[j]});
      j++;
    }
  }
  while (i < m) out.push({kind: 'removed', text: a[i++]});
  while (j < n) out.push({kind: 'added', text: b[j++]});
  return out;
}

/**
 * Pure RGBA pixel diff kernel used by the Visual Diff Overlay.
 * Identical pixels become faint grayscale; differing pixels glow bright magenta/red (removed) or cyan/blue (added).
 */
export function computeVisualDiffRgba(
  rgbaA: Uint8ClampedArray,
  rgbaB: Uint8ClampedArray,
  outRgba: Uint8ClampedArray,
  threshold = 24,
): {diffPixelCount: number; diffPercent: number} {
  const len = Math.min(rgbaA.length, rgbaB.length, outRgba.length);
  let diffPixelCount = 0;
  const totalPixels = Math.max(1, Math.floor(len / 4));

  for (let i = 0; i + 3 < len; i += 4) {
    const rA = rgbaA[i];
    const gA = rgbaA[i + 1];
    const bA = rgbaA[i + 2];
    const rB = rgbaB[i];
    const gB = rgbaB[i + 1];
    const bB = rgbaB[i + 2];

    const delta = Math.abs(rA - rB) + Math.abs(gA - gB) + Math.abs(bA - bB);
    if (delta > threshold * 3) {
      diffPixelCount++;
      const lumaA = 0.299 * rA + 0.587 * gA + 0.114 * bA;
      const lumaB = 0.299 * rB + 0.587 * gB + 0.114 * bB;
      if (lumaA < lumaB) {
        // Darker in A (removed content) -> Crimson highlight
        outRgba[i] = 225;
        outRgba[i + 1] = 29;
        outRgba[i + 2] = 72;
        outRgba[i + 3] = 235;
      } else {
        // Darker in B (added content) -> Royal Blue highlight
        outRgba[i] = 37;
        outRgba[i + 1] = 99;
        outRgba[i + 2] = 235;
        outRgba[i + 3] = 235;
      }
    } else {
      // Unchanged pixel -> subtle faded monochrome context
      const gray = Math.round(0.299 * rA + 0.587 * gA + 0.114 * bA);
      const faded = Math.round(255 - (255 - gray) * 0.28);
      outRgba[i] = faded;
      outRgba[i + 1] = faded;
      outRgba[i + 2] = faded;
      outRgba[i + 3] = 255;
    }
  }

  return {
    diffPixelCount,
    diffPercent: Number(((diffPixelCount / totalPixels) * 100).toFixed(2)),
  };
}

/**
 * Extracts text lines from two PDFs and generates a per-page structured diff report.
 */
export async function comparePdfDocuments(
  bytesA: Uint8Array,
  bytesB: Uint8Array,
): Promise<PdfCompareReport> {
  const taskA = openPdfJsTask(bytesA);
  const taskB = openPdfJsTask(bytesB);
  try {
    const [docA, docB] = await Promise.all([taskA.promise, taskB.promise]);
    const maxPages = Math.max(docA.numPages, docB.numPages);
    const pages: PdfPageCompareResult[] = [];
    const changedPages: number[] = [];
    let totalAdded = 0;
    let totalRemoved = 0;

    for (let p = 1; p <= maxPages; p++) {
      let linesA: string[] = [];
      let linesB: string[] = [];

      if (p <= docA.numPages) {
        const pageA = await docA.getPage(p);
        const tcA = await pageA.getTextContent();
        linesA = groupRunsIntoTextLines(extractRawTextRuns(tcA.items)).map((l) => l.text);
      }
      if (p <= docB.numPages) {
        const pageB = await docB.getPage(p);
        const tcB = await pageB.getTextContent();
        linesB = groupRunsIntoTextLines(extractRawTextRuns(tcB.items)).map((l) => l.text);
      }

      const diff = comparePdfTextLines(linesA, linesB);
      const addedCount = diff.filter((d) => d.kind === 'added').length;
      const removedCount = diff.filter((d) => d.kind === 'removed').length;
      const hasChanges = addedCount > 0 || removedCount > 0;
      if (hasChanges) changedPages.push(p);
      totalAdded += addedCount;
      totalRemoved += removedCount;

      pages.push({
        pageNumber: p,
        lines: diff,
        addedCount,
        removedCount,
        hasChanges,
      });
    }

    return {
      pageCountA: docA.numPages,
      pageCountB: docB.numPages,
      totalAdded,
      totalRemoved,
      changedPages,
      pages,
    };
  } finally {
    await Promise.allSettled([taskA.destroy(), taskB.destroy()]);
  }
}

/* -------------------------------------------------------------------------- */
/* 2. Optimize Presets (Web / Print / Smallest)                               */
/* -------------------------------------------------------------------------- */

export type PdfOptimizePresetId = 'web' | 'print' | 'smallest';

export interface PdfOptimizeOptions {
  preset: PdfOptimizePresetId;
  jpegQuality: number; // 0.3..0.95
  downsampleImages: boolean;
  targetDpi: number; // 96 | 150 | 240
  removeMetadata: boolean;
  removeAttachments: boolean;
  linearize: boolean;
}

export const OPTIMIZE_PRESETS: Record<
  PdfOptimizePresetId,
  PdfOptimizeOptions & {label: string; description: string}
> = {
  web: {
    preset: 'web',
    label: 'Web (Balanced)',
    description: 'Fast Web View linearization, stream compression, balanced 150 DPI quality.',
    jpegQuality: 0.78,
    downsampleImages: false,
    targetDpi: 150,
    removeMetadata: false,
    removeAttachments: false,
    linearize: true,
  },
  print: {
    preset: 'print',
    label: 'Print (High Quality)',
    description: 'Lossless object-stream compression preserving crisp vector text and 240 DPI images.',
    jpegQuality: 0.92,
    downsampleImages: false,
    targetDpi: 240,
    removeMetadata: false,
    removeAttachments: false,
    linearize: false,
  },
  smallest: {
    preset: 'smallest',
    label: 'Smallest File',
    description: 'Aggressive 110 DPI JPEG compression, strips metadata & embedded attachments.',
    jpegQuality: 0.56,
    downsampleImages: true,
    targetDpi: 110,
    removeMetadata: true,
    removeAttachments: true,
    linearize: true,
  },
};

export interface PdfOptimizeResult {
  bytes: Uint8Array;
  originalSize: number;
  optimizedSize: number;
  savedBytes: number;
  savedPercent: number;
  linearized: boolean;
  removedMetadata: boolean;
  removedAttachments: boolean;
}

/**
 * Optimizes a PDF locally according to preset & custom options.
 * Handles metadata scrubbing, attachment stripping, optional browser-side JPEG downsampling,
 * pdf-lib object stream packing, and qpdf compression / linearization (with safe fallback).
 */
export async function optimizePdfBytes(
  pdfBytes: Uint8Array,
  options: PdfOptimizeOptions,
): Promise<PdfOptimizeResult> {
  const originalSize = pdfBytes.byteLength;
  let workingBytes = new Uint8Array(pdfBytes);

  // Optional browser-side page/image downsampling for Smallest / explicit raster-compress
  if (options.downsampleImages && typeof document !== 'undefined') {
    ensurePdfJsWorker();
    const task = pdfjsLib.getDocument({data: new Uint8Array(workingBytes)});
    try {
      const pdfJsDoc = await task.promise;
      const outDoc = await PDFDocument.create();
      const scale = Math.max(0.75, Math.min(2.5, options.targetDpi / 72));
      for (let p = 1; p <= pdfJsDoc.numPages; p++) {
        const page = await pdfJsDoc.getPage(p);
        const vp1 = page.getViewport({scale: 1});
        const vp = page.getViewport({scale});
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(vp.width));
        canvas.height = Math.max(1, Math.floor(vp.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({canvasContext: ctx, viewport: vp, canvas}).promise;
        const blob = await new Promise<Blob | null>((res) =>
          canvas.toBlob((b) => res(b), 'image/jpeg', Math.max(0.3, Math.min(0.95, options.jpegQuality))),
        );
        if (!blob) continue;
        const jpgBytes = new Uint8Array(await blob.arrayBuffer());
        const embedded = await outDoc.embedJpg(jpgBytes);
        const newPage = outDoc.addPage([vp1.width, vp1.height]);
        newPage.drawImage(embedded, {x: 0, y: 0, width: vp1.width, height: vp1.height});
      }
      workingBytes = new Uint8Array(await outDoc.save({useObjectStreams: true}));
    } catch {
      // Fall back to lossless structural optimization
    } finally {
      await task.destroy();
    }
  }

  // Structural optimization, metadata scrub, and attachment removal via pdf-lib
  const doc = await PDFDocument.load(workingBytes, {ignoreEncryption: true});
  if (options.removeMetadata) {
    doc.setTitle('');
    doc.setAuthor('');
    doc.setSubject('');
    doc.setKeywords([]);
    doc.setCreator('');
    doc.setProducer('');
    doc.catalog.delete(PDFName.of('Metadata'));
  }
  if (options.removeAttachments) {
    const names = doc.catalog.lookup(PDFName.of('Names'));
    if (names instanceof PDFDict) {
      names.delete(PDFName.of('EmbeddedFiles'));
    }
    doc.catalog.delete(PDFName.of('AF'));
  }

  let candidate: Uint8Array = new Uint8Array(await doc.save({useObjectStreams: true}));
  let linearized = false;

  // Try qpdf-wasm compression and/or linearization when running in browser environment
  if (typeof window !== 'undefined') {
    try {
      const compressed = await compressPdfWithQpdf(candidate);
      if (compressed.byteLength > 0 && compressed.byteLength <= candidate.byteLength) {
        candidate = compressed;
      }
    } catch {
      // Non-fatal fallback to pdf-lib object stream output
    }
    if (options.linearize) {
      try {
        const lin = await linearizePdfWithQpdf(candidate);
        if (lin.byteLength > 0) {
          candidate = lin;
          linearized = true;
        }
      } catch {
        // Non-fatal fallback if qpdf WASM unavailable
      }
    }
  }

  const optimizedSize = candidate.byteLength;
  const savedBytes = originalSize - optimizedSize;
  const savedPercent =
    originalSize > 0 ? Number(((savedBytes / originalSize) * 100).toFixed(1)) : 0;

  return {
    bytes: candidate,
    originalSize,
    optimizedSize,
    savedBytes,
    savedPercent,
    linearized,
    removedMetadata: options.removeMetadata,
    removedAttachments: options.removeAttachments,
  };
}

/* -------------------------------------------------------------------------- */
/* 3. Extended Converters (PDF -> MD/Text, Docs, Sheets, Slides)              */
/* -------------------------------------------------------------------------- */

export async function pdfToTextAndMarkdown(
  pdfBytes: Uint8Array,
): Promise<{plainText: string; markdown: string; pageCount: number}> {
  const task = openPdfJsTask(pdfBytes);
  try {
    const doc = await task.promise;
    const plainPages: string[] = [];
    const mdPages: string[] = [];

    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const lines = groupRunsIntoTextLines(extractRawTextRuns(tc.items));
      const sizes = lines.map((l) => l.fontSize).sort((a, b) => a - b);
      const medianSize = sizes.length > 0 ? sizes[Math.floor(sizes.length / 2)] : 11;

      const plainLines: string[] = [];
      const mdLines: string[] = [];
      if (doc.numPages > 1) {
        mdLines.push(`<!-- Page ${p} -->`);
      }

      for (const line of lines) {
        plainLines.push(line.text);
        if (line.fontSize >= medianSize * 1.45 && line.text.length <= 120) {
          mdLines.push(`# ${line.text}`);
        } else if (line.fontSize >= medianSize * 1.2 && line.text.length <= 120) {
          mdLines.push(`## ${line.text}`);
        } else if (/^([•●▪◦*-]|\d+[.)])\s+/.test(line.text)) {
          mdLines.push(`- ${line.text.replace(/^([•●▪◦*-]|\d+[.)])\s+/, '')}`);
        } else {
          mdLines.push(line.text);
        }
      }

      plainPages.push(plainLines.join('\n'));
      mdPages.push(mdLines.join('\n\n'));
    }

    return {
      plainText: plainPages.join('\n\n---\n\n'),
      markdown: mdPages.join('\n\n---\n\n'),
      pageCount: doc.numPages,
    };
  } finally {
    await task.destroy();
  }
}

/**
 * Best-effort PDF -> Word/Docs (.docx) into eSZ OFFICE's TipTap HTML + OOXML model.
 */
export async function pdfToDocsHtmlAndDocx(
  pdfBytes: Uint8Array,
  title = 'Converted Document',
): Promise<{html: string; docxBytes: Uint8Array; pageCount: number}> {
  const task = openPdfJsTask(pdfBytes);
  try {
    const doc = await task.promise;
    const htmlParts: string[] = [];

    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const lines = groupRunsIntoTextLines(extractRawTextRuns(tc.items));
      const sizes = lines.map((l) => l.fontSize).sort((a, b) => a - b);
      const medianSize = sizes.length > 0 ? sizes[Math.floor(sizes.length / 2)] : 11;

      if (p > 1) {
        htmlParts.push('<hr />');
      }

      if (lines.length === 0) {
        htmlParts.push(`<p><em>[Page ${p} contains non-text or scanned graphics]</em></p>`);
        continue;
      }

      for (const line of lines) {
        const safe = escapeHtml(line.text);
        if (line.fontSize >= medianSize * 1.45 && line.text.length <= 120) {
          htmlParts.push(`<h1>${safe}</h1>`);
        } else if (line.fontSize >= medianSize * 1.2 && line.text.length <= 120) {
          htmlParts.push(`<h2>${safe}</h2>`);
        } else {
          htmlParts.push(`<p>${safe}</p>`);
        }
      }
    }

    const html = htmlParts.join('\n') || `<p>${escapeHtml(title)}</p>`;
    const docxBytes = await htmlToDocxBytes(html);
    return {html, docxBytes, pageCount: doc.numPages};
  } finally {
    await task.destroy();
  }
}

/**
 * Pure heuristic table row/column detector from pdf.js text runs (best-effort).
 * Splits each visual row by large horizontal gaps into tabular cells.
 */
export function detectTablesFromTextRuns(runs: PdfRawTextRun[]): string[][] {
  const visible = runs.filter((r) => r.str && r.str.trim().length > 0);
  if (visible.length === 0) return [];

  const sorted = [...visible].sort((a, b) => {
    const ay = a.transform[5] ?? 0;
    const by = b.transform[5] ?? 0;
    if (Math.abs(ay - by) > 4.5) return by - ay;
    return (a.transform[4] ?? 0) - (b.transform[4] ?? 0);
  });

  const rows: PdfRawTextRun[][] = [];
  for (const r of sorted) {
    const ry = r.transform[5] ?? 0;
    const last = rows[rows.length - 1];
    const lastY = last?.[0]?.transform[5] ?? 0;
    if (last && Math.abs(lastY - ry) <= 4.5) {
      last.push(r);
    } else {
      rows.push([r]);
    }
  }

  return rows.map((rowRuns) => {
    rowRuns.sort((a, b) => (a.transform[4] ?? 0) - (b.transform[4] ?? 0));
    const cells: string[] = [];
    let current = '';
    for (let i = 0; i < rowRuns.length; i++) {
      const r = rowRuns[i];
      const fs = Math.max(7, Math.hypot(r.transform[0] ?? 10, r.transform[1] ?? 0) || r.height || 10);
      if (i > 0) {
        const prev = rowRuns[i - 1];
        const prevEnd = (prev.transform[4] ?? 0) + (prev.width || prev.str.length * fs * 0.5);
        const gap = (r.transform[4] ?? 0) - prevEnd;
        // Large horizontal column gap -> next spreadsheet cell
        if (gap >= Math.max(14, fs * 1.4)) {
          cells.push(current.trim());
          current = r.str;
          continue;
        } else if (gap > 2 && !current.endsWith(' ') && !r.str.startsWith(' ')) {
          current += ' ';
        }
      }
      current += r.str;
    }
    if (current.trim().length > 0 || cells.length > 0) {
      cells.push(current.trim());
    }
    return cells;
  });
}

/**
 * Best-effort PDF -> Sheets (.xlsx) using row/column table detection.
 */
export async function pdfToSheetsWorkbookAndXlsx(
  pdfBytes: Uint8Array,
  title = 'Extracted Tables',
): Promise<{xlsxBytes: Uint8Array; rowCount: number; pageCount: number}> {
  const task = openPdfJsTask(pdfBytes);
  try {
    const doc = await task.promise;
    const wb = createBlankWorkbook('Page 1');
    wb.sheets = [];
    let totalRows = 0;

    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const matrix = detectTablesFromTextRuns(extractRawTextRuns(tc.items));
      const cells: Record<string, {raw: string}> = {};
      matrix.forEach((row, rIdx) => {
        row.forEach((val, cIdx) => {
          if (val !== '') {
            cells[`${rIdx}:${cIdx}`] = {raw: val};
          }
        });
      });
      if (matrix.length === 0) {
        cells['0:0'] = {raw: `${title} — Page ${p} (no tabular text detected)`};
      }
      totalRows += matrix.length;
      wb.sheets.push({
        id: `sheet_pdf_p${p}`,
        name: `Page ${p}`,
        rowCount: Math.max(20, matrix.length + 5),
        colCount: Math.max(10, ...matrix.map((r) => r.length + 2)),
        cells,
        colWidths: {},
        rowHeights: {},
        merges: [],
        freezeRows: 1,
        freezeCols: 0,
        autoFilterEnabled: false,
        columnFilters: {},
        conditionalRules: [],
        validations: [],
        charts: [],
      });
    }

    if (wb.sheets.length === 0) {
      return {
        xlsxBytes: workbookToXlsxBytes(createBlankWorkbook('Page 1')),
        rowCount: 0,
        pageCount: 0,
      };
    }

    wb.activeSheetId = wb.sheets[0].id;
    const xlsxBytes = workbookToXlsxBytes(wb);
    return {xlsxBytes, rowCount: totalRows, pageCount: doc.numPages};
  } finally {
    await task.destroy();
  }
}

/**
 * Best-effort PDF -> Slides (.pptx): converts each PDF page into a slide containing
 * extracted title/body text (and optionally a rendered page image when running in browser).
 */
export async function pdfToSlidesDeckAndPptx(
  pdfBytes: Uint8Array,
  title = 'PDF Presentation',
  options?: {includePageImages?: boolean; maxPages?: number},
): Promise<{pptxBytes: Uint8Array; slideCount: number}> {
  const task = openPdfJsTask(pdfBytes);
  try {
    const doc = await task.promise;
    const theme = getSlideTheme('executive-slate');
    const limit = Math.min(doc.numPages, options?.maxPages ?? 40);
    const slides: SlideItem[] = [];

    for (let p = 1; p <= limit; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const lines = groupRunsIntoTextLines(extractRawTextRuns(tc.items));
      const slideTitle = lines[0]?.text.slice(0, 90) || `${title} — Page ${p}`;
      const bodyLines = lines.slice(1, 14).map((l) => l.text);

      let pageImgDataUrl: string | undefined;
      if (options?.includePageImages && typeof document !== 'undefined') {
        try {
          const vp = page.getViewport({scale: 1.25});
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.floor(vp.width));
          canvas.height = Math.max(1, Math.floor(vp.height));
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({canvasContext: ctx, viewport: vp, canvas}).promise;
            pageImgDataUrl = canvas.toDataURL('image/jpeg', 0.82);
          }
        } catch {
          pageImgDataUrl = undefined;
        }
      }

      if (pageImgDataUrl) {
        const slide = createSlideFromLayout('blank', theme, {
          notes: [slideTitle, ...bodyLines].join('\n'),
        });
        slide.elements = [
          {
            id: createSlideUid('img'),
            type: 'image',
            x: 56,
            y: 24,
            width: 848,
            height: 492,
            rotation: 0,
            src: pageImgDataUrl,
            alt: `Page ${p}`,
          },
        ];
        slides.push(slide);
      } else {
        slides.push(
          createSlideFromLayout('title-content', theme, {
            title: slideTitle,
            body: bodyLines.join('\n') || `Converted from Page ${p} of ${title}`,
            notes: `Source: Page ${p} of ${title}`,
          }),
        );
      }
    }

    const deck = createBlankDeck(title, 'executive-slate');
    if (slides.length > 0) {
      deck.slides = slides;
      deck.activeSlideId = slides[0].id;
    }
    const pptxBytes = await deckToPptxBytes(deck);
    return {pptxBytes, slideCount: deck.slides.length};
  } finally {
    await task.destroy();
  }
}

/* -------------------------------------------------------------------------- */
/* 4. Embedded File Attachments (List, Add, Extract, Remove)                  */
/* -------------------------------------------------------------------------- */

export interface PdfAttachmentInfo {
  name: string;
  description?: string;
  mimeType?: string;
  size: number;
  data: Uint8Array;
}

function collectNameTreeEntries(
  node: PDFDict,
  out: Array<{key: string; fileSpec: PDFDict}>,
): void {
  const namesArr = node.lookup(PDFName.of('Names'));
  if (namesArr instanceof PDFArray) {
    for (let i = 0; i + 1 < namesArr.size(); i += 2) {
      const key = decodePdfStr(namesArr.lookup(i));
      const val = namesArr.lookup(i + 1);
      if (val instanceof PDFDict) {
        out.push({key, fileSpec: val});
      }
    }
  }
  const kidsArr = node.lookup(PDFName.of('Kids'));
  if (kidsArr instanceof PDFArray) {
    for (let i = 0; i < kidsArr.size(); i++) {
      const kid = kidsArr.lookup(i);
      if (kid instanceof PDFDict) {
        collectNameTreeEntries(kid, out);
      }
    }
  }
}

export async function listPdfAttachments(pdfBytes: Uint8Array): Promise<PdfAttachmentInfo[]> {
  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  const namesDict = doc.catalog.lookup(PDFName.of('Names'));
  if (!(namesDict instanceof PDFDict)) return [];
  const embeddedFiles = namesDict.lookup(PDFName.of('EmbeddedFiles'));
  if (!(embeddedFiles instanceof PDFDict)) return [];

  const rawEntries: Array<{key: string; fileSpec: PDFDict}> = [];
  collectNameTreeEntries(embeddedFiles, rawEntries);

  const result: PdfAttachmentInfo[] = [];
  for (const {key, fileSpec} of rawEntries) {
    const fileName =
      decodePdfStr(fileSpec.lookup(PDFName.of('UF'))) ||
      decodePdfStr(fileSpec.lookup(PDFName.of('F'))) ||
      key ||
      'attachment.bin';
    const description = decodePdfStr(fileSpec.lookup(PDFName.of('Desc'))) || undefined;
    const efDict = fileSpec.lookup(PDFName.of('EF'));
    if (!(efDict instanceof PDFDict)) continue;

    const stream =
      efDict.lookup(PDFName.of('UF')) ?? efDict.lookup(PDFName.of('F'));
    if (!(stream instanceof PDFStream)) continue;

    let data: Uint8Array;
    try {
      // PDFRawStream / PDFStream contents
      const rawContents = stream.getContents();
      const filter = stream.dict.lookup(PDFName.of('Filter'));
      const isFlate =
        (filter instanceof PDFName && filter.asString() === '/FlateDecode') ||
        (filter instanceof PDFArray &&
          filter.size() > 0 &&
          filter.lookup(0) instanceof PDFName &&
          (filter.lookup(0) as PDFName).asString() === '/FlateDecode');
      if (isFlate && typeof DecompressionStream !== 'undefined') {
        const ds = new DecompressionStream('deflate');
        const writer = ds.writable.getWriter();
        void writer.write(new Uint8Array(rawContents));
        void writer.close();
        const buf = await new Response(ds.readable).arrayBuffer();
        data = new Uint8Array(buf);
      } else {
        data = new Uint8Array(rawContents);
      }
    } catch {
      data = new Uint8Array(stream.getContents());
    }

    const subtype = decodePdfStr(stream.dict.lookup(PDFName.of('Subtype')));
    const mimeType = subtype ? subtype.replace(/#2F/gi, '/') : 'application/octet-stream';

    result.push({
      name: fileName,
      description,
      mimeType,
      size: data.byteLength,
      data,
    });
  }

  return result;
}

export async function addPdfAttachment(
  pdfBytes: Uint8Array,
  fileName: string,
  fileBytes: Uint8Array,
  options?: {mimeType?: string; description?: string},
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  await doc.attach(fileBytes, fileName, {
    mimeType: options?.mimeType || 'application/octet-stream',
    description: options?.description || `Attached via eSZ OFFICE`,
    creationDate: new Date(),
    modificationDate: new Date(),
  });
  return doc.save();
}

export async function removePdfAttachment(
  pdfBytes: Uint8Array,
  fileName: string,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  const namesDict = doc.catalog.lookup(PDFName.of('Names'));
  if (!(namesDict instanceof PDFDict)) return pdfBytes;
  const embeddedFiles = namesDict.lookup(PDFName.of('EmbeddedFiles'));
  if (!(embeddedFiles instanceof PDFDict)) return pdfBytes;

  const stripFromNode = (node: PDFDict) => {
    const namesArr = node.lookup(PDFName.of('Names'));
    if (namesArr instanceof PDFArray) {
      for (let i = namesArr.size() - 2; i >= 0; i -= 2) {
        const key = decodePdfStr(namesArr.lookup(i));
        const val = namesArr.lookup(i + 1);
        const uf = val instanceof PDFDict ? decodePdfStr(val.lookup(PDFName.of('UF'))) : '';
        const f = val instanceof PDFDict ? decodePdfStr(val.lookup(PDFName.of('F'))) : '';
        if (key === fileName || uf === fileName || f === fileName) {
          namesArr.remove(i + 1);
          namesArr.remove(i);
        }
      }
    }
    const kidsArr = node.lookup(PDFName.of('Kids'));
    if (kidsArr instanceof PDFArray) {
      for (let i = 0; i < kidsArr.size(); i++) {
        const kid = kidsArr.lookup(i);
        if (kid instanceof PDFDict) stripFromNode(kid);
      }
    }
  };

  stripFromNode(embeddedFiles);
  return doc.save();
}

/* -------------------------------------------------------------------------- */
/* 5. Layers / Optional Content Groups (OCG)                                  */
/* -------------------------------------------------------------------------- */

export interface PdfLayerInfo {
  id: string;
  name: string;
  visible: boolean;
}

export async function extractPdfLayers(pdfBytes: Uint8Array): Promise<PdfLayerInfo[]> {
  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  const ocProps = doc.catalog.lookup(PDFName.of('OCProperties'));
  if (!(ocProps instanceof PDFDict)) return [];

  const ocgs = ocProps.lookup(PDFName.of('OCGs'));
  if (!(ocgs instanceof PDFArray)) return [];

  const offSet = new Set<string>();
  const defaultDict = ocProps.lookup(PDFName.of('D'));
  if (defaultDict instanceof PDFDict) {
    const offArr = defaultDict.lookup(PDFName.of('OFF'));
    if (offArr instanceof PDFArray) {
      for (let i = 0; i < offArr.size(); i++) {
        const ref = offArr.get(i);
        if (ref instanceof PDFRef) offSet.add(ref.toString());
      }
    }
  }

  const layers: PdfLayerInfo[] = [];
  for (let i = 0; i < ocgs.size(); i++) {
    const rawRef = ocgs.get(i);
    const dict = ocgs.lookup(i);
    if (!(dict instanceof PDFDict)) continue;
    const id = rawRef instanceof PDFRef ? rawRef.toString() : `ocg_${i}`;
    const name = decodePdfStr(dict.lookup(PDFName.of('Name'))) || `Layer ${i + 1}`;
    layers.push({
      id,
      name,
      visible: !offSet.has(id),
    });
  }
  return layers;
}

export async function setPdfLayerVisibility(
  pdfBytes: Uint8Array,
  visibilityById: Record<string, boolean>,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  const ocProps = doc.catalog.lookup(PDFName.of('OCProperties'));
  if (!(ocProps instanceof PDFDict)) return pdfBytes;

  const ocgs = ocProps.lookup(PDFName.of('OCGs'));
  if (!(ocgs instanceof PDFArray)) return pdfBytes;

  let defaultDict = ocProps.lookup(PDFName.of('D'));
  if (!(defaultDict instanceof PDFDict)) {
    defaultDict = doc.context.obj({BaseState: PDFName.of('ON')});
    ocProps.set(PDFName.of('D'), defaultDict);
  }

  const onRefs: PDFRef[] = [];
  const offRefs: PDFRef[] = [];
  for (let i = 0; i < ocgs.size(); i++) {
    const rawRef = ocgs.get(i);
    if (!(rawRef instanceof PDFRef)) continue;
    const id = rawRef.toString();
    const visible = visibilityById[id] ?? true;
    if (visible) onRefs.push(rawRef);
    else offRefs.push(rawRef);
  }

  (defaultDict as PDFDict).set(PDFName.of('ON'), doc.context.obj(onRefs));
  (defaultDict as PDFDict).set(PDFName.of('OFF'), doc.context.obj(offRefs));

  return doc.save();
}

/* -------------------------------------------------------------------------- */
/* 6. PDF/A-Style Archival Check (Report Only) & Accessibility Checker        */
/* -------------------------------------------------------------------------- */

export type PdfAuditStatus = 'pass' | 'warn' | 'fail';

export interface PdfAuditCheckItem {
  id: string;
  category: 'pdfa' | 'accessibility';
  label: string;
  status: PdfAuditStatus;
  detail: string;
}

export interface PdfAuditReport {
  title: string;
  language: string;
  displayDocTitle: boolean;
  isTagged: boolean;
  pageCount: number;
  pdfaChecks: PdfAuditCheckItem[];
  accessibilityChecks: PdfAuditCheckItem[];
  pdfaSummary: {pass: number; warn: number; fail: number};
  accessibilitySummary: {pass: number; warn: number; fail: number};
}

function summarizeChecks(items: PdfAuditCheckItem[]) {
  return {
    pass: items.filter((i) => i.status === 'pass').length,
    warn: items.filter((i) => i.status === 'warn').length,
    fail: items.filter((i) => i.status === 'fail').length,
  };
}

export async function runPdfArchivalAndAccessibilityCheck(
  pdfBytes: Uint8Array,
): Promise<PdfAuditReport> {
  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  const catalog = doc.catalog;
  const pages = doc.getPages();

  const title = doc.getTitle() ?? '';
  const language = decodePdfStr(catalog.lookup(PDFName.of('Lang')));
  const viewerPrefs = catalog.lookup(PDFName.of('ViewerPreferences'));
  const displayDocTitle =
    viewerPrefs instanceof PDFDict &&
    viewerPrefs.lookup(PDFName.of('DisplayDocTitle')) === PDFBool.True;

  const markInfo = catalog.lookup(PDFName.of('MarkInfo'));
  const isMarked =
    markInfo instanceof PDFDict &&
    markInfo.lookup(PDFName.of('Marked')) === PDFBool.True;
  const structTreeRoot = catalog.lookup(PDFName.of('StructTreeRoot'));
  const isTagged = Boolean(structTreeRoot instanceof PDFDict) && isMarked;

  const hasMetadataStream = Boolean(catalog.lookup(PDFName.of('Metadata')));
  const outputIntents = catalog.lookup(PDFName.of('OutputIntents'));
  const hasOutputIntent = outputIntents instanceof PDFArray && outputIntents.size() > 0;
  const isEncrypted = doc.isEncrypted;

  // Scan catalog /Names for JavaScript and inspect pages for fonts & images
  const namesDict = catalog.lookup(PDFName.of('Names'));
  const hasJsNames = namesDict instanceof PDFDict && Boolean(namesDict.lookup(PDFName.of('JavaScript')));
  const hasOpenActionJs = (() => {
    const oa = catalog.lookup(PDFName.of('OpenAction'));
    return oa instanceof PDFDict && decodePdfStr(oa.lookup(PDFName.of('S'))) === 'JavaScript';
  })();
  const hasJavaScript = hasJsNames || hasOpenActionJs;

  let unembeddedStandardFonts = 0;
  let imageXObjectCount = 0;
  for (const page of pages) {
    const res = page.node.lookup(PDFName.of('Resources'));
    if (!(res instanceof PDFDict)) continue;
    const fonts = res.lookup(PDFName.of('Font'));
    if (fonts instanceof PDFDict) {
      for (const [, val] of fonts.entries()) {
        const fontDict = doc.context.lookup(val);
        if (fontDict instanceof PDFDict) {
          const descriptor = fontDict.lookup(PDFName.of('FontDescriptor'));
          if (!(descriptor instanceof PDFDict)) {
            unembeddedStandardFonts++;
          } else {
            const hasStream =
              Boolean(descriptor.lookup(PDFName.of('FontFile'))) ||
              Boolean(descriptor.lookup(PDFName.of('FontFile2'))) ||
              Boolean(descriptor.lookup(PDFName.of('FontFile3')));
            if (!hasStream) unembeddedStandardFonts++;
          }
        }
      }
    }
    const xobjs = res.lookup(PDFName.of('XObject'));
    if (xobjs instanceof PDFDict) {
      for (const [, val] of xobjs.entries()) {
        const obj = doc.context.lookup(val);
        if (obj instanceof PDFStream) {
          const sub = obj.dict.lookup(PDFName.of('Subtype'));
          if (sub instanceof PDFName && sub.asString() === '/Image') {
            imageXObjectCount++;
          }
        }
      }
    }
  }

  // Check if any /Alt entries appear in the structure tree (best-effort)
  const rawTextSample = new TextDecoder('latin1').decode(pdfBytes);
  const hasAltTextTags = /\/Alt\s*\(/.test(rawTextSample);

  const pdfaChecks: PdfAuditCheckItem[] = [
    {
      id: 'pdfa-encryption',
      category: 'pdfa',
      label: 'No Encryption',
      status: isEncrypted ? 'fail' : 'pass',
      detail: isEncrypted
        ? 'PDF is encrypted. PDF/A requires unencrypted archival documents.'
        : 'Document is unencrypted (PDF/A compliant).',
    },
    {
      id: 'pdfa-xmp',
      category: 'pdfa',
      label: 'XMP Metadata Stream',
      status: hasMetadataStream ? 'pass' : 'warn',
      detail: hasMetadataStream
        ? 'Catalog contains an XMP /Metadata stream.'
        : 'Missing XMP /Metadata stream required by strict PDF/A-1b/2b profiles.',
    },
    {
      id: 'pdfa-output-intent',
      category: 'pdfa',
      label: 'Color Profile / OutputIntent',
      status: hasOutputIntent ? 'pass' : 'warn',
      detail: hasOutputIntent
        ? 'Catalog defines an ICC /OutputIntents profile.'
        : 'No /OutputIntents color profile found (recommended for PDF/A archival fidelity).',
    },
    {
      id: 'pdfa-js',
      category: 'pdfa',
      label: 'No Embedded JavaScript',
      status: hasJavaScript ? 'fail' : 'pass',
      detail: hasJavaScript
        ? 'JavaScript actions detected (prohibited by PDF/A).'
        : 'No catalog-level JavaScript actions detected.',
    },
    {
      id: 'pdfa-fonts',
      category: 'pdfa',
      label: 'Embedded Fonts',
      status: unembeddedStandardFonts === 0 ? 'pass' : 'warn',
      detail:
        unembeddedStandardFonts === 0
          ? 'All detected page fonts include embedded font descriptors.'
          : `${unembeddedStandardFonts} font reference(s) appear unembedded (e.g., Base-14 Helvetica/Times). PDF/A requires all fonts to be embedded.`,
    },
  ];

  const accessibilityChecks: PdfAuditCheckItem[] = [
    {
      id: 'a11y-title',
      category: 'accessibility',
      label: 'Document Title',
      status: title.trim() ? 'pass' : 'fail',
      detail: title.trim()
        ? `Title is set to "${title.trim()}".`
        : 'Missing document title. Screen readers announce the raw filename instead.',
    },
    {
      id: 'a11y-language',
      category: 'accessibility',
      label: 'Document Language (/Lang)',
      status: language.trim() ? 'pass' : 'fail',
      detail: language.trim()
        ? `Document language is set to "${language.trim()}".`
        : 'Missing /Lang tag on catalog (e.g. "en-US" or "ta-IN"). Required for screen-reader pronunciation.',
    },
    {
      id: 'a11y-display-title',
      category: 'accessibility',
      label: 'Display Document Title in Window',
      status: displayDocTitle ? 'pass' : 'warn',
      detail: displayDocTitle
        ? '/ViewerPreferences /DisplayDocTitle is enabled.'
        : 'Enable DisplayDocTitle so assistive tech prefers the document title over filename.',
    },
    {
      id: 'a11y-tagged',
      category: 'accessibility',
      label: 'Tagged PDF Structure Tree',
      status: isTagged ? 'pass' : 'warn',
      detail: isTagged
        ? 'Tagged PDF detected (/StructTreeRoot and /MarkInfo /Marked true).'
        : 'Document is not tagged (/StructTreeRoot missing). Reading order may rely on visual layout heuristics.',
    },
    {
      id: 'a11y-alt-text',
      category: 'accessibility',
      label: 'Image Alternative Text (/Alt)',
      status:
        imageXObjectCount === 0
          ? 'pass'
          : hasAltTextTags
            ? 'pass'
            : 'warn',
      detail:
        imageXObjectCount === 0
          ? 'No embedded raster image XObjects found on pages.'
          : hasAltTextTags
            ? `${imageXObjectCount} image(s) detected and /Alt text tags are present in the document.`
            : `${imageXObjectCount} image(s) found without detected /Alt text descriptions in structure tags.`,
    },
  ];

  return {
    title,
    language,
    displayDocTitle,
    isTagged,
    pageCount: pages.length,
    pdfaChecks,
    accessibilityChecks,
    pdfaSummary: summarizeChecks(pdfaChecks),
    accessibilitySummary: summarizeChecks(accessibilityChecks),
  };
}

/**
 * Applies accessibility metadata fixes directly to the PDF catalog (/Title, /Lang, /DisplayDocTitle).
 */
export async function applyPdfAccessibilityFixes(
  pdfBytes: Uint8Array,
  fixes: {title?: string; language?: string; displayDocTitle?: boolean},
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});

  if (fixes.title !== undefined) {
    doc.setTitle(fixes.title.trim());
  }
  if (fixes.language !== undefined) {
    const lang = fixes.language.trim();
    if (lang) {
      doc.catalog.set(PDFName.of('Lang'), PDFString.of(lang));
    } else {
      doc.catalog.delete(PDFName.of('Lang'));
    }
  }
  if (fixes.displayDocTitle !== undefined) {
    let vp = doc.catalog.lookup(PDFName.of('ViewerPreferences'));
    if (!(vp instanceof PDFDict)) {
      vp = doc.context.obj({});
      doc.catalog.set(PDFName.of('ViewerPreferences'), vp);
    }
    (vp as PDFDict).set(
      PDFName.of('DisplayDocTitle'),
      fixes.displayDocTitle ? PDFBool.True : PDFBool.False,
    );
  }

  return doc.save();
}
