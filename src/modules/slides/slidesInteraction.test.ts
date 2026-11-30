import {describe, expect, it} from 'vitest';
import {fitImageBoxToSlide} from './slidesClipboard';
import {nudgeElements, reorderElementIds} from './slidesGeometry';
import {createBlankDeck, createNewElement, createSlideFromLayout, getSlideTheme} from './slidesPure';
import type {GroupElement} from './slidesTypes';
import {useSlidesStore} from './useSlidesStore';

describe('slidesInteraction (S0.3)', () => {
  it('supports nudge (1px & 10px), group/ungroup round-trip, z-order, and cross-slide paste offset', () => {
    const store = useSlidesStore.getState();
    const deck = createBlankDeck('Interaction Deck');
    const theme = getSlideTheme(deck.themeId);
    const s2 = createSlideFromLayout('blank', theme);
    deck.slides.push(s2);

    const fileId = 'interaction-test';
    store.initDoc(fileId, deck);

    const s1Id = deck.slides[0].id;
    const s2Id = s2.id;

    const a = createNewElement('shape', theme, {shapeKind: 'rect'});
    const b = createNewElement('shape', theme, {shapeKind: 'ellipse'});
    a.x = 100;
    a.y = 100;
    b.x = 240;
    b.y = 140;

    store.dispatch(fileId, {type: 'addElements', slideId: s1Id, elements: [a, b]});
    expect(useSlidesStore.getState().docs[fileId].selection).toEqual([a.id, b.id]);

    // Nudge 1px right, then Shift+nudge 10px down
    const curEls = useSlidesStore
      .getState()
      .docs[fileId].deck.slides[0].elements.filter((e) => e.id === a.id || e.id === b.id);
    store.dispatch(fileId, {
      type: 'updateElements',
      slideId: s1Id,
      patches: nudgeElements(curEls, 1, 0),
    });
    const afterNudge1 = useSlidesStore
      .getState()
      .docs[fileId].deck.slides[0].elements.filter((e) => e.id === a.id || e.id === b.id);
    expect(afterNudge1[0].x).toBe(101);
    expect(afterNudge1[1].x).toBe(241);

    store.dispatch(fileId, {
      type: 'updateElements',
      slideId: s1Id,
      patches: nudgeElements(afterNudge1, 0, 10),
    });
    const afterNudge2 = useSlidesStore
      .getState()
      .docs[fileId].deck.slides[0].elements.filter((e) => e.id === a.id || e.id === b.id);
    expect(afterNudge2[0].y).toBe(110);
    expect(afterNudge2[1].y).toBe(150);

    // Group -> move group -> Ungroup preserves moved coordinates
    store.dispatch(fileId, {
      type: 'groupElements',
      slideId: s1Id,
      elementIds: [a.id, b.id],
      groupId: 'grp_interact',
    });
    const grp = useSlidesStore
      .getState()
      .docs[fileId].deck.slides[0].elements.find((e): e is GroupElement => e.id === 'grp_interact')!;
    expect(grp).toBeTruthy();
    expect(grp.children).toHaveLength(2);

    store.dispatch(fileId, {
      type: 'updateElements',
      slideId: s1Id,
      patches: [{id: grp.id, patch: {x: grp.x + 50, y: grp.y + 30}}],
    });
    store.dispatch(fileId, {type: 'ungroupElements', slideId: s1Id, groupId: grp.id});

    const ungroupedA = useSlidesStore
      .getState()
      .docs[fileId].deck.slides[0].elements.find((e) => e.id === a.id)!;
    expect(ungroupedA.x).toBe(151);
    expect(ungroupedA.y).toBe(140);

    // Z-order move back
    const orderBefore = useSlidesStore.getState().docs[fileId].deck.slides[0].elements.map((e) => e.id);
    const nextOrder = reorderElementIds(orderBefore, [a.id], 'back');
    store.dispatch(fileId, {type: 'reorderElements', slideId: s1Id, nextOrder});
    expect(useSlidesStore.getState().docs[fileId].deck.slides[0].elements[0].id).toBe(a.id);

    // Copy on slide 1, switch to slide 2, paste twice with +20px offset
    store.setSelection(fileId, [a.id]);
    expect(store.copySelection(fileId)).toBe(1);
    store.setActiveSlide(fileId, s2Id);
    const pasted1 = store.pasteClipboard(fileId);
    const pasted2 = store.pasteClipboard(fileId);
    const s2Els = useSlidesStore.getState().docs[fileId].deck.slides[1].elements;
    const p1 = s2Els.find((e) => e.id === pasted1[0])!;
    const p2 = s2Els.find((e) => e.id === pasted2[0])!;
    expect(p1.x).toBe(ungroupedA.x + 20);
    expect(p2.x).toBe(ungroupedA.x + 40);

    store.closeDoc(fileId);
  });

  it('fits dropped/pasted images proportionally inside default slide box bounds', () => {
    expect(fitImageBoxToSlide(4000, 2000)).toEqual({width: 480, height: 240});
    expect(fitImageBoxToSlide(300, 200)).toEqual({width: 300, height: 200});
    expect(fitImageBoxToSlide(1000, 2000)).toEqual({width: 170, height: 340});
  });
});
