import * as pdfjsLib from 'pdfjs-dist';
import {PDFHexString, PDFName, PDFString} from 'pdf-lib';
import {JobCancelledError} from '../../core/workers/workerPool';
import {ensurePdfJsWorker} from './pdfEngine';
import type {PdfRawTextRun} from './pdfTextEdit';

// Safe Promise.try polyfill for Node 22 / older runtimes used by pdfjs-dist v5
if (typeof (Promise as {try?: unknown}).try !== 'function') {
  (
    Promise as unknown as {
      try: <T>(fn: (...args: unknown[]) => T | PromiseLike<T>, ...args: unknown[]) => Promise<T>;
    }
  ).try = (fn, ...args) =>
    new Promise((resolve, reject) => {
      try {
        resolve(fn(...args));
      } catch (err) {
        reject(err);
      }
    });
}

// Safe ES2025 Uint8Array.prototype.toHex polyfill for Node 22 / older browsers used by pdfjs-dist v5
if (typeof (Uint8Array.prototype as {toHex?: () => string}).toHex !== 'function') {
  (Uint8Array.prototype as unknown as {toHex: (this: Uint8Array) => string}).toHex =
    function toHex(this: Uint8Array) {
      let out = '';
      for (let i = 0; i < this.length; i++) {
        out += this[i].toString(16).padStart(2, '0');
      }
      return out;
    };
}

export function throwIfSignalAborted(signal?: AbortSignal, label = 'PDF operation'): void {
  if (signal?.aborted) {
    throw new JobCancelledError(label);
  }
}

export function releaseCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // Ignore non-writable canvas in headless stubs
  }
}

export function openPdfJsTask(bytes: Uint8Array) {
  ensurePdfJsWorker();
  return pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    useWorkerFetch: false,
  });
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function decodePdfStr(obj: unknown): string {
  if (obj instanceof PDFString) return obj.decodeText();
  if (obj instanceof PDFHexString) return obj.decodeText();
  if (obj instanceof PDFName) return obj.decodeText();
  return '';
}

export function groupRunsIntoTextLines(
  runs: PdfRawTextRun[],
): Array<{text: string; fontSize: number; y: number}> {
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
        if (
          gap > Math.max(2, line.fontSize * 0.18) &&
          !out.endsWith(' ') &&
          !curr.str.startsWith(' ')
        ) {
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
