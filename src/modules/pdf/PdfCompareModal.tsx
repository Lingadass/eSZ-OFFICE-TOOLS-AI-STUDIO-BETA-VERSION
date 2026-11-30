import React, {useEffect, useRef, useState} from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  FileDiff,
  FileText,
  Layers,
  Upload,
  X,
} from 'lucide-react';
import type {OfficeFileRecord} from '../../core/types';
import {loadFileBlob} from '../../core/storage/fileRepository';
import {JobCancelledError} from '../../core/workers/workerPool';
import {ensurePdfJsWorker, ensureValidPdfBytes} from './pdfEngine';
import {
  comparePdfDocuments,
  computeVisualDiffRgba,
  type PdfCompareReport,
} from './pdfCompare';
import {releaseCanvas} from './pdfPhase04Shared';
import {usePdfModalA11y} from './usePdfModalA11y';

interface PdfCompareModalProps {
  open: boolean;
  onClose: () => void;
  fileName: string;
  pdfBytes: Uint8Array;
  vaultPdfFiles: OfficeFileRecord[];
  onToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export const PdfCompareModal: React.FC<PdfCompareModalProps> = ({
  open,
  onClose,
  fileName,
  pdfBytes,
  vaultPdfFiles,
  onToast,
}) => {
  const [secondName, setSecondName] = useState<string>('');
  const [secondBytes, setSecondBytes] = useState<Uint8Array | null>(null);
  const [selectedVaultId, setSelectedVaultId] = useState<string>('');
  const [viewTab, setViewTab] = useState<'visual' | 'text'>('visual');
  const [visualMode, setVisualMode] = useState<'overlay' | 'side-by-side'>('overlay');
  const [threshold, setThreshold] = useState<number>(24);
  const [pageNum, setPageNum] = useState<number>(1);
  const [loadingCompare, setLoadingCompare] = useState(false);
  const [report, setReport] = useState<PdfCompareReport | null>(null);
  const [diffPercent, setDiffPercent] = useState<number | null>(null);
  const [visualRendering, setVisualRendering] = useState(false);

  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasARef = useRef<HTMLCanvasElement | null>(null);
  const canvasBRef = useRef<HTMLCanvasElement | null>(null);

  usePdfModalA11y({open, busy: false, onClose});

  useEffect(() => {
    if (!open) {
      setReport(null);
      setDiffPercent(null);
      releaseCanvas(overlayCanvasRef.current);
      releaseCanvas(canvasARef.current);
      releaseCanvas(canvasBRef.current);
    }
  }, [open]);

  // Run text comparison whenever secondBytes changes
  useEffect(() => {
    if (!open || !secondBytes) return;
    const controller = new AbortController();
    setLoadingCompare(true);
    setPageNum(1);
    comparePdfDocuments(pdfBytes, secondBytes, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setReport(res);
          if (res.changedPages.length > 0) {
            setPageNum(res.changedPages[0]);
          }
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted && !(err instanceof JobCancelledError)) {
          onToast(err instanceof Error ? err.message : 'PDF comparison failed.', 'error');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingCompare(false);
      });

    return () => {
      controller.abort();
    };
  }, [open, pdfBytes, secondBytes, onToast]);

  // Render visual diff or side-by-side canvases for the selected page
  useEffect(() => {
    if (!open || !secondBytes || viewTab !== 'visual') return;
    let cancelled = false;
    ensurePdfJsWorker();
    const taskA = pdfjsLib.getDocument({data: new Uint8Array(pdfBytes)});
    const taskB = pdfjsLib.getDocument({data: new Uint8Array(secondBytes)});

    const run = async () => {
      setVisualRendering(true);
      try {
        const [docA, docB] = await Promise.all([taskA.promise, taskB.promise]);
        if (cancelled) return;

        const renderPageOffscreen = async (
          doc: pdfjsLib.PDFDocumentProxy,
          p: number,
        ): Promise<HTMLCanvasElement> => {
          const canvas = document.createElement('canvas');
          if (p > doc.numPages) {
            canvas.width = 595;
            canvas.height = 842;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.fillStyle = '#FFFFFF';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
            }
            return canvas;
          }
          const page = await doc.getPage(p);
          try {
            const vp1 = page.getViewport({scale: 1});
            const scale = Math.min(1.25, 860 / Math.max(1, vp1.width));
            const vp = page.getViewport({scale});
            canvas.width = Math.max(1, Math.floor(vp.width));
            canvas.height = Math.max(1, Math.floor(vp.height));
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.fillStyle = '#FFFFFF';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              await page.render({canvasContext: ctx, viewport: vp, canvas}).promise;
            }
          } finally {
            page.cleanup();
          }
          return canvas;
        };

        let offA: HTMLCanvasElement | null = null;
        let offB: HTMLCanvasElement | null = null;
        let normA: HTMLCanvasElement | null = null;
        let normB: HTMLCanvasElement | null = null;
        try {
          [offA, offB] = await Promise.all([
            renderPageOffscreen(docA, pageNum),
            renderPageOffscreen(docB, pageNum),
          ]);
          if (cancelled) return;

          const targetW = Math.max(offA.width, offB.width);
          const targetH = Math.max(offA.height, offB.height);

          normA = document.createElement('canvas');
          normA.width = targetW;
          normA.height = targetH;
          const ctxNormA = normA.getContext('2d');
          if (ctxNormA) {
            ctxNormA.fillStyle = '#FFFFFF';
            ctxNormA.fillRect(0, 0, targetW, targetH);
            ctxNormA.drawImage(offA, 0, 0);
          }

          normB = document.createElement('canvas');
          normB.width = targetW;
          normB.height = targetH;
          const ctxNormB = normB.getContext('2d');
          if (ctxNormB) {
            ctxNormB.fillStyle = '#FFFFFF';
            ctxNormB.fillRect(0, 0, targetW, targetH);
            ctxNormB.drawImage(offB, 0, 0);
          }

          if (visualMode === 'overlay' && overlayCanvasRef.current && ctxNormA && ctxNormB) {
            const outCanvas = overlayCanvasRef.current;
            outCanvas.width = targetW;
            outCanvas.height = targetH;
            const outCtx = outCanvas.getContext('2d');
            if (outCtx) {
              const imgA = ctxNormA.getImageData(0, 0, targetW, targetH);
              const imgB = ctxNormB.getImageData(0, 0, targetW, targetH);
              const outImg = outCtx.createImageData(targetW, targetH);
              const stats = computeVisualDiffRgba(imgA.data, imgB.data, outImg.data, threshold);
              outCtx.putImageData(outImg, 0, 0);
              if (!cancelled) setDiffPercent(stats.diffPercent);
            }
          } else if (visualMode === 'side-by-side') {
            if (canvasARef.current) {
              canvasARef.current.width = offA.width;
              canvasARef.current.height = offA.height;
              canvasARef.current.getContext('2d')?.drawImage(offA, 0, 0);
            }
            if (canvasBRef.current) {
              canvasBRef.current.width = offB.width;
              canvasBRef.current.height = offB.height;
              canvasBRef.current.getContext('2d')?.drawImage(offB, 0, 0);
            }
          }
        } finally {
          releaseCanvas(offA);
          releaseCanvas(offB);
          releaseCanvas(normA);
          releaseCanvas(normB);
        }
      } catch {
        // Non-fatal visual render cancellation
      } finally {
        if (!cancelled) setVisualRendering(false);
      }
    };

    void run();

    return () => {
      cancelled = true;
      void Promise.allSettled([taskA.destroy(), taskB.destroy()]);
    };
  }, [open, pdfBytes, secondBytes, viewTab, visualMode, pageNum, threshold]);

  if (!open) return null;

  const handleLoadVaultFile = async (fileId: string) => {
    setSelectedVaultId(fileId);
    if (!fileId) return;
    const target = vaultPdfFiles.find((f) => f.id === fileId);
    if (!target) return;
    try {
      const blob = await loadFileBlob(fileId);
      if (!blob) {
        onToast('Could not read selected vault file.', 'error');
        return;
      }
      const valid = await ensureValidPdfBytes(blob, target.name);
      setSecondBytes(valid);
      setSecondName(target.name);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load PDF from vault.', 'error');
    }
  };

  const handleUploadSecond = async (file: File | undefined) => {
    if (!file) return;
    try {
      const valid = await ensureValidPdfBytes(file, file.name);
      setSelectedVaultId('');
      setSecondBytes(valid);
      setSecondName(file.name);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Invalid PDF file selected.', 'error');
    }
  };

  const maxPages = report ? Math.max(report.pageCountA, report.pageCountB, 1) : 1;
  const activePageDiff = report?.pages.find((p) => p.pageNumber === pageNum) ?? null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Compare two PDFs"
      data-testid="pdf-compare-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-5"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <FileDiff className="h-5 w-5 text-blue-700 dark:text-blue-400" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Compare Two PDFs
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Base (A): <span className="font-semibold text-slate-700 dark:text-slate-200">{fileName}</span>
                {secondName ? (
                  <>
                    {' '}vs Revised (B):{' '}
                    <span className="font-semibold text-blue-700 dark:text-blue-300">{secondName}</span>
                  </>
                ) : null}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Compare PDFs modal"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Picker Bar */}
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-slate-950">
          <div className="flex flex-1 flex-wrap items-center gap-2">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Compare against (PDF B):
            </label>
            <select
              aria-label="Choose comparison PDF from vault"
              value={selectedVaultId}
              onChange={(e) => void handleLoadVaultFile(e.target.value)}
              className="h-9 min-w-[200px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="">Select PDF from File Vault…</option>
              {vaultPdfFiles.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>

            <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800">
              <Upload className="h-3.5 w-3.5 text-blue-600" />
              Upload PDF B
              <input
                type="file"
                accept=".pdf,application/pdf"
                className="hidden"
                onChange={(e) => void handleUploadSecond(e.target.files?.[0])}
              />
            </label>
          </div>

          {secondBytes && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setViewTab('visual')}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold ${
                  viewTab === 'visual'
                    ? 'bg-blue-700 text-white'
                    : 'border border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                Visual Diff
              </button>
              <button
                type="button"
                onClick={() => setViewTab('text')}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold ${
                  viewTab === 'text'
                    ? 'bg-blue-700 text-white'
                    : 'border border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                }`}
              >
                <FileText className="h-3.5 w-3.5" />
                Text Diff Report
              </button>
            </div>
          )}
        </div>

        {/* Summary & Page Controls */}
        {secondBytes && report && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-5 py-2 text-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                +{report.totalAdded} added
              </span>
              <span className="rounded-md bg-rose-50 px-2 py-0.5 font-semibold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                -{report.totalRemoved} removed
              </span>
              <span className="text-slate-600 dark:text-slate-400">
                {report.changedPages.length === 0
                  ? 'No text differences detected'
                  : `${report.changedPages.length} page${report.changedPages.length === 1 ? '' : 's'} differ`}
              </span>
              {viewTab === 'visual' && visualMode === 'overlay' && diffPercent !== null && (
                <span className="rounded-md bg-blue-50 px-2 py-0.5 font-semibold text-blue-700 tabular-nums dark:bg-blue-950/60 dark:text-blue-300">
                  {diffPercent}% pixel delta
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {viewTab === 'visual' && (
                <>
                  <div className="inline-flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-700">
                    <button
                      type="button"
                      onClick={() => setVisualMode('overlay')}
                      className={`rounded-md px-2 py-1 text-[11px] font-semibold ${
                        visualMode === 'overlay'
                          ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Diff Overlay
                    </button>
                    <button
                      type="button"
                      onClick={() => setVisualMode('side-by-side')}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold ${
                        visualMode === 'side-by-side'
                          ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <Columns2 className="h-3 w-3" />
                      Side-by-Side
                    </button>
                  </div>
                  {visualMode === 'overlay' && (
                    <label className="hidden items-center gap-1.5 text-[11px] text-slate-600 sm:inline-flex dark:text-slate-400">
                      Sensitivity
                      <input
                        type="range"
                        min={8}
                        max={64}
                        value={threshold}
                        onChange={(e) => setThreshold(Number(e.target.value))}
                        className="w-20 accent-blue-600"
                      />
                    </label>
                  )}
                </>
              )}

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={pageNum <= 1}
                  onClick={() => setPageNum((p) => Math.max(1, p - 1))}
                  aria-label="Previous comparison page"
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="px-1.5 font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                  Page {pageNum} / {maxPages}
                </span>
                <button
                  type="button"
                  disabled={pageNum >= maxPages}
                  onClick={() => setPageNum((p) => Math.min(maxPages, p + 1))}
                  aria-label="Next comparison page"
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto bg-slate-100/70 p-4 dark:bg-slate-950/70">
          {!secondBytes ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center dark:border-slate-700 dark:bg-slate-900">
              <FileDiff className="mb-3 h-9 w-9 text-blue-600 dark:text-blue-400" />
              <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Choose a second PDF to inspect visual & text differences
              </p>
              <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
                Select another PDF from your File Vault above or upload one from your device. Everything runs locally on your machine.
              </p>
            </div>
          ) : loadingCompare ? (
            <div className="py-12 text-center text-xs font-medium text-slate-500">
              Analyzing pages and building text diff report…
            </div>
          ) : viewTab === 'visual' ? (
            <div className="space-y-3">
              {visualMode === 'overlay' ? (
                <div className="flex flex-col items-center gap-2">
                  <div className="flex flex-wrap items-center gap-4 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="inline-block h-2.5 w-2.5 rounded-xs bg-rose-600" />
                      Removed from A
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="inline-block h-2.5 w-2.5 rounded-xs bg-blue-600" />
                      Added in B
                    </span>
                    {visualRendering && <span className="text-blue-600">Rendering overlay…</span>}
                  </div>
                  <div className="overflow-auto rounded-xl border border-slate-200 bg-white p-2 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <canvas ref={overlayCanvasRef} className="max-h-[58vh] w-auto max-w-full" />
                  </div>
                </div>
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="flex flex-col items-center rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                    <span className="mb-2 text-xs font-bold text-slate-700 dark:text-slate-200">
                      Base (A): {fileName}
                    </span>
                    <canvas ref={canvasARef} className="max-h-[56vh] w-auto max-w-full border border-slate-100" />
                  </div>
                  <div className="flex flex-col items-center rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                    <span className="mb-2 text-xs font-bold text-blue-700 dark:text-blue-300">
                      Revised (B): {secondName}
                    </span>
                    <canvas ref={canvasBRef} className="max-h-[56vh] w-auto max-w-full border border-slate-100" />
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {report && report.pages.length > 1 && (
                <div className="flex flex-wrap gap-1.5">
                  {report.pages.map((p) => (
                    <button
                      key={p.pageNumber}
                      type="button"
                      onClick={() => setPageNum(p.pageNumber)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                        pageNum === p.pageNumber
                          ? 'border-blue-600 bg-blue-700 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                      }`}
                    >
                      P.{p.pageNumber}
                      {p.hasChanges && (
                        <span
                          className={`inline-block h-1.5 w-1.5 rounded-full ${
                            pageNum === p.pageNumber ? 'bg-amber-300' : 'bg-rose-500'
                          }`}
                        />
                      )}
                    </button>
                  ))}
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-white p-4 font-mono text-xs dark:border-slate-800 dark:bg-slate-900">
                {!activePageDiff || activePageDiff.lines.length === 0 ? (
                  <p className="text-slate-500">No selectable text found on page {pageNum}.</p>
                ) : (
                  <div className="space-y-1">
                    {activePageDiff.lines.map((line, idx) => (
                      <div
                        key={idx}
                        className={`rounded px-2 py-1 leading-relaxed ${
                          line.kind === 'added'
                            ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200'
                            : line.kind === 'removed'
                              ? 'bg-rose-50 text-rose-900 line-through dark:bg-rose-950/50 dark:text-rose-200'
                              : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <span className="mr-2 select-none font-bold opacity-70">
                          {line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' '}
                        </span>
                        {line.text}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
