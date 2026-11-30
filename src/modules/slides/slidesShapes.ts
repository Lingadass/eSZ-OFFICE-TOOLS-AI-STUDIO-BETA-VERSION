import type {
  ElementShadow,
  ImageCropRect,
  ImageFilters,
  ImageMaskShape,
  ImageObjectFit,
  LinearGradientSpec,
  ShapeKind,
  SlideTheme,
  StrokeDashStyle,
  TextTransformKind,
} from './slidesTypes';

export type ShapeCategory = 'basic' | 'arrows' | 'callouts' | 'lines';

export interface ShapeCatalogEntry {
  kind: ShapeKind;
  label: string;
  category: ShapeCategory;
  defaultWidth: number;
  defaultHeight: number;
  supportsLabel: boolean;
  isLineLike: boolean;
}

export const SHAPE_CATALOG: readonly ShapeCatalogEntry[] = [
  // Basic
  {kind: 'rect', label: 'Rectangle', category: 'basic', defaultWidth: 220, defaultHeight: 130, supportsLabel: true, isLineLike: false},
  {kind: 'rounded-rect', label: 'Rounded Box', category: 'basic', defaultWidth: 220, defaultHeight: 130, supportsLabel: true, isLineLike: false},
  {kind: 'ellipse', label: 'Oval / Circle', category: 'basic', defaultWidth: 160, defaultHeight: 160, supportsLabel: true, isLineLike: false},
  {kind: 'triangle', label: 'Triangle', category: 'basic', defaultWidth: 180, defaultHeight: 150, supportsLabel: true, isLineLike: false},
  {kind: 'diamond', label: 'Diamond', category: 'basic', defaultWidth: 160, defaultHeight: 160, supportsLabel: true, isLineLike: false},
  {kind: 'pentagon', label: 'Pentagon', category: 'basic', defaultWidth: 170, defaultHeight: 160, supportsLabel: true, isLineLike: false},
  {kind: 'hexagon', label: 'Hexagon', category: 'basic', defaultWidth: 180, defaultHeight: 155, supportsLabel: true, isLineLike: false},
  {kind: 'plus', label: 'Plus / Cross', category: 'basic', defaultWidth: 140, defaultHeight: 140, supportsLabel: true, isLineLike: false},
  // Arrows
  {kind: 'arrow-right', label: 'Right Arrow', category: 'arrows', defaultWidth: 220, defaultHeight: 90, supportsLabel: true, isLineLike: false},
  {kind: 'arrow-left', label: 'Left Arrow', category: 'arrows', defaultWidth: 220, defaultHeight: 90, supportsLabel: true, isLineLike: false},
  {kind: 'arrow-up', label: 'Up Arrow', category: 'arrows', defaultWidth: 96, defaultHeight: 180, supportsLabel: true, isLineLike: false},
  {kind: 'arrow-down', label: 'Down Arrow', category: 'arrows', defaultWidth: 96, defaultHeight: 180, supportsLabel: true, isLineLike: false},
  {kind: 'double-arrow', label: 'Double Arrow', category: 'arrows', defaultWidth: 240, defaultHeight: 90, supportsLabel: true, isLineLike: false},
  // Callouts & Stars
  {kind: 'star', label: '5-Point Star', category: 'callouts', defaultWidth: 170, defaultHeight: 170, supportsLabel: true, isLineLike: false},
  {kind: 'callout', label: 'Speech Callout', category: 'callouts', defaultWidth: 240, defaultHeight: 140, supportsLabel: true, isLineLike: false},
  // Lines & Connectors
  {kind: 'line', label: 'Straight Line', category: 'lines', defaultWidth: 280, defaultHeight: 16, supportsLabel: false, isLineLike: true},
  {kind: 'curved-line', label: 'Curved Connector', category: 'lines', defaultWidth: 260, defaultHeight: 90, supportsLabel: false, isLineLike: true},
];

export const ALL_SHAPE_KINDS: readonly ShapeKind[] = SHAPE_CATALOG.map((s) => s.kind);

export function getShapeCatalogEntry(kind: ShapeKind): ShapeCatalogEntry {
  return SHAPE_CATALOG.find((s) => s.kind === kind) ?? SHAPE_CATALOG[0];
}

export function isLineLikeShape(kind: ShapeKind): boolean {
  return kind === 'line' || kind === 'curved-line';
}

/**
 * Generates normalized polygon vertices in `[x0, y0, x1, y1, ...]` pixel space
 * for polygon-based shapes so Konva, SVG, and PDF render identical geometry.
 */
export function getShapePolygonPoints(kind: ShapeKind, w: number, h: number): number[] | null {
  const safeW = Math.max(8, w);
  const safeH = Math.max(8, h);

  switch (kind) {
    case 'triangle':
      return [safeW / 2, 2, safeW - 2, safeH - 2, 2, safeH - 2];

    case 'diamond':
      return [safeW / 2, 2, safeW - 2, safeH / 2, safeW / 2, safeH - 2, 2, safeH / 2];

    case 'pentagon': {
      const pts: number[] = [];
      const cx = safeW / 2;
      const cy = safeH * 0.53;
      const rx = safeW * 0.48;
      const ry = safeH * 0.47;
      for (let i = 0; i < 5; i += 1) {
        const angle = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
        pts.push(
          Number((cx + rx * Math.cos(angle)).toFixed(2)),
          Number((cy + ry * Math.sin(angle)).toFixed(2)),
        );
      }
      return pts;
    }

    case 'hexagon':
      return [
        safeW * 0.25, 2,
        safeW * 0.75, 2,
        safeW - 2, safeH / 2,
        safeW * 0.75, safeH - 2,
        safeW * 0.25, safeH - 2,
        2, safeH / 2,
      ];

    case 'star': {
      const pts: number[] = [];
      const cx = safeW / 2;
      const cy = safeH * 0.52;
      const outerRx = safeW * 0.48;
      const outerRy = safeH * 0.48;
      const innerRx = safeW * 0.2;
      const innerRy = safeH * 0.2;
      for (let i = 0; i < 10; i += 1) {
        const angle = -Math.PI / 2 + (i * Math.PI) / 5;
        const rx = i % 2 === 0 ? outerRx : innerRx;
        const ry = i % 2 === 0 ? outerRy : innerRy;
        pts.push(
          Number((cx + rx * Math.cos(angle)).toFixed(2)),
          Number((cy + ry * Math.sin(angle)).toFixed(2)),
        );
      }
      return pts;
    }

    case 'plus': {
      const x1 = safeW * 0.33;
      const x2 = safeW * 0.67;
      const y1 = safeH * 0.33;
      const y2 = safeH * 0.67;
      return [
        x1, 2, x2, 2,
        x2, y1, safeW - 2, y1,
        safeW - 2, y2, x2, y2,
        x2, safeH - 2, x1, safeH - 2,
        x1, y2, 2, y2,
        2, y1, x1, y1,
      ];
    }

    case 'callout': {
      const bodyH = safeH * 0.76;
      return [
        2, 2,
        safeW - 2, 2,
        safeW - 2, bodyH,
        safeW * 0.42, bodyH,
        safeW * 0.2, safeH - 2,
        safeW * 0.24, bodyH,
        2, bodyH,
      ];
    }

    case 'arrow-right': {
      const shaftTop = safeH * 0.26;
      const shaftBot = safeH * 0.74;
      const headX = safeW * 0.66;
      return [
        2, shaftTop,
        headX, shaftTop,
        headX, 2,
        safeW - 2, safeH / 2,
        headX, safeH - 2,
        headX, shaftBot,
        2, shaftBot,
      ];
    }

    case 'arrow-left': {
      const shaftTop = safeH * 0.26;
      const shaftBot = safeH * 0.74;
      const headX = safeW * 0.34;
      return [
        safeW - 2, shaftTop,
        headX, shaftTop,
        headX, 2,
        2, safeH / 2,
        headX, safeH - 2,
        headX, shaftBot,
        safeW - 2, shaftBot,
      ];
    }

    case 'arrow-up': {
      const shaftL = safeW * 0.26;
      const shaftR = safeW * 0.74;
      const headY = safeH * 0.34;
      return [
        safeW / 2, 2,
        safeW - 2, headY,
        shaftR, headY,
        shaftR, safeH - 2,
        shaftL, safeH - 2,
        shaftL, headY,
        2, headY,
      ];
    }

    case 'arrow-down': {
      const shaftL = safeW * 0.26;
      const shaftR = safeW * 0.74;
      const headY = safeH * 0.66;
      return [
        shaftL, 2,
        shaftR, 2,
        shaftR, headY,
        safeW - 2, headY,
        safeW / 2, safeH - 2,
        2, headY,
        shaftL, headY,
      ];
    }

    case 'double-arrow': {
      const shaftTop = safeH * 0.28;
      const shaftBot = safeH * 0.72;
      const leftHead = safeW * 0.24;
      const rightHead = safeW * 0.76;
      return [
        2, safeH / 2,
        leftHead, 2,
        leftHead, shaftTop,
        rightHead, shaftTop,
        rightHead, 2,
        safeW - 2, safeH / 2,
        rightHead, safeH - 2,
        rightHead, shaftBot,
        leftHead, shaftBot,
        leftHead, safeH - 2,
      ];
    }

    default:
      return null;
  }
}

export function polygonPointsToSvgString(points: number[]): string {
  const pairs: string[] = [];
  for (let i = 0; i < points.length - 1; i += 2) {
    pairs.push(`${points[i]},${points[i + 1]}`);
  }
  return pairs.join(' ');
}

/**
 * Generates an SVG path `d` for curved-line connector (cubic S-curve).
 */
export function getCurvedConnectorSvgPath(w: number, h: number): string {
  const safeW = Math.max(8, w);
  const safeH = Math.max(8, h);
  const yStart = safeH - 6;
  const yEnd = 6;
  return `M 4 ${yStart} C ${Math.round(safeW * 0.45)} ${yStart}, ${Math.round(safeW * 0.55)} ${yEnd}, ${safeW - 4} ${yEnd}`;
}

/**
 * Generates Konva Line points for a smooth curved connector (bezier=true).
 */
export function getCurvedConnectorKonvaPoints(w: number, h: number): number[] {
  const safeW = Math.max(8, w);
  const safeH = Math.max(8, h);
  const yStart = safeH - 6;
  const yEnd = 6;
  return [4, yStart, Math.round(safeW * 0.45), yStart, Math.round(safeW * 0.55), yEnd, safeW - 4, yEnd];
}

/**
 * Converts a linear gradient angle (degrees: 0 = L->R, 90 = T->B, 135 = TL->BR)
 * into Konva start/end points in element pixel coordinates.
 */
export function gradientAngleToPoints(
  angleDeg: number,
  w: number,
  h: number,
): {start: {x: number; y: number}; end: {x: number; y: number}} {
  const rad = ((angleDeg % 360) * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const cx = w / 2;
  const cy = h / 2;
  const halfLen = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
  return {
    start: {
      x: Number((cx - dx * halfLen).toFixed(2)),
      y: Number((cy - dy * halfLen).toFixed(2)),
    },
    end: {
      x: Number((cx + dx * halfLen).toFixed(2)),
      y: Number((cy + dy * halfLen).toFixed(2)),
    },
  };
}

/**
 * Converts a linear gradient angle into SVG `<linearGradient>` percentage coordinates.
 */
export function gradientAngleToSvgCoords(angleDeg: number): {
  x1: string;
  y1: string;
  x2: string;
  y2: string;
} {
  const rad = ((angleDeg % 360) * Math.PI) / 180;
  const dx = Math.cos(rad) * 50;
  const dy = Math.sin(rad) * 50;
  return {
    x1: `${Math.round(50 - dx)}%`,
    y1: `${Math.round(50 - dy)}%`,
    x2: `${Math.round(50 + dx)}%`,
    y2: `${Math.round(50 + dy)}%`,
  };
}

export function getStrokeDashArray(
  dashStyle: StrokeDashStyle | undefined,
  strokeWidth: number,
): number[] | undefined {
  const sw = Math.max(1, strokeWidth || 2);
  if (dashStyle === 'dashed') return [Math.round(sw * 4), Math.round(sw * 2.5)];
  if (dashStyle === 'dotted') return [Math.max(2, Math.round(sw)), Math.round(sw * 2.2)];
  return undefined;
}

export function applyTextTransform(
  text: string,
  transform: TextTransformKind | undefined,
): string {
  if (!transform || transform === 'none') return text;
  if (transform === 'uppercase') return text.toUpperCase();
  if (transform === 'lowercase') return text.toLowerCase();
  return text.replace(/\b([a-zA-Z])/g, (m) => m.toUpperCase());
}

/**
 * Computes Konva-compatible source image crop rectangle (in natural image pixels)
 * combining non-destructive user crop (`0..1`) and object-fit (`cover` / `contain` / `fill`).
 */
export function computeImageCropRect(
  naturalW: number,
  naturalH: number,
  boxW: number,
  boxH: number,
  objectFit: ImageObjectFit = 'fill',
  crop?: ImageCropRect,
): {x: number; y: number; width: number; height: number} {
  const safeNW = Math.max(1, naturalW);
  const safeNH = Math.max(1, naturalH);
  const cx = crop ? Math.max(0, Math.min(0.9, crop.x)) : 0;
  const cy = crop ? Math.max(0, Math.min(0.9, crop.y)) : 0;
  const cw = crop ? Math.max(0.1, Math.min(1 - cx, crop.width)) : 1;
  const ch = crop ? Math.max(0.1, Math.min(1 - cy, crop.height)) : 1;

  let sx = cx * safeNW;
  let sy = cy * safeNH;
  let sw = cw * safeNW;
  let sh = ch * safeNH;

  if (objectFit === 'cover' && boxW > 0 && boxH > 0) {
    const srcRatio = sw / sh;
    const dstRatio = boxW / boxH;
    if (srcRatio > dstRatio) {
      const nextW = sh * dstRatio;
      sx += (sw - nextW) / 2;
      sw = nextW;
    } else if (srcRatio < dstRatio) {
      const nextH = sw / dstRatio;
      sy += (sh - nextH) / 2;
      sh = nextH;
    }
  }

  return {
    x: Math.round(sx),
    y: Math.round(sy),
    width: Math.max(1, Math.round(sw)),
    height: Math.max(1, Math.round(sh)),
  };
}

/**
 * Builds a deterministic CSS filter string from `ImageFilters` for SVG/DOM rendering.
 */
export function buildImageCssFilter(filters?: ImageFilters): string | undefined {
  if (!filters) return undefined;
  const parts: string[] = [];
  if (typeof filters.brightness === 'number' && Math.abs(filters.brightness) > 0.005) {
    parts.push(`brightness(${(1 + filters.brightness).toFixed(2)})`);
  }
  if (typeof filters.contrast === 'number' && Math.abs(filters.contrast) > 0.5) {
    parts.push(`contrast(${Math.max(0.2, 1 + filters.contrast / 100).toFixed(2)})`);
  }
  if (typeof filters.grayscale === 'number' && filters.grayscale > 0.01) {
    parts.push(`grayscale(${Math.min(1, Math.max(0, filters.grayscale)).toFixed(2)})`);
  }
  if (typeof filters.blur === 'number' && filters.blur > 0.1) {
    parts.push(`blur(${Math.min(16, Math.max(0, filters.blur)).toFixed(1)}px)`);
  }
  return parts.length > 0 ? parts.join(' ') : undefined;
}

export function getEffectiveCornerRadius(
  maskShape: ImageMaskShape | undefined,
  cornerRadius: number | undefined,
  width: number,
  height: number,
): number {
  if (maskShape === 'pill') return Math.round(Math.min(width, height) / 2);
  if (maskShape === 'rounded') return Math.max(16, cornerRadius ?? 16);
  if (maskShape === 'circle') return Math.round(Math.min(width, height) / 2);
  return Math.max(0, cornerRadius ?? 0);
}

export function getShadowPresets(): Array<{id: string; label: string; shadow: ElementShadow}> {
  return [
    {
      id: 'soft',
      label: 'Soft',
      shadow: {enabled: true, color: '#0F172A', blur: 14, offsetX: 0, offsetY: 6, opacity: 0.18},
    },
    {
      id: 'elevated',
      label: 'Elevated',
      shadow: {enabled: true, color: '#0F172A', blur: 24, offsetX: 0, offsetY: 12, opacity: 0.28},
    },
    {
      id: 'crisp',
      label: 'Crisp',
      shadow: {enabled: true, color: '#0F172A', blur: 4, offsetX: 4, offsetY: 4, opacity: 0.25},
    },
  ];
}

export interface GradientPreset {
  id: string;
  label: string;
  gradient: LinearGradientSpec;
}

export const SLIDE_GRADIENT_PRESETS: readonly GradientPreset[] = [
  {id: 'ocean', label: 'Ocean Mist', gradient: {type: 'linear', from: '#0F172A', to: '#1D4ED8', angle: 135}},
  {id: 'sunrise', label: 'Warm Studio', gradient: {type: 'linear', from: '#FFF7ED', to: '#FED7AA', angle: 135}},
  {id: 'emerald', label: 'Emerald Depth', gradient: {type: 'linear', from: '#064E3B', to: '#0D9488', angle: 135}},
  {id: 'slate', label: 'Clean Frost', gradient: {type: 'linear', from: '#F8FAFC', to: '#E2E8F0', angle: 180}},
  {id: 'midnight', label: 'Midnight Violet', gradient: {type: 'linear', from: '#1E1B4B', to: '#4338CA', angle: 135}},
  {id: 'coral', label: 'Coral Glow', gradient: {type: 'linear', from: '#9F1239', to: '#F97316', angle: 120}},
];

export function getThemeColorSwatches(theme: SlideTheme): string[] {
  const raw = [
    theme.primary,
    theme.accent,
    theme.headingColor,
    theme.bodyColor,
    theme.mutedColor,
    theme.surface,
    theme.background,
    ...theme.chartPalette,
    '#FFFFFF',
    '#0F172A',
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const hex of raw) {
    const key = hex.toUpperCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(hex);
    }
  }
  return out.slice(0, 10);
}

/**
 * Maps internal 17 ShapeKind values to standard OOXML preset geometry names supported by PptxGenJS.
 */
export function mapShapeKindToPptxPreset(kind: ShapeKind): string {
  switch (kind) {
    case 'rect':
      return 'rect';
    case 'rounded-rect':
      return 'roundRect';
    case 'ellipse':
      return 'ellipse';
    case 'triangle':
      return 'triangle';
    case 'diamond':
      return 'diamond';
    case 'pentagon':
      return 'pentagon';
    case 'hexagon':
      return 'hexagon';
    case 'star':
      return 'star5';
    case 'plus':
      return 'plus';
    case 'callout':
      return 'wedgeRectCallout';
    case 'arrow-right':
      return 'rightArrow';
    case 'arrow-left':
      return 'leftArrow';
    case 'arrow-up':
      return 'upArrow';
    case 'arrow-down':
      return 'downArrow';
    case 'double-arrow':
      return 'leftRightArrow';
    case 'line':
    case 'curved-line':
      return 'line';
  }
}

export function mapPptxPresetToShapeKind(prst: string): ShapeKind {
  switch (prst) {
    case 'ellipse':
      return 'ellipse';
    case 'triangle':
      return 'triangle';
    case 'diamond':
      return 'diamond';
    case 'pentagon':
      return 'pentagon';
    case 'hexagon':
      return 'hexagon';
    case 'star5':
    case 'star4':
    case 'star6':
      return 'star';
    case 'plus':
    case 'mathPlus':
      return 'plus';
    case 'wedgeRectCallout':
    case 'wedgeRoundRectCallout':
    case 'callout1':
    case 'callout2':
      return 'callout';
    case 'rightArrow':
      return 'arrow-right';
    case 'leftArrow':
      return 'arrow-left';
    case 'upArrow':
      return 'arrow-up';
    case 'downArrow':
      return 'arrow-down';
    case 'leftRightArrow':
      return 'double-arrow';
    case 'roundRect':
      return 'rounded-rect';
    case 'line':
    case 'straightConnector1':
      return 'line';
    case 'curvedConnector3':
      return 'curved-line';
    default:
      return 'rect';
  }
}
