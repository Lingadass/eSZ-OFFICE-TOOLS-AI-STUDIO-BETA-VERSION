import {describe, expect, it} from 'vitest';
import {
  SHAPE_CATALOG,
  applyTextTransform,
  buildImageCssFilter,
  computeImageCropRect,
  getCurvedConnectorKonvaPoints,
  getCurvedConnectorSvgPath,
  getShapePolygonPoints,
  getStrokeDashArray,
  gradientAngleToPoints,
  gradientAngleToSvgCoords,
  mapPptxPresetToShapeKind,
  mapShapeKindToPptxPreset,
} from './slidesShapes';
import {buildFormatStylePatch, extractFormatStyle} from './slidesGeometry';
import {migrateDeck} from './slidesMigrate';
import {createBlankDeck, createNewElement, getSlideTheme} from './slidesPure';
import type {ImageElement, ShapeElement, TextElement} from './slidesTypes';

describe('slidesShapes Phase S1 vector & styling library', () => {
  it('defines all 17 vector shapes with valid geometry and OOXML mapping', () => {
    expect(SHAPE_CATALOG).toHaveLength(17);
    const seen = new Set<string>();
    for (const entry of SHAPE_CATALOG) {
      expect(seen.has(entry.kind)).toBe(false);
      seen.add(entry.kind);

      const poly = getShapePolygonPoints(entry.kind, 200, 120);
      if (poly) {
        expect(poly.length).toBeGreaterThanOrEqual(6);
        expect(poly.length % 2).toBe(0);
        for (let i = 0; i < poly.length; i += 2) {
          expect(Number.isFinite(poly[i])).toBe(true);
          expect(Number.isFinite(poly[i + 1])).toBe(true);
          expect(poly[i]).toBeGreaterThanOrEqual(-1);
          expect(poly[i]).toBeLessThanOrEqual(201);
          expect(poly[i + 1]).toBeGreaterThanOrEqual(-1);
          expect(poly[i + 1]).toBeLessThanOrEqual(121);
        }
      }

      const preset = mapShapeKindToPptxPreset(entry.kind);
      expect(typeof preset).toBe('string');
      expect(preset.length).toBeGreaterThan(0);
    }

    expect(mapPptxPresetToShapeKind('star5')).toBe('star');
    expect(mapPptxPresetToShapeKind('wedgeRoundRectCallout')).toBe('callout');
    expect(mapPptxPresetToShapeKind('leftRightArrow')).toBe('double-arrow');
    expect(mapPptxPresetToShapeKind('curvedConnector3')).toBe('curved-line');
  });

  it('computes curved connector geometry for both Konva and SVG', () => {
    const pts = getCurvedConnectorKonvaPoints(200, 100);
    expect(pts).toHaveLength(8);
    const svgPath = getCurvedConnectorSvgPath(200, 100);
    expect(svgPath.startsWith('M')).toBe(true);
    expect(svgPath.includes('C')).toBe(true);
  });

  it('computes linear gradient endpoints and SVG coordinates across angles', () => {
    const g0 = gradientAngleToPoints(0, 100, 100);
    expect(g0.end.x).toBeGreaterThan(g0.start.x);

    const g90 = gradientAngleToPoints(90, 100, 100);
    expect(g90.end.y).toBeGreaterThan(g90.start.y);

    const svg135 = gradientAngleToSvgCoords(135);
    expect(svg135.x1).toMatch(/%$/);
    expect(svg135.y2).toMatch(/%$/);
  });

  it('transforms text casing and computes stroke dash arrays', () => {
    expect(applyTextTransform('hello world', 'uppercase')).toBe('HELLO WORLD');
    expect(applyTextTransform('Hello WORLD', 'lowercase')).toBe('hello world');
    expect(applyTextTransform('hello world', 'capitalize')).toBe('Hello World');
    expect(applyTextTransform('MiXeD', 'none')).toBe('MiXeD');

    expect(getStrokeDashArray('solid', 2)).toBeUndefined();
    expect(getStrokeDashArray('dashed', 3)).toHaveLength(2);
    expect(getStrokeDashArray('dotted', 2)).toHaveLength(2);
  });

  it('calculates non-destructive image crop rectangles and CSS filters', () => {
    const cover = computeImageCropRect(800, 400, 200, 200, 'cover');
    expect(cover.width).toBeCloseTo(400, 1);
    expect(cover.height).toBeCloseTo(400, 1);
    expect(cover.x).toBeCloseTo(200, 1);

    const zoomed = computeImageCropRect(800, 400, 200, 200, 'cover', {
      x: 0.25,
      y: 0,
      width: 0.5,
      height: 0.5,
    });
    expect(zoomed.width).toBeLessThanOrEqual(400);
    expect(zoomed.height).toBeLessThanOrEqual(200);

    expect(buildImageCssFilter(undefined)).toBeUndefined();
    expect(buildImageCssFilter({brightness: 0, contrast: 0, grayscale: 0, blur: 0})).toBeUndefined();
    const fx = buildImageCssFilter({brightness: 0.2, contrast: 15, grayscale: 0.5, blur: 4});
    expect(fx).toContain('brightness(1.20)');
    expect(fx).toContain('contrast(1.15)');
    expect(fx).toContain('grayscale(0.50)');
    expect(fx).toContain('blur(4.0px)');
  });

  it('migrates and sanitizes Phase S1 properties and garbage-collects slide assets', () => {
    const deck = createBlankDeck('Phase S1 Deck');
    const theme = getSlideTheme(deck.themeId);
    const shape = createNewElement('shape', theme, {shapeKind: 'star'}) as ShapeElement;
    shape.gradientFill = {type: 'linear', from: '#FF0000', to: '#0000FF', angle: 90};
    shape.dashStyle = 'dashed';
    shape.shadow = {enabled: true, color: '#0F172A', blur: 16, offsetX: 2, offsetY: 6, opacity: 0.25};

    const text = createNewElement('text', theme) as TextElement;
    text.strikethrough = true;
    text.verticalAlign = 'middle';
    text.textTransform = 'uppercase';
    text.letterSpacing = 2.5;
    text.borderColor = '#CBD5E1';
    text.borderWidth = 2;

    const img: ImageElement = {
      id: 'img_1',
      type: 'image',
      x: 100,
      y: 100,
      width: 240,
      height: 180,
      rotation: 0,
      src: '',
      alt: 'Sample visual',
      assetId: 'asset_img',
      maskShape: 'circle',
      objectFit: 'cover',
      crop: {x: 0.1, y: 0.1, width: 0.8, height: 0.8},
      filters: {brightness: 0.1, contrast: 10, grayscale: 0.2, blur: 2},
      borderColor: '#FFFFFF',
      borderWidth: 3,
    };

    deck.slides[0].elements.push(shape, text, img);
    deck.slides[0].backgroundGradient = {type: 'linear', from: '#FFFFFF', to: '#E2E8F0', angle: 135};
    deck.slides[0].backgroundImage = {
      src: '',
      assetId: 'asset_bg',
      fit: 'cover',
      opacity: 0.8,
    };
    deck.assets = {
      asset_img: 'data:image/png;base64,AAA',
      asset_bg: 'data:image/png;base64,BBB',
      asset_orphan: 'data:image/png;base64,CCC',
    };

    const {deck: migrated, recoveredFromError} = migrateDeck(deck);
    expect(recoveredFromError).toBe(false);
    expect(migrated.assets?.asset_img).toBe('data:image/png;base64,AAA');
    expect(migrated.assets?.asset_bg).toBe('data:image/png;base64,BBB');
    expect(migrated.assets?.asset_orphan).toBeUndefined();
    expect(migrated.slides[0].backgroundGradient?.angle).toBe(135);
    expect(migrated.slides[0].backgroundImage?.opacity).toBe(0.8);

    const outShape = migrated.slides[0].elements.find((e) => e.id === shape.id) as ShapeElement;
    expect(outShape.shapeKind).toBe('star');
    expect(outShape.gradientFill?.from).toBe('#FF0000');
    expect(outShape.dashStyle).toBe('dashed');
    expect(outShape.shadow?.enabled).toBe(true);

    const outText = migrated.slides[0].elements.find((e) => e.id === text.id) as TextElement;
    expect(outText.strikethrough).toBe(true);
    expect(outText.verticalAlign).toBe('middle');
    expect(outText.textTransform).toBe('uppercase');

    const outImg = migrated.slides[0].elements.find((e) => e.id === img.id) as ImageElement;
    expect(outImg.maskShape).toBe('circle');
    expect(outImg.filters?.brightness).toBe(0.1);

    // Format Painter transfers shadows, gradients, rich text, and image mask/filters
    const textFmt = extractFormatStyle(outText);
    const otherText = createNewElement('text', theme) as TextElement;
    const textPatch = buildFormatStylePatch(otherText, textFmt) as Partial<TextElement> | null;
    expect(textPatch?.strikethrough).toBe(true);
    expect(textPatch?.textTransform).toBe('uppercase');

    const shapeFmt = extractFormatStyle(outShape);
    const otherShape = createNewElement('shape', theme) as ShapeElement;
    const shapePatch = buildFormatStylePatch(otherShape, shapeFmt) as Partial<ShapeElement> | null;
    expect(shapePatch?.dashStyle).toBe('dashed');
    expect(shapePatch?.shadow?.enabled).toBe(true);
    expect(shapePatch?.gradientFill?.to).toBe('#0000FF');

    const imgFmt = extractFormatStyle(outImg);
    const otherImg: ImageElement = {...img, id: 'img_2', maskShape: 'rect', filters: undefined};
    const imgPatch = buildFormatStylePatch(otherImg, imgFmt) as Partial<ImageElement> | null;
    expect(imgPatch?.maskShape).toBe('circle');
    expect(imgPatch?.filters?.blur).toBe(2);
  });
});
