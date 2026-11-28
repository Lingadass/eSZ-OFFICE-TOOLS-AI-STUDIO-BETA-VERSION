import {PDFArray, PDFDict, PDFDocument, PDFName, PDFRef, PDFString} from 'pdf-lib';
import type {PdfAnnotationItem} from './pdfTypes';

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

export function shouldStripExistingAnnotation(doc: PDFDocument, refOrDict: unknown): boolean {
  const dict = doc.context.lookupMaybe(refOrDict as PDFRef, PDFDict);
  if (!dict) return false;

  const nm = dict.get(PDFName.of('NM'));
  if (nm instanceof PDFString && nm.decodeText().startsWith(ESZ_ANNOT_NM_PREFIX)) {
    return true;
  }
  if (dict.has(PDFName.of('ESZData'))) {
    return true;
  }

  const subtypeObj = dict.get(PDFName.of('Subtype'));
  const subtype = subtypeObj instanceof PDFName ? subtypeObj.decodeText() : '';

  if (subtype === 'Widget' || subtype === 'Link') {
    return false;
  }
  if (subtype === 'Popup') {
    return true;
  }
  return EDITABLE_SUBTYPES.has(subtype);
}

export function serializeEszPayload(ann: PdfAnnotationItem): string {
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

export function mapToolToPdfSubtype(tool: PdfAnnotationItem['tool']): string {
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
 * Strips all editable annotations from a PDF (preserving /Widget form fields and native third-party /Link)
 * before flattening so flattened copies never render duplicate annotations.
 */
export async function stripEditableAnnotations(pdfBytes: Uint8Array): Promise<Uint8Array> {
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
