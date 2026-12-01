import React, {useEffect, useState} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Gauge,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import {formatBytes} from '../../core/storage/fileRules';
import {JobCancelledError} from '../../core/workers/workerPool';
import {
  OPTIMIZE_PRESETS,
  optimizePdfBytes,
  type PdfOptimizeOptions,
  type PdfOptimizePresetId,
  type PdfOptimizeResult,
} from './pdfOptimize';
import {
  applyPdfAccessibilityFixes,
  runPdfArchivalAndAccessibilityCheck,
  type PdfAuditCheckItem,
  type PdfAuditReport,
} from './pdfAudit';
import {usePdfModalA11y} from './usePdfModalA11y';

interface PdfOptimizeAndAuditModalProps {
  open: boolean;
  initialTab?: 'optimize' | 'audit';
  onClose: () => void;
  fileName: string;
  pdfBytes: Uint8Array;
  onApplyBytes: (nextBytes: Uint8Array, summary: string) => void;
  onCreateNewPdf: (name: string, bytes: Uint8Array) => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

const StatusBadge: React.FC<{status: PdfAuditCheckItem['status']}> = ({status}) => {
  if (status === 'pass') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
        <CheckCircle2 className="h-3 w-3" />
        Pass
      </span>
    );
  }
  if (status === 'warn') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
        <AlertTriangle className="h-3 w-3" />
        Warn
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
      <XCircle className="h-3 w-3" />
      Fail
    </span>
  );
};

export const PdfOptimizeAndAuditModal: React.FC<PdfOptimizeAndAuditModalProps> = ({
  open,
  initialTab = 'optimize',
  onClose,
  fileName,
  pdfBytes,
  onApplyBytes,
  onCreateNewPdf,
  onToast,
}) => {
  const [tab, setTab] = useState<'optimize' | 'audit'>(initialTab);
  const [options, setOptions] = useState<PdfOptimizeOptions>(OPTIMIZE_PRESETS.web);
  const [optBusy, setOptBusy] = useState(false);
  const [optResult, setOptResult] = useState<PdfOptimizeResult | null>(null);

  // Audit & Accessibility state
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditReport, setAuditReport] = useState<PdfAuditReport | null>(null);
  const [fixTitle, setFixTitle] = useState('');
  const [fixLanguage, setFixLanguage] = useState('en-US');
  const [fixDisplayTitle, setFixDisplayTitle] = useState(true);
  const [fixBusy, setFixBusy] = useState(false);

  const {beginCancellableJob, cancelActiveJob, finishCancellableJob} = usePdfModalA11y({
    open,
    busy: optBusy || fixBusy,
    onClose,
    jobLabel: 'PDF optimization',
  });

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setOptResult(null);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setAuditLoading(true);
    runPdfArchivalAndAccessibilityCheck(pdfBytes)
      .then((res) => {
        if (cancelled) return;
        setAuditReport(res);
        setFixTitle(res.title || fileName.replace(/\.pdf$/i, ''));
        setFixLanguage(res.language || 'en-US');
        setFixDisplayTitle(res.displayDocTitle || true);
      })
      .catch(() => {
        if (!cancelled) setAuditReport(null);
      })
      .finally(() => {
        if (!cancelled) setAuditLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, pdfBytes, fileName]);

  if (!open) return null;

  const baseName = fileName.replace(/\.pdf$/i, '');

  const selectPreset = (presetId: PdfOptimizePresetId) => {
    const preset = OPTIMIZE_PRESETS[presetId];
    setOptions({
      preset: preset.preset,
      jpegQuality: preset.jpegQuality,
      downsampleImages: preset.downsampleImages,
      targetDpi: preset.targetDpi,
      removeMetadata: preset.removeMetadata,
      removeAttachments: preset.removeAttachments,
      linearize: preset.linearize,
    });
    setOptResult(null);
  };

  const handleRunOptimizePreview = async () => {
    setOptBusy(true);
    const signal = beginCancellableJob();
    try {
      const res = await optimizePdfBytes(pdfBytes, options, signal);
      setOptResult(res);
    } catch (err) {
      if (err instanceof JobCancelledError) {
        onToast('Cancelled PDF optimization.', 'info');
      } else {
        onToast(err instanceof Error ? err.message : 'Optimization failed.', 'error');
      }
    } finally {
      finishCancellableJob();
      setOptBusy(false);
    }
  };

  const handleApplyOptimized = () => {
    if (!optResult) return;
    onApplyBytes(
      optResult.bytes,
      `Optimized PDF (${options.preset} preset: ${formatBytes(optResult.originalSize)} → ${formatBytes(optResult.optimizedSize)})`,
    );
    onClose();
  };

  const handleSaveOptimizedCopy = async () => {
    if (!optResult) return;
    setOptBusy(true);
    try {
      await onCreateNewPdf(`${baseName} (${options.preset}-optimized).pdf`, optResult.bytes);
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save optimized copy.', 'error');
    } finally {
      setOptBusy(false);
    }
  };

  const handleApplyAccessibilityFix = async (e: React.FormEvent) => {
    e.preventDefault();
    setFixBusy(true);
    try {
      const updated = await applyPdfAccessibilityFixes(pdfBytes, {
        title: fixTitle,
        language: fixLanguage,
        displayDocTitle: fixDisplayTitle,
      });
      onApplyBytes(
        updated,
        `Updated PDF accessibility metadata (Title: "${fixTitle.trim()}", Lang: "${fixLanguage.trim()}")`,
      );
      const refreshed = await runPdfArchivalAndAccessibilityCheck(updated);
      setAuditReport(refreshed);
      onToast('Accessibility metadata applied to PDF.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update metadata.', 'error');
    } finally {
      setFixBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Optimize PDF, PDF/A Check, and Accessibility Checker"
      data-testid="pdf-optimize-audit-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !optBusy && !fixBusy) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-6"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Optimize, PDF/A & Accessibility
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Current size: <strong className="tabular-nums">{formatBytes(pdfBytes.byteLength)}</strong> · All optimization and compliance checks run locally.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Optimize and Audit modal"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-2 border-b border-slate-200 bg-slate-50 px-5 py-2.5 dark:border-slate-800 dark:bg-slate-950">
          <button
            type="button"
            data-testid="pdf-tab-optimize"
            onClick={() => setTab('optimize')}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-4 text-xs font-semibold ${
              tab === 'optimize'
                ? 'bg-blue-700 text-white'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200'
            }`}
          >
            <Gauge className="h-3.5 w-3.5" />
            Optimize Presets
          </button>
          <button
            type="button"
            data-testid="pdf-tab-audit"
            onClick={() => setTab('audit')}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-4 text-xs font-semibold ${
              tab === 'audit'
                ? 'bg-blue-700 text-white'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            PDF/A & Accessibility Check
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'optimize' ? (
            <div className="space-y-5">
              {/* 3 Preset Cards */}
              <div className="grid gap-3 sm:grid-cols-3">
                {(['web', 'print', 'smallest'] as const).map((id) => {
                  const preset = OPTIMIZE_PRESETS[id];
                  const active = options.preset === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      data-testid={`pdf-opt-preset-${id}`}
                      onClick={() => selectPreset(id)}
                      className={`rounded-2xl border p-3.5 text-left transition-colors ${
                        active
                          ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600 dark:border-blue-500 dark:bg-blue-950/40'
                          : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        {preset.label}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                        {preset.description}
                      </p>
                    </button>
                  );
                })}
              </div>

              {/* Fine-tune controls */}
              <div className="grid gap-4 rounded-2xl border border-slate-200 p-4 sm:grid-cols-2 dark:border-slate-800">
                <div className="space-y-3">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={options.downsampleImages}
                      onChange={(e) => {
                        setOptions((o) => ({...o, downsampleImages: e.target.checked}));
                        setOptResult(null);
                      }}
                      className="h-4 w-4 accent-blue-600"
                    />
                    Downsample & re-encode pages as JPEG (smallest size)
                  </label>

                  <div className={options.downsampleImages ? 'space-y-2.5' : 'space-y-2.5 opacity-50'}>
                    <div>
                      <div className="flex justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        <span>Target Resolution</span>
                        <span className="tabular-nums">{options.targetDpi} DPI</span>
                      </div>
                      <input
                        type="range"
                        min={96}
                        max={240}
                        step={12}
                        disabled={!options.downsampleImages}
                        value={options.targetDpi}
                        onChange={(e) => {
                          setOptions((o) => ({...o, targetDpi: Number(e.target.value)}));
                          setOptResult(null);
                        }}
                        className="mt-1 w-full accent-blue-600"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        <span>JPEG Quality</span>
                        <span className="tabular-nums">{Math.round(options.jpegQuality * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0.35}
                        max={0.95}
                        step={0.05}
                        disabled={!options.downsampleImages}
                        value={options.jpegQuality}
                        onChange={(e) => {
                          setOptions((o) => ({...o, jpegQuality: Number(e.target.value)}));
                          setOptResult(null);
                        }}
                        className="mt-1 w-full accent-blue-600"
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
                  <label className="flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={options.linearize}
                      onChange={(e) => {
                        setOptions((o) => ({...o, linearize: e.target.checked}));
                        setOptResult(null);
                      }}
                      className="h-4 w-4 accent-blue-600"
                    />
                    Linearize for Fast Web View (qpdf)
                  </label>
                  <label className="flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={options.removeMetadata}
                      onChange={(e) => {
                        setOptions((o) => ({...o, removeMetadata: e.target.checked}));
                        setOptResult(null);
                      }}
                      className="h-4 w-4 accent-blue-600"
                    />
                    Scrub document metadata (Author, Title, Producer, XMP)
                  </label>
                  <label className="flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={options.removeAttachments}
                      onChange={(e) => {
                        setOptions((o) => ({...o, removeAttachments: e.target.checked}));
                        setOptResult(null);
                      }}
                      className="h-4 w-4 accent-blue-600"
                    />
                    Strip embedded file attachments
                  </label>
                </div>
              </div>

              {/* Preview action + Before/After comparison */}
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={optBusy}
                  data-testid="pdf-optimize-run-btn"
                  onClick={() => void handleRunOptimizePreview()}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {optBusy ? 'Optimizing…' : 'Run Optimization Preview'}
                </button>

                {optBusy && (
                  <button
                    type="button"
                    data-testid="pdf-optimize-cancel-btn"
                    onClick={cancelActiveJob}
                    className="min-h-[40px] rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
                  >
                    Cancel
                  </button>
                )}

                {optResult && (
                  <>
                    <button
                      type="button"
                      disabled={optBusy}
                      data-testid="pdf-optimize-apply-btn"
                      onClick={handleApplyOptimized}
                      className="min-h-[40px] rounded-xl bg-emerald-700 px-4 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                      Apply to Document
                    </button>
                    <button
                      type="button"
                      disabled={optBusy}
                      onClick={() => void handleSaveOptimizedCopy()}
                      className="min-h-[40px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      Save Optimized Copy
                    </button>
                  </>
                )}
              </div>

              {optResult && (
                <div
                  data-testid="pdf-optimize-result"
                  className="grid gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 sm:grid-cols-3 dark:border-emerald-900/60 dark:bg-emerald-950/25"
                >
                  <div>
                    <div className="text-[11px] font-semibold uppercase text-slate-500">Before</div>
                    <div className="mt-0.5 text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatBytes(optResult.originalSize)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold uppercase text-slate-500">After</div>
                    <div className="mt-0.5 text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                      {formatBytes(optResult.optimizedSize)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold uppercase text-slate-500">Change</div>
                    <div className="mt-0.5 text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {optResult.savedBytes >= 0
                        ? `-${optResult.savedPercent}% (${formatBytes(optResult.savedBytes)} saved)`
                        : `+${Math.abs(optResult.savedPercent)}% (already compact)`}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                      {optResult.linearized && <span>Fast Web View ✓</span>}
                      {optResult.removedMetadata && <span>Metadata Scrubbed ✓</span>}
                      {optResult.removedAttachments && <span>Attachments Stripped ✓</span>}
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : auditLoading || !auditReport ? (
            <div className="py-12 text-center text-xs text-slate-500">
              Running PDF/A & Accessibility checks…
            </div>
          ) : (
            <div className="space-y-6">
              {/* Section 1: PDF/A Archival Check (Report Only) */}
              <section className="space-y-3 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      PDF/A-Style Archival Check (Report Only)
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Inspects archival readiness (encryption, XMP metadata, ICC OutputIntent, JavaScript, font embedding). Does not perform full ISO 19005 PDF/A conversion.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] font-bold">
                    <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                      {auditReport.pdfaSummary.pass} Pass
                    </span>
                    <span className="rounded-md bg-amber-50 px-2 py-0.5 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                      {auditReport.pdfaSummary.warn} Warn
                    </span>
                    <span className="rounded-md bg-rose-50 px-2 py-0.5 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                      {auditReport.pdfaSummary.fail} Fail
                    </span>
                  </div>
                </div>

                <div className="divide-y divide-slate-100 rounded-xl border border-slate-100 dark:divide-slate-800 dark:border-slate-800">
                  {auditReport.pdfaChecks.map((item) => (
                    <div key={item.id} className="flex items-start justify-between gap-3 px-3 py-2.5">
                      <div>
                        <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                          {item.label}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {item.detail}
                        </div>
                      </div>
                      <StatusBadge status={item.status} />
                    </div>
                  ))}
                </div>
              </section>

              {/* Section 2: Accessibility Checker + Quick Fix */}
              <section className="space-y-4 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Accessibility Checker
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Checks Title, Document Language, DisplayDocTitle, Tagged Structure Tree, and Image Alt text.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] font-bold">
                    <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                      {auditReport.accessibilitySummary.pass} Pass
                    </span>
                    <span className="rounded-md bg-amber-50 px-2 py-0.5 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                      {auditReport.accessibilitySummary.warn} Warn
                    </span>
                    <span className="rounded-md bg-rose-50 px-2 py-0.5 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                      {auditReport.accessibilitySummary.fail} Fail
                    </span>
                  </div>
                </div>

                <div className="divide-y divide-slate-100 rounded-xl border border-slate-100 dark:divide-slate-800 dark:border-slate-800">
                  {auditReport.accessibilityChecks.map((item) => (
                    <div
                      key={item.id}
                      data-testid={`pdf-check-${item.id}`}
                      className="flex items-start justify-between gap-3 px-3 py-2.5"
                    >
                      <div>
                        <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                          {item.label}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {item.detail}
                        </div>
                      </div>
                      <StatusBadge status={item.status} />
                    </div>
                  ))}
                </div>

                {/* Inline Quick Fix Form */}
                <form
                  onSubmit={(e) => void handleApplyAccessibilityFix(e)}
                  className="space-y-3 rounded-xl border border-blue-200 bg-blue-50/50 p-3.5 dark:border-blue-900/60 dark:bg-blue-950/25"
                >
                  <div className="text-xs font-bold text-blue-900 dark:text-blue-200">
                    Quick Fix Accessibility Metadata
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                        Document Title
                      </label>
                      <input
                        type="text"
                        data-testid="pdf-a11y-title-input"
                        value={fixTitle}
                        onChange={(e) => setFixTitle(e.target.value)}
                        placeholder="Human-readable document title"
                        className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                        Document Language (/Lang BCP-47)
                      </label>
                      <input
                        type="text"
                        list="pdf-lang-options"
                        data-testid="pdf-a11y-lang-input"
                        value={fixLanguage}
                        onChange={(e) => setFixLanguage(e.target.value)}
                        placeholder="e.g. en-US, ta-IN, hi-IN"
                        className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                      <datalist id="pdf-lang-options">
                        <option value="en-US" />
                        <option value="en-GB" />
                        <option value="ta-IN" />
                        <option value="hi-IN" />
                        <option value="es-ES" />
                        <option value="fr-FR" />
                        <option value="de-DE" />
                      </datalist>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        data-testid="pdf-a11y-display-title"
                        checked={fixDisplayTitle}
                        onChange={(e) => setFixDisplayTitle(e.target.checked)}
                        className="h-4 w-4 accent-blue-600"
                      />
                      Enable DisplayDocTitle in ViewerPreferences
                    </label>
                    <button
                      type="submit"
                      disabled={fixBusy}
                      data-testid="pdf-a11y-apply-btn"
                      className="min-h-[36px] rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                    >
                      {fixBusy ? 'Saving…' : 'Apply Accessibility Fixes'}
                    </button>
                  </div>
                </form>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
