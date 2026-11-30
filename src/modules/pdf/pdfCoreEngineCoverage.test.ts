import {describe, expect, it} from 'vitest';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFString,
} from 'pdf-lib';
import {readPdfAnnotationsFromBytes} from './pdfAnnotReader';
import {
  buildCloudSvgPath,
  buildSquigglySvgPath,
  computeDistanceMeasurement,
  computePolygonAreaPerimeter,
  computeQuadsBoundingBox,
  computeSnapPosition,
  constrainPointWithShift,
  distancePointToPolyline,
  domSelectionToNormalizedQuads,
  getDefaultPointsPerUnit,
  smoothFreehandPoints,
} from './pdfCoordUtils';
import {
  applyTextEditsToPdfBytes,
  detectUrlsInPdfDocument,
  detectUrlsInTextRuns,
  findTextBlocksForReplace,
  groupPdfTextItemsIntoBlocks,
  matchPdfFontNameToBundled,
  samplePageBackgroundColor,
} from './pdfTextEdit';
import {
  matchRedactionRunsOnPage,
  redactMatchesToAnnotations,
  scrubPdfMetadataBytes,
  searchPdfForRedactions,
} from './pdfSearchRedact';
import {getDefaultStyleForTool, useEditStore} from './useEditStore';
import {
  buildRotatedPagesPdf,
  buildTextOnlyPdf,
} from '../../../tests/fixtures/pdf/generateFixtures';
import type {PdfAnnotationTool} from './pdfTypes';

function makeNumArr(doc: PDFDocument, vals: number[]) {
  const arr = PDFArray.withContext(doc.context);
  for (const v of vals) arr.push(PDFNumber.of(v));
  return arr;
}

async function openWithPdfJs(pdfBytes: Uint8Array) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(pdfBytes),
    useWorkerFetch: false,
    disableFontFace: true,
  });
  const doc = await loadingTask.promise;
  return {doc, destroy: () => loadingTask.destroy()};
}

describe('Step 3.6: Core engine branch & edge-case coverage (>=80% target)', () => {
  /* ---------------------------------------------------------------------- */
  /* 1. pdfAnnotReader.ts — ISO 32000 third-party annotations (no ESZData)  */
  /* ---------------------------------------------------------------------- */
  it('parses all third-party ISO 32000 annotation subtypes, colors, dashed borders, links, and malformed inputs', async () => {
    // Malformed bytes return [] safely
    expect(await readPdfAnnotationsFromBytes(new Uint8Array([1, 2, 3, 4]))).toEqual([]);

    const doc = await PDFDocument.create();
    const p1 = doc.addPage([600, 800]);
    const p2 = doc.addPage([600, 800]);
    const annots = PDFArray.withContext(doc.context);

    const addDict = (setup: (d: PDFDict) => void) => {
      const d = PDFDict.withContext(doc.context);
      d.set(PDFName.of('Type'), PDFName.of('Annot'));
      d.set(PDFName.of('Rect'), makeNumArr(doc, [60, 600, 220, 660]));
      setup(d);
      annots.push(doc.context.register(d));
    };

    // Markup: Highlight, Underline, StrikeOut, Squiggly with QuadPoints & grayscale C
    for (const subtype of ['Highlight', 'Underline', 'StrikeOut', 'Squiggly']) {
      addDict((d) => {
        d.set(PDFName.of('Subtype'), PDFName.of(subtype));
        d.set(PDFName.of('QuadPoints'), makeNumArr(doc, [60, 660, 220, 660, 60, 600, 220, 600]));
        d.set(PDFName.of('C'), makeNumArr(doc, [0.5])); // 1-element grayscale
        d.set(PDFName.of('Contents'), PDFHexString.fromText(`${subtype} text`));
        d.set(PDFName.of('T'), PDFString.of('Reviewer'));
      });
    }

    // FreeText plain + FreeTextCallout with /CL
    addDict((d) => {
      d.set(PDFName.of('Subtype'), PDFName.of('FreeText'));
      d.set(PDFName.of('Contents'), PDFString.of('Plain free text'));
    });
    addDict((d) => {
      d.set(PDFName.of('Subtype'), PDFName.of('FreeText'));
      d.set(PDFName.of('IT'), PDFName.of('FreeTextCallout'));
      d.set(PDFName.of('CL'), makeNumArr(doc, [40, 580, 60, 610, 80, 620]));
    });

    // Ink with /InkList
    addDict((d) => {
      d.set(PDFName.of('Subtype'), PDFName.of('Ink'));
      const inkList = PDFArray.withContext(doc.context);
      inkList.push(makeNumArr(doc, [70, 610, 120, 630, 180, 620]));
      d.set(PDFName.of('InkList'), inkList);
    });

    // Circle + dashed /BS + /IC
    addDict((d) => {
      d.set(PDFName.of('Subtype'), PDFName.of('Circle'));
      d.set(PDFName.of('C'), makeNumArr(doc, [0.1, 0.2, 0.9]));
      d.set(PDFName.of('IC'), makeNumArr(doc, [0.9, 0.95, 1]));
      const bs = PDFDict.withContext(doc.context);
      bs.set(PDFName.of('W'), PDFNumber.of(3));
      bs.set(PDFName.of('S'), PDFName.of('D'));
      d.set(PDFName.of('BS'), bs);
    });

    // Line (arrow) & Line (plain with Circle/Square ends)
    addDict((d) => {
      d.set(PDFName.of('Subtype'), PDFName.of('Line'));
      d.set(PDFName.of('L'), makeNumArr(doc, [60, 610, 200, 650]));
      const le = PDFArray.withContext(doc.context);
      le.push(PDFName.of('Circle'));
      le.push(PDFName.of('OpenArrow'));
      d.set(PDFName.of('LE'), le);
    });
    addDict((d) => {
      d.set(PDFName.of('Subtype'), PDFName.of('Line'));
      d.set(PDFName.of('L'), makeNumArr(doc, [60, 610, 200, 650]));
      const le = PDFArray.withContext(doc.context);
      le.push(PDFName.of('Square'));
      le.push(PDFName.of('None'));
      d.set(PDFName.of('LE'), le);
    });

    // Polygon (normal), Polygon (Cloud /BE /S /C), PolyLine
    addDict((d) => {
      d.set(PDFName.of('Subtype'), PDFName.of('Polygon'));
      d.set(PDFName.of('Vertices'), makeNumArr(doc, [60, 600, 160, 600, 110, 660]));
    });
    addDict((d) => {
      d.set(PDFName.of('Subtype'), PDFName.of('Polygon'));
      const be = PDFDict.withContext(doc.context);
      be.set(PDFName.of('S'), PDFName.of('C'));
      d.set(PDFName.of('BE'), be);
    });
    addDict((d) => {
      d.set(PDFName.of('Subtype'), PDFName.of('PolyLine'));
      d.set(PDFName.of('Vertices'), makeNumArr(doc, [60, 600, 120, 640, 200, 610]));
    });

    // Stamp & Redact
    addDict((d) => {
      d.set(PDFName.of('Subtype'), PDFName.of('Stamp'));
      d.set(PDFName.of('Name'), PDFName.of('Confidential'));
    });
    addDict((d) => {
      d.set(PDFName.of('Subtype'), PDFName.of('Redact'));
    });

    // eSZ Link without ESZData (URI + internal page Dest) + invalid ESZData fallback + ignored subtypes
    addDict((d) => {
      d.set(PDFName.of('Subtype'), PDFName.of('Link'));
      d.set(PDFName.of('NM'), PDFString.of('esz_link_uri'));
      const act = PDFDict.withContext(doc.context);
      act.set(PDFName.of('S'), PDFName.of('URI'));
      act.set(PDFName.of('URI'), PDFString.of('https://example.org/valid'));
      d.set(PDFName.of('A'), act);
    });
    addDict((d) => {
      d.set(PDFName.of('Subtype'), PDFName.of('Link'));
      d.set(PDFName.of('NM'), PDFString.of('esz_link_page'));
      const dest = PDFArray.withContext(doc.context);
      dest.push(p2.ref);
      dest.push(PDFName.of('Fit'));
      d.set(PDFName.of('Dest'), dest);
    });
    // Invalid ESZData base64/JSON falls through to standard parser
    addDict((d) => {
      d.set(PDFName.of('Subtype'), PDFName.of('Square'));
      d.set(PDFName.of('ESZData'), PDFString.of('not-valid-base64!!!'));
    });
    // Malformed ESZData JSON with javascript: URL sanitized away
    addDict((d) => {
      d.set(PDFName.of('Subtype'), PDFName.of('Link'));
      d.set(
        PDFName.of('ESZData'),
        PDFString.of(
          btoa(
            JSON.stringify({
              id: 'evil_link',
              tool: 'link',
              x: 0.1,
              y: 0.1,
              width: 0.2,
              height: 0.05,
              linkTarget: {type: 'url', value: 'javascript:alert(1)'},
            }),
          ),
        ),
      );
    });
    // Ignored subtypes: Widget, Popup, Unknown
    addDict((d) => d.set(PDFName.of('Subtype'), PDFName.of('Widget')));
    addDict((d) => d.set(PDFName.of('Subtype'), PDFName.of('Popup')));
    addDict((d) => d.set(PDFName.of('Subtype'), PDFName.of('UnknownCustom')));

    p1.node.set(PDFName.of('Annots'), annots);
    const bytes = await doc.save();
    const parsed = await readPdfAnnotationsFromBytes(bytes);

    const tools = parsed.map((a) => a.tool);
    expect(tools).toEqual(
      expect.arrayContaining([
        'highlight',
        'underline',
        'strikethrough',
        'squiggly',
        'text',
        'callout',
        'freehand',
        'ellipse',
        'arrow',
        'line',
        'polygon',
        'cloud',
        'polyline',
        'stamp',
        'redact',
        'link',
        'rect',
      ]),
    );
    expect(parsed.find((a) => a.id === 'link_uri')?.linkTarget).toEqual({
      type: 'url',
      value: 'https://example.org/valid',
    });
    expect(parsed.find((a) => a.id === 'link_page')?.linkTarget).toEqual({
      type: 'page',
      value: '2',
    });
    // javascript: URL must be stripped on read
    expect(parsed.find((a) => a.id === 'evil_link')?.linkTarget).toBeUndefined();
    expect(parsed.find((a) => a.tool === 'stamp')?.text).toBe('CONFIDENTIAL');
    expect(parsed.find((a) => a.tool === 'ellipse')?.strokeStyle).toBe('dashed');
  });

  /* ---------------------------------------------------------------------- */
  /* 2. pdfCoordUtils.ts — snap, shift constrain, smooth, SVG paths, DOM    */
  /* ---------------------------------------------------------------------- */
  it('covers snapping, Shift constraints, Chaikin smoothing, SVG paths, DOM selection quads, and polyline hit-testing', () => {
    expect(computeQuadsBoundingBox([])).toEqual({x: 0, y: 0, width: 0.02, height: 0.02});
    const bbox = computeQuadsBoundingBox([
      [0.1, 0.2, 0.4, 0.2, 0.1, 0.25, 0.4, 0.25],
      [0.15, 0.26, 0.5, 0.26, 0.15, 0.3, 0.5, 0.3],
    ]);
    expect(bbox.x).toBeCloseTo(0.1, 5);
    expect(bbox.width).toBeCloseTo(0.4, 5);

    // Mock DOM Selection + pageSheetElement for domSelectionToNormalizedQuads
    const fakeNode = {} as Node;
    const fakePage = {
      getBoundingClientRect: () => ({left: 100, top: 200, right: 600, bottom: 1000, width: 500, height: 800}),
      contains: () => true,
    } as unknown as HTMLElement;
    const fakeSelection = {
      isCollapsed: false,
      rangeCount: 1,
      toString: () => 'Selected phrase',
      getRangeAt: () => ({
        commonAncestorContainer: fakeNode,
        getClientRects: () => [
          {left: 150, top: 280, right: 250, bottom: 300, width: 100, height: 20},
          {left: 252, top: 281, right: 350, bottom: 300, width: 98, height: 19},
          {left: 150, top: 320, right: 300, bottom: 340, width: 150, height: 20},
        ],
      }),
    } as unknown as Selection;

    expect(domSelectionToNormalizedQuads(null, fakePage)).toBeNull();
    const domRes = domSelectionToNormalizedQuads(fakeSelection, fakePage);
    expect(domRes).not.toBeNull();
    expect(domRes!.quads).toHaveLength(2); // First two merged on same line, third on next line
    expect(domRes!.text).toBe('Selected phrase');

    // Snapping to page center + other objects
    const snapped = computeSnapPosition(
      {x: 0.398, y: 0.058, width: 0.2, height: 0.1},
      [{x: 0.2, y: 0.5, width: 0.1, height: 0.1}],
      0.015,
    );
    expect(snapped.x).toBeCloseTo(0.4, 4); // center aligns to 0.5
    expect(snapped.y).toBeCloseTo(0.06, 4); // margin snap
    expect(snapped.guides.length).toBe(2);

    // Shift constraints
    const sq = constrainPointWithShift({x: 0.2, y: 0.2}, {x: 0.5, y: 0.25}, 'square', 1);
    expect(Math.abs(sq.x - 0.2)).toBeCloseTo(Math.abs(sq.y - 0.2), 4);
    const a45 = constrainPointWithShift({x: 0.2, y: 0.2}, {x: 0.5, y: 0.22}, 'angle45', 1);
    expect(a45.y).toBeCloseTo(0.2, 4); // snaps to 0° horizontal
    expect(constrainPointWithShift({x: 0.2, y: 0.2}, {x: 0.2, y: 0.2}, 'angle45', 1)).toEqual({x: 0.2, y: 0.2});

    // Freehand smoothing
    const rawPts = [
      {x: 0.1, y: 0.1, pressure: 0.4},
      {x: 0.1001, y: 0.1001, pressure: 0.4},
      {x: 0.2, y: 0.15, pressure: 0.7},
      {x: 0.3, y: 0.1, pressure: 0.5},
      {x: 0.4, y: 0.2, pressure: 0.8},
    ];
    expect(smoothFreehandPoints(rawPts, 0)).toBe(rawPts);
    expect(smoothFreehandPoints(rawPts, 45).length).toBeGreaterThan(rawPts.length - 1);
    expect(smoothFreehandPoints(rawPts, 80).length).toBeGreaterThan(smoothFreehandPoints(rawPts, 45).length);

    // SVG cloud & squiggly paths
    expect(buildCloudSvgPath(10, 20, 120, 80)).toMatch(/^M 10\.00 20\.00[\s\S]+Z$/);
    expect(buildSquigglySvgPath(10, 50, 100)).toContain('Q ');
    expect(buildSquigglySvgPath(10, 11, 100)).toContain('L ');

    // Units & measurements edge cases
    expect(getDefaultPointsPerUnit('pt')).toBe(1);
    expect(getDefaultPointsPerUnit('cm')).toBeCloseTo(72 / 2.54, 4);
    expect(getDefaultPointsPerUnit('mm')).toBeCloseTo(72 / 25.4, 4);
    expect(getDefaultPointsPerUnit('in')).toBe(72);
    expect(computeDistanceMeasurement({x: 0, y: 0}, {x: 1, y: 0}, 72, 72).value).toBeCloseTo(25.4, 1);
    expect(computePolygonAreaPerimeter([{x: 0, y: 0}, {x: 1, y: 0}], 100, 100).area).toBe(0);

    // Polyline hit testing
    expect(distancePointToPolyline({x: 0.5, y: 0.5}, [])).toBe(Infinity);
    expect(distancePointToPolyline({x: 0.1, y: 0.1}, [{x: 0.4, y: 0.5}])).toBeCloseTo(0.5, 5);
    expect(
      distancePointToPolyline({x: 0.25, y: 0.2}, [
        {x: 0.1, y: 0.1},
        {x: 0.4, y: 0.1},
      ]),
    ).toBeCloseTo(0.1, 5);
  });

  /* ---------------------------------------------------------------------- */
  /* 3. pdfTextEdit.ts — font matching, grouping, bg sampling, URL/replace  */
  /* ---------------------------------------------------------------------- */
  it('covers font matching, canvas background sampling, document URL detection, find-replace, and rotated/aligned text edits', async () => {
    expect(matchPdfFontNameToBundled('LiberationSans-Bold').isExactMatch).toBe(true);
    expect(matchPdfFontNameToBundled('LiberationSerif-Italic').fontFamily).toBe('Liberation Serif');
    expect(matchPdfFontNameToBundled('LiberationMono').fontFamily).toBe('Liberation Mono');
    expect(matchPdfFontNameToBundled('Carlito').fontFamily).toBe('Carlito');
    expect(matchPdfFontNameToBundled('Caladea').fontFamily).toBe('Caladea');
    expect(matchPdfFontNameToBundled('ABCDEF+Calibri-BoldItalic')).toMatchObject({
      fontFamily: 'Carlito',
      bold: true,
      italic: true,
      isExactMatch: false,
    });
    expect(matchPdfFontNameToBundled('Cambria').fontFamily).toBe('Caladea');
    expect(matchPdfFontNameToBundled('CourierNew').fontFamily).toBe('Liberation Mono');
    expect(matchPdfFontNameToBundled('TimesNewRomanPSMT').fontFamily).toBe('Liberation Serif');
    expect(matchPdfFontNameToBundled('g_d0_f1').notice).toContain('close match');

    // Mock canvas for samplePageBackgroundColor
    expect(samplePageBackgroundColor(null, {x: 0.1, y: 0.1, width: 0.2, height: 0.1})).toBe('#FFFFFF');
    const mockCanvas = {
      width: 100,
      height: 100,
      getContext: () => ({
        getImageData: () => ({data: new Uint8ClampedArray([240, 248, 255, 255])}),
      }),
    } as unknown as HTMLCanvasElement;
    expect(
      samplePageBackgroundColor(mockCanvas, {x: 0.1, y: 0.1, width: 0.3, height: 0.2}),
    ).toBe('#F0F8FF');

    // Grouping multi-line runs + URL detection on raw runs
    const blocks = groupPdfTextItemsIntoBlocks(
      [
        {str: 'Hello', transform: [12, 0, 0, 12, 60, 700], width: 32, height: 12, fontName: 'LiberationSans'},
        {str: 'World', transform: [12, 0, 0, 12, 96, 700], width: 34, height: 12, fontName: 'LiberationSans'},
        {str: 'Second line here', transform: [12, 0, 0, 12, 60, 684], width: 90, height: 12, fontName: 'LiberationSans'},
      ],
      600,
      800,
      0,
      0,
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0].text).toContain('Hello World');
    expect(blocks[0].lineCount).toBe(2);

    const urls = detectUrlsInTextRuns(
      [
        {
          str: 'Visit www.example.org, mail test@example.org, or https://example.org/a.',
          transform: [11, 0, 0, 11, 50, 700],
          width: 300,
          height: 11,
        },
      ],
      600,
      800,
      0,
      0,
    );
    expect(urls.map((u) => u.url)).toEqual([
      'https://www.example.org/',
      'mailto:test@example.org',
      'https://example.org/a',
    ]);

    // Real pdf.js document URL detection + findTextBlocksForReplace
    const textPdf = await buildTextOnlyPdf();
    const jsHandle = await openWithPdfJs(textPdf);
    try {
      const detected = await detectUrlsInPdfDocument(jsHandle.doc);
      expect(detected.some((d) => d.url.startsWith('mailto:engineering@example.org'))).toBe(true);
      expect(detected.some((d) => d.url.startsWith('https://example.org/docs'))).toBe(true);

      const matches = await findTextBlocksForReplace(jsHandle.doc, 'Specification', {matchCase: true});
      expect(matches.length).toBeGreaterThanOrEqual(1);
      expect(matches[0].pageNumber).toBe(1);

      // Invalid regex & empty query return [] cleanly
      expect(await findTextBlocksForReplace(jsHandle.doc, '   ')).toEqual([]);
      expect(await findTextBlocksForReplace(jsHandle.doc, '[invalid(', {useRegex: true})).toEqual([]);
    } finally {
      await jsHandle.destroy();
    }

    // applyTextEditsToPdfBytes with whiteout, add-text, center/right align, 3-char hex, rotated page, invisible text
    const rotPdf = await buildRotatedPagesPdf();
    const edited = await applyTextEditsToPdfBytes(
      rotPdf,
      [
        {
          id: 'te_center',
          pageIndex: 0,
          originalBbox: {x: 0.1, y: 0.2, width: 0.5, height: 0.08},
          originalText: 'Old',
          newText: 'Centered replacement text line that wraps cleanly',
          fontFamily: 'Liberation Sans',
          fontSize: 12,
          color: '#123',
          backgroundColor: '#FFF',
          bold: true,
          italic: false,
          align: 'center',
          lineHeight: 1.3,
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'te_rot90',
          pageIndex: 1,
          originalBbox: {x: 0.1, y: 0.3, width: 0.4, height: 0.06},
          originalText: 'Old',
          newText: 'Right aligned rotated text',
          fontFamily: 'Liberation Serif',
          fontSize: 11,
          color: '#0F172A',
          backgroundColor: '#FFFFFF',
          bold: false,
          italic: true,
          align: 'right',
          lineHeight: 1.25,
          invisibleTextLayer: true,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      [
        {
          id: 'wo_1',
          pageIndex: 0,
          tool: 'whiteout',
          x: 0.1,
          y: 0.1,
          width: 0.2,
          height: 0.05,
          color: '#FFFFFF',
          fillColor: '#FFFFFF',
          opacity: 1,
          strokeWidth: 1,
        },
        {
          id: 'at_1',
          pageIndex: 0,
          tool: 'add-text',
          x: 0.1,
          y: 0.5,
          width: 0.4,
          height: 0.06,
          color: '#0F172A',
          fillColor: '#FEF9C3',
          opacity: 1,
          strokeWidth: 1,
          text: 'Added selectable paragraph',
          fontFamily: 'Liberation Mono',
          fontSize: 11,
        },
      ],
    );
    expect((await PDFDocument.load(edited)).getPageCount()).toBe(4);
    // No-op when empty
    expect(await applyTextEditsToPdfBytes(rotPdf, [], [])).toBe(rotPdf);
  });

  /* ---------------------------------------------------------------------- */
  /* 4. pdfSearchRedact.ts — searchPdfForRedactions & redactMatchesToAnns   */
  /* ---------------------------------------------------------------------- */
  it('searches real PDFs for PII/regex redactions, converts matches to redact annotations, and scrubs metadata', async () => {
    const textPdf = await buildTextOnlyPdf();
    const jsHandle = await openWithPdfJs(textPdf);
    try {
      const emailMatches = await searchPdfForRedactions(
        jsHandle.doc,
        '[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}',
        {useRegex: true},
      );
      expect(emailMatches.length).toBeGreaterThanOrEqual(1);
      expect(emailMatches[0].matchedText).toBe('engineering@example.org');

      const ssnMatches = await searchPdfForRedactions(jsHandle.doc, '123-45-6789', {matchCase: true});
      expect(ssnMatches).toHaveLength(1);

      const anns = redactMatchesToAnnotations([...emailMatches, ...ssnMatches]);
      expect(anns.length).toBe(emailMatches.length + 1);
      expect(anns[0].tool).toBe('redact');
      expect(anns[0].text).toContain('engineering@example.org');
    } finally {
      await jsHandle.destroy();
    }

    // Zero-length regex safety guard + invalid regex
    expect(
      matchRedactionRunsOnPage(
        [{str: 'abc', transform: [10, 0, 0, 10, 10, 10], width: 30, height: 10}],
        'a*',
        {useRegex: true, pageWidthPt: 600, pageHeightPt: 800, pageIndex: 0},
      ).length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      matchRedactionRunsOnPage([], '[bad', {useRegex: true, pageWidthPt: 600, pageHeightPt: 800, pageIndex: 0}),
    ).toEqual([]);

    const scrubbed = await scrubPdfMetadataBytes(textPdf);
    const scrubbedDoc = await PDFDocument.load(scrubbed);
    expect(scrubbedDoc.getTitle() ?? '').toBe('');
    expect(scrubbedDoc.getAuthor() ?? '').toBe('');
  });

  /* ---------------------------------------------------------------------- */
  /* 5. useEditStore.ts — preferences, presets, clipboard, format painter   */
  /* ---------------------------------------------------------------------- */
  it('covers useEditStore tool presets, preferences, selection, clipboard, format painter, and text/image edit actions', () => {
    const allTools: PdfAnnotationTool[] = [
      'select',
      'highlight',
      'highlighter-pen',
      'underline',
      'strikethrough',
      'squiggly',
      'sticky',
      'arrow',
      'line',
      'rounded-rect',
      'cloud',
      'text',
      'callout',
      'stamp',
      'redact',
      'link',
      'measure-distance',
      'measure-area',
      'add-text',
      'whiteout',
    ];
    for (const tool of allTools) {
      const style = getDefaultStyleForTool(tool);
      expect(style.color).toBeTruthy();
    }

    const fileId = 'cov_store_doc';
    const s = useEditStore.getState();
    s.resetDoc(fileId);
    s.ensureDoc(fileId);
    s.setAuthorName('  Alice  ');
    expect(useEditStore.getState().authorName).toBe('Alice');
    s.setAuthorName('   ');
    expect(useEditStore.getState().authorName).toBe('Local User');
    s.setStylusFirstMode(true);
    expect(useEditStore.getState().stylusFirstMode).toBe(true);
    s.updateToolDefault('rect', {strokeWidth: 4});
    expect(useEditStore.getState().toolDefaults.rect?.strokeWidth).toBe(4);

    const stamp = s.addCustomStamp({label: 'QA PASS', kind: 'text', text: 'QA PASS', color: '#15803D'});
    expect(useEditStore.getState().customStamps.some((x) => x.id === stamp.id)).toBe(true);
    s.deleteCustomStamp(stamp.id);
    expect(useEditStore.getState().customStamps.some((x) => x.id === stamp.id)).toBe(false);

    s.setActiveTool(fileId, 'rect');
    s.setSmoothing(fileId, 120);
    expect(useEditStore.getState().docs[fileId].smoothing).toBe(100);
    s.setMeasureScale(fileId, {pointsPerUnit: 72, unit: 'in'});
    s.setPendingStamp(fileId, {name: 'Draft', label: 'DRAFT', color: '#DC2626'});
    s.setPendingImageDataUrl(fileId, 'data:image/png;base64,AA==');
    s.markClean(fileId);
    expect(useEditStore.getState().docs[fileId].dirty).toBe(false);

    const a1 = s.addAnnotation(fileId, {pageIndex: 0, tool: 'rect', x: 0.1, y: 0.1, width: 0.2, height: 0.1, color: '#DC2626'});
    const a2 = s.addAnnotation(fileId, {pageIndex: 0, tool: 'rect', x: 0.4, y: 0.1, width: 0.2, height: 0.1, color: '#1D4ED8'});
    s.selectAllOnPage(fileId, 0);
    expect(useEditStore.getState().docs[fileId].selectedIds).toHaveLength(2);
    s.toggleSelectId(fileId, a1.id);
    expect(useEditStore.getState().docs[fileId].selectedIds).toEqual([a2.id]);
    s.clearSelection(fileId);
    expect(useEditStore.getState().docs[fileId].selectedIds).toEqual([]);

    // Style transfer & format painter
    expect(s.applyStyleToSimilar(fileId, a1.id)).toBe(1);
    s.pickFormatPainter(fileId, a1.id);
    expect(s.applyFormatPainter(fileId, a2.id)).toBe(true);
    expect(s.applyFormatPainter(fileId, a2.id)).toBe(false); // cleared after apply
    s.pickFormatPainter(fileId, a1.id);
    s.cancelFormatPainter(fileId);
    expect(useEditStore.getState().docs[fileId].formatPainterStyle).toBeNull();

    // Status & replies
    s.setAnnotationStatus(fileId, a1.id, 'completed');
    expect(s.addReply(fileId, a1.id, '   ')).toBeNull();
    expect(s.addReply(fileId, 'missing', 'hi')).toBeNull();
    expect(s.addReply(fileId, a1.id, 'Looks good', 'Bob')?.author).toBe('Bob');

    // Cut + Paste across pages
    s.selectIds(fileId, [a1.id]);
    expect(s.cutSelected(fileId)).toBe(1);
    const pasted = s.pasteClipboard(fileId, 1);
    expect(pasted).toHaveLength(1);
    expect(pasted[0].pageIndex).toBe(1);

    // Replace & hydrate
    s.replaceAnnotations(fileId, [a2], true);
    expect(useEditStore.getState().docs[fileId].history.present.annotations).toHaveLength(1);
    s.hydratePdfAnnotations(fileId, [a1, a2]);
    expect(useEditStore.getState().docs[fileId].hydratedFromPdf).toBe(true);

    // Text & image edit selection / clear
    s.selectTextEdit(fileId, 'te_1');
    expect(useEditStore.getState().docs[fileId].activeTextEditId).toBe('te_1');
    s.clearTextEdits(fileId, true);
    expect(useEditStore.getState().docs[fileId].activeTextEditId).toBeNull();
    s.selectImageEdit(fileId, 'ie_1');
    expect(useEditStore.getState().docs[fileId].activeImageEditId).toBe('ie_1');
    s.clearImageEdits(fileId, true);
    expect(useEditStore.getState().docs[fileId].activeImageEditId).toBeNull();
  });
});
