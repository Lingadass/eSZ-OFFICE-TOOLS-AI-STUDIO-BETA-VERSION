import React, {useRef} from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownToLine,
  ArrowUpToLine,
  Bold,
  Check,
  Copy,
  Crop,
  Download,
  FlipHorizontal2,
  FlipVertical2,
  Group,
  ImagePlus,
  Italic,
  Link2,
  Lock,
  Paintbrush,
  RotateCcw,
  RotateCw,
  Sparkles,
  Trash2,
  Underline,
  Ungroup,
  Unlock,
} from 'lucide-react';
import type {
  PdfAnnotationItem,
  PdfLineEndStyle,
  PdfMeasureUnit,
  PdfStrokeStyle,
  PdfToolDefaultStyle,
} from './pdfTypes';
import {getDefaultStyleForTool, useEditStore} from './useEditStore';
import {PDF_BUNDLED_FONT_FAMILIES, PDF_HIGHLIGHT_SWATCHES, PDF_STROKE_SWATCHES} from './pdfEditStrings';
import {getDefaultPointsPerUnit} from './pdfCoordUtils';
import {sanitizePdfExternalUrl} from './pdfViewerUtils';

export interface PdfPropertyBarProps {
  fileId: string;
  pageCount: number;
  onAutoDetectLinks?: () => void;
  onCommitContentEdits?: () => void;
  isCommittingContent?: boolean;
  onToast?: (message: string, variant?: 'success' | 'error' | 'info') => void;
}

export const PdfPropertyBar: React.FC<PdfPropertyBarProps> = ({
  fileId,
  pageCount,
  onAutoDetectLinks,
  onCommitContentEdits,
  isCommittingContent = false,
  onToast,
}) => {
  const docState = useEditStore((s) => s.docs[fileId]);
  const toolDefaults = useEditStore((s) => s.toolDefaults);
  const replaceImgInputRef = useRef<HTMLInputElement | null>(null);
  const replaceExistingImgInputRef = useRef<HTMLInputElement | null>(null);

  if (!docState) return null;

  const annotations = docState.history.present.annotations;
  const textEdits = docState.history.present.textEdits;
  const imageEdits = docState.history.present.imageEdits;
  const activeTextEdit = docState.activeTextEditId
    ? textEdits.find((t) => t.id === docState.activeTextEditId) ?? null
    : null;
  const activeImageEdit = docState.activeImageEditId
    ? imageEdits.find((i) => i.id === docState.activeImageEditId) ?? null
    : null;

  const pendingContentCount =
    textEdits.length +
    imageEdits.length +
    annotations.filter((a) => a.tool === 'add-text' || a.tool === 'whiteout').length;

  const renderApplyContentButton = () => {
    if (pendingContentCount === 0 || !onCommitContentEdits) return null;
    return (
      <button
        type="button"
        disabled={isCommittingContent}
        onClick={onCommitContentEdits}
        data-pdf-apply-content-edits="true"
        className="ml-auto flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50"
      >
        <Check className="h-3.5 w-3.5" />
        {isCommittingContent
          ? 'Applying...'
          : `Apply ${pendingContentCount} Content Edit${pendingContentCount === 1 ? '' : 's'}`}
      </button>
    );
  };

  // Contextual Bar A: Phase 2 In-Place Text Edit selected
  if (activeTextEdit) {
    const updateTextEdit = (patch: Partial<typeof activeTextEdit>) => {
      useEditStore.getState().upsertTextEdit(fileId, {...activeTextEdit, ...patch}, true);
    };
    return (
      <div
        data-pdf-property-bar="true"
        className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white/95 px-3 py-1.5 text-xs shadow-xs backdrop-blur dark:border-slate-800 dark:bg-slate-900/95"
      >
        <span className="rounded-md bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-800 dark:bg-blue-950/60 dark:text-blue-200">
          Edit Text (Beta)
        </span>
        <select
          aria-label="Edit text font family"
          value={activeTextEdit.fontFamily}
          onChange={(e) => updateTextEdit({fontFamily: e.target.value})}
          className="h-6 rounded border border-slate-200 bg-white px-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-800"
        >
          {PDF_BUNDLED_FONT_FAMILIES.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>
        <input
          type="number"
          aria-label="Edit text font size"
          min={6}
          max={96}
          value={Math.round(activeTextEdit.fontSize)}
          onChange={(e) =>
            updateTextEdit({fontSize: Math.max(6, Math.min(96, Number(e.target.value) || 11))})
          }
          className="h-6 w-12 rounded border border-slate-200 bg-white px-1 text-center text-[11px] dark:border-slate-700 dark:bg-slate-800"
        />
        <button
          type="button"
          title="Bold"
          onClick={() => updateTextEdit({bold: !activeTextEdit.bold})}
          className={`flex h-6 w-6 items-center justify-center rounded ${
            activeTextEdit.bold ? 'bg-blue-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Bold className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="Italic"
          onClick={() => updateTextEdit({italic: !activeTextEdit.italic})}
          className={`flex h-6 w-6 items-center justify-center rounded ${
            activeTextEdit.italic ? 'bg-blue-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Italic className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="Align Left"
          onClick={() => updateTextEdit({align: 'left'})}
          className={`flex h-6 w-6 items-center justify-center rounded ${
            (activeTextEdit.align ?? 'left') === 'left' ? 'bg-slate-200 dark:bg-slate-700' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <AlignLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="Align Center"
          onClick={() => updateTextEdit({align: 'center'})}
          className={`flex h-6 w-6 items-center justify-center rounded ${
            activeTextEdit.align === 'center' ? 'bg-slate-200 dark:bg-slate-700' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <AlignCenter className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="Align Right"
          onClick={() => updateTextEdit({align: 'right'})}
          className={`flex h-6 w-6 items-center justify-center rounded ${
            activeTextEdit.align === 'right' ? 'bg-slate-200 dark:bg-slate-700' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <AlignRight className="h-3.5 w-3.5" />
        </button>
        <label className="flex items-center gap-1 border-l border-slate-200 pl-2 text-[10px] text-slate-500 dark:border-slate-700">
          <span>Text</span>
          <input
            type="color"
            value={activeTextEdit.color || '#0F172A'}
            onChange={(e) => updateTextEdit({color: e.target.value})}
            className="h-5 w-5 cursor-pointer rounded border border-slate-200 p-0"
          />
        </label>
        {!activeTextEdit.isNewParagraph && (
          <label className="flex items-center gap-1 text-[10px] text-slate-500">
            <span>Cover</span>
            <input
              type="color"
              value={activeTextEdit.backgroundColor || '#FFFFFF'}
              onChange={(e) => updateTextEdit({backgroundColor: e.target.value})}
              className="h-5 w-5 cursor-pointer rounded border border-slate-200 p-0"
            />
          </label>
        )}
        <label className="flex cursor-pointer items-center gap-1 border-l border-slate-200 pl-2 text-[11px] text-slate-600 dark:border-slate-700 dark:text-slate-300">
          <input
            type="checkbox"
            checked={Boolean(activeTextEdit.invisibleTextLayer)}
            onChange={(e) => updateTextEdit({invisibleTextLayer: e.target.checked})}
            className="accent-blue-600"
          />
          OCR Layer
        </label>
        <button
          type="button"
          onClick={() => useEditStore.getState().deleteTextEdit(fileId, activeTextEdit.id)}
          className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
        >
          <RotateCcw className="h-3 w-3" /> Revert
        </button>
        {renderApplyContentButton()}
      </div>
    );
  }

  // Contextual Bar B: Phase 2 Existing PDF Image Edit selected
  if (activeImageEdit) {
    const updateImg = (patch: Partial<typeof activeImageEdit>) => {
      useEditStore.getState().upsertImageEdit(fileId, {...activeImageEdit, ...patch}, true);
    };
    const handleExtractPng = () => {
      const src = activeImageEdit.replacementDataUrl || activeImageEdit.originalImageDataUrl;
      if (!src) {
        onToast?.('Image preview is not available to extract yet.', 'error');
        return;
      }
      const a = document.createElement('a');
      a.href = src;
      a.download = `${activeImageEdit.objectName || 'pdf-image'}.png`;
      a.click();
      onToast?.('Extracted PNG image.', 'success');
    };
    return (
      <div
        data-pdf-property-bar="true"
        className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white/95 px-3 py-1.5 text-xs shadow-xs backdrop-blur dark:border-slate-800 dark:bg-slate-900/95"
      >
        <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
          PDF Image: {activeImageEdit.objectName}
        </span>
        <button
          type="button"
          onClick={() => replaceExistingImgInputRef.current?.click()}
          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-0.5 text-[11px] font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
        >
          <ImagePlus className="h-3.5 w-3.5" /> Replace
        </button>
        <button
          type="button"
          title="Rotate 90° clockwise"
          onClick={() => updateImg({rotation: ((activeImageEdit.rotation || 0) + 90) % 360})}
          className="flex h-6 w-6 items-center justify-center rounded hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <RotateCw className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="Flip Horizontal"
          onClick={() => updateImg({flipX: !activeImageEdit.flipX})}
          className={`flex h-6 w-6 items-center justify-center rounded ${
            activeImageEdit.flipX ? 'bg-emerald-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <FlipHorizontal2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="Flip Vertical"
          onClick={() => updateImg({flipY: !activeImageEdit.flipY})}
          className={`flex h-6 w-6 items-center justify-center rounded ${
            activeImageEdit.flipY ? 'bg-emerald-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <FlipVertical2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() =>
            updateImg({
              crop: activeImageEdit.crop ? undefined : {x: 0.1, y: 0.1, width: 0.8, height: 0.8},
            })
          }
          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] ${
            activeImageEdit.crop ? 'bg-emerald-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Crop className="h-3 w-3" /> {activeImageEdit.crop ? 'Uncrop' : 'Crop'}
        </button>
        <label className="flex items-center gap-1 text-[10px] text-slate-500">
          <span>Op</span>
          <input
            type="range"
            min={10}
            max={100}
            value={Math.round((activeImageEdit.opacity ?? 1) * 100)}
            onChange={(e) => updateImg({opacity: Number(e.target.value) / 100})}
            className="w-14 accent-emerald-600"
          />
        </label>
        <button
          type="button"
          onClick={handleExtractPng}
          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-0.5 text-[11px] font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
        >
          <Download className="h-3 w-3" /> Extract PNG
        </button>
        <button
          type="button"
          onClick={() => updateImg({deleted: !activeImageEdit.deleted})}
          className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
        >
          <Trash2 className="h-3 w-3" /> {activeImageEdit.deleted ? 'Restore' : 'Delete Image'}
        </button>
        <button
          type="button"
          onClick={() => useEditStore.getState().deleteImageEdit(fileId, activeImageEdit.id)}
          className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <RotateCcw className="h-3 w-3" /> Revert
        </button>
        {renderApplyContentButton()}
        <input
          ref={replaceExistingImgInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const reader = new FileReader();
            reader.onload = () => {
              if (typeof reader.result === 'string') {
                updateImg({replacementDataUrl: reader.result, deleted: false});
              }
            };
            reader.readAsDataURL(f);
            e.target.value = '';
          }}
        />
      </div>
    );
  }

  const selectedAnns = annotations.filter((a) => docState.selectedIds.includes(a.id));
  const primary = selectedAnns[0] ?? null;
  const targetTool = primary ? primary.tool : docState.activeTool;
  const activeDefaults = getDefaultStyleForTool(targetTool, toolDefaults);

  const curColor = primary?.color ?? activeDefaults.color;
  const curFill = primary?.fillColor ?? activeDefaults.fillColor;
  const curStroke = primary?.strokeColor ?? activeDefaults.strokeColor;
  const curOpacity = Math.round((primary?.opacity ?? activeDefaults.opacity) * 100);
  const curStrokeW = primary?.strokeWidth ?? activeDefaults.strokeWidth;
  const curStrokeStyle: PdfStrokeStyle = primary?.strokeStyle ?? activeDefaults.strokeStyle;
  const curFontFamily = primary?.fontFamily ?? activeDefaults.fontFamily;
  const curFontSize = primary?.fontSize ?? activeDefaults.fontSize;
  const curBold = primary?.bold ?? activeDefaults.bold;
  const curItalic = primary?.italic ?? activeDefaults.italic;
  const curUnderline = primary?.underline ?? activeDefaults.underline;
  const curAlign = primary?.align ?? activeDefaults.align;
  const curLineHeight = primary?.lineHeight ?? activeDefaults.lineHeight;
  const curLineStart: PdfLineEndStyle = primary?.lineEndStart ?? activeDefaults.lineEndStart;
  const curLineEnd: PdfLineEndStyle = primary?.lineEndEnd ?? activeDefaults.lineEndEnd;

  const applyPatch = (patch: Partial<PdfAnnotationItem>, defaultPatch?: Partial<PdfToolDefaultStyle>) => {
    const store = useEditStore.getState();
    if (selectedAnns.length > 0) {
      store.updateAnnotationsBatch(
        fileId,
        selectedAnns.map((a) => ({id: a.id, patch})),
        true,
      );
    }
    if (defaultPatch) {
      store.updateToolDefault(targetTool, defaultPatch);
    }
  };

  const isTextTool = targetTool === 'text' || targetTool === 'add-text' || targetTool === 'callout';
  const isShapeTool =
    targetTool === 'rect' ||
    targetTool === 'rounded-rect' ||
    targetTool === 'ellipse' ||
    targetTool === 'polygon' ||
    targetTool === 'cloud';
  const isWhiteoutTool = targetTool === 'whiteout';
  const isLineTool = targetTool === 'line' || targetTool === 'arrow' || targetTool === 'polyline' || targetTool === 'callout';
  const isInkTool = targetTool === 'freehand' || targetTool === 'highlighter-pen';
  const isMarkupTool =
    targetTool === 'highlight' ||
    targetTool === 'underline' ||
    targetTool === 'strikethrough' ||
    targetTool === 'squiggly';
  const isMeasureTool = targetTool === 'measure-distance' || targetTool === 'measure-area';
  const isImageTool = primary?.tool === 'image' || primary?.tool === 'signature';
  const isLinkTool = primary?.tool === 'link' || docState.activeTool === 'link';

  const swatches = isMarkupTool || targetTool === 'highlighter-pen'
    ? PDF_HIGHLIGHT_SWATCHES.map((s) => s.hex)
    : [...PDF_STROKE_SWATCHES];

  return (
    <div
      data-pdf-property-bar="true"
      className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white/95 px-3 py-1.5 text-xs shadow-xs backdrop-blur dark:border-slate-800 dark:bg-slate-900/95"
    >
      {/* Active context badge */}
      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold capitalize text-slate-700 dark:bg-slate-800 dark:text-slate-200">
        {selectedAnns.length > 1
          ? `${selectedAnns.length} selected`
          : primary
            ? primary.tool.replace('-', ' ')
            : docState.activeTool === 'edit-text'
              ? 'Edit Text (Beta)'
              : docState.activeTool.replace('-', ' ')}
      </span>

      {/* Helper tips for Phase 2 content tools when nothing is selected yet */}
      {docState.activeTool === 'edit-text' && !primary && (
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          Click any dashed text block on the page to edit in place (best-effort font matching).
        </span>
      )}
      {docState.activeTool === 'edit-image' && !primary && (
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          Click any dashed emerald image box on the page to move, resize, rotate, replace, extract, or delete.
        </span>
      )}

      {/* Format Painter indicator */}
      {docState.formatPainterStyle && (
        <button
          type="button"
          onClick={() => useEditStore.getState().cancelFormatPainter(fileId)}
          className="flex items-center gap-1 rounded-md bg-blue-600 px-2 py-0.5 text-[11px] font-medium text-white"
        >
          <Paintbrush className="h-3 w-3" /> Format Painter (Esc)
        </button>
      )}

      {/* Primary / Stroke Color Swatches */}
      {!isImageTool &&
        !isWhiteoutTool &&
        targetTool !== 'eraser' &&
        targetTool !== 'redact' &&
        targetTool !== 'edit-text' &&
        targetTool !== 'edit-image' && (
        <div className="flex items-center gap-1 border-l border-slate-200 pl-2 dark:border-slate-700">
          <span className="text-[10px] font-medium text-slate-500">
            {isTextTool ? 'Text' : isShapeTool || isLineTool ? 'Stroke' : 'Color'}
          </span>
          {swatches.map((hex) => (
            <button
              key={hex}
              type="button"
              title={hex}
              onClick={() =>
                applyPatch(
                  {color: hex, strokeColor: isTextTool ? primary?.strokeColor : hex, ...(targetTool === 'highlight' ? {fillColor: hex} : {})},
                  {color: hex, strokeColor: isTextTool ? activeDefaults.strokeColor : hex, ...(targetTool === 'highlight' ? {fillColor: hex} : {})},
                )
              }
              style={{backgroundColor: hex}}
              className={`h-4 w-4 rounded-full border transition-transform hover:scale-110 ${
                (isShapeTool || isLineTool ? curStroke : curColor).toUpperCase() === hex.toUpperCase()
                  ? 'ring-2 ring-blue-600 ring-offset-1'
                  : 'border-slate-300 dark:border-slate-600'
              }`}
            />
          ))}
          <input
            type="color"
            aria-label="Custom color"
            value={curColor.startsWith('#') ? curColor : '#1D4ED8'}
            onChange={(e) => {
              const hex = e.target.value;
              applyPatch(
                {color: hex, ...(isTextTool ? {} : {strokeColor: hex}), ...(targetTool === 'highlight' ? {fillColor: hex} : {})},
                {color: hex, ...(isTextTool ? {} : {strokeColor: hex})},
              );
            }}
            className="h-5 w-5 cursor-pointer rounded border border-slate-200 bg-transparent p-0"
          />
        </div>
      )}

      {/* Fill Color (for Shapes, Text Boxes, Callouts, Whiteout) */}
      {(isShapeTool || isTextTool || isWhiteoutTool) && (
        <div className="flex items-center gap-1 border-l border-slate-200 pl-2 dark:border-slate-700">
          <span className="text-[10px] font-medium text-slate-500">{isWhiteoutTool ? 'Patch' : 'Fill'}</span>
          {!isWhiteoutTool && (
            <button
              type="button"
              title="Transparent fill"
              onClick={() => applyPatch({fillColor: 'transparent'}, {fillColor: 'transparent'})}
              className={`h-4 w-4 rounded border text-[9px] font-bold leading-none ${
                !curFill || curFill === 'transparent'
                  ? 'border-blue-600 bg-blue-50 text-blue-700'
                  : 'border-slate-300 text-slate-400'
              }`}
            >
              /
            </button>
          )}
          <input
            type="color"
            aria-label="Fill color"
            value={curFill && curFill !== 'transparent' ? curFill : isWhiteoutTool ? '#FFFFFF' : '#FEF08A'}
            onChange={(e) => applyPatch({fillColor: e.target.value}, {fillColor: e.target.value})}
            className="h-5 w-5 cursor-pointer rounded border border-slate-200 bg-transparent p-0"
          />
        </div>
      )}

      {/* Stroke Width & Dash Style */}
      {(isShapeTool || isLineTool || isInkTool || isMeasureTool) && (
        <div className="flex items-center gap-1.5 border-l border-slate-200 pl-2 dark:border-slate-700">
          <label className="flex items-center gap-1 text-[10px] text-slate-500">
            <span>W</span>
            <input
              type="range"
              min={1}
              max={isInkTool ? 24 : 12}
              step={0.5}
              value={curStrokeW}
              onChange={(e) => {
                const v = Number(e.target.value);
                applyPatch({strokeWidth: v}, {strokeWidth: v});
              }}
              className="w-14 accent-blue-600"
            />
            <span className="w-6 text-right font-mono text-[10px] text-slate-700 dark:text-slate-300">
              {curStrokeW}
            </span>
          </label>
          {!isInkTool && (
            <select
              aria-label="Stroke style"
              value={curStrokeStyle}
              onChange={(e) => {
                const v = e.target.value as PdfStrokeStyle;
                applyPatch({strokeStyle: v}, {strokeStyle: v});
              }}
              className="h-6 rounded border border-slate-200 bg-white px-1 text-[11px] dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="solid">Solid</option>
              <option value="dashed">Dashed</option>
              <option value="dotted">Dotted</option>
            </select>
          )}
        </div>
      )}

      {/* Line Start & End Markers */}
      {(targetTool === 'line' || targetTool === 'arrow') && (
        <div className="flex items-center gap-1 border-l border-slate-200 pl-2 dark:border-slate-700">
          <span className="text-[10px] text-slate-500">Ends</span>
          <select
            aria-label="Start marker"
            value={curLineStart}
            onChange={(e) => {
              const v = e.target.value as PdfLineEndStyle;
              applyPatch({lineEndStart: v}, {lineEndStart: v});
            }}
            className="h-6 rounded border border-slate-200 bg-white px-1 text-[11px] dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="none">Start: None</option>
            <option value="arrow">Start: Arrow</option>
            <option value="dot">Start: Dot</option>
            <option value="square">Start: Square</option>
          </select>
          <select
            aria-label="End marker"
            value={curLineEnd}
            onChange={(e) => {
              const v = e.target.value as PdfLineEndStyle;
              applyPatch({lineEndEnd: v}, {lineEndEnd: v});
            }}
            className="h-6 rounded border border-slate-200 bg-white px-1 text-[11px] dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="none">End: None</option>
            <option value="arrow">End: Arrow</option>
            <option value="dot">End: Dot</option>
            <option value="square">End: Square</option>
          </select>
        </div>
      )}

      {/* Freehand Smoothing Slider */}
      {isInkTool && (
        <label className="flex items-center gap-1 border-l border-slate-200 pl-2 text-[10px] text-slate-500 dark:border-slate-700">
          <span>Smooth</span>
          <input
            type="range"
            min={0}
            max={100}
            value={docState.smoothing}
            onChange={(e) => useEditStore.getState().setSmoothing(fileId, Number(e.target.value))}
            className="w-14 accent-blue-600"
          />
          <span className="w-6 font-mono text-[10px] text-slate-700 dark:text-slate-300">{docState.smoothing}%</span>
        </label>
      )}

      {/* Text Box / Add Page Text / Callout Typography (5 Bundled Fonts) */}
      {isTextTool && (
        <div className="flex items-center gap-1 border-l border-slate-200 pl-2 dark:border-slate-700">
          <select
            aria-label="Font family"
            value={curFontFamily}
            onChange={(e) => applyPatch({fontFamily: e.target.value}, {fontFamily: e.target.value})}
            className="h-6 rounded border border-slate-200 bg-white px-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-800"
          >
            {PDF_BUNDLED_FONT_FAMILIES.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
          <input
            type="number"
            aria-label="Font size"
            min={6}
            max={96}
            value={curFontSize}
            onChange={(e) => {
              const v = Math.max(6, Math.min(96, Number(e.target.value) || 12));
              applyPatch({fontSize: v}, {fontSize: v});
            }}
            className="h-6 w-12 rounded border border-slate-200 bg-white px-1 text-center text-[11px] dark:border-slate-700 dark:bg-slate-800"
          />
          <button
            type="button"
            title="Bold"
            onClick={() => applyPatch({bold: !curBold}, {bold: !curBold})}
            className={`flex h-6 w-6 items-center justify-center rounded ${
              curBold ? 'bg-blue-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Bold className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Italic"
            onClick={() => applyPatch({italic: !curItalic}, {italic: !curItalic})}
            className={`flex h-6 w-6 items-center justify-center rounded ${
              curItalic ? 'bg-blue-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Italic className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Underline"
            onClick={() => applyPatch({underline: !curUnderline}, {underline: !curUnderline})}
            className={`flex h-6 w-6 items-center justify-center rounded ${
              curUnderline ? 'bg-blue-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Underline className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Align Left"
            onClick={() => applyPatch({align: 'left'}, {align: 'left'})}
            className={`flex h-6 w-6 items-center justify-center rounded ${
              curAlign === 'left' ? 'bg-slate-200 dark:bg-slate-700' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <AlignLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Align Center"
            onClick={() => applyPatch({align: 'center'}, {align: 'center'})}
            className={`flex h-6 w-6 items-center justify-center rounded ${
              curAlign === 'center' ? 'bg-slate-200 dark:bg-slate-700' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <AlignCenter className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Align Right"
            onClick={() => applyPatch({align: 'right'}, {align: 'right'})}
            className={`flex h-6 w-6 items-center justify-center rounded ${
              curAlign === 'right' ? 'bg-slate-200 dark:bg-slate-700' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <AlignRight className="h-3.5 w-3.5" />
          </button>
          <select
            aria-label="Line spacing"
            title="Line spacing"
            value={curLineHeight}
            onChange={(e) => {
              const v = Number(e.target.value);
              applyPatch({lineHeight: v}, {lineHeight: v});
            }}
            className="h-6 rounded border border-slate-200 bg-white px-1 text-[11px] dark:border-slate-700 dark:bg-slate-800"
          >
            <option value={1.15}>1.15×</option>
            <option value={1.35}>1.35×</option>
            <option value={1.6}>1.6×</option>
            <option value={2}>2.0×</option>
          </select>
          {targetTool === 'add-text' && (
            <label
              title="Embed invisible selectable text layer (OCR-style)"
              className="ml-1 flex cursor-pointer items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300"
            >
              <input
                type="checkbox"
                checked={(primary?.opacity ?? activeDefaults.opacity) <= 0.02}
                onChange={(e) => {
                  const op = e.target.checked ? 0.005 : 1;
                  applyPatch({opacity: op}, {opacity: op});
                }}
                className="accent-emerald-600"
              />
              Invisible OCR
            </label>
          )}
        </div>
      )}

      {/* Measure Scale Calibration */}
      {isMeasureTool && (
        <div className="flex items-center gap-1.5 border-l border-slate-200 pl-2 dark:border-slate-700">
          <span className="text-[10px] font-medium text-slate-500">Scale</span>
          <select
            aria-label="Measurement unit"
            value={docState.measureScale.unit}
            onChange={(e) => {
              const unit = e.target.value as PdfMeasureUnit;
              useEditStore.getState().setMeasureScale(fileId, {
                unit,
                pointsPerUnit: getDefaultPointsPerUnit(unit),
              });
            }}
            className="h-6 rounded border border-slate-200 bg-white px-1 text-[11px] dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="mm">mm (1:1)</option>
            <option value="cm">cm (1:1)</option>
            <option value="in">in (1:1)</option>
            <option value="pt">pt (1:1)</option>
          </select>
          <label className="flex items-center gap-1 text-[10px] text-slate-500" title="PDF points per 1 measurement unit">
            <span>pt/u</span>
            <input
              type="number"
              step={0.1}
              min={0.1}
              value={Number(docState.measureScale.pointsPerUnit.toFixed(2))}
              onChange={(e) => {
                const v = Math.max(0.1, Number(e.target.value) || 1);
                useEditStore.getState().setMeasureScale(fileId, {
                  unit: docState.measureScale.unit,
                  pointsPerUnit: v,
                });
              }}
              className="h-6 w-14 rounded border border-slate-200 bg-white px-1 text-center font-mono text-[11px] dark:border-slate-700 dark:bg-slate-800"
            />
          </label>
        </div>
      )}

      {/* Image Controls (Flip H/V, Aspect Lock, Crop Toggle, Replace) */}
      {isImageTool && primary && (
        <div className="flex items-center gap-1 border-l border-slate-200 pl-2 dark:border-slate-700">
          <button
            type="button"
            title="Flip Horizontal"
            onClick={() => applyPatch({flipX: !primary.flipX})}
            className={`flex h-6 w-6 items-center justify-center rounded ${
              primary.flipX ? 'bg-blue-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <FlipHorizontal2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Flip Vertical"
            onClick={() => applyPatch({flipY: !primary.flipY})}
            className={`flex h-6 w-6 items-center justify-center rounded ${
              primary.flipY ? 'bg-blue-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <FlipVertical2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title={primary.crop ? 'Reset Crop' : 'Crop 10% inset'}
            onClick={() =>
              applyPatch({
                crop: primary.crop ? undefined : {x: 0.1, y: 0.1, width: 0.8, height: 0.8},
              })
            }
            className={`flex h-6 items-center gap-1 rounded px-1.5 text-[11px] ${
              primary.crop ? 'bg-blue-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Crop className="h-3 w-3" /> {primary.crop ? 'Uncrop' : 'Crop'}
          </button>
          <button
            type="button"
            title="Toggle Aspect Ratio Lock"
            onClick={() => applyPatch({lockAspectRatio: !primary.lockAspectRatio})}
            className={`flex h-6 items-center gap-1 rounded px-1.5 text-[11px] ${
              primary.lockAspectRatio ? 'bg-slate-200 dark:bg-slate-700' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            AR {primary.lockAspectRatio ? 'Locked' : 'Free'}
          </button>
          <button
            type="button"
            title="Replace Image"
            onClick={() => replaceImgInputRef.current?.click()}
            className="flex h-6 items-center gap-1 rounded px-1.5 text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <ImagePlus className="h-3 w-3" /> Replace
          </button>
          <input
            ref={replaceImgInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const reader = new FileReader();
              reader.onload = () => {
                if (typeof reader.result === 'string') {
                  applyPatch({imageDataUrl: reader.result});
                }
              };
              reader.readAsDataURL(f);
              e.target.value = '';
            }}
          />
        </div>
      )}

      {/* Link Target Editor + Auto-Detect URLs ("Make links clickable") */}
      {isLinkTool && (
        <div className="flex items-center gap-1.5 border-l border-slate-200 pl-2 dark:border-slate-700">
          {primary?.tool === 'link' && (
            <>
              <Link2 className="h-3.5 w-3.5 text-blue-600" />
              <select
                aria-label="Link type"
                value={primary.linkTarget?.type ?? 'url'}
                onChange={(e) => {
                  const t = e.target.value as 'url' | 'page';
                  applyPatch({
                    linkTarget: t === 'page' ? {type: 'page', value: '1'} : {type: 'url', value: 'https://'},
                  });
                }}
                className="h-6 rounded border border-slate-200 bg-white px-1 text-[11px] dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="url">Web / Email</option>
                <option value="page">Page Jump</option>
              </select>
              {primary.linkTarget?.type === 'page' ? (
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, pageCount)}
                  value={primary.linkTarget.value}
                  onChange={(e) => applyPatch({linkTarget: {type: 'page', value: e.target.value}})}
                  className="h-6 w-16 rounded border border-slate-200 bg-white px-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-800"
                />
              ) : (
                <input
                  type="text"
                  placeholder="https://example.com"
                  value={primary.linkTarget?.value ?? ''}
                  onChange={(e) => applyPatch({linkTarget: {type: 'url', value: e.target.value}})}
                  onBlur={(e) => {
                    const raw = e.target.value.trim();
                    if (raw && raw !== 'https://' && !sanitizePdfExternalUrl(raw)) {
                      onToast?.('Only http://, https://, and mailto: links are allowed.', 'error');
                    }
                  }}
                  className="h-6 w-44 rounded border border-slate-200 bg-white px-2 text-[11px] dark:border-slate-700 dark:bg-slate-800"
                />
              )}
            </>
          )}
          {onAutoDetectLinks && (
            <button
              type="button"
              onClick={onAutoDetectLinks}
              className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-200"
            >
              <Sparkles className="h-3 w-3" /> Make Links Clickable
            </button>
          )}
        </div>
      )}

      {/* Opacity Slider */}
      {targetTool !== 'eraser' &&
        targetTool !== 'select' &&
        targetTool !== 'edit-text' &&
        targetTool !== 'edit-image' && (
        <label className="flex items-center gap-1 border-l border-slate-200 pl-2 text-[10px] text-slate-500 dark:border-slate-700">
          <span>Op</span>
          <input
            type="range"
            min={10}
            max={100}
            value={Math.max(10, curOpacity)}
            onChange={(e) => {
              const v = Number(e.target.value) / 100;
              applyPatch({opacity: v}, {opacity: v});
            }}
            className="w-14 accent-blue-600"
          />
          <span className="w-7 font-mono text-[10px] text-slate-700 dark:text-slate-300">{curOpacity}%</span>
        </label>
      )}

      {/* Selection-specific Actions */}
      {primary ? (
        <div className="ml-auto flex items-center gap-1 border-l border-slate-200 pl-2 dark:border-slate-700">
          <button
            type="button"
            title="Bring Forward (])"
            onClick={() => useEditStore.getState().reorderZIndex(fileId, docState.selectedIds, 'forward')}
            className="flex h-6 w-6 items-center justify-center rounded hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <ArrowUpToLine className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Send Backward ([)"
            onClick={() => useEditStore.getState().reorderZIndex(fileId, docState.selectedIds, 'backward')}
            className="flex h-6 w-6 items-center justify-center rounded hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <ArrowDownToLine className="h-3.5 w-3.5" />
          </button>
          {selectedAnns.length >= 2 && (
            <button
              type="button"
              title="Group selected (Ctrl+G)"
              onClick={() => useEditStore.getState().groupSelected(fileId)}
              className="flex h-6 w-6 items-center justify-center rounded hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Group className="h-3.5 w-3.5" />
            </button>
          )}
          {primary.groupId && (
            <button
              type="button"
              title="Ungroup (Ctrl+Shift+G)"
              onClick={() => useEditStore.getState().ungroupSelected(fileId)}
              className="flex h-6 w-6 items-center justify-center rounded hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Ungroup className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            title="Format Painter"
            onClick={() => {
              useEditStore.getState().pickFormatPainter(fileId, primary.id);
              onToast?.('Click another annotation to copy this style.', 'info');
            }}
            className="flex h-6 w-6 items-center justify-center rounded hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Paintbrush className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Apply style to all similar annotations"
            onClick={() => {
              const count = useEditStore.getState().applyStyleToSimilar(fileId, primary.id);
              onToast?.(
                count > 0 ? `Updated ${count} similar annotation(s).` : 'No other similar annotations on this PDF.',
                'info',
              );
            }}
            className="flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Sparkles className="h-3 w-3" /> Similar
          </button>
          <button
            type="button"
            title={primary.locked ? 'Unlock' : 'Lock'}
            onClick={() => useEditStore.getState().toggleLockSelected(fileId)}
            className={`flex h-6 w-6 items-center justify-center rounded ${
              primary.locked ? 'bg-amber-100 text-amber-700' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {primary.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            title="Duplicate (Ctrl+D)"
            onClick={() => useEditStore.getState().duplicateSelected(fileId)}
            className="flex h-6 w-6 items-center justify-center rounded hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Delete (Del)"
            disabled={Boolean(primary.locked)}
            onClick={() => useEditStore.getState().deleteAnnotations(fileId, docState.selectedIds)}
            className="flex h-6 w-6 items-center justify-center rounded text-rose-600 hover:bg-rose-50 disabled:opacity-40 dark:hover:bg-rose-950/40"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          {pendingContentCount > 0 && onCommitContentEdits && (
            <button
              type="button"
              disabled={isCommittingContent}
              onClick={onCommitContentEdits}
              data-pdf-apply-content-edits="true"
              className="ml-1 flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <Check className="h-3 w-3" /> Apply ({pendingContentCount})
            </button>
          )}
        </div>
      ) : (
        renderApplyContentButton()
      )}
    </div>
  );
};
