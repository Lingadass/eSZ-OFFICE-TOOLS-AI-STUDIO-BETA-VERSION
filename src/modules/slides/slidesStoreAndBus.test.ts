import {describe, expect, it} from 'vitest';
import {
  SLIDES_COMMAND_ACTIONS,
  consumePendingSlidesCommand,
  dispatchSlidesCommand,
  filterSlidesCommands,
  subscribeSlidesCommand,
} from './slidesCommandBus';
import {createBlankDeck, createNewElement, createSlideFromLayout, getSlideTheme} from './slidesPure';
import {buildSlidesContextMenuItems} from './slidesShellHelpers';
import {useSlidesStore} from './useSlidesStore';

describe('useSlidesStore, slidesCommandBus & slidesShellHelpers (S0.4–S0.6)', () => {
  it('covers store view toggles, slide multi-selection, asset registry, cross-file copy/cut/paste, and cleanup', () => {
    const store = useSlidesStore.getState();
    const deckA = createBlankDeck('Deck A');
    const theme = getSlideTheme(deckA.themeId);
    const s2 = createSlideFromLayout('title-content', theme);
    const s3 = createSlideFromLayout('blank', theme);
    deckA.slides.push(s2, s3);

    store.initDoc('doc-a', deckA);
    store.initDoc('doc-b', createBlankDeck('Deck B'));

    // UI toggles, view modes, zoom clamping, inspector tab, format painter
    store.setViewMode('doc-a', 'sorter');
    store.setZoom('doc-a', 5);
    expect(useSlidesStore.getState().docs['doc-a'].zoom).toBe(2.5);
    store.setZoom('doc-a', 0.05);
    expect(useSlidesStore.getState().docs['doc-a'].zoom).toBe(0.35);

    store.toggleGuides('doc-a');
    store.toggleSnap('doc-a');
    store.toggleFilmstrip('doc-a');
    store.toggleInspector('doc-a');
    store.toggleNotes('doc-a');
    store.setInspectorTab('doc-a', 'layers');
    store.setFormatPainter('doc-a', {sourceType: 'text', bold: true, color: '#112233'});

    const dA = useSlidesStore.getState().docs['doc-a'];
    expect(dA.viewMode).toBe('sorter');
    expect(dA.showGuides).toBe(false);
    expect(dA.snapEnabled).toBe(false);
    expect(dA.showFilmstrip).toBe(false);
    expect(dA.showInspector).toBe(false);
    expect(dA.showNotes).toBe(false);
    expect(dA.inspectorTab).toBe('layers');
    expect(dA.formatPainterStyle?.bold).toBe(true);

    // Slide multi-selection (Ctrl toggle, Shift range, explicit setSelectedSlideIds)
    store.toggleSlideSelection('doc-a', s2.id, false);
    expect(useSlidesStore.getState().docs['doc-a'].selectedSlideIds).toContain(s2.id);
    store.toggleSlideSelection('doc-a', s3.id, true);
    expect(useSlidesStore.getState().docs['doc-a'].selectedSlideIds.length).toBeGreaterThanOrEqual(2);
    store.setSelectedSlideIds('doc-a', [s2.id, 'nonexistent']);
    expect(useSlidesStore.getState().docs['doc-a'].selectedSlideIds).toEqual([s2.id]);
    store.setActiveSlide('doc-a', deckA.slides[0].id);

    // Element selection helpers + asset registration + cross-file copy/cut/paste
    const fakePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
    const assetId = store.registerAsset('doc-a', fakePng);
    expect(assetId).toBeTruthy();

    const imgEl = createNewElement('image', theme, {imageSrc: '', imageAlt: 'Logo'});
    if (imgEl.type === 'image' && assetId) imgEl.assetId = assetId;
    const textEl = createNewElement('text', theme);

    store.dispatch('doc-a', {
      type: 'addElements',
      slideId: deckA.slides[0].id,
      elements: [imgEl, textEl],
    });
    store.selectAllOnSlide('doc-a');
    expect(useSlidesStore.getState().docs['doc-a'].selection.length).toBeGreaterThanOrEqual(2);
    store.clearSelection('doc-a');
    expect(useSlidesStore.getState().docs['doc-a'].selection).toEqual([]);
    store.toggleSelection('doc-a', imgEl.id);
    expect(useSlidesStore.getState().docs['doc-a'].selection).toEqual([imgEl.id]);
    store.toggleSelection('doc-a', imgEl.id);
    expect(useSlidesStore.getState().docs['doc-a'].selection).toEqual([]);

    // Cut from doc-a and paste into doc-b preserving embedded asset
    store.setSelection('doc-a', [imgEl.id, textEl.id]);
    const cutCount = store.cutSelection('doc-a');
    expect(cutCount).toBe(2);
    const pastedIds = store.pasteClipboard('doc-b');
    expect(pastedIds).toHaveLength(2);
    expect(useSlidesStore.getState().docs['doc-b'].deck.assets?.[assetId!]).toBe(fakePng);

    // markSaved, replaceDocDeck, closeDoc
    store.markSaved('doc-a');
    expect(useSlidesStore.getState().docs['doc-a'].dirty).toBe(false);
    store.replaceDocDeck('doc-a', createBlankDeck('Replaced'), true);
    expect(useSlidesStore.getState().docs['doc-a'].dirty).toBe(true);
    store.closeDoc('doc-a');
    store.closeDoc('doc-b');
    expect(useSlidesStore.getState().docs['doc-a']).toBeUndefined();
  });

  it('filters, dispatches, consumes, and subscribes to Slides Command Palette actions', () => {
    expect(SLIDES_COMMAND_ACTIONS.length).toBeGreaterThan(25);
    const groupMatches = filterSlidesCommands('group');
    expect(groupMatches.some((a) => a.id === 'slides.arrange.group')).toBe(true);
    expect(filterSlidesCommands('', 5)).toHaveLength(5);

    const origWindow = (globalThis as unknown as {window?: unknown}).window;
    const mockTarget = new EventTarget();
    (globalThis as unknown as {window: unknown}).window = mockTarget;
    try {
      const received: string[] = [];
      const unsub = subscribeSlidesCommand((id) => received.push(id));
      dispatchSlidesCommand('slides.view.sorter');
      expect(received).toEqual(['slides.view.sorter']);
      unsub();

      // Pending command consumed when dispatched without active subscriber
      dispatchSlidesCommand('slides.insert.text');
      expect(consumePendingSlidesCommand()).toBe('slides.insert.text');
      expect(consumePendingSlidesCommand()).toBeNull();
    } finally {
      if (origWindow === undefined) {
        delete (globalThis as unknown as {window?: unknown}).window;
      } else {
        (globalThis as unknown as {window: unknown}).window = origWindow;
      }
    }
  });

  it('builds element, slide, and canvas context menu items accurately', () => {
    const deck = createBlankDeck('Menu Test');
    const slide = deck.slides[0];
    const noop = () => undefined;
    const baseArgs = {
      readOnly: false,
      activeSlide: slide,
      slides: deck.slides,
      selectedElements: slide.elements.slice(0, 2),
      hasClipboard: true,
      onCut: noop,
      onCopy: noop,
      onPaste: noop,
      onDuplicateElements: noop,
      onDeleteElements: noop,
      onLayerAction: noop,
      onGroup: noop,
      onUngroup: noop,
      onToggleLock: noop,
      onToggleHideElement: noop,
      onToggleFormatPainter: noop,
      onSelectAll: noop,
      onAddText: noop,
      onAddRect: noop,
      onAddCenterGuides: noop,
      onAddSlideAfter: noop,
      onDuplicateSlide: noop,
      onToggleHideSlide: noop,
      onAddSectionAt: noop,
      onDeleteSlide: noop,
    };

    const elItems = buildSlidesContextMenuItems({
      ...baseArgs,
      menu: {x: 100, y: 100, target: 'element', elementId: slide.elements[0]?.id},
    });
    expect(elItems.some((i) => i.id === 'el-group')).toBe(true);

    const slideItems = buildSlidesContextMenuItems({
      ...baseArgs,
      menu: {x: 50, y: 50, target: 'slide', slideId: slide.id},
    });
    expect(slideItems.some((i) => i.id === 'slide-hide')).toBe(true);

    const canvasItems = buildSlidesContextMenuItems({
      ...baseArgs,
      menu: {x: 200, y: 200, target: 'canvas'},
    });
    expect(canvasItems.some((i) => i.id === 'canvas-center-guides')).toBe(true);
  });
});
