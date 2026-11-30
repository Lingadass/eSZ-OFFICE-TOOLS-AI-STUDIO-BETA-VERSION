import {describe, expect, it} from 'vitest';
import {
  alignElements,
  buildFormatStylePatch,
  computeSnapGuides,
  distributeElements,
  extractFormatStyle,
  getCombinedBounds,
  getElementBounds,
  getElementsInMarquee,
  matchElementSize,
  normalizeAngle,
  nudgeElements,
  reorderElementIds,
  resizeElementsInBox,
  rotateElementsAroundCenter,
  snapAngle,
} from './slidesGeometry';
import type {ShapeElement, TextElement} from './slidesTypes';

function makeBox(id: string, x: number, y: number, width: number, height: number, rotation = 0): ShapeElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rect',
    x,
    y,
    width,
    height,
    rotation,
    fill: '#1D4ED8',
    stroke: 'transparent',
    strokeWidth: 0,
  };
}

describe('slidesGeometry (S0.3)', () => {
  it('computes accurate rotated bounding boxes at 0, 90, 180, 270, and 45 degrees', () => {
    const base = makeBox('a', 100, 100, 200, 100, 0);
    expect(getElementBounds(base, 'center')).toEqual({x: 100, y: 100, width: 200, height: 100});

    const rot90 = getElementBounds({...base, rotation: 90}, 'center');
    expect(rot90.width).toBeCloseTo(100, 4);
    expect(rot90.height).toBeCloseTo(200, 4);

    const rot180 = getElementBounds({...base, rotation: 180}, 'center');
    expect(rot180.width).toBeCloseTo(200, 4);
    expect(rot180.height).toBeCloseTo(100, 4);

    const rot270 = getElementBounds({...base, rotation: 270}, 'center');
    expect(rot270.width).toBeCloseTo(100, 4);
    expect(rot270.height).toBeCloseTo(200, 4);

    const rot45 = getElementBounds({...base, rotation: 45}, 'center');
    const expectedSpan = (200 + 100) / Math.SQRT2;
    expect(rot45.width).toBeCloseTo(expectedSpan, 3);
    expect(rot45.height).toBeCloseTo(expectedSpan, 3);
  });

  it('snaps angles cleanly to 15-degree increments and normalizes negative angles', () => {
    expect(snapAngle(14, 15)).toBe(15);
    expect(snapAngle(23, 15)).toBe(30);
    expect(snapAngle(-8, 15)).toBe(-15);
    expect(normalizeAngle(-90)).toBe(270);
    expect(normalizeAngle(450)).toBe(90);
  });

  it('selects unlocked visible elements inside marquee and ignores locked/hidden ones', () => {
    const a = makeBox('a', 50, 50, 100, 80);
    const b = {...makeBox('b', 180, 60, 100, 80), locked: true};
    const c = {...makeBox('c', 90, 90, 60, 60), hidden: true};
    const d = makeBox('d', 500, 400, 100, 80);

    const hits = getElementsInMarquee([a, b, c, d], {x: 40, y: 40, width: 250, height: 150});
    expect(hits).toEqual(['a']);
  });

  it('resizes multi-selected elements proportionally inside a new bounding box', () => {
    const a = makeBox('a', 100, 100, 100, 50);
    const b = makeBox('b', 250, 150, 100, 50);
    const oldBox = getCombinedBounds([a, b])!;
    expect(oldBox).toEqual({x: 100, y: 100, width: 250, height: 100});

    const newBox = {x: 100, y: 100, width: 500, height: 200};
    const patches = resizeElementsInBox([a, b], oldBox, newBox);
    expect(patches[0].patch).toEqual({x: 100, y: 100, width: 200, height: 100});
    expect(patches[1].patch).toEqual({x: 400, y: 200, width: 200, height: 100});
  });

  it('rotates multiple elements accurately around their combined center', () => {
    const a = makeBox('a', 100, 100, 40, 40, 0);
    const b = makeBox('b', 200, 100, 40, 40, 0);
    // Combined center is (170, 120); rotating 180° swaps their centers!
    const patches = rotateElementsAroundCenter([a, b], 180);
    expect(patches[0].patch).toEqual({x: 200, y: 100, rotation: 180});
    expect(patches[1].patch).toEqual({x: 100, y: 100, rotation: 180});
  });

  it('snaps to slide center, sibling edges, user guides, equal-spacing gaps, and honors bypassSnap', () => {
    const left = makeBox('left', 100, 100, 100, 80);
    const right = makeBox('right', 400, 100, 100, 80);
    const moving = makeBox('moving', 252, 102, 100, 80);

    // Snap to horizontal sibling top (y=100) and equal spacing between left (200) & right (400) => x=250 (50px each side)
    const snapped = computeSnapGuides({
      movingBox: {x: moving.x, y: moving.y, width: moving.width, height: moving.height},
      movingIds: ['moving'],
      allElements: [left, right, moving],
      slideWidth: 960,
      slideHeight: 540,
      userGuides: [{id: 'g1', orientation: 'vertical', position: 600}],
    });
    expect(snapped.dy).toBe(-2); // aligns top edge to 100
    expect(snapped.dx).toBe(-2); // snaps to equal spacing at x=250 (50px gaps)
    expect(snapped.spacingHints.length).toBe(2);
    expect(snapped.spacingHints[0].gap).toBe(50);

    // Bypass with Ctrl disables snapping
    const bypassed = computeSnapGuides({
      movingBox: {x: 432, y: 232, width: 100, height: 80},
      movingIds: ['moving'],
      allElements: [left, right, moving],
      slideWidth: 960,
      slideHeight: 540,
      bypassSnap: true,
    });
    expect(bypassed.dx).toBe(0);
    expect(bypassed.dy).toBe(0);
    expect(bypassed.guides).toHaveLength(0);
  });

  it('aligns to slide or selection, distributes evenly H/V, and matches size', () => {
    const a = makeBox('a', 50, 40, 100, 60);
    const b = makeBox('b', 180, 120, 80, 50);
    const c = makeBox('c', 500, 300, 120, 70);

    const alignedSlideCenter = alignElements([a], 'center', 'slide', 960, 540);
    expect(alignedSlideCenter[0].patch.x).toBe(430);

    const alignedSelLeft = alignElements([a, b, c], 'left', 'selection', 960, 540);
    expect(alignedSelLeft.every((p) => p.patch.x === 50)).toBe(true);

    // Distribute horizontally: span = 620 - 50 = 570, total widths = 300, gap = 270 / 2 = 135
    // Middle element (b) should land at 50 + 100 + 135 = 285
    const distH = distributeElements([a, b, c], 'horizontal');
    expect(distH).toEqual([{id: 'b', patch: {x: 285}}]);

    // Distribute vertically: span = 370 - 40 = 330, total heights = 180, gap = 150 / 2 = 75
    // Middle element (b) should land at 40 + 60 + 75 = 175
    const distV = distributeElements([a, b, c], 'vertical');
    expect(distV).toEqual([{id: 'b', patch: {y: 175}}]);

    const matched = matchElementSize([a, b, c], 'both');
    expect(matched).toEqual([
      {id: 'b', patch: {width: 100, height: 60}},
      {id: 'c', patch: {width: 100, height: 60}},
    ]);
  });

  it('reorders z-order for single and multi-select, nudges unlocked only, and copies format painter styles', () => {
    expect(reorderElementIds(['a', 'b', 'c', 'd'], ['b'], 'front')).toEqual(['a', 'c', 'd', 'b']);
    expect(reorderElementIds(['a', 'b', 'c', 'd'], ['c'], 'back')).toEqual(['c', 'a', 'b', 'd']);
    expect(reorderElementIds(['a', 'b', 'c', 'd'], ['b'], 'forward')).toEqual(['a', 'c', 'b', 'd']);
    expect(reorderElementIds(['a', 'b', 'c', 'd'], ['c'], 'backward')).toEqual(['a', 'c', 'b', 'd']);
    expect(reorderElementIds(['a', 'b', 'c', 'd'], ['b', 'c'], 'forward')).toEqual([
      'a',
      'd',
      'b',
      'c',
    ]);

    const unlocked = makeBox('u', 10, 20, 50, 50);
    const locked = {...makeBox('l', 10, 20, 50, 50), locked: true};
    expect(nudgeElements([unlocked, locked], 10, -5)).toEqual([{id: 'u', patch: {x: 20, y: 15}}]);

    const txtA: TextElement = {
      id: 't1',
      type: 'text',
      x: 0,
      y: 0,
      width: 200,
      height: 50,
      rotation: 0,
      text: 'Hello',
      fontFamily: 'Georgia',
      fontSize: 32,
      bold: true,
      color: '#B91C1C',
      align: 'center',
    };
    const txtB: TextElement = {
      id: 't2',
      type: 'text',
      x: 0,
      y: 80,
      width: 200,
      height: 50,
      rotation: 0,
      text: 'World',
      fontFamily: 'DM Sans',
      fontSize: 16,
      color: '#0F172A',
    };
    const style = extractFormatStyle(txtA);
    const patch = buildFormatStylePatch(txtB, style);
    expect(patch).toMatchObject({
      fontFamily: 'Georgia',
      fontSize: 32,
      bold: true,
      color: '#B91C1C',
      align: 'center',
    });
  });
});
