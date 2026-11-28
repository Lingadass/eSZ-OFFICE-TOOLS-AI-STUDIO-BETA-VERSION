import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {PdfPoint, PdfQuad} from './pdfTypes';
import {getDefaultStyleForTool, useEditStore} from './useEditStore';
import {
  type SnapGuide,
  computeDistanceMeasurement,
  computePolygonAreaPerimeter,
  constrainPointWithShift,
  domSelectionToNormalizedQuads,
  smoothFreehandPoints,
} from './pdfCoordUtils';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import {formatDynamicStampText} from './pdfEditStrings';
import {samplePageBackgroundColor} from './pdfTextEdit';
import {PdfContentEditOverlays} from './PdfContentEditOverlays';
import {
  type ContextMenuState,
  type DraftBoxState,
  type DraftFreehandState,
  type DraftPolyState,
  PdfEditVectorLayer,
  type SelectionMiniToolbarState,
} from './PdfEditVectorLayer';
import {PdfEditHtmlOverlays} from './PdfEditHtmlOverlays';
import {usePdfEditTransform} from './usePdfEditTransform';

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

  const [draftBox, setDraftBox] = useState<DraftBoxState | null>(null);
  const [draftFreehand, setDraftFreehand] = useState<DraftFreehandState | null>(null);
  const [draftPoly, setDraftPoly] = useState<DraftPolyState | null>(null);
  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [miniToolbar, setMiniToolbar] = useState<SelectionMiniToolbarState | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [isDragOverImage, setIsDragOverImage] = useState(false);

  const activePointersRef = useRef<Set<number>>(new Set());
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

  const {beginTransform, cancelTransform} = usePdfEditTransform({
    fileId,
    isEditing,
    handTool,
    selectedIds,
    pageAnns,
    cssWidth,
    cssHeight,
    pageWidthPt,
    pageHeightPt,
    measureScale,
    pageSheetRef,
    clientToNorm,
    setSnapGuides,
  });

  const hasSelectableTextLayer = useCallback((): boolean => {
    const sheet = pageSheetRef.current;
    if (!sheet) return false;
    const textLayer = sheet.querySelector('.textLayer');
    if (!textLayer) return false;
    return (textLayer.textContent?.trim().length ?? 0) > 0;
  }, [pageSheetRef]);

  useEffect(() => {
    setDraftBox(null);
    setDraftFreehand(null);
    setDraftPoly(null);
    setContextMenu(null);
    setMiniToolbar(null);
  }, [activeTool, isEditing]);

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
  }, [draftPoly, commitPolygonDraft]);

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

  const handleSurfacePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isEditing || handTool) return;
    if (e.button === 2) return;

    activePointersRef.current.add(e.pointerId);
    if (activePointersRef.current.size >= 2) {
      setDraftFreehand(null);
      setDraftBox(null);
      isErasingRef.current = false;
      cancelTransform();
      return;
    }
    if (e.pointerType === 'touch' && (e.width > 24 || e.height > 24)) {
      return;
    }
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

    if (activeTool === 'freehand' || activeTool === 'highlighter-pen') {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      setDraftFreehand({tool: activeTool, points: [pt]});
      return;
    }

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

  const openContextMenuFor = useCallback(
    (e: React.MouseEvent, annId: string) => {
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
    },
    [cssHeight, cssWidth, fileId, isEditing, pageSheetRef, selectedIds],
  );

  const selectedOnPage = useMemo(
    () => pageAnns.filter((a) => selectedIds.includes(a.id)),
    [pageAnns, selectedIds],
  );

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
      <PdfEditVectorLayer
        fileId={fileId}
        pageAnns={pageAnns}
        cssWidth={cssWidth}
        cssHeight={cssHeight}
        pageWidthPt={pageWidthPt}
        pageHeightPt={pageHeightPt}
        scale={scale}
        isEditing={isEditing}
        handTool={handTool}
        activeTool={activeTool}
        formatPainterStyle={formatPainterStyle}
        measureScale={measureScale}
        toolDefaults={toolDefaults}
        draftBox={draftBox}
        draftFreehand={draftFreehand}
        draftPoly={draftPoly}
        snapGuides={snapGuides}
        onBeginTransform={beginTransform}
        onOpenContextMenu={openContextMenuFor}
        onJumpToPage={onJumpToPage}
        onToast={onToast}
      />

      <PdfEditHtmlOverlays
        fileId={fileId}
        pageAnns={pageAnns}
        selectedOnPage={selectedOnPage}
        selectedIds={selectedIds}
        cssWidth={cssWidth}
        cssHeight={cssHeight}
        scale={scale}
        isEditing={isEditing}
        handTool={handTool}
        activeTool={activeTool}
        formatPainterStyle={formatPainterStyle}
        editingTextId={editingTextId}
        setEditingTextId={setEditingTextId}
        miniToolbar={miniToolbar}
        setMiniToolbar={setMiniToolbar}
        contextMenu={contextMenu}
        setContextMenu={setContextMenu}
        pageSheetRef={pageSheetRef}
        longPressTimerRef={longPressTimerRef}
        onBeginTransform={beginTransform}
        onOpenContextMenu={openContextMenuFor}
        onApplySelectionMarkup={applySelectionMarkup}
        onOpenComments={onOpenComments}
        onToast={onToast}
      />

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
