import {describe, expect, it} from 'vitest';
import {degrees, PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFString, StandardFonts} from 'pdf-lib';
import {migratePdfAnnotation, type PdfAnnotationItem} from './pdfTypes';
import {
  computeDistanceMeasurement,
  computePolygonAreaPerimeter,
  computeSnapPosition,
  constrainPointWithShift,
  displayPointToPdfPagePoint,
  displayQuadsToPdfQuadPoints,
  displayRectToPdfRect,
  distancePointToPolyline,
  pdfPagePointToDisplayPoint,
  pdfQuadPointsToDisplayQuads,
  pdfRectToDisplayRect,
  smoothFreehandPoints,
} from './pdfCoordUtils';
import {savePdfHybrid, writePdfAnnotationsToBytes} from './pdfAnnotWriter';
import {readPdfAnnotationsFromBytes} from './pdfAnnotReader';
import {useEditStore} from './useEditStore';

async function createSamplePdf(rotationDeg = 0): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([600, 800]);
  if (rotationDeg !== 0) {
    page.setRotation(degrees(rotationDeg));
  }
  page.drawText('Phase 0/1 Annotation Round-Trip Test', {x: 50, y: 740, size: 16, font});
  return doc.save();
}

describe('Phase 0 & 1: Annotation model migration & coordinate transforms', () => {
  it('migrates legacy flat annotations cleanly with safe defaults', () => {
    const legacy = migratePdfAnnotation({
      id: 'legacy_1',
      pageIndex: 0,
      tool: 'arrow',
      x: 0.2,
      y: 0.3,
      width: 0.15,
      height: -0.08,
      color: '#DC2626',
      opacity: 1,
      strokeWidth: 2,
    });
    expect(legacy.tool).toBe('arrow');
    expect(legacy.startPoint?.x).toBeCloseTo(0.2, 5);
    expect(legacy.startPoint?.y).toBeCloseTo(0.3, 5);
    expect(legacy.endPoint?.x).toBeCloseTo(0.35, 5);
    expect(legacy.endPoint?.y).toBeCloseTo(0.22, 5);
    expect(legacy.width).toBeGreaterThan(0);
    expect(legacy.height).toBeGreaterThan(0);
    expect(legacy.lineEndEnd).toBe('arrow');
    expect(legacy.replies).toEqual([]);
    expect(legacy.author).toBeTruthy();
  });

  it('round-trips display <-> PDF coordinates across 0, 90, 180, and 270 degree rotations', () => {
    const rotations = [0, 90, 180, 270];
    const samplePt = {x: 0.24, y: 0.67};
    const sampleBox = {x: 0.15, y: 0.22, width: 0.35, height: 0.18};
    const sampleQuads: Array<[number, number, number, number, number, number, number, number]> = [
      [0.12, 0.2, 0.55, 0.2, 0.12, 0.24, 0.55, 0.24],
      [0.12, 0.26, 0.42, 0.26, 0.12, 0.3, 0.42, 0.3],
    ];

    for (const rot of rotations) {
      const pdfPt = displayPointToPdfPagePoint(samplePt, 600, 800, rot);
      const backPt = pdfPagePointToDisplayPoint(pdfPt, 600, 800, rot);
      expect(backPt.x).toBeCloseTo(samplePt.x, 4);
      expect(backPt.y).toBeCloseTo(samplePt.y, 4);

      const pdfRect = displayRectToPdfRect(sampleBox, 600, 800, rot);
      const backBox = pdfRectToDisplayRect(pdfRect, 600, 800, rot);
      expect(backBox.x).toBeCloseTo(sampleBox.x, 4);
      expect(backBox.y).toBeCloseTo(sampleBox.y, 4);
      expect(backBox.width).toBeCloseTo(sampleBox.width, 4);
      expect(backBox.height).toBeCloseTo(sampleBox.height, 4);

      const pdfQuads = displayQuadsToPdfQuadPoints(sampleQuads, 600, 800, rot);
      const backQuads = pdfQuadPointsToDisplayQuads(pdfQuads, 600, 800, rot);
      expect(backQuads).toHaveLength(2);
      for (let i = 0; i < 8; i++) {
        expect(backQuads[0][i]).toBeCloseTo(sampleQuads[0][i], 4);
        expect(backQuads[1][i]).toBeCloseTo(sampleQuads[1][i], 4);
      }
    }
  });

  it('computes snapping guides, Shift-constrain geometry, ink smoothing, measurements, and stroke hit-tests', () => {
    // Snap to page center
    const snap = computeSnapPosition(
      {x: 0.396, y: 0.2, width: 0.2, height: 0.1},
      [{x: 0.7, y: 0.2, width: 0.1, height: 0.1}],
      0.012,
    );
    expect(snap.x).toBeCloseTo(0.4, 4); // center 0.5
    expect(snap.y).toBeCloseTo(0.2, 4); // aligned to other object's top
    expect(snap.guides.length).toBeGreaterThanOrEqual(2);

    // Shift-constrain 45-degree angle
    const snappedEnd = constrainPointWithShift({x: 0.2, y: 0.5}, {x: 0.6, y: 0.52}, 'angle45', 1);
    expect(snappedEnd.y).toBeCloseTo(0.5, 4);

    // Freehand smoothing increases intermediate points while preserving endpoints & pressure
    const rawInk = [
      {x: 0.1, y: 0.1, pressure: 0.4},
      {x: 0.2, y: 0.25, pressure: 0.7},
      {x: 0.35, y: 0.15, pressure: 0.9},
      {x: 0.5, y: 0.3, pressure: 0.5},
    ];
    const smoothed = smoothFreehandPoints(rawInk, 70);
    expect(smoothed.length).toBeGreaterThan(rawInk.length);
    expect(smoothed[0]).toEqual(rawInk[0]);
    expect(smoothed[smoothed.length - 1]).toEqual(rawInk[rawInk.length - 1]);

    // Measurements (72pt = 1 inch)
    const dist = computeDistanceMeasurement(
      {x: 0, y: 0},
      {x: 72 / 600, y: 0},
      600,
      800,
      {pointsPerUnit: 72, unit: 'in'},
    );
    expect(dist.value).toBeCloseTo(1, 3);
    expect(dist.formatted).toBe('1.0 in');

    // Square of 1x1 inch
    const area = computePolygonAreaPerimeter(
      [
        {x: 0, y: 0},
        {x: 72 / 600, y: 0},
        {x: 72 / 600, y: 72 / 800},
        {x: 0, y: 72 / 800},
      ],
      600,
      800,
      {pointsPerUnit: 72, unit: 'in'},
    );
    expect(area.area).toBeCloseTo(1, 3);
    expect(area.perimeter).toBeCloseTo(4, 3);

    // Stroke eraser polyline distance
    expect(
      distancePointToPolyline(
        {x: 0.5, y: 0.51},
        [
          {x: 0.2, y: 0.5},
          {x: 0.8, y: 0.5},
        ],
      ),
    ).toBeCloseTo(0.01, 4);
  });
});

describe('Phase 0 & 1: Real PDF annotation write -> read round-trip & Hybrid Save', () => {
  it('writes real ISO 32000 PDF annotation dicts with /AP /N appearance streams and reloads them losslessly', async () => {
    const basePdf = await createSamplePdf(0);

    const anns: PdfAnnotationItem[] = [
      migratePdfAnnotation({
        id: 'hl_1',
        pageIndex: 0,
        tool: 'highlight',
        x: 0.1,
        y: 0.1,
        width: 0.5,
        height: 0.08,
        color: '#FACC15',
        opacity: 0.38,
        strokeWidth: 1,
        quadPoints: [
          [0.1, 0.1, 0.6, 0.1, 0.1, 0.13, 0.6, 0.13],
          [0.1, 0.14, 0.4, 0.14, 0.1, 0.18, 0.4, 0.18],
        ],
        selectedText: 'Phase 0/1 Annotation',
      }),
      migratePdfAnnotation({
        id: 'sq_1',
        pageIndex: 0,
        tool: 'squiggly',
        x: 0.1,
        y: 0.22,
        width: 0.35,
        height: 0.03,
        color: '#DC2626',
        opacity: 1,
        strokeWidth: 1.8,
        quadPoints: [[0.1, 0.22, 0.45, 0.22, 0.1, 0.25, 0.45, 0.25]],
      }),
      migratePdfAnnotation({
        id: 'note_1',
        pageIndex: 0,
        tool: 'sticky',
        x: 0.72,
        y: 0.15,
        width: 0.04,
        height: 0.04,
        color: '#D97706',
        opacity: 1,
        strokeWidth: 1,
        text: 'Please verify numbers',
        author: 'Reviewer A',
        status: 'accepted',
        replies: [
          {
            id: 'rep_1',
            author: 'Author B',
            text: 'Verified and updated.',
            createdAt: 1700000000000,
          },
        ],
      }),
      migratePdfAnnotation({
        id: 'ft_1',
        pageIndex: 0,
        tool: 'callout',
        x: 0.45,
        y: 0.3,
        width: 0.32,
        height: 0.1,
        color: '#0F172A',
        fillColor: '#FFFFFF',
        strokeColor: '#1D4ED8',
        opacity: 1,
        strokeWidth: 2,
        text: 'Key figure callout',
        fontFamily: 'Carlito',
        fontSize: 12,
        leaderPoints: [
          {x: 0.25, y: 0.35},
          {x: 0.45, y: 0.35},
        ],
      }),
      migratePdfAnnotation({
        id: 'ink_1',
        pageIndex: 0,
        tool: 'highlighter-pen',
        x: 0.1,
        y: 0.45,
        width: 0.3,
        height: 0.05,
        color: '#4ADE80',
        strokeColor: '#4ADE80',
        opacity: 0.4,
        strokeWidth: 12,
        blendMode: 'multiply',
        points: [
          {x: 0.1, y: 0.47, pressure: 0.5},
          {x: 0.25, y: 0.48, pressure: 0.8},
          {x: 0.4, y: 0.46, pressure: 0.6},
        ],
      }),
      migratePdfAnnotation({
        id: 'cloud_1',
        pageIndex: 0,
        tool: 'cloud',
        x: 0.12,
        y: 0.55,
        width: 0.3,
        height: 0.12,
        color: '#DC2626',
        strokeColor: '#DC2626',
        fillColor: 'transparent',
        opacity: 1,
        strokeWidth: 2,
        strokeStyle: 'dashed',
      }),
      migratePdfAnnotation({
        id: 'arr_1',
        pageIndex: 0,
        tool: 'arrow',
        x: 0.5,
        y: 0.55,
        width: 0.25,
        height: 0.1,
        color: '#1D4ED8',
        strokeColor: '#1D4ED8',
        opacity: 1,
        strokeWidth: 2.5,
        startPoint: {x: 0.5, y: 0.65},
        endPoint: {x: 0.75, y: 0.55},
        lineEndStart: 'dot',
        lineEndEnd: 'arrow',
      }),
      migratePdfAnnotation({
        id: 'stamp_1',
        pageIndex: 0,
        tool: 'stamp',
        x: 0.15,
        y: 0.72,
        width: 0.28,
        height: 0.09,
        color: '#15803D',
        opacity: 0.9,
        strokeWidth: 2,
        stampName: 'APPROVED_DYNAMIC',
        text: 'APPROVED\nReviewer A · 2026-11-28',
      }),
      migratePdfAnnotation({
        id: 'meas_1',
        pageIndex: 0,
        tool: 'measure-distance',
        x: 0.5,
        y: 0.72,
        width: 0.2,
        height: 0.01,
        color: '#7C3AED',
        strokeColor: '#7C3AED',
        opacity: 0.9,
        strokeWidth: 2,
        startPoint: {x: 0.5, y: 0.72},
        endPoint: {x: 0.7, y: 0.72},
        measureScale: {pointsPerUnit: 72 / 25.4, unit: 'mm'},
      }),
      migratePdfAnnotation({
        id: 'link_ok',
        pageIndex: 0,
        tool: 'link',
        x: 0.1,
        y: 0.85,
        width: 0.25,
        height: 0.04,
        color: '#2563EB',
        opacity: 0.3,
        strokeWidth: 1,
        linkTarget: {type: 'url', value: 'https://example.org/docs'},
      }),
      migratePdfAnnotation({
        id: 'link_evil',
        pageIndex: 0,
        tool: 'link',
        x: 0.4,
        y: 0.85,
        width: 0.25,
        height: 0.04,
        color: '#2563EB',
        opacity: 0.3,
        strokeWidth: 1,
        linkTarget: {type: 'url', value: 'javascript:alert(1)'},
      }),
    ];

    const writtenBytes = await writePdfAnnotationsToBytes(basePdf, anns);
    const loadedDoc = await PDFDocument.load(writtenBytes);
    const page0 = loadedDoc.getPage(0);
    const annotsArr = page0.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    expect(annotsArr).toBeTruthy();
    // All non-blocked annotations + Popup for sticky note should be present with /AP /N
    let foundApCount = 0;
    let foundPopupCount = 0;
    let foundJavascriptUri = false;
    for (let i = 0; i < (annotsArr?.size() ?? 0); i++) {
      const dict = loadedDoc.context.lookupMaybe(annotsArr!.get(i), PDFDict);
      if (!dict) continue;
      const subtype = dict.lookupMaybe(PDFName.of('Subtype'), PDFName)?.decodeText();
      if (subtype === 'Popup') {
        foundPopupCount++;
      } else if (dict.get(PDFName.of('AP'))) {
        foundApCount++;
      }
      const action = dict.lookupMaybe(PDFName.of('A'), PDFDict);
      const uriObj = action?.get(PDFName.of('URI'));
      if (uriObj instanceof PDFString && uriObj.decodeText().toLowerCase().includes('javascript:')) {
        foundJavascriptUri = true;
      }
    }
    expect(foundPopupCount).toBe(1);
    expect(foundApCount).toBeGreaterThanOrEqual(8);
    expect(foundJavascriptUri).toBe(false);

    // Lossless reload back into eSZ edit model
    const reloaded = await readPdfAnnotationsFromBytes(writtenBytes);
    expect(reloaded.some((a) => a.id === 'hl_1' && a.quadPoints?.length === 2)).toBe(true);
    expect(reloaded.some((a) => a.id === 'sq_1' && a.tool === 'squiggly')).toBe(true);
    const reloadedNote = reloaded.find((a) => a.id === 'note_1');
    expect(reloadedNote?.replies).toHaveLength(1);
    expect(reloadedNote?.status).toBe('accepted');
    const reloadedCallout = reloaded.find((a) => a.id === 'ft_1');
    expect(reloadedCallout?.fontFamily).toBe('Carlito');
    expect(reloadedCallout?.leaderPoints).toHaveLength(2);
    const reloadedLink = reloaded.find((a) => a.id === 'link_ok');
    expect(reloadedLink?.linkTarget?.value).toBe('https://example.org/docs');
    // Evil javascript: link must NEVER survive!
    expect(reloaded.some((a) => a.id === 'link_evil')).toBe(false);
  });

  it('preserves native third-party /Widget form fields and /Link annotations and round-trips rotated pages', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 800]);
    page.setRotation(degrees(90));
    const form = doc.getForm();
    const tf = form.createTextField('applicant_name');
    tf.addToPage(page, {x: 50, y: 700, width: 200, height: 24});

    // Add a native non-eSZ /Link annotation
    const nativeLink = doc.context.obj({
      Type: PDFName.of('Annot'),
      Subtype: PDFName.of('Link'),
      Rect: [50, 620, 200, 645],
      A: doc.context.obj({
        S: PDFName.of('URI'),
        URI: PDFString.of('https://mozilla.github.io/pdf.js/'),
      }),
    });
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray) ?? PDFArray.withContext(doc.context);
    annots.push(doc.context.register(nativeLink));
    page.node.set(PDFName.of('Annots'), annots);

    // Add a standard third-party Highlight (without /ESZData)
    const thirdPartyHl = doc.context.obj({
      Type: PDFName.of('Annot'),
      Subtype: PDFName.of('Highlight'),
      Rect: [100, 500, 300, 520],
      QuadPoints: [100, 520, 300, 520, 100, 500, 300, 500],
      C: [PDFNumber.of(1), PDFNumber.of(0.9), PDFNumber.of(0.2)],
      Contents: PDFString.of('Third-party review note'),
      T: PDFString.of('External Reviewer'),
    });
    annots.push(doc.context.register(thirdPartyHl));

    const initialBytes = await doc.save();

    // Read third-party annotation on 90°-rotated page
    const imported = await readPdfAnnotationsFromBytes(initialBytes);
    expect(imported).toHaveLength(1);
    expect(imported[0].tool).toBe('highlight');
    expect(imported[0].author).toBe('External Reviewer');
    expect(imported[0].quadPoints).toHaveLength(1);

    // Save in editable mode with an additional rect, ensure /Widget & native /Link remain untouched
    const editableBytes = await savePdfHybrid(
      initialBytes,
      [
        ...imported,
        migratePdfAnnotation({
          id: 'rect_rot',
          pageIndex: 0,
          tool: 'rect',
          x: 0.2,
          y: 0.3,
          width: 0.25,
          height: 0.15,
          color: '#1D4ED8',
          strokeColor: '#1D4ED8',
          opacity: 1,
          strokeWidth: 2,
        }),
      ],
      {mode: 'editable'},
    );

    const editableDoc = await PDFDocument.load(editableBytes);
    expect(editableDoc.getForm().getFields().some((f) => f.getName() === 'applicant_name')).toBe(true);
    const editableAnnots = editableDoc.getPage(0).node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    let keptNativeLink = false;
    for (let i = 0; i < (editableAnnots?.size() ?? 0); i++) {
      const d = editableDoc.context.lookupMaybe(editableAnnots!.get(i), PDFDict);
      const sub = d?.lookupMaybe(PDFName.of('Subtype'), PDFName)?.decodeText();
      if (sub === 'Link') keptNativeLink = true;
    }
    expect(keptNativeLink).toBe(true);

    // Save in flattened mode: editable annotations are stripped from /Annots and baked into page content
    const flattenedBytes = await savePdfHybrid(editableBytes, await readPdfAnnotationsFromBytes(editableBytes), {
      mode: 'flattened',
    });
    const reReadFlattened = await readPdfAnnotationsFromBytes(flattenedBytes);
    expect(reReadFlattened).toHaveLength(0);
    const flatDoc = await PDFDocument.load(flattenedBytes);
    expect(flatDoc.getForm().getFields().some((f) => f.getName() === 'applicant_name')).toBe(true);
  });
});

describe('Phase 0 & 1: useEditStore undo/redo (>=100 steps), clipboard, grouping, style transfer & eraser', () => {
  it('supports >= 105 undo/redo steps, copy/paste, nudge, group/ungroup, format painter, apply-to-similar, replies & eraser', () => {
    const fileId = 'test_doc_phase01';
    const store = useEditStore.getState();
    store.resetDoc(fileId);

    // Push 105 distinct undoable additions (verifies >=100 step history depth)
    for (let i = 0; i < 105; i++) {
      store.addAnnotation(fileId, {
        pageIndex: 0,
        tool: 'rect',
        x: 0.05 + (i % 10) * 0.02,
        y: 0.05 + Math.floor(i / 10) * 0.02,
        width: 0.08,
        height: 0.05,
        color: '#1D4ED8',
        strokeColor: '#1D4ED8',
      });
    }
    expect(useEditStore.getState().docs[fileId].history.present.annotations).toHaveLength(105);

    // Undo 102 times -> 3 left, then redo 2 times -> 5 left
    for (let i = 0; i < 102; i++) {
      expect(useEditStore.getState().undo(fileId)).toBe(true);
    }
    expect(useEditStore.getState().docs[fileId].history.present.annotations).toHaveLength(3);
    expect(useEditStore.getState().redo(fileId)).toBe(true);
    expect(useEditStore.getState().redo(fileId)).toBe(true);
    expect(useEditStore.getState().docs[fileId].history.present.annotations).toHaveLength(5);

    // Select two items, group, nudge, copy, paste, ungroup
    const ids = useEditStore.getState().docs[fileId].history.present.annotations.map((a) => a.id);
    useEditStore.getState().selectIds(fileId, [ids[0], ids[1]]);
    useEditStore.getState().groupSelected(fileId);
    const grouped = useEditStore.getState().docs[fileId].history.present.annotations;
    expect(grouped[0].groupId).toBeTruthy();
    expect(grouped[0].groupId).toBe(grouped[1].groupId);

    const beforeX = grouped[0].x;
    useEditStore.getState().nudgeSelected(fileId, 0.05, 0);
    expect(useEditStore.getState().docs[fileId].history.present.annotations[0].x).toBeCloseTo(beforeX + 0.05, 5);

    expect(useEditStore.getState().copySelected(fileId)).toBe(2);
    const pasted = useEditStore.getState().pasteClipboard(fileId, 1);
    expect(pasted).toHaveLength(2);
    expect(pasted[0].pageIndex).toBe(1);

    useEditStore.getState().selectIds(fileId, [ids[0]]);
    useEditStore.getState().ungroupSelected(fileId);
    expect(useEditStore.getState().docs[fileId].history.present.annotations[0].groupId).toBeUndefined();

    // Apply style to similar & Format Painter
    useEditStore.getState().updateAnnotation(fileId, ids[0], {strokeColor: '#DC2626', strokeWidth: 5}, true);
    const affected = useEditStore.getState().applyStyleToSimilar(fileId, ids[0]);
    expect(affected).toBeGreaterThanOrEqual(4);
    expect(useEditStore.getState().docs[fileId].history.present.annotations[1].strokeColor).toBe('#DC2626');

    const ellipse = useEditStore.getState().addAnnotation(fileId, {
      pageIndex: 0,
      tool: 'ellipse',
      x: 0.5,
      y: 0.5,
      width: 0.1,
      height: 0.1,
      strokeColor: '#0F172A',
      strokeWidth: 1,
    });
    useEditStore.getState().pickFormatPainter(fileId, ids[0]);
    expect(useEditStore.getState().applyFormatPainter(fileId, ellipse.id)).toBe(true);
    const paintedEllipse = useEditStore
      .getState()
      .docs[fileId].history.present.annotations.find((a) => a.id === ellipse.id);
    expect(paintedEllipse?.strokeColor).toBe('#DC2626');
    expect(paintedEllipse?.strokeWidth).toBe(5);

    // Comment reply & status
    const reply = useEditStore.getState().addReply(fileId, ids[0], 'Looks sharp!', 'QA Lead');
    expect(reply?.author).toBe('QA Lead');
    useEditStore.getState().setAnnotationStatus(fileId, ids[0], 'completed');
    const updated0 = useEditStore
      .getState()
      .docs[fileId].history.present.annotations.find((a) => a.id === ids[0]);
    expect(updated0?.status).toBe('completed');
    expect(updated0?.replies).toHaveLength(1);

    // Stroke-level eraser removes an ink stroke on hit
    const ink = useEditStore.getState().addAnnotation(fileId, {
      pageIndex: 0,
      tool: 'freehand',
      x: 0.2,
      y: 0.8,
      width: 0.3,
      height: 0.02,
      points: [
        {x: 0.2, y: 0.8},
        {x: 0.5, y: 0.8},
      ],
    });
    expect(useEditStore.getState().eraseStrokeAt(fileId, 0, {x: 0.35, y: 0.805}, 0.02)).toBe(true);
    expect(
      useEditStore.getState().docs[fileId].history.present.annotations.some((a) => a.id === ink.id),
    ).toBe(false);
  });
});
