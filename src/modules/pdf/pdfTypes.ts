export type PdfLayoutMode = 'single' | 'continuous' | 'two-page';
export type PdfZoomMode = 'custom' | 'fit-width' | 'fit-page';

export type PdfAnnotationTool =
  | 'select'
  | 'highlight'
  | 'underline'
  | 'strikethrough'
  | 'squiggly'
  | 'sticky'
  | 'freehand'
  | 'highlighter-pen'
  | 'eraser'
  | 'rect'
  | 'rounded-rect'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'polygon'
  | 'polyline'
  | 'cloud'
  | 'text'
  | 'callout'
  | 'stamp'
  | 'image'
  | 'signature'
  | 'link'
  | 'measure-distance'
  | 'measure-area'
  | 'redact'
  | 'edit-text'
  | 'add-text'
  | 'edit-image'
  | 'whiteout';

export type PdfAnnotationItemTool = Exclude<
  PdfAnnotationTool,
  'select' | 'eraser' | 'edit-text' | 'edit-image'
>;

export type PdfStrokeStyle = 'solid' | 'dashed' | 'dotted';
export type PdfLineEndStyle = 'none' | 'arrow' | 'dot' | 'square';
export type PdfTextAlign = 'left' | 'center' | 'right';
export type PdfAnnotationStatus = 'none' | 'accepted' | 'rejected' | 'completed';
export type PdfBlendMode = 'normal' | 'multiply';
export type PdfSaveMode = 'editable' | 'flattened';
export type PdfMeasureUnit = 'mm' | 'cm' | 'in' | 'pt';

export interface PdfPoint {
  x: number; // Normalized 0..1 relative to display page width
  y: number; // Normalized 0..1 relative to display page height (top-down)
  pressure?: number; // Stylus pressure 0..1
}

/**
 * 8 normalized page-space coordinates describing one text quad in top-down display space:
 * [x1, y1, x2, y2, x3, y3, x4, y4] corresponding to TL, TR, BL, BR.
 */
export type PdfQuad = [number, number, number, number, number, number, number, number];

export interface PdfLinkTarget {
  type: 'url' | 'page';
  value: string;
}

export interface PdfAnnotationReply {
  id: string;
  author: string;
  text: string;
  createdAt: number;
}

export interface PdfCropRect {
  x: number; // Normalized 0..1 inside image
  y: number;
  width: number;
  height: number;
}

export interface PdfMeasureScale {
  /** Number of PDF points (1/72 in) corresponding to 1 unit */
  pointsPerUnit: number;
  unit: PdfMeasureUnit;
}

export interface PdfAnnotationItem {
  id: string;
  pageIndex: number; // 0-based
  tool: PdfAnnotationItemTool;
  x: number; // Normalized 0..1
  y: number; // Normalized 0..1
  width: number; // Normalized 0..1 (may be signed for legacy arrow; normalized on migration)
  height: number; // Normalized 0..1
  color: string; // Primary hex color (kept for backward compatibility)
  opacity: number; // 0..1
  strokeWidth: number; // px/pt at scale 1
  text?: string;
  points?: PdfPoint[]; // For freehand, highlighter-pen, polygon, polyline, measure
  imageDataUrl?: string; // For embedded image, signature, or image stamp

  // Phase 0/1 extended properties (all optional on input, normalized via migratePdfAnnotation)
  rotation?: number; // Degrees clockwise (-180..180 or 0..360)
  zIndex?: number;
  locked?: boolean;
  createdAt?: number;
  updatedAt?: number;
  author?: string;
  fillColor?: string; // Hex or 'transparent'
  strokeColor?: string; // Hex or 'transparent'
  strokeStyle?: PdfStrokeStyle;
  lineEndStart?: PdfLineEndStyle;
  lineEndEnd?: PdfLineEndStyle;
  fontFamily?: string;
  fontSize?: number; // pt
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  align?: PdfTextAlign;
  lineHeight?: number; // multiplier e.g. 1.35
  linkTarget?: PdfLinkTarget;
  quadPoints?: PdfQuad[]; // For highlight / underline / strikethrough / squiggly
  replies?: PdfAnnotationReply[];
  status?: PdfAnnotationStatus;

  // Extended Phase 1 geometry & presentation metadata
  groupId?: string;
  borderRadius?: number; // px at scale 1 for rounded-rect
  leaderPoints?: PdfPoint[]; // Callout leader anchor points [arrowTip, kneePoint]
  startPoint?: PdfPoint; // Exact start point for line / arrow / measure-distance
  endPoint?: PdfPoint; // Exact end point for line / arrow / measure-distance
  flipX?: boolean;
  flipY?: boolean;
  crop?: PdfCropRect;
  lockAspectRatio?: boolean;
  blendMode?: PdfBlendMode;
  smoothing?: number; // 0..100
  selectedText?: string; // Snippet of selected PDF text for comment panel context
  measureScale?: PdfMeasureScale;
  /** Identifies dynamic stamps (e.g. 'APPROVED_DYNAMIC') or stamp preset name */
  stampName?: string;
  /** True if imported from an existing PDF annotation dictionary */
  importedFromPdf?: boolean;
}

/** Phase 2: in-place PDF text editing */
export interface PdfTextEditItem {
  id: string;
  pageIndex: number;
  originalBbox: {x: number; y: number; width: number; height: number};
  originalText: string;
  newText: string;
  fontFamily: string;
  originalFontName?: string;
  fontMatchNotice?: string;
  fontSize: number;
  color: string;
  bold?: boolean;
  italic?: boolean;
  align?: PdfTextAlign;
  lineHeight?: number;
  backgroundColor?: string;
  /** True when adding a brand new paragraph block flattened directly into PDF content */
  isNewParagraph?: boolean;
  /** Optional invisible OCR-style selectable text layer mode */
  invisibleTextLayer?: boolean;
  createdAt: number;
  updatedAt: number;
}

/** Phase 2: existing PDF image editing */
export interface PdfImageEditItem {
  id: string;
  pageIndex: number;
  objectName: string;
  originalBbox: {x: number; y: number; width: number; height: number};
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
  flipX?: boolean;
  flipY?: boolean;
  replacementDataUrl?: string;
  /** Extracted PNG snapshot of the original image for moving/resizing/cropping */
  originalImageDataUrl?: string;
  backgroundColor?: string;
  deleted?: boolean;
  crop?: PdfCropRect;
  createdAt: number;
  updatedAt: number;
}

/** Phase 2: Editable PDF bookmark / outline node */
export interface PdfBookmarkNode {
  id: string;
  title: string;
  pageNumber: number; // 1-based
  /** Optional vertical top offset (0 = top of page, 1 = bottom of page) */
  yRatio?: number;
  children: PdfBookmarkNode[];
}

/** Phase 2: Normalized page crop insets (0..0.45 from each visual edge) */
export interface PdfPageCropBox {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PdfCustomStamp {
  id: string;
  label: string;
  kind: 'text' | 'image';
  color: string;
  text?: string;
  imageDataUrl?: string;
  isDynamic?: boolean;
  createdAt: number;
}

export interface PdfToolDefaultStyle {
  color: string;
  fillColor: string;
  strokeColor: string;
  opacity: number;
  strokeWidth: number;
  strokeStyle: PdfStrokeStyle;
  lineEndStart: PdfLineEndStyle;
  lineEndEnd: PdfLineEndStyle;
  fontFamily: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  align: PdfTextAlign;
  lineHeight: number;
  borderRadius: number;
  blendMode: PdfBlendMode;
}

export interface PdfNormalizedBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Safely migrates any legacy flat PdfAnnotationItem (from older saves or drafts)
 * into the full Phase 0/1 model without mutating the input object.
 */
export function migratePdfAnnotation(
  raw: Partial<PdfAnnotationItem> & {id: string; pageIndex: number; tool: PdfAnnotationItemTool},
  fallbackZIndex = 1,
): PdfAnnotationItem {
  const now = Date.now();
  const baseColor = typeof raw.color === 'string' && raw.color.trim() ? raw.color : '#1D4ED8';
  let x = Number.isFinite(raw.x) ? Number(raw.x) : 0.1;
  let y = Number.isFinite(raw.y) ? Number(raw.y) : 0.1;
  let width = Number.isFinite(raw.width) ? Number(raw.width) : 0.15;
  let height = Number.isFinite(raw.height) ? Number(raw.height) : 0.05;

  let startPoint = raw.startPoint;
  let endPoint = raw.endPoint;

  // Legacy arrows encoded direction via signed width/height
  if ((raw.tool === 'arrow' || raw.tool === 'line') && !startPoint && !endPoint) {
    startPoint = {x, y};
    endPoint = {x: x + width, y: y + height};
    const minX = Math.min(startPoint.x, endPoint.x);
    const minY = Math.min(startPoint.y, endPoint.y);
    const absW = Math.max(0.01, Math.abs(endPoint.x - startPoint.x));
    const absH = Math.max(0.01, Math.abs(endPoint.y - startPoint.y));
    x = minX;
    y = minY;
    width = absW;
    height = absH;
  } else {
    if (width < 0) {
      x += width;
      width = Math.abs(width);
    }
    if (height < 0) {
      y += height;
      height = Math.abs(height);
    }
  }

  const isFilledMarkup = raw.tool === 'highlight' || raw.tool === 'redact' || raw.tool === 'whiteout';
  const isTextLike = raw.tool === 'text' || raw.tool === 'callout' || raw.tool === 'sticky' || raw.tool === 'add-text';

  const defaultFill =
    raw.fillColor ??
    (raw.tool === 'highlight'
      ? baseColor
      : raw.tool === 'whiteout'
        ? '#FFFFFF'
        : raw.tool === 'redact'
          ? '#000000'
          : raw.tool === 'sticky'
            ? '#FEF08A'
            : raw.tool === 'callout'
              ? '#FFFFFF'
              : 'transparent');

  const defaultStroke =
    raw.strokeColor ??
    (raw.tool === 'sticky'
      ? '#D97706'
      : raw.tool === 'text' || raw.tool === 'add-text' || raw.tool === 'whiteout'
        ? 'transparent'
        : baseColor);

  const defaultOpacity =
    typeof raw.opacity === 'number' && Number.isFinite(raw.opacity)
      ? Math.min(1, Math.max(0.05, raw.opacity))
      : raw.tool === 'highlight' || raw.tool === 'highlighter-pen'
        ? 0.38
        : 1;

  return {
    ...raw,
    id: raw.id,
    pageIndex: Math.max(0, Math.floor(raw.pageIndex)),
    tool: raw.tool,
    x,
    y,
    width: Math.max(0.005, width),
    height: Math.max(0.005, height),
    color: baseColor,
    opacity: defaultOpacity,
    strokeWidth:
      typeof raw.strokeWidth === 'number' && Number.isFinite(raw.strokeWidth)
        ? Math.max(0.5, raw.strokeWidth)
        : raw.tool === 'highlighter-pen'
          ? 14
          : 2,
    rotation:
      typeof raw.rotation === 'number' && Number.isFinite(raw.rotation)
        ? raw.rotation
        : 0,
    zIndex:
      typeof raw.zIndex === 'number' && Number.isFinite(raw.zIndex)
        ? raw.zIndex
        : fallbackZIndex,
    locked: Boolean(raw.locked),
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
    author: typeof raw.author === 'string' && raw.author.trim() ? raw.author : 'Local User',
    fillColor: defaultFill,
    strokeColor: isFilledMarkup && !raw.strokeColor ? 'transparent' : defaultStroke,
    strokeStyle: raw.strokeStyle ?? 'solid',
    lineEndStart: raw.lineEndStart ?? 'none',
    lineEndEnd: raw.lineEndEnd ?? (raw.tool === 'arrow' ? 'arrow' : 'none'),
    fontFamily: raw.fontFamily ?? 'Liberation Sans',
    fontSize:
      typeof raw.fontSize === 'number' && Number.isFinite(raw.fontSize)
        ? Math.min(96, Math.max(6, raw.fontSize))
        : isTextLike
          ? 13
          : 12,
    bold: Boolean(raw.bold),
    italic: Boolean(raw.italic),
    underline: Boolean(raw.underline),
    align: raw.align ?? 'left',
    lineHeight:
      typeof raw.lineHeight === 'number' && Number.isFinite(raw.lineHeight)
        ? Math.min(3, Math.max(1, raw.lineHeight))
        : 1.35,
    replies: Array.isArray(raw.replies) ? raw.replies : [],
    status: raw.status ?? 'none',
    borderRadius:
      typeof raw.borderRadius === 'number' && Number.isFinite(raw.borderRadius)
        ? Math.max(0, raw.borderRadius)
        : raw.tool === 'rounded-rect'
          ? 10
          : 0,
    blendMode:
      raw.blendMode ??
      (raw.tool === 'highlight' || raw.tool === 'highlighter-pen' ? 'multiply' : 'normal'),
    startPoint,
    endPoint,
    lockAspectRatio:
      raw.lockAspectRatio ?? (raw.tool === 'image' || raw.tool === 'signature'),
  };
}

export type PdfWatermarkPosition =
  | 'center-diagonal'
  | 'center-horizontal'
  | 'top-margin'
  | 'bottom-margin'
  | 'bottom-right';

export type PdfPageNumberPosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';

export type PdfPageNumberFormat = 'number' | 'page-of-total' | 'slash';

export interface PdfWatermarkConfig {
  enabled: boolean;
  text: string;
  opacity: number;
  fontSize: number;
  rotationDeg: number;
  color: string;
  position?: PdfWatermarkPosition;
  skipFirstPage?: boolean;
}

export interface PdfHeaderFooterConfig {
  enabled: boolean;
  headerLeft: string;
  headerCenter: string;
  headerRight: string;
  footerLeft: string;
  footerCenter: string;
  footerRight: string;
  fontSize?: number;
  marginPt?: number;
  skipFirstPage?: boolean;
  ensureSafeMargins?: boolean;
}

export interface PdfPageNumberConfig {
  enabled: boolean;
  position: PdfPageNumberPosition;
  format: PdfPageNumberFormat;
  startNumber: number;
  fontSize?: number;
  marginPt?: number;
  skipFirstPage?: boolean;
  ensureSafeMargins?: boolean;
}

export interface PdfPageTextClearance {
  pageWidth: number;
  pageHeight: number;
  topClearancePt: number;
  bottomClearancePt: number;
  leftClearancePt: number;
  rightClearancePt: number;
  hasText: boolean;
}

export interface PdfMetadataInfo {
  title: string;
  author: string;
  subject: string;
  keywords: string;
  creator: string;
}

export type PdfFormFieldType =
  | 'text'
  | 'multiline'
  | 'checkbox'
  | 'radio'
  | 'dropdown'
  | 'listbox'
  | 'button'
  | 'date'
  | 'signature'
  | 'unknown';

export type PdfFormFieldFormat =
  | 'none'
  | 'number'
  | 'date'
  | 'email'
  | 'phone'
  | 'regex';

export interface PdfFormFieldInfo {
  id?: string;
  name: string;
  type: PdfFormFieldType;
  value: string | boolean;
  options?: string[];
  /** 0-based page index where this widget appears */
  pageIndex?: number;
  /** Normalized display-space 0..1 top-down bounding box on the page */
  rect?: PdfNormalizedBox;
  defaultValue?: string | boolean;
  tooltip?: string;
  required?: boolean;
  readOnly?: boolean;
  maxLength?: number;
  fontFamily?: string;
  fontSize?: number;
  borderColor?: string;
  fillColor?: string;
  tabOrder?: number;
  format?: PdfFormFieldFormat;
  validationPattern?: string;
  radioGroupName?: string;
  buttonLabel?: string;
  /** Visible signature image PNG data URL stamped inside a signature field */
  signedImageDataUrl?: string;
  signedDateStamp?: string;
  signedCaption?: string;
  /** True when newly added in Form Designer and not yet written to PDF bytes */
  isNew?: boolean;
}

export interface PdfAutofillProfile {
  fullName: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  country: string;
  company: string;
  title: string;
}

export type PdfSignatureFontStyle =
  | 'classic-script'
  | 'calligraphy'
  | 'elegant-serif'
  | 'handwritten';

export interface PdfSavedSignature {
  id: string;
  label: string;
  kind: 'signature' | 'initials';
  dataUrl: string;
  createdAt: number;
}

