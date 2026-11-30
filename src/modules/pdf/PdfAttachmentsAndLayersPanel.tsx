import React, {useEffect, useRef, useState} from 'react';
import {
  Download,
  Eye,
  EyeOff,
  File as FileIcon,
  Layers,
  Paperclip,
  Plus,
  Trash2,
} from 'lucide-react';
import {saveBlobToDevice} from '../../core/file-io/fileSystemAccess';
import {formatBytes} from '../../core/storage/fileRules';
import {
  addPdfAttachment,
  extractPdfLayers,
  listPdfAttachments,
  removePdfAttachment,
  setPdfLayerVisibility,
  type PdfAttachmentInfo,
  type PdfLayerInfo,
} from './pdfAttachmentsAndLayers';

interface PdfAttachmentsAndLayersPanelProps {
  mode: 'attachments' | 'layers';
  pdfBytes: Uint8Array | null;
  isEditing: boolean;
  onApplyBytes: (nextBytes: Uint8Array, summary: string) => void;
  onToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export const PdfAttachmentsAndLayersPanel: React.FC<PdfAttachmentsAndLayersPanelProps> = ({
  mode,
  pdfBytes,
  isEditing,
  onApplyBytes,
  onToast,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attachments, setAttachments] = useState<PdfAttachmentInfo[]>([]);
  const [layers, setLayers] = useState<PdfLayerInfo[]>([]);
  const [draftVisibility, setDraftVisibility] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let cancelled = false;
    if (!pdfBytes) {
      setAttachments([]);
      setLayers([]);
      return;
    }

    setLoading(true);
    if (mode === 'attachments') {
      listPdfAttachments(pdfBytes)
        .then((items) => {
          if (!cancelled) setAttachments(items);
        })
        .catch(() => {
          if (!cancelled) setAttachments([]);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    } else {
      extractPdfLayers(pdfBytes)
        .then((items) => {
          if (cancelled) return;
          setLayers(items);
          const map: Record<string, boolean> = {};
          for (const item of items) map[item.id] = item.visible;
          setDraftVisibility(map);
        })
        .catch(() => {
          if (!cancelled) setLayers([]);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [mode, pdfBytes]);

  const handleAddAttachment = async (file: File | undefined) => {
    if (!file || !pdfBytes) return;
    setBusy(true);
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const next = await addPdfAttachment(pdfBytes, file.name, buf, {
        mimeType: file.type || 'application/octet-stream',
        description: `Embedded via eSZ OFFICE`,
      });
      onApplyBytes(next, `Attached "${file.name}" to PDF`);
      onToast(`Attached "${file.name}" (${formatBytes(buf.byteLength)}).`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to attach file.', 'error');
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleExtractAttachment = async (item: PdfAttachmentInfo) => {
    try {
      const blob = new Blob([new Uint8Array(item.data)], {
        type: item.mimeType || 'application/octet-stream',
      });
      await saveBlobToDevice(blob, item.name, 'pdf');
      onToast(`Extracted "${item.name}".`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to extract attachment.', 'error');
    }
  };

  const handleRemoveAttachment = async (name: string) => {
    if (!pdfBytes) return;
    setBusy(true);
    try {
      const next = await removePdfAttachment(pdfBytes, name);
      onApplyBytes(next, `Removed attachment "${name}"`);
      onToast(`Removed attachment "${name}".`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove attachment.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const hasLayerChanges = layers.some(
    (layer) => (draftVisibility[layer.id] ?? layer.visible) !== layer.visible,
  );

  const handleApplyLayers = async () => {
    if (!pdfBytes || layers.length === 0) return;
    setBusy(true);
    try {
      const next = await setPdfLayerVisibility(pdfBytes, draftVisibility);
      onApplyBytes(next, 'Updated PDF layer (OCG) visibility');
      onToast('Updated PDF layer visibility.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update PDF layers.', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (mode === 'attachments') {
    return (
      <div data-testid="pdf-attachments-panel" className="space-y-2.5">
        <div className="flex items-center justify-between gap-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Attachments ({attachments.length})
          </span>
          {isEditing && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                aria-label="Add attachment to PDF"
                className="hidden"
                onChange={(e) => void handleAddAttachment(e.target.files?.[0])}
              />
              <button
                type="button"
                disabled={busy || !pdfBytes}
                data-testid="pdf-add-attachment-btn"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-md bg-blue-700 px-2 py-1 text-[11px] font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
              >
                <Plus className="h-3 w-3" />
                Add
              </button>
            </>
          )}
        </div>

        {!isEditing && (
          <p className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
            Switch to <strong>Edit</strong> mode to embed or remove PDF file attachments.
          </p>
        )}

        {loading ? (
          <p className="py-4 text-center text-xs text-slate-500">Scanning attachments…</p>
        ) : attachments.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <Paperclip className="mx-auto mb-1.5 h-5 w-5 text-slate-400" />
            No embedded attachments in this PDF.
          </div>
        ) : (
          <div className="space-y-1.5">
            {attachments.map((att) => (
              <div
                key={att.name}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-2 dark:border-slate-800 dark:bg-slate-950/70"
              >
                <div className="flex items-start gap-2">
                  <FileIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                  <div className="min-w-0 flex-1">
                    <div
                      title={att.name}
                      className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100"
                    >
                      {att.name}
                    </div>
                    <div className="text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
                      {formatBytes(att.size)}
                    </div>
                  </div>
                </div>
                <div className="mt-2 flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void handleExtractAttachment(att)}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <Download className="h-3 w-3" />
                    Save
                  </button>
                  {isEditing && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRemoveAttachment(att.name)}
                      aria-label={`Remove attachment ${att.name}`}
                      className="inline-flex items-center justify-center rounded-md border border-rose-200 bg-white px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900 dark:bg-slate-900 dark:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div data-testid="pdf-layers-panel" className="space-y-2.5">
      <div className="flex items-center justify-between gap-1">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Layers / OCG ({layers.length})
        </span>
      </div>

      {loading ? (
        <p className="py-4 text-center text-xs text-slate-500">Reading layers…</p>
      ) : layers.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
          <Layers className="mx-auto mb-1.5 h-5 w-5 text-slate-400" />
          This PDF has no Optional Content Groups (OCG layers).
        </div>
      ) : (
        <>
          <div className="space-y-1.5">
            {layers.map((layer) => {
              const checked = draftVisibility[layer.id] ?? layer.visible;
              return (
                <label
                  key={layer.id}
                  className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-2.5 py-2 text-xs hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950/70 dark:hover:bg-slate-800/70"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!isEditing || busy}
                    onChange={(e) =>
                      setDraftVisibility((prev) => ({...prev, [layer.id]: e.target.checked}))
                    }
                    className="h-3.5 w-3.5 accent-blue-600"
                  />
                  {checked ? (
                    <Eye className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                  ) : (
                    <EyeOff className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  )}
                  <span
                    title={layer.name}
                    className={`truncate font-medium ${
                      checked
                        ? 'text-slate-800 dark:text-slate-100'
                        : 'text-slate-400 line-through dark:text-slate-500'
                    }`}
                  >
                    {layer.name}
                  </span>
                </label>
              );
            })}
          </div>

          {isEditing ? (
            <button
              type="button"
              disabled={busy || !hasLayerChanges}
              onClick={() => void handleApplyLayers()}
              className="w-full rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-45"
            >
              {busy ? 'Applying…' : 'Apply Layer Visibility'}
            </button>
          ) : (
            <p className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              Switch to <strong>Edit</strong> mode to toggle and save OCG layer visibility.
            </p>
          )}
        </>
      )}
    </div>
  );
};
