import React, {useEffect, useRef, useState} from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import {Crop, FilePlus, Layers, Minimize2, Scissors, X} from 'lucide-react';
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
import {PdfOrganizePagesTab, type OrganizePageItem} from './PdfOrganizePagesTab';
import {
  PdfOrganizeGeometryTab,
  type CropDragEdge,
  type GeometryScope,
} from './PdfOrganizeGeometryTab';
import {PdfOrganizeToolsTabs} from './PdfOrganizeToolsTabs';
import {releaseCanvas} from './pdfPhase04Shared';
import {usePdfModalA11y} from './usePdfModalA11y';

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

const MM_TO_PT = 72 / 25.4;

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

  const [pages, setPages] = useState<OrganizePageItem[]>([]);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false);
  const insertPdfInputRef = useRef<HTMLInputElement | null>(null);
  const insertImgInputRef = useRef<HTMLInputElement | null>(null);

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

  const [mergeSelectedIds, setMergeSelectedIds] = useState<string[]>([]);
  const [mergeLocalFiles, setMergeLocalFiles] = useState<File[]>([]);

  const [splitMode, setSplitMode] = useState<'chunks' | 'range'>('chunks');
  const [pagesPerChunk, setPagesPerChunk] = useState(1);
  const [rangeSpec, setRangeSpec] = useState('1-2');

  const [meta, setMeta] = useState<PdfMetadataInfo>({
    title: '',
    author: '',
    subject: '',
    keywords: '',
    creator: 'eSZ OFFICE',
  });

  const numPages = pdfDoc?.numPages ?? 0;

  usePdfModalA11y({open, busy, onClose});

  useEffect(() => {
    if (!open || section !== 'geometry') {
      releaseCanvas(previewCanvasRef.current);
    }
  }, [open, section]);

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

  useEffect(() => {
    if (!open || section !== 'geometry' || !pdfDoc) return;
    let cancelled = false;
    let renderTask: {cancel: () => void; promise: Promise<void>} | null = null;
    const clampedPage = Math.min(Math.max(1, previewPage), Math.max(1, pdfDoc.numPages));

    const drawPreview = async () => {
      let page: Awaited<ReturnType<PDFDocumentProxy['getPage']>> | null = null;
      try {
        page = await pdfDoc.getPage(clampedPage);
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
        renderTask = page.render({canvasContext: ctx, viewport, canvas});
        await renderTask.promise;
      } catch {
        // Ignore cancelled preview render
      } finally {
        page?.cleanup();
      }
    };
    void drawPreview();
    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // ignore
        }
      }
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
      onApplyBytes(nextBytes, `Cropped ${targets.length} page${targets.length > 1 ? 's' : ''}`);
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
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Organize &amp; Optimize PDF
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

        <div className="flex-1 overflow-y-auto p-5">
          {section === 'pages' && (
            <PdfOrganizePagesTab
              pdfDoc={pdfDoc}
              pages={pages}
              selectedIndices={selectedIndices}
              busy={busy}
              dragIdx={dragIdx}
              setDragIdx={setDragIdx}
              confirmDeleteSelected={confirmDeleteSelected}
              setConfirmDeleteSelected={setConfirmDeleteSelected}
              insertPdfInputRef={insertPdfInputRef}
              insertImgInputRef={insertImgInputRef}
              onInsertPdfAtPosition={handleInsertPdfAtPosition}
              onInsertImageAsPage={handleInsertImageAsPage}
              onRotateSelected={rotateSelected}
              onDuplicateSelected={duplicateSelected}
              onInsertBlank={insertBlank}
              onExtractSelected={handleExtractSelected}
              onDeleteSelected={deleteSelected}
              onToggleSelect={toggleSelect}
              onMovePage={movePage}
            />
          )}

          {section === 'geometry' && (
            <PdfOrganizeGeometryTab
              numPages={numPages}
              busy={busy}
              geometryTool={geometryTool}
              setGeometryTool={setGeometryTool}
              previewPage={previewPage}
              setPreviewPage={setPreviewPage}
              geometryScope={geometryScope}
              setGeometryScope={setGeometryScope}
              geometryRange={geometryRange}
              setGeometryRange={setGeometryRange}
              cropBox={cropBox}
              setCropBox={setCropBox}
              resizePreset={resizePreset}
              setResizePreset={setResizePreset}
              customWidthMm={customWidthMm}
              setCustomWidthMm={setCustomWidthMm}
              customHeightMm={customHeightMm}
              setCustomHeightMm={setCustomHeightMm}
              scaleContent={scaleContent}
              setScaleContent={setScaleContent}
              deskewAngle={deskewAngle}
              setDeskewAngle={setDeskewAngle}
              previewCanvasRef={previewCanvasRef}
              previewContainerRef={previewContainerRef}
              draggingEdgeRef={draggingEdgeRef}
              onCropPointerMove={handleCropPointerMove}
              onApplyCrop={handleApplyCrop}
              onApplyResize={handleApplyResize}
              onApplyDeskew={handleApplyDeskew}
            />
          )}

          {(section === 'merge' || section === 'split' || section === 'optimize') && (
            <PdfOrganizeToolsTabs
              section={section}
              busy={busy}
              numPages={numPages}
              vaultPdfFiles={vaultPdfFiles}
              mergeSelectedIds={mergeSelectedIds}
              setMergeSelectedIds={setMergeSelectedIds}
              setMergeLocalFiles={setMergeLocalFiles}
              onMerge={handleMerge}
              splitMode={splitMode}
              setSplitMode={setSplitMode}
              pagesPerChunk={pagesPerChunk}
              setPagesPerChunk={setPagesPerChunk}
              rangeSpec={rangeSpec}
              setRangeSpec={setRangeSpec}
              onSplit={handleSplit}
              onCompress={handleCompress}
              onFlatten={handleFlatten}
              meta={meta}
              setMeta={setMeta}
              onSaveMetadata={handleSaveMetadata}
            />
          )}
        </div>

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
