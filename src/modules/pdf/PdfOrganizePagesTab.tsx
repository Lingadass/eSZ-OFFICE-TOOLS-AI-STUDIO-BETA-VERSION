import React, {useEffect, useRef} from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  FileImage,
  FilePlus,
  RotateCcw,
  RotateCw,
  Scissors,
  Trash2,
} from 'lucide-react';

export interface OrganizePageItem {
  key: string;
  sourceIndex: number | 'blank-a4' | 'blank-letter';
  label: string;
  extraRotationDeg: number;
  selected: boolean;
}

const MiniPageThumb: React.FC<{
  pdfDoc: PDFDocumentProxy | null;
  pageNumber: number | null;
  rotationDeg: number;
}> = ({pdfDoc, pageNumber, rotationDeg}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!pdfDoc || !pageNumber) return;

    const draw = async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const rot = (page.rotate + rotationDeg + 360) % 360;
        const unscaled = page.getViewport({scale: 1, rotation: rot});
        const scale = Math.min(110 / unscaled.width, 136 / unscaled.height);
        const viewport = page.getViewport({scale, rotation: rot});
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({canvasContext: ctx, viewport, canvas}).promise;
      } catch {
        // Ignore thumbnail cancel/render error
      }
    };
    void draw();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, pageNumber, rotationDeg]);

  if (!pageNumber) {
    return (
      <div className="flex h-32 w-24 items-center justify-center rounded border border-dashed border-slate-300 bg-white text-[11px] font-medium text-slate-400 dark:border-slate-700 dark:bg-slate-950">
        Blank Page
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      className="max-h-32 max-w-[110px] rounded border border-slate-200 bg-white shadow-xs dark:border-slate-700"
    />
  );
};

export interface PdfOrganizePagesTabProps {
  pdfDoc: PDFDocumentProxy | null;
  pages: OrganizePageItem[];
  selectedIndices: number[];
  busy: boolean;
  dragIdx: number | null;
  setDragIdx: (idx: number | null) => void;
  confirmDeleteSelected: boolean;
  setConfirmDeleteSelected: (confirm: boolean) => void;
  insertPdfInputRef: React.RefObject<HTMLInputElement | null>;
  insertImgInputRef: React.RefObject<HTMLInputElement | null>;
  onInsertPdfAtPosition: (file: File) => Promise<void>;
  onInsertImageAsPage: (file: File) => Promise<void>;
  onRotateSelected: (delta: number) => void;
  onDuplicateSelected: () => void;
  onInsertBlank: (kind: 'blank-a4' | 'blank-letter') => void;
  onExtractSelected: () => Promise<void>;
  onDeleteSelected: () => void;
  onToggleSelect: (idx: number) => void;
  onMovePage: (from: number, to: number) => void;
}

export const PdfOrganizePagesTab: React.FC<PdfOrganizePagesTabProps> = ({
  pdfDoc,
  pages,
  selectedIndices,
  busy,
  dragIdx,
  setDragIdx,
  confirmDeleteSelected,
  setConfirmDeleteSelected,
  insertPdfInputRef,
  insertImgInputRef,
  onInsertPdfAtPosition,
  onInsertImageAsPage,
  onRotateSelected,
  onDuplicateSelected,
  onInsertBlank,
  onExtractSelected,
  onDeleteSelected,
  onToggleSelect,
  onMovePage,
}) => {
  return (
    <div className="space-y-4">
      <input
        ref={insertPdfInputRef}
        type="file"
        accept=".pdf,application/pdf"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void onInsertPdfAtPosition(file);
        }}
      />
      <input
        ref={insertImgInputRef}
        type="file"
        accept="image/png,image/jpeg,.png,.jpg,.jpeg"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void onInsertImageAsPage(file);
        }}
      />

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
        <button
          type="button"
          onClick={() => onRotateSelected(-90)}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        >
          <RotateCcw className="h-3.5 w-3.5" /> Rotate Left
        </button>
        <button
          type="button"
          onClick={() => onRotateSelected(90)}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        >
          <RotateCw className="h-3.5 w-3.5" /> Rotate Right
        </button>
        <button
          type="button"
          onClick={onDuplicateSelected}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        >
          <Copy className="h-3.5 w-3.5" /> Duplicate
        </button>
        <button
          type="button"
          onClick={() => onInsertBlank('blank-a4')}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        >
          <FilePlus className="h-3.5 w-3.5" /> + Blank A4
        </button>
        <button
          type="button"
          onClick={() => onInsertBlank('blank-letter')}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        >
          <FilePlus className="h-3.5 w-3.5" /> + Blank Letter
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => insertPdfInputRef.current?.click()}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300"
        >
          <FilePlus className="h-3.5 w-3.5" /> Insert PDF...
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => insertImgInputRef.current?.click()}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300"
        >
          <FileImage className="h-3.5 w-3.5" /> Insert Image Page...
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void onExtractSelected()}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        >
          <Scissors className="h-3.5 w-3.5" /> Extract Selected
        </button>
        {!confirmDeleteSelected ? (
          <button
            type="button"
            disabled={selectedIndices.length === 0}
            onClick={() => setConfirmDeleteSelected(true)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
          >
            <Trash2 className="h-3.5 w-3.5" /> Delete Selected
          </button>
        ) : (
          <button
            type="button"
            onClick={onDeleteSelected}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-bold text-white hover:bg-rose-700"
          >
            Confirm Delete ({selectedIndices.length})
          </button>
        )}
      </div>

      <p className="text-xs text-slate-500 dark:text-slate-400">
        Drag and drop cards or use arrow buttons to reorder pages. Click cards to select for rotation, duplication, extraction, insertion point, or deletion.
      </p>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
        {pages.map((p, idx) => (
          <div
            key={p.key}
            draggable
            onDragStart={() => setDragIdx(idx)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (dragIdx !== null) onMovePage(dragIdx, idx);
              setDragIdx(null);
            }}
            onClick={() => onToggleSelect(idx)}
            className={`group flex cursor-pointer flex-col items-center rounded-xl border p-3 transition-colors ${
              p.selected
                ? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/30'
                : 'border-slate-200 bg-slate-50/70 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:bg-slate-800/70'
            }`}
          >
            <div className="mb-2 flex w-full items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              <span className="tabular-nums">#{idx + 1}</span>
              <span
                className={`flex h-5 w-5 items-center justify-center rounded border ${
                  p.selected
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900'
                }`}
              >
                {p.selected && <Check className="h-3 w-3" />}
              </span>
            </div>

            <MiniPageThumb
              pdfDoc={pdfDoc}
              pageNumber={typeof p.sourceIndex === 'number' ? p.sourceIndex + 1 : null}
              rotationDeg={p.extraRotationDeg}
            />

            <span className="mt-2 truncate text-[11px] font-medium text-slate-700 dark:text-slate-300">
              {p.label}
              {p.extraRotationDeg !== 0 ? ` (+${p.extraRotationDeg}°)` : ''}
            </span>

            <div className="mt-2 flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                disabled={idx === 0}
                onClick={() => onMovePage(idx, idx - 1)}
                aria-label={`Move page ${idx + 1} up`}
                className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={idx === pages.length - 1}
                onClick={() => onMovePage(idx, idx + 1)}
                aria-label={`Move page ${idx + 1} down`}
                className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
