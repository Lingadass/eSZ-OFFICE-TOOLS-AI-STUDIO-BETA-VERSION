import React, {useState} from 'react';
import {
  CheckCircle2,
  Combine,
  FileArchive,
  FileCheck2,
  Gauge,
  Stamp,
  X,
} from 'lucide-react';
import type {OfficeFileRecord} from '../../core/types';
import {loadFileBlob} from '../../core/storage/fileRepository';
import {saveBlobToDevice} from '../../core/file-io/fileSystemAccess';
import {formatBytes} from '../../core/storage/fileRules';
import {JobCancelledError, yieldToMainThread} from '../../core/workers/workerPool';
import {ensureValidPdfBytes} from './pdfEngine';
import {bakeAnnotationsAndOverlays, flattenPdfBytes, mergePdfBytes} from './pdfPure';
import {OPTIMIZE_PRESETS, optimizePdfBytes, type PdfOptimizePresetId} from './pdfOptimize';
import {pdfToTextAndMarkdown} from './pdfConverters';
import {throwIfSignalAborted} from './pdfPhase04Shared';
import {usePdfModalA11y} from './usePdfModalA11y';
import {verifyPdfBytes} from './pdfSaveGuard';

interface PdfBatchOperationsModalProps {
  open: boolean;
  onClose: () => void;
  selectedPdfs: OfficeFileRecord[];
  targetFolderId: string | null;
  onCreateVaultPdf: (name: string, bytes: Uint8Array, folderId: string | null) => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

type BatchAction = 'merge' | 'optimize' | 'watermark' | 'export-md' | 'flatten-scrub';

export const PdfBatchOperationsModal: React.FC<PdfBatchOperationsModalProps> = ({
  open,
  onClose,
  selectedPdfs,
  targetFolderId,
  onCreateVaultPdf,
  onToast,
}) => {
  const [action, setAction] = useState<BatchAction>('optimize');
  const [mergedName, setMergedName] = useState('Merged Bundle.pdf');
  const [optPreset, setOptPreset] = useState<PdfOptimizePresetId>('web');
  const [watermarkText, setWatermarkText] = useState('CONFIDENTIAL');
  const [addPageNumbers, setAddPageNumbers] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string>('');
  const [results, setResults] = useState<string[]>([]);

  const {beginCancellableJob, cancelActiveJob, finishCancellableJob} = usePdfModalA11y({
    open,
    busy,
    onClose,
    jobLabel: 'Batch PDF operation',
  });

  if (!open) return null;

  const verifyBatchOutput = async (
    bytes: Uint8Array,
    outName: string,
    allowPageCountChange: boolean,
    signal: AbortSignal,
  ) => {
    const check = await verifyPdfBytes(bytes, {
      allowPageCountChange,
      signal,
    });
    if (!check.ok) {
      throw new Error(
        `Verification failed for "${outName}": ${check.reason ?? 'Generated PDF was invalid.'}`,
      );
    }
  };

  const loadSelectedPdfBytes = async (rec: OfficeFileRecord): Promise<Uint8Array> => {
    const blob = await loadFileBlob(rec.id);
    if (!blob) throw new Error(`Could not read "${rec.name}" from local vault.`);
    return ensureValidPdfBytes(blob, rec.name);
  };

  const handleRunBatch = async () => {
    if (selectedPdfs.length === 0) return;
    setBusy(true);
    setResults([]);
    setProgress(`Starting batch operation on ${selectedPdfs.length} PDF(s)…`);
    const signal = beginCancellableJob();

    try {
      if (action === 'merge') {
        const buffers: Uint8Array[] = [];
        for (let i = 0; i < selectedPdfs.length; i++) {
          throwIfSignalAborted(signal, 'batch merge');
          setProgress(`Reading ${i + 1} of ${selectedPdfs.length}: ${selectedPdfs[i].name}`);
          buffers.push(await loadSelectedPdfBytes(selectedPdfs[i]));
          await yieldToMainThread();
        }
        throwIfSignalAborted(signal, 'batch merge');
        setProgress('Merging PDFs…');
        const merged = await mergePdfBytes(buffers);
        const outName = mergedName.trim().endsWith('.pdf')
          ? mergedName.trim()
          : `${mergedName.trim() || 'Merged Bundle'}.pdf`;
        await verifyBatchOutput(merged, outName, true, signal);
        await onCreateVaultPdf(outName, merged, targetFolderId);
        setResults([
          `Created "${outName}" (${formatBytes(merged.byteLength)}) from ${selectedPdfs.length} PDFs.`,
        ]);
        onToast(`Merged ${selectedPdfs.length} PDFs into "${outName}".`, 'success');
      } else if (action === 'optimize') {
        const presetCfg = OPTIMIZE_PRESETS[optPreset];
        const logs: string[] = [];
        let totalBefore = 0;
        let totalAfter = 0;
        for (let i = 0; i < selectedPdfs.length; i++) {
          throwIfSignalAborted(signal, 'batch optimize');
          const rec = selectedPdfs[i];
          setProgress(`Optimizing ${i + 1} of ${selectedPdfs.length}: ${rec.name}`);
          const bytes = await loadSelectedPdfBytes(rec);
          const res = await optimizePdfBytes(bytes, presetCfg, signal);
          totalBefore += res.originalSize;
          totalAfter += res.optimizedSize;
          const outName = `${rec.name.replace(/\.pdf$/i, '')} (${optPreset}-opt).pdf`;
          await verifyBatchOutput(res.bytes, outName, false, signal);
          await onCreateVaultPdf(outName, res.bytes, rec.folderId ?? targetFolderId);
          logs.push(
            `${outName}: ${formatBytes(res.originalSize)} → ${formatBytes(res.optimizedSize)} (${res.savedBytes >= 0 ? `-${res.savedPercent}%` : 'compact'})`,
          );
          await yieldToMainThread();
        }
        setResults(logs);
        onToast(
          `Optimized ${selectedPdfs.length} PDF(s): ${formatBytes(totalBefore)} → ${formatBytes(totalAfter)}.`,
          'success',
        );
      } else if (action === 'watermark') {
        const logs: string[] = [];
        for (let i = 0; i < selectedPdfs.length; i++) {
          throwIfSignalAborted(signal, 'batch watermark');
          const rec = selectedPdfs[i];
          setProgress(`Stamping ${i + 1} of ${selectedPdfs.length}: ${rec.name}`);
          const bytes = await loadSelectedPdfBytes(rec);
          const stamped = await bakeAnnotationsAndOverlays(bytes, [], {
            watermark: watermarkText.trim()
              ? {
                  enabled: true,
                  text: watermarkText.trim(),
                  opacity: 0.16,
                  fontSize: 42,
                  rotationDeg: -35,
                  color: '#475569',
                }
              : undefined,
            pageNumbers: addPageNumbers
              ? {
                  enabled: true,
                  position: 'bottom-center',
                  format: 'page-of-total',
                  startNumber: 1,
                }
              : undefined,
          });
          const outName = `${rec.name.replace(/\.pdf$/i, '')} (Stamped).pdf`;
          await verifyBatchOutput(stamped, outName, false, signal);
          await onCreateVaultPdf(outName, stamped, rec.folderId ?? targetFolderId);
          logs.push(`Created "${outName}" (${formatBytes(stamped.byteLength)})`);
          await yieldToMainThread();
        }
        setResults(logs);
        onToast(`Applied watermark/page numbers to ${selectedPdfs.length} PDF(s).`, 'success');
      } else if (action === 'export-md') {
        const {default: JSZip} = await import('jszip');
        const zip = new JSZip();
        const logs: string[] = [];
        for (let i = 0; i < selectedPdfs.length; i++) {
          throwIfSignalAborted(signal, 'batch Markdown export');
          const rec = selectedPdfs[i];
          setProgress(`Extracting Markdown ${i + 1} of ${selectedPdfs.length}: ${rec.name}`);
          const bytes = await loadSelectedPdfBytes(rec);
          const {markdown, pageCount} = await pdfToTextAndMarkdown(bytes, signal);
          const mdName = `${rec.name.replace(/\.pdf$/i, '')}.md`;
          zip.file(mdName, markdown);
          logs.push(`Added "${mdName}" (${pageCount} page${pageCount === 1 ? '' : 's'})`);
          await yieldToMainThread();
        }
        throwIfSignalAborted(signal, 'batch Markdown export');
        const blob = await zip.generateAsync({type: 'blob'});
        await saveBlobToDevice(blob, 'batch-pdf-markdown.zip', 'pdf');
        setResults(logs);
        onToast(`Exported ${selectedPdfs.length} Markdown file(s) in batch-pdf-markdown.zip.`, 'success');
      } else if (action === 'flatten-scrub') {
        const logs: string[] = [];
        for (let i = 0; i < selectedPdfs.length; i++) {
          throwIfSignalAborted(signal, 'batch flatten & scrub');
          const rec = selectedPdfs[i];
          setProgress(`Flattening & scrubbing ${i + 1} of ${selectedPdfs.length}: ${rec.name}`);
          const bytes = await loadSelectedPdfBytes(rec);
          const flattened = await flattenPdfBytes(bytes);
          const scrubbed = await optimizePdfBytes(
            flattened,
            {
              ...OPTIMIZE_PRESETS.print,
              removeMetadata: true,
              removeAttachments: true,
            },
            signal,
          );
          const outName = `${rec.name.replace(/\.pdf$/i, '')} (Clean Copy).pdf`;
          await verifyBatchOutput(scrubbed.bytes, outName, false, signal);
          await onCreateVaultPdf(outName, scrubbed.bytes, rec.folderId ?? targetFolderId);
          logs.push(`Created "${outName}" (forms flattened, metadata & attachments scrubbed)`);
          await yieldToMainThread();
        }
        setResults(logs);
        onToast(`Created ${selectedPdfs.length} flattened & scrubbed PDF copies.`, 'success');
      }
    } catch (err) {
      if (err instanceof JobCancelledError) {
        onToast('Batch PDF operation cancelled.', 'info');
      } else {
        onToast(err instanceof Error ? err.message : 'Batch operation failed.', 'error');
      }
    } finally {
      finishCancellableJob();
      setBusy(false);
      setProgress('');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Batch PDF Operations"
      data-testid="pdf-batch-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-6"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Batch PDF Operations ({selectedPdfs.length} PDF{selectedPdfs.length === 1 ? '' : 's'})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Process multiple PDFs from your File Vault offline without overwriting originals.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Batch PDF Operations modal"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Selected files preview */}
          <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-950">
            {selectedPdfs.map((f) => (
              <span
                key={f.id}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                {f.name}
              </span>
            ))}
          </div>

          {/* Operation selector */}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {(
              [
                ['optimize', 'Batch Optimize', 'Web / Print / Smallest', Gauge],
                ['merge', 'Merge Selected', 'Combine into one PDF', Combine],
                ['watermark', 'Watermark & Page #', 'Stamp every file', Stamp],
                ['export-md', 'Export Markdown .zip', 'Extract text to .md', FileArchive],
                ['flatten-scrub', 'Flatten & Scrub', 'Lock forms, strip metadata', FileCheck2],
              ] as const
            ).map(([id, title, subtitle, Icon]) => (
              <button
                key={id}
                type="button"
                data-testid={`batch-action-${id}`}
                onClick={() => {
                  setAction(id);
                  setResults([]);
                }}
                className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-colors ${
                  action === id
                    ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600 dark:border-blue-500 dark:bg-blue-950/40'
                    : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/70'
                }`}
              >
                <Icon className="mt-0.5 h-4 w-4 shrink-0 text-blue-700 dark:text-blue-400" />
                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100">{title}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">{subtitle}</div>
                </div>
              </button>
            ))}
          </div>

          {/* Action-specific options */}
          <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
            {action === 'merge' && (
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Output Merged PDF Filename
                </label>
                <input
                  type="text"
                  value={mergedName}
                  onChange={(e) => setMergedName(e.target.value)}
                  className="h-9 w-full max-w-md rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            )}

            {action === 'optimize' && (
              <div className="flex flex-wrap gap-2">
                {(['web', 'print', 'smallest'] as const).map((presetId) => (
                  <button
                    key={presetId}
                    type="button"
                    onClick={() => setOptPreset(presetId)}
                    className={`rounded-xl border px-3.5 py-2 text-xs font-semibold ${
                      optPreset === presetId
                        ? 'border-blue-600 bg-blue-700 text-white'
                        : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                    }`}
                  >
                    {OPTIMIZE_PRESETS[presetId].label}
                  </button>
                ))}
              </div>
            )}

            {action === 'watermark' && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Diagonal Watermark Text (leave blank to skip watermark)
                  </label>
                  <input
                    type="text"
                    value={watermarkText}
                    onChange={(e) => setWatermarkText(e.target.value)}
                    placeholder="e.g. CONFIDENTIAL"
                    className="mt-1 h-9 w-full max-w-md rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={addPageNumbers}
                    onChange={(e) => setAddPageNumbers(e.target.checked)}
                    className="h-4 w-4 accent-blue-600"
                  />
                  Add bottom-center page numbers (&ldquo;Page 1 of N&rdquo;)
                </label>
              </div>
            )}

            {action === 'export-md' && (
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Extracts structured text and headings from each selected PDF into individual <code>.md</code> files bundled in a single downloadable <code>.zip</code> archive.
              </p>
            )}

            {action === 'flatten-scrub' && (
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Flattens interactive AcroForm fields, strips Title/Author/XMP metadata, and removes embedded attachments into clean copies saved alongside your originals.
              </p>
            )}
          </div>

          {progress && (
            <div className="rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs font-semibold text-blue-800 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
              {progress}
            </div>
          )}

          {results.length > 0 && (
            <div className="space-y-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
              <div className="flex items-center gap-1.5 font-bold">
                <CheckCircle2 className="h-4 w-4" />
                Completed ({results.length})
              </div>
              <ul className="space-y-0.5 pl-5 list-disc">
                {results.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
          {busy ? (
            <button
              type="button"
              data-testid="batch-cancel-btn"
              onClick={cancelActiveJob}
              className="min-h-[38px] rounded-xl border border-rose-200 bg-rose-50 px-4 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
            >
              Cancel Batch
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Close
            </button>
          )}
          <button
            type="button"
            disabled={busy || selectedPdfs.length === 0 || (action === 'merge' && selectedPdfs.length < 2)}
            data-testid="batch-run-btn"
            onClick={() => void handleRunBatch()}
            className="min-h-[38px] rounded-xl bg-blue-700 px-5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            {busy ? 'Processing…' : 'Run Batch Operation'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default PdfBatchOperationsModal;
