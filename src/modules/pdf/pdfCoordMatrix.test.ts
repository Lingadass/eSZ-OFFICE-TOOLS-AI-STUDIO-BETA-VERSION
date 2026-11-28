import {describe, expect, it} from 'vitest';
import {
  computeDistanceMeasurement,
  computePolygonAreaPerimeter,
  displayPointToPdfPagePoint,
  displayQuadsToPdfQuadPoints,
  displayRectToPdfRect,
  getDefaultPointsPerUnit,
  pdfPagePointToDisplayPoint,
  pdfQuadPointsToDisplayQuads,
  pdfRectToDisplayRect,
  scalePageSizeByUserUnit,
} from './pdfCoordUtils';
import {
  computePageDisplayMetrics,
  computeSafeCanvasRenderParams,
  computeZoomScrollPosition,
  getPageBaseSizeFromProxy,
  selectBufferedPages,
} from './pdfViewerUtils';
import {buildOffsetOriginAndUserUnitPdf} from '../../../tests/fixtures/pdf/generateFixtures';
import {writePdfAnnotationsToBytes} from './pdfAnnotWriter';
import {readPdfAnnotationsFromBytes} from './pdfAnnotReader';
import type {PdfAnnotationItem, PdfQuad} from './pdfTypes';

describe('Step 3.4: Coordinate & geometry matrix (rotations, zoom 25%–500%, layouts, offset origins, /UserUnit)', () => {
  const rotations = [0, 90, 180, 270] as const;
  const pageDims: Array<[string, number, number]> = [
    ['A4 portrait', 595.28, 841.89],
    ['Letter landscape', 792, 612],
    ['Square', 500, 500],
  ];
  const origins: Array<[string, number, number]> = [
    ['zero origin', 0, 0],
    ['positive CropBox origin', 36, 72],
    ['negative MediaBox origin', -50, -30],
    ['mixed sign origin', -120, 48],
  ];

  it('invertibly transforms points, rects, and quads across all 4 rotations × 3 page sizes × 4 MediaBox/CropBox origins', () => {
    const samplePoints = [
      {x: 0.05, y: 0.08},
      {x: 0.5, y: 0.5},
      {x: 0.87, y: 0.22},
      {x: 0.14, y: 0.91},
    ];
    const sampleBox = {x: 0.12, y: 0.23, width: 0.31, height: 0.19};
    const sampleQuads: PdfQuad[] = [
      [0.1, 0.15, 0.55, 0.15, 0.1, 0.19, 0.55, 0.19],
      [0.1, 0.21, 0.42, 0.21, 0.1, 0.25, 0.42, 0.25],
    ];

    for (const [, w, h] of pageDims) {
      for (const rot of rotations) {
        for (const [, ox, oy] of origins) {
          for (const pt of samplePoints) {
            const pdfPt = displayPointToPdfPagePoint(pt, w, h, rot, ox, oy);
            // Must land inside [ox, ox+w] × [oy, oy+h]
            expect(pdfPt.x).toBeGreaterThanOrEqual(ox - 1e-6);
            expect(pdfPt.x).toBeLessThanOrEqual(ox + w + 1e-6);
            expect(pdfPt.y).toBeGreaterThanOrEqual(oy - 1e-6);
            expect(pdfPt.y).toBeLessThanOrEqual(oy + h + 1e-6);

            const back = pdfPagePointToDisplayPoint(pdfPt, w, h, rot, ox, oy);
            expect(back.x).toBeCloseTo(pt.x, 6);
            expect(back.y).toBeCloseTo(pt.y, 6);
          }

          const pdfRect = displayRectToPdfRect(sampleBox, w, h, rot, ox, oy);
          expect(pdfRect[0]).toBeLessThan(pdfRect[2]);
          expect(pdfRect[1]).toBeLessThan(pdfRect[3]);
          expect(pdfRect[0]).toBeGreaterThanOrEqual(ox - 1e-6);
          expect(pdfRect[1]).toBeGreaterThanOrEqual(oy - 1e-6);

          const backBox = pdfRectToDisplayRect(pdfRect, w, h, rot, ox, oy);
          expect(backBox.x).toBeCloseTo(sampleBox.x, 5);
          expect(backBox.y).toBeCloseTo(sampleBox.y, 5);
          expect(backBox.width).toBeCloseTo(sampleBox.width, 5);
          expect(backBox.height).toBeCloseTo(sampleBox.height, 5);

          const pdfQuads = displayQuadsToPdfQuadPoints(sampleQuads, w, h, rot, ox, oy);
          expect(pdfQuads).toHaveLength(16);
          const backQuads = pdfQuadPointsToDisplayQuads(pdfQuads, w, h, rot, ox, oy);
          expect(backQuads).toHaveLength(2);
          for (let q = 0; q < 2; q++) {
            for (let k = 0; k < 8; k++) {
              expect(backQuads[q][k]).toBeCloseTo(sampleQuads[q][k], 5);
            }
          }
        }
      }
    }
  });

  it('computes accurate display metrics, safe canvas caps, and focal zoom scroll across 25%–500% zoom and single vs two-page spread', () => {
    const zoomLevels = [0.25, 0.5, 0.75, 1.0, 1.5, 2.0, 3.0, 4.0, 5.0];
    const baseSize = {width: 595, height: 842, rotate: 0};

    for (const rot of rotations) {
      for (const zoom of zoomLevels) {
        const single = computePageDisplayMetrics({
          baseSize,
          viewRotation: rot,
          containerWidth: 1200,
          containerHeight: 800,
          layoutMode: 'single',
          zoomMode: 'custom',
          zoom,
        });
        const expectedW = rot % 180 === 0 ? 595 : 842;
        const expectedH = rot % 180 === 0 ? 842 : 595;
        expect(single.rotation).toBe(rot);
        expect(single.scale).toBeCloseTo(zoom, 5);
        expect(single.cssWidth).toBe(Math.floor(expectedW * zoom));
        expect(single.cssHeight).toBe(Math.floor(expectedH * zoom));

        const safeDesktop = computeSafeCanvasRenderParams({
          cssWidth: single.cssWidth,
          cssHeight: single.cssHeight,
          devicePixelRatio: 2,
          isMobile: false,
        });
        expect(safeDesktop.pixelWidth).toBeLessThanOrEqual(8192);
        expect(safeDesktop.pixelHeight).toBeLessThanOrEqual(8192);
        expect(safeDesktop.pixelWidth * safeDesktop.pixelHeight).toBeLessThanOrEqual(16_777_216);

        const safeMobile = computeSafeCanvasRenderParams({
          cssWidth: single.cssWidth,
          cssHeight: single.cssHeight,
          devicePixelRatio: 3,
          isMobile: true,
        });
        expect(safeMobile.pixelWidth).toBeLessThanOrEqual(4096);
        expect(safeMobile.pixelHeight).toBeLessThanOrEqual(4096);
        expect(safeMobile.pixelWidth * safeMobile.pixelHeight).toBeLessThanOrEqual(5_242_880);
      }
    }

    // Compare fit-width scale in single vs two-page spread: two-page must yield <= ~50% width scale
    const fitSingle = computePageDisplayMetrics({
      baseSize,
      viewRotation: 0,
      containerWidth: 1200,
      containerHeight: 800,
      layoutMode: 'single',
      zoomMode: 'fit-width',
      zoom: 1,
    });
    const fitSpread = computePageDisplayMetrics({
      baseSize,
      viewRotation: 0,
      containerWidth: 1200,
      containerHeight: 800,
      layoutMode: 'two-page',
      zoomMode: 'fit-width',
      zoom: 1,
    });
    expect(fitSpread.cssWidth).toBeLessThan(fitSingle.cssWidth * 0.55);

    // Buffered page selection for single vs two-page spread vs continuous
    expect(
      selectBufferedPages({layoutMode: 'single', numPages: 10, anchorPage: 4, visiblePages: [4]}),
    ).toEqual([4]);
    expect(
      selectBufferedPages({layoutMode: 'two-page', numPages: 10, anchorPage: 4, visiblePages: [3, 4]}),
    ).toEqual([3, 4]);
    expect(
      selectBufferedPages({layoutMode: 'two-page', numPages: 5, anchorPage: 5, visiblePages: [5]}),
    ).toEqual([5]);

    // Focal-point zoom scroll stability from 1.0 -> 2.5 -> 1.0
    const zoomedIn = computeZoomScrollPosition({
      prevScrollLeft: 100,
      prevScrollTop: 400,
      prevScale: 1.0,
      nextScale: 2.5,
      focalOffsetX: 300,
      focalOffsetY: 200,
    });
    const zoomedBack = computeZoomScrollPosition({
      prevScrollLeft: zoomedIn.scrollLeft,
      prevScrollTop: zoomedIn.scrollTop,
      prevScale: 2.5,
      nextScale: 1.0,
      focalOffsetX: 300,
      focalOffsetY: 200,
    });
    expect(zoomedBack.scrollLeft).toBeCloseTo(100, 4);
    expect(zoomedBack.scrollTop).toBeCloseTo(400, 4);
  });

  it('scales page sizes and measurements accurately under /UserUnit (1, 2, 2.5, 5)', () => {
    for (const userUnit of [1, 2, 2.5, 5]) {
      const scaled = scalePageSizeByUserUnit(595, 842, userUnit);
      expect(scaled.width).toBeCloseTo(595 * userUnit, 5);
      expect(scaled.height).toBeCloseTo(842 * userUnit, 5);

      const proxySize = getPageBaseSizeFromProxy({
        view: [-50, -30, 545, 812],
        rotate: 90,
        userUnit,
      });
      expect(proxySize.width).toBeCloseTo(595 * userUnit, 5);
      expect(proxySize.height).toBeCloseTo(842 * userUnit, 5);
      expect(proxySize.rotate).toBe(90);

      const inchScale = {pointsPerUnit: getDefaultPointsPerUnit('in'), unit: 'in' as const};
      const dist = computeDistanceMeasurement({x: 0, y: 0}, {x: 1, y: 0}, 72, 72, inchScale, userUnit);
      expect(dist.value).toBeCloseTo(userUnit, 5);

      const area = computePolygonAreaPerimeter(
        [
          {x: 0, y: 0},
          {x: 1, y: 0},
          {x: 1, y: 1},
          {x: 0, y: 1},
        ],
        72,
        72,
        inchScale,
        userUnit,
      );
      expect(area.area).toBeCloseTo(userUnit * userUnit, 5);
      expect(area.perimeter).toBeCloseTo(4 * userUnit, 5);
    }
  });

  it('accurately writes and reads annotations on real PDFs with negative MediaBox and positive CropBox origins', async () => {
    const offsetPdf = await buildOffsetOriginAndUserUnitPdf();
    const anns: PdfAnnotationItem[] = [
      {
        id: 'neg_origin_rect',
        pageIndex: 0,
        tool: 'rect',
        x: 0.2,
        y: 0.25,
        width: 0.3,
        height: 0.15,
        color: '#1D4ED8',
        strokeColor: '#1D4ED8',
        fillColor: 'transparent',
        opacity: 1,
        strokeWidth: 2,
      },
      {
        id: 'pos_crop_line',
        pageIndex: 1,
        tool: 'arrow',
        x: 0.15,
        y: 0.3,
        width: 0.4,
        height: 0.2,
        startPoint: {x: 0.15, y: 0.3},
        endPoint: {x: 0.55, y: 0.5},
        color: '#DC2626',
        strokeColor: '#DC2626',
        opacity: 1,
        strokeWidth: 2,
      },
    ];

    const written = await writePdfAnnotationsToBytes(offsetPdf, anns);
    const readBack = await readPdfAnnotationsFromBytes(written);
    expect(readBack).toHaveLength(2);
    expect(readBack[0].x).toBeCloseTo(0.2, 4);
    expect(readBack[0].y).toBeCloseTo(0.25, 4);
    expect(readBack[1].startPoint?.x).toBeCloseTo(0.15, 4);
    expect(readBack[1].endPoint?.y).toBeCloseTo(0.5, 4);
  });
});
