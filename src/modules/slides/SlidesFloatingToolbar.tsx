import React from 'react';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Circle,
  Copy,
  FlipHorizontal2,
  FlipVertical2,
  Group,
  Highlighter,
  Italic,
  Link2,
  List,
  Lock,
  Minus,
  Paintbrush,
  Plus,
  RemoveFormatting,
  Sparkles,
  Strikethrough,
  Subscript,
  Superscript,
  Trash2,
  Underline,
  Ungroup,
  Unlock,
} from 'lucide-react';
import type {AlignKind, DistributeAxis} from './slidesGeometry';
import type {RunStylePatch} from './slidesRichText';
import type {ImageMaskShape, SlideElement} from './slidesTypes';

export interface SelectionScreenRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface SlidesFloatingToolbarProps {
  rect: SelectionScreenRect | null;
  selectedElements: SlideElement[];
  formatPainterActive: boolean;
  editingText?: boolean;
  richFormat?: RunStylePatch | null;
  onUpdateElement: (id: string, patch: Partial<SlideElement>) => void;
  onFormatTextRange?: (patch: RunStylePatch) => void;
  onClearTextFormatting?: () => void;
  onOpenTextLink?: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onGroup: () => void;
  onUngroup: () => void;
  onAlign: (align: AlignKind) => void;
  onDistribute: (axis: DistributeAxis) => void;
  onToggleFormatPainter: () => void;
}

export const SlidesFloatingToolbar: React.FC<SlidesFloatingToolbarProps> = ({
  rect,
  selectedElements,
  formatPainterActive,
  editingText = false,
  richFormat = null,
  onUpdateElement,
  onFormatTextRange,
  onClearTextFormatting,
  onOpenTextLink,
  onDuplicate,
  onDelete,
  onGroup,
  onUngroup,
  onAlign,
  onDistribute,
  onToggleFormatPainter,
}) => {
  if (!rect || selectedElements.length === 0) return null;

  const single = selectedElements.length === 1 ? selectedElements[0] : null;
  const multi = selectedElements.length > 1;
  const isLocked = Boolean(single?.locked);

  // Clamp floating position within viewport safely
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const centerX = rect.left + rect.width / 2;
  const clampedLeft = Math.max(220, Math.min(vw - 220, centerX));
  const preferAbove = rect.top > 110;
  const topPx = preferAbove ? Math.max(58, rect.top - 48) : rect.top + rect.height + 12;

  const btnCls =
    'inline-flex h-7 min-w-[26px] items-center justify-center rounded px-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-35 dark:text-slate-200 dark:hover:bg-slate-800';
  const activeCls = 'bg-orange-100 text-orange-800 dark:bg-orange-950/70 dark:text-orange-300';

  const keepEditorFocus = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const applyCharStyle = (patch: RunStylePatch, fallbackPatch: Partial<SlideElement>) => {
    if (!single) return;
    if (editingText && onFormatTextRange) {
      onFormatTextRange(patch);
    } else {
      onUpdateElement(single.id, fallbackPatch);
    }
  };

  const textSingle = single?.type === 'text' ? single : null;
  const activeFontSize = editingText && richFormat?.fontSize ? richFormat.fontSize : textSingle?.fontSize ?? 20;
  const activeBold = editingText && richFormat ? Boolean(richFormat.bold) : Boolean(textSingle?.bold);
  const activeItalic = editingText && richFormat ? Boolean(richFormat.italic) : Boolean(textSingle?.italic);
  const activeUnderline =
    editingText && richFormat ? Boolean(richFormat.underline) : Boolean(textSingle?.underline);
  const activeStrike =
    editingText && richFormat ? Boolean(richFormat.strike) : Boolean(textSingle?.strikethrough);
  const activeColor = editingText && richFormat?.color ? richFormat.color : textSingle?.color ?? '#0F172A';
  const activeHighlight =
    editingText && richFormat ? richFormat.highlight : textSingle?.highlight;
  const activeSuper =
    editingText && richFormat ? Boolean(richFormat.superscript) : Boolean(textSingle?.superscript);
  const activeSub =
    editingText && richFormat ? Boolean(richFormat.subscript) : Boolean(textSingle?.subscript);

  return (
    <div
      role="toolbar"
      aria-label="Selection quick formatting toolbar"
      data-testid="slides-floating-toolbar"
      data-slides-format-ui="true"
      onMouseDown={(e) => e.stopPropagation()}
      style={{left: `${Math.round(clampedLeft)}px`, top: `${Math.round(topPx)}px`}}
      className="fixed z-30 flex max-w-[96vw] -translate-x-1/2 items-center gap-0.5 overflow-x-auto rounded-xl border border-slate-200 bg-white/95 px-1.5 py-1 shadow-xl backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/95"
    >
      {/* Text contextual controls */}
      {textSingle && !isLocked && (
        <>
          <button
            type="button"
            title="Decrease font size"
            aria-label="Decrease font size"
            onMouseDown={keepEditorFocus}
            onClick={() => {
              const nextSize = Math.max(8, Math.round(activeFontSize - 2));
              applyCharStyle({fontSize: nextSize}, {fontSize: nextSize});
            }}
            className={btnCls}
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[24px] text-center font-mono text-[11px] font-semibold tabular-nums text-slate-700 dark:text-slate-200">
            {Math.round(activeFontSize)}
          </span>
          <button
            type="button"
            title="Increase font size"
            aria-label="Increase font size"
            onMouseDown={keepEditorFocus}
            onClick={() => {
              const nextSize = Math.min(240, Math.round(activeFontSize + 2));
              applyCharStyle({fontSize: nextSize}, {fontSize: nextSize});
            }}
            className={btnCls}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <div className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />
          <button
            type="button"
            title="Bold (Ctrl+B)"
            aria-label="Bold"
            aria-pressed={activeBold}
            onMouseDown={keepEditorFocus}
            onClick={() => applyCharStyle({bold: !activeBold}, {bold: !activeBold})}
            className={`${btnCls} ${activeBold ? activeCls : ''}`}
          >
            <Bold className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Italic (Ctrl+I)"
            aria-label="Italic"
            aria-pressed={activeItalic}
            onMouseDown={keepEditorFocus}
            onClick={() => applyCharStyle({italic: !activeItalic}, {italic: !activeItalic})}
            className={`${btnCls} ${activeItalic ? activeCls : ''}`}
          >
            <Italic className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Underline (Ctrl+U)"
            aria-label="Underline"
            aria-pressed={activeUnderline}
            onMouseDown={keepEditorFocus}
            onClick={() =>
              applyCharStyle({underline: !activeUnderline}, {underline: !activeUnderline})
            }
            className={`${btnCls} ${activeUnderline ? activeCls : ''}`}
          >
            <Underline className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Strikethrough"
            aria-label="Strikethrough"
            aria-pressed={activeStrike}
            onMouseDown={keepEditorFocus}
            onClick={() =>
              applyCharStyle({strike: !activeStrike}, {strikethrough: !activeStrike})
            }
            className={`${btnCls} ${activeStrike ? activeCls : ''}`}
          >
            <Strikethrough className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Superscript"
            aria-label="Superscript"
            aria-pressed={activeSuper}
            onMouseDown={keepEditorFocus}
            onClick={() =>
              applyCharStyle(
                {superscript: !activeSuper, subscript: false},
                {superscript: !activeSuper, subscript: false},
              )
            }
            className={`${btnCls} ${activeSuper ? activeCls : ''}`}
          >
            <Superscript className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Subscript"
            aria-label="Subscript"
            aria-pressed={activeSub}
            onMouseDown={keepEditorFocus}
            onClick={() =>
              applyCharStyle(
                {subscript: !activeSub, superscript: false},
                {subscript: !activeSub, superscript: false},
              )
            }
            className={`${btnCls} ${activeSub ? activeCls : ''}`}
          >
            <Subscript className="h-3.5 w-3.5" />
          </button>
          <label
            title="Text color"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <input
              type="color"
              aria-label="Quick text color"
              value={activeColor}
              onChange={(e) =>
                applyCharStyle({color: e.target.value}, {color: e.target.value})
              }
              className="h-4 w-4 cursor-pointer border-0 bg-transparent p-0"
            />
          </label>
          <label
            title="Highlight color"
            className={`inline-flex h-7 cursor-pointer items-center gap-0.5 rounded px-1 hover:bg-slate-100 dark:hover:bg-slate-800 ${
              activeHighlight ? activeCls : ''
            }`}
          >
            <Highlighter className="h-3 w-3 text-amber-600 dark:text-amber-400" />
            <input
              type="color"
              aria-label="Quick highlight color"
              value={activeHighlight ?? '#FEF08A'}
              onChange={(e) =>
                applyCharStyle({highlight: e.target.value}, {highlight: e.target.value})
              }
              className="h-3.5 w-3.5 cursor-pointer border-0 bg-transparent p-0"
            />
          </label>
          {activeHighlight && (
            <button
              type="button"
              title="Clear highlight"
              aria-label="Clear highlight"
              onMouseDown={keepEditorFocus}
              onClick={() => applyCharStyle({highlight: undefined}, {highlight: undefined})}
              className={`${btnCls} text-[10px]`}
            >
              ×
            </button>
          )}
          <div className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />
          <button
            type="button"
            title="Align left"
            aria-label="Align text left"
            onMouseDown={keepEditorFocus}
            onClick={() => onUpdateElement(textSingle.id, {align: 'left'})}
            className={`${btnCls} ${textSingle.align === 'left' ? activeCls : ''}`}
          >
            <AlignLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Align center"
            aria-label="Align text center"
            onMouseDown={keepEditorFocus}
            onClick={() => onUpdateElement(textSingle.id, {align: 'center'})}
            className={`${btnCls} ${textSingle.align === 'center' ? activeCls : ''}`}
          >
            <AlignCenter className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Align right"
            aria-label="Align text right"
            onMouseDown={keepEditorFocus}
            onClick={() => onUpdateElement(textSingle.id, {align: 'right'})}
            className={`${btnCls} ${textSingle.align === 'right' ? activeCls : ''}`}
          >
            <AlignRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Justify text"
            aria-label="Justify text"
            onMouseDown={keepEditorFocus}
            onClick={() => onUpdateElement(textSingle.id, {align: 'justify'})}
            className={`${btnCls} ${textSingle.align === 'justify' ? activeCls : ''}`}
          >
            <AlignJustify className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Toggle bullet list"
            aria-label="Toggle bullet list"
            aria-pressed={textSingle.listStyle === 'bullet'}
            onMouseDown={keepEditorFocus}
            onClick={() =>
              onUpdateElement(textSingle.id, {
                listStyle: textSingle.listStyle === 'bullet' ? 'none' : 'bullet',
              })
            }
            className={`${btnCls} ${textSingle.listStyle === 'bullet' ? activeCls : ''}`}
          >
            <List className="h-3.5 w-3.5" />
          </button>
          {onClearTextFormatting && (
            <button
              type="button"
              title="Clear formatting"
              aria-label="Clear formatting"
              onMouseDown={keepEditorFocus}
              onClick={onClearTextFormatting}
              className={btnCls}
            >
              <RemoveFormatting className="h-3.5 w-3.5" />
            </button>
          )}
          {onOpenTextLink && (
            <button
              type="button"
              title="Insert or edit hyperlink"
              aria-label="Insert or edit hyperlink"
              onMouseDown={keepEditorFocus}
              onClick={onOpenTextLink}
              className={btnCls}
            >
              <Link2 className="h-3.5 w-3.5" />
            </button>
          )}
          <div className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />
        </>
      )}

      {/* Shape contextual controls */}
      {single?.type === 'shape' && !isLocked && (
        <>
          <label
            title="Shape fill"
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded px-1.5 text-[10px] font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <span>Fill</span>
            <input
              type="color"
              aria-label="Quick shape fill"
              value={single.fill}
              onChange={(e) => onUpdateElement(single.id, {fill: e.target.value})}
              className="h-4 w-4 cursor-pointer border-0 bg-transparent p-0"
            />
          </label>
          <label
            title="Shape stroke"
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded px-1.5 text-[10px] font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <span>Line</span>
            <input
              type="color"
              aria-label="Quick shape stroke"
              value={single.stroke && single.stroke !== 'transparent' ? single.stroke : '#0F172A'}
              onChange={(e) =>
                onUpdateElement(single.id, {
                  stroke: e.target.value,
                  strokeWidth: Math.max(2, single.strokeWidth || 2),
                })
              }
              className="h-4 w-4 cursor-pointer border-0 bg-transparent p-0"
            />
          </label>
          <button
            type="button"
            title={single.shadow?.enabled ? 'Remove drop shadow' : 'Add soft drop shadow'}
            aria-label="Toggle drop shadow"
            aria-pressed={Boolean(single.shadow?.enabled)}
            onClick={() =>
              onUpdateElement(single.id, {
                shadow: single.shadow?.enabled
                  ? undefined
                  : {enabled: true, color: '#0F172A', blur: 14, offsetX: 0, offsetY: 6, opacity: 0.2},
              })
            }
            className={`${btnCls} ${single.shadow?.enabled ? activeCls : ''}`}
          >
            <Sparkles className="h-3.5 w-3.5" />
          </button>
          <div className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />
        </>
      )}

      {/* Image contextual controls */}
      {single?.type === 'image' && !isLocked && (
        <>
          <button
            type="button"
            title="Flip horizontal"
            aria-label="Flip image horizontally"
            onClick={() => onUpdateElement(single.id, {flipX: !single.flipX})}
            className={`${btnCls} ${single.flipX ? activeCls : ''}`}
          >
            <FlipHorizontal2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Flip vertical"
            aria-label="Flip image vertically"
            onClick={() => onUpdateElement(single.id, {flipY: !single.flipY})}
            className={`${btnCls} ${single.flipY ? activeCls : ''}`}
          >
            <FlipVertical2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Cycle image mask (Rect / Rounded / Circle / Pill)"
            aria-label="Cycle image mask"
            aria-pressed={Boolean(single.maskShape && single.maskShape !== 'rect')}
            onClick={() => {
              const order: ImageMaskShape[] = ['rect', 'rounded', 'circle', 'pill'];
              const curr: ImageMaskShape = single.maskShape ?? 'rect';
              const next = order[(order.indexOf(curr) + 1) % order.length];
              onUpdateElement(single.id, {maskShape: next});
            }}
            className={`${btnCls} ${single.maskShape && single.maskShape !== 'rect' ? activeCls : ''}`}
          >
            <Circle className="h-3.5 w-3.5" />
          </button>
          <div className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />
        </>
      )}

      {/* Group / Multi-select contextual controls */}
      {single?.type === 'group' && !isLocked && (
        <>
          <button
            type="button"
            title="Ungroup (Ctrl+Shift+G)"
            aria-label="Ungroup"
            onClick={onUngroup}
            className={`${btnCls} gap-1`}
          >
            <Ungroup className="h-3.5 w-3.5" />
            <span>Ungroup</span>
          </button>
          <div className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />
        </>
      )}

      {multi && (
        <>
          <button
            type="button"
            title="Group selected objects (Ctrl+G)"
            aria-label="Group objects"
            onClick={onGroup}
            className={`${btnCls} gap-1`}
          >
            <Group className="h-3.5 w-3.5 text-orange-600 dark:text-orange-400" />
            <span>Group</span>
          </button>
          <button
            type="button"
            title="Align center"
            aria-label="Align center"
            onClick={() => onAlign('center')}
            className={btnCls}
          >
            <AlignCenter className="h-3.5 w-3.5" />
          </button>
          {selectedElements.length >= 3 && (
            <button
              type="button"
              title="Distribute horizontally"
              aria-label="Distribute horizontally"
              onClick={() => onDistribute('horizontal')}
              className={`${btnCls} text-[11px]`}
            >
              Dist H
            </button>
          )}
          <div className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />
        </>
      )}

      {/* Universal selection actions */}
      {single && (single.type === 'text' || single.type === 'shape') && (
        <button
          type="button"
          title="Copy formatting (Format Painter)"
          aria-label="Format painter"
          aria-pressed={formatPainterActive}
          onClick={onToggleFormatPainter}
          className={`${btnCls} ${formatPainterActive ? activeCls : ''}`}
        >
          <Paintbrush className="h-3.5 w-3.5" />
        </button>
      )}
      {single && (
        <button
          type="button"
          title={isLocked ? 'Unlock object' : 'Lock object'}
          aria-label={isLocked ? 'Unlock object' : 'Lock object'}
          onClick={() => onUpdateElement(single.id, {locked: !single.locked})}
          className={`${btnCls} ${isLocked ? activeCls : ''}`}
        >
          {isLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
        </button>
      )}
      <button
        type="button"
        title="Duplicate (Ctrl+D)"
        aria-label="Duplicate selection"
        onClick={onDuplicate}
        className={btnCls}
      >
        <Copy className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        title="Delete (Del)"
        aria-label="Delete selection"
        disabled={selectedElements.every((e) => e.locked)}
        onClick={onDelete}
        className={`${btnCls} text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/60`}
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};
