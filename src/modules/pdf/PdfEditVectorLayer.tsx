import React from 'react';
import type {
  PdfAnnotationItem,
  PdfAnnotationItemTool,
  PdfLineEndStyle,
  PdfMeasureScale,
  PdfPoint,
  PdfQuad,
  PdfToolDefaultStyle,
} from './pdfTypes';
import {getDefaultStyleForTool, useEditStore} from './useEditStore';
import {
  type SnapGuide,
  buildCloudSvgPath,
  buildSquigglySvgPath,
  computeDistanceMeasurement,
  computePolygonAreaPerimeter,
} from './pdfCoordUtils';
import {sanitizePdfExternalUrl} from './pdfViewerUtils';

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export interface SelectionMiniToolbarState {
  quads: PdfQuad[];
  bbox: {x: number; y: number; width: number; height: number};
  text: string;
  anchorX: number; // px within page
  anchorY: number; // px within page
}

export interface ContextMenuState {
  x: number; // px within page
  y: number;
  annId: string;
}

export interface DraftBoxState {
  tool: PdfAnnotationItemTool;
  start: PdfPoint;
  current: PdfPoint;
}

export interface DraftFreehandState {
  tool: 'freehand' | 'highlighter-pen';
  points: PdfPoint[];
}

export interface DraftPolyState {
  tool: 'polygon' | 'polyline' | 'measure-area';
  points: PdfPoint[];
  cursor?: PdfPoint;
}

export function getStrokeDashArray(style?: string, sw = 2): string | undefined {
  if (style === 'dashed') return `${sw * 3.2} ${sw * 2}`;
  if (style === 'dotted') return `${sw} ${sw * 1.8}`;
  return undefined;
}

export function renderSvgLineEnding(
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

export interface PdfEditVectorLayerProps {
  fileId: string;
  pageAnns: PdfAnnotationItem[];
  cssWidth: number;
  cssHeight: number;
  pageWidthPt: number;
  pageHeightPt: number;
  scale: number;
  isEditing: boolean;
  handTool: boolean;
  activeTool: string;
  formatPainterStyle: Partial<PdfAnnotationItem> | null;
  measureScale: PdfMeasureScale;
  toolDefaults: Partial<Record<PdfAnnotationItemTool, Partial<PdfToolDefaultStyle>>>;
  draftBox: DraftBoxState | null;
  draftFreehand: DraftFreehandState | null;
  draftPoly: DraftPolyState | null;
  snapGuides: SnapGuide[];
  onBeginTransform: (
    e: React.PointerEvent,
    kind: 'move' | 'resize' | 'rotate' | 'leader-tip',
    ann: PdfAnnotationItem,
    handle?: ResizeHandle,
  ) => void;
  onOpenContextMenu: (e: React.MouseEvent, annId: string) => void;
  onJumpToPage?: (pageNum: number) => void;
  onToast?: (message: string, variant?: 'success' | 'error' | 'info') => void;
}

export const PdfEditVectorLayer: React.FC<PdfEditVectorLayerProps> = ({
  fileId,
  pageAnns,
  cssWidth,
  cssHeight,
  pageWidthPt,
  pageHeightPt,
  scale,
  isEditing,
  handTool,
  activeTool,
  formatPainterStyle,
  measureScale,
  toolDefaults,
  draftBox,
  draftFreehand,
  draftPoly,
  snapGuides,
  onBeginTransform,
  onOpenContextMenu,
  onJumpToPage,
  onToast,
}) => {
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
          onBeginTransform(e, 'move', ann);
        }
      },
      onContextMenu: (e: React.MouseEvent) => onOpenContextMenu(e, ann.id),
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

  return (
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
  );
};
