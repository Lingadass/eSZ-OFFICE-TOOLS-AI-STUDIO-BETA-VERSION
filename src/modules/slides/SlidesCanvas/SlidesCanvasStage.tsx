import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import Konva from 'konva';
import {Image as KonvaImage, Layer, Rect, Stage, Text} from 'react-konva';
import {
  computeSnapGuides,
  getCombinedBounds,
  getElementBounds,
  getElementsInMarquee,
  normalizeRectBox,
  type ActiveSnapGuide,
  type RectBox,
  type SpacingHint,
} from '../slidesGeometry';
import {resolveImageSrc, sanitizePastedText} from '../slidesMigrate';
import {getSlideTheme} from '../slidesPure';
import {computeImageCropRect, gradientAngleToPoints} from '../slidesShapes';
import {getSlideDimensions, getSlideFontCssStack} from '../slidesTextFit';
import type {
  SlideAspectRatio,
  SlideElement,
  SlideItem,
  SlideMasterSettings,
  TextElement,
} from '../slidesTypes';
import {SlideKonvaElementNode, type ElementRenderContext} from './ElementRenderers';
import {GuidesOverlay, type LiveMeasurementBadge} from './GuidesOverlay';
import {SelectionOverlay} from './SelectionOverlay';

export interface SlidesCanvasHandle {
  exportPngDataUrl: () => string | null;
  getCanvasBounds: () => DOMRect | null;
}

export interface SlidesCanvasContextMenuEvent {
  clientX: number;
  clientY: number;
  targetType: 'element' | 'canvas';
  elementId?: string;
}

export interface SlidesCanvasProps {
  slide: SlideItem;
  slideIndex: number;
  slideCount: number;
  themeId: string;
  aspectRatio?: SlideAspectRatio;
  master: SlideMasterSettings;
  assets?: Record<string, string>;
  // Multi-select API (primary)
  selectedElementIds?: string[];
  onSelectElements?: (ids: string[]) => void;
  onUpdateElements?: (
    patches: Array<{id: string; patch: Partial<SlideElement>}>,
    opts?: {coalesceKey?: string},
  ) => void;
  // Legacy single-select compatibility props
  selectedElementId?: string | null;
  onSelectElement?: (id: string | null) => void;
  onUpdateElement?: (id: string, patch: Partial<SlideElement>) => void;

  zoom: number;
  readOnly?: boolean;
  showGuides?: boolean;
  snapEnabled?: boolean;
  formatPainterActive?: boolean;
  editingTextId?: string | null;
  onEditingTextIdChange?: (id: string | null) => void;
  onApplyFormatPainter?: (elementId: string) => void;
  onDeleteElement?: (id: string) => void;
  onDropImageFile?: (file: File) => void;
  onContextMenu?: (evt: SlidesCanvasContextMenuEvent) => void;
  onMoveUserGuide?: (guideId: string, nextPos: number) => void;
  onAddUserGuide?: (orientation: 'horizontal' | 'vertical', position: number) => void;
  onSelectionScreenRectChange?: (rect: DOMRect | null) => void;
}

export const SlidesCanvas = forwardRef<SlidesCanvasHandle, SlidesCanvasProps>(
  (
    {
      slide,
      slideIndex,
      slideCount,
      themeId,
      aspectRatio = '16:9',
      master,
      assets,
      selectedElementIds,
      onSelectElements,
      onUpdateElements,
      selectedElementId,
      onSelectElement,
      onUpdateElement,
      zoom,
      readOnly = false,
      showGuides = true,
      snapEnabled = true,
      formatPainterActive = false,
      editingTextId: controlledEditingTextId,
      onEditingTextIdChange,
      onApplyFormatPainter,
      onDeleteElement,
      onDropImageFile,
      onContextMenu,
      onMoveUserGuide,
      onAddUserGuide,
      onSelectionScreenRectChange,
    },
    ref,
  ) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const frameRef = useRef<HTMLDivElement | null>(null);
    const stageRef = useRef<Konva.Stage | null>(null);
    const trRef = useRef<Konva.Transformer | null>(null);
    const nodeRefs = useRef<Record<string, Konva.Node | null>>({});

    const [fitScale, setFitScale] = useState(0.8);
    const [internalEditingId, setInternalEditingId] = useState<string | null>(null);
    const [activeSnapGuides, setActiveSnapGuides] = useState<ActiveSnapGuide[]>([]);
    const [spacingHints, setSpacingHints] = useState<SpacingHint[]>([]);
    const [measurementBadge, setMeasurementBadge] = useState<LiveMeasurementBadge | null>(null);
    const [marqueeBox, setMarqueeBox] = useState<RectBox | null>(null);
    const [shiftHeld, setShiftHeld] = useState(false);
    const [altHeld, setAltHeld] = useState(false);
    const [ctrlHeld, setCtrlHeld] = useState(false);
    const [multiTouchActive, setMultiTouchActive] = useState(false);
    const [dropActive, setDropActive] = useState(false);

    // Refs for rAF-throttled drag/marquee updates
    const rafIdRef = useRef<number | null>(null);
    const marqueeOriginRef = useRef<{x: number; y: number} | null>(null);
    const dragAnchorRef = useRef<{
      primaryId: string;
      startPositions: Record<string, {x: number; y: number}>;
    } | null>(null);
    const longPressTimerRef = useRef<number | null>(null);

    const editingTextId =
      controlledEditingTextId !== undefined ? controlledEditingTextId : internalEditingId;
    const setEditingTextId = useCallback(
      (id: string | null) => {
        if (onEditingTextIdChange) onEditingTextIdChange(id);
        else setInternalEditingId(id);
      },
      [onEditingTextIdChange],
    );

    const effectiveSelectedIds = useMemo(() => {
      if (selectedElementIds) return selectedElementIds;
      return selectedElementId ? [selectedElementId] : [];
    }, [selectedElementIds, selectedElementId]);

    const selectedSet = useMemo(() => new Set(effectiveSelectedIds), [effectiveSelectedIds]);

    const commitSelect = useCallback(
      (ids: string[]) => {
        if (onSelectElements) onSelectElements(ids);
        if (onSelectElement) onSelectElement(ids[0] ?? null);
      },
      [onSelectElements, onSelectElement],
    );

    const commitUpdatePatches = useCallback(
      (
        patches: Array<{id: string; patch: Partial<SlideElement>}>,
        opts?: {coalesceKey?: string},
      ) => {
        if (patches.length === 0) return;
        if (onUpdateElements) {
          onUpdateElements(patches, opts);
        } else if (onUpdateElement) {
          for (const p of patches) onUpdateElement(p.id, p.patch);
        }
      },
      [onUpdateElements, onUpdateElement],
    );

    const theme = useMemo(() => getSlideTheme(themeId), [themeId]);
    const dims = useMemo(() => getSlideDimensions(aspectRatio), [aspectRatio]);
    const slideW = dims.width;
    const slideH = dims.height;

    // Load optional slide background image from deck.assets
    const resolvedBgImgSrc = useMemo(
      () =>
        slide.backgroundImage
          ? resolveImageSrc(
              {src: slide.backgroundImage.src ?? '', assetId: slide.backgroundImage.assetId},
              assets,
            )
          : '',
      [slide.backgroundImage, assets],
    );
    const [bgImageObj, setBgImageObj] = useState<HTMLImageElement | null>(null);
    useEffect(() => {
      if (!resolvedBgImgSrc) {
        setBgImageObj(null);
        return;
      }
      let active = true;
      const img = new window.Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (active) setBgImageObj(img);
      };
      img.onerror = () => {
        if (active) setBgImageObj(null);
      };
      img.src = resolvedBgImgSrc;
      return () => {
        active = false;
      };
    }, [resolvedBgImgSrc]);

    const bgRectFillProps = useMemo(() => {
      if (slide.backgroundGradient) {
        const pts = gradientAngleToPoints(slide.backgroundGradient.angle, slideW, slideH);
        return {
          fillLinearGradientStartPoint: pts.start,
          fillLinearGradientEndPoint: pts.end,
          fillLinearGradientColorStops: [
            0,
            slide.backgroundGradient.from,
            1,
            slide.backgroundGradient.to,
          ],
        };
      }
      return {fill: slide.background || '#FFFFFF'};
    }, [slide.background, slide.backgroundGradient, slideH, slideW]);

    // Auto-fit stage scale to container bounds
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const updateScale = () => {
        const rect = el.getBoundingClientRect();
        const availW = Math.max(240, rect.width - 40);
        const availH = Math.max(160, rect.height - 40);
        const s = Math.min(availW / slideW, availH / slideH, 1.25);
        setFitScale(Math.max(0.25, s));
      };
      updateScale();
      const ro = new ResizeObserver(updateScale);
      ro.observe(el);
      return () => ro.disconnect();
    }, [slideW, slideH]);

    // Track modifier keys for Shift (ratio/15° snap), Alt (center scale), Ctrl (bypass snap)
    useEffect(() => {
      const onKey = (e: KeyboardEvent) => {
        setShiftHeld(e.shiftKey);
        setAltHeld(e.altKey);
        setCtrlHeld(e.ctrlKey || e.metaKey);
      };
      const onBlur = () => {
        setShiftHeld(false);
        setAltHeld(false);
        setCtrlHeld(false);
      };
      window.addEventListener('keydown', onKey);
      window.addEventListener('keyup', onKey);
      window.addEventListener('blur', onBlur);
      return () => {
        window.removeEventListener('keydown', onKey);
        window.removeEventListener('keyup', onKey);
        window.removeEventListener('blur', onBlur);
      };
    }, []);

    useEffect(() => {
      return () => {
        if (rafIdRef.current !== null) cancelAnimationFrame(rafIdRef.current);
        if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
      };
    }, []);

    useEffect(() => {
      setEditingTextId(null);
      setActiveSnapGuides([]);
      setSpacingHints([]);
      setMeasurementBadge(null);
    }, [slide.id, readOnly, setEditingTextId]);

    const effectiveScale = Math.max(0.25, Math.min(2.2, fitScale * (zoom / 100)));

    // Report screen-space rect of active selection for Floating Mini-Toolbar positioning
    useEffect(() => {
      if (!onSelectionScreenRectChange) return;
      if (readOnly || effectiveSelectedIds.length === 0 || editingTextId) {
        onSelectionScreenRectChange(null);
        return;
      }
      const frame = frameRef.current;
      if (!frame) return;
      const selectedEls = slide.elements.filter((el) => selectedSet.has(el.id) && !el.hidden);
      const box = getCombinedBounds(selectedEls);
      if (!box) {
        onSelectionScreenRectChange(null);
        return;
      }
      const frameRect = frame.getBoundingClientRect();
      const left = frameRect.left + box.x * effectiveScale;
      const top = frameRect.top + box.y * effectiveScale;
      const width = box.width * effectiveScale;
      const height = box.height * effectiveScale;
      onSelectionScreenRectChange(new DOMRect(left, top, width, height));
    }, [
      effectiveScale,
      effectiveSelectedIds,
      editingTextId,
      onSelectionScreenRectChange,
      readOnly,
      selectedSet,
      slide.elements,
    ]);

    useImperativeHandle(ref, () => ({
      exportPngDataUrl: () => {
        const stage = stageRef.current;
        if (!stage) return null;
        const tr = trRef.current;
        const prevNodes = tr ? tr.nodes() : [];
        if (tr) {
          tr.nodes([]);
          tr.getLayer()?.draw();
        }
        const dataUrl = stage.toDataURL({
          pixelRatio: Math.max(2, Math.round(2 / effectiveScale)),
          mimeType: 'image/png',
        });
        if (tr && prevNodes.length > 0) {
          tr.nodes(prevNodes);
          tr.getLayer()?.draw();
        }
        return dataUrl;
      },
      getCanvasBounds: () => frameRef.current?.getBoundingClientRect() ?? null,
    }));

    const handleElementSelect = useCallback(
      (id: string, evt: Konva.KonvaEventObject<MouseEvent | Event>) => {
        if (readOnly) return;
        if (formatPainterActive && onApplyFormatPainter) {
          onApplyFormatPainter(id);
          return;
        }
        const nativeEvt = evt.evt as MouseEvent | undefined;
        const additive = Boolean(nativeEvt && (nativeEvt.shiftKey || nativeEvt.ctrlKey || nativeEvt.metaKey));
        if (additive) {
          const exists = selectedSet.has(id);
          const next = exists
            ? effectiveSelectedIds.filter((x) => x !== id)
            : [...effectiveSelectedIds, id];
          commitSelect(next);
        } else {
          if (!selectedSet.has(id) || effectiveSelectedIds.length > 1) {
            commitSelect([id]);
          }
        }
      },
      [
        commitSelect,
        effectiveSelectedIds,
        formatPainterActive,
        onApplyFormatPainter,
        readOnly,
        selectedSet,
      ],
    );

    const handleDragStart = useCallback(
      (el: SlideElement) => {
        if (readOnly || el.locked || multiTouchActive) return;
        const groupIds = selectedSet.has(el.id) ? effectiveSelectedIds : [el.id];
        if (!selectedSet.has(el.id)) commitSelect([el.id]);
        const startPositions: Record<string, {x: number; y: number}> = {};
        for (const id of groupIds) {
          const target = slide.elements.find((x) => x.id === id);
          if (target && !target.locked) {
            startPositions[id] = {x: target.x, y: target.y};
          }
        }
        dragAnchorRef.current = {primaryId: el.id, startPositions};
      },
      [commitSelect, effectiveSelectedIds, multiTouchActive, readOnly, selectedSet, slide.elements],
    );

    const handleDragMove = useCallback(
      (el: SlideElement, evt: Konva.KonvaEventObject<DragEvent>) => {
        if (readOnly || el.locked || multiTouchActive) return;
        const node = evt.target;
        const anchor = dragAnchorRef.current;
        const movingIds = anchor ? Object.keys(anchor.startPositions) : [el.id];

        const rawX = node.x();
        const rawY = node.y();
        const rawDx = anchor?.startPositions[el.id] ? rawX - anchor.startPositions[el.id].x : 0;
        const rawDy = anchor?.startPositions[el.id] ? rawY - anchor.startPositions[el.id].y : 0;

        // Compute moving combined box
        const movingBoxes = movingIds
          .map((id) => {
            const item = slide.elements.find((x) => x.id === id);
            if (!item) return null;
            const base = anchor?.startPositions[id] ?? {x: item.x, y: item.y};
            return getElementBounds({
              ...item,
              x: base.x + rawDx,
              y: base.y + rawDy,
            });
          })
          .filter((b): b is RectBox => b !== null);

        const movingBox: RectBox =
          movingBoxes.length > 0
            ? {
                x: Math.min(...movingBoxes.map((b) => b.x)),
                y: Math.min(...movingBoxes.map((b) => b.y)),
                width:
                  Math.max(...movingBoxes.map((b) => b.x + b.width)) -
                  Math.min(...movingBoxes.map((b) => b.x)),
                height:
                  Math.max(...movingBoxes.map((b) => b.y + b.height)) -
                  Math.min(...movingBoxes.map((b) => b.y)),
              }
            : {x: rawX, y: rawY, width: el.width, height: el.height};

        const bypassSnap = Boolean(evt.evt?.ctrlKey || evt.evt?.metaKey || ctrlHeld);
        const snap = computeSnapGuides({
          movingBox,
          movingIds,
          allElements: slide.elements,
          slideWidth: slideW,
          slideHeight: slideH,
          userGuides: showGuides ? (slide.guides ?? []) : [],
          snapEnabled,
          bypassSnap,
        });

        const finalX = rawX + snap.dx;
        const finalY = rawY + snap.dy;
        if (snap.dx !== 0) node.x(finalX);
        if (snap.dy !== 0) node.y(finalY);

        // Synchronously move sibling nodes in multi-select
        if (anchor && movingIds.length > 1) {
          const totalDx = finalX - anchor.startPositions[el.id].x;
          const totalDy = finalY - anchor.startPositions[el.id].y;
          for (const id of movingIds) {
            if (id === el.id) continue;
            const sibNode = nodeRefs.current[id];
            const startPos = anchor.startPositions[id];
            if (sibNode && startPos) {
              sibNode.x(startPos.x + totalDx);
              sibNode.y(startPos.y + totalDy);
            }
          }
        }

        // Throttle overlay React state updates to animation frame
        if (rafIdRef.current === null) {
          rafIdRef.current = requestAnimationFrame(() => {
            rafIdRef.current = null;
            setActiveSnapGuides(snap.guides);
            setSpacingHints(snap.spacingHints);
            setMeasurementBadge({
              x: Math.round(finalX),
              y: Math.round(finalY - 28),
              label: `X:${Math.round(finalX)}  Y:${Math.round(finalY)}`,
            });
          });
        }
      },
      [ctrlHeld, multiTouchActive, readOnly, showGuides, slide.elements, slide.guides, slideH, slideW, snapEnabled],
    );

    const handleDragEnd = useCallback(
      (el: SlideElement, evt: Konva.KonvaEventObject<DragEvent>) => {
        setActiveSnapGuides([]);
        setSpacingHints([]);
        setMeasurementBadge(null);
        const anchor = dragAnchorRef.current;
        dragAnchorRef.current = null;
        if (readOnly || el.locked || multiTouchActive) return;

        const node = evt.target;
        const finalX = Math.round(node.x());
        const finalY = Math.round(node.y());

        if (anchor && Object.keys(anchor.startPositions).length > 1 && anchor.startPositions[el.id]) {
          const dx = finalX - anchor.startPositions[el.id].x;
          const dy = finalY - anchor.startPositions[el.id].y;
          const patches = Object.entries(anchor.startPositions).map(([id, start]) => ({
            id,
            patch: {x: Math.round(start.x + dx), y: Math.round(start.y + dy)},
          }));
          commitUpdatePatches(patches);
          return;
        }

        commitUpdatePatches([{id: el.id, patch: {x: finalX, y: finalY}}]);
      },
      [commitUpdatePatches, multiTouchActive, readOnly],
    );

    const handleTransformMove = useCallback((el: SlideElement, node: Konva.Node) => {
      if (rafIdRef.current !== null) return;
      const w = Math.max(12, Math.round(el.width * Math.abs(node.scaleX())));
      const h = Math.max(8, Math.round(el.height * Math.abs(node.scaleY())));
      const rot = Math.round(node.rotation());
      const nx = Math.round(node.x());
      const ny = Math.round(node.y());
      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null;
        setMeasurementBadge({
          x: nx,
          y: ny - 28,
          label: `${w}×${h}  ${rot}°`,
        });
      });
    }, []);

    const handleTransformEnd = useCallback(
      (el: SlideElement, node: Konva.Node) => {
        setMeasurementBadge(null);
        if (readOnly || el.locked) return;
        const scaleX = node.scaleX();
        const scaleY = node.scaleY();
        node.scaleX(1);
        node.scaleY(1);
        const nextW = Math.max(20, Math.round(el.width * Math.abs(scaleX)));
        const nextH = Math.max(14, Math.round(el.height * Math.abs(scaleY)));
        const nextX = Math.round(node.x());
        const nextY = Math.round(node.y());
        const nextRot = Math.round(node.rotation());

        // If resizing a GroupElement, proportionally scale its children's local coords
        if (el.type === 'group') {
          const sx = el.width > 0 ? nextW / el.width : 1;
          const sy = el.height > 0 ? nextH / el.height : 1;
          const scaledChildren = el.children.map((child) => ({
            ...child,
            x: Math.round(child.x * sx),
            y: Math.round(child.y * sy),
            width: Math.max(10, Math.round(child.width * sx)),
            height: Math.max(8, Math.round(child.height * sy)),
          }));
          commitUpdatePatches([
            {
              id: el.id,
              patch: {
                x: nextX,
                y: nextY,
                width: nextW,
                height: nextH,
                rotation: nextRot,
                children: scaledChildren,
              },
            },
          ]);
          return;
        }

        commitUpdatePatches([
          {
            id: el.id,
            patch: {
              x: nextX,
              y: nextY,
              width: nextW,
              height: nextH,
              rotation: nextRot,
            },
          },
        ]);
      },
      [commitUpdatePatches, readOnly],
    );

    const handleElementContextMenu = useCallback(
      (el: SlideElement, evt: Konva.KonvaEventObject<PointerEvent>) => {
        if (readOnly || !onContextMenu) return;
        evt.evt.preventDefault();
        if (!selectedSet.has(el.id)) {
          commitSelect([el.id]);
        }
        onContextMenu({
          clientX: evt.evt.clientX,
          clientY: evt.evt.clientY,
          targetType: 'element',
          elementId: el.id,
        });
      },
      [commitSelect, onContextMenu, readOnly, selectedSet],
    );

    // Stage pointer marquee selection
    const handleStageMouseDown = (e: Konva.KonvaEventObject<MouseEvent>) => {
      if (readOnly) return;
      const clickedEmpty =
        e.target === e.target.getStage() || e.target.id() === 'slide-bg-rect';
      if (!clickedEmpty) return;

      setEditingTextId(null);
      if (e.evt.button === 2) {
        if (onContextMenu) {
          e.evt.preventDefault();
          onContextMenu({
            clientX: e.evt.clientX,
            clientY: e.evt.clientY,
            targetType: 'canvas',
          });
        }
        return;
      }

      if (!e.evt.shiftKey) {
        commitSelect([]);
      }
      const pos = e.target.getStage()?.getRelativePointerPosition();
      if (pos) {
        marqueeOriginRef.current = {x: pos.x, y: pos.y};
      }
    };

    const handleStageMouseMove = (e: Konva.KonvaEventObject<MouseEvent>) => {
      if (readOnly || !marqueeOriginRef.current) return;
      const pos = e.target.getStage()?.getRelativePointerPosition();
      if (!pos) return;
      const origin = marqueeOriginRef.current;
      const box = normalizeRectBox(origin.x, origin.y, pos.x, pos.y);
      if (box.width > 4 || box.height > 4) {
        setMarqueeBox(box);
      }
    };

    const handleStageMouseUp = () => {
      if (!marqueeOriginRef.current) return;
      marqueeOriginRef.current = null;
      if (marqueeBox && (marqueeBox.width > 5 || marqueeBox.height > 5)) {
        const hitIds = getElementsInMarquee(slide.elements, marqueeBox);
        if (hitIds.length > 0) commitSelect(hitIds);
      }
      setMarqueeBox(null);
    };

    const editingElement = useMemo(
      () =>
        readOnly
          ? null
          : (slide.elements.find(
              (e): e is TextElement => e.type === 'text' && e.id === editingTextId,
            ) ?? null),
      [readOnly, slide.elements, editingTextId],
    );

    const renderCtx: ElementRenderContext = {
      readOnly,
      theme,
      assets,
      editingTextId,
      selectedIds: selectedSet,
      multiTouchActive,
      setNodeRef: (id, node) => {
        nodeRefs.current[id] = node;
      },
      onSelect: handleElementSelect,
      onDblClickText: (id) => {
        commitSelect([id]);
        setEditingTextId(id);
      },
      onDragStart: handleDragStart,
      onDragMove: handleDragMove,
      onDragEnd: handleDragEnd,
      onTransformMove: handleTransformMove,
      onTransformEnd: handleTransformEnd,
      onContextMenu: handleElementContextMenu,
      onRemoveBroken: onDeleteElement,
    };

    return (
      <div
        ref={containerRef}
        data-testid="slides-canvas-stage"
        className={`relative flex min-h-0 flex-1 items-center justify-center overflow-auto bg-slate-200/80 p-4 dark:bg-slate-950 ${
          formatPainterActive ? 'cursor-copy' : ''
        }`}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) {
            commitSelect([]);
            setEditingTextId(null);
          }
        }}
        onTouchStart={(e) => {
          if (e.touches.length >= 2) {
            setMultiTouchActive(true);
            if (longPressTimerRef.current !== null) {
              window.clearTimeout(longPressTimerRef.current);
              longPressTimerRef.current = null;
            }
          } else if (e.touches.length === 1 && !readOnly && onContextMenu) {
            const touch = e.touches[0];
            const cx = touch.clientX;
            const cy = touch.clientY;
            longPressTimerRef.current = window.setTimeout(() => {
              onContextMenu({
                clientX: cx,
                clientY: cy,
                targetType: effectiveSelectedIds.length > 0 ? 'element' : 'canvas',
                elementId: effectiveSelectedIds[0],
              });
            }, 550);
          }
        }}
        onTouchMove={() => {
          if (longPressTimerRef.current !== null) {
            window.clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
          }
        }}
        onTouchEnd={(e) => {
          if (longPressTimerRef.current !== null) {
            window.clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
          }
          if (e.touches.length < 2) {
            setMultiTouchActive(false);
          }
        }}
        onDragOver={(e) => {
          if (readOnly || !onDropImageFile) return;
          if (Array.from(e.dataTransfer.types).includes('Files')) {
            e.preventDefault();
            setDropActive(true);
          }
        }}
        onDragLeave={(e) => {
          if (e.target === e.currentTarget) setDropActive(false);
        }}
        onDrop={(e) => {
          setDropActive(false);
          if (readOnly || !onDropImageFile) return;
          const file = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith('image/'));
          if (file) {
            e.preventDefault();
            onDropImageFile(file);
          }
        }}
      >
        {/* Optional Mini-Ruler Strip for Adding Guides */}
        {!readOnly && showGuides && onAddUserGuide && (
          <div className="pointer-events-auto absolute left-3 top-2 z-10 flex items-center gap-1 rounded-md border border-slate-300/80 bg-white/90 px-2 py-0.5 text-[10px] font-medium text-slate-600 shadow-xs backdrop-blur-xs dark:border-slate-700 dark:bg-slate-900/90 dark:text-slate-300">
            <button
              type="button"
              onClick={() => onAddUserGuide('vertical', Math.round(slideW / 2))}
              title="Add vertical guide at slide center"
              className="rounded px-1.5 py-0.5 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              + V-Guide
            </button>
            <span className="text-slate-300 dark:text-slate-700">|</span>
            <button
              type="button"
              onClick={() => onAddUserGuide('horizontal', Math.round(slideH / 2))}
              title="Add horizontal guide at slide center"
              className="rounded px-1.5 py-0.5 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              + H-Guide
            </button>
          </div>
        )}

        {dropActive && (
          <div className="pointer-events-none absolute inset-3 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-orange-500 bg-orange-50/80 text-sm font-bold text-orange-800 backdrop-blur-xs dark:bg-orange-950/60 dark:text-orange-200">
            Drop image to insert onto slide
          </div>
        )}

        <div
          ref={frameRef}
          data-testid="slides-canvas-frame"
          data-aspect-ratio={dims.aspectRatio}
          data-slide-width={slideW}
          data-slide-height={slideH}
          className="relative shrink-0 shadow-lg ring-1 ring-slate-300 dark:ring-slate-700"
          style={{
            width: Math.round(slideW * effectiveScale),
            height: Math.round(slideH * effectiveScale),
          }}
        >
          <Stage
            ref={stageRef}
            width={Math.round(slideW * effectiveScale)}
            height={Math.round(slideH * effectiveScale)}
            scaleX={effectiveScale}
            scaleY={effectiveScale}
            onMouseDown={handleStageMouseDown}
            onMouseMove={handleStageMouseMove}
            onMouseUp={handleStageMouseUp}
            onContextMenu={(e) => {
              if (!readOnly && onContextMenu && e.target === e.target.getStage()) {
                e.evt.preventDefault();
                onContextMenu({
                  clientX: e.evt.clientX,
                  clientY: e.evt.clientY,
                  targetType: 'canvas',
                });
              }
            }}
          >
            {/* Static Background & Master Layer */}
            <Layer>
              <Rect
                id="slide-bg-rect"
                x={0}
                y={0}
                width={slideW}
                height={slideH}
                {...bgRectFillProps}
              />
              {bgImageObj && slide.backgroundImage && (
                <KonvaImage
                  image={bgImageObj}
                  x={0}
                  y={0}
                  width={slideW}
                  height={slideH}
                  crop={computeImageCropRect(
                    bgImageObj.naturalWidth || slideW,
                    bgImageObj.naturalHeight || slideH,
                    slideW,
                    slideH,
                    slide.backgroundImage.fit === 'contain' ? 'contain' : 'cover',
                  )}
                  opacity={slide.backgroundImage.opacity ?? 1}
                  listening={false}
                />
              )}
              {master.showAccentBar && (
                <Rect
                  x={0}
                  y={0}
                  width={slideW}
                  height={6}
                  fill={theme.primary}
                  listening={false}
                />
              )}
              {master.footerText.trim() && (
                <Text
                  x={42}
                  y={slideH - 26}
                  text={master.footerText}
                  fontSize={11}
                  fontFamily="DM Sans, sans-serif"
                  fill={theme.mutedColor}
                  listening={false}
                />
              )}
              {master.showSlideNumbers && (
                <Text
                  x={slideW - 102}
                  y={slideH - 26}
                  width={60}
                  align="right"
                  text={`${slideIndex + 1} / ${slideCount}`}
                  fontSize={11}
                  fontFamily="DM Sans, sans-serif"
                  fill={theme.mutedColor}
                  listening={false}
                />
              )}
            </Layer>

            {/* Interactive Elements Layer */}
            <Layer>
              {slide.elements.map((el) => (
                <SlideKonvaElementNode key={el.id} element={el} ctx={renderCtx} />
              ))}
            </Layer>

            {/* Guides, Smart Snapping, Marquee & Transformer Overlay Layer */}
            <Layer>
              <GuidesOverlay
                slideWidth={slideW}
                slideHeight={slideH}
                showGuides={showGuides}
                userGuides={slide.guides ?? []}
                activeSnapGuides={activeSnapGuides}
                spacingHints={spacingHints}
                measurementBadge={measurementBadge}
                readOnly={readOnly}
                onMoveUserGuide={onMoveUserGuide}
              />
              <SelectionOverlay
                transformerRef={trRef}
                nodeRefs={nodeRefs}
                elements={slide.elements}
                selectedIds={effectiveSelectedIds}
                editingTextId={editingTextId}
                readOnly={readOnly}
                shiftHeld={shiftHeld}
                altHeld={altHeld}
                marqueeBox={marqueeBox}
              />
            </Layer>
          </Stage>

          {/* Inline Textarea Editor Overlay */}
          {editingElement && (
            <textarea
              autoFocus
              aria-label="Edit slide text"
              value={editingElement.text}
              onChange={(e) =>
                commitUpdatePatches(
                  [{id: editingElement.id, patch: {text: e.target.value}}],
                  {coalesceKey: `text:${editingElement.id}`},
                )
              }
              onPaste={(e) => {
                const raw = e.clipboardData?.getData('text/plain');
                if (typeof raw === 'string') {
                  e.preventDefault();
                  const clean = sanitizePastedText(raw);
                  const ta = e.currentTarget;
                  const start = ta.selectionStart ?? editingElement.text.length;
                  const end = ta.selectionEnd ?? start;
                  const nextText =
                    editingElement.text.slice(0, start) + clean + editingElement.text.slice(end);
                  commitUpdatePatches(
                    [{id: editingElement.id, patch: {text: nextText}}],
                    {coalesceKey: `text:${editingElement.id}`},
                  );
                }
              }}
              onBlur={() => setEditingTextId(null)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setEditingTextId(null);
                }
              }}
              style={{
                position: 'absolute',
                left: editingElement.x * effectiveScale,
                top: editingElement.y * effectiveScale,
                width: Math.max(80, editingElement.width * effectiveScale),
                height: Math.max(36, editingElement.height * effectiveScale),
                fontSize: Math.max(10, editingElement.fontSize * effectiveScale),
                fontFamily: getSlideFontCssStack(editingElement.fontFamily),
                fontWeight: editingElement.bold ? 700 : 400,
                fontStyle: editingElement.italic ? 'italic' : 'normal',
                textDecoration:
                  [
                    editingElement.underline ? 'underline' : '',
                    editingElement.strikethrough ? 'line-through' : '',
                  ]
                    .filter(Boolean)
                    .join(' ') || 'none',
                letterSpacing: editingElement.letterSpacing
                  ? `${editingElement.letterSpacing * effectiveScale}px`
                  : undefined,
                textTransform: editingElement.textTransform ?? 'none',
                textAlign: editingElement.align ?? 'left',
                color: editingElement.color,
                lineHeight: editingElement.lineHeight ?? 1.35,
                padding: `${(editingElement.padding ?? 4) * effectiveScale}px`,
                transform: editingElement.rotation
                  ? `rotate(${editingElement.rotation}deg)`
                  : undefined,
                transformOrigin: 'top left',
              }}
              className="z-20 resize-none rounded border-2 border-orange-500 bg-white/95 outline-none dark:bg-slate-900/95"
            />
          )}
        </div>
      </div>
    );
  },
);
SlidesCanvas.displayName = 'SlidesCanvas';
