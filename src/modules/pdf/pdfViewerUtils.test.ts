import fs from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFRef,
  PDFString,
  StandardFonts,
  degrees,
} from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  DESKTOP_MAX_CANVAS_DIM,
  DESKTOP_MAX_CANVAS_PIXELS,
  MAX_LIVE_CANVASES,
  MAX_PDF_ZOOM,
  MIN_PDF_ZOOM,
  MOBILE_MAX_CANVAS_DIM,
  MOBILE_MAX_CANVAS_PIXELS,
  clampPdfZoom,
  computePageDisplayMetrics,
  computeSafeCanvasRenderParams,
  computeZoomScrollPosition,
  extractBlockedScheme,
  extractPdfOutline,
  findTextOccurrences,
  getRememberedPdfZoomKey,
  loadAllPdfPageBaseSizes,
  parseRememberedPdfZoom,
  pickCurrentPageFromObservations,
  resolvePdfDestinationToPage,
  sanitizePdfExternalUrl,
  selectBufferedPages,
  serializeRememberedPdfZoom,
} from './pdfViewerUtils';

const MIXED_SIZES: Array<[number, number]> = [
  [595, 842], // A4 portrait
  [842, 595], // A4 landscape
  [612, 792], // US Letter
  [612, 1008], // US Legal
  [420, 595], // A5 portrait
];

async function buildSpec200PagePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);

  const pageRefs: PDFRef[] = [];
  for (let i = 0; i < 200; i++) {
    const [w, h] = MIXED_SIZES[i % MIXED_SIZES.length];
    const page = doc.addPage([w, h]);
    page.drawText(`Page ${i + 1} of 200 (${w}x${h})`, {
      x: 40,
      y: h - 60,
      size: 16,
      font,
    });
    pageRefs.push(page.ref);
  }

  // Named destinations in /Names -> /Dests (to Page 100 and Page 200)
  const dest100 = doc.context.obj([pageRefs[99], PDFName.of('Fit')]);
  const dest200 = doc.context.obj([pageRefs[199], PDFName.of('Fit')]);
  const destsNameTree = doc.context.obj({
    Names: [PDFString.of('chapter-100'), dest100, PDFString.of('chapter-200'), dest200],
  });
  doc.catalog.set(PDFName.of('Names'), doc.context.obj({Dests: destsNameTree}));

  // Add links on Page 1: named internal, explicit array internal, https, mailto, javascript:, file:
  const p1 = doc.getPage(0);
  const annots = doc.context.obj([
    doc.context.register(
      doc.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Link'),
        Rect: [40, 700, 240, 725],
        Dest: PDFString.of('chapter-100'),
      }),
    ),
    doc.context.register(
      doc.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Link'),
        Rect: [40, 660, 240, 685],
        Dest: [pageRefs[199], PDFName.of('Fit')],
      }),
    ),
    doc.context.register(
      doc.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Link'),
        Rect: [40, 620, 240, 645],
        A: {S: PDFName.of('URI'), URI: PDFString.of('https://example.com/docs')},
      }),
    ),
    doc.context.register(
      doc.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Link'),
        Rect: [40, 580, 240, 605],
        A: {S: PDFName.of('URI'), URI: PDFString.of('mailto:reader@example.com')},
      }),
    ),
    doc.context.register(
      doc.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Link'),
        Rect: [40, 540, 240, 565],
        A: {S: PDFName.of('URI'), URI: PDFString.of('javascript:alert(1)')},
      }),
    ),
    doc.context.register(
      doc.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Link'),
        Rect: [40, 500, 240, 525],
        A: {S: PDFName.of('URI'), URI: PDFString.of('file:///etc/passwd')},
      }),
    ),
  ]);
  p1.node.set(PDFName.of('Annots'), annots);

  // Add 20 bookmarks in /Outlines (pages 1, 11, 21, ..., 191)
  const outlineRootRef = doc.context.nextRef();
  const itemRefs: PDFRef[] = [];
  const itemDicts: PDFDict[] = [];

  for (let b = 0; b < 20; b++) {
    const targetIdx = b * 10;
    const itemRef = doc.context.nextRef();
    const itemDict = doc.context.obj({
      Title: PDFHexString.fromText(`Section ${b + 1} (Page ${targetIdx + 1})`),
      Parent: outlineRootRef,
      Dest: b === 9 ? PDFString.of('chapter-100') : PDFArray.withContext(doc.context),
    });
    if (b !== 9) {
      const destArr = itemDict.get(PDFName.of('Dest')) as PDFArray;
      destArr.push(pageRefs[targetIdx]);
      destArr.push(PDFName.of('XYZ'));
      destArr.push(PDFNull);
      destArr.push(PDFNull);
      destArr.push(PDFNumber.of(0));
    }
    itemRefs.push(itemRef);
    itemDicts.push(itemDict);
  }

  for (let b = 0; b < 20; b++) {
    if (b > 0) itemDicts[b].set(PDFName.of('Prev'), itemRefs[b - 1]);
    if (b < 19) itemDicts[b].set(PDFName.of('Next'), itemRefs[b + 1]);
    doc.context.assign(itemRefs[b], itemDicts[b]);
  }

  const outlineRoot = doc.context.obj({
    Type: PDFName.of('Outlines'),
    First: itemRefs[0],
    Last: itemRefs[19],
    Count: PDFNumber.of(20),
  });
  doc.context.assign(outlineRootRef, outlineRoot);
  doc.catalog.set(PDFName.of('Outlines'), outlineRootRef);

  return doc.save();
}

async function buildSpecRotatedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const angle of [0, 90, 180, 270]) {
    const page = doc.addPage([595, 842]);
    page.setRotation(degrees(angle));
    page.drawText(`Rotated ${angle} degrees`, {x: 80, y: 740, size: 18, font});
  }
  return doc.save();
}

describe('sanitizePdfExternalUrl & extractBlockedScheme', () => {
  it('allows http, https, and mailto URLs', () => {
    expect(sanitizePdfExternalUrl('https://example.com/path?a=1#hash')).toBe(
      'https://example.com/path?a=1#hash',
    );
    expect(sanitizePdfExternalUrl('http://example.org')).toBe('http://example.org/');
    expect(sanitizePdfExternalUrl('  HTTPS://Example.COM/Test  ')).toBe('https://example.com/Test');
    expect(sanitizePdfExternalUrl('mailto:hello@example.com?subject=Hi')).toBe(
      'mailto:hello@example.com?subject=Hi',
    );
  });

  it('blocks javascript:, data:, vbscript:, file:, blob:, ftp:, protocol-relative, and control-char obfuscation', () => {
    const blockedCases = [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(document.domain)',
      'java\tscript:alert(1)',
      'java\nscript:alert(1)',
      '\u0000javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'blob:https://example.com/1234',
      'ftp://files.example.com/secret',
      '//evil.example/phish',
      'mailto:',
      'http://',
      '',
      '   ',
      'not-a-url',
    ];
    for (const raw of blockedCases) {
      expect(sanitizePdfExternalUrl(raw)).toBeNull();
    }
    expect(extractBlockedScheme('java\tscript:alert(1)')).toBe('javascript');
    expect(extractBlockedScheme('file:///etc/passwd')).toBe('file');
    expect(extractBlockedScheme('DATA:text/html,hi')).toBe('data');
    expect(extractBlockedScheme('//evil.example')).toBe('invalid');
  });
});

describe('resolvePdfDestinationToPage & extractPdfOutline', () => {
  it('resolves named destinations, explicit Ref arrays, explicit integer indices, and nested outlines', async () => {
    const refA = {num: 10, gen: 0};
    const refB = {num: 20, gen: 0};
    const mockDoc = {
      numPages: 200,
      getDestination: async (name: string) => {
        if (name === 'go-100') return [refA, {name: 'Fit'}];
        if (name === 'go-idx') return [199, {name: 'XYZ'}];
        return null;
      },
      getPageIndex: async (ref: unknown) => {
        if (ref === refA) return 99;
        if (ref === refB) return 49;
        throw new Error('Unknown ref');
      },
      getOutline: async () => [
        {
          title: 'Part 1',
          dest: [0, {name: 'Fit'}],
          items: [{title: 'Subchapter 50', dest: [refB, {name: 'Fit'}]}],
        },
        {title: 'Named Chapter 100', dest: 'go-100'},
      ],
    };

    expect(await resolvePdfDestinationToPage(mockDoc, 'go-100')).toBe(100);
    expect(await resolvePdfDestinationToPage(mockDoc, 'go-idx')).toBe(200);
    expect(await resolvePdfDestinationToPage(mockDoc, [refB, {name: 'Fit'}])).toBe(50);
    expect(await resolvePdfDestinationToPage(mockDoc, [0])).toBe(1);
    expect(await resolvePdfDestinationToPage(mockDoc, [250])).toBeNull();
    expect(await resolvePdfDestinationToPage(mockDoc, [-1])).toBeNull();
    expect(await resolvePdfDestinationToPage(mockDoc, 'missing-dest')).toBeNull();

    const outline = await extractPdfOutline(mockDoc);
    expect(outline).toEqual([
      {title: 'Part 1', pageNumber: 1, depth: 0},
      {title: 'Subchapter 50', pageNumber: 50, depth: 1},
      {title: 'Named Chapter 100', pageNumber: 100, depth: 0},
    ]);
  });
});

describe('computeSafeCanvasRenderParams', () => {
  it('caps outputScale when high zoom or mobile viewport would exceed browser canvas limits', () => {
    const normal = computeSafeCanvasRenderParams({
      cssWidth: 800,
      cssHeight: 1130,
      devicePixelRatio: 2,
      isMobile: false,
    });
    expect(normal.wasCapped).toBe(false);
    expect(normal.pixelWidth).toBe(1600);
    expect(normal.pixelHeight).toBe(2260);

    const highZoomDesktop = computeSafeCanvasRenderParams({
      cssWidth: 4200,
      cssHeight: 6000,
      devicePixelRatio: 2,
      isMobile: false,
    });
    expect(highZoomDesktop.wasCapped).toBe(true);
    expect(highZoomDesktop.pixelWidth).toBeLessThanOrEqual(DESKTOP_MAX_CANVAS_DIM);
    expect(highZoomDesktop.pixelHeight).toBeLessThanOrEqual(DESKTOP_MAX_CANVAS_DIM);
    expect(highZoomDesktop.pixelWidth * highZoomDesktop.pixelHeight).toBeLessThanOrEqual(
      DESKTOP_MAX_CANVAS_PIXELS,
    );

    const highZoomMobile = computeSafeCanvasRenderParams({
      cssWidth: 2400,
      cssHeight: 3400,
      devicePixelRatio: 3,
      isMobile: true,
    });
    expect(highZoomMobile.wasCapped).toBe(true);
    expect(highZoomMobile.pixelWidth).toBeLessThanOrEqual(MOBILE_MAX_CANVAS_DIM);
    expect(highZoomMobile.pixelHeight).toBeLessThanOrEqual(MOBILE_MAX_CANVAS_DIM);
    expect(highZoomMobile.pixelWidth * highZoomMobile.pixelHeight).toBeLessThanOrEqual(
      MOBILE_MAX_CANVAS_PIXELS,
    );
  });
});

describe('selectBufferedPages & pickCurrentPageFromObservations', () => {
  it('strictly enforces MAX_LIVE_CANVASES cap across all layout modes', () => {
    expect(
      selectBufferedPages({
        layoutMode: 'single',
        numPages: 200,
        anchorPage: 100,
        visiblePages: [99, 100, 101],
      }),
    ).toEqual([100]);

    expect(
      selectBufferedPages({
        layoutMode: 'two-page',
        numPages: 200,
        anchorPage: 100,
        visiblePages: [99, 100, 101],
      }),
    ).toEqual([99, 100]);

    const continuous = selectBufferedPages({
      layoutMode: 'continuous',
      numPages: 200,
      anchorPage: 100,
      visiblePages: [90, 95, 98, 99, 100, 101, 102, 105, 110],
    });
    expect(continuous.length).toBeLessThanOrEqual(MAX_LIVE_CANVASES);
    expect(continuous).toContain(100);
    expect(continuous).toEqual([98, 99, 100, 101, 102, 105, 95].sort((a, b) => a - b));
  });

  it('picks the page crossing the 35% focal line', () => {
    const obs = new Map([
      [99, {ratio: 0.4, top: -300, bottom: 180, height: 480}],
      [100, {ratio: 0.85, top: 200, bottom: 720, height: 520}],
      [101, {ratio: 0.1, top: 740, bottom: 1200, height: 460}],
    ]);
    expect(pickCurrentPageFromObservations(obs, 0, 800)).toBe(100);
  });
});

describe('Real PDF integration (200-page mixed-size + rotated 0/90/180/270)', () => {
  it('reads all 200 mixed page sizes upfront, resolves 20 bookmarks, named/explicit links, and blocks unsafe schemes', async () => {
    const bytes = await buildSpec200PagePdf();
    const loadingTask = pdfjsLib.getDocument({data: bytes, disableWorker: true} as Parameters<
      typeof pdfjsLib.getDocument
    >[0]);
    const doc = await loadingTask.promise;

    try {
      expect(doc.numPages).toBe(200);

      let firstReadyCalled = false;
      const sizes = await loadAllPdfPageBaseSizes(doc, {
        onFirstPageReady: (s) => {
          firstReadyCalled = true;
          expect(s.width).toBeCloseTo(595, 0);
          expect(s.height).toBeCloseTo(842, 0);
        },
      });
      expect(firstReadyCalled).toBe(true);
      expect(sizes).toHaveLength(200);
      expect(sizes[0].width).toBeCloseTo(595, 0);
      expect(sizes[1].width).toBeCloseTo(842, 0); // landscape
      expect(sizes[1].height).toBeCloseTo(595, 0);
      expect(sizes[3].height).toBeCloseTo(1008, 0); // legal
      expect(sizes[4].width).toBeCloseTo(420, 0); // A5

      const outline = await extractPdfOutline(doc);
      expect(outline).toHaveLength(20);
      expect(outline[0].pageNumber).toBe(1);
      expect(outline[9].pageNumber).toBe(100); // named dest 'chapter-100'
      expect(outline[19].pageNumber).toBe(191);

      const page1 = await doc.getPage(1);
      const anns = (await page1.getAnnotations({intent: 'display'})) as Array<{
        subtype?: string;
        dest?: unknown;
        url?: string;
        unsafeUrl?: string;
      }>;
      const linkAnns = anns.filter((a) => a.subtype === 'Link');
      expect(linkAnns).toHaveLength(6);

      // Named destination -> Page 100
      expect(await resolvePdfDestinationToPage(doc, linkAnns[0].dest)).toBe(100);
      // Explicit destination array -> Page 200
      expect(await resolvePdfDestinationToPage(doc, linkAnns[1].dest)).toBe(200);
      // Safe external URLs
      expect(sanitizePdfExternalUrl(linkAnns[2].url ?? linkAnns[2].unsafeUrl)).toBe(
        'https://example.com/docs',
      );
      expect(sanitizePdfExternalUrl(linkAnns[3].url ?? linkAnns[3].unsafeUrl)).toBe(
        'mailto:reader@example.com',
      );
      // Blocked external URLs
      expect(sanitizePdfExternalUrl(linkAnns[4].url ?? linkAnns[4].unsafeUrl)).toBeNull();
      expect(sanitizePdfExternalUrl(linkAnns[5].url ?? linkAnns[5].unsafeUrl)).toBeNull();
    } finally {
      await loadingTask.destroy();
    }
  });

  it('computes rotated display metrics accurately for 0/90/180/270 pages and two-page spread', async () => {
    const bytes = await buildSpecRotatedPdf();
    const loadingTask = pdfjsLib.getDocument({data: bytes, disableWorker: true} as Parameters<
      typeof pdfjsLib.getDocument
    >[0]);
    const doc = await loadingTask.promise;

    try {
      const sizes = await loadAllPdfPageBaseSizes(doc);
      expect(sizes.map((s) => s.rotate)).toEqual([0, 90, 180, 270]);

      const metrics0 = computePageDisplayMetrics({
        baseSize: sizes[0],
        viewRotation: 0,
        containerWidth: 1000,
        containerHeight: 800,
        layoutMode: 'continuous',
        zoomMode: 'custom',
        zoom: 1,
      });
      const metrics90 = computePageDisplayMetrics({
        baseSize: sizes[1],
        viewRotation: 0,
        containerWidth: 1000,
        containerHeight: 800,
        layoutMode: 'continuous',
        zoomMode: 'custom',
        zoom: 1,
      });
      const metricsTwoPage = computePageDisplayMetrics({
        baseSize: sizes[0],
        viewRotation: 0,
        containerWidth: 1000,
        containerHeight: 800,
        layoutMode: 'two-page',
        zoomMode: 'fit-width',
        zoom: 1,
      });

      expect(metrics0.cssWidth).toBe(595);
      expect(metrics0.cssHeight).toBe(842);
      expect(metrics90.rotation).toBe(90);
      expect(metrics90.cssWidth).toBe(842);
      expect(metrics90.cssHeight).toBe(595);
      expect(metricsTwoPage.cssWidth).toBeLessThanOrEqual(464);
    } finally {
      await loadingTask.destroy();
    }
  });

  it('validates tests/fixtures PDFs automatically if present on disk', async () => {
    const bigPath = path.resolve(process.cwd(), 'tests/fixtures/big-200-pages.pdf');
    const rotPath = path.resolve(process.cwd(), 'tests/fixtures/rotated.pdf');

    if (fs.existsSync(bigPath)) {
      const data = new Uint8Array(fs.readFileSync(bigPath));
      const task = pdfjsLib.getDocument({data, disableWorker: true} as Parameters<
        typeof pdfjsLib.getDocument
      >[0]);
      const doc = await task.promise;
      try {
        expect(doc.numPages).toBe(200);
        const sizes = await loadAllPdfPageBaseSizes(doc);
        expect(sizes).toHaveLength(200);
        const outline = await extractPdfOutline(doc);
        expect(outline.length).toBeGreaterThanOrEqual(20);
      } finally {
        await task.destroy();
      }
    }

    if (fs.existsSync(rotPath)) {
      const data = new Uint8Array(fs.readFileSync(rotPath));
      const task = pdfjsLib.getDocument({data, disableWorker: true} as Parameters<
        typeof pdfjsLib.getDocument
      >[0]);
      const doc = await task.promise;
      try {
        const sizes = await loadAllPdfPageBaseSizes(doc);
        expect(sizes.map((s) => s.rotate)).toEqual([0, 90, 180, 270]);
      } finally {
        await task.destroy();
      }
    }
  });
});

describe('STEP 1b: clampPdfZoom & computeZoomScrollPosition', () => {
  it('clamps zoom safely within [MIN_PDF_ZOOM, MAX_PDF_ZOOM] and guards non-finite inputs', () => {
    expect(clampPdfZoom(0.05)).toBe(MIN_PDF_ZOOM);
    expect(clampPdfZoom(8.5)).toBe(MAX_PDF_ZOOM);
    expect(clampPdfZoom(1.35)).toBe(1.35);
    expect(clampPdfZoom(Number.NaN)).toBe(1);
    expect(clampPdfZoom(Number.POSITIVE_INFINITY)).toBe(1);
  });

  it('keeps the document coordinate under an off-center focal point invariant during zoom in and out', () => {
    const prevScrollLeft = 180;
    const prevScrollTop = 940;
    const prevScale = 1.0;
    const nextScale = 1.75;
    const focalOffsetX = 320;
    const focalOffsetY = 210;

    const zoomedIn = computeZoomScrollPosition({
      prevScrollLeft,
      prevScrollTop,
      prevScale,
      nextScale,
      focalOffsetX,
      focalOffsetY,
    });

    const docXBefore = (prevScrollLeft + focalOffsetX) / prevScale;
    const docYBefore = (prevScrollTop + focalOffsetY) / prevScale;
    const docXAfter = (zoomedIn.scrollLeft + focalOffsetX) / nextScale;
    const docYAfter = (zoomedIn.scrollTop + focalOffsetY) / nextScale;

    expect(docXAfter).toBeCloseTo(docXBefore, 6);
    expect(docYAfter).toBeCloseTo(docYBefore, 6);

    const zoomedOut = computeZoomScrollPosition({
      prevScrollLeft: zoomedIn.scrollLeft,
      prevScrollTop: zoomedIn.scrollTop,
      prevScale: nextScale,
      nextScale: prevScale,
      focalOffsetX,
      focalOffsetY,
    });
    expect(zoomedOut.scrollLeft).toBeCloseTo(prevScrollLeft, 6);
    expect(zoomedOut.scrollTop).toBeCloseTo(prevScrollTop, 6);

    // Clamps negative scroll positions to 0
    const nearOrigin = computeZoomScrollPosition({
      prevScrollLeft: 0,
      prevScrollTop: 0,
      prevScale: 2.0,
      nextScale: 0.5,
      focalOffsetX: 100,
      focalOffsetY: 100,
    });
    expect(nearOrigin.scrollLeft).toBe(0);
    expect(nearOrigin.scrollTop).toBe(0);
  });
});

describe('STEP 1b: findTextOccurrences', () => {
  it('supports case-insensitive and exact matchCase search with non-overlapping indices', () => {
    const sample = 'Alpha beta alpha ALPHA alPhA';
    const insensitive = findTextOccurrences(sample, 'alpha', false);
    expect(insensitive).toEqual([
      {start: 0, end: 5},
      {start: 11, end: 16},
      {start: 17, end: 22},
      {start: 23, end: 28},
    ]);

    const sensitiveLower = findTextOccurrences(sample, 'alpha', true);
    expect(sensitiveLower).toEqual([{start: 11, end: 16}]);

    const sensitiveUpper = findTextOccurrences(sample, 'ALPHA', true);
    expect(sensitiveUpper).toEqual([{start: 17, end: 22}]);

    expect(findTextOccurrences('aaaa', 'aa', false)).toEqual([
      {start: 0, end: 2},
      {start: 2, end: 4},
    ]);

    expect(findTextOccurrences(sample, '', false)).toEqual([]);
    expect(findTextOccurrences('', 'alpha', false)).toEqual([]);
  });
});

describe('STEP 1b: Remembered PDF zoom persistence helpers', () => {
  it('generates per-file keys and round-trips valid zoom states while rejecting invalid payloads', () => {
    expect(getRememberedPdfZoomKey('doc-42')).toBe('pdf_zoom_doc-42');

    const serializedCustom = serializeRememberedPdfZoom({zoomMode: 'custom', zoom: 1.45});
    expect(parseRememberedPdfZoom(serializedCustom)).toEqual({zoomMode: 'custom', zoom: 1.45});

    const serializedFitPage = serializeRememberedPdfZoom({zoomMode: 'fit-page', zoom: 99});
    expect(parseRememberedPdfZoom(serializedFitPage)).toEqual({
      zoomMode: 'fit-page',
      zoom: MAX_PDF_ZOOM,
    });

    const serializedFitWidth = serializeRememberedPdfZoom({zoomMode: 'fit-width', zoom: 0.01});
    expect(parseRememberedPdfZoom(serializedFitWidth)).toEqual({
      zoomMode: 'fit-width',
      zoom: MIN_PDF_ZOOM,
    });

    expect(parseRememberedPdfZoom(undefined)).toBeNull();
    expect(parseRememberedPdfZoom('not-json')).toBeNull();
    expect(parseRememberedPdfZoom(JSON.stringify({zoomMode: 'unknown', zoom: 1}))).toBeNull();
    expect(parseRememberedPdfZoom(JSON.stringify({zoomMode: 'custom', zoom: 'abc'}))).toBeNull();
  });
});

