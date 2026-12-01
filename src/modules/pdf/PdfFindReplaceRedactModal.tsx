import React, {useEffect, useState} from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import {
  AlertTriangle,
  Check,
  Replace,
  Search,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import {applyTrueRedactions} from './pdfEngine';
import {
  applyTextEditsToPdfBytes,
  findTextBlocksForReplace,
  type PdfDocumentTextMatch,
} from './pdfTextEdit';
import {
  PDF_REDACT_PATTERN_PRESETS,
  redactMatchesToAnnotations,
  scrubPdfMetadataBytes,
  searchPdfForRedactions,
  type PdfRedactMatchItem,
} from './pdfSearchRedact';
import type {PdfAnnotationItem, PdfTextEditItem} from './pdfTypes';
import {useEditStore} from './useEditStore';
import {usePdfModalA11y} from './usePdfModalA11y';

export interface PdfFindReplaceRedactModalProps {
  open: boolean;
  initialTab: 'replace' | 'redact';
  fileId: string;
  pdfBytes: Uint8Array;
  pdfDoc: PDFDocumentProxy | null;
  activePassword?: string;
  pendingRedactions: PdfAnnotationItem[];
  onClose: () => void;
  onJumpToPage: (pageNum: number) => void;
  onApplyBytes: (nextBytes: Uint8Array, summary: string) => void;
  onToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export const PdfFindReplaceRedactModal: React.FC<PdfFindReplaceRedactModalProps> = ({
  open,
  initialTab,
  fileId,
  pdfBytes,
  pdfDoc,
  activePassword,
  pendingRedactions,
  onClose,
  onJumpToPage,
  onApplyBytes,
  onToast,
}) => {
  const [tab, setTab] = useState<'replace' | 'redact'>(initialTab);
  const [busy, setBusy] = useState(false);

  // Find & Replace state
  const [findQuery, setFindQuery] = useState('');
  const [replaceWith, setReplaceWith] = useState('');
  const [replaceMatchCase, setReplaceMatchCase] = useState(false);
  const [replaceMatches, setReplaceMatches] = useState<PdfDocumentTextMatch[]>([]);
  const [selectedReplaceIds, setSelectedReplaceIds] = useState<Set<string>>(new Set());

  // Search & Redact state
  const [redactQuery, setRedactQuery] = useState('');
  const [redactUseRegex, setRedactUseRegex] = useState(false);
  const [redactMatchCase, setRedactMatchCase] = useState(false);
  const [redactMatches, setRedactMatches] = useState<PdfRedactMatchItem[]>([]);
  const [selectedRedactIds, setSelectedRedactIds] = useState<Set<string>>(new Set());
  const [scrubMetadata, setScrubMetadata] = useState(true);
  const [confirmPermanent, setConfirmPermanent] = useState(false);

  const {beginCancellableJob, cancelActiveJob, finishCancellableJob} = usePdfModalA11y({
    open,
    busy,
    onClose,
    jobLabel: tab === 'redact' ? 'PDF redaction' : 'PDF find & replace',
  });

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setConfirmPermanent(false);
    }
  }, [open, initialTab]);

  if (!open) return null;

  const handleSearchReplace = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!pdfDoc || !findQuery.trim()) return;
    setBusy(true);
    try {
      const found = await findTextBlocksForReplace(pdfDoc, findQuery, {
        matchCase: replaceMatchCase,
      });
      setReplaceMatches(found);
      setSelectedReplaceIds(new Set(found.map((m) => m.id)));
      if (found.length === 0) {
        onToast(`No text blocks matched "${findQuery.trim()}".`, 'info');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleApplyReplace = async () => {
    if (activePassword) {
      onToast('Remove password protection first before replacing PDF text.', 'warning');
      return;
    }
    const chosen = replaceMatches.filter((m) => selectedReplaceIds.has(m.id));
    if (chosen.length === 0) return;

    setBusy(true);
    try {
      const flags = replaceMatchCase ? 'g' : 'gi';
      const escaped = findQuery.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, flags);
      const now = Date.now();

      const edits: PdfTextEditItem[] = chosen.map((m) => ({
        id: `fr_${m.id}_${now}`,
        pageIndex: m.pageIndex,
        originalBbox: m.bbox,
        originalText: m.fullBlockText,
        newText: m.fullBlockText.replace(regex, replaceWith),
        fontFamily: m.fontFamily,
        originalFontName: m.originalFontName,
        fontMatchNotice: m.fontMatchNotice,
        fontSize: m.fontSize,
        color: '#0F172A',
        bold: m.bold,
        italic: m.italic,
        align: 'left',
        backgroundColor: '#FFFFFF',
        createdAt: now,
        updatedAt: now,
      }));

      const nextBytes = await applyTextEditsToPdfBytes(pdfBytes, edits);
      onApplyBytes(
        nextBytes,
        `Replaced "${findQuery.trim()}" in ${edits.length} text block(s) (best-effort font match)`,
      );
      setReplaceMatches([]);
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Replace text failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSearchRedact = async (
    overridePattern?: string,
    overrideRegex?: boolean,
  ) => {
    if (!pdfDoc) return;
    const q = overridePattern ?? redactQuery;
    const isRx = overrideRegex ?? redactUseRegex;
    if (!q.trim()) return;
    setBusy(true);
    try {
      const found = await searchPdfForRedactions(pdfDoc, q, {
        useRegex: isRx,
        matchCase: redactMatchCase,
      });
      setRedactMatches(found);
      setSelectedRedactIds(new Set(found.map((m) => m.id)));
      setConfirmPermanent(false);
      if (found.length === 0) {
        onToast('No matches found for that pattern.', 'info');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleMarkSelectedForRedaction = () => {
    const chosen = redactMatches.filter((m) => selectedRedactIds.has(m.id));
    if (chosen.length === 0) return;
    const anns = redactMatchesToAnnotations(chosen);
    useEditStore.getState().addAnnotations(fileId, anns);
    onToast(
      `Marked ${anns.length} redaction region(s) for preview. Review pages, then apply true redaction.`,
      'success',
    );
    onClose();
  };

  const handleApplyTrueRedactionNow = async () => {
    const chosenFromSearch = redactMatches.filter((m) => selectedRedactIds.has(m.id));
    const searchAnns = redactMatchesToAnnotations(chosenFromSearch).map((a, idx) => ({
      ...a,
      id: `sr_${Date.now()}_${idx}`,
      x: a.x ?? 0,
      y: a.y ?? 0,
      width: a.width ?? 0.05,
      height: a.height ?? 0.02,
      color: '#000000',
      opacity: 1,
      strokeWidth: 1,
    }));
    const allTargets: PdfAnnotationItem[] = [...pendingRedactions, ...searchAnns];
    if (allTargets.length === 0) {
      onToast('Mark or select at least one match to permanently redact.', 'info');
      return;
    }

    setBusy(true);
    const signal = beginCancellableJob();
    try {
      let nextBytes = await applyTrueRedactions(pdfBytes, allTargets, activePassword, signal);
      if (signal.aborted) {
        onToast('Redaction cancelled.', 'info');
        return;
      }
      if (scrubMetadata && !activePassword) {
        nextBytes = await scrubPdfMetadataBytes(nextBytes);
      }
      // Clear pending redact annotations from store
      const store = useEditStore.getState();
      const remaining = (store.docs[fileId]?.history.present.annotations ?? []).filter(
        (a) => a.tool !== 'redact',
      );
      store.replaceAnnotations(fileId, remaining, false);
      onApplyBytes(
        nextBytes,
        `Permanently redacted ${allTargets.length} region(s)${scrubMetadata ? ' & scrubbed metadata' : ''}`,
      );
      setRedactMatches([]);
      onClose();
    } catch (err) {
      if (signal.aborted) {
        onToast('Redaction cancelled.', 'info');
      } else {
        onToast(err instanceof Error ? err.message : 'True redaction failed.', 'error');
      }
    } finally {
      finishCancellableJob();
      setBusy(false);
    }
  };

  const totalPendingRedactions =
    pendingRedactions.length + redactMatches.filter((m) => selectedRedactIds.has(m.id)).length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Find & Replace or Search & Redact"
      data-testid="pdf-find-replace-redact-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('replace')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                tab === 'replace'
                  ? 'bg-blue-700 text-white'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <Replace className="h-3.5 w-3.5" />
              Find & Replace Text
            </button>
            <button
              type="button"
              onClick={() => setTab('redact')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                tab === 'redact'
                  ? 'bg-rose-700 text-white'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Search & Redact
              {pendingRedactions.length > 0 && (
                <span className="rounded bg-white/20 px-1.5 text-[10px] tabular-nums">
                  {pendingRedactions.length}
                </span>
              )}
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'replace' ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                <strong>Beta / Best-effort:</strong> Replaced text blocks cover the original run and redraw selectable PDF text using the closest bundled metric-compatible font. Full undo is preserved.
              </div>

              <form onSubmit={(e) => void handleSearchReplace(e)} className="grid gap-2.5 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Find text
                  <input
                    type="text"
                    value={findQuery}
                    onChange={(e) => setFindQuery(e.target.value)}
                    placeholder="Text to find across all pages..."
                    className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Replace with
                  <input
                    type="text"
                    value={replaceWith}
                    onChange={(e) => setReplaceWith(e.target.value)}
                    placeholder="Replacement text..."
                    className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
                <div className="flex items-center justify-between sm:col-span-2">
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={replaceMatchCase}
                      onChange={(e) => setReplaceMatchCase(e.target.checked)}
                      className="accent-blue-600"
                    />
                    Match case
                  </label>
                  <button
                    type="submit"
                    disabled={busy || !findQuery.trim()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                  >
                    <Search className="h-3.5 w-3.5" />
                    {busy ? 'Scanning...' : 'Preview Matches'}
                  </button>
                </div>
              </form>

              {replaceMatches.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      {selectedReplaceIds.size} of {replaceMatches.length} block(s) selected
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedReplaceIds(
                          selectedReplaceIds.size === replaceMatches.length
                            ? new Set()
                            : new Set(replaceMatches.map((m) => m.id)),
                        )
                      }
                      className="font-semibold text-blue-600 hover:underline dark:text-blue-400"
                    >
                      {selectedReplaceIds.size === replaceMatches.length ? 'Deselect all' : 'Select all'}
                    </button>
                  </div>
                  <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 p-2 dark:border-slate-800">
                    {replaceMatches.map((m) => (
                      <div
                        key={m.id}
                        className="flex items-start gap-2 rounded-lg border border-slate-100 bg-slate-50/70 p-2 text-xs dark:border-slate-800 dark:bg-slate-950/60"
                      >
                        <input
                          type="checkbox"
                          checked={selectedReplaceIds.has(m.id)}
                          onChange={() => {
                            setSelectedReplaceIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(m.id)) next.delete(m.id);
                              else next.add(m.id);
                              return next;
                            });
                          }}
                          className="mt-0.5 accent-blue-600"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-800 dark:bg-blue-950 dark:text-blue-300">
                              Page {m.pageNumber}
                            </span>
                            <button
                              type="button"
                              onClick={() => onJumpToPage(m.pageNumber)}
                              className="text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                            >
                              Jump to page
                            </button>
                          </div>
                          <p className="mt-1 truncate text-slate-600 dark:text-slate-300">
                            {m.contextSnippet}
                          </p>
                          <p className="mt-0.5 text-[10px] text-slate-400">
                            Font match: {m.fontFamily} ({Math.round(m.fontSize)}pt)
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={busy || selectedReplaceIds.size === 0}
                    onClick={() => void handleApplyReplace()}
                    className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-blue-700 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                  >
                    <Check className="h-4 w-4" />
                    Replace {selectedReplaceIds.size} Selected Match{selectedReplaceIds.size > 1 ? 'es' : ''}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-2 text-[11px] text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  True pixel-level redaction is permanent once applied.
                </div>
                <p className="mt-0.5">
                  Affected pages are rasterized with redacted pixels permanently destroyed (no hidden selectable text left underneath). Use <strong>Mark for Preview</strong> first or apply immediately.
                </p>
              </div>

              {/* 1-click PII Pattern Presets */}
              <div>
                <p className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  <Sparkles className="h-3 w-3 text-rose-600" />
                  Quick Sensitive Pattern Presets
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {PDF_REDACT_PATTERN_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      title={preset.description}
                      onClick={() => {
                        setRedactQuery(preset.pattern);
                        setRedactUseRegex(true);
                        void handleSearchRedact(preset.pattern, true);
                      }}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:border-rose-800 dark:hover:bg-rose-950/40"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSearchRedact();
                }}
                className="space-y-2"
              >
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={redactQuery}
                    onChange={(e) => setRedactQuery(e.target.value)}
                    placeholder={redactUseRegex ? 'Regular expression pattern...' : 'Keyword or name (e.g. John Doe)...'}
                    className="h-9 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                  <button
                    type="submit"
                    disabled={busy || !redactQuery.trim()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
                  >
                    <Search className="h-3.5 w-3.5" />
                    {busy ? 'Scanning...' : 'Find'}
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={redactUseRegex}
                      onChange={(e) => setRedactUseRegex(e.target.checked)}
                      className="accent-rose-600"
                    />
                    Use Regex
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={redactMatchCase}
                      onChange={(e) => setRedactMatchCase(e.target.checked)}
                      className="accent-rose-600"
                    />
                    Match case
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={scrubMetadata}
                      onChange={(e) => setScrubMetadata(e.target.checked)}
                      className="accent-rose-600"
                    />
                    Scrub PDF metadata & XMP on apply
                  </label>
                </div>
              </form>

              {redactMatches.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      Found {redactMatches.length} match(es) · {selectedRedactIds.size} selected
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedRedactIds(
                          selectedRedactIds.size === redactMatches.length
                            ? new Set()
                            : new Set(redactMatches.map((m) => m.id)),
                        )
                      }
                      className="font-semibold text-rose-700 hover:underline dark:text-rose-400"
                    >
                      {selectedRedactIds.size === redactMatches.length ? 'Deselect all' : 'Select all'}
                    </button>
                  </div>
                  <div className="max-h-44 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2 dark:border-slate-800">
                    {redactMatches.map((m) => (
                      <div
                        key={m.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs dark:bg-slate-950"
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={selectedRedactIds.has(m.id)}
                            onChange={() => {
                              setSelectedRedactIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(m.id)) next.delete(m.id);
                                else next.add(m.id);
                                return next;
                              });
                            }}
                            className="accent-rose-600"
                          />
                          <span className="shrink-0 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800 dark:bg-rose-950 dark:text-rose-300">
                            P{m.pageNumber}
                          </span>
                          <span className="truncate font-mono text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                            {m.matchedText}
                          </span>
                          <span className="truncate text-[11px] text-slate-500">
                            {m.contextSnippet}
                          </span>
                        </label>
                        <button
                          type="button"
                          onClick={() => onJumpToPage(m.pageNumber)}
                          className="shrink-0 text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                        >
                          View
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                {redactMatches.length > 0 && (
                  <button
                    type="button"
                    disabled={busy || selectedRedactIds.size === 0}
                    onClick={handleMarkSelectedForRedaction}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-300 dark:hover:bg-rose-950/40"
                  >
                    Mark {selectedRedactIds.size} for Preview
                  </button>
                )}

                {!confirmPermanent ? (
                  <button
                    type="button"
                    disabled={busy || totalPendingRedactions === 0}
                    onClick={() => setConfirmPermanent(true)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-700 px-4 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    Apply True Redaction ({totalPendingRedactions})
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    {busy && (
                      <button
                        type="button"
                        onClick={cancelActiveJob}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        Cancel
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      data-testid="pdf-confirm-permanent-redaction-btn"
                      onClick={() => void handleApplyTrueRedactionNow()}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-800 px-4 text-xs font-bold text-white ring-2 ring-rose-400 hover:bg-rose-900 disabled:opacity-50"
                    >
                      {busy ? 'Redacting...' : `Confirm Permanent Redaction (${totalPendingRedactions})`}
                    </button>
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
