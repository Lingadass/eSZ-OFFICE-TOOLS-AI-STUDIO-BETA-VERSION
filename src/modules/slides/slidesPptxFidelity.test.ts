import JSZip from 'jszip';
import {describe, expect, it} from 'vitest';
import {
  createBlankDeck,
  createNewElement,
  deckToPdfBytes,
  deckToPptxWithReport,
  getSlideTheme,
  pptxBytesToDeck,
} from './slidesPure';
import {verifyPptxArchiveBytes} from './slidesPptxFidelity';
import {deckToSvgStrings} from './slidesSvgExport';
import type {
  GroupElement,
  ImageElement,
  ShapeElement,
  TextElement,
} from './slidesTypes';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';

describe('Slides PPTX Fidelity, SVG & PDF Export Parity', () => {
  it('exports native OOXML tags, builds an honest fidelity report, and round-trips geometry within 1 px', async () => {
    const deck = createBlankDeck('Fidelity RoundTrip.pptx');
    const theme = getSlideTheme(deck.themeId);
    const slide = deck.slides[0];

    slide.backgroundGradient = {
      type: 'linear',
      from: '#EFF6FF',
      to: '#DBEAFE',
      angle: 135,
    };

    const textEl: TextElement = {
      ...(createNewElement('text', theme) as TextElement),
      id: 'txt-1',
      x: 80,
      y: 60,
      width: 360,
      height: 90,
      text: 'Quarterly Strategy Update',
      fontSize: 28,
      bold: true,
      color: '#1E293B',
      opacity: 0.9,
      rotation: 0,
      altText: 'Headline banner text',
      shadow: {enabled: true, color: '#0F172A', blur: 10, offsetX: 2, offsetY: 4, opacity: 0.25},
    };

    const gradShape: ShapeElement = {
      ...(createNewElement('shape', theme, {shapeKind: 'rounded-rect'}) as ShapeElement),
      id: 'shp-grad',
      x: 80,
      y: 180,
      width: 240,
      height: 130,
      fill: '#2563EB',
      gradientFill: {type: 'linear', from: '#2563EB', to: '#0EA5E9', angle: 90},
      stroke: '#1E3A8A',
      strokeWidth: 2,
      dashStyle: 'dashed',
      opacity: 0.85,
      flipX: true,
      rotation: 15,
      altText: 'Gradient callout card',
      shadow: {enabled: true, color: '#0F172A', blur: 14, offsetX: 0, offsetY: 6, opacity: 0.22},
    };

    const curvedLine: ShapeElement = {
      ...(createNewElement('shape', theme, {shapeKind: 'curved-line'}) as ShapeElement),
      id: 'shp-curve',
      x: 340,
      y: 220,
      width: 140,
      height: 60,
      stroke: '#F97316',
      strokeWidth: 3,
      dashStyle: 'dotted',
    };

    const imgEl: ImageElement = {
      ...(createNewElement('image', theme, {
        imageSrc: TINY_PNG_DATA_URL,
        imageAlt: 'Product Hero',
      }) as ImageElement),
      id: 'img-hero',
      x: 520,
      y: 80,
      width: 320,
      height: 200,
      altText: 'Product hero screenshot',
      crop: {x: 0.1, y: 0.15, width: 0.75, height: 0.7},
      flipY: true,
      opacity: 0.75,
      maskShape: 'rounded',
      borderColor: '#334155',
      borderWidth: 2,
      filters: {blur: 2, grayscale: 0.5},
      shadow: {enabled: true, color: '#0F172A', blur: 12, offsetX: 3, offsetY: 5, opacity: 0.3},
    };

    const tableEl = createNewElement('table', theme, {tableRows: 2, tableCols: 2});
    tableEl.x = 80;
    tableEl.y = 350;
    tableEl.width = 360;
    tableEl.height = 140;

    const chartEl = createNewElement('chart', theme, {
      chartKind: 'bar',
      chartTitle: 'Revenue',
      chartLabels: ['Q1', 'Q2'],
      chartValues: [40, 80],
    });
    chartEl.x = 500;
    chartEl.y = 320;
    chartEl.width = 340;
    chartEl.height = 180;

    const groupChild: ShapeElement = {
      ...(createNewElement('shape', theme, {shapeKind: 'ellipse'}) as ShapeElement),
      id: 'grp-child',
      x: 10,
      y: 10,
      width: 40,
      height: 40,
      fill: '#10B981',
    };
    const groupEl: GroupElement = {
      id: 'grp-1',
      type: 'group',
      x: 860,
      y: 60,
      width: 60,
      height: 60,
      rotation: 0,
      opacity: 1,
      children: [groupChild],
    };

    slide.elements = [textEl, gradShape, curvedLine, imgEl, tableEl, chartEl, groupEl];

    const {bytes, report} = await deckToPptxWithReport(deck);
    expect(await verifyPptxArchiveBytes(bytes, 1)).toBe(true);
    expect(await verifyPptxArchiveBytes(new Uint8Array([1, 2, 3]), 1)).toBe(false);

    // Inspect generated OOXML inside ZIP
    const zip = await JSZip.loadAsync(bytes);
    const slideXml = await zip.files['ppt/slides/slide1.xml'].async('string');

    expect(slideXml).toContain('<a:gradFill');
    expect(slideXml).toContain('2563EB');
    expect(slideXml).toContain('0EA5E9');
    expect(slideXml).toContain('<a:srcRect l="10000" t="15000" r="15000" b="15000"/>');
    expect(slideXml).toContain('<a:outerShdw');
    expect(slideXml).toContain('<a:prstDash val="dash"/>');
    expect(slideXml).toContain('flipH="1"');
    expect(slideXml).toContain('flipV="1"');
    expect(slideXml).toContain('descr="Gradient callout card"');
    expect(slideXml).toContain('descr="Product hero screenshot"');
    expect(slideXml).toContain('<a:alpha val="85000"/>');
    expect(slideXml).toContain('<a:alphaModFix amt="75000"/>');

    // Verify Export Fidelity Report catches genuine approximations honestly
    expect(report.format).toBe('pptx');
    expect(report.exportedSlides).toBe(1);
    expect(report.nativeFeaturesApplied.some((f) => f.includes('gradFill'))).toBe(true);
    expect(report.nativeFeaturesApplied.some((f) => f.includes('srcRect'))).toBe(true);
    expect(report.nativeFeaturesApplied.some((f) => f.includes('outerShdw'))).toBe(true);
    expect(report.approximations.some((a) => a.feature.includes('Curved'))).toBe(true);
    expect(report.approximations.some((a) => a.feature.includes('Image filters'))).toBe(true);
    expect(report.approximations.some((a) => a.feature.includes('Image mask'))).toBe(true);

    // Re-import with pptxBytesToDeck and assert geometry within ±1 px + properties recovered
    const imported = await pptxBytesToDeck(bytes, 'RoundTrip.pptx');
    expect(imported.slides.length).toBe(1);
    const impSlide = imported.slides[0];
    expect(impSlide.backgroundGradient?.from).toBe('#EFF6FF');
    expect(impSlide.backgroundGradient?.to).toBe('#DBEAFE');

    const impGradShape = impSlide.elements.find(
      (e): e is ShapeElement => e.type === 'shape' && e.altText === 'Gradient callout card',
    );
    expect(impGradShape).toBeDefined();
    expect(Math.abs((impGradShape?.x ?? 0) - gradShape.x)).toBeLessThanOrEqual(1);
    expect(Math.abs((impGradShape?.y ?? 0) - gradShape.y)).toBeLessThanOrEqual(1);
    expect(Math.abs((impGradShape?.width ?? 0) - gradShape.width)).toBeLessThanOrEqual(1);
    expect(Math.abs((impGradShape?.height ?? 0) - gradShape.height)).toBeLessThanOrEqual(1);
    expect(impGradShape?.gradientFill?.from).toBe('#2563EB');
    expect(impGradShape?.gradientFill?.to).toBe('#0EA5E9');
    expect(impGradShape?.flipX).toBe(true);
    expect(impGradShape?.dashStyle).toBe('dashed');
    expect(impGradShape?.shadow?.enabled).toBe(true);
    expect(Math.abs((impGradShape?.opacity ?? 1) - 0.85)).toBeLessThan(0.02);

    const impImg = impSlide.elements.find(
      (e): e is ImageElement => e.type === 'image' && e.altText === 'Product hero screenshot',
    );
    expect(impImg).toBeDefined();
    expect(Math.abs((impImg?.x ?? 0) - imgEl.x)).toBeLessThanOrEqual(1);
    expect(Math.abs((impImg?.y ?? 0) - imgEl.y)).toBeLessThanOrEqual(1);
    expect(Math.abs((impImg?.width ?? 0) - imgEl.width)).toBeLessThanOrEqual(1);
    expect(Math.abs((impImg?.height ?? 0) - imgEl.height)).toBeLessThanOrEqual(1);
    expect(impImg?.flipY).toBe(true);
    expect(impImg?.crop?.x).toBeCloseTo(0.1, 2);
    expect(impImg?.crop?.y).toBeCloseTo(0.15, 2);
    expect(impImg?.crop?.width).toBeCloseTo(0.75, 2);
    expect(impImg?.crop?.height).toBeCloseTo(0.7, 2);
    expect(Math.abs((impImg?.opacity ?? 1) - 0.75)).toBeLessThan(0.02);

    // SVG export parity checks
    const svgs = deckToSvgStrings(deck);
    expect(svgs).toHaveLength(1);
    expect(svgs[0]).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svgs[0]).toContain('<linearGradient');
    expect(svgs[0]).toContain('<feDropShadow');
    expect(svgs[0]).toContain('stroke-dasharray=');
    expect(svgs[0]).toContain('<clipPath');
    expect(svgs[0]).toContain('<title>Product hero screenshot</title>');

    // PDF export structural check
    const pdfBytes = await deckToPdfBytes(deck);
    const pdfHeader = new TextDecoder().decode(pdfBytes.slice(0, 5));
    expect(pdfHeader).toBe('%PDF-');
    expect(pdfBytes.byteLength).toBeGreaterThan(1000);
  });
});
