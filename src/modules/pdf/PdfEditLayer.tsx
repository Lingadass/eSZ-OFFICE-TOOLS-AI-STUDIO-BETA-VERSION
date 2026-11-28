import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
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
import type {
  PdfAnnotationItem,
  PdfAnnotationItemTool,
  PdfLineEndStyle,
  PdfPoint,
  PdfQuad,
} from './pdfTypes';
import {getDefaultStyleForTool, useEditStore} from './useEditStore';
import {
  type SnapGuide,
  buildCloudSvgPath,
  buildSquigglySvgPath,
  computeDistanceMeasurement,
  computePolygonAreaPerimeter,
  computeSnapPosition,
  constrainPointWithShift,
  domSelectionToNormalizedQuads,
  smoothFreehandPoints,
} from './pdfCoordUtils';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import {PDF_HIGHLIGHT_SWATCHES, PDF_UI_STRINGS, formatDynamicStampText} from './pdfEditStrings';
import {sanitizePdfExternalUrl} from './pdfViewerUtils';
import {samplePageBackgroundColor} from './pdfTextEdit';
import {PdfContentEditOverlays} from './PdfContentEditOverlays';
import {PDF_UNICODE_FONT_FALLBACK_STACK, containsComplexUnicode} from './pdfUnicodeText';

export interface PdfEditLayerProps {
  fileId: string;
  pdfDoc?: PDFDocumentProxy;
  pageNumber: number; // 1-based
  pageIndex: number; // 0-based
  cssWidth: number;
  cssHeight: number;
  pageWidthPt: number;
  pageHeightPt: number;
  scale: number;
  isEditing: boolean;
  handTool: boolean;
  pageSheetRef: React.RefObject<HTMLDivElement | null>;
  onJumpToPage?: (pageNum: number) => void;
  onOpenComments?: (annotationId?: string) => void;
  onToast?: (message: string, variant?: 'success' | 'error' | 'info') => void;
}

type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

interface SelectionMiniToolbarState {
  quads: PdfQuad[];
  bbox: {x: number; y: number; width: number; height: number};
  text: string;
  anchorX: number; // px within page
  anchorY: number; // px within page
}

interface ContextMenuState {
  x: number; // px within page
  y: number;
  annId: string;
}

function getStrokeDashArray(style?: string, sw = 2): string | undefined {
  if (style === 'dashed') return `${sw * 3.2} ${sw * 2}`;
  if (style === 'dotted') return `${sw} ${sw * 1.8}`;
  return undefined;
}

function renderSvgLineEnding(
  tipX: number,
  tipY: number,
  fromX: number,
  fromY: number,
  style: PdfLineEndStyle | undefined,
  color: string,
  sw: number,
  key: string,
) {
  if (!style || style === 'none') return null;
  const angle = Math.atan2(tipY - fromY, tipX - fromX);
  const size = Math.max(7, sw * 3.4);

  if (style === 'arrow') {
    const a1 = angle - Math.PI * 0.82;
    const a2 = angle + Math.PI * 0.82;
    const x1 = tipX + Math.cos(a1) * size;
    const y1 = tipY + Math.sin(a1) * size;
    const x2 = tipX + Math.cos(a2) * size;
    const y2 = tipY + Math.sin(a2) * size;
    return (
      <polygon
        key={key}
        points={`${tipX},${tipY} ${x1},${y1} ${x2},${y2}`}
        fill={color}
      />
    );
  }
  if (style === 'dot') {
    return (
      <circle
        key={key}
        cx={tipX}
        cy={tipY}
        r={Math.max(3, sw * 1.5)}
        fill={color}
      />
    );
  }
  if (style === 'square') {
    const s = Math.max(5, sw * 2.4);
    return (
      <rect
        key={key}
        x={tipX - s / 2}
        y={tipY - s / 2}
        width={s}
        height={s}
        fill={color}
      />
    );
  }
  return null;
}

export const PdfEditLayer: React.FC<PdfEditLayerProps> = ({
  fileId,
  pdfDoc,
  pageNumber,
  pageIndex,
  cssWidth,
  cssHeight,
  pageWidthPt,
  pageHeightPt,
  scale,
  isEditing,
  handTool,
  pageSheetRef,
  onJumpToPage,
  onOpenComments,
  onToast,
}) => {
  const docState = useEditStore((s) => s.docs[fileId]);
  const toolDefaults = useEditStore((s) => s.toolDefaults);
  const authorName = useEditStore((s) => s.authorName);
  const stylusFirstMode = useEditStore((s) => s.stylusFirstMode);

  const annotations = docState?.history.present.annotations ?? [];
  const selectedIds = docState?.selectedIds ?? [];
  const activeTool = docState?.activeTool ?? 'select';
  const formatPainterStyle = docState?.formatPainterStyle ?? null;
  const smoothing = docState?.smoothing ?? 45;
  const measureScale = docState?.measureScale ?? {pointsPerUnit: 72 / 25.4, unit: 'mm' as const};
  const pendingStamp = docState?.pendingStamp ?? {name: 'Approved', label: 'APPROVED', color: '#15803D'};
  const pendingImageDataUrl = docState?.pendingImageDataUrl ?? null;

  const pageAnns = useMemo(
    () =>
      annotations
        .filter((a) => a.pageIndex === pageIndex)
        .sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0)),
    [annotations, pageIndex],
  );

  // Interactive draft & transient states
  const [draftBox, setDraftBox] = useState<{
    tool: PdfAnnotationItemTool;
    start: PdfPoint;
    current: PdfPoint;
  } | null>(null);
  const [draftFreehand, setDraftFreehand] = useState<{
    tool: 'freehand' | 'highlighter-pen';
    points: PdfPoint[];
  } | null>(null);
  const [draftPoly, setDraftPoly] = useState<{
    tool: 'polygon' | 'polyline' | 'measure-area';
    points: PdfPoint[];
    cursor?: PdfPoint;
  } | null>(null);
  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [miniToolbar, setMiniToolbar] = useState<SelectionMiniToolbarState | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [isDragOverImage, setIsDragOverImage] = useState(false);

  // Track active pointer IDs for multi-touch pinch/palm rejection + rAF move throttle
  const activePointersRef = useRef<Set<number>>(new Set());
  const rafRef = useRef<number | null>(null);
  const surfaceMoveRafRef = useRef<number | null>(null);
  const pendingSurfaceMoveRef = useRef<{
    clientX: number;
    clientY: number;
    pointerType: string;
    pressure: number;
    shiftKey: boolean;
  } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const isErasingRef = useRef(false);

  // Active transform session (move, resize, rotate, or callout-tip drag)
  const transformRef = useRef<{
    kind: 'move' | 'resize' | 'rotate' | 'leader-tip';
    annId: string;
    handle?: ResizeHandle;
    startClientX: number;
    startClientY: number;
    origAnn: PdfAnnotationItem;
    beforeAllAnnotations: PdfAnnotationItem[];
  } | null>(null);

  const pageAspect = cssWidth / Math.max(1, cssHeight);

  const clientToNorm = useCallback(
    (clientX: number, clientY: number, pressure?: number): PdfPoint => {
      const sheet = pageSheetRef.current;
      if (!sheet) return {x: 0.1, y: 0.1, pressure};
      const rect = sheet.getBoundingClientRect();
      return {
        x: Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width))),
        y: Math.min(1, Math.max(0, (clientY - rect.top) / Math.max(1, rect.height))),
        pressure,
      };
    },
    [pageSheetRef],
  );

  const hasSelectableTextLayer = useCallback((): boolean => {
    const sheet = pageSheetRef.current;
    if (!sheet) return false;
    const textLayer = sheet.querySelector('.textLayer');
    if (!textLayer) return false;
    return (textLayer.textContent?.trim().length ?? 0) > 0;
  }, [pageSheetRef]);

  // Clear drafts / context menu on Esc or tool switch
  useEffect(() => {
    setDraftBox(null);
    setDraftFreehand(null);
    setDraftPoly(null);
    setContextMenu(null);
    setMiniToolbar(null);
  }, [activeTool, isEditing]);

  // Cancel polygon/polyline on Esc, commit on Enter
  useEffect(() => {
    if (!draftPoly) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDraftPoly(null);
      } else if (e.key === 'Enter' && draftPoly.points.length >= 2) {
        commitPolygonDraft(draftPoly.tool, draftPoly.points);
        setDraftPoly(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [draftPoly]);

  const commitPolygonDraft = useCallback(
    (tool: 'polygon' | 'polyline' | 'measure-area', points: PdfPoint[]) => {
      if (points.length < (tool === 'polyline' ? 2 : 3)) return;
      const xs = points.map((p) => p.x);
      const ys = points.map((p) => p.y);
      const minX = Math.min(...xs);
      const minY = Math.min(...ys);
      const maxX = Math.max(...xs);
      const maxY = Math.max(...ys);
      const style = getDefaultStyleForTool(tool, toolDefaults);
      const label =
        tool === 'measure-area'
          ? computePolygonAreaPerimeter(points, pageWidthPt, pageHeightPt, measureScale).formatted
          : undefined;
      useEditStore.getState().addAnnotation(fileId, {
        pageIndex,
        tool,
        x: minX,
        y: minY,
        width: Math.max(0.01, maxX - minX),
        height: Math.max(0.01, maxY - minY),
        points,
        color: style.color,
        strokeColor: style.strokeColor,
        fillColor: tool === 'polyline' ? 'transparent' : style.fillColor,
        strokeWidth: style.strokeWidth,
        strokeStyle: style.strokeStyle,
        opacity: style.opacity,
        text: label,
        measureScale: tool === 'measure-area' ? measureScale : undefined,
      });
    },
    [fileId, measureScale, pageHeightPt, pageIndex, pageWidthPt, toolDefaults],
  );

  // Detect real DOM text selection inside pdf.js .textLayer for floating mini-toolbar or direct markup tool
  useEffect(() => {
    if (!isEditing || handTool) {
      setMiniToolbar(null);
      return;
    }
    const isMarkupTool =
      activeTool === 'highlight' ||
      activeTool === 'underline' ||
      activeTool === 'strikethrough' ||
      activeTool === 'squiggly';

    if (activeTool !== 'select' && !isMarkupTool) {
      setMiniToolbar(null);
      return;
    }

    const handleMouseUp = () => {
      window.setTimeout(() => {
        const sheet = pageSheetRef.current;
        if (!sheet) return;
        const sel = window.getSelection();
        const extracted = domSelectionToNormalizedQuads(sel, sheet);
        if (!extracted) {
          setMiniToolbar(null);
          return;
        }

        if (isMarkupTool) {
          // Immediately bind the active markup tool to the selected text's QuadPoints!
          const style = getDefaultStyleForTool(activeTool, toolDefaults);
          useEditStore.getState().addAnnotation(fileId, {
            pageIndex,
            tool: activeTool,
            x: extracted.bbox.x,
            y: extracted.bbox.y,
            width: extracted.bbox.width,
            height: extracted.bbox.height,
            quadPoints: extracted.quads,
            selectedText: extracted.text.slice(0, 240),
            color: style.color,
            fillColor: activeTool === 'highlight' ? style.color : 'transparent',
            strokeColor: activeTool === 'highlight' ? 'transparent' : style.color,
            opacity: activeTool === 'highlight' ? style.opacity : 1,
            strokeWidth: style.strokeWidth,
          });
          sel?.removeAllRanges();
          setMiniToolbar(null);
          return;
        }

        // Select tool: show floating mini-toolbar cleanly above the selection
        const anchorX = Math.max(
          130,
          Math.min(cssWidth - 130, (extracted.bbox.x + extracted.bbox.width / 2) * cssWidth),
        );
        const anchorY = Math.max(44, extracted.bbox.y * cssHeight - 10);
        setMiniToolbar({
          quads: extracted.quads,
          bbox: extracted.bbox,
          text: extracted.text,
          anchorX,
          anchorY,
        });
      }, 20);
    };

    document.addEventListener('mouseup', handleMouseUp);
    document.addEventListener('touchend', handleMouseUp);
    return () => {
      document.removeEventListener('mouseup', handleMouseUp);
      document.removeEventListener('touchend', handleMouseUp);
    };
  }, [activeTool, cssHeight, cssWidth, fileId, handTool, isEditing, pageIndex, pageSheetRef, toolDefaults]);

  const applySelectionMarkup = useCallback(
    (
      tool: 'highlight' | 'underline' | 'strikethrough' | 'squiggly',
      colorOverride?: string,
      openCommentAfter = false,
    ) => {
      if (!miniToolbar) return;
      const style = getDefaultStyleForTool(tool, toolDefaults);
      const color = colorOverride || style.color;
      const created = useEditStore.getState().addAnnotation(fileId, {
        pageIndex,
        tool,
        x: miniToolbar.bbox.x,
        y: miniToolbar.bbox.y,
        width: miniToolbar.bbox.width,
        height: miniToolbar.bbox.height,
        quadPoints: miniToolbar.quads,
        selectedText: miniToolbar.text.slice(0, 240),
        text: openCommentAfter ? '' : undefined,
        color,
        fillColor: tool === 'highlight' ? color : 'transparent',
        strokeColor: tool === 'highlight' ? 'transparent' : color,
        opacity: tool === 'highlight' ? 0.38 : 1,
        strokeWidth: style.strokeWidth,
      });
      window.getSelection()?.removeAllRanges();
      setMiniToolbar(null);
      if (openCommentAfter) {
        onOpenComments?.(created.id);
      }
    },
    [fileId, miniToolbar, onOpenComments, pageIndex, toolDefaults],
  );

  // Pointer handlers for transforming existing annotations (move / 8 resize handles / rotate / callout tip)
  const beginTransform = useCallback(
    (
      e: React.PointerEvent,
      kind: 'move' | 'resize' | 'rotate' | 'leader-tip',
      ann: PdfAnnotationItem,
      handle?: ResizeHandle,
    ) => {
      if (!isEditing || handTool || ann.locked) return;
      e.stopPropagation();
      e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);

      const store = useEditStore.getState();
      if (!selectedIds.includes(ann.id)) {
        if (e.shiftKey) store.toggleSelectId(fileId, ann.id);
        else store.selectIds(fileId, [ann.id]);
      }

      const currentAll = store.docs[fileId]?.history.present.annotations ?? [];
      transformRef.current = {
        kind,
        annId: ann.id,
        handle,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origAnn: structuredClone(ann),
        beforeAllAnnotations: structuredClone(currentAll),
      };
    },
    [fileId, handTool, isEditing, selectedIds],
  );

  const handleGlobalTransformMove = useCallback(
    (e: PointerEvent) => {
      const tr = transformRef.current;
      if (!tr) return;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        const dxNorm = (e.clientX - tr.startClientX) / Math.max(1, cssWidth);
        const dyNorm = (e.clientY - tr.startClientY) / Math.max(1, cssHeight);
        const orig = tr.origAnn;
        const store = useEditStore.getState();

        if (tr.kind === 'move') {
          const rawBox = {
            x: Math.max(0, Math.min(1 - orig.width, orig.x + dxNorm)),
            y: Math.max(0, Math.min(1 - orig.height, orig.y + dyNorm)),
            width: orig.width,
            height: orig.height,
          };
          const otherBoxes = pageAnns
            .filter((a) => a.id !== orig.id)
            .map((a) => ({x: a.x, y: a.y, width: a.width, height: a.height}));
          const snapped = e.altKey
            ? {x: rawBox.x, y: rawBox.y, guides: [] as SnapGuide[]}
            : computeSnapPosition(rawBox, otherBoxes, 0.012);

          const appliedDx = snapped.x - orig.x;
          const appliedDy = snapped.y - orig.y;
          setSnapGuides(snapped.guides);

          const patch: Partial<PdfAnnotationItem> = {
            x: snapped.x,
            y: snapped.y,
            points: orig.points?.map((p) => ({...p, x: p.x + appliedDx, y: p.y + appliedDy})),
            startPoint: orig.startPoint
              ? {x: orig.startPoint.x + appliedDx, y: orig.startPoint.y + appliedDy}
              : undefined,
            endPoint: orig.endPoint
              ? {x: orig.endPoint.x + appliedDx, y: orig.endPoint.y + appliedDy}
              : undefined,
            leaderPoints: orig.leaderPoints?.map((p) => ({x: p.x + appliedDx, y: p.y + appliedDy})),
            quadPoints: orig.quadPoints?.map(
              (q) =>
                [
                  q[0] + appliedDx, q[1] + appliedDy,
                  q[2] + appliedDx, q[3] + appliedDy,
                  q[4] + appliedDx, q[5] + appliedDy,
                  q[6] + appliedDx, q[7] + appliedDy,
                ] as PdfQuad,
            ),
          };
          store.updateAnnotation(fileId, orig.id, patch, false);
        } else if (tr.kind === 'resize' && tr.handle) {
          let x = orig.x;
          let y = orig.y;
          let w = orig.width;
          let h = orig.height;
          const hnd = tr.handle;

          if (hnd.includes('e')) w = Math.max(0.015, orig.width + dxNorm);
          if (hnd.includes('s')) h = Math.max(0.015, orig.height + dyNorm);
          if (hnd.includes('w')) {
            const clampedDx = Math.min(orig.width - 0.015, dxNorm);
            x = orig.x + clampedDx;
            w = orig.width - clampedDx;
          }
          if (hnd.includes('n')) {
            const clampedDy = Math.min(orig.height - 0.015, dyNorm);
            y = orig.y + clampedDy;
            h = orig.height - clampedDy;
          }

          // Preserve aspect ratio when Shift is held OR lockAspectRatio is set (images/signatures)
          if ((e.shiftKey || orig.lockAspectRatio) && hnd.length === 2 && orig.width > 0 && orig.height > 0) {
            const ratio = orig.width / orig.height;
            if (Math.abs(dxNorm) >= Math.abs(dyNorm)) {
              const nextH = Math.max(0.015, w / ratio);
              if (hnd.includes('n')) y = orig.y + orig.height - nextH;
              h = nextH;
            } else {
              const nextW = Math.max(0.015, h * ratio);
              if (hnd.includes('w')) x = orig.x + orig.width - nextW;
              w = nextW;
            }
          }

          const sx = orig.width > 1e-4 ? w / orig.width : 1;
          const sy = orig.height > 1e-4 ? h / orig.height : 1;
          const patch: Partial<PdfAnnotationItem> = {
            x: Math.max(0, x),
            y: Math.max(0, y),
            width: Math.min(1, w),
            height: Math.min(1, h),
          };
          if (orig.points) {
            patch.points = orig.points.map((p) => ({
              ...p,
              x: x + (p.x - orig.x) * sx,
              y: y + (p.y - orig.y) * sy,
            }));
          }
          if (orig.startPoint && orig.endPoint) {
            patch.startPoint = {
              x: x + (orig.startPoint.x - orig.x) * sx,
              y: y + (orig.startPoint.y - orig.y) * sy,
            };
            patch.endPoint = {
              x: x + (orig.endPoint.x - orig.x) * sx,
              y: y + (orig.endPoint.y - orig.y) * sy,
            };
            if (orig.tool === 'measure-distance') {
              patch.text = computeDistanceMeasurement(
                patch.startPoint,
                patch.endPoint,
                pageWidthPt,
                pageHeightPt,
                orig.measureScale ?? measureScale,
              ).formatted;
            }
          }
          store.updateAnnotation(fileId, orig.id, patch, false);
        } else if (tr.kind === 'rotate') {
          const sheet = pageSheetRef.current;
          if (!sheet) return;
          const rect = sheet.getBoundingClientRect();
          const cx = rect.left + (orig.x + orig.width / 2) * rect.width;
          const cy = rect.top + (orig.y + orig.height / 2) * rect.height;
          let deg = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI + 90;
          if (e.shiftKey) deg = Math.round(deg / 15) * 15;
          deg = ((Math.round(deg) % 360) + 360) % 360;
          store.updateAnnotation(fileId, orig.id, {rotation: deg}, false);
        } else if (tr.kind === 'leader-tip') {
          const tip = clientToNorm(e.clientX, e.clientY);
          const boxCenterX = orig.x + orig.width / 2;
          const knee: PdfPoint = {
            x: tip.x < boxCenterX ? Math.max(0.01, orig.x - 0.03) : Math.min(0.99, orig.x + orig.width + 0.03),
            y: orig.y + orig.height / 2,
          };
          store.updateAnnotation(fileId, orig.id, {leaderPoints: [tip, knee]}, false);
        }
      });
    },
    [clientToNorm, cssHeight, cssWidth, fileId, measureScale, pageAnns, pageHeightPt, pageSheetRef, pageWidthPt],
  );

  const handleGlobalTransformUp = useCallback(() => {
    const tr = transformRef.current;
    if (!tr) return;
    transformRef.current = null;
    setSnapGuides([]);
    useEditStore.getState().commitTransientSnapshot(fileId, tr.beforeAllAnnotations);
  }, [fileId]);

  useEffect(() => {
    window.addEventListener('pointermove', handleGlobalTransformMove);
    window.addEventListener('pointerup', handleGlobalTransformUp);
    window.addEventListener('pointercancel', handleGlobalTransformUp);
    return () => {
      window.removeEventListener('pointermove', handleGlobalTransformMove);
      window.removeEventListener('pointerup', handleGlobalTransformUp);
      window.removeEventListener('pointercancel', handleGlobalTransformUp);
    };
  }, [handleGlobalTransformMove, handleGlobalTransformUp]);

  // Surface pointer down (creating new annotations or erasing strokes)
  const handleSurfacePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isEditing || handTool) return;
    if (e.button === 2) return; // right-click handled by context menu

    activePointersRef.current.add(e.pointerId);
    // Palm rejection & 2-finger pinch/pan guard: never start or continue a drawing with >=2 fingers
    if (activePointersRef.current.size >= 2) {
      setDraftFreehand(null);
      setDraftBox(null);
      isErasingRef.current = false;
      transformRef.current = null;
      return;
    }
    if (e.pointerType === 'touch' && (e.width > 24 || e.height > 24)) {
      return;
    }
    // Phase 5: Stylus-First mode — touch fingers scroll/pan; only stylus pen or mouse draws
    if (stylusFirstMode && e.pointerType === 'touch' && activeTool !== 'select') {
      return;
    }

    setContextMenu(null);
    setMiniToolbar(null);

    const pt = clientToNorm(e.clientX, e.clientY, e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5);
    const store = useEditStore.getState();

    if (activeTool === 'select') {
      store.clearSelection(fileId);
      store.selectTextEdit(fileId, null);
      store.selectImageEdit(fileId, null);
      setEditingTextId(null);
      return;
    }

    if (activeTool === 'edit-text' || activeTool === 'edit-image') {
      store.selectTextEdit(fileId, null);
      store.selectImageEdit(fileId, null);
      return;
    }

    if (activeTool === 'eraser') {
      isErasingRef.current = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      store.eraseStrokeAt(fileId, pageIndex, pt, 0.025);
      return;
    }

    const style = getDefaultStyleForTool(activeTool, toolDefaults);

    // Click-to-place tools (FreeText box OR real selectable PDF page text)
    if (activeTool === 'text' || activeTool === 'add-text') {
      const created = store.addAnnotation(fileId, {
        pageIndex,
        tool: activeTool,
        x: Math.min(0.72, pt.x),
        y: Math.min(0.88, pt.y),
        width: 0.28,
        height: 0.06,
        text: activeTool === 'add-text' ? 'Type page text...' : 'Type text...',
        color: style.color,
        fillColor: style.fillColor,
        strokeColor: style.strokeColor,
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        bold: style.bold,
        italic: style.italic,
        underline: style.underline,
        align: style.align,
        lineHeight: style.lineHeight,
        opacity: style.opacity,
      });
      setEditingTextId(created.id);
      store.setActiveTool(fileId, 'select');
      return;
    }

    if (activeTool === 'callout') {
      const boxX = Math.min(0.68, Math.max(0.08, pt.x + 0.06));
      const boxY = Math.max(0.04, Math.min(0.85, pt.y - 0.06));
      const created = store.addAnnotation(fileId, {
        pageIndex,
        tool: 'callout',
        x: boxX,
        y: boxY,
        width: 0.26,
        height: 0.08,
        text: 'Callout note',
        color: style.color,
        fillColor: style.fillColor || '#FFFFFF',
        strokeColor: style.strokeColor || '#1D4ED8',
        strokeWidth: style.strokeWidth,
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        lineEndEnd: 'arrow',
        leaderPoints: [pt, {x: Math.max(0.02, boxX - 0.03), y: boxY + 0.04}],
      });
      setEditingTextId(created.id);
      store.setActiveTool(fileId, 'select');
      return;
    }

    if (activeTool === 'sticky') {
      const created = store.addAnnotation(fileId, {
        pageIndex,
        tool: 'sticky',
        x: Math.min(0.94, pt.x),
        y: Math.min(0.94, pt.y),
        width: 0.042,
        height: 0.042,
        text: '',
        color: style.color,
        fillColor: '#FEF08A',
        strokeColor: '#D97706',
        opacity: 1,
      });
      onOpenComments?.(created.id);
      store.setActiveTool(fileId, 'select');
      return;
    }

    if (activeTool === 'stamp') {
      const text = pendingStamp.isDynamic
        ? formatDynamicStampText(pendingStamp.label, authorName)
        : pendingStamp.label;
      store.addAnnotation(fileId, {
        pageIndex,
        tool: 'stamp',
        x: Math.max(0.02, Math.min(0.72, pt.x - 0.13)),
        y: Math.max(0.02, Math.min(0.88, pt.y - 0.035)),
        width: 0.26,
        height: pendingStamp.isDynamic ? 0.075 : 0.06,
        text: pendingStamp.imageDataUrl ? undefined : text,
        imageDataUrl: pendingStamp.imageDataUrl,
        stampName: pendingStamp.name,
        color: pendingStamp.color,
        strokeColor: pendingStamp.color,
        opacity: 0.92,
      });
      store.setActiveTool(fileId, 'select');
      return;
    }

    if (activeTool === 'image' || activeTool === 'signature') {
      if (!pendingImageDataUrl) {
        onToast?.(
          activeTool === 'signature'
            ? 'Draw or select a signature first.'
            : 'Choose an image from the rail, paste with Ctrl+V, or drop an image onto this page.',
          'info',
        );
        return;
      }
      store.addAnnotation(fileId, {
        pageIndex,
        tool: activeTool,
        x: Math.max(0.02, Math.min(0.68, pt.x - 0.14)),
        y: Math.max(0.02, Math.min(0.8, pt.y - 0.08)),
        width: 0.28,
        height: activeTool === 'signature' ? 0.1 : 0.18,
        imageDataUrl: pendingImageDataUrl,
        color: '#0F172A',
        opacity: 1,
        lockAspectRatio: true,
      });
      store.setActiveTool(fileId, 'select');
      return;
    }

    // Multi-vertex tools (polygon, polyline, measure-area)
    if (activeTool === 'polygon' || activeTool === 'polyline' || activeTool === 'measure-area') {
      if (!draftPoly || draftPoly.tool !== activeTool) {
        setDraftPoly({tool: activeTool, points: [pt], cursor: pt});
      } else {
        const first = draftPoly.points[0];
        const closeDist = Math.hypot(pt.x - first.x, pt.y - first.y);
        if (activeTool !== 'polyline' && draftPoly.points.length >= 3 && closeDist < 0.022) {
          commitPolygonDraft(activeTool, draftPoly.points);
          setDraftPoly(null);
        } else {
          setDraftPoly({tool: activeTool, points: [...draftPoly.points, pt], cursor: pt});
        }
      }
      return;
    }

    // Freehand / Highlighter pen
    if (activeTool === 'freehand' || activeTool === 'highlighter-pen') {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      setDraftFreehand({tool: activeTool, points: [pt]});
      return;
    }

    // Drag-to-draw tools (rect, rounded-rect, ellipse, line, arrow, cloud, link, measure-distance, redact, scanned fallback markup)
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDraftBox({tool: activeTool, start: pt, current: pt});
  };

  const handleSurfacePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isEditing || handTool) return;
    if (activePointersRef.current.size >= 2) {
      setDraftFreehand(null);
      setDraftBox(null);
      isErasingRef.current = false;
      return;
    }
    if (stylusFirstMode && e.pointerType === 'touch' && activeTool !== 'select') {
      return;
    }

    if (!isErasingRef.current && !draftPoly && !draftFreehand && !draftBox) {
      return;
    }

    // Phase 5: Throttle high-frequency pointer moves with requestAnimationFrame (60fps cap)
    pendingSurfaceMoveRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      pointerType: e.pointerType,
      pressure: e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5,
      shiftKey: e.shiftKey,
    };

    if (surfaceMoveRafRef.current !== null) return;
    surfaceMoveRafRef.current = requestAnimationFrame(() => {
      surfaceMoveRafRef.current = null;
      const ev = pendingSurfaceMoveRef.current;
      if (!ev || activePointersRef.current.size >= 2) return;

      const pt = clientToNorm(ev.clientX, ev.clientY, ev.pressure);

      if (isErasingRef.current && activeTool === 'eraser') {
        useEditStore.getState().eraseStrokeAt(fileId, pageIndex, pt, 0.025);
        return;
      }

      if (draftPoly) {
        setDraftPoly((prev) => (prev ? {...prev, cursor: pt} : null));
        return;
      }

      if (draftFreehand) {
        setDraftFreehand((prev) => (prev ? {...prev, points: [...prev.points, pt]} : null));
        return;
      }

      if (draftBox) {
        let nextPt = pt;
        if (ev.shiftKey) {
          if (draftBox.tool === 'line' || draftBox.tool === 'arrow' || draftBox.tool === 'measure-distance') {
            nextPt = constrainPointWithShift(draftBox.start, pt, 'angle45', pageAspect);
          } else if (
            draftBox.tool === 'rect' ||
            draftBox.tool === 'rounded-rect' ||
            draftBox.tool === 'ellipse' ||
            draftBox.tool === 'cloud'
          ) {
            nextPt = constrainPointWithShift(draftBox.start, pt, 'square', pageAspect);
          }
        }
        setDraftBox((prev) => (prev ? {...prev, current: nextPt} : null));
      }
    });
  };

  const handleSurfacePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (surfaceMoveRafRef.current !== null) {
      cancelAnimationFrame(surfaceMoveRafRef.current);
      surfaceMoveRafRef.current = null;
    }
    pendingSurfaceMoveRef.current = null;
    if (isErasingRef.current) {
      isErasingRef.current = false;
      return;
    }

    const store = useEditStore.getState();

    if (draftFreehand) {
      const smoothed = smoothFreehandPoints(draftFreehand.points, smoothing);
      if (smoothed.length > 1) {
        const xs = smoothed.map((p) => p.x);
        const ys = smoothed.map((p) => p.y);
        const minX = Math.min(...xs);
        const minY = Math.min(...ys);
        const style = getDefaultStyleForTool(draftFreehand.tool, toolDefaults);
        store.addAnnotation(fileId, {
          pageIndex,
          tool: draftFreehand.tool,
          x: minX,
          y: minY,
          width: Math.max(0.01, Math.max(...xs) - minX),
          height: Math.max(0.01, Math.max(...ys) - minY),
          points: smoothed,
          color: style.color,
          strokeColor: style.strokeColor,
          strokeWidth: style.strokeWidth,
          opacity: style.opacity,
          blendMode: draftFreehand.tool === 'highlighter-pen' ? 'multiply' : 'normal',
          smoothing,
        });
      }
      setDraftFreehand(null);
      return;
    }

    if (draftBox) {
      const {tool, start, current} = draftBox;
      const minX = Math.min(start.x, current.x);
      const minY = Math.min(start.y, current.y);
      const w = Math.abs(current.x - start.x);
      const h = Math.abs(current.y - start.y);
      setDraftBox(null);

      if (w < 0.008 && h < 0.008) return;
      const style = getDefaultStyleForTool(tool, toolDefaults);

      if (tool === 'line' || tool === 'arrow' || tool === 'measure-distance') {
        const label =
          tool === 'measure-distance'
            ? computeDistanceMeasurement(start, current, pageWidthPt, pageHeightPt, measureScale).formatted
            : undefined;
        store.addAnnotation(fileId, {
          pageIndex,
          tool,
          x: minX,
          y: minY,
          width: Math.max(0.01, w),
          height: Math.max(0.01, h),
          startPoint: start,
          endPoint: current,
          color: style.color,
          strokeColor: style.strokeColor,
          strokeWidth: style.strokeWidth,
          strokeStyle: style.strokeStyle,
          lineEndStart: style.lineEndStart,
          lineEndEnd: tool === 'arrow' ? style.lineEndEnd || 'arrow' : style.lineEndEnd,
          opacity: style.opacity,
          text: label,
          measureScale: tool === 'measure-distance' ? measureScale : undefined,
        });
      } else {
        const quad: PdfQuad = [minX, minY, minX + w, minY, minX, minY + h, minX + w, minY + h];
        const sampledWhiteoutBg =
          tool === 'whiteout'
            ? samplePageBackgroundColor(
                pageSheetRef.current?.querySelector<HTMLCanvasElement>('canvas[data-page-canvas]') ?? null,
                {x: minX, y: minY, width: Math.max(0.01, w), height: Math.max(0.01, h)},
              )
            : undefined;
        store.addAnnotation(fileId, {
          pageIndex,
          tool,
          x: minX,
          y: minY,
          width: Math.max(0.01, w),
          height: Math.max(0.01, h),
          quadPoints:
            tool === 'highlight' || tool === 'underline' || tool === 'strikethrough' || tool === 'squiggly'
              ? [quad]
              : undefined,
          color: tool === 'whiteout' ? sampledWhiteoutBg || '#FFFFFF' : style.color,
          fillColor: tool === 'whiteout' ? sampledWhiteoutBg || '#FFFFFF' : style.fillColor,
          strokeColor: style.strokeColor,
          strokeWidth: style.strokeWidth,
          strokeStyle: style.strokeStyle,
          borderRadius: tool === 'rounded-rect' ? style.borderRadius || 10 : 0,
          opacity: style.opacity,
          linkTarget: tool === 'link' ? {type: 'url', value: 'https://'} : undefined,
        });
      }
    }
  };

  const handleSurfaceDoubleClick = () => {
    if (draftPoly && draftPoly.points.length >= 2) {
      commitPolygonDraft(draftPoly.tool, draftPoly.points);
      setDraftPoly(null);
    }
  };

  // Drag-and-drop image files directly onto any page in Edit mode
  const handleDropImage = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isEditing) return;
    const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDragOverImage(false);
    const pt = clientToNorm(e.clientX, e.clientY);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        useEditStore.getState().addAnnotation(fileId, {
          pageIndex,
          tool: 'image',
          x: Math.max(0.02, Math.min(0.68, pt.x - 0.14)),
          y: Math.max(0.02, Math.min(0.78, pt.y - 0.09)),
          width: 0.28,
          height: 0.18,
          imageDataUrl: reader.result,
          color: '#0F172A',
          opacity: 1,
          lockAspectRatio: true,
        });
        onToast?.('Image added to page.', 'success');
      }
    };
    reader.readAsDataURL(files[0]);
  };

  // Determine whether the overlay surface itself should capture pointer events or pass through to .textLayer
  const isMarkupTool =
    activeTool === 'highlight' ||
    activeTool === 'underline' ||
    activeTool === 'strikethrough' ||
    activeTool === 'squiggly';

  const shouldPassThroughToTextLayer =
    !isEditing ||
    handTool ||
    activeTool === 'select' ||
    (isMarkupTool && hasSelectableTextLayer());

  const openContextMenuFor = (e: React.MouseEvent, annId: string) => {
    if (!isEditing) return;
    e.preventDefault();
    e.stopPropagation();
    const sheet = pageSheetRef.current;
    if (!sheet) return;
    const rect = sheet.getBoundingClientRect();
    if (!selectedIds.includes(annId)) {
      useEditStore.getState().selectIds(fileId, [annId]);
    }
    setContextMenu({
      x: Math.max(8, Math.min(cssWidth - 196, e.clientX - rect.left)),
      y: Math.max(8, Math.min(cssHeight - 260, e.clientY - rect.top)),
      annId,
    });
  };

  const renderAnnotationSvg = (ann: PdfAnnotationItem) => {
    const x = ann.x * cssWidth;
    const y = ann.y * cssHeight;
    const w = Math.max(2, ann.width * cssWidth);
    const h = Math.max(2, ann.height * cssHeight);
    const sw = Math.max(1, (ann.strokeWidth || 2) * Math.max(0.65, scale));
    const strokeCol = ann.strokeColor && ann.strokeColor !== 'transparent' ? ann.strokeColor : ann.color;
    const fillCol = ann.fillColor && ann.fillColor !== 'transparent' ? ann.fillColor : 'none';
    const dash = getStrokeDashArray(ann.strokeStyle, sw);
    const rotTransform = ann.rotation ? `rotate(${ann.rotation} ${x + w / 2} ${y + h / 2})` : undefined;

    const handleClickObj = (e: React.MouseEvent) => {
      if (!isEditing || handTool) return;
      e.stopPropagation();
      const store = useEditStore.getState();
      if (formatPainterStyle) {
        store.applyFormatPainter(fileId, ann.id);
        onToast?.('Applied style with Format Painter.', 'info');
        return;
      }
      if (e.shiftKey) store.toggleSelectId(fileId, ann.id);
      else store.selectIds(fileId, [ann.id]);
    };

    const commonProps = {
      style: {
        pointerEvents: (isEditing && !handTool && activeTool === 'select' ? 'auto' : 'none') as React.CSSProperties['pointerEvents'],
        cursor: isEditing && !handTool && activeTool === 'select' ? (ann.locked ? 'not-allowed' : 'move') : undefined,
        mixBlendMode: (ann.blendMode === 'multiply' ? 'multiply' : 'normal') as React.CSSProperties['mixBlendMode'],
      },
      onClick: handleClickObj,
      onPointerDown: (e: React.PointerEvent) => {
        if (isEditing && !handTool && activeTool === 'select' && !formatPainterStyle) {
          beginTransform(e, 'move', ann);
        }
      },
      onContextMenu: (e: React.MouseEvent) => openContextMenuFor(e, ann.id),
    };

    // Text Markups (with QuadPoints support)
    if (
      ann.tool === 'highlight' ||
      ann.tool === 'underline' ||
      ann.tool === 'strikethrough' ||
      ann.tool === 'squiggly'
    ) {
      const quads: PdfQuad[] =
        ann.quadPoints && ann.quadPoints.length > 0
          ? ann.quadPoints
          : [[ann.x, ann.y, ann.x + ann.width, ann.y, ann.x, ann.y + ann.height, ann.x + ann.width, ann.y + ann.height]];
      return (
        <g key={ann.id} {...commonProps} opacity={ann.opacity ?? (ann.tool === 'highlight' ? 0.38 : 1)}>
          {quads.map((q, qi) => {
            const qx1 = Math.min(q[0], q[2], q[4], q[6]) * cssWidth;
            const qx2 = Math.max(q[0], q[2], q[4], q[6]) * cssWidth;
            const qy1 = Math.min(q[1], q[3], q[5], q[7]) * cssHeight;
            const qy2 = Math.max(q[1], q[3], q[5], q[7]) * cssHeight;
            if (ann.tool === 'highlight') {
              return (
                <rect
                  key={qi}
                  x={qx1}
                  y={qy1}
                  width={Math.max(2, qx2 - qx1)}
                  height={Math.max(2, qy2 - qy1)}
                  fill={ann.color}
                  rx={2}
                />
              );
            }
            if (ann.tool === 'underline') {
              return (
                <line
                  key={qi}
                  x1={qx1}
                  y1={qy2 - 1}
                  x2={qx2}
                  y2={qy2 - 1}
                  stroke={ann.color}
                  strokeWidth={Math.max(1.5, sw)}
                />
              );
            }
            if (ann.tool === 'strikethrough') {
              const my = (qy1 + qy2) / 2;
              return (
                <line
                  key={qi}
                  x1={qx1}
                  y1={my}
                  x2={qx2}
                  y2={my}
                  stroke={ann.color}
                  strokeWidth={Math.max(1.5, sw)}
                />
              );
            }
            return (
              <path
                key={qi}
                d={buildSquigglySvgPath(qx1, qx2, qy2 - 1, Math.max(1.5, 2 * scale), Math.max(4, 6 * scale))}
                fill="none"
                stroke={ann.color}
                strokeWidth={Math.max(1.2, sw * 0.85)}
              />
            );
          })}
        </g>
      );
    }

    if (ann.tool === 'rect' || ann.tool === 'rounded-rect' || ann.tool === 'redact' || ann.tool === 'whiteout') {
      const isWhiteout = ann.tool === 'whiteout';
      return (
        <g key={ann.id} transform={rotTransform} {...commonProps}>
          <rect
            x={x}
            y={y}
            width={w}
            height={h}
            rx={ann.tool === 'rounded-rect' ? (ann.borderRadius ?? 10) * scale : 0}
            fill={ann.tool === 'redact' ? '#000000' : isWhiteout ? (ann.fillColor && ann.fillColor !== 'transparent' ? ann.fillColor : '#FFFFFF') : fillCol}
            stroke={
              ann.tool === 'redact'
                ? '#EF4444'
                : isWhiteout
                  ? isEditing
                    ? '#94A3B8'
                    : 'none'
                  : ann.strokeColor === 'transparent'
                    ? 'none'
                    : strokeCol
            }
            strokeWidth={ann.tool === 'redact' ? 1.5 : isWhiteout ? 1 : sw}
            strokeDasharray={ann.tool === 'redact' ? '4 2' : isWhiteout ? '3 2' : dash}
            opacity={ann.tool === 'redact' ? 0.92 : ann.opacity}
          />
        </g>
      );
    }

    if (ann.tool === 'ellipse') {
      return (
        <g key={ann.id} transform={rotTransform} {...commonProps}>
          <ellipse
            cx={x + w / 2}
            cy={y + h / 2}
            rx={w / 2}
            ry={h / 2}
            fill={fillCol}
            stroke={ann.strokeColor === 'transparent' ? 'none' : strokeCol}
            strokeWidth={sw}
            strokeDasharray={dash}
            opacity={ann.opacity}
          />
        </g>
      );
    }

    if (ann.tool === 'cloud') {
      return (
        <g key={ann.id} transform={rotTransform} {...commonProps}>
          <path
            d={buildCloudSvgPath(x, y, w, h)}
            fill={fillCol}
            stroke={strokeCol}
            strokeWidth={sw}
            strokeDasharray={dash}
            opacity={ann.opacity}
          />
        </g>
      );
    }

    if (ann.tool === 'line' || ann.tool === 'arrow' || ann.tool === 'measure-distance') {
      const sp = ann.startPoint ?? {x: ann.x, y: ann.y};
      const ep = ann.endPoint ?? {x: ann.x + ann.width, y: ann.y + ann.height};
      const x1 = sp.x * cssWidth;
      const y1 = sp.y * cssHeight;
      const x2 = ep.x * cssWidth;
      const y2 = ep.y * cssHeight;
      const endStyle = ann.lineEndEnd ?? (ann.tool === 'arrow' ? 'arrow' : 'none');
      const measureLabel =
        ann.tool === 'measure-distance'
          ? ann.text || computeDistanceMeasurement(sp, ep, pageWidthPt, pageHeightPt, ann.measureScale ?? measureScale).formatted
          : null;

      return (
        <g key={ann.id} {...commonProps} opacity={ann.opacity}>
          {/* Wider transparent hit target for easy line clicking */}
          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={Math.max(12, sw + 10)} />
          <line
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={strokeCol}
            strokeWidth={sw}
            strokeDasharray={dash}
            strokeLinecap="round"
          />
          {renderSvgLineEnding(x1, y1, x2, y2, ann.lineEndStart, strokeCol, sw, 'start')}
          {renderSvgLineEnding(x2, y2, x1, y1, endStyle, strokeCol, sw, 'end')}
          {measureLabel && (
            <g transform={`translate(${(x1 + x2) / 2}, ${(y1 + y2) / 2 - 12})`}>
              <rect x={-38} y={-10} width={76} height={18} rx={4} fill="#1E1B4B" fillOpacity={0.88} />
              <text x={0} y={3} textAnchor="middle" fill="#FFFFFF" fontSize={10} fontWeight={600}>
                {measureLabel}
              </text>
            </g>
          )}
        </g>
      );
    }

    if (
      (ann.tool === 'polygon' || ann.tool === 'polyline' || ann.tool === 'measure-area') &&
      ann.points &&
      ann.points.length >= 2
    ) {
      const ptsStr = ann.points.map((p) => `${(p.x * cssWidth).toFixed(1)},${(p.y * cssHeight).toFixed(1)}`).join(' ');
      const areaLabel =
        ann.tool === 'measure-area' && ann.points.length >= 3
          ? ann.text || computePolygonAreaPerimeter(ann.points, pageWidthPt, pageHeightPt, ann.measureScale ?? measureScale).formatted
          : null;
      return (
        <g key={ann.id} {...commonProps} opacity={ann.opacity}>
          {ann.tool === 'polyline' ? (
            <polyline
              points={ptsStr}
              fill="none"
              stroke={strokeCol}
              strokeWidth={sw}
              strokeDasharray={dash}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ) : (
            <polygon
              points={ptsStr}
              fill={fillCol}
              stroke={strokeCol}
              strokeWidth={sw}
              strokeDasharray={dash}
              strokeLinejoin="round"
            />
          )}
          {areaLabel && (
            <g transform={`translate(${x + w / 2}, ${y + h / 2})`}>
              <rect x={-64} y={-10} width={128} height={20} rx={4} fill="#1E1B4B" fillOpacity={0.88} />
              <text x={0} y={4} textAnchor="middle" fill="#FFFFFF" fontSize={10} fontWeight={600}>
                {areaLabel}
              </text>
            </g>
          )}
        </g>
      );
    }

    if ((ann.tool === 'freehand' || ann.tool === 'highlighter-pen') && ann.points && ann.points.length > 1) {
      const hasPressureVariation = ann.points.some(
        (p) => typeof p.pressure === 'number' && Math.abs(p.pressure - 0.5) > 0.08,
      );
      if (hasPressureVariation) {
        return (
          <g key={ann.id} {...commonProps} opacity={ann.opacity}>
            {ann.points.slice(1).map((p, idx) => {
              const prev = ann.points![idx];
              const pr = Math.max(0.25, Math.min(1.6, ((prev.pressure ?? 0.5) + (p.pressure ?? 0.5)) * 0.9));
              return (
                <line
                  key={idx}
                  x1={prev.x * cssWidth}
                  y1={prev.y * cssHeight}
                  x2={p.x * cssWidth}
                  y2={p.y * cssHeight}
                  stroke={strokeCol}
                  strokeWidth={Math.max(1, sw * pr)}
                  strokeLinecap="round"
                />
              );
            })}
          </g>
        );
      }
      const d = ann.points
        .map((p, i) => `${i === 0 ? 'M' : 'L'} ${(p.x * cssWidth).toFixed(1)} ${(p.y * cssHeight).toFixed(1)}`)
        .join(' ');
      return (
        <g key={ann.id} {...commonProps} opacity={ann.opacity}>
          <path d={d} fill="none" stroke="transparent" strokeWidth={Math.max(12, sw + 8)} />
          <path
            d={d}
            fill="none"
            stroke={strokeCol}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      );
    }

    if (ann.tool === 'callout' && ann.leaderPoints && ann.leaderPoints.length >= 2) {
      const tip = ann.leaderPoints[0];
      const knee = ann.leaderPoints[1];
      const tx = tip.x * cssWidth;
      const ty = tip.y * cssHeight;
      const kx = knee.x * cssWidth;
      const ky = knee.y * cssHeight;
      const attachX = kx < x ? x : kx > x + w ? x + w : x + w / 2;
      const attachY = y + h / 2;
      return (
        <g key={`${ann.id}-leader`} opacity={ann.opacity}>
          <polyline
            points={`${attachX},${attachY} ${kx},${ky} ${tx},${ty}`}
            fill="none"
            stroke={strokeCol}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          {renderSvgLineEnding(tx, ty, kx, ky, ann.lineEndEnd || 'arrow', strokeCol, sw, 'callout-tip')}
        </g>
      );
    }

    if (ann.tool === 'link') {
      const linkColor = strokeCol || '#2563EB';
      return (
        <g
          key={ann.id}
          {...commonProps}
          style={{
            ...commonProps.style,
            pointerEvents: !isEditing || activeTool === 'select' ? 'auto' : 'none',
            cursor: !isEditing ? 'pointer' : commonProps.style.cursor,
          }}
          onClick={(e) => {
            if (!isEditing) {
              e.stopPropagation();
              if (ann.linkTarget?.type === 'page') {
                const targetP = Number.parseInt(ann.linkTarget.value, 10);
                if (Number.isFinite(targetP)) onJumpToPage?.(targetP);
              } else if (ann.linkTarget?.type === 'url') {
                const safe = sanitizePdfExternalUrl(ann.linkTarget.value);
                if (safe) {
                  const anchor = document.createElement('a');
                  anchor.href = safe;
                  anchor.target = '_blank';
                  anchor.rel = 'noopener noreferrer';
                  anchor.click();
                } else {
                  onToast?.('Blocked unsafe link URL scheme.', 'error');
                }
              }
              return;
            }
            handleClickObj(e);
          }}
        >
          <rect
            x={x}
            y={y}
            width={w}
            height={h}
            fill={isEditing ? '#DBEAFE' : 'transparent'}
            fillOpacity={isEditing ? 0.35 : 0}
            stroke={isEditing ? linkColor : 'transparent'}
            strokeWidth={1.5}
            strokeDasharray="4 3"
            rx={3}
          />
        </g>
      );
    }

    return null;
  };

  // Single selected annotation on this page for selection box + 8 resize handles + rotate handle
  const selectedOnPage = useMemo(
    () => pageAnns.filter((a) => selectedIds.includes(a.id)),
    [pageAnns, selectedIds],
  );

  const contextAnn = contextMenu ? pageAnns.find((a) => a.id === contextMenu.annId) : null;

  return (
    <div
      data-pdf-edit-layer={pageIndex}
      className={`absolute inset-0 z-[4] select-none ${
        isDragOverImage ? 'ring-2 ring-inset ring-blue-500 bg-blue-500/10' : ''
      }`}
      style={{
        pointerEvents: shouldPassThroughToTextLayer ? 'none' : 'auto',
        cursor:
          !isEditing || handTool
            ? undefined
            : formatPainterStyle
              ? 'copy'
              : activeTool === 'eraser'
                ? 'cell'
                : activeTool === 'select'
                  ? undefined
                  : 'crosshair',
      }}
      onPointerDown={handleSurfacePointerDown}
      onPointerMove={handleSurfacePointerMove}
      onPointerUp={handleSurfacePointerUp}
      onPointerCancel={handleSurfacePointerUp}
      onDoubleClick={handleSurfaceDoubleClick}
      onDragOver={(e) => {
        if (!isEditing) return;
        if (Array.from(e.dataTransfer.types).includes('Files')) {
          e.preventDefault();
          setIsDragOverImage(true);
        }
      }}
      onDragLeave={() => setIsDragOverImage(false)}
      onDrop={handleDropImage}
    >
      {/* 1. Vector SVG Layer (markups, shapes, arrows, ink, clouds, polygons, measurements, callout leaders) */}
      <svg
        width={cssWidth}
        height={cssHeight}
        viewBox={`0 0 ${cssWidth} ${cssHeight}`}
        className="absolute inset-0 h-full w-full overflow-visible"
        style={{pointerEvents: 'none'}}
      >
        {pageAnns.map(renderAnnotationSvg)}

        {/* Active drag-to-draw preview */}
        {draftBox && (() => {
          const x1 = draftBox.start.x * cssWidth;
          const y1 = draftBox.start.y * cssHeight;
          const x2 = draftBox.current.x * cssWidth;
          const y2 = draftBox.current.y * cssHeight;
          const bx = Math.min(x1, x2);
          const by = Math.min(y1, y2);
          const bw = Math.max(2, Math.abs(x2 - x1));
          const bh = Math.max(2, Math.abs(y2 - y1));
          const st = getDefaultStyleForTool(draftBox.tool, toolDefaults);

          if (draftBox.tool === 'line' || draftBox.tool === 'arrow' || draftBox.tool === 'measure-distance') {
            return (
              <g opacity={0.85}>
                <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={st.color} strokeWidth={st.strokeWidth} strokeDasharray="4 2" />
                {draftBox.tool === 'arrow' && renderSvgLineEnding(x2, y2, x1, y1, 'arrow', st.color, st.strokeWidth, 'draft-arr')}
              </g>
            );
          }
          if (draftBox.tool === 'ellipse') {
            return (
              <ellipse
                cx={bx + bw / 2}
                cy={by + bh / 2}
                rx={bw / 2}
                ry={bh / 2}
                fill={st.fillColor === 'transparent' ? 'none' : st.fillColor}
                stroke={st.color}
                strokeWidth={st.strokeWidth}
                strokeDasharray="4 2"
                opacity={0.85}
              />
            );
          }
          if (draftBox.tool === 'cloud') {
            return (
              <path
                d={buildCloudSvgPath(bx, by, bw, bh)}
                fill="none"
                stroke={st.color}
                strokeWidth={st.strokeWidth}
                opacity={0.85}
              />
            );
          }
          return (
            <rect
              x={bx}
              y={by}
              width={bw}
              height={bh}
              rx={draftBox.tool === 'rounded-rect' ? 10 * scale : 0}
              fill={
                draftBox.tool === 'highlight'
                  ? st.color
                  : draftBox.tool === 'redact'
                    ? '#000000'
                    : draftBox.tool === 'whiteout'
                      ? '#FFFFFF'
                      : 'none'
              }
              fillOpacity={
                draftBox.tool === 'highlight'
                  ? 0.38
                  : draftBox.tool === 'redact'
                    ? 0.85
                    : draftBox.tool === 'whiteout'
                      ? 0.96
                      : 0
              }
              stroke={draftBox.tool === 'whiteout' ? '#64748B' : st.color}
              strokeWidth={1.8}
              strokeDasharray="4 2"
            />
          );
        })()}

        {/* Active freehand ink preview */}
        {draftFreehand && draftFreehand.points.length > 1 && (
          <path
            d={draftFreehand.points
              .map((p, i) => `${i === 0 ? 'M' : 'L'} ${(p.x * cssWidth).toFixed(1)} ${(p.y * cssHeight).toFixed(1)}`)
              .join(' ')}
            fill="none"
            stroke={getDefaultStyleForTool(draftFreehand.tool, toolDefaults).color}
            strokeWidth={getDefaultStyleForTool(draftFreehand.tool, toolDefaults).strokeWidth * Math.max(0.65, scale)}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={draftFreehand.tool === 'highlighter-pen' ? 0.38 : 0.9}
          />
        )}

        {/* Active multi-vertex polygon/polyline/measure-area preview */}
        {draftPoly && draftPoly.points.length > 0 && (
          <g>
            <polyline
              points={[...draftPoly.points, ...(draftPoly.cursor ? [draftPoly.cursor] : [])]
                .map((p) => `${(p.x * cssWidth).toFixed(1)},${(p.y * cssHeight).toFixed(1)}`)
                .join(' ')}
              fill="none"
              stroke={getDefaultStyleForTool(draftPoly.tool, toolDefaults).color}
              strokeWidth={2}
              strokeDasharray="5 3"
            />
            {draftPoly.points.map((p, idx) => (
              <circle
                key={idx}
                cx={p.x * cssWidth}
                cy={p.y * cssHeight}
                r={idx === 0 ? 5 : 3.5}
                fill={idx === 0 ? '#2563EB' : '#FFFFFF'}
                stroke="#2563EB"
                strokeWidth={1.5}
              />
            ))}
          </g>
        )}

        {/* Live Snapping Guides */}
        {snapGuides.map((g, idx) =>
          g.orientation === 'vertical' ? (
            <line
              key={idx}
              x1={g.position * cssWidth}
              y1={0}
              x2={g.position * cssWidth}
              y2={cssHeight}
              stroke={g.kind === 'center' ? '#EC4899' : '#2563EB'}
              strokeWidth={1}
              strokeDasharray="4 3"
            />
          ) : (
            <line
              key={idx}
              x1={0}
              y1={g.position * cssHeight}
              x2={cssWidth}
              y2={g.position * cssHeight}
              stroke={g.kind === 'center' ? '#EC4899' : '#2563EB'}
              strokeWidth={1}
              strokeDasharray="4 3"
            />
          ),
        )}
      </svg>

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
          // Mobile long-press for context menu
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
          beginTransform(e, 'move', ann);
        };

        const cancelLongPress = () => {
          if (longPressTimerRef.current !== null) {
            window.clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
          }
        };

        // Sticky Note Pin Icon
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
              onContextMenu={(e) => openContextMenuFor(e, ann.id)}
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

        // FreeText, Add Page Text & Callout Box (auto-grow, double-click inline edit, bundled fonts)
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
              onContextMenu={(e) => openContextMenuFor(e, ann.id)}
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

        // Stamp (text or image)
        if (ann.tool === 'stamp') {
          const lines = (ann.text || 'APPROVED').split('\n');
          return (
            <div
              key={ann.id}
              data-pdf-annot-id={ann.id}
              onPointerDown={handleObjPointerDown}
              onPointerUp={cancelLongPress}
              onContextMenu={(e) => openContextMenuFor(e, ann.id)}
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

        // Image & Signature (supports crop, flipX, flipY, rotate, opacity)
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
              onContextMenu={(e) => openContextMenuFor(e, ann.id)}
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

              {/* 8 Resize Handles (enlarged touch hit area on coarse pointers) */}
              {isSingle && !ann.locked && ann.tool !== 'sticky' && handles.map((h) => (
                <div
                  key={h.id}
                  data-resize-handle={h.id}
                  onPointerDown={(e) => beginTransform(e, 'resize', ann, h.id)}
                  style={{
                    left: h.left,
                    top: h.top,
                    cursor: h.cursor,
                    pointerEvents: 'auto',
                  }}
                  className="absolute h-3 w-3 touch-none rounded-[2px] border border-blue-600 bg-white shadow-sm hover:scale-125 pointer-coarse:h-5 pointer-coarse:w-5 pointer-coarse:-translate-x-1 pointer-coarse:-translate-y-1"
                />
              ))}

              {/* Rotate Handle */}
              {isSingle && !ann.locked && ann.tool !== 'sticky' && ann.tool !== 'highlight' && (
                <>
                  <div
                    style={{left: width / 2 - 0.5, top: -20}}
                    className="absolute h-5 w-[1px] bg-blue-600"
                  />
                  <div
                    title="Drag to rotate (Hold Shift for 15° snap)"
                    data-rotate-handle="true"
                    onPointerDown={(e) => beginTransform(e, 'rotate', ann)}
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

            {/* Callout leader tip drag handle */}
            {isSingle && !ann.locked && ann.tool === 'callout' && ann.leaderPoints && ann.leaderPoints[0] && (
              <div
                title="Drag callout pointer tip"
                onPointerDown={(e) => beginTransform(e, 'leader-tip', ann)}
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

      {/* 4. Floating Text-Selection Mini-Toolbar (NO "Search web" — strictly offline!) */}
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
              onClick={() => applySelectionMarkup('highlight', sw.hex, false)}
              style={{backgroundColor: sw.hex}}
              className="h-5 w-5 rounded-full border border-black/15 transition-transform hover:scale-115"
            />
          ))}
          <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />
          <button
            type="button"
            title="Underline"
            onClick={() => applySelectionMarkup('underline')}
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Underline className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Strikethrough"
            onClick={() => applySelectionMarkup('strikethrough')}
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Strikethrough className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Squiggly Underline"
            onClick={() => applySelectionMarkup('squiggly')}
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Waves className="h-3.5 w-3.5" />
          </button>
          <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />
          <button
            type="button"
            title="Add Comment"
            onClick={() => applySelectionMarkup('highlight', '#FACC15', true)}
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

      {/* 6. Phase 2 Existing Content Overlays (Edit Text Beta + Edit Page Images) */}
      <PdfContentEditOverlays
        fileId={fileId}
        pdfDoc={pdfDoc}
        pageNumber={pageNumber}
        pageIndex={pageIndex}
        cssWidth={cssWidth}
        cssHeight={cssHeight}
        scale={scale}
        isEditing={isEditing}
        handTool={handTool}
        pageSheetRef={pageSheetRef}
        onToast={onToast}
      />
    </div>
  );
};
