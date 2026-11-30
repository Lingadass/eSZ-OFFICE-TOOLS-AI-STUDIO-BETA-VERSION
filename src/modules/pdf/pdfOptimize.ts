import * as pdfjsLib from 'pdfjs-dist';
import {PDFDict, PDFDocument, PDFName} from 'pdf-lib';
import {JobCancelledError, yieldToMainThread} from '../../core/workers/workerPool';
import {
  compressPdfWithQpdf,
  ensurePdfJsWorker,
  linearizePdfWithQpdf,
} from './pdfEngine';
import {releaseCanvas, throwIfSignalAborted} from './pdfPhase04Shared';

/* -------------------------------------------------------------------------- */
/* Optimize Presets (Web / Print / Smallest)                                  */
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
  signal?: AbortSignal,
): Promise<PdfOptimizeResult> {
  throwIfSignalAborted(signal, 'PDF optimization');
  const originalSize = pdfBytes.byteLength;
  let workingBytes = new Uint8Array(pdfBytes);

  if (options.downsampleImages && typeof document !== 'undefined') {
    ensurePdfJsWorker();
    const task = pdfjsLib.getDocument({data: new Uint8Array(workingBytes)});
    try {
      const pdfJsDoc = await task.promise;
      const outDoc = await PDFDocument.create();
      const scale = Math.max(0.75, Math.min(2.5, options.targetDpi / 72));
      for (let p = 1; p <= pdfJsDoc.numPages; p++) {
        throwIfSignalAborted(signal, 'PDF optimization');
        const page = await pdfJsDoc.getPage(p);
        let canvas: HTMLCanvasElement | null = null;
        try {
          const vp1 = page.getViewport({scale: 1});
          const vp = page.getViewport({scale});
          canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.floor(vp.width));
          canvas.height = Math.max(1, Math.floor(vp.height));
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({canvasContext: ctx, viewport: vp, canvas}).promise;
          throwIfSignalAborted(signal, 'PDF optimization');
          const blob = await new Promise<Blob | null>((res) =>
            canvas?.toBlob(
              (b) => res(b),
              'image/jpeg',
              Math.max(0.3, Math.min(0.95, options.jpegQuality)),
            ),
          );
          if (!blob) continue;
          const jpgBytes = new Uint8Array(await blob.arrayBuffer());
          const embedded = await outDoc.embedJpg(jpgBytes);
          const newPage = outDoc.addPage([vp1.width, vp1.height]);
          newPage.drawImage(embedded, {x: 0, y: 0, width: vp1.width, height: vp1.height});
        } finally {
          releaseCanvas(canvas);
          page.cleanup();
        }
        if (p < pdfJsDoc.numPages) await yieldToMainThread();
      }
      workingBytes = new Uint8Array(await outDoc.save({useObjectStreams: true}));
    } catch (err) {
      if (err instanceof JobCancelledError) throw err;
      // Fall back to lossless structural optimization
    } finally {
      await task.destroy();
    }
  }

  throwIfSignalAborted(signal, 'PDF optimization');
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

  if (typeof window !== 'undefined') {
    throwIfSignalAborted(signal, 'PDF optimization');
    try {
      const compressed = await compressPdfWithQpdf(candidate);
      if (compressed.byteLength > 0 && compressed.byteLength <= candidate.byteLength) {
        candidate = compressed;
      }
    } catch {
      // Non-fatal fallback to pdf-lib object stream output
    }
    if (options.linearize) {
      throwIfSignalAborted(signal, 'PDF optimization');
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
