import React from 'react';
import {
  Check,
  Copy,
  Layers,
  Lock,
  MessageSquare,
  Paintbrush,
  Scissors,
  Sparkles,
  Strikethrough,
  Trash2,
  Underline,
  Unlock,
  Waves,
} from 'lucide-react';
import type {PdfAnnotationItem} from './pdfTypes';
import {useEditStore} from './useEditStore';
import {PDF_HIGHLIGHT_SWATCHES, PDF_UI_STRINGS} from './pdfEditStrings';
import {PDF_UNICODE_FONT_FALLBACK_STACK, containsComplexUnicode} from './pdfUnicodeText';
import type {ContextMenuState, ResizeHandle, SelectionMiniToolbarState} from './PdfEditVectorLayer';

export interface PdfEditHtmlOverlaysProps {
  fileId: string;
  pageAnns: PdfAnnotationItem[];
  selectedOnPage: PdfAnnotationItem[];
  selectedIds: string[];
  cssWidth: number;
  cssHeight: number;
  scale: number;
  isEditing: boolean;
  handTool: boolean;
  activeTool: string;
  formatPainterStyle: Partial<PdfAnnotationItem> | null;
  editingTextId: string | null;
  setEditingTextId: (id: string | null) => void;
  miniToolbar: SelectionMiniToolbarState | null;
  setMiniToolbar: (state: SelectionMiniToolbarState | null) => void;
  contextMenu: ContextMenuState | null;
  setContextMenu: (state: ContextMenuState | null) => void;
  pageSheetRef: React.RefObject<HTMLDivElement | null>;
  longPressTimerRef: React.MutableRefObject<number | null>;
  onBeginTransform: (
    e: React.PointerEvent,
    kind: 'move' | 'resize' | 'rotate' | 'leader-tip',
    ann: PdfAnnotationItem,
    handle?: ResizeHandle,
  ) => void;
  onOpenContextMenu: (e: React.MouseEvent, annId: string) => void;
  onApplySelectionMarkup: (
    tool: 'highlight' | 'underline' | 'strikethrough' | 'squiggly',
    colorOverride?: string,
    openCommentAfter?: boolean,
  ) => void;
  onOpenComments?: (annotationId?: string) => void;
  onToast?: (message: string, variant?: 'success' | 'error' | 'info') => void;
}

export const PdfEditHtmlOverlays: React.FC<PdfEditHtmlOverlaysProps> = ({
  fileId,
  pageAnns,
  selectedOnPage,
  selectedIds,
  cssWidth,
  cssHeight,
  scale,
  isEditing,
  handTool,
  activeTool,
  formatPainterStyle,
  editingTextId,
  setEditingTextId,
  miniToolbar,
  setMiniToolbar,
  contextMenu,
  setContextMenu,
  pageSheetRef,
  longPressTimerRef,
  onBeginTransform,
  onOpenContextMenu,
  onApplySelectionMarkup,
  onOpenComments,
  onToast,
}) => {
  const contextAnn = contextMenu ? pageAnns.find((a) => a.id === contextMenu.annId) : null;

  return (
    <>
      {/* 2. HTML Object Layer (FreeText, Add Page Text, Callout box, Sticky Note pin, Stamp, Image, Signature) */}
      {pageAnns.map((ann) => {
        if (
          ann.tool !== 'text' &&
          ann.tool !== 'add-text' &&
          ann.tool !== 'callout' &&
          ann.tool !== 'sticky' &&
          ann.tool !== 'stamp' &&
          ann.tool !== 'image' &&
          ann.tool !== 'signature'
        ) {
          return null;
        }

        const isSelected = selectedIds.includes(ann.id);
        const isEditingThisText = editingTextId === ann.id;
        const left = ann.x * cssWidth;
        const top = ann.y * cssHeight;
        const width = Math.max(20, ann.width * cssWidth);
        const height = Math.max(20, ann.height * cssHeight);
        const canInteract = isEditing && !handTool && activeTool === 'select';

        const handleObjPointerDown = (e: React.PointerEvent) => {
          if (!canInteract || isEditingThisText) return;
          if (formatPainterStyle) {
            e.stopPropagation();
            useEditStore.getState().applyFormatPainter(fileId, ann.id);
            onToast?.('Applied style with Format Painter.', 'info');
            return;
          }
          if (e.pointerType === 'touch') {
            const cx = e.clientX;
            const cy = e.clientY;
            longPressTimerRef.current = window.setTimeout(() => {
              const sheet = pageSheetRef.current;
              if (!sheet) return;
              const rect = sheet.getBoundingClientRect();
              setContextMenu({
                x: Math.max(8, Math.min(cssWidth - 196, cx - rect.left)),
                y: Math.max(8, Math.min(cssHeight - 260, cy - rect.top)),
                annId: ann.id,
              });
            }, 550);
          }
          onBeginTransform(e, 'move', ann);
        };

        const cancelLongPress = () => {
          if (longPressTimerRef.current !== null) {
            window.clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
          }
        };

        if (ann.tool === 'sticky') {
          const replyCount = ann.replies?.length ?? 0;
          const isResolved = ann.status === 'completed' || ann.status === 'accepted';
          return (
            <button
              key={ann.id}
              type="button"
              data-pdf-annot-id={ann.id}
              title={ann.text || 'Sticky note comment (click to open thread)'}
              onPointerDown={handleObjPointerDown}
              onPointerUp={cancelLongPress}
              onPointerCancel={cancelLongPress}
              onContextMenu={(e) => onOpenContextMenu(e, ann.id)}
              onClick={(e) => {
                e.stopPropagation();
                if (isEditing) useEditStore.getState().selectIds(fileId, [ann.id]);
                onOpenComments?.(ann.id);
              }}
              style={{
                left,
                top,
                pointerEvents: 'auto',
                transform: ann.rotation ? `rotate(${ann.rotation}deg)` : undefined,
              }}
              className={`absolute flex h-7 w-7 items-center justify-center rounded-lg border shadow-md transition-transform hover:scale-110 ${
                isResolved
                  ? 'border-emerald-500 bg-emerald-100 text-emerald-700'
                  : 'border-amber-500 bg-amber-200 text-amber-800'
              } ${isSelected && isEditing ? 'ring-2 ring-blue-600 ring-offset-1' : ''}`}
            >
              {isResolved ? <Check className="h-3.5 w-3.5" /> : <MessageSquare className="h-3.5 w-3.5" />}
              {replyCount > 0 && (
                <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-blue-600 px-1 text-[9px] font-bold text-white">
                  {replyCount}
                </span>
              )}
            </button>
          );
        }

        if (ann.tool === 'text' || ann.tool === 'add-text' || ann.tool === 'callout') {
          const isAddText = ann.tool === 'add-text';
          const isInvisibleOcr = isAddText && (ann.opacity ?? 1) <= 0.02;
          const hasFill = ann.fillColor && ann.fillColor !== 'transparent';
          const hasStroke = ann.strokeColor && ann.strokeColor !== 'transparent';
          return (
            <div
              key={ann.id}
              data-pdf-annot-id={ann.id}
              onPointerDown={handleObjPointerDown}
              onPointerUp={cancelLongPress}
              onContextMenu={(e) => onOpenContextMenu(e, ann.id)}
              onDoubleClick={(e) => {
                if (!isEditing || ann.locked) return;
                e.stopPropagation();
                useEditStore.getState().selectIds(fileId, [ann.id]);
                setEditingTextId(ann.id);
              }}
              style={{
                left,
                top,
                width,
                minHeight: height,
                opacity: isInvisibleOcr ? (isEditing ? 0.5 : 0) : ann.opacity ?? 1,
                backgroundColor: hasFill ? ann.fillColor : isInvisibleOcr && isEditing ? 'rgba(59,130,246,0.08)' : 'transparent',
                borderColor: hasStroke
                  ? ann.strokeColor
                  : isEditing && (isSelected || isAddText)
                    ? isAddText
                      ? '#10B981'
                      : '#2563EB'
                    : 'transparent',
                borderWidth: hasStroke
                  ? Math.max(1, (ann.strokeWidth || 1.5) * scale)
                  : isEditing && (isSelected || isAddText)
                    ? 1
                    : 0,
                borderStyle:
                  isAddText && !hasStroke
                    ? 'dashed'
                    : ann.strokeStyle === 'dashed'
                      ? 'dashed'
                      : ann.strokeStyle === 'dotted'
                        ? 'dotted'
                        : 'solid',
                borderRadius: ann.tool === 'callout' ? 5 : ann.borderRadius ?? 2,
                color: ann.color,
                fontFamily: `"${ann.fontFamily || 'Liberation Sans'}", ${PDF_UNICODE_FONT_FALLBACK_STACK}`,
                fontSize: `${Math.max(8, (ann.fontSize || 13) * scale)}px`,
                fontWeight: ann.bold ? 700 : 400,
                fontStyle: ann.italic ? 'italic' : 'normal',
                textDecoration: ann.underline ? 'underline' : 'none',
                textAlign: ann.align || 'left',
                lineHeight: ann.lineHeight || 1.35,
                transform: ann.rotation ? `rotate(${ann.rotation}deg)` : undefined,
                pointerEvents: canInteract ? 'auto' : 'none',
                cursor: canInteract ? (isEditingThisText ? 'text' : ann.locked ? 'not-allowed' : 'move') : undefined,
              }}
              className="absolute px-1.5 py-1"
            >
              {isAddText && isEditing && (
                <span className="pointer-events-none absolute -top-4 left-0 rounded bg-emerald-600 px-1 py-0.5 text-[8px] font-bold uppercase tracking-wider text-white">
                  {isInvisibleOcr ? 'OCR Layer' : 'Page Text'}
                </span>
              )}
              {isEditing && !isAddText && containsComplexUnicode(ann.text) && (
                <span
                  data-testid="pdf-unicode-badge"
                  title={PDF_UI_STRINGS.unicodeNotice.tooltip}
                  className="pointer-events-none absolute -top-4 right-0 rounded bg-indigo-600 px-1 py-0.5 text-[8px] font-bold uppercase tracking-wider text-white"
                >
                  {PDF_UI_STRINGS.unicodeNotice.tamilBadge}
                </span>
              )}
              {isEditingThisText ? (
                <textarea
                  autoFocus
                  value={ann.text ?? ''}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    const scrollH = e.target.scrollHeight;
                    const nextNormH = Math.max(ann.height, (scrollH + 8) / Math.max(1, cssHeight));
                    useEditStore.getState().updateAnnotation(
                      fileId,
                      ann.id,
                      {text: nextVal, height: Math.min(0.8, nextNormH)},
                      false,
                    );
                  }}
                  onBlur={() => setEditingTextId(null)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      setEditingTextId(null);
                    }
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  style={{
                    color: 'inherit',
                    fontFamily: 'inherit',
                    fontSize: 'inherit',
                    fontWeight: 'inherit',
                    fontStyle: 'inherit',
                    textAlign: 'inherit',
                    lineHeight: 'inherit',
                  }}
                  className="h-full min-h-[1.5em] w-full resize-none bg-transparent outline-none"
                />
              ) : (
                <div className="whitespace-pre-wrap break-words">{ann.text || 'Double-click to edit'}</div>
              )}
            </div>
          );
        }

        if (ann.tool === 'stamp') {
          const lines = (ann.text || 'APPROVED').split('\n');
          return (
            <div
              key={ann.id}
              data-pdf-annot-id={ann.id}
              onPointerDown={handleObjPointerDown}
              onPointerUp={cancelLongPress}
              onContextMenu={(e) => onOpenContextMenu(e, ann.id)}
              style={{
                left,
                top,
                width,
                height,
                opacity: ann.opacity ?? 0.9,
                transform: ann.rotation ? `rotate(${ann.rotation}deg)` : undefined,
                pointerEvents: canInteract ? 'auto' : 'none',
                cursor: canInteract ? (ann.locked ? 'not-allowed' : 'move') : undefined,
                borderColor: ann.imageDataUrl ? 'transparent' : ann.color,
                color: ann.color,
              }}
              className={`absolute flex flex-col items-center justify-center rounded-md ${
                ann.imageDataUrl ? '' : 'border-2 bg-white/40 px-2 text-center font-extrabold tracking-widest'
              }`}
            >
              {ann.imageDataUrl ? (
                <img src={ann.imageDataUrl} alt={ann.stampName || 'Stamp'} className="h-full w-full object-contain" draggable={false} />
              ) : (
                <>
                  <span style={{fontSize: `${Math.max(10, height * 0.38)}px`}} className="leading-none">
                    {lines[0]}
                  </span>
                  {lines[1] && (
                    <span style={{fontSize: `${Math.max(7, height * 0.2)}px`}} className="mt-0.5 font-semibold tracking-normal opacity-90">
                      {lines[1]}
                    </span>
                  )}
                </>
              )}
            </div>
          );
        }

        if ((ann.tool === 'image' || ann.tool === 'signature') && ann.imageDataUrl) {
          const crop = ann.crop;
          const flipTransform = [
            ann.rotation ? `rotate(${ann.rotation}deg)` : '',
            ann.flipX ? 'scaleX(-1)' : '',
            ann.flipY ? 'scaleY(-1)' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <div
              key={ann.id}
              data-pdf-annot-id={ann.id}
              onPointerDown={handleObjPointerDown}
              onPointerUp={cancelLongPress}
              onContextMenu={(e) => onOpenContextMenu(e, ann.id)}
              style={{
                left,
                top,
                width,
                height,
                opacity: ann.opacity ?? 1,
                transform: flipTransform || undefined,
                pointerEvents: canInteract ? 'auto' : 'none',
                cursor: canInteract ? (ann.locked ? 'not-allowed' : 'move') : undefined,
                overflow: 'hidden',
              }}
              className="absolute"
            >
              <img
                src={ann.imageDataUrl}
                alt={ann.tool === 'signature' ? 'Signature' : 'Inserted image'}
                draggable={false}
                style={
                  crop
                    ? {
                        width: `${100 / Math.max(0.05, crop.width)}%`,
                        height: `${100 / Math.max(0.05, crop.height)}%`,
                        marginLeft: `-${(crop.x / Math.max(0.05, crop.width)) * 100}%`,
                        marginTop: `-${(crop.y / Math.max(0.05, crop.height)) * 100}%`,
                        maxWidth: 'none',
                      }
                    : undefined
                }
                className={crop ? 'object-cover' : 'h-full w-full object-contain'}
              />
            </div>
          );
        }

        return null;
      })}

      {/* 3. Selection Boxes, 8 Resize Handles, Rotate Handle & Callout Leader-Tip Handle */}
      {isEditing && !handTool && selectedOnPage.map((ann) => {
        const left = ann.x * cssWidth;
        const top = ann.y * cssHeight;
        const width = Math.max(16, ann.width * cssWidth);
        const height = Math.max(16, ann.height * cssHeight);
        const isSingle = selectedIds.length === 1;

        const handles: Array<{id: ResizeHandle; left: number; top: number; cursor: string}> = [
          {id: 'nw', left: -4, top: -4, cursor: 'nwse-resize'},
          {id: 'n', left: width / 2 - 4, top: -4, cursor: 'ns-resize'},
          {id: 'ne', left: width - 4, top: -4, cursor: 'nesw-resize'},
          {id: 'e', left: width - 4, top: height / 2 - 4, cursor: 'ew-resize'},
          {id: 'se', left: width - 4, top: height - 4, cursor: 'nwse-resize'},
          {id: 's', left: width / 2 - 4, top: height - 4, cursor: 'ns-resize'},
          {id: 'sw', left: -4, top: height - 4, cursor: 'nesw-resize'},
          {id: 'w', left: -4, top: height / 2 - 4, cursor: 'ew-resize'},
        ];

        return (
          <React.Fragment key={`sel-${ann.id}`}>
            <div
              style={{
                left,
                top,
                width,
                height,
                transform: ann.rotation ? `rotate(${ann.rotation}deg)` : undefined,
                pointerEvents: 'none',
              }}
              className={`absolute border-[1.5px] ${
                ann.locked ? 'border-amber-500 border-dashed' : 'border-blue-600'
              }`}
            >
              {ann.locked && (
                <span className="absolute -right-2 -top-2 flex h-4 w-4 items-center justify-center rounded-full bg-amber-500 text-white shadow">
                  <Lock className="h-2.5 w-2.5" />
                </span>
              )}

              {isSingle && !ann.locked && ann.tool !== 'sticky' && handles.map((h) => (
                <div
                  key={h.id}
                  data-resize-handle={h.id}
                  onPointerDown={(e) => onBeginTransform(e, 'resize', ann, h.id)}
                  style={{
                    left: h.left,
                    top: h.top,
                    cursor: h.cursor,
                    pointerEvents: 'auto',
                  }}
                  className="absolute h-3 w-3 touch-none rounded-[2px] border border-blue-600 bg-white shadow-sm hover:scale-125 pointer-coarse:h-5 pointer-coarse:w-5 pointer-coarse:-translate-x-1 pointer-coarse:-translate-y-1"
                />
              ))}

              {isSingle && !ann.locked && ann.tool !== 'sticky' && ann.tool !== 'highlight' && (
                <>
                  <div
                    style={{left: width / 2 - 0.5, top: -20}}
                    className="absolute h-5 w-[1px] bg-blue-600"
                  />
                  <div
                    title="Drag to rotate (Hold Shift for 15° snap)"
                    data-rotate-handle="true"
                    onPointerDown={(e) => onBeginTransform(e, 'rotate', ann)}
                    style={{
                      left: width / 2 - 7,
                      top: -30,
                      pointerEvents: 'auto',
                      cursor: 'grab',
                    }}
                    className="absolute h-3.5 w-3.5 touch-none rounded-full border-2 border-blue-600 bg-white shadow-sm hover:bg-blue-50 pointer-coarse:h-5 pointer-coarse:w-5"
                  />
                </>
              )}
            </div>

            {isSingle && !ann.locked && ann.tool === 'callout' && ann.leaderPoints && ann.leaderPoints[0] && (
              <div
                title="Drag callout pointer tip"
                onPointerDown={(e) => onBeginTransform(e, 'leader-tip', ann)}
                style={{
                  left: ann.leaderPoints[0].x * cssWidth - 6,
                  top: ann.leaderPoints[0].y * cssHeight - 6,
                  pointerEvents: 'auto',
                  cursor: 'move',
                }}
                className="absolute h-3 w-3 rounded-full border-2 border-blue-600 bg-amber-300 shadow"
              />
            )}
          </React.Fragment>
        );
      })}

      {/* 4. Floating Text-Selection Mini-Toolbar */}
      {miniToolbar && isEditing && !handTool && (
        <div
          data-pdf-text-mini-toolbar="true"
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            left: miniToolbar.anchorX,
            top: miniToolbar.anchorY,
            transform: 'translate(-50%, -100%)',
            pointerEvents: 'auto',
          }}
          className="absolute z-30 flex items-center gap-1 rounded-xl border border-slate-200 bg-white/95 px-2 py-1.5 shadow-xl backdrop-blur dark:border-slate-700 dark:bg-slate-900/95"
        >
          {PDF_HIGHLIGHT_SWATCHES.map((sw) => (
            <button
              key={sw.name}
              type="button"
              title={`Highlight ${sw.name}`}
              onClick={() => onApplySelectionMarkup('highlight', sw.hex, false)}
              style={{backgroundColor: sw.hex}}
              className="h-5 w-5 rounded-full border border-black/15 transition-transform hover:scale-115"
            />
          ))}
          <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />
          <button
            type="button"
            title="Underline"
            onClick={() => onApplySelectionMarkup('underline')}
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Underline className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Strikethrough"
            onClick={() => onApplySelectionMarkup('strikethrough')}
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Strikethrough className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Squiggly Underline"
            onClick={() => onApplySelectionMarkup('squiggly')}
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Waves className="h-3.5 w-3.5" />
          </button>
          <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />
          <button
            type="button"
            title="Add Comment"
            onClick={() => onApplySelectionMarkup('highlight', '#FACC15', true)}
            className="flex h-7 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span>Comment</span>
          </button>
          <button
            type="button"
            title="Copy selected text"
            onClick={() => {
              void navigator.clipboard?.writeText(miniToolbar.text).catch(() => undefined);
              onToast?.('Copied selected text.', 'info');
              window.getSelection()?.removeAllRanges();
              setMiniToolbar(null);
            }}
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 5. Right-Click / Long-Press Context Menu */}
      {contextMenu && contextAnn && isEditing && (
        <div
          data-pdf-context-menu="true"
          onPointerDown={(e) => e.stopPropagation()}
          style={{left: contextMenu.x, top: contextMenu.y, pointerEvents: 'auto'}}
          className="absolute z-40 w-48 rounded-xl border border-slate-200 bg-white py-1.5 text-xs shadow-2xl dark:border-slate-700 dark:bg-slate-900"
        >
          <button
            type="button"
            onClick={() => {
              useEditStore.getState().copySelected(fileId);
              setContextMenu(null);
              onToast?.('Copied selection.', 'info');
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Copy className="h-3.5 w-3.5" /> Copy
          </button>
          <button
            type="button"
            onClick={() => {
              useEditStore.getState().cutSelected(fileId);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Scissors className="h-3.5 w-3.5" /> Cut
          </button>
          <button
            type="button"
            onClick={() => {
              useEditStore.getState().duplicateSelected(fileId);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Layers className="h-3.5 w-3.5" /> Duplicate
          </button>
          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
          <button
            type="button"
            onClick={() => {
              useEditStore.getState().reorderZIndex(fileId, [contextAnn.id], 'front');
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Bring to Front
          </button>
          <button
            type="button"
            onClick={() => {
              useEditStore.getState().reorderZIndex(fileId, [contextAnn.id], 'back');
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Send to Back
          </button>
          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
          <button
            type="button"
            onClick={() => {
              useEditStore.getState().pickFormatPainter(fileId, contextAnn.id);
              setContextMenu(null);
              onToast?.('Format Painter active: click another object to apply style.', 'info');
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Paintbrush className="h-3.5 w-3.5" /> Format Painter
          </button>
          <button
            type="button"
            onClick={() => {
              const count = useEditStore.getState().applyStyleToSimilar(fileId, contextAnn.id);
              setContextMenu(null);
              onToast?.(count > 0 ? `Applied style to ${count} similar annotation(s).` : 'No other similar annotations found.', 'info');
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Sparkles className="h-3.5 w-3.5" /> Apply to Similar
          </button>
          <button
            type="button"
            onClick={() => {
              useEditStore.getState().toggleLockSelected(fileId);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {contextAnn.locked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
            {contextAnn.locked ? 'Unlock' : 'Lock'}
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenComments?.(contextAnn.id);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <MessageSquare className="h-3.5 w-3.5" /> View / Reply in Comments
          </button>
          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
          <button
            type="button"
            disabled={Boolean(contextAnn.locked)}
            onClick={() => {
              useEditStore.getState().deleteAnnotations(fileId, selectedIds.length > 0 ? selectedIds : [contextAnn.id]);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-rose-600 hover:bg-rose-50 disabled:opacity-40 dark:hover:bg-rose-950/40"
          >
            <Trash2 className="h-3.5 w-3.5" /> Delete
          </button>
        </div>
      )}
    </>
  );
};
