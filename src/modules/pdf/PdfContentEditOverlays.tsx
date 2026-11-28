import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import {HelpCircle, Plus, RotateCcw, Trash2, X} from 'lucide-react';
import type {PdfImageEditItem, PdfTextEditItem} from './pdfTypes';
import {useEditStore} from './useEditStore';
import {
  type PdfDetectedTextBlock,
  extractRawTextRuns,
  groupPdfTextItemsIntoBlocks,
  samplePageBackgroundColor,
} from './pdfTextEdit';
import {
  type PdfDetectedImage,
  detectPageImagesFromPdfJs,
  extractImageRegionFromCanvas,
} from './pdfImageEdit';
import {PDF_FONT_MATCH_WHY_EXPLANATION} from './pdfEditStrings';

export interface PdfContentEditOverlaysProps {
  fileId: string;
  pdfDoc?: PDFDocumentProxy;
  pageNumber: number; // 1-based
  pageIndex: number; // 0-based
  cssWidth: number;
  cssHeight: number;
  scale: number;
  isEditing: boolean;
  handTool: boolean;
  pageSheetRef: React.RefObject<HTMLDivElement | null>;
  onToast?: (message: string, variant?: 'success' | 'error' | 'info') => void;
}

type ImgHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export const PdfContentEditOverlays: React.FC<PdfContentEditOverlaysProps> = ({
  fileId,
  pdfDoc,
  pageNumber,
  pageIndex,
  cssWidth,
  cssHeight,
  scale,
  isEditing,
  handTool,
  pageSheetRef,
  onToast,
}) => {
  const docState = useEditStore((s) => s.docs[fileId]);
  const activeTool = docState?.activeTool ?? 'select';
  const activeTextEditId = docState?.activeTextEditId ?? null;
  const activeImageEditId = docState?.activeImageEditId ?? null;
  const allTextEdits = docState?.history.present.textEdits ?? [];
  const allImageEdits = docState?.history.present.imageEdits ?? [];

  const pageTextEdits = useMemo(
    () => allTextEdits.filter((t) => t.pageIndex === pageIndex),
    [allTextEdits, pageIndex],
  );
  const pageImageEdits = useMemo(
    () => allImageEdits.filter((img) => img.pageIndex === pageIndex),
    [allImageEdits, pageIndex],
  );

  const [detectedBlocks, setDetectedBlocks] = useState<PdfDetectedTextBlock[]>([]);
  const [detectedImages, setDetectedImages] = useState<PdfDetectedImage[]>([]);
  const [showWhyFontId, setShowWhyFontId] = useState<string | null>(null);
  const [dismissedNoticeIds, setDismissedNoticeIds] = useState<Set<string>>(() => new Set());

  const imgTransformRef = useRef<{
    kind: 'move' | 'resize' | 'rotate';
    editId: string;
    handle?: ImgHandle;
    startClientX: number;
    startClientY: number;
    orig: PdfImageEditItem;
  } | null>(null);

  const getPageCanvas = useCallback((): HTMLCanvasElement | null => {
    const sheet = pageSheetRef.current;
    if (!sheet) return null;
    return sheet.querySelector<HTMLCanvasElement>('canvas[data-page-canvas]');
  }, [pageSheetRef]);

  // Extract editable text blocks on demand ONLY when Edit Text tool is active
  useEffect(() => {
    if (!isEditing || activeTool !== 'edit-text' || !pdfDoc) {
      setDetectedBlocks([]);
      return;
    }
    let cancelled = false;
    const loadBlocks = async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const vp = page.getViewport({scale: 1, rotation: 0});
        const content = await page.getTextContent();
        if (cancelled) return;
        const runs = extractRawTextRuns(content.items);
        const blocks = groupPdfTextItemsIntoBlocks(
          runs,
          vp.width,
          vp.height,
          page.rotate || 0,
          pageIndex,
          content.styles as Record<string, {fontFamily?: string}> | undefined,
        );
        if (!cancelled) setDetectedBlocks(blocks);
      } catch {
        if (!cancelled) setDetectedBlocks([]);
      }
    };
    void loadBlocks();
    return () => {
      cancelled = true;
    };
  }, [activeTool, isEditing, pageIndex, pageNumber, pdfDoc]);

  // Extract existing PDF image XObjects on demand ONLY when Edit Page Images tool is active
  useEffect(() => {
    if (!isEditing || activeTool !== 'edit-image' || !pdfDoc) {
      setDetectedImages([]);
      return;
    }
    let cancelled = false;
    const loadImages = async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const imgs = await detectPageImagesFromPdfJs(page, pageIndex);
        if (!cancelled) setDetectedImages(imgs);
      } catch {
        if (!cancelled) setDetectedImages([]);
      }
    };
    void loadImages();
    return () => {
      cancelled = true;
    };
  }, [activeTool, isEditing, pageIndex, pageNumber, pdfDoc]);

  // Pointer drag / resize / rotate for selected existing PDF image edits
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const tr = imgTransformRef.current;
      if (!tr) return;
      const dx = (e.clientX - tr.startClientX) / Math.max(1, cssWidth);
      const dy = (e.clientY - tr.startClientY) / Math.max(1, cssHeight);
      const orig = tr.orig;
      const store = useEditStore.getState();

      if (tr.kind === 'move') {
        store.upsertImageEdit(
          fileId,
          {
            ...orig,
            x: Math.max(0, Math.min(1 - orig.width, orig.x + dx)),
            y: Math.max(0, Math.min(1 - orig.height, orig.y + dy)),
          },
          false,
        );
      } else if (tr.kind === 'resize' && tr.handle) {
        let x = orig.x;
        let y = orig.y;
        let w = orig.width;
        let h = orig.height;
        const hnd = tr.handle;
        if (hnd.includes('e')) w = Math.max(0.02, orig.width + dx);
        if (hnd.includes('s')) h = Math.max(0.02, orig.height + dy);
        if (hnd.includes('w')) {
          const clamped = Math.min(orig.width - 0.02, dx);
          x = orig.x + clamped;
          w = orig.width - clamped;
        }
        if (hnd.includes('n')) {
          const clamped = Math.min(orig.height - 0.02, dy);
          y = orig.y + clamped;
          h = orig.height - clamped;
        }
        if (e.shiftKey && hnd.length === 2 && orig.width > 0 && orig.height > 0) {
          const ratio = orig.width / orig.height;
          if (Math.abs(dx) >= Math.abs(dy)) {
            const nextH = Math.max(0.02, w / ratio);
            if (hnd.includes('n')) y = orig.y + orig.height - nextH;
            h = nextH;
          } else {
            const nextW = Math.max(0.02, h * ratio);
            if (hnd.includes('w')) x = orig.x + orig.width - nextW;
            w = nextW;
          }
        }
        store.upsertImageEdit(
          fileId,
          {
            ...orig,
            x: Math.max(0, x),
            y: Math.max(0, y),
            width: Math.min(1, w),
            height: Math.min(1, h),
          },
          false,
        );
      } else if (tr.kind === 'rotate') {
        const sheet = pageSheetRef.current;
        if (!sheet) return;
        const rect = sheet.getBoundingClientRect();
        const cx = rect.left + (orig.x + orig.width / 2) * rect.width;
        const cy = rect.top + (orig.y + orig.height / 2) * rect.height;
        let deg = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI + 90;
        if (e.shiftKey) deg = Math.round(deg / 15) * 15;
        deg = ((Math.round(deg) % 360) + 360) % 360;
        store.upsertImageEdit(fileId, {...orig, rotation: deg}, false);
      }
    };

    const onUp = () => {
      if (!imgTransformRef.current) return;
      const finished = imgTransformRef.current;
      imgTransformRef.current = null;
      const latest = useEditStore
        .getState()
        .docs[fileId]?.history.present.imageEdits.find((i) => i.id === finished.editId);
      if (latest) {
        useEditStore.getState().upsertImageEdit(fileId, latest, true);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [cssHeight, cssWidth, fileId, pageSheetRef]);

  const handleClickTextBlock = (block: PdfDetectedTextBlock) => {
    const existing = pageTextEdits.find((t) => t.id === block.id);
    const store = useEditStore.getState();
    if (existing) {
      store.selectTextEdit(fileId, existing.id);
      return;
    }
    const bgHex = samplePageBackgroundColor(getPageCanvas(), block.bbox);
    const now = Date.now();
    const item: PdfTextEditItem = {
      id: block.id,
      pageIndex,
      originalBbox: {...block.bbox},
      originalText: block.text,
      newText: block.text,
      fontFamily: block.fontFamily,
      originalFontName: block.originalFontName,
      fontMatchNotice: block.fontMatchNotice,
      fontSize: block.fontSize,
      color: '#0F172A',
      bold: block.bold,
      italic: block.italic,
      align: 'left',
      lineHeight: 1.25,
      backgroundColor: bgHex,
      createdAt: now,
      updatedAt: now,
    };
    store.upsertTextEdit(fileId, item, true);
  };

  const handleAddParagraphBelow = (edit: PdfTextEditItem) => {
    const now = Date.now();
    const newId = `tb_new_${pageIndex}_${now}`;
    const nextY = Math.min(0.92, edit.originalBbox.y + edit.originalBbox.height + 0.015);
    const item: PdfTextEditItem = {
      id: newId,
      pageIndex,
      originalBbox: {
        x: edit.originalBbox.x,
        y: nextY,
        width: Math.max(0.25, edit.originalBbox.width),
        height: Math.max(0.04, edit.originalBbox.height * 0.6),
      },
      originalText: '',
      newText: 'New paragraph text...',
      fontFamily: edit.fontFamily,
      fontSize: edit.fontSize,
      color: edit.color,
      bold: false,
      italic: false,
      align: edit.align ?? 'left',
      lineHeight: edit.lineHeight ?? 1.25,
      backgroundColor: edit.backgroundColor || '#FFFFFF',
      isNewParagraph: true,
      createdAt: now,
      updatedAt: now,
    };
    useEditStore.getState().upsertTextEdit(fileId, item, true);
    onToast?.('Added new paragraph block below.', 'info');
  };

  const handleClickDetectedImage = (img: PdfDetectedImage) => {
    const existing = pageImageEdits.find((e) => e.id === img.id);
    const store = useEditStore.getState();
    if (existing) {
      store.selectImageEdit(fileId, existing.id);
      return;
    }
    const canvas = getPageCanvas();
    const bgHex = samplePageBackgroundColor(canvas, img.bbox);
    const extractedPng = extractImageRegionFromCanvas(canvas, img.bbox) ?? undefined;
    const now = Date.now();
    const item: PdfImageEditItem = {
      id: img.id,
      pageIndex,
      objectName: img.objectName,
      originalBbox: {...img.bbox},
      x: img.bbox.x,
      y: img.bbox.y,
      width: img.bbox.width,
      height: img.bbox.height,
      rotation: 0,
      opacity: 1,
      backgroundColor: bgHex,
      originalImageDataUrl: extractedPng,
      createdAt: now,
      updatedAt: now,
    };
    store.upsertImageEdit(fileId, item, true);
  };

  const beginImgTransform = (
    e: React.PointerEvent,
    kind: 'move' | 'resize' | 'rotate',
    item: PdfImageEditItem,
    handle?: ImgHandle,
  ) => {
    if (!isEditing || handTool) return;
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    useEditStore.getState().selectImageEdit(fileId, item.id);
    imgTransformRef.current = {
      kind,
      editId: item.id,
      handle,
      startClientX: e.clientX,
      startClientY: e.clientY,
      orig: {...item, originalBbox: {...item.originalBbox}},
    };
  };

  const editedTextIds = useMemo(() => new Set(pageTextEdits.map((t) => t.id)), [pageTextEdits]);
  const editedImgIds = useMemo(() => new Set(pageImageEdits.map((i) => i.id)), [pageImageEdits]);

  const showBlockBoxes = isEditing && !handTool && activeTool === 'edit-text';
  const showImageBoxes = isEditing && !handTool && activeTool === 'edit-image';

  if (
    !showBlockBoxes &&
    !showImageBoxes &&
    pageTextEdits.length === 0 &&
    pageImageEdits.length === 0
  ) {
    return null;
  }

  return (
    <div
      data-pdf-content-edit-overlay={pageIndex}
      className="pointer-events-none absolute inset-0 z-[6]"
    >
      {/* 1. Detected PDF Text Block Hover Boxes (Edit Text tool) */}
      {showBlockBoxes &&
        detectedBlocks
          .filter((b) => !editedTextIds.has(b.id))
          .map((block) => (
            <button
              key={block.id}
              type="button"
              data-pdf-detected-text-block={block.id}
              title={`Click to edit text (${block.fontFamily} ${Math.round(block.fontSize)}pt)`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                handleClickTextBlock(block);
              }}
              style={{
                left: block.bbox.x * cssWidth - 2,
                top: block.bbox.y * cssHeight - 2,
                width: Math.max(20, block.bbox.width * cssWidth + 4),
                height: Math.max(14, block.bbox.height * cssHeight + 4),
              }}
              className="pointer-events-auto absolute rounded-[3px] border border-dashed border-blue-500/55 bg-blue-500/5 transition-colors hover:border-blue-600 hover:bg-blue-500/15"
            />
          ))}

      {/* 2. Active & Pending In-Place Text Edits */}
      {pageTextEdits.map((edit) => {
        const isActive = isEditing && activeTextEditId === edit.id;
        const left = edit.originalBbox.x * cssWidth - 2;
        const top = edit.originalBbox.y * cssHeight - 2;
        const width = Math.max(48, edit.originalBbox.width * cssWidth + 10);
        const minHeight = Math.max(20, edit.originalBbox.height * cssHeight + 6);
        const showFontNotice =
          isActive &&
          Boolean(edit.fontMatchNotice) &&
          !dismissedNoticeIds.has(edit.id);

        return (
          <div
            key={edit.id}
            data-pdf-text-edit-id={edit.id}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              if (!isEditing || handTool) return;
              e.stopPropagation();
              useEditStore.getState().selectTextEdit(fileId, edit.id);
            }}
            style={{
              left,
              top,
              width,
              minHeight,
              backgroundColor: edit.isNewParagraph
                ? 'transparent'
                : edit.backgroundColor || '#FFFFFF',
              color: edit.invisibleTextLayer ? 'rgba(37, 99, 235, 0.35)' : edit.color || '#0F172A',
              fontFamily: `"${edit.fontFamily || 'Liberation Sans'}", sans-serif`,
              fontSize: `${Math.max(8, (edit.fontSize || 11) * scale)}px`,
              fontWeight: edit.bold ? 700 : 400,
              fontStyle: edit.italic ? 'italic' : 'normal',
              textAlign: edit.align || 'left',
              lineHeight: edit.lineHeight ?? 1.25,
            }}
            className={`pointer-events-auto absolute rounded-[3px] px-1 py-0.5 ${
              isActive
                ? 'z-30 ring-2 ring-blue-600 shadow-lg'
                : isEditing
                  ? 'z-20 cursor-text ring-1 ring-blue-500/70 hover:ring-blue-600'
                  : 'z-10'
            }`}
          >
            {/* Non-blocking font-substitution notice + Why? popover */}
            {showFontNotice && (
              <div
                data-pdf-font-match-notice="true"
                onClick={(e) => e.stopPropagation()}
                className="absolute -top-8 left-0 z-40 flex items-center gap-1.5 whitespace-nowrap rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[10px] font-medium text-amber-900 shadow-md dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
              >
                <span>{edit.fontMatchNotice}</span>
                <button
                  type="button"
                  onClick={() =>
                    setShowWhyFontId((prev) => (prev === edit.id ? null : edit.id))
                  }
                  className="inline-flex items-center gap-0.5 font-semibold text-blue-700 underline hover:text-blue-800 dark:text-blue-300"
                >
                  <HelpCircle className="h-3 w-3" /> Why?
                </button>
                <button
                  type="button"
                  title="Dismiss notice"
                  onClick={() =>
                    setDismissedNoticeIds((prev) => new Set(prev).add(edit.id))
                  }
                  className="ml-0.5 rounded p-0.5 hover:bg-amber-200/70 dark:hover:bg-amber-900"
                >
                  <X className="h-3 w-3" />
                </button>

                {showWhyFontId === edit.id && (
                  <div className="absolute left-0 top-7 z-50 w-72 whitespace-normal rounded-lg border border-slate-200 bg-white p-2.5 text-[11px] font-normal leading-relaxed text-slate-700 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                    <div className="mb-1 flex items-center justify-between font-semibold text-slate-900 dark:text-white">
                      <span>Why a close font match is used</span>
                      <button
                        type="button"
                        onClick={() => setShowWhyFontId(null)}
                        className="rounded p-0.5 text-slate-400 hover:text-slate-700"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                    <p>{PDF_FONT_MATCH_WHY_EXPLANATION}</p>
                  </div>
                )}
              </div>
            )}

            {isActive ? (
              <>
                <textarea
                  autoFocus
                  data-pdf-text-edit-input="true"
                  value={edit.newText}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    const scrollH = e.target.scrollHeight;
                    const nextNormH = Math.max(
                      edit.originalBbox.height,
                      (scrollH + 4) / Math.max(1, cssHeight),
                    );
                    useEditStore.getState().upsertTextEdit(
                      fileId,
                      {
                        ...edit,
                        newText: nextVal,
                        originalBbox: {
                          ...edit.originalBbox,
                          height: Math.min(0.85, nextNormH),
                        },
                      },
                      false,
                    );
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      useEditStore.getState().selectTextEdit(fileId, null);
                    }
                  }}
                  style={{
                    color: 'inherit',
                    fontFamily: 'inherit',
                    fontSize: 'inherit',
                    fontWeight: 'inherit',
                    fontStyle: 'inherit',
                    textAlign: 'inherit',
                    lineHeight: 'inherit',
                  }}
                  className="h-full min-h-[1.35em] w-full resize-none bg-transparent outline-none"
                />
                {/* Compact inline actions below active text editor */}
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute -bottom-7 left-0 z-40 flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700 shadow-md dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <button
                    type="button"
                    onClick={() => handleAddParagraphBelow(edit)}
                    className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Plus className="h-3 w-3 text-blue-600" /> Add paragraph
                  </button>
                  <span className="h-3 w-px bg-slate-200 dark:bg-slate-700" />
                  <button
                    type="button"
                    onClick={() => {
                      useEditStore.getState().deleteTextEdit(fileId, edit.id);
                      onToast?.('Reverted text block.', 'info');
                    }}
                    className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                  >
                    <RotateCcw className="h-3 w-3" /> Revert
                  </button>
                  <span className="h-3 w-px bg-slate-200 dark:bg-slate-700" />
                  <button
                    type="button"
                    onClick={() => useEditStore.getState().selectTextEdit(fileId, null)}
                    className="rounded bg-blue-600 px-1.5 py-0.5 text-white hover:bg-blue-700"
                  >
                    Done
                  </button>
                </div>
              </>
            ) : (
              <div className="whitespace-pre-wrap break-words">
                {edit.newText}
              </div>
            )}
          </div>
        );
      })}

      {/* 3. Detected Existing PDF Image Hover Boxes (Edit Page Images tool) */}
      {showImageBoxes &&
        detectedImages
          .filter((img) => !editedImgIds.has(img.id))
          .map((img) => (
            <button
              key={img.id}
              type="button"
              data-pdf-detected-image={img.id}
              title={`Click to edit PDF image (${img.objectName})`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                handleClickDetectedImage(img);
              }}
              style={{
                left: img.bbox.x * cssWidth,
                top: img.bbox.y * cssHeight,
                width: Math.max(16, img.bbox.width * cssWidth),
                height: Math.max(16, img.bbox.height * cssHeight),
              }}
              className="pointer-events-auto absolute rounded border-2 border-dashed border-emerald-500/80 bg-emerald-500/5 transition-colors hover:bg-emerald-500/15"
            >
              <span className="absolute left-1 top-1 rounded bg-emerald-600 px-1.5 py-0.5 text-[9px] font-semibold text-white shadow">
                Image
              </span>
            </button>
          ))}

      {/* 4. Active & Pending Existing PDF Image Edits */}
      {pageImageEdits.map((imgEdit) => {
        const isActive = isEditing && activeImageEditId === imgEdit.id;
        const origL = imgEdit.originalBbox.x * cssWidth;
        const origT = imgEdit.originalBbox.y * cssHeight;
        const origW = Math.max(12, imgEdit.originalBbox.width * cssWidth);
        const origH = Math.max(12, imgEdit.originalBbox.height * cssHeight);

        const curL = imgEdit.x * cssWidth;
        const curT = imgEdit.y * cssHeight;
        const curW = Math.max(16, imgEdit.width * cssWidth);
        const curH = Math.max(16, imgEdit.height * cssHeight);
        const previewSrc = imgEdit.replacementDataUrl || imgEdit.originalImageDataUrl;
        const imgTransform = [
          imgEdit.rotation ? `rotate(${imgEdit.rotation}deg)` : '',
          imgEdit.flipX ? 'scaleX(-1)' : '',
          imgEdit.flipY ? 'scaleY(-1)' : '',
        ]
          .filter(Boolean)
          .join(' ');

        const handles: Array<{id: ImgHandle; left: number; top: number; cursor: string}> = [
          {id: 'nw', left: -5, top: -5, cursor: 'nwse-resize'},
          {id: 'n', left: curW / 2 - 5, top: -5, cursor: 'ns-resize'},
          {id: 'ne', left: curW - 5, top: -5, cursor: 'nesw-resize'},
          {id: 'e', left: curW - 5, top: curH / 2 - 5, cursor: 'ew-resize'},
          {id: 'se', left: curW - 5, top: curH - 5, cursor: 'nwse-resize'},
          {id: 's', left: curW / 2 - 5, top: curH - 5, cursor: 'ns-resize'},
          {id: 'sw', left: -5, top: curH - 5, cursor: 'nesw-resize'},
          {id: 'w', left: -5, top: curH / 2 - 5, cursor: 'ew-resize'},
        ];

        return (
          <React.Fragment key={imgEdit.id}>
            {/* Background mask over original PDF image position */}
            <div
              style={{
                left: origL - 1,
                top: origT - 1,
                width: origW + 2,
                height: origH + 2,
                backgroundColor: imgEdit.backgroundColor || '#FFFFFF',
              }}
              className={`pointer-events-auto absolute ${
                imgEdit.deleted && isEditing
                  ? 'flex items-center justify-center border border-dashed border-rose-400/80'
                  : ''
              }`}
              onClick={(e) => {
                if (!isEditing) return;
                e.stopPropagation();
                useEditStore.getState().selectImageEdit(fileId, imgEdit.id);
              }}
            >
              {imgEdit.deleted && isEditing && (
                <div className="flex items-center gap-1 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-700 shadow-xs">
                  <Trash2 className="h-3 w-3" />
                  <span>Image removed</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      useEditStore.getState().deleteImageEdit(fileId, imgEdit.id);
                    }}
                    className="ml-1 underline"
                  >
                    Undo
                  </button>
                </div>
              )}
            </div>

            {/* Editable moved/resized/rotated/replaced image */}
            {!imgEdit.deleted && (
              <div
                data-pdf-image-edit-id={imgEdit.id}
                onPointerDown={(e) => beginImgTransform(e, 'move', imgEdit)}
                style={{
                  left: curL,
                  top: curT,
                  width: curW,
                  height: curH,
                  opacity: imgEdit.opacity ?? 1,
                  transform: imgTransform || undefined,
                }}
                className={`pointer-events-auto absolute cursor-move ${
                  isActive
                    ? 'z-30 ring-2 ring-emerald-600'
                    : isEditing
                      ? 'z-20 ring-1 ring-emerald-500/70'
                      : 'z-10'
                }`}
              >
                <div className="h-full w-full overflow-hidden">
                  {previewSrc && (
                    <img
                      src={previewSrc}
                      alt={imgEdit.objectName}
                      draggable={false}
                      style={
                        imgEdit.crop
                          ? {
                              width: `${100 / Math.max(0.05, imgEdit.crop.width)}%`,
                              height: `${100 / Math.max(0.05, imgEdit.crop.height)}%`,
                              marginLeft: `-${(imgEdit.crop.x / Math.max(0.05, imgEdit.crop.width)) * 100}%`,
                              marginTop: `-${(imgEdit.crop.y / Math.max(0.05, imgEdit.crop.height)) * 100}%`,
                              maxWidth: 'none',
                            }
                          : undefined
                      }
                      className={imgEdit.crop ? 'object-cover' : 'h-full w-full object-fill'}
                    />
                  )}
                </div>

                {isActive && (
                  <>
                    {handles.map((h) => (
                      <div
                        key={h.id}
                        onPointerDown={(e) => beginImgTransform(e, 'resize', imgEdit, h.id)}
                        style={{left: h.left, top: h.top, cursor: h.cursor}}
                        className="absolute h-2.5 w-2.5 rounded-[2px] border border-emerald-600 bg-white shadow-sm"
                      />
                    ))}
                    <div
                      style={{left: curW / 2 - 0.5, top: -20}}
                      className="absolute h-5 w-[1px] bg-emerald-600"
                    />
                    <div
                      title="Drag to rotate image (Hold Shift for 15° snap)"
                      onPointerDown={(e) => beginImgTransform(e, 'rotate', imgEdit)}
                      style={{left: curW / 2 - 6, top: -28, cursor: 'grab'}}
                      className="absolute h-3 w-3 rounded-full border-2 border-emerald-600 bg-white shadow-sm"
                    />
                  </>
                )}
              </div>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
};
