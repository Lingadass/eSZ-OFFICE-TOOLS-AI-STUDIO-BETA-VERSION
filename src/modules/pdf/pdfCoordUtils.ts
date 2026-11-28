import type {
  PdfMeasureScale,
  PdfNormalizedBox,
  PdfPoint,
  PdfQuad,
} from './pdfTypes';
import {normalizeRotation} from './pdfViewerUtils';

export interface PdfPagePtPoint {
  x: number; // PDF user-space points (origin bottom-left of unrotated MediaBox)
  y: number;
}

export interface SnapGuide {
  orientation: 'vertical' | 'horizontal';
  position: number; // Normalized 0..1
  kind: 'edge' | 'margin' | 'center' | 'object';
}

export interface SnapResult {
  x: number;
  y: number;
  guides: SnapGuide[];
}

/**
 * Scales raw PDF page dimensions by the ISO 32000 `/UserUnit` factor (default 1.0 = 1/72 inch).
 */
export function scalePageSizeByUserUnit(
  widthPt: number,
  heightPt: number,
  userUnit = 1,
): {width: number; height: number; userUnit: number} {
  const safeUnit = Number.isFinite(userUnit) && userUnit > 0 ? userUnit : 1;
  return {
    width: Math.max(1, Math.abs(widthPt) * safeUnit),
    height: Math.max(1, Math.abs(heightPt) * safeUnit),
    userUnit: safeUnit,
  };
}

/**
 * Converts a normalized display-space point (0..1 top-down in the rotated viewport)
 * into unrotated PDF page user-space coordinates (points, origin bottom-left of effective CropBox/MediaBox).
 * Handles page rotation 0 / 90 / 180 / 270 and non-zero/negative MediaBox/CropBox origins accurately.
 */
export function displayPointToPdfPagePoint(
  pt: PdfPoint,
  pageWidthPt: number,
  pageHeightPt: number,
  rotationDeg = 0,
  originX = 0,
  originY = 0,
): PdfPagePtPoint {
  const rot = normalizeRotation(rotationDeg);
  const u = pt.x; // 0 (left) -> 1 (right) in displayed viewport
  const v = pt.y; // 0 (top)  -> 1 (bottom) in displayed viewport

  if (rot === 90) {
    // 90° CW: display left->right maps to unrotated bottom->top (y), display top->bottom maps to unrotated left->right (x)
    return {
      x: originX + v * pageWidthPt,
      y: originY + u * pageHeightPt,
    };
  }
  if (rot === 180) {
    return {
      x: originX + (1 - u) * pageWidthPt,
      y: originY + v * pageHeightPt,
    };
  }
  if (rot === 270) {
    // 270° CW (90° CCW): display left->right maps to unrotated top->bottom, display top->bottom maps to unrotated right->left
    return {
      x: originX + (1 - v) * pageWidthPt,
      y: originY + (1 - u) * pageHeightPt,
    };
  }
  // 0°: standard top-down -> bottom-up flip
  return {
    x: originX + u * pageWidthPt,
    y: originY + (1 - v) * pageHeightPt,
  };
}

/**
 * Inverse transform: converts an unrotated PDF page user-space point (points, bottom-left origin)
 * into a normalized display-space point (0..1 top-down) for a page with rotationDeg (0/90/180/270)
 * and optional non-zero/negative MediaBox/CropBox origin.
 */
export function pdfPagePointToDisplayPoint(
  pdfPt: PdfPagePtPoint,
  pageWidthPt: number,
  pageHeightPt: number,
  rotationDeg = 0,
  originX = 0,
  originY = 0,
): PdfPoint {
  const safeW = Math.max(1, pageWidthPt);
  const safeH = Math.max(1, pageHeightPt);
  const nx = (pdfPt.x - originX) / safeW;
  const ny = (pdfPt.y - originY) / safeH;
  const rot = normalizeRotation(rotationDeg);

  if (rot === 90) {
    return {x: ny, y: nx};
  }
  if (rot === 180) {
    return {x: 1 - nx, y: ny};
  }
  if (rot === 270) {
    return {x: 1 - ny, y: 1 - nx};
  }
  return {x: nx, y: 1 - ny};
}

/**
 * Converts a normalized display-space bounding box into a PDF [x1, y1, x2, y2] rect (bottom-left to top-right).
 */
export function displayRectToPdfRect(
  box: PdfNormalizedBox,
  pageWidthPt: number,
  pageHeightPt: number,
  rotationDeg = 0,
  originX = 0,
  originY = 0,
): [number, number, number, number] {
  const corners = [
    displayPointToPdfPagePoint({x: box.x, y: box.y}, pageWidthPt, pageHeightPt, rotationDeg, originX, originY),
    displayPointToPdfPagePoint({x: box.x + box.width, y: box.y}, pageWidthPt, pageHeightPt, rotationDeg, originX, originY),
    displayPointToPdfPagePoint({x: box.x, y: box.y + box.height}, pageWidthPt, pageHeightPt, rotationDeg, originX, originY),
    displayPointToPdfPagePoint({x: box.x + box.width, y: box.y + box.height}, pageWidthPt, pageHeightPt, rotationDeg, originX, originY),
  ];
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/**
 * Converts a PDF [x1, y1, x2, y2] rect into a normalized top-down display-space bounding box.
 */
export function pdfRectToDisplayRect(
  pdfRect: readonly number[],
  pageWidthPt: number,
  pageHeightPt: number,
  rotationDeg = 0,
  originX = 0,
  originY = 0,
): PdfNormalizedBox {
  const [x1, y1, x2, y2] = pdfRect;
  const corners = [
    pdfPagePointToDisplayPoint({x: x1, y: y1}, pageWidthPt, pageHeightPt, rotationDeg, originX, originY),
    pdfPagePointToDisplayPoint({x: x2, y: y1}, pageWidthPt, pageHeightPt, rotationDeg, originX, originY),
    pdfPagePointToDisplayPoint({x: x1, y: y2}, pageWidthPt, pageHeightPt, rotationDeg, originX, originY),
    pdfPagePointToDisplayPoint({x: x2, y: y2}, pageWidthPt, pageHeightPt, rotationDeg, originX, originY),
  ];
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);
  return {
    x: minX,
    y: minY,
    width: Math.max(0.002, maxX - minX),
    height: Math.max(0.002, maxY - minY),
  };
}

/**
 * Converts normalized display-space quads [TL, TR, BL, BR] into flat PDF /QuadPoints numbers.
 * ISO 32000-1 specifies QuadPoints order as [TL, TR, BL, BR] in page space.
 */
export function displayQuadsToPdfQuadPoints(
  quads: PdfQuad[],
  pageWidthPt: number,
  pageHeightPt: number,
  rotationDeg = 0,
  originX = 0,
  originY = 0,
): number[] {
  const out: number[] = [];
  for (const q of quads) {
    const tl = displayPointToPdfPagePoint({x: q[0], y: q[1]}, pageWidthPt, pageHeightPt, rotationDeg, originX, originY);
    const tr = displayPointToPdfPagePoint({x: q[2], y: q[3]}, pageWidthPt, pageHeightPt, rotationDeg, originX, originY);
    const bl = displayPointToPdfPagePoint({x: q[4], y: q[5]}, pageWidthPt, pageHeightPt, rotationDeg, originX, originY);
    const br = displayPointToPdfPagePoint({x: q[6], y: q[7]}, pageWidthPt, pageHeightPt, rotationDeg, originX, originY);
    out.push(tl.x, tl.y, tr.x, tr.y, bl.x, bl.y, br.x, br.y);
  }
  return out;
}

/**
 * Converts flat PDF /QuadPoints array (multiples of 8) into normalized display-space PdfQuad[].
 */
export function pdfQuadPointsToDisplayQuads(
  quadPoints: readonly number[],
  pageWidthPt: number,
  pageHeightPt: number,
  rotationDeg = 0,
  originX = 0,
  originY = 0,
): PdfQuad[] {
  const quads: PdfQuad[] = [];
  for (let i = 0; i + 7 < quadPoints.length; i += 8) {
    const p1 = pdfPagePointToDisplayPoint({x: quadPoints[i], y: quadPoints[i + 1]}, pageWidthPt, pageHeightPt, rotationDeg, originX, originY);
    const p2 = pdfPagePointToDisplayPoint({x: quadPoints[i + 2], y: quadPoints[i + 3]}, pageWidthPt, pageHeightPt, rotationDeg, originX, originY);
    const p3 = pdfPagePointToDisplayPoint({x: quadPoints[i + 4], y: quadPoints[i + 5]}, pageWidthPt, pageHeightPt, rotationDeg, originX, originY);
    const p4 = pdfPagePointToDisplayPoint({x: quadPoints[i + 6], y: quadPoints[i + 7]}, pageWidthPt, pageHeightPt, rotationDeg, originX, originY);
    const xs = [p1.x, p2.x, p3.x, p4.x];
    const ys = [p1.y, p2.y, p3.y, p4.y];
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    quads.push([minX, minY, maxX, minY, minX, maxY, maxX, maxY]);
  }
  return quads;
}

/**
 * Computes the bounding box of a list of normalized PdfQuads.
 */
export function computeQuadsBoundingBox(quads: PdfQuad[]): PdfNormalizedBox {
  if (quads.length === 0) return {x: 0, y: 0, width: 0.02, height: 0.02};
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const q of quads) {
    for (let i = 0; i < 8; i += 2) {
      minX = Math.min(minX, q[i]);
      maxX = Math.max(maxX, q[i]);
      minY = Math.min(minY, q[i + 1]);
      maxY = Math.max(maxY, q[i + 1]);
    }
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(0.004, maxX - minX),
    height: Math.max(0.004, maxY - minY),
  };
}

/**
 * Extracts normalized display-space QuadPoints across lines/columns from a live browser DOM Selection
 * inside a pdf.js .textLayer container.
 */
export function domSelectionToNormalizedQuads(
  selection: Selection | null,
  pageSheetElement: HTMLElement | null,
): {quads: PdfQuad[]; bbox: PdfNormalizedBox; text: string} | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0 || !pageSheetElement) {
    return null;
  }
  const text = selection.toString().trim();
  if (!text) return null;

  const pageRect = pageSheetElement.getBoundingClientRect();
  if (pageRect.width <= 0 || pageRect.height <= 0) return null;

  const rawRects: Array<{left: number; top: number; right: number; bottom: number}> = [];
  for (let rIdx = 0; rIdx < selection.rangeCount; rIdx++) {
    const range = selection.getRangeAt(rIdx);
    const common = range.commonAncestorContainer;
    if (!pageSheetElement.contains(common)) continue;
    const clientRects = Array.from(range.getClientRects());
    for (const r of clientRects) {
      if (r.width < 1 || r.height < 1) continue;
      // Clip to page bounds
      const left = Math.max(pageRect.left, r.left);
      const right = Math.min(pageRect.right, r.right);
      const top = Math.max(pageRect.top, r.top);
      const bottom = Math.min(pageRect.bottom, r.bottom);
      if (right - left < 1 || bottom - top < 1) continue;
      rawRects.push({left, top, right, bottom});
    }
  }

  if (rawRects.length === 0) return null;

  // Merge adjacent rects on the same visual line to produce clean, minimal QuadPoints
  rawRects.sort((a, b) => (Math.abs(a.top - b.top) < 4 ? a.left - b.left : a.top - b.top));
  const merged: typeof rawRects = [];
  for (const r of rawRects) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.top - r.top) <= Math.max(4, (prev.bottom - prev.top) * 0.45) &&
      Math.abs(prev.bottom - r.bottom) <= Math.max(4, (prev.bottom - prev.top) * 0.45) &&
      r.left <= prev.right + Math.max(10, (prev.bottom - prev.top) * 0.9)
    ) {
      prev.left = Math.min(prev.left, r.left);
      prev.right = Math.max(prev.right, r.right);
      prev.top = Math.min(prev.top, r.top);
      prev.bottom = Math.max(prev.bottom, r.bottom);
    } else {
      merged.push({...r});
    }
  }

  const quads: PdfQuad[] = merged.map((r) => {
    const x1 = (r.left - pageRect.left) / pageRect.width;
    const x2 = (r.right - pageRect.left) / pageRect.width;
    const y1 = (r.top - pageRect.top) / pageRect.height;
    const y2 = (r.bottom - pageRect.top) / pageRect.height;
    return [x1, y1, x2, y1, x1, y2, x2, y2];
  });

  return {
    quads,
    bbox: computeQuadsBoundingBox(quads),
    text,
  };
}

/**
 * Computes snapping for a moving object against page edges, page margins (6%/94%),
 * page center (50%), and other objects' edges & centers.
 */
export function computeSnapPosition(
  moving: PdfNormalizedBox,
  otherBoxes: PdfNormalizedBox[],
  threshold = 0.012,
): SnapResult {
  const xTargets: Array<{pos: number; kind: SnapGuide['kind']}> = [
    {pos: 0, kind: 'edge'},
    {pos: 0.06, kind: 'margin'},
    {pos: 0.5, kind: 'center'},
    {pos: 0.94, kind: 'margin'},
    {pos: 1, kind: 'edge'},
  ];
  const yTargets: Array<{pos: number; kind: SnapGuide['kind']}> = [
    {pos: 0, kind: 'edge'},
    {pos: 0.06, kind: 'margin'},
    {pos: 0.5, kind: 'center'},
    {pos: 0.94, kind: 'margin'},
    {pos: 1, kind: 'edge'},
  ];

  for (const o of otherBoxes) {
    xTargets.push(
      {pos: o.x, kind: 'object'},
      {pos: o.x + o.width / 2, kind: 'object'},
      {pos: o.x + o.width, kind: 'object'},
    );
    yTargets.push(
      {pos: o.y, kind: 'object'},
      {pos: o.y + o.height / 2, kind: 'object'},
      {pos: o.y + o.height, kind: 'object'},
    );
  }

  let bestDx = 0;
  let bestXDist = threshold;
  let xGuide: SnapGuide | null = null;

  const movingXs = [
    {val: moving.x, offset: 0},
    {val: moving.x + moving.width / 2, offset: moving.width / 2},
    {val: moving.x + moving.width, offset: moving.width},
  ];
  for (const mx of movingXs) {
    for (const target of xTargets) {
      const dist = Math.abs(mx.val - target.pos);
      if (dist < bestXDist) {
        bestXDist = dist;
        bestDx = target.pos - mx.val;
        xGuide = {orientation: 'vertical', position: target.pos, kind: target.kind};
      }
    }
  }

  let bestDy = 0;
  let bestYDist = threshold;
  let yGuide: SnapGuide | null = null;

  const movingYs = [
    {val: moving.y, offset: 0},
    {val: moving.y + moving.height / 2, offset: moving.height / 2},
    {val: moving.y + moving.height, offset: moving.height},
  ];
  for (const my of movingYs) {
    for (const target of yTargets) {
      const dist = Math.abs(my.val - target.pos);
      if (dist < bestYDist) {
        bestYDist = dist;
        bestDy = target.pos - my.val;
        yGuide = {orientation: 'horizontal', position: target.pos, kind: target.kind};
      }
    }
  }

  const guides: SnapGuide[] = [];
  if (xGuide) guides.push(xGuide);
  if (yGuide) guides.push(yGuide);

  return {
    x: moving.x + bestDx,
    y: moving.y + bestDy,
    guides,
  };
}

/**
 * Constrains a drag endpoint when holding Shift:
 * - 'square': forces equal pixel width & height using page aspect ratio
 * - 'angle45': snaps line/arrow direction to nearest 45-degree increment
 */
export function constrainPointWithShift(
  start: PdfPoint,
  current: PdfPoint,
  mode: 'square' | 'angle45',
  aspectRatio = 595 / 842,
): PdfPoint {
  const dxPx = (current.x - start.x) * aspectRatio;
  const dyPx = current.y - start.y;

  if (mode === 'square') {
    const side = Math.max(Math.abs(dxPx), Math.abs(dyPx));
    const sx = dxPx >= 0 ? 1 : -1;
    const sy = dyPx >= 0 ? 1 : -1;
    return {
      x: Math.min(1, Math.max(0, start.x + (sx * side) / Math.max(0.1, aspectRatio))),
      y: Math.min(1, Math.max(0, start.y + sy * side)),
    };
  }

  // angle45
  const dist = Math.hypot(dxPx, dyPx);
  if (dist < 1e-5) return current;
  const angle = Math.atan2(dyPx, dxPx);
  const snapped = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
  return {
    x: Math.min(1, Math.max(0, start.x + (Math.cos(snapped) * dist) / Math.max(0.1, aspectRatio))),
    y: Math.min(1, Math.max(0, start.y + Math.sin(snapped) * dist)),
  };
}

/**
 * Smooths freehand ink points using iterative Chaikin corner-cutting while preserving pressure.
 * smoothing: 0..100 (0 = raw, 40 = light, 80 = silky smooth).
 */
export function smoothFreehandPoints(points: PdfPoint[], smoothing = 45): PdfPoint[] {
  if (points.length < 3 || smoothing <= 5) return points;

  // First thin near-duplicate points
  const filtered: PdfPoint[] = [points[0]];
  const minDist = 0.0015 + (smoothing / 100) * 0.004;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = filtered[filtered.length - 1];
    if (Math.hypot(points[i].x - prev.x, points[i].y - prev.y) >= minDist) {
      filtered.push(points[i]);
    }
  }
  filtered.push(points[points.length - 1]);
  if (filtered.length < 3) return filtered;

  const iterations = smoothing >= 65 ? 2 : 1;
  let curr = filtered;
  for (let iter = 0; iter < iterations; iter++) {
    const next: PdfPoint[] = [curr[0]];
    for (let i = 0; i < curr.length - 1; i++) {
      const a = curr[i];
      const b = curr[i + 1];
      const pA = a.pressure ?? 0.5;
      const pB = b.pressure ?? 0.5;
      next.push({
        x: 0.75 * a.x + 0.25 * b.x,
        y: 0.75 * a.y + 0.25 * b.y,
        pressure: 0.75 * pA + 0.25 * pB,
      });
      next.push({
        x: 0.25 * a.x + 0.75 * b.x,
        y: 0.25 * a.y + 0.75 * b.y,
        pressure: 0.25 * pA + 0.75 * pB,
      });
    }
    next.push(curr[curr.length - 1]);
    curr = next;
  }
  return curr;
}

/**
 * Generates an SVG path string for a scalloped revision Cloud shape around a rectangle (x, y, w, h).
 */
export function buildCloudSvgPath(x: number, y: number, w: number, h: number): string {
  const safeW = Math.max(12, w);
  const safeH = Math.max(12, h);
  const bumpSize = Math.max(12, Math.min(24, Math.min(safeW, safeH) / 3));

  const cols = Math.max(2, Math.round(safeW / bumpSize));
  const rows = Math.max(2, Math.round(safeH / bumpSize));
  const dx = safeW / cols;
  const dy = safeH / rows;
  const rX = dx * 0.58;
  const rY = dy * 0.58;

  const parts: string[] = [`M ${x.toFixed(2)} ${y.toFixed(2)}`];

  // Top edge left -> right
  for (let i = 0; i < cols; i++) {
    const nx = x + (i + 1) * dx;
    parts.push(`A ${rX.toFixed(2)} ${rX.toFixed(2)} 0 0 1 ${nx.toFixed(2)} ${y.toFixed(2)}`);
  }
  // Right edge top -> bottom
  for (let i = 0; i < rows; i++) {
    const ny = y + (i + 1) * dy;
    parts.push(`A ${rY.toFixed(2)} ${rY.toFixed(2)} 0 0 1 ${(x + safeW).toFixed(2)} ${ny.toFixed(2)}`);
  }
  // Bottom edge right -> left
  for (let i = cols - 1; i >= 0; i--) {
    const nx = x + i * dx;
    parts.push(`A ${rX.toFixed(2)} ${rX.toFixed(2)} 0 0 1 ${nx.toFixed(2)} ${(y + safeH).toFixed(2)}`);
  }
  // Left edge bottom -> top
  for (let i = rows - 1; i >= 0; i--) {
    const ny = y + i * dy;
    parts.push(`A ${rY.toFixed(2)} ${rY.toFixed(2)} 0 0 1 ${x.toFixed(2)} ${ny.toFixed(2)}`);
  }
  parts.push('Z');
  return parts.join(' ');
}

/**
 * Generates an SVG wavy squiggly underline path across [x1..x2] at vertical position y.
 */
export function buildSquigglySvgPath(x1: number, x2: number, y: number, amplitude = 2, period = 6): string {
  const startX = Math.min(x1, x2);
  const endX = Math.max(x1, x2);
  if (endX - startX < 2) return `M ${startX} ${y} L ${endX} ${y}`;
  const half = Math.max(2, period / 2);
  const parts: string[] = [`M ${startX.toFixed(2)} ${y.toFixed(2)}`];
  let cx = startX;
  let sign = -1;
  while (cx < endX) {
    const nx = Math.min(endX, cx + half);
    const mx = (cx + nx) / 2;
    parts.push(`Q ${mx.toFixed(2)} ${(y + sign * amplitude).toFixed(2)} ${nx.toFixed(2)} ${y.toFixed(2)}`);
    cx = nx;
    sign *= -1;
  }
  return parts.join(' ');
}

/**
 * Distance & Area measurement utilities using calibrated points-per-unit scale.
 * Default PDF scale: 72 pt = 1 in = 25.4 mm = 2.54 cm.
 */
export function getDefaultPointsPerUnit(unit: PdfMeasureScale['unit']): number {
  if (unit === 'in') return 72;
  if (unit === 'cm') return 72 / 2.54;
  if (unit === 'mm') return 72 / 25.4;
  return 1; // pt
}

export function computeDistanceMeasurement(
  p1: PdfPoint,
  p2: PdfPoint,
  pageWidthPt: number,
  pageHeightPt: number,
  scale: PdfMeasureScale = {pointsPerUnit: 72 / 25.4, unit: 'mm'},
  userUnit = 1,
): {value: number; formatted: string} {
  const scaled = scalePageSizeByUserUnit(pageWidthPt, pageHeightPt, userUnit);
  const dxPt = (p2.x - p1.x) * scaled.width;
  const dyPt = (p2.y - p1.y) * scaled.height;
  const distPt = Math.hypot(dxPt, dyPt);
  const ppu = Math.max(1e-4, scale.pointsPerUnit);
  const value = distPt / ppu;
  return {
    value,
    formatted: `${value.toFixed(1)} ${scale.unit}`,
  };
}

export function computePolygonAreaPerimeter(
  points: PdfPoint[],
  pageWidthPt: number,
  pageHeightPt: number,
  scale: PdfMeasureScale = {pointsPerUnit: 72 / 25.4, unit: 'mm'},
  userUnit = 1,
): {area: number; perimeter: number; formatted: string} {
  if (points.length < 3) {
    return {area: 0, perimeter: 0, formatted: `0.0 ${scale.unit}²`};
  }
  const scaled = scalePageSizeByUserUnit(pageWidthPt, pageHeightPt, userUnit);
  const ppu = Math.max(1e-4, scale.pointsPerUnit);
  const pts = points.map((p) => ({
    x: (p.x * scaled.width) / ppu,
    y: (p.y * scaled.height) / ppu,
  }));

  let twiceArea = 0;
  let perimeter = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    twiceArea += a.x * b.y - b.x * a.y;
    perimeter += Math.hypot(b.x - a.x, b.y - a.y);
  }
  const area = Math.abs(twiceArea) / 2;
  return {
    area,
    perimeter,
    formatted: `${area.toFixed(1)} ${scale.unit}² · P ${perimeter.toFixed(1)} ${scale.unit}`,
  };
}

/**
 * Hit-test distance from a normalized point to a polyline (for stroke-level eraser).
 */
export function distancePointToPolyline(pt: PdfPoint, poly: PdfPoint[]): number {
  if (poly.length === 0) return Infinity;
  if (poly.length === 1) return Math.hypot(pt.x - poly[0].x, pt.y - poly[0].y);
  let minD = Infinity;
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i - 1];
    const b = poly[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-10 ? Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq)) : 0;
    const projX = a.x + t * dx;
    const projY = a.y + t * dy;
    minD = Math.min(minD, Math.hypot(pt.x - projX, pt.y - projY));
  }
  return minD;
}
