import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
  StandardFonts,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from 'pdf-lib';
import type {
  PdfAnnotationItem,
  PdfHeaderFooterConfig,
  PdfPageNumberConfig,
  PdfPageTextClearance,
  PdfSaveMode,
  PdfWatermarkConfig,
} from './pdfTypes';
import {migratePdfAnnotation} from './pdfTypes';
import {
  computeDistanceMeasurement,
  computePolygonAreaPerimeter,
  displayPointToPdfPagePoint,
  displayQuadsToPdfQuadPoints,
  displayRectToPdfRect,
} from './pdfCoordUtils';
import {normalizeRotation, sanitizePdfExternalUrl} from './pdfViewerUtils';
import {PdfFontManager} from '../docs/pdfFonts';
import {bakeAnnotationsAndOverlays} from './pdfPure';
import {containsComplexUnicode, renderUnicodeTextToPngBytes} from './pdfUnicodeText';

export const ESZ_ANNOT_NM_PREFIX = 'esz_';

const EDITABLE_SUBTYPES = new Set([
  'Highlight',
  'Underline',
  'StrikeOut',
  'Squiggly',
  'Text',
  'FreeText',
  'Ink',
  'Square',
  'Circle',
  'Line',
  'Polygon',
  'PolyLine',
  'Stamp',
  'Redact',
]);

function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function parseHexToUnitRgb(hex?: string): [number, number, number] | null {
  if (!hex || hex === 'transparent') return null;
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = Number.parseInt(clean[0] + clean[0], 16) / 255;
    const g = Number.parseInt(clean[1] + clean[1], 16) / 255;
    const b = Number.parseInt(clean[2] + clean[2], 16) / 255;
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
  }
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
    const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
    const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
  }
  return [0.11, 0.31, 0.85];
}

function fmt(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return Number(n.toFixed(3)).toString();
}

function makePdfNumberArray(doc: PDFDocument, values: number[]): PDFArray {
  const arr = PDFArray.withContext(doc.context);
  for (const v of values) {
    arr.push(PDFNumber.of(Number.isFinite(v) ? Number(v.toFixed(3)) : 0));
  }
  return arr;
}

function formatPdfDate(timestamp: number): string {
  const d = new Date(timestamp || Date.now());
  const pad = (n: number) => String(n).padStart(2, '0');
  return `D:${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(
    d.getUTCHours(),
  )}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

function mapLineEndToPdfName(end?: string): string {
  if (end === 'arrow') return 'OpenArrow';
  if (end === 'dot') return 'Circle';
  if (end === 'square') return 'Square';
  return 'None';
}

function dataUrlToBytes(dataUrl: string): {bytes: Uint8Array; isPng: boolean} | null {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const header = dataUrl.slice(0, commaIdx);
  const base64 = dataUrl.slice(commaIdx + 1);
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return {bytes, isPng: header.includes('image/png')};
  } catch {
    return null;
  }
}

function wrapFontText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const paragraphs = text.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  const safeMax = Math.max(20, maxWidth);
  for (const para of paragraphs) {
    if (!para.trim()) {
      out.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      let width = 0;
      try {
        width = font.widthOfTextAtSize(candidate, fontSize);
      } catch {
        width = candidate.length * fontSize * 0.55;
      }
      if (width <= safeMax || !line) {
        line = candidate;
      } else {
        out.push(line);
        line = word;
      }
    }
    if (line) out.push(line);
  }
  return out.length > 0 ? out : [''];
}

function buildLineEndingOps(
  tipX: number,
  tipY: number,
  fromX: number,
  fromY: number,
  style: string | undefined,
  strokeWidth: number,
  strokeRgb: [number, number, number],
): string {
  if (!style || style === 'none') return '';
  const angle = Math.atan2(tipY - fromY, tipX - fromX);
  const size = Math.max(6, strokeWidth * 3.2);
  const [r, g, b] = strokeRgb;

  if (style === 'arrow') {
    const a1 = angle - Math.PI * 0.82;
    const a2 = angle + Math.PI * 0.82;
    const x1 = tipX + Math.cos(a1) * size;
    const y1 = tipY + Math.sin(a1) * size;
    const x2 = tipX + Math.cos(a2) * size;
    const y2 = tipY + Math.sin(a2) * size;
    return [
      `${fmt(r)} ${fmt(g)} ${fmt(b)} rg`,
      `${fmt(tipX)} ${fmt(tipY)} m ${fmt(x1)} ${fmt(y1)} l ${fmt(x2)} ${fmt(y2)} l h f`,
    ].join('\n');
  }
  if (style === 'dot') {
    const rad = Math.max(2.5, strokeWidth * 1.4);
    const k = 0.55228475 * rad;
    return [
      `${fmt(r)} ${fmt(g)} ${fmt(b)} rg`,
      `${fmt(tipX + rad)} ${fmt(tipY)} m`,
      `${fmt(tipX + rad)} ${fmt(tipY + k)} ${fmt(tipX + k)} ${fmt(tipY + rad)} ${fmt(tipX)} ${fmt(tipY + rad)} c`,
      `${fmt(tipX - k)} ${fmt(tipY + rad)} ${fmt(tipX - rad)} ${fmt(tipY + k)} ${fmt(tipX - rad)} ${fmt(tipY)} c`,
      `${fmt(tipX - rad)} ${fmt(tipY - k)} ${fmt(tipX - k)} ${fmt(tipY - rad)} ${fmt(tipX)} ${fmt(tipY - rad)} c`,
      `${fmt(tipX + k)} ${fmt(tipY - rad)} ${fmt(tipX + rad)} ${fmt(tipY - k)} ${fmt(tipX + rad)} ${fmt(tipY)} c`,
      'f',
    ].join('\n');
  }
  if (style === 'square') {
    const half = Math.max(2.5, strokeWidth * 1.4);
    return `${fmt(r)} ${fmt(g)} ${fmt(b)} rg\n${fmt(tipX - half)} ${fmt(tipY - half)} ${fmt(half * 2)} ${fmt(half * 2)} re f`;
  }
  return '';
}

function createAppearanceFormStream(
  doc: PDFDocument,
  bbox: [number, number, number, number],
  contentOps: string,
  options?: {
    opacity?: number;
    multiply?: boolean;
    font?: PDFFont;
    image?: PDFImage;
  },
): PDFRef {
  const resources = PDFDict.withContext(doc.context);

  const opacity = Math.min(1, Math.max(0.05, options?.opacity ?? 1));
  const gsDict = PDFDict.withContext(doc.context);
  gsDict.set(PDFName.of('Type'), PDFName.of('ExtGState'));
  gsDict.set(PDFName.of('ca'), PDFNumber.of(Number(opacity.toFixed(3))));
  gsDict.set(PDFName.of('CA'), PDFNumber.of(Number(opacity.toFixed(3))));
  if (options?.multiply) {
    gsDict.set(PDFName.of('BM'), PDFName.of('Multiply'));
  }
  const gsMap = PDFDict.withContext(doc.context);
  gsMap.set(PDFName.of('GS1'), doc.context.register(gsDict));
  resources.set(PDFName.of('ExtGState'), gsMap);

  if (options?.font) {
    const fontMap = PDFDict.withContext(doc.context);
    fontMap.set(PDFName.of('F1'), options.font.ref);
    resources.set(PDFName.of('Font'), fontMap);
  }

  if (options?.image) {
    const xObjMap = PDFDict.withContext(doc.context);
    xObjMap.set(PDFName.of('Im1'), options.image.ref);
    resources.set(PDFName.of('XObject'), xObjMap);
  }

  const stream = doc.context.flateStream(contentOps, {
    Type: 'XObject',
    Subtype: 'Form',
    FormType: 1,
    BBox: makePdfNumberArray(doc, bbox),
    Resources: resources,
  });

  return doc.context.register(stream);
}

function buildDashOp(style?: string, sw = 2): string {
  if (style === 'dashed') return `[${fmt(sw * 3)} ${fmt(sw * 2)}] 0 d`;
  if (style === 'dotted') return `[${fmt(sw)} ${fmt(sw * 1.8)}] 0 d`;
  return '[] 0 d';
}

function buildEllipseOps(cx: number, cy: number, rx: number, ry: number): string {
  const kx = rx * 0.55228475;
  const ky = ry * 0.55228475;
  return [
    `${fmt(cx + rx)} ${fmt(cy)} m`,
    `${fmt(cx + rx)} ${fmt(cy + ky)} ${fmt(cx + kx)} ${fmt(cy + ry)} ${fmt(cx)} ${fmt(cy + ry)} c`,
    `${fmt(cx - kx)} ${fmt(cy + ry)} ${fmt(cx - rx)} ${fmt(cy + ky)} ${fmt(cx - rx)} ${fmt(cy)} c`,
    `${fmt(cx - rx)} ${fmt(cy - ky)} ${fmt(cx - kx)} ${fmt(cy - ry)} ${fmt(cx)} ${fmt(cy - ry)} c`,
    `${fmt(cx + kx)} ${fmt(cy - ry)} ${fmt(cx + rx)} ${fmt(cy - ky)} ${fmt(cx + rx)} ${fmt(cy)} c`,
  ].join('\n');
}

function buildRoundedRectOps(x: number, y: number, w: number, h: number, rRaw: number): string {
  const r = Math.max(0, Math.min(rRaw, w / 2, h / 2));
  if (r < 0.5) return `${fmt(x)} ${fmt(y)} ${fmt(w)} ${fmt(h)} re`;
  const k = r * 0.55228475;
  return [
    `${fmt(x + r)} ${fmt(y)} m`,
    `${fmt(x + w - r)} ${fmt(y)} l`,
    `${fmt(x + w - r + k)} ${fmt(y)} ${fmt(x + w)} ${fmt(y + r - k)} ${fmt(x + w)} ${fmt(y + r)} c`,
    `${fmt(x + w)} ${fmt(y + h - r)} l`,
    `${fmt(x + w)} ${fmt(y + h - r + k)} ${fmt(x + w - r + k)} ${fmt(y + h)} ${fmt(x + w - r)} ${fmt(y + h)} c`,
    `${fmt(x + r)} ${fmt(y + h)} l`,
    `${fmt(x + r - k)} ${fmt(y + h)} ${fmt(x)} ${fmt(y + h - r + k)} ${fmt(x)} ${fmt(y + h - r)} c`,
    `${fmt(x)} ${fmt(y + r)} l`,
    `${fmt(x)} ${fmt(y + r - k)} ${fmt(x + r - k)} ${fmt(y)} ${fmt(x + r)} ${fmt(y)} c`,
    'h',
  ].join('\n');
}

function buildCloudOps(x: number, y: number, w: number, h: number): string {
  const safeW = Math.max(12, w);
  const safeH = Math.max(12, h);
  const step = Math.max(10, Math.min(20, Math.min(safeW, safeH) / 3));
  const cols = Math.max(2, Math.round(safeW / step));
  const rows = Math.max(2, Math.round(safeH / step));
  const dx = safeW / cols;
  const dy = safeH / rows;
  const bulgeX = dx * 0.36;
  const bulgeY = dy * 0.36;

  const ops: string[] = [`${fmt(x)} ${fmt(y + safeH)} m`];
  // Top left -> right (bulge up +Y)
  for (let i = 0; i < cols; i++) {
    const x1 = x + i * dx;
    const x2 = x1 + dx;
    ops.push(`${fmt(x1 + dx * 0.25)} ${fmt(y + safeH + bulgeX)} ${fmt(x2 - dx * 0.25)} ${fmt(y + safeH + bulgeX)} ${fmt(x2)} ${fmt(y + safeH)} c`);
  }
  // Right top -> bottom (bulge right +X)
  for (let i = 0; i < rows; i++) {
    const y1 = y + safeH - i * dy;
    const y2 = y1 - dy;
    ops.push(`${fmt(x + safeW + bulgeY)} ${fmt(y1 - dy * 0.25)} ${fmt(x + safeW + bulgeY)} ${fmt(y2 + dy * 0.25)} ${fmt(x + safeW)} ${fmt(y2)} c`);
  }
  // Bottom right -> left (bulge down -Y)
  for (let i = 0; i < cols; i++) {
    const x1 = x + safeW - i * dx;
    const x2 = x1 - dx;
    ops.push(`${fmt(x1 - dx * 0.25)} ${fmt(y - bulgeX)} ${fmt(x2 + dx * 0.25)} ${fmt(y - bulgeX)} ${fmt(x2)} ${fmt(y)} c`);
  }
  // Left bottom -> top (bulge left -X)
  for (let i = 0; i < rows; i++) {
    const y1 = y + i * dy;
    const y2 = y1 + dy;
    ops.push(`${fmt(x - bulgeY)} ${fmt(y1 + dy * 0.25)} ${fmt(x - bulgeY)} ${fmt(y2 - dy * 0.25)} ${fmt(x)} ${fmt(y2)} c`);
  }
  ops.push('h');
  return ops.join('\n');
}

function buildSquigglyOps(x1: number, x2: number, y: number, amp = 1.8, period = 5): string {
  const start = Math.min(x1, x2);
  const end = Math.max(x1, x2);
  if (end - start < 2) return `${fmt(start)} ${fmt(y)} m ${fmt(end)} ${fmt(y)} l`;
  const half = Math.max(2, period / 2);
  const ops: string[] = [`${fmt(start)} ${fmt(y)} m`];
  let cx = start;
  let sign = 1;
  while (cx < end) {
    const nx = Math.min(end, cx + half);
    const mx = (cx + nx) / 2;
    ops.push(`${fmt(mx)} ${fmt(y + sign * amp)} ${fmt(mx)} ${fmt(y + sign * amp)} ${fmt(nx)} ${fmt(y)} c`);
    cx = nx;
    sign *= -1;
  }
  return ops.join('\n');
}

function shouldStripExistingAnnotation(doc: PDFDocument, refOrDict: unknown): boolean {
  const dict = doc.context.lookupMaybe(refOrDict as PDFRef, PDFDict);
  if (!dict) return false;

  // Always strip previously written eSZ annotations so re-saves never duplicate
  const nm = dict.get(PDFName.of('NM'));
  if (nm instanceof PDFString && nm.decodeText().startsWith(ESZ_ANNOT_NM_PREFIX)) {
    return true;
  }
  if (dict.has(PDFName.of('ESZData'))) {
    return true;
  }

  const subtypeObj = dict.get(PDFName.of('Subtype'));
  const subtype = subtypeObj instanceof PDFName ? subtypeObj.decodeText() : '';

  // Keep AcroForm /Widget and native third-party /Link untouched
  if (subtype === 'Widget' || subtype === 'Link') {
    return false;
  }
  // Strip /Popup belonging to stripped /Text annotations (they will be recreated cleanly)
  if (subtype === 'Popup') {
    return true;
  }
  return EDITABLE_SUBTYPES.has(subtype);
}

function serializeEszPayload(ann: PdfAnnotationItem): string {
  // Omit huge redundant fields if not needed, keep all geometry/style/thread metadata lossless
  const payload = {
    v: 1,
    id: ann.id,
    tool: ann.tool,
    x: ann.x,
    y: ann.y,
    width: ann.width,
    height: ann.height,
    color: ann.color,
    opacity: ann.opacity,
    strokeWidth: ann.strokeWidth,
    text: ann.text,
    points: ann.points,
    rotation: ann.rotation,
    zIndex: ann.zIndex,
    locked: ann.locked,
    createdAt: ann.createdAt,
    updatedAt: ann.updatedAt,
    author: ann.author,
    fillColor: ann.fillColor,
    strokeColor: ann.strokeColor,
    strokeStyle: ann.strokeStyle,
    lineEndStart: ann.lineEndStart,
    lineEndEnd: ann.lineEndEnd,
    fontFamily: ann.fontFamily,
    fontSize: ann.fontSize,
    bold: ann.bold,
    italic: ann.italic,
    underline: ann.underline,
    align: ann.align,
    lineHeight: ann.lineHeight,
    linkTarget: ann.linkTarget,
    quadPoints: ann.quadPoints,
    replies: ann.replies,
    status: ann.status,
    groupId: ann.groupId,
    borderRadius: ann.borderRadius,
    leaderPoints: ann.leaderPoints,
    startPoint: ann.startPoint,
    endPoint: ann.endPoint,
    flipX: ann.flipX,
    flipY: ann.flipY,
    crop: ann.crop,
    lockAspectRatio: ann.lockAspectRatio,
    blendMode: ann.blendMode,
    smoothing: ann.smoothing,
    selectedText: ann.selectedText,
    measureScale: ann.measureScale,
    stampName: ann.stampName,
    imageDataUrl: ann.imageDataUrl,
  };
  return encodeUtf8Base64(JSON.stringify(payload));
}

function mapToolToPdfSubtype(tool: PdfAnnotationItem['tool']): string {
  switch (tool) {
    case 'highlight':
      return 'Highlight';
    case 'underline':
      return 'Underline';
    case 'strikethrough':
      return 'StrikeOut';
    case 'squiggly':
      return 'Squiggly';
    case 'sticky':
      return 'Text';
    case 'text':
    case 'callout':
      return 'FreeText';
    case 'freehand':
    case 'highlighter-pen':
      return 'Ink';
    case 'rect':
    case 'rounded-rect':
      return 'Square';
    case 'ellipse':
      return 'Circle';
    case 'line':
    case 'arrow':
    case 'measure-distance':
      return 'Line';
    case 'polygon':
    case 'cloud':
    case 'measure-area':
      return 'Polygon';
    case 'polyline':
      return 'PolyLine';
    case 'stamp':
    case 'image':
    case 'signature':
      return 'Stamp';
    case 'link':
      return 'Link';
    case 'redact':
      return 'Square';
    default:
      return 'Square';
  }
}

/**
 * Writes annotations as real ISO 32000 PDF annotation dictionaries with `/AP /N`
 * Form XObject appearance streams so Adobe Acrobat, Chrome, macOS Preview, and
 * eSZ OFFICE all render them accurately AND eSZ can reload them for continued editing.
 */
export async function writePdfAnnotationsToBytes(
  pdfBytes: Uint8Array,
  annotations: PdfAnnotationItem[],
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  const fontManager = new PdfFontManager(doc, 'Liberation Sans');
  const fallbackFont = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();

  const sortedByZ = [...annotations]
    .map((a, i) => migratePdfAnnotation(a, i + 1))
    .sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0));

  for (let pageIdx = 0; pageIdx < pages.length; pageIdx++) {
    const page: PDFPage = pages[pageIdx];
    const {width: pageW, height: pageH} = page.getSize();
    const rotation = normalizeRotation(page.getRotation().angle);
    const pageAnns = sortedByZ.filter((a) => a.pageIndex === pageIdx);

    // Filter existing /Annots: preserve /Widget & third-party /Link, replace managed/editable ones
    const existingAnnots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    const nextAnnots = PDFArray.withContext(doc.context);
    if (existingAnnots) {
      for (let i = 0; i < existingAnnots.size(); i++) {
        const entry = existingAnnots.get(i);
        if (!shouldStripExistingAnnotation(doc, entry)) {
          nextAnnots.push(entry);
        }
      }
    }

    for (const ann of pageAnns) {
      // Phase 2 page-content tools (add-text, whiteout) commit directly to page content streams
      if (ann.tool === 'add-text' || ann.tool === 'whiteout') {
        continue;
      }
      const subtype = mapToolToPdfSubtype(ann.tool);
      const annotDict = PDFDict.withContext(doc.context);
      annotDict.set(PDFName.of('Type'), PDFName.of('Annot'));
      annotDict.set(PDFName.of('Subtype'), PDFName.of(subtype));
      annotDict.set(PDFName.of('F'), PDFNumber.of(4)); // Print flag (bit 3)
      annotDict.set(PDFName.of('NM'), PDFString.of(`${ESZ_ANNOT_NM_PREFIX}${ann.id}`));
      annotDict.set(PDFName.of('T'), PDFHexString.fromText(ann.author || 'Local User'));
      annotDict.set(PDFName.of('M'), PDFString.of(formatPdfDate(ann.updatedAt || Date.now())));
      annotDict.set(PDFName.of('CreationDate'), PDFString.of(formatPdfDate(ann.createdAt || Date.now())));
      annotDict.set(PDFName.of('CA'), PDFNumber.of(Number((ann.opacity ?? 1).toFixed(3))));
      annotDict.set(PDFName.of('ESZData'), PDFString.of(serializeEszPayload(ann)));

      if (ann.text || ann.selectedText) {
        annotDict.set(PDFName.of('Contents'), PDFHexString.fromText(ann.text || ann.selectedText || ''));
      }

      const primaryRgb = parseHexToUnitRgb(ann.color) ?? [0.11, 0.31, 0.85];
      const strokeRgb = parseHexToUnitRgb(ann.strokeColor ?? ann.color);
      const fillRgb = parseHexToUnitRgb(ann.fillColor);

      if (strokeRgb) {
        annotDict.set(PDFName.of('C'), makePdfNumberArray(doc, strokeRgb));
      } else {
        annotDict.set(PDFName.of('C'), makePdfNumberArray(doc, primaryRgb));
      }
      if (fillRgb && (subtype === 'Square' || subtype === 'Circle' || subtype === 'Polygon' || subtype === 'Line')) {
        annotDict.set(PDFName.of('IC'), makePdfNumberArray(doc, fillRgb));
      }

      const sw = Math.max(0.5, ann.strokeWidth || 2);
      const bsDict = PDFDict.withContext(doc.context);
      bsDict.set(PDFName.of('W'), PDFNumber.of(ann.tool === 'link' ? 0 : sw));
      if (ann.strokeStyle === 'dashed' || ann.strokeStyle === 'dotted') {
        bsDict.set(PDFName.of('S'), PDFName.of('D'));
        bsDict.set(
          PDFName.of('D'),
          makePdfNumberArray(doc, ann.strokeStyle === 'dashed' ? [sw * 3, sw * 2] : [sw, sw * 1.8]),
        );
      } else {
        bsDict.set(PDFName.of('S'), PDFName.of('S'));
      }
      annotDict.set(PDFName.of('BS'), bsDict);

      // Compute primary PDF Rect
      let rect = displayRectToPdfRect(
        {x: ann.x, y: ann.y, width: ann.width, height: ann.height},
        pageW,
        pageH,
        rotation,
      );
      const pad = Math.max(4, sw * 2);
      let apRef: PDFRef | null = null;

      // 1. Text Markup annotations (Highlight, Underline, StrikeOut, Squiggly)
      if (
        ann.tool === 'highlight' ||
        ann.tool === 'underline' ||
        ann.tool === 'strikethrough' ||
        ann.tool === 'squiggly'
      ) {
        const quads =
          ann.quadPoints && ann.quadPoints.length > 0
            ? ann.quadPoints
            : ([
                [
                  ann.x,
                  ann.y,
                  ann.x + ann.width,
                  ann.y,
                  ann.x,
                  ann.y + ann.height,
                  ann.x + ann.width,
                  ann.y + ann.height,
                ],
              ] as NonNullable<PdfAnnotationItem['quadPoints']>);

        const pdfQuads = displayQuadsToPdfQuadPoints(quads, pageW, pageH, rotation);
        annotDict.set(PDFName.of('QuadPoints'), makePdfNumberArray(doc, pdfQuads));

        // Expand rect to cover all quads
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (let i = 0; i < pdfQuads.length; i += 2) {
          minX = Math.min(minX, pdfQuads[i]);
          maxX = Math.max(maxX, pdfQuads[i]);
          minY = Math.min(minY, pdfQuads[i + 1]);
          maxY = Math.max(maxY, pdfQuads[i + 1]);
        }
        if (Number.isFinite(minX)) {
          rect = [minX - 2, minY - 2, maxX + 2, maxY + 2];
        }

        const [r, g, b] = primaryRgb;
        const ops: string[] = ['q', '/GS1 gs'];
        for (let i = 0; i + 7 < pdfQuads.length; i += 8) {
          const xs = [pdfQuads[i], pdfQuads[i + 2], pdfQuads[i + 4], pdfQuads[i + 6]];
          const ys = [pdfQuads[i + 1], pdfQuads[i + 3], pdfQuads[i + 5], pdfQuads[i + 7]];
          const qx1 = Math.min(...xs);
          const qx2 = Math.max(...xs);
          const qy1 = Math.min(...ys);
          const qy2 = Math.max(...ys);

          if (ann.tool === 'highlight') {
            ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} rg`);
            ops.push(`${fmt(qx1)} ${fmt(qy1)} ${fmt(qx2 - qx1)} ${fmt(qy2 - qy1)} re f`);
          } else if (ann.tool === 'underline') {
            ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} RG ${fmt(Math.max(1.2, sw))} w`);
            ops.push(`${fmt(qx1)} ${fmt(qy1 + 1.5)} m ${fmt(qx2)} ${fmt(qy1 + 1.5)} l S`);
          } else if (ann.tool === 'strikethrough') {
            const midY = (qy1 + qy2) / 2;
            ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} RG ${fmt(Math.max(1.2, sw))} w`);
            ops.push(`${fmt(qx1)} ${fmt(midY)} m ${fmt(qx2)} ${fmt(midY)} l S`);
          } else if (ann.tool === 'squiggly') {
            ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} RG ${fmt(Math.max(1, sw * 0.85))} w`);
            ops.push(buildSquigglyOps(qx1, qx2, qy1 + 2, 1.8, 5));
            ops.push('S');
          }
        }
        ops.push('Q');
        apRef = createAppearanceFormStream(doc, rect, ops.join('\n'), {
          opacity: ann.tool === 'highlight' ? ann.opacity ?? 0.38 : ann.opacity ?? 1,
          multiply: ann.tool === 'highlight',
        });
      }

      // 2. Sticky Note (/Text + linked /Popup)
      else if (ann.tool === 'sticky') {
        const pt = displayPointToPdfPagePoint({x: ann.x, y: ann.y}, pageW, pageH, rotation);
        const iconSize = 20;
        rect = [pt.x, pt.y - iconSize, pt.x + iconSize, pt.y];
        annotDict.set(PDFName.of('Name'), PDFName.of('Comment'));
        annotDict.set(PDFName.of('Open'), doc.context.obj(false));

        const noteFill = fillRgb ?? [0.996, 0.941, 0.541];
        const noteStroke = strokeRgb ?? [0.851, 0.467, 0.024];
        const ops = [
          'q',
          '/GS1 gs',
          `${fmt(noteFill[0])} ${fmt(noteFill[1])} ${fmt(noteFill[2])} rg`,
          `${fmt(noteStroke[0])} ${fmt(noteStroke[1])} ${fmt(noteStroke[2])} RG`,
          '1.2 w',
          buildRoundedRectOps(rect[0] + 1, rect[1] + 1, iconSize - 2, iconSize - 2, 3),
          'B',
          `${fmt(rect[0] + 5)} ${fmt(rect[1] + 13)} m ${fmt(rect[0] + 15)} ${fmt(rect[1] + 13)} l`,
          `${fmt(rect[0] + 5)} ${fmt(rect[1] + 9)} m ${fmt(rect[0] + 15)} ${fmt(rect[1] + 9)} l`,
          `${fmt(rect[0] + 5)} ${fmt(rect[1] + 5)} m ${fmt(rect[0] + 11)} ${fmt(rect[1] + 5)} l`,
          'S',
          'Q',
        ].join('\n');
        apRef = createAppearanceFormStream(doc, rect, ops, {opacity: ann.opacity ?? 1});

        // Create companion /Popup dictionary
        const popupDict = PDFDict.withContext(doc.context);
        popupDict.set(PDFName.of('Type'), PDFName.of('Annot'));
        popupDict.set(PDFName.of('Subtype'), PDFName.of('Popup'));
        popupDict.set(
          PDFName.of('Rect'),
          makePdfNumberArray(doc, [rect[2] + 6, Math.max(12, rect[1] - 80), Math.min(pageW - 12, rect[2] + 186), rect[3]]),
        );
        popupDict.set(PDFName.of('Open'), doc.context.obj(false));
        const popupRef = doc.context.register(popupDict);
        annotDict.set(PDFName.of('Popup'), popupRef);
        // Parent link set after annotRef is registered below
        annotDict.set(PDFName.of('__pendingPopup'), popupRef);
      }

      // 3. FreeText & Callout
      else if (ann.tool === 'text' || ann.tool === 'callout') {
        const fontSize = Math.max(6, Math.min(96, ann.fontSize ?? 13));
        let pdfFont: PDFFont = fallbackFont;
        try {
          pdfFont = await fontManager.getFont(ann.fontFamily, Boolean(ann.bold), Boolean(ann.italic));
        } catch {
          pdfFont = fallbackFont;
        }
        const safeText = fontManager.sanitizeTextForFont(ann.text || '', pdfFont);
        const [tr, tg, tb] = primaryRgb;
        annotDict.set(PDFName.of('DA'), PDFString.of(`/F1 ${fmt(fontSize)} Tf ${fmt(tr)} ${fmt(tg)} ${fmt(tb)} rg`));
        annotDict.set(PDFName.of('Q'), PDFNumber.of(ann.align === 'center' ? 1 : ann.align === 'right' ? 2 : 0));

        const boxRect = [...rect] as [number, number, number, number];
        let leaderPdfPts: Array<{x: number; y: number}> = [];
        if (ann.tool === 'callout' && ann.leaderPoints && ann.leaderPoints.length >= 2) {
          annotDict.set(PDFName.of('IT'), PDFName.of('FreeTextCallout'));
          leaderPdfPts = ann.leaderPoints.map((p) => displayPointToPdfPagePoint(p, pageW, pageH, rotation));
          const clArr: number[] = [];
          for (const lp of leaderPdfPts) {
            clArr.push(lp.x, lp.y);
            rect[0] = Math.min(rect[0], lp.x - 8);
            rect[1] = Math.min(rect[1], lp.y - 8);
            rect[2] = Math.max(rect[2], lp.x + 8);
            rect[3] = Math.max(rect[3], lp.y + 8);
          }
          annotDict.set(PDFName.of('CL'), makePdfNumberArray(doc, clArr));
          annotDict.set(
            PDFName.of('LE'),
            PDFName.of(mapLineEndToPdfName(ann.lineEndEnd || 'arrow')),
          );
        }

        const bx = boxRect[0];
        const by = boxRect[1];
        const bw = Math.max(24, boxRect[2] - boxRect[0]);
        const bh = Math.max(18, boxRect[3] - boxRect[1]);
        const ops: string[] = ['q', '/GS1 gs'];

        // Draw leader line for callout
        if (leaderPdfPts.length >= 2) {
          const lStroke = strokeRgb ?? primaryRgb;
          ops.push(`${fmt(lStroke[0])} ${fmt(lStroke[1])} ${fmt(lStroke[2])} RG ${fmt(sw)} w`);
          const start = leaderPdfPts[0];
          const knee = leaderPdfPts[1];
          const attachX = knee.x < bx ? bx : knee.x > bx + bw ? bx + bw : bx + bw / 2;
          const attachY = by + bh / 2;
          ops.push(`${fmt(attachX)} ${fmt(attachY)} m ${fmt(knee.x)} ${fmt(knee.y)} l ${fmt(start.x)} ${fmt(start.y)} l S`);
          ops.push(buildLineEndingOps(start.x, start.y, knee.x, knee.y, ann.lineEndEnd || 'arrow', sw, lStroke));
        }

        // Box background & border
        if (fillRgb || strokeRgb) {
          if (fillRgb) ops.push(`${fmt(fillRgb[0])} ${fmt(fillRgb[1])} ${fmt(fillRgb[2])} rg`);
          if (strokeRgb) {
            ops.push(`${fmt(strokeRgb[0])} ${fmt(strokeRgb[1])} ${fmt(strokeRgb[2])} RG ${fmt(sw)} w ${buildDashOp(ann.strokeStyle, sw)}`);
          }
          ops.push(buildRoundedRectOps(bx, by, bw, bh, ann.tool === 'callout' ? 4 : ann.borderRadius ?? 0));
          ops.push(fillRgb && strokeRgb ? 'B' : fillRgb ? 'f' : 'S');
        }

        // Render text lines — use HarfBuzz Canvas PNG XObject fallback for Tamil & complex Unicode scripts
        let complexTextImage: PDFImage | undefined;
        const rawText = ann.text || '';
        if (containsComplexUnicode(rawText)) {
          const pngBytes = renderUnicodeTextToPngBytes({
            text: rawText,
            widthPt: bw,
            heightPt: bh,
            fontFamily: ann.fontFamily,
            fontSizePt: fontSize,
            colorHex: ann.color || '#0F172A',
            bold: Boolean(ann.bold),
            italic: Boolean(ann.italic),
            underline: Boolean(ann.underline),
            align: ann.align ?? 'left',
            lineHeight: ann.lineHeight ?? 1.35,
          });
          if (pngBytes) {
            try {
              complexTextImage = await doc.embedPng(pngBytes);
              ops.push(`q ${fmt(bw)} 0 0 ${fmt(bh)} ${fmt(bx)} ${fmt(by)} cm /Im1 Do Q`);
            } catch {
              complexTextImage = undefined;
            }
          }
        }

        if (!complexTextImage) {
          const padX = 5;
          const padY = 4;
          const lineHeightPt = fontSize * (ann.lineHeight ?? 1.35);
          const lines = wrapFontText(safeText, pdfFont, fontSize, Math.max(20, bw - padX * 2));
          let cursorY = by + bh - padY - fontSize * 0.85;
          ops.push(`${fmt(tr)} ${fmt(tg)} ${fmt(tb)} rg`);
          for (const line of lines) {
            if (cursorY < by - fontSize) break;
            if (line) {
              let lineW = 0;
              try {
                lineW = pdfFont.widthOfTextAtSize(line, fontSize);
              } catch {
                lineW = line.length * fontSize * 0.55;
              }
              let textX = bx + padX;
              if (ann.align === 'center') textX = bx + Math.max(padX, (bw - lineW) / 2);
              else if (ann.align === 'right') textX = bx + Math.max(padX, bw - padX - lineW);

              const encoded = pdfFont.encodeText(line).toString();
              ops.push(`BT /F1 ${fmt(fontSize)} Tf 1 0 0 1 ${fmt(textX)} ${fmt(cursorY)} Tm ${encoded} Tj ET`);
              if (ann.underline) {
                ops.push(`${fmt(tr)} ${fmt(tg)} ${fmt(tb)} RG 0.8 w ${fmt(textX)} ${fmt(cursorY - 1.5)} m ${fmt(textX + lineW)} ${fmt(cursorY - 1.5)} l S`);
              }
            }
            cursorY -= lineHeightPt;
          }
        }
        ops.push('Q');
        apRef = createAppearanceFormStream(doc, rect, ops.join('\n'), {
          opacity: ann.opacity ?? 1,
          font: complexTextImage ? undefined : pdfFont,
          image: complexTextImage,
        });
      }

      // 4. Ink (Freehand & Highlighter Pen)
      else if ((ann.tool === 'freehand' || ann.tool === 'highlighter-pen') && ann.points && ann.points.length > 1) {
        const pdfPts = ann.points.map((p) => displayPointToPdfPagePoint(p, pageW, pageH, rotation));
        const inkList = PDFArray.withContext(doc.context);
        const strokeNums: number[] = [];
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const p of pdfPts) {
          strokeNums.push(p.x, p.y);
          minX = Math.min(minX, p.x);
          maxX = Math.max(maxX, p.x);
          minY = Math.min(minY, p.y);
          maxY = Math.max(maxY, p.y);
        }
        inkList.push(makePdfNumberArray(doc, strokeNums));
        annotDict.set(PDFName.of('InkList'), inkList);
        rect = [minX - pad, minY - pad, maxX + pad, maxY + pad];

        const [r, g, b] = strokeRgb ?? primaryRgb;
        const ops: string[] = [
          'q',
          '/GS1 gs',
          `${fmt(r)} ${fmt(g)} ${fmt(b)} RG`,
          `${fmt(sw)} w 1 J 1 j`,
          `${fmt(pdfPts[0].x)} ${fmt(pdfPts[0].y)} m`,
        ];
        for (let i = 1; i < pdfPts.length; i++) {
          ops.push(`${fmt(pdfPts[i].x)} ${fmt(pdfPts[i].y)} l`);
        }
        ops.push('S', 'Q');
        apRef = createAppearanceFormStream(doc, rect, ops.join('\n'), {
          opacity: ann.opacity ?? (ann.tool === 'highlighter-pen' ? 0.38 : 1),
          multiply: ann.tool === 'highlighter-pen' || ann.blendMode === 'multiply',
        });
      }

      // 5. Shapes: Rect, Rounded Rect, Ellipse, Redact
      else if (
        ann.tool === 'rect' ||
        ann.tool === 'rounded-rect' ||
        ann.tool === 'ellipse' ||
        ann.tool === 'redact'
      ) {
        const [x1, y1, x2, y2] = rect;
        const w = Math.max(4, x2 - x1);
        const h = Math.max(4, y2 - y1);
        rect = [x1 - pad, y1 - pad, x2 + pad, y2 + pad];

        const effFill = ann.tool === 'redact' ? ([0, 0, 0] as [number, number, number]) : fillRgb;
        const effStroke = ann.tool === 'redact' ? null : strokeRgb ?? primaryRgb;
        const ops: string[] = ['q', '/GS1 gs'];
        if (effFill) ops.push(`${fmt(effFill[0])} ${fmt(effFill[1])} ${fmt(effFill[2])} rg`);
        if (effStroke) {
          ops.push(`${fmt(effStroke[0])} ${fmt(effStroke[1])} ${fmt(effStroke[2])} RG ${fmt(sw)} w ${buildDashOp(ann.strokeStyle, sw)}`);
        }
        if (ann.tool === 'ellipse') {
          ops.push(buildEllipseOps(x1 + w / 2, y1 + h / 2, w / 2, h / 2));
        } else {
          ops.push(buildRoundedRectOps(x1, y1, w, h, ann.tool === 'rounded-rect' ? ann.borderRadius ?? 10 : 0));
        }
        ops.push(effFill && effStroke ? 'B' : effFill ? 'f' : 'S');
        ops.push('Q');
        apRef = createAppearanceFormStream(doc, rect, ops.join('\n'), {opacity: ann.opacity ?? 1});
      }

      // 6. Line, Arrow, Distance Measurement
      else if (ann.tool === 'line' || ann.tool === 'arrow' || ann.tool === 'measure-distance') {
        const sp = ann.startPoint ?? {x: ann.x, y: ann.y};
        const ep = ann.endPoint ?? {x: ann.x + ann.width, y: ann.y + ann.height};
        const p1 = displayPointToPdfPagePoint(sp, pageW, pageH, rotation);
        const p2 = displayPointToPdfPagePoint(ep, pageW, pageH, rotation);
        annotDict.set(PDFName.of('L'), makePdfNumberArray(doc, [p1.x, p1.y, p2.x, p2.y]));

        const leArr = PDFArray.withContext(doc.context);
        leArr.push(PDFName.of(mapLineEndToPdfName(ann.lineEndStart)));
        leArr.push(PDFName.of(mapLineEndToPdfName(ann.lineEndEnd ?? (ann.tool === 'arrow' ? 'arrow' : 'none'))));
        annotDict.set(PDFName.of('LE'), leArr);

        const extraPad = Math.max(18, sw * 4);
        rect = [
          Math.min(p1.x, p2.x) - extraPad,
          Math.min(p1.y, p2.y) - extraPad,
          Math.max(p1.x, p2.x) + extraPad,
          Math.max(p1.y, p2.y) + extraPad,
        ];

        const [r, g, b] = strokeRgb ?? primaryRgb;
        const ops: string[] = [
          'q',
          '/GS1 gs',
          `${fmt(r)} ${fmt(g)} ${fmt(b)} RG ${fmt(sw)} w 1 J ${buildDashOp(ann.strokeStyle, sw)}`,
          `${fmt(p1.x)} ${fmt(p1.y)} m ${fmt(p2.x)} ${fmt(p2.y)} l S`,
          buildLineEndingOps(p1.x, p1.y, p2.x, p2.y, ann.lineEndStart, sw, [r, g, b]),
          buildLineEndingOps(
            p2.x,
            p2.y,
            p1.x,
            p1.y,
            ann.lineEndEnd ?? (ann.tool === 'arrow' ? 'arrow' : 'none'),
            sw,
            [r, g, b],
          ),
        ];

        let measureFont: PDFFont | undefined;
        if (ann.tool === 'measure-distance') {
          const {formatted} = computeDistanceMeasurement(sp, ep, pageW, pageH, ann.measureScale);
          const label = ann.text || formatted;
          measureFont = fallbackFont;
          const midX = (p1.x + p2.x) / 2;
          const midY = (p1.y + p2.y) / 2 + 6;
          const encoded = measureFont.encodeText(label).toString();
          ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} rg BT /F1 9 Tf 1 0 0 1 ${fmt(midX - 18)} ${fmt(midY)} Tm ${encoded} Tj ET`);
        }

        ops.push('Q');
        apRef = createAppearanceFormStream(doc, rect, ops.join('\n'), {
          opacity: ann.opacity ?? 1,
          font: measureFont,
        });
      }

      // 7. Polygon, PolyLine, Cloud, Area Measurement
      else if (
        ann.tool === 'polygon' ||
        ann.tool === 'polyline' ||
        ann.tool === 'cloud' ||
        ann.tool === 'measure-area'
      ) {
        const [r, g, b] = strokeRgb ?? primaryRgb;
        const ops: string[] = ['q', '/GS1 gs'];
        let measureFont: PDFFont | undefined;

        if (ann.tool === 'cloud') {
          const beDict = PDFDict.withContext(doc.context);
          beDict.set(PDFName.of('S'), PDFName.of('C'));
          beDict.set(PDFName.of('I'), PDFNumber.of(2));
          annotDict.set(PDFName.of('BE'), beDict);

          const [x1, y1, x2, y2] = rect;
          const w = Math.max(12, x2 - x1);
          const h = Math.max(12, y2 - y1);
          rect = [x1 - 14, y1 - 14, x2 + 14, y2 + 14];
          if (fillRgb) ops.push(`${fmt(fillRgb[0])} ${fmt(fillRgb[1])} ${fmt(fillRgb[2])} rg`);
          ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} RG ${fmt(sw)} w ${buildDashOp(ann.strokeStyle, sw)}`);
          ops.push(buildCloudOps(x1, y1, w, h));
          ops.push(fillRgb ? 'B' : 'S');
        } else if (ann.points && ann.points.length >= 2) {
          const pdfPts = ann.points.map((p) => displayPointToPdfPagePoint(p, pageW, pageH, rotation));
          const verts: number[] = [];
          let minX = Infinity;
          let minY = Infinity;
          let maxX = -Infinity;
          let maxY = -Infinity;
          for (const p of pdfPts) {
            verts.push(p.x, p.y);
            minX = Math.min(minX, p.x);
            maxX = Math.max(maxX, p.x);
            minY = Math.min(minY, p.y);
            maxY = Math.max(maxY, p.y);
          }
          annotDict.set(PDFName.of('Vertices'), makePdfNumberArray(doc, verts));
          rect = [minX - pad - 12, minY - pad - 12, maxX + pad + 12, maxY + pad + 12];

          const isClosed = ann.tool !== 'polyline';
          if (isClosed && fillRgb) {
            ops.push(`${fmt(fillRgb[0])} ${fmt(fillRgb[1])} ${fmt(fillRgb[2])} rg`);
          }
          ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} RG ${fmt(sw)} w 1 j ${buildDashOp(ann.strokeStyle, sw)}`);
          ops.push(`${fmt(pdfPts[0].x)} ${fmt(pdfPts[0].y)} m`);
          for (let i = 1; i < pdfPts.length; i++) {
            ops.push(`${fmt(pdfPts[i].x)} ${fmt(pdfPts[i].y)} l`);
          }
          if (isClosed) {
            ops.push('h', fillRgb ? 'B' : 'S');
          } else {
            ops.push('S');
          }

          if (ann.tool === 'measure-area' && ann.points.length >= 3) {
            const {formatted} = computePolygonAreaPerimeter(ann.points, pageW, pageH, ann.measureScale);
            const label = ann.text || formatted;
            measureFont = fallbackFont;
            const cx = (minX + maxX) / 2;
            const cy = (minY + maxY) / 2;
            const encoded = measureFont.encodeText(label).toString();
            ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} rg BT /F1 9 Tf 1 0 0 1 ${fmt(cx - 28)} ${fmt(cy)} Tm ${encoded} Tj ET`);
          }
        }
        ops.push('Q');
        apRef = createAppearanceFormStream(doc, rect, ops.join('\n'), {
          opacity: ann.opacity ?? 1,
          font: measureFont,
        });
      }

      // 8. Stamp, Image, Signature (/Stamp with Form XObject appearance)
      else if (ann.tool === 'stamp' || ann.tool === 'image' || ann.tool === 'signature') {
        annotDict.set(PDFName.of('Name'), PDFName.of(ann.stampName || 'Draft'));
        const [x1, y1, x2, y2] = rect;
        const w = Math.max(16, x2 - x1);
        const h = Math.max(16, y2 - y1);

        if (ann.imageDataUrl) {
          const decoded = dataUrlToBytes(ann.imageDataUrl);
          if (decoded) {
            try {
              const embeddedImg = decoded.isPng
                ? await doc.embedPng(decoded.bytes)
                : await doc.embedJpg(decoded.bytes);
              const flipX = ann.flipX ? -1 : 1;
              const flipY = ann.flipY ? -1 : 1;
              const tx = ann.flipX ? x1 + w : x1;
              const ty = ann.flipY ? y1 + h : y1;
              const ops = [
                'q',
                '/GS1 gs',
                `${fmt(flipX * w)} 0 0 ${fmt(flipY * h)} ${fmt(tx)} ${fmt(ty)} cm`,
                '/Im1 Do',
                'Q',
              ].join('\n');
              apRef = createAppearanceFormStream(doc, rect, ops, {
                opacity: ann.opacity ?? 1,
                image: embeddedImg,
              });
            } catch {
              // Skip invalid image stream
            }
          }
        } else {
          let stampFont: PDFFont = fallbackFont;
          try {
            stampFont = await fontManager.getFont('Liberation Sans', true, false);
          } catch {
            stampFont = fallbackFont;
          }
          const lines = (ann.text || 'APPROVED').split('\n').map((l) => fontManager.sanitizeTextForFont(l, stampFont));
          const [r, g, b] = primaryRgb;
          const mainSize = Math.max(9, Math.min(18, h * 0.42));
          const ops: string[] = [
            'q',
            '/GS1 gs',
            `${fmt(r)} ${fmt(g)} ${fmt(b)} RG 2 w`,
            buildRoundedRectOps(x1 + 1, y1 + 1, w - 2, h - 2, 4),
            'S',
            `${fmt(r)} ${fmt(g)} ${fmt(b)} rg`,
          ];
          const firstLine = lines[0] || 'STAMP';
          let tw = firstLine.length * mainSize * 0.58;
          try {
            tw = stampFont.widthOfTextAtSize(firstLine, mainSize);
          } catch {
            // fallback estimate
          }
          const tx = x1 + Math.max(6, (w - tw) / 2);
          const ty = lines.length > 1 ? y1 + h * 0.52 : y1 + (h - mainSize * 0.72) / 2;
          ops.push(`BT /F1 ${fmt(mainSize)} Tf 1 0 0 1 ${fmt(tx)} ${fmt(ty)} Tm ${stampFont.encodeText(firstLine).toString()} Tj ET`);
          if (lines[1]) {
            const subSize = Math.max(7, mainSize * 0.58);
            let subW = lines[1].length * subSize * 0.55;
            try {
              subW = stampFont.widthOfTextAtSize(lines[1], subSize);
            } catch {
              // fallback
            }
            const subX = x1 + Math.max(6, (w - subW) / 2);
            ops.push(`BT /F1 ${fmt(subSize)} Tf 1 0 0 1 ${fmt(subX)} ${fmt(y1 + h * 0.2)} Tm ${stampFont.encodeText(lines[1]).toString()} Tj ET`);
          }
          ops.push('Q');
          apRef = createAppearanceFormStream(doc, rect, ops.join('\n'), {
            opacity: ann.opacity ?? 0.9,
            font: stampFont,
          });
        }
      }

      // 9. Link annotation (strict URL allowlist: http:, https:, mailto: OR internal page)
      else if (ann.tool === 'link') {
        annotDict.set(PDFName.of('Border'), makePdfNumberArray(doc, [0, 0, 0]));
        if (ann.linkTarget?.type === 'url') {
          const safeUrl = sanitizePdfExternalUrl(ann.linkTarget.value);
          if (!safeUrl) {
            continue;
          }
          const action = PDFDict.withContext(doc.context);
          action.set(PDFName.of('Type'), PDFName.of('Action'));
          action.set(PDFName.of('S'), PDFName.of('URI'));
          action.set(PDFName.of('URI'), PDFString.of(safeUrl));
          annotDict.set(PDFName.of('A'), action);
        } else if (ann.linkTarget?.type === 'page') {
          const targetPageNum = Number.parseInt(ann.linkTarget.value, 10);
          if (Number.isFinite(targetPageNum) && targetPageNum >= 1 && targetPageNum <= pages.length) {
            const destArr = PDFArray.withContext(doc.context);
            destArr.push(pages[targetPageNum - 1].ref);
            destArr.push(PDFName.of('Fit'));
            annotDict.set(PDFName.of('Dest'), destArr);
          }
        }
      }

      annotDict.set(PDFName.of('Rect'), makePdfNumberArray(doc, rect));

      if (apRef) {
        const apDict = PDFDict.withContext(doc.context);
        apDict.set(PDFName.of('N'), apRef);
        annotDict.set(PDFName.of('AP'), apDict);
      }

      const pendingPopup = annotDict.get(PDFName.of('__pendingPopup'));
      if (pendingPopup) {
        annotDict.delete(PDFName.of('__pendingPopup'));
      }

      const annotRef = doc.context.register(annotDict);
      nextAnnots.push(annotRef);

      if (pendingPopup instanceof PDFRef) {
        const popupDict = doc.context.lookupMaybe(pendingPopup, PDFDict);
        if (popupDict) {
          popupDict.set(PDFName.of('Parent'), annotRef);
        }
        nextAnnots.push(pendingPopup);
      }
    }

    if (nextAnnots.size() > 0) {
      page.node.set(PDFName.of('Annots'), nextAnnots);
    } else if (existingAnnots) {
      page.node.delete(PDFName.of('Annots'));
    }
  }

  return doc.save();
}

/**
 * Strips all editable annotations from a PDF (preserving /Widget form fields and native third-party /Link)
 * before flattening so flattened copies never render duplicate annotations.
 */
async function stripEditableAnnotations(pdfBytes: Uint8Array): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  for (const page of doc.getPages()) {
    const existingAnnots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (!existingAnnots) continue;
    const kept = PDFArray.withContext(doc.context);
    for (let i = 0; i < existingAnnots.size(); i++) {
      const entry = existingAnnots.get(i);
      if (!shouldStripExistingAnnotation(doc, entry)) {
        kept.push(entry);
      }
    }
    if (kept.size() > 0) {
      page.node.set(PDFName.of('Annots'), kept);
    } else {
      page.node.delete(PDFName.of('Annots'));
    }
  }
  return doc.save();
}

/**
 * Hybrid Save Pipeline (Phase 0):
 * - 'editable': writes real ISO 32000 PDF annotation dictionaries + `/AP /N` appearance streams
 *   so every PDF viewer displays them AND reopening in eSZ keeps them fully editable.
 * - 'flattened': strips editable annotation dicts and bakes all annotations & overlays permanently
 *   into page content streams (ideal for printing or sharing immutable copies).
 */
export async function savePdfHybrid(
  pdfBytes: Uint8Array,
  annotations: PdfAnnotationItem[],
  options: {
    mode: PdfSaveMode;
    watermark?: PdfWatermarkConfig;
    headerFooter?: PdfHeaderFooterConfig;
    pageNumbers?: PdfPageNumberConfig;
    pageClearances?: Array<PdfPageTextClearance | null>;
  },
): Promise<Uint8Array> {
  const hasExtras = Boolean(
    options.watermark?.enabled || options.headerFooter?.enabled || options.pageNumbers?.enabled,
  );

  if (options.mode === 'flattened') {
    const stripped = await stripEditableAnnotations(pdfBytes);
    return bakeAnnotationsAndOverlays(stripped, annotations, {
      watermark: options.watermark,
      headerFooter: options.headerFooter,
      pageNumbers: options.pageNumbers,
      pageClearances: options.pageClearances,
    });
  }

  // Editable mode: bake optional page overlays (watermark/header/footer/page numbers) if enabled,
  // then write annotations as real editable PDF annotation dictionaries.
  const baseBytes = hasExtras
    ? await bakeAnnotationsAndOverlays(pdfBytes, [], {
        watermark: options.watermark,
        headerFooter: options.headerFooter,
        pageNumbers: options.pageNumbers,
        pageClearances: options.pageClearances,
      })
    : pdfBytes;

  return writePdfAnnotationsToBytes(baseBytes, annotations);
}
