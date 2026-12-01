import type {
  SlideElement,
  SlideGuide,
  SlidesFormatStyle,
} from './slidesTypes';

export interface RectBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface ActiveSnapGuide {
  orientation: 'vertical' | 'horizontal';
  position: number;
  start: number;
  end: number;
  kind: 'slide' | 'element' | 'user';
}

export interface SpacingHint {
  axis: 'horizontal' | 'vertical';
  from: number;
  to: number;
  cross: number;
  gap: number;
}

export interface SnapComputeResult {
  dx: number;
  dy: number;
  guides: ActiveSnapGuide[];
  spacingHints: SpacingHint[];
}

export function normalizeAngle(deg: number): number {
  const mod = deg % 360;
  return mod < 0 ? mod + 360 : mod;
}

export function snapAngle(deg: number, step = 15): number {
  if (step <= 0) return deg;
  return Math.round(deg / step) * step;
}

export function rotatePoint(
  px: number,
  py: number,
  cx: number,
  cy: number,
  angleDeg: number,
): Point2D {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = px - cx;
  const dy = py - cy;
  return {
    x: cx + dx * cos - dy * sin,
    y: cy + dx * sin + dy * cos,
  };
}

/**
 * Returns the 4 world-space corners of an element rotated around its top-left origin
 * (matching Konva's default rotation pivot when offsetX=0, offsetY=0) OR center when specified.
 */
export function getRotatedElementCorners(
  el: Pick<SlideElement, 'x' | 'y' | 'width' | 'height' | 'rotation'>,
  pivot: 'top-left' | 'center' = 'top-left',
): [Point2D, Point2D, Point2D, Point2D] {
  const rot = el.rotation || 0;
  const p0 = {x: el.x, y: el.y};
  const p1 = {x: el.x + el.width, y: el.y};
  const p2 = {x: el.x + el.width, y: el.y + el.height};
  const p3 = {x: el.x, y: el.y + el.height};
  if (Math.abs(rot % 360) < 1e-6) {
    return [p0, p1, p2, p3];
  }
  const cx = pivot === 'center' ? el.x + el.width / 2 : el.x;
  const cy = pivot === 'center' ? el.y + el.height / 2 : el.y;
  return [
    rotatePoint(p0.x, p0.y, cx, cy, rot),
    rotatePoint(p1.x, p1.y, cx, cy, rot),
    rotatePoint(p2.x, p2.y, cx, cy, rot),
    rotatePoint(p3.x, p3.y, cx, cy, rot),
  ];
}

/**
 * Computes the exact axis-aligned bounding box of a (possibly rotated) element.
 */
export function getElementBounds(
  el: Pick<SlideElement, 'x' | 'y' | 'width' | 'height' | 'rotation'>,
  pivot: 'top-left' | 'center' = 'top-left',
): RectBox {
  const corners = getRotatedElementCorners(el, pivot);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of corners) {
    if (c.x < minX) minX = c.x;
    if (c.y < minY) minY = c.y;
    if (c.x > maxX) maxX = c.x;
    if (c.y > maxY) maxY = c.y;
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

export function getCombinedBounds(
  elements: Array<Pick<SlideElement, 'x' | 'y' | 'width' | 'height' | 'rotation'>>,
  pivot: 'top-left' | 'center' = 'top-left',
): RectBox | null {
  if (elements.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    const b = getElementBounds(el, pivot);
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.width > maxX) maxX = b.x + b.width;
    if (b.y + b.height > maxY) maxY = b.y + b.height;
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

export function boxesIntersect(a: RectBox, b: RectBox): boolean {
  return (
    a.x <= b.x + b.width &&
    a.x + a.width >= b.x &&
    a.y <= b.y + b.height &&
    a.y + a.height >= b.y
  );
}

export function normalizeRectBox(x1: number, y1: number, x2: number, y2: number): RectBox {
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}

export function getElementsInMarquee(
  elements: SlideElement[],
  marquee: RectBox,
): string[] {
  const result: string[] = [];
  for (const el of elements) {
    if (el.hidden || el.locked) continue;
    const bounds = getElementBounds(el);
    if (boxesIntersect(bounds, marquee)) {
      result.push(el.id);
    }
  }
  return result;
}

/**
 * Scales a set of elements proportionally from `oldBox` into `newBox`.
 * Used for multi-select & group resize math.
 */
export function resizeElementsInBox(
  elements: SlideElement[],
  oldBox: RectBox,
  newBox: RectBox,
): Array<{id: string; patch: {x: number; y: number; width: number; height: number}}> {
  const scaleX = oldBox.width > 1e-4 ? newBox.width / oldBox.width : 1;
  const scaleY = oldBox.height > 1e-4 ? newBox.height / oldBox.height : 1;

  return elements.map((el) => {
    const relX = el.x - oldBox.x;
    const relY = el.y - oldBox.y;
    return {
      id: el.id,
      patch: {
        x: Math.round(newBox.x + relX * scaleX),
        y: Math.round(newBox.y + relY * scaleY),
        width: Math.max(12, Math.round(el.width * scaleX)),
        height: Math.max(8, Math.round(el.height * scaleY)),
      },
    };
  });
}

/**
 * Rotates a set of elements around a shared center (defaults to combined AABB center).
 */
export function rotateElementsAroundCenter(
  elements: SlideElement[],
  deltaDeg: number,
  centerOverride?: Point2D,
): Array<{id: string; patch: {x: number; y: number; rotation: number}}> {
  const combined = getCombinedBounds(elements, 'center');
  if (!combined) return [];
  const center = centerOverride ?? {
    x: combined.x + combined.width / 2,
    y: combined.y + combined.height / 2,
  };

  return elements.map((el) => {
    const elCx = el.x + el.width / 2;
    const elCy = el.y + el.height / 2;
    const nextCenter = rotatePoint(elCx, elCy, center.x, center.y, deltaDeg);
    return {
      id: el.id,
      patch: {
        x: Math.round(nextCenter.x - el.width / 2),
        y: Math.round(nextCenter.y - el.height / 2),
        rotation: Math.round(normalizeAngle((el.rotation || 0) + deltaDeg)),
      },
    };
  });
}

/**
 * Computes smart alignment snap offsets, visual guide lines, and equal-spacing gap hints.
 */
export function computeSnapGuides(params: {
  movingBox: RectBox;
  movingIds: string[];
  allElements: SlideElement[];
  slideWidth: number;
  slideHeight: number;
  userGuides?: SlideGuide[];
  threshold?: number;
  snapEnabled?: boolean;
  bypassSnap?: boolean;
}): SnapComputeResult {
  const {
    movingBox,
    movingIds,
    allElements,
    slideWidth,
    slideHeight,
    userGuides = [],
    threshold = 6,
    snapEnabled = true,
    bypassSnap = false,
  } = params;

  if (!snapEnabled || bypassSnap) {
    return {dx: 0, dy: 0, guides: [], spacingHints: []};
  }

  const movingSet = new Set(movingIds);
  const siblings = allElements.filter((el) => !movingSet.has(el.id) && !el.hidden);

  type TargetLine = {pos: number; start: number; end: number; kind: ActiveSnapGuide['kind']};
  const xTargets: TargetLine[] = [
    {pos: 0, start: 0, end: slideHeight, kind: 'slide'},
    {pos: slideWidth / 2, start: 0, end: slideHeight, kind: 'slide'},
    {pos: slideWidth, start: 0, end: slideHeight, kind: 'slide'},
  ];
  const yTargets: TargetLine[] = [
    {pos: 0, start: 0, end: slideWidth, kind: 'slide'},
    {pos: slideHeight / 2, start: 0, end: slideWidth, kind: 'slide'},
    {pos: slideHeight, start: 0, end: slideWidth, kind: 'slide'},
  ];

  for (const g of userGuides) {
    if (g.orientation === 'vertical') {
      xTargets.push({pos: g.position, start: 0, end: slideHeight, kind: 'user'});
    } else {
      yTargets.push({pos: g.position, start: 0, end: slideWidth, kind: 'user'});
    }
  }

  const siblingBoxes = siblings.map((s) => getElementBounds(s));
  for (const sb of siblingBoxes) {
    const syMin = Math.min(sb.y, movingBox.y);
    const syMax = Math.max(sb.y + sb.height, movingBox.y + movingBox.height);
    xTargets.push(
      {pos: sb.x, start: syMin, end: syMax, kind: 'element'},
      {pos: sb.x + sb.width / 2, start: syMin, end: syMax, kind: 'element'},
      {pos: sb.x + sb.width, start: syMin, end: syMax, kind: 'element'},
    );

    const sxMin = Math.min(sb.x, movingBox.x);
    const sxMax = Math.max(sb.x + sb.width, movingBox.x + movingBox.width);
    yTargets.push(
      {pos: sb.y, start: sxMin, end: sxMax, kind: 'element'},
      {pos: sb.y + sb.height / 2, start: sxMin, end: sxMax, kind: 'element'},
      {pos: sb.y + sb.height, start: sxMin, end: sxMax, kind: 'element'},
    );
  }

  const movingXAnchors = [
    movingBox.x,
    movingBox.x + movingBox.width / 2,
    movingBox.x + movingBox.width,
  ];
  const movingYAnchors = [
    movingBox.y,
    movingBox.y + movingBox.height / 2,
    movingBox.y + movingBox.height,
  ];

  let bestDx = 0;
  let bestDistX = threshold + 1;
  let bestXGuide: ActiveSnapGuide | null = null;

  for (const anchor of movingXAnchors) {
    for (const t of xTargets) {
      const dist = Math.abs(t.pos - anchor);
      if (dist <= threshold && dist < bestDistX) {
        bestDistX = dist;
        bestDx = t.pos - anchor;
        bestXGuide = {
          orientation: 'vertical',
          position: t.pos,
          start: t.start,
          end: t.end,
          kind: t.kind,
        };
      }
    }
  }

  let bestDy = 0;
  let bestDistY = threshold + 1;
  let bestYGuide: ActiveSnapGuide | null = null;

  for (const anchor of movingYAnchors) {
    for (const t of yTargets) {
      const dist = Math.abs(t.pos - anchor);
      if (dist <= threshold && dist < bestDistY) {
        bestDistY = dist;
        bestDy = t.pos - anchor;
        bestYGuide = {
          orientation: 'horizontal',
          position: t.pos,
          start: t.start,
          end: t.end,
          kind: t.kind,
        };
      }
    }
  }

  const guides: ActiveSnapGuide[] = [];
  if (bestXGuide) guides.push(bestXGuide);
  if (bestYGuide) guides.push(bestYGuide);

  // Equal-spacing hints between horizontally or vertically overlapping neighbors
  const spacingHints: SpacingHint[] = [];
  const snappedBox: RectBox = {
    x: movingBox.x + bestDx,
    y: movingBox.y + bestDy,
    width: movingBox.width,
    height: movingBox.height,
  };

  // Horizontal equal-spacing check
  const rowSiblings = siblingBoxes
    .filter(
      (sb) =>
        sb.y < snappedBox.y + snappedBox.height && sb.y + sb.height > snappedBox.y,
    )
    .sort((a, b) => a.x - b.x);
  const leftNeighbor = [...rowSiblings]
    .reverse()
    .find((sb) => sb.x + sb.width <= snappedBox.x + 2);
  const rightNeighbor = rowSiblings.find((sb) => sb.x >= snappedBox.x + snappedBox.width - 2);
  if (leftNeighbor && rightNeighbor) {
    const gapL = snappedBox.x - (leftNeighbor.x + leftNeighbor.width);
    const gapR = rightNeighbor.x - (snappedBox.x + snappedBox.width);
    if (gapL >= 4 && gapR >= 4 && Math.abs(gapL - gapR) <= threshold) {
      const avgGap = (gapL + gapR) / 2;
      if (bestXGuide === null) {
        bestDx += leftNeighbor.x + leftNeighbor.width + avgGap - snappedBox.x;
      }
      const crossY = snappedBox.y + snappedBox.height / 2;
      const roundedGap = Math.round(avgGap);
      spacingHints.push(
        {
          axis: 'horizontal',
          from: leftNeighbor.x + leftNeighbor.width,
          to: leftNeighbor.x + leftNeighbor.width + avgGap,
          cross: crossY,
          gap: roundedGap,
        },
        {
          axis: 'horizontal',
          from: rightNeighbor.x - avgGap,
          to: rightNeighbor.x,
          cross: crossY,
          gap: roundedGap,
        },
      );
    }
  }

  // Vertical equal-spacing check
  const colSiblings = siblingBoxes
    .filter(
      (sb) =>
        sb.x < snappedBox.x + snappedBox.width && sb.x + sb.width > snappedBox.x,
    )
    .sort((a, b) => a.y - b.y);
  const topNeighbor = [...colSiblings]
    .reverse()
    .find((sb) => sb.y + sb.height <= snappedBox.y + 2);
  const bottomNeighbor = colSiblings.find((sb) => sb.y >= snappedBox.y + snappedBox.height - 2);
  if (topNeighbor && bottomNeighbor) {
    const gapT = snappedBox.y - (topNeighbor.y + topNeighbor.height);
    const gapB = bottomNeighbor.y - (snappedBox.y + snappedBox.height);
    if (gapT >= 4 && gapB >= 4 && Math.abs(gapT - gapB) <= threshold) {
      const avgGap = (gapT + gapB) / 2;
      if (bestYGuide === null) {
        bestDy += topNeighbor.y + topNeighbor.height + avgGap - snappedBox.y;
      }
      const crossX = snappedBox.x + snappedBox.width / 2;
      const roundedGap = Math.round(avgGap);
      spacingHints.push(
        {
          axis: 'vertical',
          from: topNeighbor.y + topNeighbor.height,
          to: topNeighbor.y + topNeighbor.height + avgGap,
          cross: crossX,
          gap: roundedGap,
        },
        {
          axis: 'vertical',
          from: bottomNeighbor.y - avgGap,
          to: bottomNeighbor.y,
          cross: crossX,
          gap: roundedGap,
        },
      );
    }
  }

  return {
    dx: Math.round(bestDx),
    dy: Math.round(bestDy),
    guides,
    spacingHints,
  };
}

export type SlideAlignmentKind = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
export type AlignKind = SlideAlignmentKind;
export type AlignRelativeTo = 'slide' | 'selection';
export type DistributeAxis = 'horizontal' | 'vertical';
export type MatchSizeMode = 'width' | 'height' | 'both';
export type LayerDirection = 'front' | 'back' | 'forward' | 'backward';

export function alignElements(
  elements: SlideElement[],
  alignment: SlideAlignmentKind,
  mode: 'slide' | 'selection',
  slideWidth: number,
  slideHeight: number,
  slideMargin = 40,
): Array<{id: string; patch: {x?: number; y?: number}}> {
  const unlocked = elements.filter((e) => !e.locked);
  if (unlocked.length === 0) return [];

  const useSelectionBox = mode === 'selection' && unlocked.length >= 2;
  const refBox: RectBox = useSelectionBox
    ? (getCombinedBounds(unlocked) ?? {x: 0, y: 0, width: slideWidth, height: slideHeight})
    : {
        x: slideMargin,
        y: slideMargin,
        width: Math.max(0, slideWidth - slideMargin * 2),
        height: Math.max(0, slideHeight - slideMargin * 2),
      };

  const fullCenterX = useSelectionBox ? refBox.x + refBox.width / 2 : slideWidth / 2;
  const fullCenterY = useSelectionBox ? refBox.y + refBox.height / 2 : slideHeight / 2;

  return unlocked.map((el) => {
    const b = getElementBounds(el);
    const offsetX = el.x - b.x;
    const offsetY = el.y - b.y;
    switch (alignment) {
      case 'left':
        return {id: el.id, patch: {x: Math.round(refBox.x + offsetX)}};
      case 'center':
        return {id: el.id, patch: {x: Math.round(fullCenterX - b.width / 2 + offsetX)}};
      case 'right':
        return {id: el.id, patch: {x: Math.round(refBox.x + refBox.width - b.width + offsetX)}};
      case 'top':
        return {id: el.id, patch: {y: Math.round(refBox.y + offsetY)}};
      case 'middle':
        return {id: el.id, patch: {y: Math.round(fullCenterY - b.height / 2 + offsetY)}};
      case 'bottom':
        return {id: el.id, patch: {y: Math.round(refBox.y + refBox.height - b.height + offsetY)}};
    }
  });
}

export function distributeElements(
  elements: SlideElement[],
  axis: 'horizontal' | 'vertical',
): Array<{id: string; patch: {x?: number; y?: number}}> {
  const unlocked = elements.filter((e) => !e.locked);
  if (unlocked.length < 3) return [];

  const withBounds = unlocked.map((el) => ({el, b: getElementBounds(el)}));
  if (axis === 'horizontal') {
    withBounds.sort((a, b) => a.b.x - b.b.x);
    const first = withBounds[0];
    const last = withBounds[withBounds.length - 1];
    const totalSpan = last.b.x + last.b.width - first.b.x;
    const totalElemWidth = withBounds.reduce((acc, item) => acc + item.b.width, 0);
    const gap = (totalSpan - totalElemWidth) / (withBounds.length - 1);

    let cursor = first.b.x + first.b.width + gap;
    const patches: Array<{id: string; patch: {x?: number}}> = [];
    for (let i = 1; i < withBounds.length - 1; i += 1) {
      const {el, b} = withBounds[i];
      const offsetX = el.x - b.x;
      patches.push({id: el.id, patch: {x: Math.round(cursor + offsetX)}});
      cursor += b.width + gap;
    }
    return patches;
  }

  withBounds.sort((a, b) => a.b.y - b.b.y);
  const first = withBounds[0];
  const last = withBounds[withBounds.length - 1];
  const totalSpan = last.b.y + last.b.height - first.b.y;
  const totalElemHeight = withBounds.reduce((acc, item) => acc + item.b.height, 0);
  const gap = (totalSpan - totalElemHeight) / (withBounds.length - 1);

  let cursor = first.b.y + first.b.height + gap;
  const patches: Array<{id: string; patch: {y?: number}}> = [];
  for (let i = 1; i < withBounds.length - 1; i += 1) {
    const {el, b} = withBounds[i];
    const offsetY = el.y - b.y;
    patches.push({id: el.id, patch: {y: Math.round(cursor + offsetY)}});
    cursor += b.height + gap;
  }
  return patches;
}

export function matchElementSize(
  elements: SlideElement[],
  mode: 'width' | 'height' | 'both',
): Array<{id: string; patch: {width?: number; height?: number}}> {
  if (elements.length < 2) return [];
  const ref = elements[0];
  const patches: Array<{id: string; patch: {width?: number; height?: number}}> = [];
  for (let i = 1; i < elements.length; i += 1) {
    const el = elements[i];
    if (el.locked) continue;
    const patch: {width?: number; height?: number} = {};
    if (mode === 'width' || mode === 'both') patch.width = ref.width;
    if (mode === 'height' || mode === 'both') patch.height = ref.height;
    patches.push({id: el.id, patch});
  }
  return patches;
}

export function reorderElementIds(
  allIds: string[],
  selectedIds: string[],
  direction: 'front' | 'back' | 'forward' | 'backward',
): string[] {
  if (allIds.length <= 1 || selectedIds.length === 0) return allIds;
  const selSet = new Set(selectedIds);
  const next = [...allIds];

  if (direction === 'front') {
    const staying = next.filter((id) => !selSet.has(id));
    const moving = next.filter((id) => selSet.has(id));
    return [...staying, ...moving];
  }
  if (direction === 'back') {
    const moving = next.filter((id) => selSet.has(id));
    const staying = next.filter((id) => !selSet.has(id));
    return [...moving, ...staying];
  }
  if (direction === 'forward') {
    for (let i = next.length - 2; i >= 0; i -= 1) {
      if (selSet.has(next[i]) && !selSet.has(next[i + 1])) {
        const tmp = next[i];
        next[i] = next[i + 1];
        next[i + 1] = tmp;
      }
    }
    return next;
  }
  // backward
  for (let i = 1; i < next.length; i += 1) {
    if (selSet.has(next[i]) && !selSet.has(next[i - 1])) {
      const tmp = next[i];
      next[i] = next[i - 1];
      next[i - 1] = tmp;
    }
  }
  return next;
}

export function nudgeElements(
  elements: SlideElement[],
  dx: number,
  dy: number,
): Array<{id: string; patch: {x: number; y: number}}> {
  return elements
    .filter((el) => !el.locked)
    .map((el) => ({
      id: el.id,
      patch: {
        x: Math.round(el.x + dx),
        y: Math.round(el.y + dy),
      },
    }));
}

export function extractFormatStyle(el: SlideElement): SlidesFormatStyle {
  if (el.type === 'text') {
    return {
      sourceType: 'text',
      opacity: el.opacity,
      shadow: el.shadow ? {...el.shadow} : undefined,
      fontFamily: el.fontFamily,
      fontSize: el.fontSize,
      bold: el.bold,
      italic: el.italic,
      underline: el.underline,
      strikethrough: el.strikethrough,
      highlight: el.highlight,
      superscript: el.superscript,
      subscript: el.subscript,
      align: el.align,
      verticalAlign: el.verticalAlign,
      letterSpacing: el.letterSpacing,
      textTransform: el.textTransform,
      color: el.color,
      fill: el.fill,
      borderColor: el.borderColor,
      borderWidth: el.borderWidth,
      cornerRadius: el.cornerRadius,
      lineHeight: el.lineHeight,
      spaceBefore: el.spaceBefore,
      spaceAfter: el.spaceAfter,
      dir: el.dir,
      columns: el.columns,
      autoFitMode: el.autoFitMode,
    };
  }
  if (el.type === 'shape') {
    return {
      sourceType: 'shape',
      opacity: el.opacity,
      shadow: el.shadow ? {...el.shadow} : undefined,
      fill: el.fill,
      gradientFill: el.gradientFill ? {...el.gradientFill} : undefined,
      stroke: el.stroke,
      strokeWidth: el.strokeWidth,
      dashStyle: el.dashStyle,
      cornerRadius: el.cornerRadius,
      labelColor: el.labelColor,
      labelFontSize: el.labelFontSize,
      labelBold: el.labelBold,
    };
  }
  if (el.type === 'image') {
    return {
      sourceType: 'image',
      opacity: el.opacity,
      shadow: el.shadow ? {...el.shadow} : undefined,
      cornerRadius: el.cornerRadius,
      maskShape: el.maskShape,
      objectFit: el.objectFit,
      borderColor: el.borderColor,
      borderWidth: el.borderWidth,
      filters: el.filters ? {...el.filters} : undefined,
    };
  }
  return {
    sourceType: el.type,
    opacity: el.opacity,
    shadow: el.shadow ? {...el.shadow} : undefined,
  };
}

export function buildFormatStylePatch(
  target: SlideElement,
  style: SlidesFormatStyle,
): Record<string, unknown> | null {
  if (target.locked) return null;
  const patch: Record<string, unknown> = {};
  if (style.opacity !== undefined) patch.opacity = style.opacity;
  if (style.shadow !== undefined) patch.shadow = {...style.shadow};

  if (target.type === 'text' && style.sourceType === 'text') {
    if (style.fontFamily !== undefined) patch.fontFamily = style.fontFamily;
    if (style.fontSize !== undefined) patch.fontSize = style.fontSize;
    if (style.bold !== undefined) patch.bold = style.bold;
    if (style.italic !== undefined) patch.italic = style.italic;
    if (style.underline !== undefined) patch.underline = style.underline;
    if (style.strikethrough !== undefined) patch.strikethrough = style.strikethrough;
    if (style.highlight !== undefined) patch.highlight = style.highlight;
    if (style.superscript !== undefined) patch.superscript = style.superscript;
    if (style.subscript !== undefined) patch.subscript = style.subscript;
    if (style.align !== undefined) patch.align = style.align;
    if (style.verticalAlign !== undefined) patch.verticalAlign = style.verticalAlign;
    if (style.letterSpacing !== undefined) patch.letterSpacing = style.letterSpacing;
    if (style.textTransform !== undefined) patch.textTransform = style.textTransform;
    if (style.color !== undefined) patch.color = style.color;
    if (style.fill !== undefined) patch.fill = style.fill;
    if (style.borderColor !== undefined) patch.borderColor = style.borderColor;
    if (style.borderWidth !== undefined) patch.borderWidth = style.borderWidth;
    if (style.cornerRadius !== undefined) patch.cornerRadius = style.cornerRadius;
    if (style.lineHeight !== undefined) patch.lineHeight = style.lineHeight;
    if (style.spaceBefore !== undefined) patch.spaceBefore = style.spaceBefore;
    if (style.spaceAfter !== undefined) patch.spaceAfter = style.spaceAfter;
    if (style.dir !== undefined) patch.dir = style.dir;
    if (style.columns !== undefined) patch.columns = style.columns;
    if (style.autoFitMode !== undefined) patch.autoFitMode = style.autoFitMode;
  } else if (target.type === 'shape' && style.sourceType === 'shape') {
    if (style.fill !== undefined) patch.fill = style.fill;
    patch.gradientFill = style.gradientFill ? {...style.gradientFill} : undefined;
    if (style.stroke !== undefined) patch.stroke = style.stroke;
    if (style.strokeWidth !== undefined) patch.strokeWidth = style.strokeWidth;
    if (style.dashStyle !== undefined) patch.dashStyle = style.dashStyle;
    if (style.cornerRadius !== undefined) patch.cornerRadius = style.cornerRadius;
    if (style.labelColor !== undefined) patch.labelColor = style.labelColor;
    if (style.labelFontSize !== undefined) patch.labelFontSize = style.labelFontSize;
    if (style.labelBold !== undefined) patch.labelBold = style.labelBold;
  } else if (target.type === 'image') {
    if (style.cornerRadius !== undefined) patch.cornerRadius = style.cornerRadius;
    if (style.maskShape !== undefined) patch.maskShape = style.maskShape;
    if (style.objectFit !== undefined) patch.objectFit = style.objectFit;
    if (style.borderColor !== undefined) patch.borderColor = style.borderColor;
    if (style.borderWidth !== undefined) patch.borderWidth = style.borderWidth;
    if (style.filters !== undefined) patch.filters = {...style.filters};
  }

  return Object.keys(patch).length > 0 ? patch : null;
}
