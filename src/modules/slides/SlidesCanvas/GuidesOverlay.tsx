import React from 'react';
import {Group, Line, Rect, Text} from 'react-konva';
import type {ActiveSnapGuide, SpacingHint} from '../slidesGeometry';
import type {SlideGuide} from '../slidesTypes';

export interface LiveMeasurementBadge {
  x: number;
  y: number;
  label: string;
}

interface GuidesOverlayProps {
  slideWidth: number;
  slideHeight: number;
  showGuides: boolean;
  userGuides: SlideGuide[];
  activeSnapGuides: ActiveSnapGuide[];
  spacingHints: SpacingHint[];
  measurementBadge: LiveMeasurementBadge | null;
  readOnly?: boolean;
  onMoveUserGuide?: (guideId: string, nextPos: number) => void;
}

export const GuidesOverlay: React.FC<GuidesOverlayProps> = ({
  slideWidth,
  slideHeight,
  showGuides,
  userGuides,
  activeSnapGuides,
  spacingHints,
  measurementBadge,
  readOnly = false,
  onMoveUserGuide,
}) => {
  return (
    <>
      {/* Persistent User Guides */}
      {showGuides &&
        userGuides.map((g) => {
          const isVertical = g.orientation === 'vertical';
          return (
            <Line
              key={g.id}
              points={
                isVertical ? [g.position, 0, g.position, slideHeight] : [0, g.position, slideWidth, g.position]
              }
              stroke="#0284C7"
              strokeWidth={1}
              dash={[5, 4]}
              hitStrokeWidth={10}
              draggable={!readOnly}
              dragBoundFunc={(pos) =>
                isVertical
                  ? {x: Math.max(0, Math.min(slideWidth, pos.x)), y: 0}
                  : {x: 0, y: Math.max(0, Math.min(slideHeight, pos.y))}
              }
              onDragEnd={(e) => {
                if (readOnly || !onMoveUserGuide) return;
                const delta = isVertical ? e.target.x() : e.target.y();
                e.target.x(0);
                e.target.y(0);
                onMoveUserGuide(g.id, Math.round(g.position + delta));
              }}
            />
          );
        })}

      {/* Active Smart Snap Guides */}
      {activeSnapGuides.map((guide, idx) => (
        <Line
          key={`snap-${idx}`}
          points={
            guide.orientation === 'vertical'
              ? [guide.position, guide.start, guide.position, guide.end]
              : [guide.start, guide.position, guide.end, guide.position]
          }
          stroke={guide.kind === 'user' ? '#0284C7' : '#EA580C'}
          strokeWidth={1.25}
          dash={guide.kind === 'slide' ? [5, 4] : [3, 3]}
          listening={false}
        />
      ))}

      {/* Equal-Spacing Gap Hints */}
      {spacingHints.map((hint, idx) => {
        const mid = (hint.from + hint.to) / 2;
        if (hint.axis === 'horizontal') {
          return (
            <Group key={`space-${idx}`} listening={false}>
              <Line
                points={[hint.from, hint.cross, hint.to, hint.cross]}
                stroke="#DB2777"
                strokeWidth={1.5}
              />
              <Line
                points={[hint.from, hint.cross - 4, hint.from, hint.cross + 4]}
                stroke="#DB2777"
                strokeWidth={1.5}
              />
              <Line
                points={[hint.to, hint.cross - 4, hint.to, hint.cross + 4]}
                stroke="#DB2777"
                strokeWidth={1.5}
              />
              <Rect
                x={mid - 16}
                y={hint.cross - 18}
                width={32}
                height={14}
                cornerRadius={4}
                fill="#DB2777"
              />
              <Text
                x={mid - 16}
                y={hint.cross - 16}
                width={32}
                align="center"
                text={`${hint.gap}`}
                fontSize={9}
                fontStyle="bold"
                fill="#FFFFFF"
              />
            </Group>
          );
        }
        return (
          <Group key={`space-${idx}`} listening={false}>
            <Line
              points={[hint.cross, hint.from, hint.cross, hint.to]}
              stroke="#DB2777"
              strokeWidth={1.5}
            />
            <Line
              points={[hint.cross - 4, hint.from, hint.cross + 4, hint.from]}
              stroke="#DB2777"
              strokeWidth={1.5}
            />
            <Line
              points={[hint.cross - 4, hint.to, hint.cross + 4, hint.to]}
              stroke="#DB2777"
              strokeWidth={1.5}
            />
            <Rect
              x={hint.cross + 6}
              y={mid - 7}
              width={32}
              height={14}
              cornerRadius={4}
              fill="#DB2777"
            />
            <Text
              x={hint.cross + 6}
              y={mid - 5}
              width={32}
              align="center"
              text={`${hint.gap}`}
              fontSize={9}
              fontStyle="bold"
              fill="#FFFFFF"
            />
          </Group>
        );
      })}

      {/* Live Drag / Resize / Rotate Measurement Pill */}
      {measurementBadge && (
        <Group
          x={Math.max(8, Math.min(slideWidth - 150, measurementBadge.x))}
          y={Math.max(8, Math.min(slideHeight - 28, measurementBadge.y))}
          listening={false}
        >
          <Rect
            width={Math.max(76, measurementBadge.label.length * 6.5 + 16)}
            height={22}
            cornerRadius={6}
            fill="#0F172A"
            opacity={0.92}
          />
          <Text
            x={8}
            y={5}
            text={measurementBadge.label}
            fontSize={10}
            fontFamily="monospace"
            fontStyle="bold"
            fill="#F8FAFC"
          />
        </Group>
      )}
    </>
  );
};
