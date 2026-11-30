import {describe, expect, it} from 'vitest';
import {
  SLIDES_MAX_HISTORY,
  canCoalesceHistoryEntries,
  coalesceHistoryEntries,
  executeSlidesCommand,
  redoSlidesHistoryEntry,
  undoSlidesHistoryEntry,
  type SlidesCommand,
  type SlidesHistoryEntry,
} from './slidesCommands';
import {migrateDeck} from './slidesMigrate';
import {
  applyThemeToDeck,
  createBlankDeck,
  createNewElement,
  createSlideFromLayout,
  getSlideTheme,
} from './slidesPure';
import type {ImageElement, PresentationDeck} from './slidesTypes';
import {useSlidesStore} from './useSlidesStore';

function buildFixtureDeck(): PresentationDeck {
  const base = createBlankDeck('Command Test Deck');
  const theme = getSlideTheme(base.themeId);
  const s2 = createSlideFromLayout('title-content', theme);
  base.slides.push(s2);
  return migrateDeck(base).deck;
}

describe('slidesCommands (S0.2)', () => {
  it('round-trips every command type via apply -> undo -> redo', () => {
    let deck = buildFixtureDeck();
    const theme = getSlideTheme(deck.themeId);
    const slideId = deck.slides[0].id;

    const elA = createNewElement('shape', theme, {shapeKind: 'rect'});
    const elB = createNewElement('text', theme);
    const extraSlide = createSlideFromLayout('two-column', theme);

    const commands: Array<(d: PresentationDeck) => SlidesCommand> = [
      () => ({type: 'addElements', slideId, elements: [elA, elB]}),
      () => ({
        type: 'updateElements',
        slideId,
        patches: [{id: elA.id, patch: {x: 333, y: 222, rotation: 45, opacity: 0.7}}],
      }),
      (d) => ({
        type: 'reorderElements',
        slideId,
        nextOrder: [...d.slides[0].elements.map((e) => e.id)].reverse(),
      }),
      () => ({type: 'groupElements', slideId, elementIds: [elA.id, elB.id], groupId: 'grp_test'}),
      () => ({type: 'ungroupElements', slideId, groupId: 'grp_test'}),
      () => ({type: 'deleteElements', slideId, elementIds: [elB.id]}),
      () => ({type: 'addSlides', slides: [extraSlide], insertIndex: 1}),
      (d) => ({type: 'duplicateSlides', slideIds: [d.slides[0].id]}),
      (d) => ({type: 'moveSlides', slideIds: [d.slides[0].id], targetIndex: 2}),
      (d) => ({type: 'deleteSlides', slideIds: [d.slides[d.slides.length - 1].id]}),
      () => ({
        type: 'updateSlide',
        slideId,
        patch: {notes: 'Updated speaker note', background: '#F1F5F9', hidden: true, name: 'Cover'},
      }),
      () => ({type: 'updateMaster', patch: {footerText: 'Custom Footer', showAccentBar: false}}),
      (d) => ({
        type: 'setTheme',
        themeId: 'midnight-indigo',
        nextDeckSlides: applyThemeToDeck(d, 'midnight-indigo').slides,
      }),
      () => ({type: 'setAspectRatio', aspectRatio: '4:3'}),
      (d) => ({
        type: 'updateSections',
        sections: [{id: 'sec_intro', name: 'Intro', collapsed: false}],
        slideSectionMap: {[d.slides[0].id]: 'sec_intro'},
      }),
      () => ({
        type: 'replaceSlides',
        slides: [createSlideFromLayout('section', theme)],
        themeId: 'emerald-editorial',
      }),
    ];

    for (const buildCmd of commands) {
      const before = structuredClone(deck);
      const cmd = buildCmd(deck);
      const res = executeSlidesCommand(deck, cmd);
      expect(res.entry).not.toBeNull();
      const after = res.deck;
      expect(after).not.toEqual(before);

      const undone = undoSlidesHistoryEntry(after, res.entry!).deck;
      expect(undone).toEqual(before);

      const redone = redoSlidesHistoryEntry(undone, res.entry!).deck;
      expect(redone).toEqual(after);

      deck = after;
    }
  });

  it('property-style randomized 60-step command loop returns deep-equal original deck after full undo', () => {
    const initial = buildFixtureDeck();
    let deck = structuredClone(initial);
    const theme = getSlideTheme(deck.themeId);
    const stack: SlidesHistoryEntry[] = [];

    // Deterministic LCG PRNG for reproducible tests
    let seed = 1337;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff;
    };

    for (let step = 0; step < 60; step += 1) {
      const slide = deck.slides[Math.floor(rand() * deck.slides.length)];
      const roll = Math.floor(rand() * 8);
      let cmd: SlidesCommand;

      if (roll === 0 || slide.elements.length === 0) {
        const el = createNewElement(rand() > 0.5 ? 'shape' : 'text', theme);
        cmd = {type: 'addElements', slideId: slide.id, elements: [el]};
      } else if (roll === 1) {
        const target = slide.elements[Math.floor(rand() * slide.elements.length)];
        cmd = {
          type: 'updateElements',
          slideId: slide.id,
          patches: [
            {
              id: target.id,
              patch: {
                x: Math.round(rand() * 600),
                y: Math.round(rand() * 350),
                rotation: Math.round(rand() * 180),
              },
            },
          ],
        };
      } else if (roll === 2 && slide.elements.length >= 2) {
        const a = slide.elements[0];
        const b = slide.elements[1];
        cmd = {type: 'groupElements', slideId: slide.id, elementIds: [a.id, b.id]};
      } else if (roll === 3) {
        const grp = slide.elements.find((e) => e.type === 'group');
        if (grp) {
          cmd = {type: 'ungroupElements', slideId: slide.id, groupId: grp.id};
        } else {
          cmd = {
            type: 'reorderElements',
            slideId: slide.id,
            nextOrder: [...slide.elements.map((e) => e.id)].reverse(),
          };
        }
      } else if (roll === 4 && slide.elements.length > 1) {
        const target = slide.elements[slide.elements.length - 1];
        cmd = {type: 'deleteElements', slideId: slide.id, elementIds: [target.id]};
      } else if (roll === 5) {
        cmd = {
          type: 'updateSlide',
          slideId: slide.id,
          patch: {notes: `Note step ${step}`, hidden: step % 3 === 0},
        };
      } else if (roll === 6 && deck.slides.length < 5) {
        cmd = {type: 'duplicateSlides', slideIds: [slide.id]};
      } else if (deck.slides.length > 1) {
        cmd = {type: 'moveSlides', slideIds: [deck.slides[0].id], targetIndex: deck.slides.length - 1};
      } else {
        cmd = {type: 'setAspectRatio', aspectRatio: deck.aspectRatio === '16:9' ? '4:3' : '16:9'};
      }

      const res = executeSlidesCommand(deck, cmd);
      if (res.entry) {
        deck = res.deck;
        stack.push(res.entry);
      }
    }

    expect(stack.length).toBeGreaterThan(30);

    // Undo all steps back to initial
    while (stack.length > 0) {
      const entry = stack.pop()!;
      deck = undoSlidesHistoryEntry(deck, entry).deck;
    }

    expect(deck).toEqual(initial);
  });

  it('coalesces continuous drags and typing within the coalescing window into 1 undo entry', () => {
    const deck0 = buildFixtureDeck();
    const slideId = deck0.slides[0].id;
    const elId = deck0.slides[0].elements[0].id;
    const origX = deck0.slides[0].elements[0].x;

    const r1 = executeSlidesCommand(
      deck0,
      {
        type: 'updateElements',
        slideId,
        patches: [{id: elId, patch: {x: origX + 10}}],
        coalesceKey: `drag:${elId}`,
      },
      [elId],
      1000,
    );
    const r2 = executeSlidesCommand(
      r1.deck,
      {
        type: 'updateElements',
        slideId,
        patches: [{id: elId, patch: {x: origX + 25}}],
        coalesceKey: `drag:${elId}`,
      },
      [elId],
      1200,
    );
    const r3 = executeSlidesCommand(
      r2.deck,
      {
        type: 'updateElements',
        slideId,
        patches: [{id: elId, patch: {x: origX + 50}}],
        coalesceKey: `drag:${elId}`,
      },
      [elId],
      1400,
    );

    expect(canCoalesceHistoryEntries(r1.entry!, r2.entry!)).toBe(true);
    const merged12 = coalesceHistoryEntries(r1.entry!, r2.entry!);
    expect(canCoalesceHistoryEntries(merged12, r3.entry!)).toBe(true);
    const mergedAll = coalesceHistoryEntries(merged12, r3.entry!);

    const undone = undoSlidesHistoryEntry(r3.deck, mergedAll).deck;
    expect(undone.slides[0].elements[0].x).toBe(origX);

    const redone = redoSlidesHistoryEntry(undone, mergedAll).deck;
    expect(redone.slides[0].elements[0].x).toBe(origX + 50);
  });

  it('keeps undo history compact across 100 edits on a deck with 20 large images (zero image duplication)', () => {
    const deck0 = buildFixtureDeck();
    const slideId = deck0.slides[0].id;
    const theme = getSlideTheme(deck0.themeId);

    // 20 distinct ~20 KB base64 images (~400 KB total)
    const bigImages: ImageElement[] = Array.from({length: 20}, (_, idx) => {
      const payload = 'A'.repeat(20_000) + String(idx).padStart(4, '0');
      const el = createNewElement('image', theme, {
        imageSrc: `data:image/png;base64,${payload}`,
        imageAlt: `Photo ${idx + 1}`,
      }) as ImageElement;
      return {...el, x: idx * 20, y: idx * 10};
    });

    const fileId = 'mem-test-file';
    const store = useSlidesStore.getState();
    store.initDoc(fileId, deck0);
    store.dispatch(fileId, {type: 'addElements', slideId, elements: bigImages});

    // Perform 100 position edits across the 20 images
    for (let i = 0; i < 100; i += 1) {
      const target = bigImages[i % bigImages.length];
      store.dispatch(fileId, {
        type: 'updateElements',
        slideId,
        patches: [{id: target.id, patch: {x: 50 + i, y: 60 + i}}],
      });
    }

    const session = useSlidesStore.getState().docs[fileId];
    expect(session.past.length).toBeGreaterThanOrEqual(100);
    expect(session.past.length).toBeLessThanOrEqual(SLIDES_MAX_HISTORY);
    expect(Object.keys(session.deck.assets ?? {})).toHaveLength(20);

    const serializedHistory = JSON.stringify(session.past);
    // History MUST NOT embed the 20 KB base64 payloads!
    expect(serializedHistory).not.toContain('data:image/png;base64,');
    expect(serializedHistory.length).toBeLessThan(60_000);

    store.closeDoc(fileId);
    expect(useSlidesStore.getState().docs[fileId]).toBeUndefined();
  });

  it('supports multi-select, cross-file copy/paste with offset, slide multi-select, and undo/redo in useSlidesStore', () => {
    const store = useSlidesStore.getState();
    const deckA = buildFixtureDeck();
    const deckB = buildFixtureDeck();
    const fileA = 'file-a';
    const fileB = 'file-b';

    store.initDoc(fileA, deckA);
    store.initDoc(fileB, deckB);

    store.selectAllOnSlide(fileA);
    const selCount = useSlidesStore.getState().docs[fileA].selection.length;
    expect(selCount).toBeGreaterThan(0);

    const copied = store.copySelection(fileA);
    expect(copied).toBe(selCount);

    // Paste into file B (cross-file clipboard!)
    const beforeCountB = useSlidesStore.getState().docs[fileB].deck.slides[0].elements.length;
    const pastedIds = store.pasteClipboard(fileB);
    expect(pastedIds).toHaveLength(selCount);
    const afterElsB = useSlidesStore.getState().docs[fileB].deck.slides[0].elements;
    expect(afterElsB).toHaveLength(beforeCountB + selCount);

    // Incremental offset on second paste
    const pastedIds2 = store.pasteClipboard(fileB);
    const el1 = useSlidesStore.getState().docs[fileB].deck.slides[0].elements.find((e) => e.id === pastedIds[0])!;
    const el2 = useSlidesStore.getState().docs[fileB].deck.slides[0].elements.find((e) => e.id === pastedIds2[0])!;
    expect(el2.x - el1.x).toBe(20);
    expect(el2.y - el1.y).toBe(20);

    // Undo / redo in file B
    expect(store.undo(fileB)).toBe(true);
    expect(useSlidesStore.getState().docs[fileB].deck.slides[0].elements).toHaveLength(beforeCountB + selCount);
    expect(store.redo(fileB)).toBe(true);
    expect(useSlidesStore.getState().docs[fileB].deck.slides[0].elements).toHaveLength(beforeCountB + selCount * 2);

    // Multi-select slides & UI toggles
    const s2Id = deckA.slides[1].id;
    store.toggleSlideSelection(fileA, s2Id, true);
    expect(useSlidesStore.getState().docs[fileA].selectedSlideIds).toHaveLength(2);
    store.setViewMode(fileA, 'sorter');
    store.setZoom(fileA, 1.5);
    store.toggleGuides(fileA);
    store.toggleSnap(fileA);
    store.toggleFilmstrip(fileA);
    store.toggleInspector(fileA);
    store.toggleNotes(fileA);
    store.setInspectorTab(fileA, 'layers');
    store.markSaved(fileA);

    const docA = useSlidesStore.getState().docs[fileA];
    expect(docA.viewMode).toBe('sorter');
    expect(docA.zoom).toBe(1.5);
    expect(docA.showGuides).toBe(false);
    expect(docA.snapEnabled).toBe(false);
    expect(docA.inspectorTab).toBe('layers');
    expect(docA.dirty).toBe(false);

    store.closeDoc(fileA);
    store.closeDoc(fileB);
  });
});
