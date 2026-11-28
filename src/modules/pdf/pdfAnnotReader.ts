import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
} from 'pdf-lib';
import type {
  PdfAnnotationItem,
  PdfAnnotationItemTool,
  PdfLineEndStyle,
  PdfPoint,
} from './pdfTypes';
import {migratePdfAnnotation} from './pdfTypes';
import {
  pdfPagePointToDisplayPoint,
  pdfQuadPointsToDisplayQuads,
  pdfRectToDisplayRect,
} from './pdfCoordUtils';
import {normalizeRotation, sanitizePdfExternalUrl} from './pdfViewerUtils';
import {ESZ_ANNOT_NM_PREFIX} from './pdfAnnotWriter';

function decodeUtf8Base64(b64: string): string | null {
  try {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function readPdfText(obj: unknown): string {
  if (obj instanceof PDFHexString) {
    try {
      return obj.decodeText();
    } catch {
      return '';
    }
  }
  if (obj instanceof PDFString) {
    try {
      return obj.decodeText();
    } catch {
      return '';
    }
  }
  return '';
}

function readPdfNumberArray(doc: PDFDocument, obj: unknown): number[] {
  const arr = obj instanceof PDFArray ? obj : doc.context.lookupMaybe(obj as PDFRef, PDFArray);
  if (!arr) return [];
  const nums: number[] = [];
  for (let i = 0; i < arr.size(); i++) {
    const item = arr.lookup(i);
    if (item instanceof PDFNumber) {
      nums.push(item.asNumber());
    }
  }
  return nums;
}

function rgbArrayToHex(nums: number[], fallback = '#1D4ED8'): string {
  if (nums.length >= 3) {
    const toByte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
    const hex = (n: number) => toByte(n).toString(16).padStart(2, '0');
    return `#${hex(nums[0])}${hex(nums[1])}${hex(nums[2])}`.toUpperCase();
  }
  if (nums.length === 1) {
    const g = Math.max(0, Math.min(255, Math.round(nums[0] * 255)))
      .toString(16)
      .padStart(2, '0');
    return `#${g}${g}${g}`.toUpperCase();
  }
  return fallback;
}

function mapPdfLineEndName(obj: unknown): PdfLineEndStyle {
  if (!(obj instanceof PDFName)) return 'none';
  const name = obj.decodeText();
  if (name === 'OpenArrow' || name === 'ClosedArrow' || name === 'ROpenArrow' || name === 'RClosedArrow') {
    return 'arrow';
  }
  if (name === 'Circle') return 'dot';
  if (name === 'Square') return 'square';
  return 'none';
}

function mapPdfSubtypeToTool(subtype: string, dict: PDFDict, doc: PDFDocument): PdfAnnotationItemTool | null {
  switch (subtype) {
    case 'Highlight':
      return 'highlight';
    case 'Underline':
      return 'underline';
    case 'StrikeOut':
      return 'strikethrough';
    case 'Squiggly':
      return 'squiggly';
    case 'Text':
      return 'sticky';
    case 'FreeText': {
      const it = dict.get(PDFName.of('IT'));
      if (it instanceof PDFName && it.decodeText() === 'FreeTextCallout') return 'callout';
      return 'text';
    }
    case 'Ink':
      return 'freehand';
    case 'Square':
      return 'rect';
    case 'Circle':
      return 'ellipse';
    case 'Line': {
      const le = dict.lookupMaybe(PDFName.of('LE'), PDFArray);
      if (le && le.size() >= 2) {
        const end = mapPdfLineEndName(le.lookup(1));
        if (end === 'arrow') return 'arrow';
      }
      return 'line';
    }
    case 'Polygon': {
      const be = dict.lookupMaybe(PDFName.of('BE'), PDFDict);
      const s = be?.get(PDFName.of('S'));
      if (s instanceof PDFName && s.decodeText() === 'C') return 'cloud';
      return 'polygon';
    }
    case 'PolyLine':
      return 'polyline';
    case 'Stamp':
      return 'stamp';
    case 'Redact':
      return 'redact';
    case 'Link': {
      // Only import Link annotations that were created by eSZ (preserve native third-party PDF links in viewer)
      const nm = readPdfText(dict.get(PDFName.of('NM')));
      if (nm.startsWith(ESZ_ANNOT_NM_PREFIX) || dict.has(PDFName.of('ESZData'))) {
        return 'link';
      }
      return null;
    }
    default: {
      void doc;
      return null;
    }
  }
}

/**
 * Reads both eSZ-saved annotations (losslessly via `/ESZData`) and standard third-party
 * PDF annotations (Highlight, Underline, StrikeOut, Squiggly, Text, FreeText, Ink,
 * Square, Circle, Line, Polygon, PolyLine, Stamp) from raw PDF bytes into `PdfAnnotationItem[]`.
 * Correctly respects page rotation (0 / 90 / 180 / 270) and never throws on malformed dictionaries.
 */
export async function readPdfAnnotationsFromBytes(
  pdfBytes: Uint8Array,
): Promise<PdfAnnotationItem[]> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  } catch {
    return [];
  }

  const pages = doc.getPages();
  const pageRefToNumber = new Map<string, number>();
  pages.forEach((p, idx) => {
    pageRefToNumber.set(p.ref.toString(), idx + 1);
  });

  const results: PdfAnnotationItem[] = [];
  let fallbackZ = 1;

  for (let pageIdx = 0; pageIdx < pages.length; pageIdx++) {
    const page = pages[pageIdx];
    const cropBox = page.getCropBox();
    const originX = cropBox.x;
    const originY = cropBox.y;
    const pageW = cropBox.width;
    const pageH = cropBox.height;
    const rotation = normalizeRotation(page.getRotation().angle);
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (!annots) continue;

    for (let i = 0; i < annots.size(); i++) {
      const dict = doc.context.lookupMaybe(annots.get(i) as PDFRef, PDFDict);
      if (!dict) continue;

      const subtypeObj = dict.get(PDFName.of('Subtype'));
      const subtype = subtypeObj instanceof PDFName ? subtypeObj.decodeText() : '';
      if (!subtype || subtype === 'Widget' || subtype === 'Popup') continue;

      // Fast lossless path for eSZ-managed annotations
      const eszDataRaw = readPdfText(dict.get(PDFName.of('ESZData')));
      if (eszDataRaw) {
        const decodedJson = decodeUtf8Base64(eszDataRaw);
        if (decodedJson) {
          try {
            const parsed = JSON.parse(decodedJson) as Partial<PdfAnnotationItem> & {
              id?: string;
              tool?: PdfAnnotationItemTool;
            };
            if (parsed && parsed.tool) {
              // Sanitize any external link URL on read as defense-in-depth
              let safeLinkTarget = parsed.linkTarget;
              if (safeLinkTarget?.type === 'url') {
                const validated = sanitizePdfExternalUrl(safeLinkTarget.value);
                safeLinkTarget = validated ? {type: 'url', value: validated} : undefined;
              }
              results.push(
                migratePdfAnnotation(
                  {
                    ...parsed,
                    id: parsed.id || `pdf_${pageIdx}_${i}`,
                    pageIndex: pageIdx,
                    tool: parsed.tool,
                    linkTarget: safeLinkTarget,
                    importedFromPdf: true,
                  },
                  fallbackZ++,
                ),
              );
              continue;
            }
          } catch {
            // Fall through to standard ISO 32000 parser
          }
        }
      }

      // Standard ISO 32000 PDF annotation parsing (third-party PDFs created by Acrobat, Preview, Chrome, etc.)
      const tool = mapPdfSubtypeToTool(subtype, dict, doc);
      if (!tool) continue;

      const rectNums = readPdfNumberArray(doc, dict.get(PDFName.of('Rect')));
      if (rectNums.length < 4) continue;
      const box = pdfRectToDisplayRect(rectNums, pageW, pageH, rotation, originX, originY);

      const cNums = readPdfNumberArray(doc, dict.get(PDFName.of('C')));
      const icNums = readPdfNumberArray(doc, dict.get(PDFName.of('IC')));
      const color = rgbArrayToHex(cNums, tool === 'highlight' ? '#FACC15' : '#1D4ED8');
      const fillColor = icNums.length >= 1 ? rgbArrayToHex(icNums, 'transparent') : tool === 'highlight' ? color : 'transparent';

      const caObj = dict.get(PDFName.of('CA'));
      const opacity =
        caObj instanceof PDFNumber
          ? Math.max(0.05, Math.min(1, caObj.asNumber()))
          : tool === 'highlight'
            ? 0.38
            : 1;

      const bsDict = dict.lookupMaybe(PDFName.of('BS'), PDFDict);
      const wObj = bsDict?.get(PDFName.of('W'));
      const strokeWidth = wObj instanceof PDFNumber ? Math.max(0.5, wObj.asNumber()) : 2;
      const bsStyleObj = bsDict?.get(PDFName.of('S'));
      const strokeStyle = bsStyleObj instanceof PDFName && bsStyleObj.decodeText() === 'D' ? 'dashed' : 'solid';

      const contents = readPdfText(dict.get(PDFName.of('Contents')));
      const author = readPdfText(dict.get(PDFName.of('T'))) || 'PDF Author';
      const nm = readPdfText(dict.get(PDFName.of('NM')));
      const id = nm ? nm.replace(/^esz_/, '') : `pdf_${pageIdx}_${i}_${subtype.toLowerCase()}`;

      const item: Partial<PdfAnnotationItem> & {id: string; pageIndex: number; tool: PdfAnnotationItemTool} = {
        id,
        pageIndex: pageIdx,
        tool,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        color,
        strokeColor: tool === 'highlight' ? 'transparent' : color,
        fillColor,
        opacity,
        strokeWidth,
        strokeStyle,
        text: contents || undefined,
        author,
        importedFromPdf: true,
      };

      // Parse /QuadPoints for markup annotations
      if (tool === 'highlight' || tool === 'underline' || tool === 'strikethrough' || tool === 'squiggly') {
        const qpNums = readPdfNumberArray(doc, dict.get(PDFName.of('QuadPoints')));
        if (qpNums.length >= 8) {
          item.quadPoints = pdfQuadPointsToDisplayQuads(qpNums, pageW, pageH, rotation, originX, originY);
        }
      }

      // Parse /L and /LE for Line & Arrow
      if (tool === 'line' || tool === 'arrow') {
        const lNums = readPdfNumberArray(doc, dict.get(PDFName.of('L')));
        if (lNums.length >= 4) {
          item.startPoint = pdfPagePointToDisplayPoint({x: lNums[0], y: lNums[1]}, pageW, pageH, rotation, originX, originY);
          item.endPoint = pdfPagePointToDisplayPoint({x: lNums[2], y: lNums[3]}, pageW, pageH, rotation, originX, originY);
        }
        const leArr = dict.lookupMaybe(PDFName.of('LE'), PDFArray);
        if (leArr && leArr.size() >= 2) {
          item.lineEndStart = mapPdfLineEndName(leArr.lookup(0));
          item.lineEndEnd = mapPdfLineEndName(leArr.lookup(1));
        }
      }

      // Parse /InkList for Ink
      if (tool === 'freehand') {
        const inkList = dict.lookupMaybe(PDFName.of('InkList'), PDFArray);
        if (inkList && inkList.size() > 0) {
          const firstStroke = readPdfNumberArray(doc, inkList.get(0));
          const pts: PdfPoint[] = [];
          for (let j = 0; j + 1 < firstStroke.length; j += 2) {
            pts.push(pdfPagePointToDisplayPoint({x: firstStroke[j], y: firstStroke[j + 1]}, pageW, pageH, rotation, originX, originY));
          }
          if (pts.length > 1) item.points = pts;
        }
      }

      // Parse /Vertices for Polygon & PolyLine
      if (tool === 'polygon' || tool === 'polyline') {
        const vNums = readPdfNumberArray(doc, dict.get(PDFName.of('Vertices')));
        const pts: PdfPoint[] = [];
        for (let j = 0; j + 1 < vNums.length; j += 2) {
          pts.push(pdfPagePointToDisplayPoint({x: vNums[j], y: vNums[j + 1]}, pageW, pageH, rotation, originX, originY));
        }
        if (pts.length >= 2) item.points = pts;
      }

      // Parse /CL for Callout
      if (tool === 'callout') {
        const clNums = readPdfNumberArray(doc, dict.get(PDFName.of('CL')));
        if (clNums.length >= 4) {
          const pts: PdfPoint[] = [];
          for (let j = 0; j + 1 < clNums.length; j += 2) {
            pts.push(pdfPagePointToDisplayPoint({x: clNums[j], y: clNums[j + 1]}, pageW, pageH, rotation, originX, originY));
          }
          item.leaderPoints = pts.slice(0, 2);
        }
      }

      // Parse /Name for Stamp
      if (tool === 'stamp') {
        const nameObj = dict.get(PDFName.of('Name'));
        const stampName = nameObj instanceof PDFName ? nameObj.decodeText() : 'Approved';
        item.stampName = stampName;
        if (!item.text) item.text = stampName.toUpperCase();
      }

      // Parse /A or /Dest for Link
      if (tool === 'link') {
        const action = dict.lookupMaybe(PDFName.of('A'), PDFDict);
        const uri = action ? readPdfText(action.get(PDFName.of('URI'))) : '';
        if (uri) {
          const safeUrl = sanitizePdfExternalUrl(uri);
          if (safeUrl) item.linkTarget = {type: 'url', value: safeUrl};
        } else {
          const dest = dict.lookupMaybe(PDFName.of('Dest'), PDFArray);
          if (dest && dest.size() > 0) {
            const first = dest.get(0);
            const targetNum = first instanceof PDFRef ? pageRefToNumber.get(first.toString()) : undefined;
            if (targetNum) item.linkTarget = {type: 'page', value: String(targetNum)};
          }
        }
      }

      results.push(migratePdfAnnotation(item, fallbackZ++));
    }
  }

  return results;
}
