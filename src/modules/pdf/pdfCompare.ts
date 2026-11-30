import {yieldToMainThread} from '../../core/workers/workerPool';
import {extractRawTextRuns} from './pdfTextEdit';
import {
  groupRunsIntoTextLines,
  openPdfJsTask,
  throwIfSignalAborted,
} from './pdfPhase04Shared';

/* -------------------------------------------------------------------------- */
/* Compare Two PDFs (Text Diff + Visual Diff Kernel)                          */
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
 * Identical pixels become faint grayscale; differing pixels glow bright crimson (removed) or royal blue (added).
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
        outRgba[i] = 225;
        outRgba[i + 1] = 29;
        outRgba[i + 2] = 72;
        outRgba[i + 3] = 235;
      } else {
        outRgba[i] = 37;
        outRgba[i + 1] = 99;
        outRgba[i + 2] = 235;
        outRgba[i + 3] = 235;
      }
    } else {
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
  signal?: AbortSignal,
): Promise<PdfCompareReport> {
  throwIfSignalAborted(signal, 'PDF comparison');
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
      throwIfSignalAborted(signal, 'PDF comparison');
      let linesA: string[] = [];
      let linesB: string[] = [];

      if (p <= docA.numPages) {
        const pageA = await docA.getPage(p);
        try {
          const tcA = await pageA.getTextContent();
          linesA = groupRunsIntoTextLines(extractRawTextRuns(tcA.items)).map((l) => l.text);
        } finally {
          pageA.cleanup();
        }
      }
      if (p <= docB.numPages) {
        const pageB = await docB.getPage(p);
        try {
          const tcB = await pageB.getTextContent();
          linesB = groupRunsIntoTextLines(extractRawTextRuns(tcB.items)).map((l) => l.text);
        } finally {
          pageB.cleanup();
        }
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
      if (p < maxPages) await yieldToMainThread();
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
