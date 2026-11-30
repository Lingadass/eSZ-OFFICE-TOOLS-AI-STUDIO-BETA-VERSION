import React, {useCallback, useState} from 'react';
import {AlertTriangle, Clock, History, RotateCcw, ShieldCheck, X} from 'lucide-react';
import {formatBytes} from '../../core/storage/fileRules';
import type {PdfVersionSnapshotMeta} from './usePdfSafetyAndRecovery';
import {PDF_UI_STRINGS} from './pdfEditStrings';
import {usePdfModalA11y} from './usePdfModalA11y';

export interface PdfVersionSnapshotsModalProps {
  open: boolean;
  onClose: () => void;
  fileName: string;
  snapshots: PdfVersionSnapshotMeta[];
  onRestoreSnapshot: (snapshot: PdfVersionSnapshotMeta) => Promise<void>;
  onRevertToOriginal: () => Promise<void>;
  onCaptureManualSnapshot: () => Promise<void>;
}

export const PdfVersionSnapshotsModal: React.FC<PdfVersionSnapshotsModalProps> = ({
  open,
  onClose,
  fileName,
  snapshots,
  onRestoreSnapshot,
  onRevertToOriginal,
  onCaptureManualSnapshot,
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmRevert, setConfirmRevert] = useState(false);

  const handleClose = useCallback(() => {
    setConfirmRevert(false);
    onClose();
  }, [onClose]);

  usePdfModalA11y({
    open,
    busy: busyId !== null,
    onClose: handleClose,
  });

  if (!open) return null;

  const originalSnap = snapshots.find((s) => s.isOriginal) ?? null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="PDF Version Snapshots and Revert to Original"
      data-testid="pdf-versions-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget && busyId === null) {
          handleClose();
        }
      }}
    >
      <div className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <History className="h-4.5 w-4.5 text-blue-600 dark:text-blue-400" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Version Snapshots &amp; Revert
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {fileName} · Automatic local backups before destructive edits
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setConfirmRevert(false);
              onClose();
            }}
            aria-label="Close version snapshots"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Quick Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
            <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>Stored 100% locally in IndexedDB on this device.</span>
            </div>
            <button
              type="button"
              disabled={busyId !== null}
              onClick={async () => {
                setBusyId('manual');
                try {
                  await onCaptureManualSnapshot();
                } finally {
                  setBusyId(null);
                }
              }}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600"
            >
              Save Snapshot Now
            </button>
          </div>

          {/* Explicit Confirmation for Revert to Original */}
          {originalSnap && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 dark:border-amber-900/60 dark:bg-amber-950/30">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900 dark:text-amber-200">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>{PDF_UI_STRINGS.safety.revertOriginalTitle}</span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-amber-800/90 dark:text-amber-300/90">
                    {PDF_UI_STRINGS.safety.revertOriginalBody}
                  </p>
                </div>
                {!confirmRevert ? (
                  <button
                    type="button"
                    data-testid="pdf-revert-original-trigger"
                    onClick={() => setConfirmRevert(true)}
                    className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200 dark:hover:bg-amber-950"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Revert to Original
                  </button>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setConfirmRevert(false)}
                      className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      data-testid="pdf-revert-original-confirm"
                      disabled={busyId !== null}
                      onClick={async () => {
                        setBusyId('revert');
                        try {
                          await onRevertToOriginal();
                          setConfirmRevert(false);
                          onClose();
                        } finally {
                          setBusyId(null);
                        }
                      }}
                      className="min-h-[34px] rounded-lg bg-rose-700 px-3 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
                    >
                      {busyId === 'revert' ? 'Reverting...' : 'Confirm Revert'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Snapshot List */}
          <div>
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Captured Snapshots ({snapshots.length})
            </h3>
            {snapshots.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                No snapshots recorded yet. Snapshots are captured automatically when opening a PDF and before redaction, flattening, or optimization.
              </div>
            ) : (
              <ul className="space-y-2">
                {snapshots.map((snap) => (
                  <li
                    key={snap.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {snap.label}
                        </span>
                        {snap.isOriginal && (
                          <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-800 dark:bg-blue-950 dark:text-blue-300">
                            Original
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                        <Clock className="h-3 w-3" />
                        <span>{new Date(snap.savedAt).toLocaleString()}</span>
                        <span>·</span>
                        <span>{snap.pageCount} page{snap.pageCount === 1 ? '' : 's'}</span>
                        <span>·</span>
                        <span>{formatBytes(snap.byteLength)}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={async () => {
                        setBusyId(snap.id);
                        try {
                          await onRestoreSnapshot(snap);
                          onClose();
                        } finally {
                          setBusyId(null);
                        }
                      }}
                      className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      {busyId === snap.id ? 'Restoring...' : 'Restore'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
