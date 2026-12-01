import {PDF_VERIFY_MAX_THUMB_PX} from './pdfSaveGuard';
import type {
  PdfVerifyQpdfCheckResult,
  PdfVerifyRenderCheckResult,
} from './pdfSaveGuard';

function isAbortLikeError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {name?: string; message?: string};
  return e.name === 'AbortError' || e.message === 'VERIFICATION_TIMEOUT';
}

/**
 * Lazy-loaded pdf.js verifier: opens the PDF (with password if provided) and renders page 1
 * onto a small <=256px canvas/OffscreenCanvas to confirm it renders without throwing.
 */
export async function defaultRenderPageOneWithPdfJs(
  bytes: Uint8Array,
  password: string | undefined,
  signal: AbortSignal,
): Promise<PdfVerifyRenderCheckResult> {
  if (signal.aborted) {
    throw new Error('VERIFICATION_TIMEOUT');
  }

  const pdfjsLib = await import('pdfjs-dist');
  if (typeof window !== 'undefined' && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = '/workers/pdf.worker.min.mjs';
  }

  const task = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    password,
    useSystemFonts: true,
  });

  const onAbort = () => {
    void task.destroy().catch(() => undefined);
  };
  signal.addEventListener('abort', onAbort, {once: true});

  try {
    const doc = await task.promise;
    if (signal.aborted) throw new Error('VERIFICATION_TIMEOUT');

    const pageCount = doc.numPages;
    const page = await doc.getPage(1);
    let htmlCanvas: HTMLCanvasElement | null = null;
    try {
      const baseVp = page.getViewport({scale: 1});
      const maxDim = Math.max(baseVp.width || 1, baseVp.height || 1);
      const scale = Math.min(1, PDF_VERIFY_MAX_THUMB_PX / maxDim);
      const viewport = page.getViewport({scale: Math.max(0.05, scale)});
      const w = Math.max(1, Math.min(PDF_VERIFY_MAX_THUMB_PX, Math.round(viewport.width)));
      const h = Math.max(1, Math.min(PDF_VERIFY_MAX_THUMB_PX, Math.round(viewport.height)));

      let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
      let canvasForRender: HTMLCanvasElement | OffscreenCanvas | null = null;

      if (typeof OffscreenCanvas !== 'undefined') {
        const off = new OffscreenCanvas(w, h);
        ctx = off.getContext('2d');
        canvasForRender = off;
      } else if (typeof document !== 'undefined') {
        htmlCanvas = document.createElement('canvas');
        htmlCanvas.width = w;
        htmlCanvas.height = h;
        ctx = htmlCanvas.getContext('2d');
        canvasForRender = htmlCanvas;
      }

      if (!ctx || !canvasForRender) {
        return {ok: true, pageCount};
      }

      const renderTask = page.render({
        canvasContext: ctx as CanvasRenderingContext2D,
        viewport,
        canvas: htmlCanvas,
      });
      await renderTask.promise;

      let blank = true;
      try {
        const imgData = ctx.getImageData(0, 0, w, h).data;
        const step = Math.max(1, Math.floor((w * h) / 64));
        for (let p = 0; p < w * h; p += step) {
          const i = p * 4;
          const a = imgData[i + 3];
          if (a > 0 && (imgData[i] < 250 || imgData[i + 1] < 250 || imgData[i + 2] < 250)) {
            blank = false;
            break;
          }
        }
      } catch {
        blank = false;
      }

      return {ok: true, pageCount, blank};
    } finally {
      if (htmlCanvas) {
        htmlCanvas.width = 0;
        htmlCanvas.height = 0;
      }
      page.cleanup();
    }
  } catch (err) {
    if (signal.aborted || isAbortLikeError(err)) {
      throw new Error('VERIFICATION_TIMEOUT');
    }
    const msg = err instanceof Error ? err.message : 'pdf.js failed to render page 1.';
    return {ok: false, reason: `PDF render verification failed: ${msg}`};
  } finally {
    signal.removeEventListener('abort', onAbort);
    await task.destroy().catch(() => undefined);
  }
}

/**
 * Lazy-loaded qpdf-wasm `--check` verifier running in a Web Worker.
 */
export async function defaultRunQpdfCheck(
  bytes: Uint8Array,
  password: string | undefined,
  signal: AbortSignal,
): Promise<PdfVerifyQpdfCheckResult> {
  if (signal.aborted) {
    throw new Error('VERIFICATION_TIMEOUT');
  }
  const {createQpdf} = await import('@mssio/qpdf-wasm');
  const qpdf = await createQpdf({wasmUrl: '/wasm/qpdf.wasm', workers: 1});
  const onAbort = () => {
    try {
      qpdf.terminate();
    } catch {
      // ignore
    }
  };
  signal.addEventListener('abort', onAbort, {once: true});
  try {
    const args = ['--check'];
    if (password) {
      args.push(`--password=${password}`);
    }
    args.push('verify.pdf');
    const res = await qpdf.run(args, {files: {'verify.pdf': bytes.slice()}});
    if (res.exitCode === 0 || res.exitCode === 3) {
      return {ok: true};
    }
    return {
      ok: false,
      reason: `qpdf structural check failed (exit ${res.exitCode}): ${(res.stderr || res.stdout || 'malformed PDF').slice(0, 180)}`,
    };
  } catch (err) {
    if (signal.aborted || isAbortLikeError(err)) {
      throw new Error('VERIFICATION_TIMEOUT');
    }
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'qpdf verification failed.',
    };
  } finally {
    signal.removeEventListener('abort', onAbort);
    try {
      qpdf.terminate();
    } catch {
      // ignore
    }
  }
}
