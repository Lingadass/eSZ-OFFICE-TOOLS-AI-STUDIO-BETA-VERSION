import {create} from 'zustand';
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
import {migrateDeck, registerDeckAsset} from './slidesMigrate';
import {cloneSlideElementWithNewIds} from './slidesPure';
import type {
  PresentationDeck,
  SlideElement,
  SlideInspectorTab,
  SlideViewMode,
  SlidesFormatStyle,
} from './slidesTypes';

export interface SlidesClipboardPayload {
  elements: SlideElement[];
  assets: Record<string, string>;
  pasteCount: number;
}

export interface SlidesDocSession {
  fileId: string;
  deck: PresentationDeck;
  selection: string[];
  selectedSlideIds: string[];
  past: SlidesHistoryEntry[];
  future: SlidesHistoryEntry[];
  dirty: boolean;
  viewMode: SlideViewMode;
  zoom: number;
  showGuides: boolean;
  snapEnabled: boolean;
  showFilmstrip: boolean;
  showInspector: boolean;
  showNotes: boolean;
  inspectorTab: SlideInspectorTab;
  formatPainterStyle: SlidesFormatStyle | null;
}

interface SlidesStoreState {
  docs: Record<string, SlidesDocSession>;
  clipboard: SlidesClipboardPayload | null;

  initDoc: (fileId: string, deck: PresentationDeck) => void;
  closeDoc: (fileId: string) => void;
  replaceDocDeck: (fileId: string, deck: PresentationDeck, markDirty?: boolean) => void;
  markSaved: (fileId: string) => void;

  dispatch: (fileId: string, cmd: SlidesCommand) => boolean;
  undo: (fileId: string) => boolean;
  redo: (fileId: string) => boolean;

  setSelection: (fileId: string, ids: string[]) => void;
  toggleSelection: (fileId: string, id: string) => void;
  selectAllOnSlide: (fileId: string) => void;
  clearSelection: (fileId: string) => void;

  setActiveSlide: (fileId: string, slideId: string, preserveMultiSelect?: boolean) => void;
  setSelectedSlideIds: (fileId: string, slideIds: string[]) => void;
  toggleSlideSelection: (fileId: string, slideId: string, range?: boolean) => void;

  setViewMode: (fileId: string, mode: SlideViewMode) => void;
  setZoom: (fileId: string, zoom: number) => void;
  toggleGuides: (fileId: string) => void;
  toggleSnap: (fileId: string) => void;
  toggleFilmstrip: (fileId: string) => void;
  toggleInspector: (fileId: string) => void;
  toggleNotes: (fileId: string) => void;
  setInspectorTab: (fileId: string, tab: SlideInspectorTab) => void;
  setFormatPainter: (fileId: string, style: SlidesFormatStyle | null) => void;

  registerAsset: (fileId: string, dataUrl: string) => string | null;
  copySelection: (fileId: string) => number;
  cutSelection: (fileId: string) => number;
  pasteClipboard: (fileId: string) => string[];
}

function collectUsedAssets(
  elements: SlideElement[],
  allAssets: Record<string, string> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!allAssets) return out;
  const walk = (els: SlideElement[]) => {
    for (const el of els) {
      if (el.type === 'image' && el.assetId && allAssets[el.assetId]) {
        out[el.assetId] = allAssets[el.assetId];
      } else if (el.type === 'group') {
        walk(el.children);
      }
    }
  };
  walk(elements);
  return out;
}

function offsetElement(el: SlideElement, dx: number, dy: number): SlideElement {
  return {
    ...el,
    x: Math.round(el.x + dx),
    y: Math.round(el.y + dy),
  };
}

function createDefaultSession(fileId: string, rawDeck: PresentationDeck): SlidesDocSession {
  const migrated = migrateDeck(rawDeck, rawDeck.title).deck;
  return {
    fileId,
    deck: migrated,
    selection: [],
    selectedSlideIds: [migrated.activeSlideId],
    past: [],
    future: [],
    dirty: false,
    viewMode: 'normal',
    zoom: 1,
    showGuides: true,
    snapEnabled: true,
    showFilmstrip: true,
    showInspector: true,
    showNotes: true,
    inspectorTab: 'properties',
    formatPainterStyle: null,
  };
}

export const useSlidesStore = create<SlidesStoreState>((set, get) => ({
  docs: {},
  clipboard: null,

  initDoc: (fileId, deck) => {
    set((state) => ({
      docs: {
        ...state.docs,
        [fileId]: createDefaultSession(fileId, deck),
      },
    }));
  },

  closeDoc: (fileId) => {
    set((state) => {
      if (!state.docs[fileId]) return state;
      const nextDocs = {...state.docs};
      delete nextDocs[fileId];
      return {docs: nextDocs};
    });
  },

  replaceDocDeck: (fileId, deck, markDirty = false) => {
    const migrated = migrateDeck(deck, deck.title).deck;
    set((state) => {
      const existing = state.docs[fileId] ?? createDefaultSession(fileId, migrated);
      return {
        docs: {
          ...state.docs,
          [fileId]: {
            ...existing,
            deck: migrated,
            selection: [],
            selectedSlideIds: [migrated.activeSlideId],
            dirty: markDirty,
          },
        },
      };
    });
  },

  markSaved: (fileId) => {
    set((state) => {
      const doc = state.docs[fileId];
      if (!doc || !doc.dirty) return state;
      return {
        docs: {
          ...state.docs,
          [fileId]: {...doc, dirty: false},
        },
      };
    });
  },

  dispatch: (fileId, cmd) => {
    const doc = get().docs[fileId];
    if (!doc) return false;
    const res = executeSlidesCommand(doc.deck, cmd, doc.selection);
    if (!res.entry) return false;

    const prevPast = doc.past;
    const last = prevPast[prevPast.length - 1];
    let nextPast: SlidesHistoryEntry[];
    if (last && canCoalesceHistoryEntries(last, res.entry)) {
      nextPast = [...prevPast.slice(0, -1), coalesceHistoryEntries(last, res.entry)];
    } else {
      nextPast = [...prevPast, res.entry].slice(-SLIDES_MAX_HISTORY);
    }

    const activeSlideId = res.deck.activeSlideId;
    const validSlideIds = new Set(res.deck.slides.map((s) => s.id));
    const nextSelectedSlides =
      activeSlideId !== doc.deck.activeSlideId
        ? [activeSlideId]
        : doc.selectedSlideIds.filter((id) => validSlideIds.has(id));

    set((state) => ({
      docs: {
        ...state.docs,
        [fileId]: {
          ...doc,
          deck: res.deck,
          selection: res.nextSelection ?? doc.selection,
          selectedSlideIds: nextSelectedSlides.length > 0 ? nextSelectedSlides : [activeSlideId],
          past: nextPast,
          future: [],
          dirty: true,
        },
      },
    }));
    return true;
  },

  undo: (fileId) => {
    const doc = get().docs[fileId];
    if (!doc || doc.past.length === 0) return false;
    const entry = doc.past[doc.past.length - 1];
    const {deck: prevDeck, selection} = undoSlidesHistoryEntry(doc.deck, entry);
    const activeSlide = prevDeck.slides.find((s) => s.id === prevDeck.activeSlideId);
    const validIds = new Set(activeSlide?.elements.map((e) => e.id) ?? []);
    const nextSel = (selection ?? doc.selection).filter((id) => validIds.has(id));
    set((state) => ({
      docs: {
        ...state.docs,
        [fileId]: {
          ...doc,
          deck: prevDeck,
          selection: nextSel,
          selectedSlideIds: [prevDeck.activeSlideId],
          past: doc.past.slice(0, -1),
          future: [entry, ...doc.future].slice(0, SLIDES_MAX_HISTORY),
          dirty: true,
        },
      },
    }));
    return true;
  },

  redo: (fileId) => {
    const doc = get().docs[fileId];
    if (!doc || doc.future.length === 0) return false;
    const [entry, ...restFuture] = doc.future;
    const {deck: nextDeck, selection} = redoSlidesHistoryEntry(doc.deck, entry);
    const activeSlide = nextDeck.slides.find((s) => s.id === nextDeck.activeSlideId);
    const validIds = new Set(activeSlide?.elements.map((e) => e.id) ?? []);
    const nextSel = (selection ?? doc.selection).filter((id) => validIds.has(id));
    set((state) => ({
      docs: {
        ...state.docs,
        [fileId]: {
          ...doc,
          deck: nextDeck,
          selection: nextSel,
          selectedSlideIds: [nextDeck.activeSlideId],
          past: [...doc.past, entry].slice(-SLIDES_MAX_HISTORY),
          future: restFuture,
          dirty: true,
        },
      },
    }));
    return true;
  },

  setSelection: (fileId, ids) => {
    set((state) => {
      const doc = state.docs[fileId];
      if (!doc) return state;
      const activeSlide =
        doc.deck.slides.find((s) => s.id === doc.deck.activeSlideId) ?? doc.deck.slides[0];
      const validIds = new Set(activeSlide?.elements.map((e) => e.id) ?? []);
      const filtered = Array.from(new Set(ids)).filter((id) => validIds.has(id));
      return {
        docs: {
          ...state.docs,
          [fileId]: {...doc, selection: filtered},
        },
      };
    });
  },

  toggleSelection: (fileId, id) => {
    const doc = get().docs[fileId];
    if (!doc) return;
    const exists = doc.selection.includes(id);
    const next = exists ? doc.selection.filter((x) => x !== id) : [...doc.selection, id];
    get().setSelection(fileId, next);
  },

  selectAllOnSlide: (fileId) => {
    const doc = get().docs[fileId];
    if (!doc) return;
    const slide =
      doc.deck.slides.find((s) => s.id === doc.deck.activeSlideId) ?? doc.deck.slides[0];
    if (!slide) return;
    const selectable = slide.elements
      .filter((el) => !el.hidden && !el.locked)
      .map((el) => el.id);
    get().setSelection(fileId, selectable);
  },

  clearSelection: (fileId) => {
    get().setSelection(fileId, []);
  },

  setActiveSlide: (fileId, slideId, preserveMultiSelect = false) => {
    set((state) => {
      const doc = state.docs[fileId];
      if (!doc) return state;
      if (!doc.deck.slides.some((s) => s.id === slideId)) return state;
      const nextSelectedSlides =
        preserveMultiSelect && doc.selectedSlideIds.includes(slideId)
          ? doc.selectedSlideIds
          : [slideId];
      return {
        docs: {
          ...state.docs,
          [fileId]: {
            ...doc,
            deck: {...doc.deck, activeSlideId: slideId},
            selection: [],
            selectedSlideIds: nextSelectedSlides,
          },
        },
      };
    });
  },

  setSelectedSlideIds: (fileId, slideIds) => {
    set((state) => {
      const doc = state.docs[fileId];
      if (!doc) return state;
      const valid = new Set(doc.deck.slides.map((s) => s.id));
      const filtered = Array.from(new Set(slideIds)).filter((id) => valid.has(id));
      const finalIds = filtered.length > 0 ? filtered : [doc.deck.activeSlideId];
      return {
        docs: {
          ...state.docs,
          [fileId]: {
            ...doc,
            selectedSlideIds: finalIds,
            deck: finalIds.includes(doc.deck.activeSlideId)
              ? doc.deck
              : {...doc.deck, activeSlideId: finalIds[0]},
            selection: [],
          },
        },
      };
    });
  },

  toggleSlideSelection: (fileId, slideId, range = false) => {
    const doc = get().docs[fileId];
    if (!doc) return;
    const slides = doc.deck.slides;
    const targetIdx = slides.findIndex((s) => s.id === slideId);
    if (targetIdx < 0) return;

    if (range) {
      const anchorId = doc.deck.activeSlideId;
      const anchorIdx = Math.max(0, slides.findIndex((s) => s.id === anchorId));
      const lo = Math.min(anchorIdx, targetIdx);
      const hi = Math.max(anchorIdx, targetIdx);
      const rangeIds = slides.slice(lo, hi + 1).map((s) => s.id);
      set((state) => ({
        docs: {
          ...state.docs,
          [fileId]: {
            ...doc,
            selectedSlideIds: rangeIds,
            deck: {...doc.deck, activeSlideId: slideId},
            selection: [],
          },
        },
      }));
      return;
    }

    const exists = doc.selectedSlideIds.includes(slideId);
    if (exists && doc.selectedSlideIds.length === 1) return;
    const next = exists
      ? doc.selectedSlideIds.filter((id) => id !== slideId)
      : [...doc.selectedSlideIds, slideId];
    set((state) => ({
      docs: {
        ...state.docs,
        [fileId]: {
          ...doc,
          selectedSlideIds: next,
          deck: {...doc.deck, activeSlideId: exists ? next[next.length - 1] : slideId},
          selection: [],
        },
      },
    }));
  },

  setViewMode: (fileId, viewMode) => {
    set((state) => {
      const doc = state.docs[fileId];
      if (!doc) return state;
      return {docs: {...state.docs, [fileId]: {...doc, viewMode}}};
    });
  },

  setZoom: (fileId, zoom) => {
    const clamped = Math.max(0.35, Math.min(2.5, Number(zoom.toFixed(2))));
    set((state) => {
      const doc = state.docs[fileId];
      if (!doc) return state;
      return {docs: {...state.docs, [fileId]: {...doc, zoom: clamped}}};
    });
  },

  toggleGuides: (fileId) => {
    set((state) => {
      const doc = state.docs[fileId];
      if (!doc) return state;
      return {docs: {...state.docs, [fileId]: {...doc, showGuides: !doc.showGuides}}};
    });
  },

  toggleSnap: (fileId) => {
    set((state) => {
      const doc = state.docs[fileId];
      if (!doc) return state;
      return {docs: {...state.docs, [fileId]: {...doc, snapEnabled: !doc.snapEnabled}}};
    });
  },

  toggleFilmstrip: (fileId) => {
    set((state) => {
      const doc = state.docs[fileId];
      if (!doc) return state;
      return {docs: {...state.docs, [fileId]: {...doc, showFilmstrip: !doc.showFilmstrip}}};
    });
  },

  toggleInspector: (fileId) => {
    set((state) => {
      const doc = state.docs[fileId];
      if (!doc) return state;
      return {docs: {...state.docs, [fileId]: {...doc, showInspector: !doc.showInspector}}};
    });
  },

  toggleNotes: (fileId) => {
    set((state) => {
      const doc = state.docs[fileId];
      if (!doc) return state;
      return {docs: {...state.docs, [fileId]: {...doc, showNotes: !doc.showNotes}}};
    });
  },

  setInspectorTab: (fileId, inspectorTab) => {
    set((state) => {
      const doc = state.docs[fileId];
      if (!doc) return state;
      return {docs: {...state.docs, [fileId]: {...doc, inspectorTab}}};
    });
  },

  setFormatPainter: (fileId, formatPainterStyle) => {
    set((state) => {
      const doc = state.docs[fileId];
      if (!doc) return state;
      return {docs: {...state.docs, [fileId]: {...doc, formatPainterStyle}}};
    });
  },

  registerAsset: (fileId, dataUrl) => {
    const doc = get().docs[fileId];
    if (!doc) return null;
    const reg = registerDeckAsset(doc.deck.assets, dataUrl);
    if (reg.assets !== doc.deck.assets) {
      set((state) => ({
        docs: {
          ...state.docs,
          [fileId]: {
            ...doc,
            deck: {...doc.deck, assets: reg.assets},
          },
        },
      }));
    }
    return reg.assetId;
  },

  copySelection: (fileId) => {
    const doc = get().docs[fileId];
    if (!doc || doc.selection.length === 0) return 0;
    const slide = doc.deck.slides.find((s) => s.id === doc.deck.activeSlideId);
    if (!slide) return 0;
    const idSet = new Set(doc.selection);
    const elements = slide.elements.filter((el) => idSet.has(el.id));
    if (elements.length === 0) return 0;
    const assets = collectUsedAssets(elements, doc.deck.assets);
    set({
      clipboard: {
        elements: elements.map((e) => structuredClone(e)),
        assets,
        pasteCount: 0,
      },
    });
    return elements.length;
  },

  cutSelection: (fileId) => {
    const doc = get().docs[fileId];
    if (!doc || doc.selection.length === 0) return 0;
    const slide = doc.deck.slides.find((s) => s.id === doc.deck.activeSlideId);
    if (!slide) return 0;
    const unlockedIds = slide.elements
      .filter((el) => doc.selection.includes(el.id) && !el.locked)
      .map((el) => el.id);
    if (unlockedIds.length === 0) return 0;
    const count = get().copySelection(fileId);
    if (count > 0) {
      get().dispatch(fileId, {
        type: 'deleteElements',
        slideId: slide.id,
        elementIds: unlockedIds,
        label: 'Cut selection',
      });
    }
    return count;
  },

  pasteClipboard: (fileId) => {
    const state = get();
    const doc = state.docs[fileId];
    const clip = state.clipboard;
    if (!doc || !clip || clip.elements.length === 0) return [];
    const slide = doc.deck.slides.find((s) => s.id === doc.deck.activeSlideId);
    if (!slide) return [];

    const nextPasteCount = clip.pasteCount + 1;
    const offset = nextPasteCount * 20;

    // Merge copied assets into destination deck (supports cross-file paste!)
    if (Object.keys(clip.assets).length > 0) {
      const mergedAssets = {...(doc.deck.assets ?? {}), ...clip.assets};
      set((s) => {
        const cur = s.docs[fileId];
        if (!cur) return s;
        return {
          docs: {
            ...s.docs,
            [fileId]: {...cur, deck: {...cur.deck, assets: mergedAssets}},
          },
          clipboard: {...clip, pasteCount: nextPasteCount},
        };
      });
    } else {
      set({clipboard: {...clip, pasteCount: nextPasteCount}});
    }

    const pasted = clip.elements.map((el) =>
      offsetElement(cloneSlideElementWithNewIds(el), offset, offset),
    );
    const ok = get().dispatch(fileId, {
      type: 'addElements',
      slideId: slide.id,
      elements: pasted,
      label: pasted.length > 1 ? `Paste ${pasted.length} elements` : 'Paste element',
    });
    return ok ? pasted.map((p) => p.id) : [];
  },
}));
