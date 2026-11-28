/**
 * Lightweight Web Worker task registry & cancellable heavy-job runner for client-side jobs
 * (PDF rendering/merging/optimization, OCR via Tesseract.js, OOXML parsing, and ZIP/conversion tasks).
 *
 * Phase 5 Performance Contract:
 * - Any job taking longer than `showProgressAfterMs` (default 500ms) surfaces non-blocking progress + Cancel.
 * - Jobs receive an `AbortSignal` and `reportProgress(pct, detail)` callback.
 */
export interface WorkerTaskHandle {
  terminate: () => void;
}

export interface CancellableJobProgress {
  label: string;
  percent: number; // 0..100
  detail?: string;
  visible: boolean;
}

export interface CancellableJobOptions<T> {
  label: string;
  showProgressAfterMs?: number;
  controller?: AbortController;
  onProgress?: (state: CancellableJobProgress) => void;
  run: (ctx: {
    signal: AbortSignal;
    report: (percent: number, detail?: string) => void;
    throwIfAborted: () => void;
  }) => Promise<T>;
}

export class JobCancelledError extends Error {
  constructor(label: string) {
    super(`Cancelled ${label}`);
    this.name = 'JobCancelledError';
  }
}

export function isWebWorkerSupported(): boolean {
  return typeof Worker !== 'undefined';
}

export function spawnModuleWorker(workerFactory: () => Worker): Worker | null {
  if (!isWebWorkerSupported()) return null;
  try {
    return workerFactory();
  } catch {
    return null;
  }
}

/**
 * Runs a heavy async job with AbortSignal cancellation and delayed (>500ms) progress reporting
 * so quick operations never flash a spinner while longer operations always show Cancel + progress.
 */
export async function runCancellableJob<T>(options: CancellableJobOptions<T>): Promise<T> {
  const {label, showProgressAfterMs = 500, onProgress, run} = options;
  const controller = options.controller ?? new AbortController();
  const {signal} = controller;

  let visible = showProgressAfterMs <= 0;
  let lastPercent = 0;
  let lastDetail: string | undefined;

  const emit = () => {
    if (!onProgress) return;
    onProgress({
      label,
      percent: Math.max(0, Math.min(100, Math.round(lastPercent))),
      detail: lastDetail,
      visible,
    });
  };

  if (visible) emit();

  const timer =
    showProgressAfterMs > 0
      ? setTimeout(() => {
          if (!signal.aborted) {
            visible = true;
            emit();
          }
        }, showProgressAfterMs)
      : null;

  const throwIfAborted = () => {
    if (signal.aborted) {
      throw new JobCancelledError(label);
    }
  };

  const report = (percent: number, detail?: string) => {
    lastPercent = percent;
    lastDetail = detail;
    if (visible) emit();
  };

  try {
    throwIfAborted();
    const result = await run({signal, report, throwIfAborted});
    throwIfAborted();
    return result;
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (onProgress) {
      onProgress({label, percent: 100, detail: lastDetail, visible: false});
    }
  }
}

/**
 * Yields a frame back to the browser event loop during chunky CPU loops so Cancel buttons
 * and scrolling remain responsive.
 */
export function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
