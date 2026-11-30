import {describe, expect, it} from 'vitest';
import {PDFArray, PDFDocument, PDFName} from 'pdf-lib';
import {
  TINY_PNG_DATA_URL,
  buildEncryptedPasswordPdf,
  buildLarge300PagePdf,
  buildMixedPageSizesPdf,
  buildMultiColumnPdf,
  buildRotatedPagesPdf,
  buildScannedImageOnlyPdf,
  buildTextOnlyPdf,
  buildWithAcroFormPdf,
  buildWithEmbeddedImagePdf,
  buildWithExistingAnnotationsPdf,
  runQpdfCheck,
} from '../../../tests/fixtures/pdf/generateFixtures';
import {savePdfHybrid, writePdfAnnotationsToBytes} from './pdfAnnotWriter';
import {readPdfAnnotationsFromBytes} from './pdfAnnotReader';
import {applyPdfFormFields, getPdfFormFields} from './pdfEngine';
import {loadAllPdfPageBaseSizes} from './pdfViewerUtils';
import type {PdfAnnotationItem, PdfAnnotationItemTool} from './pdfTypes';

async function openWithPdfJs(pdfBytes: Uint8Array, password?: string) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(pdfBytes),
    password,
    useWorkerFetch: false,
    disableFontFace: true,
  });
  const doc = await loadingTask.promise;
  return {doc, destroy: () => loadingTask.destroy()};
}

function buildAllToolAnnotations(): PdfAnnotationItem[] {
  const now = 1_730_000_000_000;
  const base = (
    id: string,
    tool: PdfAnnotationItemTool,
    overrides: Partial<PdfAnnotationItem> = {},
  ): PdfAnnotationItem => ({
    id,
    pageIndex: 0,
    tool,
    x: 0.1,
    y: 0.1,
    width: 0.25,
    height: 0.08,
    color: '#1D4ED8',
    strokeColor: '#1D4ED8',
    fillColor: 'transparent',
    opacity: 0.9,
    strokeWidth: 2,
    strokeStyle: 'solid',
    zIndex: 1,
    author: 'QA Reviewer',
    status: 'none',
    replies: [
      {id: `rep_${id}`, author: 'Lead', text: `Reply on ${tool}`, createdAt: now + 1000},
    ],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });

  return [
    base('a_highlight', 'highlight', {
      color: '#FACC15',
      fillColor: '#FACC15',
      strokeColor: 'transparent',
      opacity: 0.38,
      blendMode: 'multiply',
      selectedText: 'Highlighted phrase',
      quadPoints: [
        [0.1, 0.1, 0.45, 0.1, 0.1, 0.13, 0.45, 0.13],
        [0.1, 0.14, 0.35, 0.14, 0.1, 0.17, 0.35, 0.17],
      ],
    }),
    base('a_underline', 'underline', {
      quadPoints: [[0.1, 0.2, 0.4, 0.2, 0.1, 0.22, 0.4, 0.22]],
    }),
    base('a_strike', 'strikethrough', {
      color: '#DC2626',
      strokeColor: '#DC2626',
      quadPoints: [[0.1, 0.24, 0.4, 0.24, 0.1, 0.26, 0.4, 0.26]],
    }),
    base('a_squiggly', 'squiggly', {
      color: '#DC2626',
      strokeColor: '#DC2626',
      quadPoints: [[0.1, 0.28, 0.4, 0.28, 0.1, 0.3, 0.4, 0.3]],
    }),
    base('a_sticky', 'sticky', {
      x: 0.72,
      y: 0.12,
      width: 0.04,
      height: 0.04,
      color: '#D97706',
      fillColor: '#FEF08A',
      text: 'Check compliance clause 4.2',
      status: 'completed',
    }),
    base('a_freehand', 'freehand', {
      points: [
        {x: 0.12, y: 0.34, pressure: 0.5},
        {x: 0.18, y: 0.36, pressure: 0.8},
        {x: 0.25, y: 0.35, pressure: 0.6},
      ],
      strokeWidth: 3,
    }),
    base('a_hlpen', 'highlighter-pen', {
      color: '#FACC15',
      strokeColor: '#FACC15',
      opacity: 0.38,
      strokeWidth: 12,
      blendMode: 'multiply',
      points: [
        {x: 0.3, y: 0.34},
        {x: 0.48, y: 0.34},
      ],
    }),
    base('a_rect', 'rect', {
      x: 0.1,
      y: 0.4,
      width: 0.18,
      height: 0.08,
      fillColor: '#DBEAFE',
      strokeStyle: 'dashed',
    }),
    base('a_rrect', 'rounded-rect', {
      x: 0.32,
      y: 0.4,
      width: 0.18,
      height: 0.08,
      borderRadius: 12,
      strokeStyle: 'dotted',
    }),
    base('a_ellipse', 'ellipse', {
      x: 0.55,
      y: 0.4,
      width: 0.16,
      height: 0.09,
      fillColor: '#FEF3C7',
    }),
    base('a_line', 'line', {
      startPoint: {x: 0.1, y: 0.52},
      endPoint: {x: 0.3, y: 0.54},
      lineEndStart: 'dot',
      lineEndEnd: 'square',
    }),
    base('a_arrow', 'arrow', {
      color: '#DC2626',
      strokeColor: '#DC2626',
      startPoint: {x: 0.35, y: 0.52},
      endPoint: {x: 0.55, y: 0.55},
      lineEndStart: 'none',
      lineEndEnd: 'arrow',
    }),
    base('a_polygon', 'polygon', {
      fillColor: '#DCFCE7',
      points: [
        {x: 0.6, y: 0.52},
        {x: 0.72, y: 0.52},
        {x: 0.68, y: 0.6},
        {x: 0.58, y: 0.59},
      ],
    }),
    base('a_polyline', 'polyline', {
      points: [
        {x: 0.76, y: 0.52},
        {x: 0.84, y: 0.56},
        {x: 0.9, y: 0.53},
      ],
    }),
    base('a_cloud', 'cloud', {
      x: 0.1,
      y: 0.62,
      width: 0.22,
      height: 0.1,
      color: '#DC2626',
      strokeColor: '#DC2626',
      fillColor: '#FEE2E2',
    }),
    base('a_text', 'text', {
      x: 0.36,
      y: 0.62,
      width: 0.24,
      height: 0.08,
      text: 'FreeText note\nSecond line',
      fontFamily: 'Liberation Sans',
      fontSize: 12,
      bold: true,
      italic: false,
      underline: true,
      align: 'center',
      fillColor: '#FFFFFF',
      strokeColor: '#1D4ED8',
    }),
    base('a_callout', 'callout', {
      x: 0.64,
      y: 0.62,
      width: 0.22,
      height: 0.08,
      text: 'Callout label',
      fillColor: '#FFFFFF',
      strokeColor: '#1D4ED8',
      leaderPoints: [
        {x: 0.56, y: 0.68},
        {x: 0.61, y: 0.66},
      ],
      lineEndEnd: 'arrow',
    }),
    base('a_stamp', 'stamp', {
      x: 0.1,
      y: 0.75,
      width: 0.22,
      height: 0.07,
      color: '#15803D',
      strokeColor: '#15803D',
      stampName: 'Approved',
      text: 'APPROVED',
      rotation: -12,
    }),
    base('a_image', 'image', {
      x: 0.36,
      y: 0.75,
      width: 0.14,
      height: 0.08,
      imageDataUrl: TINY_PNG_DATA_URL,
      flipX: true,
      flipY: false,
      crop: {x: 0.1, y: 0.1, width: 0.8, height: 0.8},
    }),
    base('a_signature', 'signature', {
      x: 0.54,
      y: 0.75,
      width: 0.16,
      height: 0.06,
      imageDataUrl: TINY_PNG_DATA_URL,
      text: 'Signed by QA',
    }),
    base('a_link_url', 'link', {
      x: 0.74,
      y: 0.75,
      width: 0.16,
      height: 0.04,
      linkTarget: {type: 'url', value: 'https://example.org/spec'},
      text: 'Spec Link',
    }),
    base('a_link_page', 'link', {
      x: 0.74,
      y: 0.8,
      width: 0.16,
      height: 0.04,
      linkTarget: {type: 'page', value: '2'},
      text: 'Jump to p2',
    }),
    base('a_measure_dist', 'measure-distance', {
      color: '#7C3AED',
      strokeColor: '#7C3AED',
      startPoint: {x: 0.1, y: 0.88},
      endPoint: {x: 0.35, y: 0.88},
      measureScale: {pointsPerUnit: 72 / 25.4, unit: 'mm'},
      text: '52.5 mm',
    }),
    base('a_measure_area', 'measure-area', {
      color: '#7C3AED',
      strokeColor: '#7C3AED',
      fillColor: '#EDE9FE',
      points: [
        {x: 0.42, y: 0.86},
        {x: 0.56, y: 0.86},
        {x: 0.56, y: 0.94},
        {x: 0.42, y: 0.94},
      ],
      measureScale: {pointsPerUnit: 72 / 25.4, unit: 'mm'},
    }),
    base('a_redact', 'redact', {
      x: 0.62,
      y: 0.86,
      width: 0.2,
      height: 0.05,
      color: '#000000',
      fillColor: '#000000',
      strokeColor: '#EF4444',
      opacity: 1,
      text: 'Redacted secret',
    }),
  ];
}

describe('Step 3.2 & 3.3: Programmatic 10-category PDF fixtures & full round-trip/flatten suite', () => {
  it('generates and opens all 10 programmatic PDF categories cleanly in both pdf-lib and pdfjs-dist', async () => {
    // 1. Text-only
    const textPdf = await buildTextOnlyPdf();
    expect((await PDFDocument.load(textPdf)).getPageCount()).toBe(2);
    const tJs = await openWithPdfJs(textPdf);
    try {
      const p1 = await tJs.doc.getPage(1);
      const tc = await p1.getTextContent();
      const joined = tc.items.map((i) => ('str' in i ? i.str : '')).join(' ');
      expect(joined).toContain('engineering@example.org');
    } finally {
      await tJs.destroy();
    }

    // 2. Multi-column
    const colPdf = await buildMultiColumnPdf();
    const colJs = await openWithPdfJs(colPdf);
    try {
      const tc = await (await colJs.doc.getPage(1)).getTextContent();
      const joined = tc.items.map((i) => ('str' in i ? i.str : '')).join(' ');
      expect(joined).toContain('Left Column Heading');
      expect(joined).toContain('Right Column Heading');
    } finally {
      await colJs.destroy();
    }

    // 3. Rotated pages (0, 90, 180, 270)
    const rotPdf = await buildRotatedPagesPdf();
    const rotDoc = await PDFDocument.load(rotPdf);
    expect(rotDoc.getPages().map((p) => p.getRotation().angle)).toEqual([0, 90, 180, 270]);
    const rotJs = await openWithPdfJs(rotPdf);
    try {
      const sizes = await loadAllPdfPageBaseSizes(rotJs.doc);
      expect(sizes.map((s) => s.rotate)).toEqual([0, 90, 180, 270]);
    } finally {
      await rotJs.destroy();
    }

    // 4. Mixed page sizes
    const mixedPdf = await buildMixedPageSizesPdf();
    const mixedJs = await openWithPdfJs(mixedPdf);
    try {
      const sizes = await loadAllPdfPageBaseSizes(mixedJs.doc);
      expect(sizes).toHaveLength(4);
      expect(Math.round(sizes[0].width)).toBe(612);
      expect(Math.round(sizes[1].width)).toBe(842);
      expect(Math.round(sizes[2].height)).toBe(1008);
      expect(Math.round(sizes[3].width)).toBe(420);
    } finally {
      await mixedJs.destroy();
    }

    // 5. Existing third-party annotations
    const existingAnnPdf = await buildWithExistingAnnotationsPdf();
    const readExisting = await readPdfAnnotationsFromBytes(existingAnnPdf);
    expect(readExisting.map((a) => a.tool).sort()).toEqual(['highlight', 'rect', 'sticky']);
    // Third-party link is preserved untouched when writing empty eSZ annotations
    const afterEmptyWrite = await writePdfAnnotationsToBytes(existingAnnPdf, []);
    const afterDoc = await PDFDocument.load(afterEmptyWrite);
    const annotsArr = afterDoc.getPage(0).node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    expect(annotsArr?.size()).toBe(1); // Only the native third-party Link remains

    // 6. AcroForm
    const formPdf = await buildWithAcroFormPdf();
    const fields = await getPdfFormFields(formPdf);
    expect(fields.map((f) => f.name)).toEqual(
      expect.arrayContaining(['applicant_name', 'terms_agreed', 'role_select', 'priority_level', 'applicant_signature']),
    );
    const filledFormPdf = await applyPdfFormFields(
      formPdf,
      [
        {name: 'applicant_name', type: 'text', value: 'Ada Lovelace'},
        {name: 'terms_agreed', type: 'checkbox', value: false},
        {name: 'role_select', type: 'dropdown', value: 'Reviewer'},
      ],
      false,
    );
    const reReadFields = await getPdfFormFields(filledFormPdf);
    expect(reReadFields.find((f) => f.name === 'applicant_name')?.value).toBe('Ada Lovelace');
    expect(reReadFields.find((f) => f.name === 'terms_agreed')?.value).toBe(false);
    expect(reReadFields.find((f) => f.name === 'role_select')?.value).toBe('Reviewer');

    // 7. Embedded image
    const imgPdf = await buildWithEmbeddedImagePdf();
    expect((await PDFDocument.load(imgPdf)).getPageCount()).toBe(1);
    const imgJs = await openWithPdfJs(imgPdf);
    try {
      expect(imgJs.doc.numPages).toBe(1);
    } finally {
      await imgJs.destroy();
    }

    // 8. AES-256 encrypted PDF
    const encPdf = await buildEncryptedPasswordPdf('open-me', 'owner-key');
    await expect(openWithPdfJs(encPdf)).rejects.toThrow();
    const unlockedJs = await openWithPdfJs(encPdf, 'open-me');
    try {
      expect(unlockedJs.doc.numPages).toBe(2);
    } finally {
      await unlockedJs.destroy();
    }
    const encCheck = await runQpdfCheck(encPdf, 'open-me');
    expect([0, 3]).toContain(encCheck.exitCode);

    // 9. Scanned image-only PDF (0 text operators)
    const scanPdf = await buildScannedImageOnlyPdf();
    const scanJs = await openWithPdfJs(scanPdf);
    try {
      const tc = await (await scanJs.doc.getPage(1)).getTextContent();
      const nonEmpty = tc.items.filter((i) => 'str' in i && i.str.trim().length > 0);
      expect(nonEmpty).toHaveLength(0);
    } finally {
      await scanJs.destroy();
    }

    // 10. Large 300-page synthetic PDF
    const largePdf = await buildLarge300PagePdf();
    expect((await PDFDocument.load(largePdf)).getPageCount()).toBe(300);
    const largeJs = await openWithPdfJs(largePdf);
    try {
      let firstPageReadyCalled = false;
      const allSizes = await loadAllPdfPageBaseSizes(largeJs.doc, {
        onFirstPageReady: () => {
          firstPageReadyCalled = true;
        },
      });
      expect(firstPageReadyCalled).toBe(true);
      expect(allSizes).toHaveLength(300);
      expect(Math.round(allSizes[0].width)).toBe(612);
      expect(Math.round(allSizes[1].width)).toBe(595);
    } finally {
      await largeJs.destroy();
    }
  }, 30000);

  it('losslessly round-trips EVERY annotation tool via writePdfAnnotationsToBytes -> readPdfAnnotationsFromBytes and passes qpdf --check', async () => {
    const basePdf = await buildTextOnlyPdf();
    const allAnns = buildAllToolAnnotations();

    const written = await writePdfAnnotationsToBytes(basePdf, allAnns);
    const checkRes = await runQpdfCheck(written);
    expect([0, 3]).toContain(checkRes.exitCode);

    // Verify opens cleanly in pdfjs-dist
    const jsHandle = await openWithPdfJs(written);
    try {
      expect(jsHandle.doc.numPages).toBe(2);
      const p1Annots = await (await jsHandle.doc.getPage(1)).getAnnotations();
      expect(p1Annots.length).toBeGreaterThanOrEqual(allAnns.length);
    } finally {
      await jsHandle.destroy();
    }

    const roundTripped = await readPdfAnnotationsFromBytes(written);
    expect(roundTripped).toHaveLength(allAnns.length);

    const byId = new Map(roundTripped.map((a) => [a.id, a]));
    for (const orig of allAnns) {
      const got = byId.get(orig.id);
      expect(got, `Missing round-tripped annotation ${orig.id} (${orig.tool})`).toBeDefined();
      expect(got!.tool).toBe(orig.tool);
      expect(got!.pageIndex).toBe(orig.pageIndex);
      expect(got!.x).toBeCloseTo(orig.x, 4);
      expect(got!.y).toBeCloseTo(orig.y, 4);
      expect(got!.width).toBeCloseTo(orig.width, 4);
      expect(got!.height).toBeCloseTo(orig.height, 4);
      expect(got!.author).toBe(orig.author);
      expect(got!.status).toBe(orig.status);
      expect(got!.replies?.length).toBe(1);
      expect(got!.replies?.[0].text).toBe(`Reply on ${orig.tool}`);
      if (orig.quadPoints) expect(got!.quadPoints).toEqual(orig.quadPoints);
      if (orig.leaderPoints) expect(got!.leaderPoints).toEqual(orig.leaderPoints);
      if (orig.linkTarget) expect(got!.linkTarget).toEqual(orig.linkTarget);
      if (orig.crop) expect(got!.crop).toEqual(orig.crop);
      if (orig.flipX !== undefined) expect(got!.flipX).toBe(orig.flipX);
      if (orig.flipY !== undefined) expect(got!.flipY).toBe(orig.flipY);
      if (orig.measureScale) expect(got!.measureScale).toEqual(orig.measureScale);
    }
  }, 20000);

  it('flattens EVERY annotation tool via savePdfHybrid(flattened), opens cleanly in pdf-lib & pdfjs-dist, and passes qpdf --check', async () => {
    const basePdf = await buildTextOnlyPdf();
    const allAnns = buildAllToolAnnotations();

    const editable = await savePdfHybrid(basePdf, allAnns, {mode: 'editable'});
    const flattened = await savePdfHybrid(editable, allAnns, {
      mode: 'flattened',
      watermark: {
        enabled: true,
        text: 'DRAFT',
        fontSize: 48,
        opacity: 0.2,
        rotationDeg: -35,
        color: '#64748B',
        position: 'center-diagonal',
      },
      headerFooter: {
        enabled: true,
        headerLeft: 'eSZ Spec',
        headerCenter: '',
        headerRight: '',
        footerLeft: '',
        footerCenter: 'Confidential',
        footerRight: '',
        fontSize: 9,
        marginPt: 24,
      },
      pageNumbers: {
        enabled: true,
        format: 'page-of-total',
        position: 'bottom-right',
        startNumber: 1,
        fontSize: 9,
      },
    });

    // Must pass qpdf --check structurally
    const checkRes = await runQpdfCheck(flattened);
    expect([0, 3]).toContain(checkRes.exitCode);

    // Editable annotations must be stripped on flattened output
    const remainingEditable = await readPdfAnnotationsFromBytes(flattened);
    expect(remainingEditable).toHaveLength(0);

    // Must open cleanly in pdf-lib and pdfjs-dist with baked text/overlays
    const libDoc = await PDFDocument.load(flattened);
    expect(libDoc.getPageCount()).toBe(2);

    const jsHandle = await openWithPdfJs(flattened);
    try {
      expect(jsHandle.doc.numPages).toBe(2);
      const tc = await (await jsHandle.doc.getPage(1)).getTextContent();
      const joined = tc.items.map((i) => ('str' in i ? i.str : '')).join(' ');
      expect(joined).toContain('DRAFT');
      expect(joined).toContain('Confidential');
      expect(joined).toContain('Page 1 of 2');
    } finally {
      await jsHandle.destroy();
    }
  }, 20000);
});
