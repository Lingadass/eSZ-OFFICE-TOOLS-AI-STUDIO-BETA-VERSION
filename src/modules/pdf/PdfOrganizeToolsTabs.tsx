import React from 'react';
import type {OfficeFileRecord} from '../../core/types';
import type {PdfMetadataInfo} from './pdfTypes';

export interface PdfOrganizeToolsTabsProps {
  section: 'merge' | 'split' | 'optimize';
  busy: boolean;
  numPages: number;
  vaultPdfFiles: OfficeFileRecord[];
  mergeSelectedIds: string[];
  setMergeSelectedIds: React.Dispatch<React.SetStateAction<string[]>>;
  setMergeLocalFiles: (files: File[]) => void;
  onMerge: (mode: 'append' | 'new') => Promise<void>;
  splitMode: 'chunks' | 'range';
  setSplitMode: (mode: 'chunks' | 'range') => void;
  pagesPerChunk: number;
  setPagesPerChunk: (count: number) => void;
  rangeSpec: string;
  setRangeSpec: (spec: string) => void;
  onSplit: () => Promise<void>;
  onCompress: () => Promise<void>;
  onFlatten: () => Promise<void>;
  meta: PdfMetadataInfo;
  setMeta: React.Dispatch<React.SetStateAction<PdfMetadataInfo>>;
  onSaveMetadata: (e: React.FormEvent) => Promise<void>;
}

export const PdfOrganizeToolsTabs: React.FC<PdfOrganizeToolsTabsProps> = ({
  section,
  busy,
  numPages,
  vaultPdfFiles,
  mergeSelectedIds,
  setMergeSelectedIds,
  setMergeLocalFiles,
  onMerge,
  splitMode,
  setSplitMode,
  pagesPerChunk,
  setPagesPerChunk,
  rangeSpec,
  setRangeSpec,
  onSplit,
  onCompress,
  onFlatten,
  meta,
  setMeta,
  onSaveMetadata,
}) => {
  if (section === 'merge') {
    return (
      <div className="space-y-5">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            1. Select PDFs from your Local Vault
          </h3>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {vaultPdfFiles.map((f) => {
              const checked = mergeSelectedIds.includes(f.id);
              return (
                <label
                  key={f.id}
                  className={`flex cursor-pointer items-center justify-between rounded-xl border p-3 text-xs ${
                    checked
                      ? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/30'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <span className="truncate font-semibold text-slate-800 dark:text-slate-200">
                    {f.name}
                  </span>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setMergeSelectedIds((prev) =>
                        checked ? prev.filter((id) => id !== f.id) : [...prev, f.id],
                      )
                    }
                    className="h-4 w-4 accent-blue-600"
                  />
                </label>
              );
            })}
            {vaultPdfFiles.length === 0 && (
              <p className="text-xs text-slate-500">
                No other PDF files in local vault yet. Pick local files below.
              </p>
            )}
          </div>
        </div>

        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            2. Or add PDF files from your device
          </h3>
          <input
            type="file"
            accept=".pdf,application/pdf"
            multiple
            onChange={(e) => setMergeLocalFiles(Array.from(e.target.files ?? []))}
            className="mt-2 block w-full text-xs text-slate-600 file:mr-3 file:rounded-xl file:border-0 file:bg-blue-50 file:px-4 file:py-2 file:text-xs font-semibold file:text-blue-700 hover:file:bg-blue-100 dark:text-slate-300 dark:file:bg-blue-950 dark:file:text-blue-300"
          />
        </div>

        <div className="flex flex-wrap gap-3 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void onMerge('append')}
            className="min-h-[42px] rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600"
          >
            Append into Current PDF
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onMerge('new')}
            className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Save as New Merged PDF
          </button>
        </div>
      </div>
    );
  }

  if (section === 'split') {
    return (
      <div className="space-y-5">
        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => setSplitMode('chunks')}
            className={`min-h-[40px] rounded-xl px-4 text-xs font-semibold ${
              splitMode === 'chunks'
                ? 'bg-blue-700 text-white'
                : 'border border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-200'
            }`}
          >
            Fixed Pages per File
          </button>
          <button
            type="button"
            onClick={() => setSplitMode('range')}
            className={`min-h-[40px] rounded-xl px-4 text-xs font-semibold ${
              splitMode === 'range'
                ? 'bg-blue-700 text-white'
                : 'border border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-200'
            }`}
          >
            Custom Page Range
          </button>
        </div>

        {splitMode === 'chunks' ? (
          <div className="max-w-xs space-y-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Pages per split output file
            </label>
            <input
              type="number"
              min={1}
              max={Math.max(1, numPages)}
              value={pagesPerChunk}
              onChange={(e) => setPagesPerChunk(Math.max(1, Number(e.target.value) || 1))}
              className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950"
            />
            <p className="text-xs text-slate-500">
              Will generate {Math.ceil(numPages / Math.max(1, pagesPerChunk))} new PDF files in your local vault.
            </p>
          </div>
        ) : (
          <div className="max-w-md space-y-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Page range (e.g. 1-3, 5, 7-z)
            </label>
            <input
              type="text"
              value={rangeSpec}
              onChange={(e) => setRangeSpec(e.target.value)}
              placeholder="1-3, 5"
              className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
        )}

        <button
          type="button"
          disabled={busy || numPages === 0}
          onClick={() => void onSplit()}
          className="min-h-[42px] rounded-xl bg-blue-700 px-5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
        >
          {busy ? 'Splitting...' : 'Split & Save to Local Vault'}
        </button>
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-4 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
          Compress &amp; Flatten
        </h3>
        <p className="text-xs text-slate-600 dark:text-slate-400">
          Recompress object streams locally via qpdf WebAssembly or flatten interactive AcroForm fields into static page artwork.
        </p>
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void onCompress()}
            className="min-h-[40px] rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            {busy ? 'Working...' : 'Compress PDF Streams'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onFlatten()}
            className="min-h-[40px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Flatten Forms
          </button>
        </div>
      </div>

      <form
        onSubmit={(e) => void onSaveMetadata(e)}
        className="space-y-3 rounded-2xl border border-slate-200 p-4 dark:border-slate-800"
      >
        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Document Metadata</h3>
        {(
          [
            ['title', 'Title'],
            ['author', 'Author'],
            ['subject', 'Subject'],
            ['keywords', 'Keywords (comma-separated)'],
          ] as const
        ).map(([field, label]) => (
          <div key={field}>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
              {label}
            </label>
            <input
              type="text"
              value={meta[field]}
              onChange={(e) => setMeta({...meta, [field]: e.target.value})}
              className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
        ))}
        <button
          type="submit"
          disabled={busy}
          className="min-h-[40px] rounded-xl bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
        >
          Apply Metadata
        </button>
      </form>
    </div>
  );
};
