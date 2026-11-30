import React, {useEffect} from 'react';
import Konva from 'konva';
import {Rect, Transformer} from 'react-konva';
import type {RectBox} from '../slidesGeometry';
import type {SlideElement} from '../slidesTypes';

const ROTATION_SNAPS_15 = [
  0, 15, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165, 180, -165, -150, -135, -120, -105, -90,
  -75, -60, -45, -30, -15,
];

interface SelectionOverlayProps {
  transformerRef: React.RefObject<Konva.Transformer | null>;
  nodeRefs: React.RefObject<Record<string, Konva.Node | null>>;
  elements: SlideElement[];
  selectedIds: string[];
  editingTextId: string | null;
  readOnly: boolean;
  shiftHeld: boolean;
  altHeld: boolean;
  marqueeBox: RectBox | null;
}

export const SelectionOverlay: React.FC<SelectionOverlayProps> = ({
  transformerRef,
  nodeRefs,
  elements,
  selectedIds,
  editingTextId,
  readOnly,
  shiftHeld,
  altHeld,
  marqueeBox,
}) => {
  const activeSelectedElements = elements.filter(
    (el) =>
      selectedIds.includes(el.id) &&
      !el.hidden &&
      !el.locked &&
      el.id !== editingTextId,
  );

  const forceKeepRatio =
    shiftHeld || activeSelectedElements.some((el) => Boolean(el.lockAspectRatio));

  useEffect(() => {
    const tr = transformerRef.current;
    if (!tr) return;
    if (readOnly || activeSelectedElements.length === 0) {
      tr.nodes([]);
      tr.getLayer()?.batchDraw();
      return;
    }
    const nodes: Konva.Node[] = [];
    for (const el of activeSelectedElements) {
      const node = nodeRefs.current?.[el.id];
      if (node) nodes.push(node);
    }
    tr.nodes(nodes);
    tr.getLayer()?.batchDraw();
  }, [
    transformerRef,
    nodeRefs,
    readOnly,
    selectedIds,
    editingTextId,
    elements,
    activeSelectedElements,
  ]);

  return (
    <>
      {marqueeBox && marqueeBox.width > 2 && marqueeBox.height > 2 && (
        <Rect
          x={marqueeBox.x}
          y={marqueeBox.y}
          width={marqueeBox.width}
          height={marqueeBox.height}
          fill="rgba(234, 88, 12, 0.10)"
          stroke="#EA580C"
          strokeWidth={1.25}
          dash={[4, 3]}
          listening={false}
        />
      )}

      {!readOnly && (
        <Transformer
          ref={transformerRef}
          borderStroke="#EA580C"
          borderStrokeWidth={1.5}
          anchorFill="#FFFFFF"
          anchorStroke="#EA580C"
          anchorSize={9}
          anchorCornerRadius={2}
          keepRatio={forceKeepRatio}
          centeredScaling={altHeld}
          rotationSnaps={shiftHeld ? ROTATION_SNAPS_15 : [0, 90, 180, -90]}
          rotationSnapTolerance={shiftHeld ? 7 : 3}
          boundBoxFunc={(oldBox, newBox) => {
            if (Math.abs(newBox.width) < 16 || Math.abs(newBox.height) < 12) {
              return oldBox;
            }
            return newBox;
          }}
        />
      )}
    </>
  );
};
