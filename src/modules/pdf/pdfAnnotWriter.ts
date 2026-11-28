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

import {
  buildCloudOps,
  buildDashOp,
  buildEllipseOps,
  buildLineEndingOps,
  buildRoundedRectOps,
  buildSquigglyOps,
  createAppearanceFormStream,
  dataUrlToBytes,
  fmt,
  formatPdfDate,
  makePdfNumberArray,
  mapLineEndToPdfName,
  parseHexToUnitRgb,
  wrapFontText,
} from './pdfAnnotGeometry';
import {
  ESZ_ANNOT_NM_PREFIX,
  mapToolToPdfSubtype,
  serializeEszPayload,
  shouldStripExistingAnnotation,
  stripEditableAnnotations,
} from './pdfAnnotSerialize';

export {ESZ_ANNOT_NM_PREFIX};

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
    const cropBox = page.getCropBox();
    const originX = cropBox.x;
    const originY = cropBox.y;
    const pageW = cropBox.width;
    const pageH = cropBox.height;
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
        originX,
        originY,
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

        const pdfQuads = displayQuadsToPdfQuadPoints(quads, pageW, pageH, rotation, originX, originY);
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
        const pt = displayPointToPdfPagePoint({x: ann.x, y: ann.y}, pageW, pageH, rotation, originX, originY);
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
          leaderPdfPts = ann.leaderPoints.map((p) => displayPointToPdfPagePoint(p, pageW, pageH, rotation, originX, originY));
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
        const pdfPts = ann.points.map((p) => displayPointToPdfPagePoint(p, pageW, pageH, rotation, originX, originY));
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
        const p1 = displayPointToPdfPagePoint(sp, pageW, pageH, rotation, originX, originY);
        const p2 = displayPointToPdfPagePoint(ep, pageW, pageH, rotation, originX, originY);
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
          const pdfPts = ann.points.map((p) => displayPointToPdfPagePoint(p, pageW, pageH, rotation, originX, originY));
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
