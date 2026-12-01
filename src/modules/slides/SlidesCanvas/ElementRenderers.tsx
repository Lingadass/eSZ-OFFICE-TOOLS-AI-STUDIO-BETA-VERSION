import React, {useEffect, useState} from 'react';
import Konva from 'konva';
import {
  Circle,
  Ellipse,
  Group,
  Image as KonvaImage,
  Line,
  Rect,
  Text,
  Wedge,
} from 'react-konva';
import {resolveImageSrc} from '../slidesMigrate';
import {formatListDisplayText} from '../slidesPure';
import {
  hasMixedRichRuns,
  layoutRichTextElement,
  paragraphsToPlainText,
} from '../slidesRichText';
import {
  applyTextTransform,
  buildImageCssFilter,
  computeImageCropRect,
  getCurvedConnectorKonvaPoints,
  getEffectiveCornerRadius,
  getShapePolygonPoints,
  getStrokeDashArray,
  gradientAngleToPoints,
  isLineLikeShape,
} from '../slidesShapes';
import {fitTextToSlideBox, getSlideFontCssStack} from '../slidesTextFit';
import type {
  ChartElement,
  GroupElement,
  ImageElement,
  ShapeElement,
  SlideElement,
  SlideTheme,
  TableElement,
  TextElement,
} from '../slidesTypes';

interface ElementErrorBoundaryProps {
  element: SlideElement;
  onRemoveBroken?: (id: string) => void;
  children: React.ReactNode;
}

interface ElementErrorBoundaryState {
  hasError: boolean;
}

/**
 * Per-element React error boundary inside the Konva layer.
 * Prevents a corrupt or crashing element from taking down the slide canvas.
 */
export class SlideElementErrorBoundary extends React.Component<
  ElementErrorBoundaryProps,
  ElementErrorBoundaryState
> {
  constructor(props: ElementErrorBoundaryProps) {
    super(props);
    this.state = {hasError: false};
  }

  static getDerivedStateFromError(): ElementErrorBoundaryState {
    return {hasError: true};
  }

  override render() {
    if (this.state.hasError) {
      const {element, onRemoveBroken} = this.props;
      return (
        <Group x={element.x} y={element.y}>
          <Rect
            width={Math.max(120, element.width)}
            height={Math.max(48, element.height)}
            fill="#FEF2F2"
            stroke="#EF4444"
            strokeWidth={1.5}
            dash={[6, 4]}
            cornerRadius={6}
            onClick={() => onRemoveBroken?.(element.id)}
          />
          <Text
            x={8}
            y={8}
            width={Math.max(104, element.width - 16)}
            text="Broken element — click to remove"
            fontSize={12}
            fontStyle="bold"
            fill="#B91C1C"
            onClick={() => onRemoveBroken?.(element.id)}
          />
        </Group>
      );
    }
    return this.props.children;
  }
}

export interface ElementRenderContext {
  readOnly: boolean;
  theme: SlideTheme;
  assets?: Record<string, string>;
  editingTextId: string | null;
  selectedIds: Set<string>;
  multiTouchActive: boolean;
  setNodeRef: (id: string, node: Konva.Node | null) => void;
  onSelect: (id: string, evt: Konva.KonvaEventObject<MouseEvent | Event>) => void;
  onDblClickText: (id: string) => void;
  onDragStart: (el: SlideElement, evt: Konva.KonvaEventObject<DragEvent>) => void;
  onDragMove: (el: SlideElement, evt: Konva.KonvaEventObject<DragEvent>) => void;
  onDragEnd: (el: SlideElement, evt: Konva.KonvaEventObject<DragEvent>) => void;
  onTransformMove: (el: SlideElement, node: Konva.Node) => void;
  onTransformEnd: (el: SlideElement, node: Konva.Node) => void;
  onContextMenu: (el: SlideElement, evt: Konva.KonvaEventObject<PointerEvent>) => void;
  onRemoveBroken?: (id: string) => void;
}

const FlipWrapper: React.FC<{
  width: number;
  height: number;
  flipX?: boolean;
  flipY?: boolean;
  children: React.ReactNode;
}> = ({width, height, flipX, flipY, children}) => {
  if (!flipX && !flipY) return <>{children}</>;
  return (
    <Group
      x={flipX ? width : 0}
      y={flipY ? height : 0}
      scaleX={flipX ? -1 : 1}
      scaleY={flipY ? -1 : 1}
    >
      {children}
    </Group>
  );
};

function getKonvaShadowProps(shadow?: SlideElement['shadow']): Record<string, unknown> {
  if (!shadow?.enabled) return {};
  return {
    shadowColor: shadow.color || '#0F172A',
    shadowBlur: shadow.blur ?? 14,
    shadowOffsetX: shadow.offsetX ?? 0,
    shadowOffsetY: shadow.offsetY ?? 6,
    shadowOpacity: shadow.opacity ?? 0.22,
    shadowEnabled: true,
  };
}

const KonvaImageElement: React.FC<{
  element: ImageElement;
  assets?: Record<string, string>;
}> = ({element, assets}) => {
  const resolvedSrc = resolveImageSrc(element, assets);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [filteredCanvas, setFilteredCanvas] = useState<HTMLCanvasElement | null>(null);
  const cssFilter = buildImageCssFilter(element.filters);

  useEffect(() => {
    if (!resolvedSrc) {
      setImg(null);
      return;
    }
    let active = true;
    const imageObj = new window.Image();
    imageObj.crossOrigin = 'anonymous';
    imageObj.onload = () => {
      if (active) setImg(imageObj);
    };
    imageObj.onerror = () => {
      if (active) setImg(null);
    };
    imageObj.src = resolvedSrc;
    return () => {
      active = false;
    };
  }, [resolvedSrc]);

  // Apply non-destructive CSS-equivalent canvas filter offscreen only when filters are enabled
  useEffect(() => {
    if (!img || !cssFilter) {
      setFilteredCanvas(null);
      return;
    }
    const cw = Math.max(1, Math.min(1600, img.naturalWidth || img.width || 320));
    const ch = Math.max(1, Math.min(1600, img.naturalHeight || img.height || 240));
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setFilteredCanvas(null);
      return;
    }
    ctx.filter = cssFilter;
    ctx.drawImage(img, 0, 0, cw, ch);
    setFilteredCanvas(canvas);
  }, [img, cssFilter]);

  const w = element.width;
  const h = element.height;
  const radius = getEffectiveCornerRadius(element.maskShape, element.cornerRadius, w, h);
  const shadowProps = getKonvaShadowProps(element.shadow);
  const hasBorder =
    element.borderColor && element.borderColor !== 'transparent' && (element.borderWidth ?? 0) > 0;

  if (!img) {
    return (
      <Rect
        width={w}
        height={h}
        fill="#E2E8F0"
        stroke="#94A3B8"
        strokeWidth={1}
        dash={[6, 4]}
        cornerRadius={radius || 8}
      />
    );
  }

  const drawSource = filteredCanvas ?? img;
  const srcW =
    drawSource instanceof HTMLCanvasElement
      ? drawSource.width
      : drawSource.naturalWidth || drawSource.width || w;
  const srcH =
    drawSource instanceof HTMLCanvasElement
      ? drawSource.height
      : drawSource.naturalHeight || drawSource.height || h;

  const cropRect = computeImageCropRect(
    srcW,
    srcH,
    w,
    h,
    element.objectFit ?? 'fill',
    element.crop,
  );

  // Compute contain letterbox dimensions if objectFit === 'contain'
  let drawX = 0;
  let drawY = 0;
  let drawW = w;
  let drawH = h;
  if (element.objectFit === 'contain' && cropRect.width > 0 && cropRect.height > 0) {
    const scale = Math.min(w / cropRect.width, h / cropRect.height);
    drawW = cropRect.width * scale;
    drawH = cropRect.height * scale;
    drawX = (w - drawW) / 2;
    drawY = (h - drawH) / 2;
  }

  const isCircleMask = element.maskShape === 'circle';
  const clipFunc = isCircleMask
    ? (ctx: Konva.Context) => {
        ctx.beginPath();
        ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
        ctx.closePath();
      }
    : radius > 0
      ? (ctx: Konva.Context) => {
          const r = Math.min(radius, w / 2, h / 2);
          ctx.beginPath();
          ctx.moveTo(r, 0);
          ctx.lineTo(w - r, 0);
          ctx.quadraticCurveTo(w, 0, w, r);
          ctx.lineTo(w, h - r);
          ctx.quadraticCurveTo(w, h, w - r, h);
          ctx.lineTo(r, h);
          ctx.quadraticCurveTo(0, h, 0, h - r);
          ctx.lineTo(0, r);
          ctx.quadraticCurveTo(0, 0, r, 0);
          ctx.closePath();
        }
      : undefined;

  return (
    <>
      {/* Shadow silhouette behind clipped image */}
      {element.shadow?.enabled &&
        (isCircleMask ? (
          <Ellipse
            x={w / 2}
            y={h / 2}
            radiusX={w / 2}
            radiusY={h / 2}
            fill="#FFFFFF"
            listening={false}
            {...shadowProps}
          />
        ) : (
          <Rect
            width={w}
            height={h}
            cornerRadius={radius}
            fill="#FFFFFF"
            listening={false}
            {...shadowProps}
          />
        ))}
      <Group clipFunc={clipFunc}>
        <KonvaImage
          image={drawSource}
          x={drawX}
          y={drawY}
          width={drawW}
          height={drawH}
          crop={cropRect}
        />
      </Group>
      {hasBorder &&
        (isCircleMask ? (
          <Ellipse
            x={w / 2}
            y={h / 2}
            radiusX={Math.max(2, w / 2 - (element.borderWidth ?? 0) / 2)}
            radiusY={Math.max(2, h / 2 - (element.borderWidth ?? 0) / 2)}
            stroke={element.borderColor}
            strokeWidth={element.borderWidth}
            listening={false}
          />
        ) : (
          <Rect
            width={w}
            height={h}
            cornerRadius={radius}
            stroke={element.borderColor}
            strokeWidth={element.borderWidth}
            listening={false}
          />
        ))}
    </>
  );
};

const KonvaTableContents: React.FC<{element: TableElement}> = ({element}) => {
  const rowCount = Math.max(1, element.rows.length);
  const colCount = Math.max(1, element.rows[0]?.length ?? 1);
  const rowH = element.height / rowCount;
  const colW = element.width / colCount;
  const shadowProps = getKonvaShadowProps(element.shadow);

  return (
    <Group {...shadowProps}>
      {element.rows.map((row, rIdx) =>
        row.map((cell, cIdx) => (
          <Group key={`${rIdx}-${cIdx}`} x={cIdx * colW} y={rIdx * rowH}>
            <Rect
              width={colW}
              height={rowH}
              fill={rIdx === 0 ? element.headerBg : element.cellBg}
              stroke={element.borderColor}
              strokeWidth={1}
            />
            <Text
              x={8}
              y={6}
              width={Math.max(12, colW - 16)}
              height={Math.max(12, rowH - 12)}
              text={cell}
              fontSize={element.fontSize}
              fontFamily="DM Sans, sans-serif"
              fontStyle={rIdx === 0 ? 'bold' : 'normal'}
              fill={rIdx === 0 ? element.headerColor : element.cellColor}
              verticalAlign="middle"
              ellipsis
            />
          </Group>
        )),
      )}
    </Group>
  );
};

const KonvaChartContents: React.FC<{element: ChartElement}> = ({element}) => {
  const w = element.width;
  const h = element.height;
  const padL = 42;
  const padR = 20;
  const padT = 44;
  const padB = 34;
  const plotW = Math.max(40, w - padL - padR);
  const plotH = Math.max(40, h - padT - padB);
  const vals = element.values.length > 0 ? element.values : [10, 20, 30];
  const labels = element.labels.length > 0 ? element.labels : vals.map((_, i) => `Item ${i + 1}`);
  const maxVal = Math.max(1, ...vals);
  const totalVal = Math.max(1, vals.reduce((a, b) => a + Math.max(0, b), 0));
  const shadowProps = getKonvaShadowProps(element.shadow);

  const linePoints: number[] = [];
  if (element.chartKind === 'line') {
    vals.forEach((v, i) => {
      const px = padL + ((i + 0.5) / vals.length) * plotW;
      const py = padT + plotH - (Math.max(0, v) / maxVal) * plotH;
      linePoints.push(px, py);
    });
  }

  let pieStart = -90;

  return (
    <>
      <Rect
        width={w}
        height={h}
        fill="#FFFFFF"
        stroke="#E2E8F0"
        strokeWidth={1.2}
        cornerRadius={10}
        {...shadowProps}
      />
      <Text
        x={16}
        y={12}
        width={w - 32}
        text={element.title || 'Chart'}
        fontSize={15}
        fontStyle="bold"
        fontFamily="Plus Jakarta Sans, sans-serif"
        fill="#0F172A"
      />
      {element.chartKind !== 'pie' &&
        [0, 0.25, 0.5, 0.75, 1].map((t) => {
          const gy = padT + plotH * (1 - t);
          return (
            <Group key={t}>
              <Line points={[padL, gy, padL + plotW, gy]} stroke="#E2E8F0" strokeWidth={1} />
              <Text
                x={4}
                y={gy - 6}
                width={padL - 10}
                align="right"
                text={String(Math.round(maxVal * t))}
                fontSize={10}
                fill="#64748B"
              />
            </Group>
          );
        })}

      {element.chartKind === 'bar' &&
        vals.map((v, i) => {
          const slot = plotW / vals.length;
          const bw = Math.max(12, slot * 0.56);
          const bx = padL + i * slot + (slot - bw) / 2;
          const bh = Math.max(2, (Math.max(0, v) / maxVal) * plotH);
          const color = element.colors[i % element.colors.length] ?? '#1D4ED8';
          return (
            <Group key={i}>
              <Rect
                x={bx}
                y={padT + plotH - bh}
                width={bw}
                height={bh}
                fill={color}
                cornerRadius={[4, 4, 0, 0]}
              />
              <Text
                x={padL + i * slot}
                y={padT + plotH + 8}
                width={slot}
                align="center"
                text={(labels[i] ?? '').slice(0, 11)}
                fontSize={11}
                fill="#475569"
              />
            </Group>
          );
        })}

      {element.chartKind === 'line' && (
        <>
          <Line
            points={linePoints}
            stroke={element.colors[0] ?? '#1D4ED8'}
            strokeWidth={3}
            lineCap="round"
            lineJoin="round"
          />
          {vals.map((v, i) => {
            const px = padL + ((i + 0.5) / vals.length) * plotW;
            const py = padT + plotH - (Math.max(0, v) / maxVal) * plotH;
            const slot = plotW / vals.length;
            return (
              <Group key={i}>
                <Circle
                  x={px}
                  y={py}
                  radius={4.5}
                  fill="#FFFFFF"
                  stroke={element.colors[0] ?? '#1D4ED8'}
                  strokeWidth={2.5}
                />
                <Text
                  x={padL + i * slot}
                  y={padT + plotH + 8}
                  width={slot}
                  align="center"
                  text={(labels[i] ?? '').slice(0, 11)}
                  fontSize={11}
                  fill="#475569"
                />
              </Group>
            );
          })}
        </>
      )}

      {element.chartKind === 'pie' &&
        vals.map((v, i) => {
          const angle = (Math.max(0, v) / totalVal) * 360;
          const rot = pieStart;
          pieStart += angle;
          const radius = Math.min(plotW * 0.34, plotH * 0.46);
          const cx = padL + radius + 16;
          const cy = padT + plotH / 2;
          const color = element.colors[i % element.colors.length] ?? '#1D4ED8';
          return (
            <Group key={i}>
              <Wedge
                x={cx}
                y={cy}
                radius={radius}
                angle={angle}
                rotation={rot}
                fill={color}
                stroke="#FFFFFF"
                strokeWidth={1.5}
              />
              <Rect
                x={cx + radius + 24}
                y={padT + 14 + i * 24}
                width={10}
                height={10}
                fill={color}
                cornerRadius={2}
              />
              <Text
                x={cx + radius + 40}
                y={padT + 13 + i * 24}
                width={Math.max(40, w - (cx + radius + 52))}
                text={`${(labels[i] ?? '').slice(0, 12)} (${v})`}
                fontSize={11}
                fill="#334155"
              />
            </Group>
          );
        })}
    </>
  );
};

const KonvaShapeContents: React.FC<{element: ShapeElement; theme: SlideTheme}> = ({
  element,
  theme,
}) => {
  const strokeColor =
    element.stroke && element.stroke !== 'transparent' ? element.stroke : undefined;
  const dash = getStrokeDashArray(element.dashStyle, element.strokeWidth);
  const shadowProps = getKonvaShadowProps(element.shadow);
  const lineLike = isLineLikeShape(element.shapeKind);

  // Build solid or linear-gradient fill props for Konva shapes
  const fillProps: Record<string, unknown> = element.gradientFill
    ? (() => {
        const pts = gradientAngleToPoints(element.gradientFill.angle, element.width, element.height);
        return {
          fillLinearGradientStartPoint: pts.start,
          fillLinearGradientEndPoint: pts.end,
          fillLinearGradientColorStops: [0, element.gradientFill.from, 1, element.gradientFill.to],
        };
      })()
    : {
        fill: element.fill && element.fill !== 'transparent' ? element.fill : undefined,
      };

  const polygonPoints = getShapePolygonPoints(element.shapeKind, element.width, element.height);
  const labelHeight = element.shapeKind === 'callout' ? element.height * 0.76 : element.height;

  return (
    <>
      {(element.shapeKind === 'rect' || element.shapeKind === 'rounded-rect') && (
        <Rect
          width={element.width}
          height={element.height}
          {...fillProps}
          stroke={strokeColor}
          strokeWidth={element.strokeWidth}
          dash={dash}
          cornerRadius={
            element.shapeKind === 'rounded-rect'
              ? (element.cornerRadius ?? 12)
              : (element.cornerRadius ?? 0)
          }
          {...shadowProps}
        />
      )}

      {element.shapeKind === 'ellipse' && (
        <Ellipse
          x={element.width / 2}
          y={element.height / 2}
          radiusX={Math.max(4, element.width / 2)}
          radiusY={Math.max(4, element.height / 2)}
          {...(element.gradientFill
            ? (() => {
                const pts = gradientAngleToPoints(
                  element.gradientFill.angle,
                  element.width,
                  element.height,
                );
                return {
                  fillLinearGradientStartPoint: {
                    x: pts.start.x - element.width / 2,
                    y: pts.start.y - element.height / 2,
                  },
                  fillLinearGradientEndPoint: {
                    x: pts.end.x - element.width / 2,
                    y: pts.end.y - element.height / 2,
                  },
                  fillLinearGradientColorStops: [
                    0,
                    element.gradientFill.from,
                    1,
                    element.gradientFill.to,
                  ],
                };
              })()
            : {fill: element.fill && element.fill !== 'transparent' ? element.fill : undefined})}
          stroke={strokeColor}
          strokeWidth={element.strokeWidth}
          dash={dash}
          {...shadowProps}
        />
      )}

      {polygonPoints && (
        <Line
          points={polygonPoints}
          closed
          lineJoin="round"
          {...fillProps}
          stroke={strokeColor}
          strokeWidth={element.strokeWidth}
          dash={dash}
          {...shadowProps}
        />
      )}

      {element.shapeKind === 'line' && (
        <Line
          points={[0, element.height / 2, element.width, element.height / 2]}
          stroke={strokeColor || element.fill || theme.primary}
          strokeWidth={Math.max(3, element.strokeWidth || 3)}
          dash={dash}
          lineCap="round"
          hitStrokeWidth={14}
          {...shadowProps}
        />
      )}

      {element.shapeKind === 'curved-line' && (
        <Line
          points={getCurvedConnectorKonvaPoints(element.width, element.height)}
          bezier
          stroke={strokeColor || element.fill || theme.primary}
          strokeWidth={Math.max(3, element.strokeWidth || 3)}
          dash={dash}
          lineCap="round"
          hitStrokeWidth={16}
          {...shadowProps}
        />
      )}

      {element.label && !lineLike && (
        <Text
          width={element.width}
          height={labelHeight}
          text={element.label}
          fontSize={element.labelFontSize ?? 15}
          fontStyle={element.labelBold === false ? 'normal' : 'bold'}
          fontFamily="Plus Jakarta Sans, sans-serif"
          fill={element.labelColor || '#FFFFFF'}
          align="center"
          verticalAlign="middle"
          padding={8}
        />
      )}
    </>
  );
};

const KonvaTextContents: React.FC<{element: TextElement}> = ({element}) => {
  const plainText = element.paragraphs ? paragraphsToPlainText(element.paragraphs) : element.text;
  const fit = fitTextToSlideBox({
    text: plainText,
    listStyle: element.listStyle,
    customBullet: element.customBullet,
    width: element.width,
    height: element.height,
    fontSize: element.fontSize,
    lineHeight: element.lineHeight ?? 1.35,
    padding: element.padding ?? 4,
    bold: element.bold,
    italic: element.italic,
    fontFamily: element.fontFamily,
    allowAutoShrink: element.autoShrink !== false,
    autoFitMode: element.autoFitMode,
    columns: element.columns,
    spaceBefore: element.spaceBefore,
    spaceAfter: element.spaceAfter,
  });
  const fontScale = element.fontSize > 0 ? fit.fittedFontSize / element.fontSize : 1;
  const shadowProps = getKonvaShadowProps(element.shadow);
  const hasBoxFill = Boolean(element.fill && element.fill !== 'transparent');
  const hasBoxBorder = Boolean(
    element.borderColor && element.borderColor !== 'transparent' && (element.borderWidth ?? 0) > 0,
  );

  const needsRichRenderer =
    hasMixedRichRuns(element) ||
    (element.columns ?? 1) > 1 ||
    element.align === 'justify' ||
    element.dir === 'rtl' ||
    Boolean(element.highlight) ||
    Boolean(element.superscript) ||
    Boolean(element.subscript) ||
    Boolean(element.spaceBefore) ||
    Boolean(element.spaceAfter) ||
    (element.listStyle !== undefined &&
      element.listStyle !== 'none' &&
      element.listStyle !== 'bullet' &&
      element.listStyle !== 'numbered');

  if (needsRichRenderer) {
    const layout = layoutRichTextElement(element, fontScale);
    const overflows = fit.stillOverflows || layout.overflows;
    return (
      <>
        <Rect
          width={element.width}
          height={element.height}
          fill={hasBoxFill ? element.fill : 'transparent'}
          stroke={overflows ? '#D97706' : hasBoxBorder ? element.borderColor : undefined}
          strokeWidth={overflows ? 1.5 : hasBoxBorder ? (element.borderWidth ?? 1) : 0}
          dash={overflows ? [6, 4] : undefined}
          cornerRadius={element.cornerRadius ?? 4}
          {...(hasBoxFill || hasBoxBorder ? shadowProps : {})}
        />
        <Group clipX={0} clipY={0} clipWidth={element.width} clipHeight={element.height}>
          {layout.segments.map((seg, idx) => {
            const segFontStyle =
              [seg.bold ? 'bold' : '', seg.italic ? 'italic' : ''].filter(Boolean).join(' ') ||
              'normal';
            return (
              <React.Fragment key={idx}>
                {seg.highlight && (
                  <Rect
                    x={seg.x}
                    y={seg.y}
                    width={seg.width}
                    height={seg.height}
                    fill={seg.highlight}
                    cornerRadius={2}
                    listening={false}
                  />
                )}
                <Text
                  x={seg.x}
                  y={seg.y}
                  text={seg.text}
                  fontFamily={seg.fontStack}
                  fontSize={seg.fontSize}
                  fontStyle={segFontStyle}
                  letterSpacing={seg.letterSpacing}
                  fill={seg.color}
                  listening={false}
                  {...(!hasBoxFill && !hasBoxBorder ? shadowProps : {})}
                />
                {(seg.underline || seg.link) && (
                  <Line
                    points={[
                      seg.x,
                      seg.y + seg.fontSize * 1.06,
                      seg.x + seg.width,
                      seg.y + seg.fontSize * 1.06,
                    ]}
                    stroke={seg.color}
                    strokeWidth={Math.max(1, seg.fontSize * 0.06)}
                    listening={false}
                  />
                )}
                {seg.strike && (
                  <Line
                    points={[
                      seg.x,
                      seg.y + seg.fontSize * 0.54,
                      seg.x + seg.width,
                      seg.y + seg.fontSize * 0.54,
                    ]}
                    stroke={seg.color}
                    strokeWidth={Math.max(1, seg.fontSize * 0.06)}
                    listening={false}
                  />
                )}
              </React.Fragment>
            );
          })}
        </Group>
      </>
    );
  }

  const fontStyle =
    [element.bold ? 'bold' : '', element.italic ? 'italic' : ''].filter(Boolean).join(' ') ||
    'normal';
  const decoration =
    [element.underline ? 'underline' : '', element.strikethrough ? 'line-through' : '']
      .filter(Boolean)
      .join(' ') || '';
  const transformedText = applyTextTransform(
    formatListDisplayText(plainText, element.listStyle, element.customBullet),
    element.textTransform,
  );
  const fontStack = getSlideFontCssStack(element.fontFamily);

  return (
    <>
      <Rect
        width={element.width}
        height={element.height}
        fill={hasBoxFill ? element.fill : 'transparent'}
        stroke={fit.stillOverflows ? '#D97706' : hasBoxBorder ? element.borderColor : undefined}
        strokeWidth={fit.stillOverflows ? 1.5 : hasBoxBorder ? (element.borderWidth ?? 1) : 0}
        dash={fit.stillOverflows ? [6, 4] : undefined}
        cornerRadius={element.cornerRadius ?? 4}
        {...(hasBoxFill || hasBoxBorder ? shadowProps : {})}
      />
      <Text
        width={element.width}
        height={element.height}
        text={transformedText}
        fontFamily={fontStack}
        fontSize={fit.fittedFontSize}
        fontStyle={fontStyle}
        textDecoration={decoration}
        letterSpacing={element.letterSpacing ?? 0}
        align={element.align ?? 'left'}
        verticalAlign={element.verticalAlign ?? 'top'}
        fill={element.color}
        lineHeight={fit.fittedLineHeight}
        padding={element.padding ?? 4}
        wrap="word"
        {...(!hasBoxFill && !hasBoxBorder ? shadowProps : {})}
      />
    </>
  );
};

const KonvaElementBody: React.FC<{
  element: SlideElement;
  theme: SlideTheme;
  assets?: Record<string, string>;
}> = ({element, theme, assets}) => {
  if (element.hidden) return null;

  let inner: React.ReactNode = null;
  if (element.type === 'shape') {
    inner = <KonvaShapeContents element={element} theme={theme} />;
  } else if (element.type === 'text') {
    inner = <KonvaTextContents element={element} />;
  } else if (element.type === 'image') {
    inner = <KonvaImageElement element={element} assets={assets} />;
  } else if (element.type === 'table') {
    inner = <KonvaTableContents element={element} />;
  } else if (element.type === 'chart') {
    inner = <KonvaChartContents element={element} />;
  } else if (element.type === 'group') {
    inner = <KonvaGroupChildren group={element} theme={theme} assets={assets} />;
  }

  return (
    <FlipWrapper
      width={element.width}
      height={element.height}
      flipX={element.flipX}
      flipY={element.flipY}
    >
      {inner}
    </FlipWrapper>
  );
};

const KonvaGroupChildren: React.FC<{
  group: GroupElement;
  theme: SlideTheme;
  assets?: Record<string, string>;
}> = ({group, theme, assets}) => (
  <>
    {group.children.map((child) => {
      if (child.hidden) return null;
      return (
        <Group
          key={child.id}
          x={child.x}
          y={child.y}
          width={child.width}
          height={child.height}
          rotation={child.rotation}
          opacity={child.opacity ?? 1}
        >
          <KonvaElementBody element={child} theme={theme} assets={assets} />
        </Group>
      );
    })}
  </>
);

export const SlideKonvaElementNode: React.FC<{
  element: SlideElement;
  ctx: ElementRenderContext;
}> = ({element, ctx}) => {
  if (element.hidden) return null;

  const isEditing = element.type === 'text' && ctx.editingTextId === element.id;
  const isLocked = Boolean(element.locked);
  const isSelected = ctx.selectedIds.has(element.id);
  const canDrag = !ctx.readOnly && !isLocked && !isEditing && !ctx.multiTouchActive;

  return (
    <SlideElementErrorBoundary element={element} onRemoveBroken={ctx.onRemoveBroken}>
      <Group
        ref={(node) => ctx.setNodeRef(element.id, node)}
        id={element.id}
        x={element.x}
        y={element.y}
        width={element.width}
        height={element.height}
        rotation={element.rotation}
        opacity={isEditing ? 0 : (element.opacity ?? 1)}
        draggable={canDrag}
        onClick={ctx.readOnly ? undefined : (e) => ctx.onSelect(element.id, e)}
        onTap={ctx.readOnly ? undefined : (e) => ctx.onSelect(element.id, e)}
        onDblClick={
          ctx.readOnly || isLocked || element.type !== 'text'
            ? undefined
            : () => ctx.onDblClickText(element.id)
        }
        onDblTap={
          ctx.readOnly || isLocked || element.type !== 'text'
            ? undefined
            : () => ctx.onDblClickText(element.id)
        }
        onDragStart={(e) => ctx.onDragStart(element, e)}
        onDragMove={(e) => ctx.onDragMove(element, e)}
        onDragEnd={(e) => ctx.onDragEnd(element, e)}
        onTransform={(e) => ctx.onTransformMove(element, e.target)}
        onTransformEnd={(e) => ctx.onTransformEnd(element, e.target)}
        onContextMenu={(e) => ctx.onContextMenu(element, e)}
      >
        <KonvaElementBody element={element} theme={ctx.theme} assets={ctx.assets} />

        {/* Subtle locked border indicator when selected */}
        {isLocked && isSelected && !ctx.readOnly && (
          <Rect
            width={element.width}
            height={element.height}
            stroke="#94A3B8"
            strokeWidth={1.5}
            dash={[4, 4]}
            listening={false}
          />
        )}
      </Group>
    </SlideElementErrorBoundary>
  );
};
