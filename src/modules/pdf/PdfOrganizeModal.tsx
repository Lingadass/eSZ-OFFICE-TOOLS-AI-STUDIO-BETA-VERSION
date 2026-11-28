import React, {useEffect, useRef, useState} from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Crop,
  FileImage,
  FilePlus,
  Layers,
  Maximize2,
  Minimize2,
  RotateCcw,
  RotateCw,
  Scissors,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type {OfficeFileRecord} from '../../core/types';
import {formatBytes} from '../../core/storage/fileRules';
import {loadFileBlob} from '../../core/storage/fileRepository';
import {compressPdfWithQpdf} from './pdfEngine';
import {
  extractPdfPagesBytes,
  flattenPdfBytes,
  mergePdfBytes,
  parsePageRange,
  readPdfMetadata,
  reorderAndTransformPdfBytes,
  splitIntoChunkSpecs,
  updatePdfMetadata,
} from './pdfPure';
import {
  PDF_PAGE_SIZE_PRESETS,
  cropPagesBytes,
  deskewPagesBytes,
  insertImageAsPageBytes,
  insertPagesFromPdfBytes,
  resizePagesBytes,
} from './pdfPageOps';
import type {PdfMetadataInfo, PdfPageCropBox} from './pdfTypes';

interface OrganizePageItem {
  key: string;
  sourceIndex: number | 'blank-a4' | 'blank-letter';
  label: string;
  extraRotationDeg: number;
  selected: boolean;
}

interface PdfOrganizeModalProps {
  open: boolean;
  onClose: () => void;
  fileName: string;
  pdfBytes: Uint8Array;
  pdfDoc: PDFDocumentProxy | null;
  initialPage?: number;
  vaultPdfFiles: OfficeFileRecord[];
  onApplyBytes: (nextBytes: Uint8Array, summary: string) => void;
  onCreateNewPdf: (name: string, bytes: Uint8Array) => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

type GeometryScope = 'current' | 'all' | 'range';
type CropDragEdge = 'top' | 'right' | 'bottom' | 'left';

const MM_TO_PT = 72 / 25.4;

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

export const PdfOrganizeModal: React.FC<PdfOrganizeModalProps> = ({
  open,
  onClose,
  fileName,
  pdfBytes,
  pdfDoc,
  initialPage = 1,
  vaultPdfFiles,
  onApplyBytes,
  onCreateNewPdf,
  onToast,
}) => {
  const [section, setSection] = useState<'pages' | 'geometry' | 'merge' | 'split' | 'optimize'>('pages');
  const [busy, setBusy] = useState(false);

  // Pages state
  const [pages, setPages] = useState<OrganizePageItem[]>([]);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false);
  const insertPdfInputRef = useRef<HTMLInputElement | null>(null);
  const insertImgInputRef = useRef<HTMLInputElement | null>(null);

  // Crop / Resize / Deskew state (Phase 2)
  const [geometryTool, setGeometryTool] = useState<'crop' | 'resize' | 'deskew'>('crop');
  const [previewPage, setPreviewPage] = useState<number>(initialPage);
  const [geometryScope, setGeometryScope] = useState<GeometryScope>('current');
  const [geometryRange, setGeometryRange] = useState('1-2');
  const [cropBox, setCropBox] = useState<PdfPageCropBox>({top: 0.05, right: 0.05, bottom: 0.05, left: 0.05});
  const [resizePreset, setResizePreset] = useState<string>('a4');
  const [customWidthMm, setCustomWidthMm] = useState<number>(210);
  const [customHeightMm, setCustomHeightMm] = useState<number>(297);
  const [scaleContent, setScaleContent] = useState<boolean>(true);
  const [deskewAngle, setDeskewAngle] = useState<number>(0);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const draggingEdgeRef = useRef<CropDragEdge | null>(null);

  // Merge state
  const [mergeSelectedIds, setMergeSelectedIds] = useState<string[]>([]);
  const [mergeLocalFiles, setMergeLocalFiles] = useState<File[]>([]);

  // Split state
  const [splitMode, setSplitMode] = useState<'chunks' | 'range'>('chunks');
  const [pagesPerChunk, setPagesPerChunk] = useState(1);
  const [rangeSpec, setRangeSpec] = useState('1-2');

  // Metadata state
  const [meta, setMeta] = useState<PdfMetadataInfo>({
    title: '',
    author: '',
    subject: '',
    keywords: '',
    creator: 'eSZ OFFICE',
  });

  const numPages = pdfDoc?.numPages ?? 0;

  useEffect(() => {
    if (!open) return;
    setPages(
      Array.from({length: numPages}, (_, i) => ({
        key: `orig_${i}_${Date.now()}`,
        sourceIndex: i,
        label: `Page ${i + 1}`,
        extraRotationDeg: 0,
        selected: false,
      })),
    );
    setConfirmDeleteSelected(false);
    setMergeSelectedIds([]);
    setMergeLocalFiles([]);
    setPreviewPage(Math.min(Math.max(1, initialPage), Math.max(1, numPages)));
    setCropBox({top: 0.05, right: 0.05, bottom: 0.05, left: 0.05});
    setDeskewAngle(0);
    void readPdfMetadata(pdfBytes).then(setMeta).catch(() => undefined);
  }, [open, numPages, pdfBytes, initialPage]);

  // Render live page preview canvas when in Crop / Resize / Deskew tab
  useEffect(() => {
    if (!open || section !== 'geometry' || !pdfDoc) return;
    let cancelled = false;
    const clampedPage = Math.min(Math.max(1, previewPage), Math.max(1, pdfDoc.numPages));

    const drawPreview = async () => {
      try {
        const page = await pdfDoc.getPage(clampedPage);
        if (cancelled) return;
        const unscaled = page.getViewport({scale: 1});
        const scale = Math.min(340 / Math.max(1, unscaled.width), 390 / Math.max(1, unscaled.height));
        const viewport = page.getViewport({scale});
        const canvas = previewCanvasRef.current;
        if (!canvas || cancelled) return;
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({canvasContext: ctx, viewport, canvas}).promise;
      } catch {
        // Ignore cancelled preview render
      }
    };
    void drawPreview();
    return () => {
      cancelled = true;
    };
  }, [open, section, pdfDoc, previewPage]);

  if (!open) return null;

  const selectedIndices = pages
    .map((p, idx) => (p.selected ? idx : -1))
    .filter((i) => i >= 0);

  const toggleSelect = (idx: number) => {
    setConfirmDeleteSelected(false);
    setPages((prev) => prev.map((p, i) => (i === idx ? {...p, selected: !p.selected} : p)));
  };

  const rotateSelected = (delta: number) => {
    if (selectedIndices.length === 0) {
      onToast('Select one or more pages first.', 'info');
      return;
    }
    setPages((prev) =>
      prev.map((p) =>
        p.selected ? {...p, extraRotationDeg: (p.extraRotationDeg + delta + 360) % 360} : p,
      ),
    );
  };

  const duplicateSelected = () => {
    if (selectedIndices.length === 0) {
      onToast('Select one or more pages to duplicate.', 'info');
      return;
    }
    const stamp = Date.now();
    setPages((prev) => {
      const next: OrganizePageItem[] = [];
      prev.forEach((p, idx) => {
        next.push(p);
        if (p.selected) {
          next.push({
            ...p,
            key: `dup_${idx}_${stamp}_${Math.random().toString(36).slice(2, 6)}`,
            label: `${p.label} (Copy)`,
            selected: false,
          });
        }
      });
      return next;
    });
  };

  const deleteSelected = () => {
    if (selectedIndices.length === 0) return;
    if (selectedIndices.length >= pages.length) {
      onToast('A PDF must keep at least 1 page.', 'warning');
      setConfirmDeleteSelected(false);
      return;
    }
    setPages((prev) => prev.filter((p) => !p.selected));
    setConfirmDeleteSelected(false);
  };

  const insertBlank = (kind: 'blank-a4' | 'blank-letter') => {
    const newItem: OrganizePageItem = {
      key: `blank_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sourceIndex: kind,
      label: kind === 'blank-a4' ? 'Blank A4' : 'Blank Letter',
      extraRotationDeg: 0,
      selected: false,
    };
    const lastSel = selectedIndices[selectedIndices.length - 1];
    if (lastSel !== undefined) {
      setPages((prev) => [
        ...prev.slice(0, lastSel + 1),
        newItem,
        ...prev.slice(lastSel + 1),
      ]);
    } else {
      setPages((prev) => [...prev, newItem]);
    }
  };

  const handleInsertPdfAtPosition = async (file: File) => {
    setBusy(true);
    try {
      const donorBytes = new Uint8Array(await file.arrayBuffer());
      const lastSel = selectedIndices[selectedIndices.length - 1];
      const insertAt = lastSel !== undefined ? lastSel + 1 : numPages;
      const nextBytes = await insertPagesFromPdfBytes(pdfBytes, donorBytes, insertAt);
      onApplyBytes(nextBytes, `Inserted pages from "${file.name}" at position ${insertAt + 1}`);
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to insert PDF pages.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleInsertImageAsPage = async (file: File) => {
    setBusy(true);
    try {
      const imgBytes = new Uint8Array(await file.arrayBuffer());
      const isPng = file.type.includes('png') || /\.png$/i.test(file.name);
      const lastSel = selectedIndices[selectedIndices.length - 1];
      const insertAt = lastSel !== undefined ? lastSel + 1 : numPages;
      const nextBytes = await insertImageAsPageBytes(pdfBytes, imgBytes, isPng, insertAt);
      onApplyBytes(nextBytes, `Inserted image "${file.name}" as page ${insertAt + 1}`);
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to insert image as page (use PNG or JPEG).', 'error');
    } finally {
      setBusy(false);
    }
  };

  const movePage = (from: number, to: number) => {
    if (to < 0 || to >= pages.length || from === to) return;
    setPages((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(from, 1);
      copy.splice(to, 0, moved);
      return copy;
    });
  };

  const handleApplyPageOrder = async () => {
    setBusy(true);
    try {
      const nextBytes = await reorderAndTransformPdfBytes(
        pdfBytes,
        pages.map((p) => ({
          sourceIndex: p.sourceIndex,
          extraRotationDeg: p.extraRotationDeg,
        })),
      );
      onApplyBytes(nextBytes, 'Updated page organization');
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update pages.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleExtractSelected = async () => {
    const origTargets = pages
      .filter((p) => p.selected && typeof p.sourceIndex === 'number')
      .map((p) => p.sourceIndex as number);
    if (origTargets.length === 0) {
      onToast('Select original pages to extract.', 'info');
      return;
    }
    setBusy(true);
    try {
      const extracted = await extractPdfPagesBytes(pdfBytes, origTargets);
      const base = fileName.replace(/\.pdf$/i, '');
      await onCreateNewPdf(`${base} (Extracted).pdf`, extracted);
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Extract failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  // Resolve target 0-based page indices for Crop / Resize / Deskew
  const resolveGeometryTargets = (): number[] => {
    if (geometryScope === 'all') {
      return Array.from({length: numPages}, (_, i) => i);
    }
    if (geometryScope === 'range') {
      return parsePageRange(geometryRange, numPages);
    }
    const clamped = Math.min(Math.max(1, previewPage), Math.max(1, numPages));
    return numPages > 0 ? [clamped - 1] : [];
  };

  const handleCropPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const edge = draggingEdgeRef.current;
    const container = previewContainerRef.current;
    if (!edge || !container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    const rx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ry = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));

    setCropBox((prev) => {
      if (edge === 'top') {
        return {...prev, top: Math.max(0, Math.min(0.45, Math.min(ry, 1 - prev.bottom - 0.1)))};
      }
      if (edge === 'bottom') {
        const bottom = 1 - ry;
        return {...prev, bottom: Math.max(0, Math.min(0.45, Math.min(bottom, 1 - prev.top - 0.1)))};
      }
      if (edge === 'left') {
        return {...prev, left: Math.max(0, Math.min(0.45, Math.min(rx, 1 - prev.right - 0.1)))};
      }
      const right = 1 - rx;
      return {...prev, right: Math.max(0, Math.min(0.45, Math.min(right, 1 - prev.left - 0.1)))};
    });
  };

  const handleApplyCrop = async () => {
    const targets = resolveGeometryTargets();
    if (targets.length === 0) {
      onToast('Enter a valid page range to crop.', 'warning');
      return;
    }
    setBusy(true);
    try {
      const nextBytes = await cropPagesBytes(pdfBytes, cropBox, targets);
      onApplyBytes(
        nextBytes,
        `Cropped ${targets.length} page${targets.length > 1 ? 's' : ''}`,
      );
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to crop pages.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyResize = async () => {
    const targets = resolveGeometryTargets();
    if (targets.length === 0) {
      onToast('Enter a valid page range to resize.', 'warning');
      return;
    }
    const presetObj = PDF_PAGE_SIZE_PRESETS.find((p) => p.id === resizePreset);
    const widthPt = presetObj ? presetObj.widthPt : customWidthMm * MM_TO_PT;
    const heightPt = presetObj ? presetObj.heightPt : customHeightMm * MM_TO_PT;

    setBusy(true);
    try {
      const nextBytes = await resizePagesBytes(pdfBytes, widthPt, heightPt, targets, scaleContent);
      onApplyBytes(
        nextBytes,
        `Resized ${targets.length} page${targets.length > 1 ? 's' : ''} to ${presetObj ? presetObj.id.toUpperCase() : `${customWidthMm}×${customHeightMm} mm`}`,
      );
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to resize pages.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyDeskew = async () => {
    const targets = resolveGeometryTargets();
    if (targets.length === 0) {
      onToast('Enter a valid page range to deskew.', 'warning');
      return;
    }
    if (Math.abs(deskewAngle) < 0.05) {
      onToast('Adjust the deskew angle slider first.', 'info');
      return;
    }
    setBusy(true);
    try {
      const nextBytes = await deskewPagesBytes(pdfBytes, targets, deskewAngle);
      onApplyBytes(
        nextBytes,
        `Deskewed ${targets.length} page${targets.length > 1 ? 's' : ''} by ${deskewAngle > 0 ? '+' : ''}${deskewAngle.toFixed(1)}°`,
      );
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to deskew pages.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleMerge = async (mode: 'append' | 'new') => {
    if (mergeSelectedIds.length === 0 && mergeLocalFiles.length === 0) {
      onToast('Choose at least one PDF to merge.', 'info');
      return;
    }
    setBusy(true);
    try {
      const buffers: Uint8Array[] = [pdfBytes];
      for (const id of mergeSelectedIds) {
        const blob = await loadFileBlob(id);
        if (blob) {
          buffers.push(new Uint8Array(await blob.arrayBuffer()));
        }
      }
      for (const f of mergeLocalFiles) {
        buffers.push(new Uint8Array(await f.arrayBuffer()));
      }
      const merged = await mergePdfBytes(buffers);
      if (mode === 'append') {
        onApplyBytes(merged, 'Merged PDFs');
      } else {
        const base = fileName.replace(/\.pdf$/i, '');
        await onCreateNewPdf(`${base} (Merged).pdf`, merged);
      }
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Merge failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSplit = async () => {
    setBusy(true);
    try {
      const base = fileName.replace(/\.pdf$/i, '');
      if (splitMode === 'chunks') {
        const groups = splitIntoChunkSpecs(numPages, pagesPerChunk);
        for (let i = 0; i < groups.length; i++) {
          const out = await extractPdfPagesBytes(pdfBytes, groups[i]);
          await onCreateNewPdf(`${base} - Part ${i + 1}.pdf`, out);
        }
        onToast(`Created ${groups.length} split PDF files in vault`, 'success');
      } else {
        const indices = parsePageRange(rangeSpec, numPages);
        if (indices.length === 0) {
          onToast('Enter a valid page range (e.g. 1-3, 5).', 'warning');
          setBusy(false);
          return;
        }
        const out = await extractPdfPagesBytes(pdfBytes, indices);
        await onCreateNewPdf(`${base} (${rangeSpec}).pdf`, out);
      }
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Split failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCompress = async () => {
    setBusy(true);
    try {
      const before = pdfBytes.byteLength;
      const compressed = await compressPdfWithQpdf(pdfBytes);
      const after = compressed.byteLength;
      onApplyBytes(
        compressed,
        `Compressed PDF (${formatBytes(before)} -> ${formatBytes(after)})`,
      );
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Compression failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleFlatten = async () => {
    setBusy(true);
    try {
      const flattened = await flattenPdfBytes(pdfBytes);
      onApplyBytes(flattened, 'Flattened interactive form fields into static PDF');
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Flatten failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveMetadata = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const updated = await updatePdfMetadata(pdfBytes, meta);
      onApplyBytes(updated, 'Updated PDF metadata');
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save metadata.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Organize PDF pages and properties"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 sm:p-6"
    >
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Organize & Optimize PDF
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {fileName} — {numPages} pages ({formatBytes(pdfBytes.byteLength)})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Organize modal"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Section Tabs */}
        <div className="flex flex-wrap gap-1.5 border-b border-slate-200 bg-slate-50 px-5 py-2.5 dark:border-slate-800 dark:bg-slate-950">
          {(
            [
              ['pages', 'Pages & Reorder', Layers],
              ['geometry', 'Crop, Resize & Deskew', Crop],
              ['merge', 'Merge PDFs', FilePlus],
              ['split', 'Split & Extract', Scissors],
              ['optimize', 'Compress, Flatten & Metadata', Minimize2],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              data-organize-tab={id}
              onClick={() => setSection(id)}
              className={`inline-flex min-h-[38px] items-center gap-2 whitespace-nowrap rounded-xl px-3.5 text-xs font-semibold transition-colors ${
                section === id
                  ? 'bg-blue-700 text-white dark:bg-blue-600'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {section === 'pages' && (
            <div className="space-y-4">
              {/* Hidden inputs for inserting another PDF or image as page */}
              <input
                ref={insertPdfInputRef}
                type="file"
                accept=".pdf,application/pdf"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleInsertPdfAtPosition(file);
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
                  if (file) void handleInsertImageAsPage(file);
                }}
              />

              {/* Action bar */}
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                <button
                  type="button"
                  onClick={() => rotateSelected(-90)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Rotate Left
                </button>
                <button
                  type="button"
                  onClick={() => rotateSelected(90)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <RotateCw className="h-3.5 w-3.5" /> Rotate Right
                </button>
                <button
                  type="button"
                  onClick={duplicateSelected}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <Copy className="h-3.5 w-3.5" /> Duplicate
                </button>
                <button
                  type="button"
                  onClick={() => insertBlank('blank-a4')}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <FilePlus className="h-3.5 w-3.5" /> + Blank A4
                </button>
                <button
                  type="button"
                  onClick={() => insertBlank('blank-letter')}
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
                  onClick={() => void handleExtractSelected()}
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
                    onClick={deleteSelected}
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
                      if (dragIdx !== null) movePage(dragIdx, idx);
                      setDragIdx(null);
                    }}
                    onClick={() => toggleSelect(idx)}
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

                    <div
                      className="mt-2 flex items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => movePage(idx, idx - 1)}
                        aria-label={`Move page ${idx + 1} up`}
                        className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === pages.length - 1}
                        onClick={() => movePage(idx, idx + 1)}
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
          )}

          {section === 'geometry' && (
            <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
              {/* Live Interactive Page Preview */}
              <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-slate-100/80 p-4 dark:border-slate-800 dark:bg-slate-950">
                <div className="mb-3 flex w-full items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-semibold">
                    {geometryTool === 'crop'
                      ? 'Drag blue edges to adjust CropBox'
                      : geometryTool === 'deskew'
                        ? `Straighten preview (${deskewAngle > 0 ? '+' : ''}${deskewAngle.toFixed(1)}°)`
                        : 'Page Preview'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <label htmlFor="geometry-preview-page" className="text-[11px] text-slate-500">
                      Page
                    </label>
                    <input
                      id="geometry-preview-page"
                      type="number"
                      min={1}
                      max={Math.max(1, numPages)}
                      value={previewPage}
                      onChange={(e) =>
                        setPreviewPage(
                          Math.min(Math.max(1, Number(e.target.value) || 1), Math.max(1, numPages)),
                        )
                      }
                      className="h-7 w-14 rounded-lg border border-slate-200 bg-white px-2 text-center text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900"
                    />
                    <span className="text-[11px] text-slate-400">/ {numPages}</span>
                  </div>
                </div>

                <div
                  ref={previewContainerRef}
                  data-testid="pdf-crop-preview-container"
                  onPointerMove={handleCropPointerMove}
                  onPointerUp={() => {
                    draggingEdgeRef.current = null;
                  }}
                  onPointerLeave={() => {
                    draggingEdgeRef.current = null;
                  }}
                  className="relative inline-block select-none overflow-hidden rounded border border-slate-300 bg-white shadow-md dark:border-slate-700"
                >
                  <canvas
                    ref={previewCanvasRef}
                    style={{
                      transform:
                        geometryTool === 'deskew' && Math.abs(deskewAngle) >= 0.05
                          ? `rotate(${deskewAngle}deg)`
                          : undefined,
                      transition: 'transform 80ms linear',
                    }}
                    className="block max-h-[390px] max-w-[340px]"
                  />

                  {/* Visual CropBox overlay + 4 draggable edge handles */}
                  {geometryTool === 'crop' && (
                    <div className="pointer-events-none absolute inset-0">
                      {/* Shaded cropped-away margins */}
                      <div
                        className="absolute inset-x-0 top-0 bg-slate-950/45"
                        style={{height: `${cropBox.top * 100}%`}}
                      />
                      <div
                        className="absolute inset-x-0 bottom-0 bg-slate-950/45"
                        style={{height: `${cropBox.bottom * 100}%`}}
                      />
                      <div
                        className="absolute left-0 bg-slate-950/45"
                        style={{
                          top: `${cropBox.top * 100}%`,
                          bottom: `${cropBox.bottom * 100}%`,
                          width: `${cropBox.left * 100}%`,
                        }}
                      />
                      <div
                        className="absolute right-0 bg-slate-950/45"
                        style={{
                          top: `${cropBox.top * 100}%`,
                          bottom: `${cropBox.bottom * 100}%`,
                          width: `${cropBox.right * 100}%`,
                        }}
                      />

                      {/* Active CropBox frame with interactive handles */}
                      <div
                        style={{
                          top: `${cropBox.top * 100}%`,
                          right: `${cropBox.right * 100}%`,
                          bottom: `${cropBox.bottom * 100}%`,
                          left: `${cropBox.left * 100}%`,
                        }}
                        className="absolute border-2 border-blue-500"
                      >
                        <button
                          type="button"
                          aria-label="Drag top crop edge"
                          onPointerDown={(e) => {
                            e.currentTarget.setPointerCapture(e.pointerId);
                            draggingEdgeRef.current = 'top';
                          }}
                          className="pointer-events-auto absolute -top-2 left-1/2 h-3.5 w-10 -translate-x-1/2 cursor-ns-resize rounded-full border border-white bg-blue-600 shadow"
                        />
                        <button
                          type="button"
                          aria-label="Drag bottom crop edge"
                          onPointerDown={(e) => {
                            e.currentTarget.setPointerCapture(e.pointerId);
                            draggingEdgeRef.current = 'bottom';
                          }}
                          className="pointer-events-auto absolute -bottom-2 left-1/2 h-3.5 w-10 -translate-x-1/2 cursor-ns-resize rounded-full border border-white bg-blue-600 shadow"
                        />
                        <button
                          type="button"
                          aria-label="Drag left crop edge"
                          onPointerDown={(e) => {
                            e.currentTarget.setPointerCapture(e.pointerId);
                            draggingEdgeRef.current = 'left';
                          }}
                          className="pointer-events-auto absolute -left-2 top-1/2 h-10 w-3.5 -translate-y-1/2 cursor-ew-resize rounded-full border border-white bg-blue-600 shadow"
                        />
                        <button
                          type="button"
                          aria-label="Drag right crop edge"
                          onPointerDown={(e) => {
                            e.currentTarget.setPointerCapture(e.pointerId);
                            draggingEdgeRef.current = 'right';
                          }}
                          className="pointer-events-auto absolute -right-2 top-1/2 h-10 w-3.5 -translate-y-1/2 cursor-ew-resize rounded-full border border-white bg-blue-600 shadow"
                        />
                      </div>
                    </div>
                  )}

                  {/* Deskew alignment reference grid */}
                  {geometryTool === 'deskew' && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0"
                      style={{
                        backgroundImage:
                          'linear-gradient(to right, rgba(37,99,235,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(37,99,235,0.22) 1px, transparent 1px)',
                        backgroundSize: '28px 28px',
                      }}
                    />
                  )}
                </div>
              </div>

              {/* Right Controls Panel */}
              <div className="space-y-4">
                {/* Sub-tool switcher */}
                <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-950">
                  {(
                    [
                      ['crop', 'Crop', Crop],
                      ['resize', 'Resize', Maximize2],
                      ['deskew', 'Deskew', SlidersHorizontal],
                    ] as const
                  ).map(([id, label, Icon]) => (
                    <button
                      key={id}
                      type="button"
                      data-geometry-tool={id}
                      onClick={() => setGeometryTool(id)}
                      className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors ${
                        geometryTool === id
                          ? 'bg-blue-700 text-white dark:bg-blue-600'
                          : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {label}
                    </button>
                  ))}
                </div>

                {/* Page Scope Selector */}
                <div className="space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Apply To
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ['current', `Page ${previewPage}`],
                        ['all', `All (${numPages})`],
                        ['range', 'Range'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setGeometryScope(id)}
                        className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                          geometryScope === id
                            ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                            : 'border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {geometryScope === 'range' && (
                    <input
                      type="text"
                      value={geometryRange}
                      onChange={(e) => setGeometryRange(e.target.value)}
                      placeholder="e.g. 1-3, 5"
                      className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                    />
                  )}
                </div>

                {/* Crop Controls */}
                {geometryTool === 'crop' && (
                  <div className="space-y-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                        Crop Margins (% inset)
                      </h3>
                      <button
                        type="button"
                        onClick={() => setCropBox({top: 0, right: 0, bottom: 0, left: 0})}
                        className="text-[11px] font-semibold text-blue-600 hover:underline dark:text-blue-400"
                      >
                        Reset
                      </button>
                    </div>
                    {(
                      [
                        ['top', 'Top'],
                        ['right', 'Right'],
                        ['bottom', 'Bottom'],
                        ['left', 'Left'],
                      ] as const
                    ).map(([side, label]) => (
                      <label key={side} className="block space-y-1 text-xs">
                        <div className="flex justify-between text-slate-600 dark:text-slate-300">
                          <span>{label}</span>
                          <span className="tabular-nums font-semibold">
                            {Math.round(cropBox[side] * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={45}
                          step={1}
                          value={Math.round(cropBox[side] * 100)}
                          onChange={(e) =>
                            setCropBox((prev) => ({
                              ...prev,
                              [side]: Math.max(0, Math.min(0.45, Number(e.target.value) / 100)),
                            }))
                          }
                          className="w-full accent-blue-600"
                        />
                      </label>
                    ))}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleApplyCrop()}
                      className="mt-1 min-h-[40px] w-full rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                    >
                      {busy ? 'Cropping...' : 'Apply Page Crop'}
                    </button>
                  </div>
                )}

                {/* Resize Controls */}
                {geometryTool === 'resize' && (
                  <div className="space-y-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
                    <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      Target Page Size
                    </h3>
                    <select
                      aria-label="Target page size preset"
                      value={resizePreset}
                      onChange={(e) => setResizePreset(e.target.value)}
                      className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                    >
                      {PDF_PAGE_SIZE_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                      <option value="custom">Custom (millimeters)</option>
                    </select>

                    {resizePreset === 'custom' && (
                      <div className="grid grid-cols-2 gap-2">
                        <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                          Width (mm)
                          <input
                            type="number"
                            min={40}
                            max={1200}
                            value={customWidthMm}
                            onChange={(e) => setCustomWidthMm(Math.max(40, Number(e.target.value) || 210))}
                            className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                          />
                        </label>
                        <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                          Height (mm)
                          <input
                            type="number"
                            min={40}
                            max={1200}
                            value={customHeightMm}
                            onChange={(e) => setCustomHeightMm(Math.max(40, Number(e.target.value) || 297))}
                            className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                          />
                        </label>
                      </div>
                    )}

                    <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={scaleContent}
                        onChange={(e) => setScaleContent(e.target.checked)}
                        className="h-4 w-4 accent-blue-600"
                      />
                      Scale existing content proportionally to fit
                    </label>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleApplyResize()}
                      className="min-h-[40px] w-full rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                    >
                      {busy ? 'Resizing...' : 'Apply Page Resize'}
                    </button>
                  </div>
                )}

                {/* Deskew Controls */}
                {geometryTool === 'deskew' && (
                  <div className="space-y-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                        Deskew Angle (-15° to +15°)
                      </h3>
                      <button
                        type="button"
                        onClick={() => setDeskewAngle(0)}
                        className="text-[11px] font-semibold text-blue-600 hover:underline dark:text-blue-400"
                      >
                        Reset 0°
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Use the blue alignment grid to straighten crooked scanned pages before committing.
                    </p>
                    <input
                      type="range"
                      aria-label="Deskew angle in degrees"
                      min={-15}
                      max={15}
                      step={0.5}
                      value={deskewAngle}
                      onChange={(e) => setDeskewAngle(Number(e.target.value))}
                      className="w-full accent-blue-600"
                    />
                    <div className="flex items-center justify-between text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                      <span>-15°</span>
                      <span className="rounded bg-blue-50 px-2 py-0.5 text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                        {deskewAngle > 0 ? '+' : ''}
                        {deskewAngle.toFixed(1)}°
                      </span>
                      <span>+15°</span>
                    </div>
                    <button
                      type="button"
                      disabled={busy || Math.abs(deskewAngle) < 0.05}
                      onClick={() => void handleApplyDeskew()}
                      className="min-h-[40px] w-full rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                    >
                      {busy ? 'Deskewing...' : 'Apply Deskew'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {section === 'merge' && (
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
                  onClick={() => void handleMerge('append')}
                  className="min-h-[42px] rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600"
                >
                  Append into Current PDF
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleMerge('new')}
                  className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Save as New Merged PDF
                </button>
              </div>
            </div>
          )}

          {section === 'split' && (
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
                onClick={() => void handleSplit()}
                className="min-h-[42px] rounded-xl bg-blue-700 px-5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
              >
                {busy ? 'Splitting...' : 'Split & Save to Local Vault'}
              </button>
            </div>
          )}

          {section === 'optimize' && (
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="space-y-4 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Compress & Flatten
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Recompress object streams locally via qpdf WebAssembly or flatten interactive AcroForm fields into static page artwork.
                </p>
                <div className="flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCompress()}
                    className="min-h-[40px] rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                  >
                    {busy ? 'Working...' : 'Compress PDF Streams'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleFlatten()}
                    className="min-h-[40px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Flatten Forms
                  </button>
                </div>
              </div>

              <form
                onSubmit={(e) => void handleSaveMetadata(e)}
                className="space-y-3 rounded-2xl border border-slate-200 p-4 dark:border-slate-800"
              >
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Document Metadata
                </h3>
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
          )}
        </div>

        {/* Footer for Pages tab */}
        {section === 'pages' && (
          <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleApplyPageOrder()}
              className="min-h-[40px] rounded-xl bg-blue-700 px-5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              {busy ? 'Applying...' : 'Apply Page Changes'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
