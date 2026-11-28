import {useCallback, useEffect, useRef} from 'react';
import type {PdfAnnotationItem, PdfMeasureScale, PdfPoint, PdfQuad} from './pdfTypes';
import {useEditStore} from './useEditStore';
import {
  type SnapGuide,
  computeDistanceMeasurement,
  computeSnapPosition,
} from './pdfCoordUtils';
import type {ResizeHandle} from './PdfEditVectorLayer';

export interface UsePdfEditTransformOptions {
  fileId: string;
  isEditing: boolean;
  handTool: boolean;
  selectedIds: string[];
  pageAnns: PdfAnnotationItem[];
  cssWidth: number;
  cssHeight: number;
  pageWidthPt: number;
  pageHeightPt: number;
  measureScale: PdfMeasureScale;
  pageSheetRef: React.RefObject<HTMLDivElement | null>;
  clientToNorm: (clientX: number, clientY: number, pressure?: number) => PdfPoint;
  setSnapGuides: (guides: SnapGuide[]) => void;
}

export function usePdfEditTransform({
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
}: UsePdfEditTransformOptions) {
  const rafRef = useRef<number | null>(null);
  const transformRef = useRef<{
    kind: 'move' | 'resize' | 'rotate' | 'leader-tip';
    annId: string;
    handle?: ResizeHandle;
    startClientX: number;
    startClientY: number;
    origAnn: PdfAnnotationItem;
    beforeAllAnnotations: PdfAnnotationItem[];
  } | null>(null);

  const cancelTransform = useCallback(() => {
    transformRef.current = null;
  }, []);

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
    [clientToNorm, cssHeight, cssWidth, fileId, measureScale, pageAnns, pageHeightPt, pageSheetRef, pageWidthPt, setSnapGuides],
  );

  const handleGlobalTransformUp = useCallback(() => {
    const tr = transformRef.current;
    if (!tr) return;
    transformRef.current = null;
    setSnapGuides([]);
    useEditStore.getState().commitTransientSnapshot(fileId, tr.beforeAllAnnotations);
  }, [fileId, setSnapGuides]);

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

  return {beginTransform, cancelTransform};
}
