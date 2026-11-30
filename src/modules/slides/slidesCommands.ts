import {createSlideUid, duplicateSlideItem} from './slidesPure';
import {registerDeckAsset} from './slidesMigrate';
import type {
  GroupElement,
  PresentationDeck,
  SlideAspectRatio,
  SlideElement,
  SlideItem,
  SlideMasterSettings,
  SlideSection,
} from './slidesTypes';

export const SLIDES_MAX_HISTORY = 120;
export const SLIDES_COALESCE_WINDOW_MS = 800;

export type SlideElementPatch = Partial<Omit<SlideElement, 'id' | 'type'>> & {
  [key: string]: unknown;
};

export type SlidesCommand =
  | {
      type: 'addElements';
      slideId: string;
      elements: SlideElement[];
      insertIndex?: number;
      label?: string;
    }
  | {
      type: 'updateElements';
      slideId: string;
      patches: Array<{id: string; patch: SlideElementPatch}>;
      coalesceKey?: string;
      label?: string;
    }
  | {
      type: 'deleteElements';
      slideId: string;
      elementIds: string[];
      label?: string;
    }
  | {
      type: 'reorderElements';
      slideId: string;
      nextOrder: string[];
      label?: string;
    }
  | {
      type: 'groupElements';
      slideId: string;
      elementIds: string[];
      groupId?: string;
      label?: string;
    }
  | {
      type: 'ungroupElements';
      slideId: string;
      groupId: string;
      label?: string;
    }
  | {
      type: 'addSlides';
      slides: SlideItem[];
      insertIndex?: number;
      activateSlideId?: string;
      label?: string;
    }
  | {
      type: 'deleteSlides';
      slideIds: string[];
      label?: string;
    }
  | {
      type: 'duplicateSlides';
      slideIds: string[];
      label?: string;
    }
  | {
      type: 'moveSlides';
      slideIds: string[];
      targetIndex: number;
      label?: string;
    }
  | {
      type: 'updateSlide';
      slideId: string;
      patch: Partial<
        Pick<
          SlideItem,
          | 'background'
          | 'backgroundGradient'
          | 'backgroundImage'
          | 'transition'
          | 'notes'
          | 'hidden'
          | 'name'
          | 'sectionId'
          | 'guides'
          | 'layout'
        >
      >;
      coalesceKey?: string;
      label?: string;
    }
  | {
      type: 'updateMaster';
      patch: Partial<SlideMasterSettings>;
      label?: string;
    }
  | {
      type: 'setTheme';
      themeId: string;
      nextDeckSlides: SlideItem[];
      label?: string;
    }
  | {
      type: 'setAspectRatio';
      aspectRatio: SlideAspectRatio;
      label?: string;
    }
  | {
      type: 'updateSections';
      sections: SlideSection[];
      slideSectionMap?: Record<string, string | undefined>;
      label?: string;
    }
  | {
      type: 'replaceSlides';
      slides: SlideItem[];
      activeSlideId?: string;
      themeId?: string;
      master?: SlideMasterSettings;
      sections?: SlideSection[];
      label?: string;
    };

/**
 * Reversible diff payload stored in the undo/redo stack.
 * Notice: image data URLs live in `deck.assets` and are NEVER duplicated inside history entries.
 */
export type SlidesDiffOp =
  | {
      kind: 'elements-add';
      slideId: string;
      items: Array<{index: number; element: SlideElement}>;
    }
  | {
      kind: 'elements-remove';
      slideId: string;
      items: Array<{index: number; element: SlideElement}>;
    }
  | {
      kind: 'elements-patch';
      slideId: string;
      patches: Array<{
        id: string;
        before: Record<string, unknown>;
        after: Record<string, unknown>;
      }>;
    }
  | {
      kind: 'elements-reorder';
      slideId: string;
      beforeOrder: string[];
      afterOrder: string[];
    }
  | {
      kind: 'elements-group';
      slideId: string;
      group: GroupElement;
      groupInsertIndex: number;
      originals: Array<{index: number; element: SlideElement}>;
    }
  | {
      kind: 'elements-ungroup';
      slideId: string;
      group: GroupElement;
      groupIndex: number;
      projectedChildren: SlideElement[];
    }
  | {
      kind: 'slides-add';
      items: Array<{index: number; slide: SlideItem}>;
      beforeActiveSlideId: string;
      afterActiveSlideId: string;
    }
  | {
      kind: 'slides-remove';
      items: Array<{index: number; slide: SlideItem}>;
      beforeActiveSlideId: string;
      afterActiveSlideId: string;
    }
  | {
      kind: 'slides-reorder';
      beforeOrder: string[];
      afterOrder: string[];
    }
  | {
      kind: 'slide-patch';
      slideId: string;
      before: Record<string, unknown>;
      after: Record<string, unknown>;
    }
  | {
      kind: 'master-patch';
      before: Partial<SlideMasterSettings>;
      after: Partial<SlideMasterSettings>;
    }
  | {
      kind: 'aspect-ratio';
      before: SlideAspectRatio;
      after: SlideAspectRatio;
    }
  | {
      kind: 'sections';
      beforeSections: SlideSection[] | undefined;
      afterSections: SlideSection[];
      beforeSlideSections: Record<string, string | undefined>;
      afterSlideSections: Record<string, string | undefined>;
    }
  | {
      kind: 'deck-slides-replace';
      beforeSlides: SlideItem[];
      afterSlides: SlideItem[];
      beforeActiveSlideId: string;
      afterActiveSlideId: string;
      beforeThemeId: string;
      afterThemeId: string;
      beforeMaster: SlideMasterSettings;
      afterMaster: SlideMasterSettings;
      beforeSections: SlideSection[] | undefined;
      afterSections: SlideSection[] | undefined;
    };

export interface SlidesHistoryEntry {
  id: string;
  label: string;
  timestamp: number;
  coalesceKey?: string;
  op: SlidesDiffOp;
  selectionBefore?: string[];
  selectionAfter?: string[];
}

export interface ExecuteCommandResult {
  deck: PresentationDeck;
  entry: SlidesHistoryEntry | null;
  nextSelection?: string[];
}

function normalizeZIndices(elements: SlideElement[]): SlideElement[] {
  return elements.map((el, idx) => (el.zIndex === idx ? el : {...el, zIndex: idx}));
}

function updateSlideById(
  deck: PresentationDeck,
  slideId: string,
  updater: (slide: SlideItem) => SlideItem,
): PresentationDeck {
  let changed = false;
  const slides = deck.slides.map((s) => {
    if (s.id !== slideId) return s;
    const next = updater(s);
    if (next !== s) changed = true;
    return next;
  });
  return changed ? {...deck, slides} : deck;
}

/**
 * Strips inline base64 data URLs from image elements into `deck.assets` before storing in
 * deck or history entries so undo/redo memory stays O(patches) rather than duplicating images.
 */
export function externalizeElementAssets(
  el: SlideElement,
  assets: Record<string, string> | undefined,
): {element: SlideElement; assets: Record<string, string>} {
  let currentAssets = assets ?? {};
  if (el.type === 'image' && el.src && el.src.startsWith('data:image/')) {
    const reg = registerDeckAsset(currentAssets, el.src);
    currentAssets = reg.assets;
    return {
      element: {...el, src: '', assetId: reg.assetId},
      assets: currentAssets,
    };
  }
  if (el.type === 'group') {
    const nextChildren: SlideElement[] = [];
    for (const child of el.children) {
      const res = externalizeElementAssets(child, currentAssets);
      currentAssets = res.assets;
      nextChildren.push(res.element);
    }
    return {
      element: {...el, children: nextChildren},
      assets: currentAssets,
    };
  }
  return {element: el, assets: currentAssets};
}

function computeGroupFromElements(
  elements: SlideElement[],
  groupId: string,
): GroupElement {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    minX = Math.min(minX, el.x);
    minY = Math.min(minY, el.y);
    maxX = Math.max(maxX, el.x + el.width);
    maxY = Math.max(maxY, el.y + el.height);
  }
  const gx = Math.round(minX);
  const gy = Math.round(minY);
  const gw = Math.max(16, Math.round(maxX - minX));
  const gh = Math.max(16, Math.round(maxY - minY));

  const children: SlideElement[] = elements.map((el, idx) => ({
    ...el,
    x: el.x - gx,
    y: el.y - gy,
    groupId,
    zIndex: idx,
  }));

  return {
    id: groupId,
    type: 'group',
    name: `Group (${children.length})`,
    x: gx,
    y: gy,
    width: gw,
    height: gh,
    rotation: 0,
    opacity: 1,
    children,
  };
}

function projectGroupChildrenToSlide(group: GroupElement): SlideElement[] {
  const groupCx = group.x + group.width / 2;
  const groupCy = group.y + group.height / 2;
  const rad = ((group.rotation || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  return group.children.map((child) => {
    const localCx = child.x + child.width / 2 - group.width / 2;
    const localCy = child.y + child.height / 2 - group.height / 2;
    const rotCx = groupCx + localCx * cos - localCy * sin;
    const rotCy = groupCy + localCx * sin + localCy * cos;
    const next: SlideElement = {
      ...child,
      x: Math.round(rotCx - child.width / 2),
      y: Math.round(rotCy - child.height / 2),
      rotation: Math.round(((child.rotation || 0) + (group.rotation || 0)) % 360),
      opacity: (child.opacity ?? 1) * (group.opacity ?? 1),
    };
    delete next.groupId;
    return next;
  });
}

function applyDiffOp(deck: PresentationDeck, op: SlidesDiffOp, direction: 'redo' | 'undo'): PresentationDeck {
  switch (op.kind) {
    case 'elements-add': {
      return updateSlideById(deck, op.slideId, (slide) => {
        if (direction === 'redo') {
          const next = [...slide.elements];
          const sorted = [...op.items].sort((a, b) => a.index - b.index);
          for (const item of sorted) {
            const idx = Math.max(0, Math.min(next.length, item.index));
            next.splice(idx, 0, item.element);
          }
          return {...slide, elements: normalizeZIndices(next)};
        }
        const removeIds = new Set(op.items.map((i) => i.element.id));
        return {
          ...slide,
          elements: normalizeZIndices(slide.elements.filter((e) => !removeIds.has(e.id))),
        };
      });
    }

    case 'elements-remove': {
      return updateSlideById(deck, op.slideId, (slide) => {
        if (direction === 'redo') {
          const removeIds = new Set(op.items.map((i) => i.element.id));
          return {
            ...slide,
            elements: normalizeZIndices(slide.elements.filter((e) => !removeIds.has(e.id))),
          };
        }
        const next = [...slide.elements];
        const sorted = [...op.items].sort((a, b) => a.index - b.index);
        for (const item of sorted) {
          const idx = Math.max(0, Math.min(next.length, item.index));
          next.splice(idx, 0, item.element);
        }
        return {...slide, elements: normalizeZIndices(next)};
      });
    }

    case 'elements-patch': {
      const byId = new Map(op.patches.map((p) => [p.id, direction === 'redo' ? p.after : p.before]));
      return updateSlideById(deck, op.slideId, (slide) => ({
        ...slide,
        elements: slide.elements.map((el) => {
          const patch = byId.get(el.id);
          if (!patch) return el;
          const updated = {...(el as unknown as Record<string, unknown>)};
          for (const [k, v] of Object.entries(patch)) {
            if (v === undefined) {
              delete updated[k];
            } else {
              updated[k] = v;
            }
          }
          return updated as unknown as SlideElement;
        }),
      }));
    }

    case 'elements-reorder': {
      const targetOrder = direction === 'redo' ? op.afterOrder : op.beforeOrder;
      return updateSlideById(deck, op.slideId, (slide) => {
        const byId = new Map(slide.elements.map((e) => [e.id, e]));
        const ordered: SlideElement[] = [];
        for (const id of targetOrder) {
          const found = byId.get(id);
          if (found) {
            ordered.push(found);
            byId.delete(id);
          }
        }
        for (const rest of byId.values()) ordered.push(rest);
        return {...slide, elements: normalizeZIndices(ordered)};
      });
    }

    case 'elements-group': {
      return updateSlideById(deck, op.slideId, (slide) => {
        if (direction === 'redo') {
          const removeIds = new Set(op.originals.map((o) => o.element.id));
          const filtered = slide.elements.filter((e) => !removeIds.has(e.id));
          const idx = Math.max(0, Math.min(filtered.length, op.groupInsertIndex));
          filtered.splice(idx, 0, op.group);
          return {...slide, elements: normalizeZIndices(filtered)};
        }
        const withoutGroup = slide.elements.filter((e) => e.id !== op.group.id);
        const sorted = [...op.originals].sort((a, b) => a.index - b.index);
        for (const orig of sorted) {
          const idx = Math.max(0, Math.min(withoutGroup.length, orig.index));
          withoutGroup.splice(idx, 0, orig.element);
        }
        return {...slide, elements: normalizeZIndices(withoutGroup)};
      });
    }

    case 'elements-ungroup': {
      return updateSlideById(deck, op.slideId, (slide) => {
        if (direction === 'redo') {
          const next = [...slide.elements];
          const gIdx = next.findIndex((e) => e.id === op.group.id);
          const insertAt = gIdx >= 0 ? gIdx : Math.min(next.length, op.groupIndex);
          if (gIdx >= 0) next.splice(gIdx, 1);
          next.splice(insertAt, 0, ...op.projectedChildren);
          return {...slide, elements: normalizeZIndices(next)};
        }
        const childIds = new Set(op.projectedChildren.map((c) => c.id));
        const filtered = slide.elements.filter((e) => !childIds.has(e.id));
        const insertAt = Math.max(0, Math.min(filtered.length, op.groupIndex));
        filtered.splice(insertAt, 0, op.group);
        return {...slide, elements: normalizeZIndices(filtered)};
      });
    }

    case 'slides-add': {
      if (direction === 'redo') {
        const next = [...deck.slides];
        const sorted = [...op.items].sort((a, b) => a.index - b.index);
        for (const item of sorted) {
          const idx = Math.max(0, Math.min(next.length, item.index));
          next.splice(idx, 0, item.slide);
        }
        return {...deck, slides: next, activeSlideId: op.afterActiveSlideId};
      }
      const removeIds = new Set(op.items.map((i) => i.slide.id));
      const filtered = deck.slides.filter((s) => !removeIds.has(s.id));
      return {
        ...deck,
        slides: filtered.length > 0 ? filtered : deck.slides,
        activeSlideId: op.beforeActiveSlideId,
      };
    }

    case 'slides-remove': {
      if (direction === 'redo') {
        const removeIds = new Set(op.items.map((i) => i.slide.id));
        const filtered = deck.slides.filter((s) => !removeIds.has(s.id));
        return {
          ...deck,
          slides: filtered.length > 0 ? filtered : deck.slides,
          activeSlideId: op.afterActiveSlideId,
        };
      }
      const next = [...deck.slides];
      const sorted = [...op.items].sort((a, b) => a.index - b.index);
      for (const item of sorted) {
        const idx = Math.max(0, Math.min(next.length, item.index));
        next.splice(idx, 0, item.slide);
      }
      return {...deck, slides: next, activeSlideId: op.beforeActiveSlideId};
    }

    case 'slides-reorder': {
      const targetOrder = direction === 'redo' ? op.afterOrder : op.beforeOrder;
      const byId = new Map(deck.slides.map((s) => [s.id, s]));
      const ordered: SlideItem[] = [];
      for (const id of targetOrder) {
        const found = byId.get(id);
        if (found) {
          ordered.push(found);
          byId.delete(id);
        }
      }
      for (const rest of byId.values()) ordered.push(rest);
      return {...deck, slides: ordered};
    }

    case 'slide-patch': {
      const patch = direction === 'redo' ? op.after : op.before;
      return updateSlideById(deck, op.slideId, (slide) => {
        const updated = {...(slide as unknown as Record<string, unknown>)};
        for (const [k, v] of Object.entries(patch)) {
          if (v === undefined) delete updated[k];
          else updated[k] = v;
        }
        return updated as unknown as SlideItem;
      });
    }

    case 'master-patch': {
      const patch = direction === 'redo' ? op.after : op.before;
      return {...deck, master: {...deck.master, ...patch}};
    }

    case 'aspect-ratio': {
      return {...deck, aspectRatio: direction === 'redo' ? op.after : op.before};
    }

    case 'sections': {
      const nextSections = direction === 'redo' ? op.afterSections : op.beforeSections;
      const map = direction === 'redo' ? op.afterSlideSections : op.beforeSlideSections;
      return {
        ...deck,
        sections: nextSections,
        slides: deck.slides.map((s) => {
          if (!(s.id in map)) return s;
          const sid = map[s.id];
          if (sid === undefined) {
            const copy = {...s};
            delete copy.sectionId;
            return copy;
          }
          return {...s, sectionId: sid};
        }),
      };
    }

    case 'deck-slides-replace': {
      return {
        ...deck,
        slides: direction === 'redo' ? op.afterSlides : op.beforeSlides,
        activeSlideId: direction === 'redo' ? op.afterActiveSlideId : op.beforeActiveSlideId,
        themeId: direction === 'redo' ? op.afterThemeId : op.beforeThemeId,
        master: direction === 'redo' ? op.afterMaster : op.beforeMaster,
        sections: direction === 'redo' ? op.afterSections : op.beforeSections,
      };
    }
  }
}

export function executeSlidesCommand(
  deck: PresentationDeck,
  cmd: SlidesCommand,
  selectionBefore: string[] = [],
  now = Date.now(),
): ExecuteCommandResult {
  const mkEntry = (
    label: string,
    op: SlidesDiffOp,
    selectionAfter?: string[],
    coalesceKey?: string,
  ): SlidesHistoryEntry => {
    const selectionChanged =
      selectionAfter !== undefined &&
      (selectionAfter.length !== selectionBefore.length ||
        selectionAfter.some((id, idx) => id !== selectionBefore[idx]));
    return {
      id: createSlideUid('cmd'),
      label,
      timestamp: now,
      ...(coalesceKey ? {coalesceKey} : {}),
      op,
      ...(selectionChanged ? {selectionBefore, selectionAfter} : {}),
    };
  };

  switch (cmd.type) {
    case 'addElements': {
      const slide = deck.slides.find((s) => s.id === cmd.slideId);
      if (!slide || cmd.elements.length === 0) return {deck, entry: null};
      let nextAssets = deck.assets ?? {};
      const baseIndex =
        cmd.insertIndex !== undefined
          ? Math.max(0, Math.min(slide.elements.length, cmd.insertIndex))
          : slide.elements.length;

      const items = cmd.elements.map((rawEl, offset) => {
        const ext = externalizeElementAssets(rawEl, nextAssets);
        nextAssets = ext.assets;
        return {index: baseIndex + offset, element: ext.element};
      });

      const op: SlidesDiffOp = {kind: 'elements-add', slideId: cmd.slideId, items};
      const deckWithAssets = nextAssets !== deck.assets ? {...deck, assets: nextAssets} : deck;
      const nextDeck = applyDiffOp(deckWithAssets, op, 'redo');
      const nextSelection = items.map((i) => i.element.id);
      return {
        deck: nextDeck,
        entry: mkEntry(cmd.label ?? 'Add element', op, nextSelection),
        nextSelection,
      };
    }

    case 'updateElements': {
      const slide = deck.slides.find((s) => s.id === cmd.slideId);
      if (!slide || cmd.patches.length === 0) return {deck, entry: null};

      let nextAssets = deck.assets ?? {};
      const diffPatches: Array<{
        id: string;
        before: Record<string, unknown>;
        after: Record<string, unknown>;
      }> = [];

      for (const item of cmd.patches) {
        const existing = slide.elements.find((e) => e.id === item.id);
        if (!existing) continue;
        const before: Record<string, unknown> = {};
        const after: Record<string, unknown> = {};
        const existingRec = existing as unknown as Record<string, unknown>;
        const patchCopy: Record<string, unknown> = {...item.patch};

        // Externalize data URLs if updating image src
        if (
          existing.type === 'image' &&
          typeof patchCopy.src === 'string' &&
          patchCopy.src.startsWith('data:image/')
        ) {
          const reg = registerDeckAsset(nextAssets, patchCopy.src);
          nextAssets = reg.assets;
          patchCopy.assetId = reg.assetId;
          patchCopy.src = '';
        }

        let hasDiff = false;
        for (const [key, val] of Object.entries(patchCopy)) {
          if (key === 'id' || key === 'type') continue;
          const prevVal = existingRec[key];
          if (prevVal !== val) {
            before[key] = prevVal;
            after[key] = val;
            hasDiff = true;
          }
        }
        if (hasDiff) {
          diffPatches.push({id: item.id, before, after});
        }
      }

      if (diffPatches.length === 0) return {deck, entry: null};
      const op: SlidesDiffOp = {
        kind: 'elements-patch',
        slideId: cmd.slideId,
        patches: diffPatches,
      };
      const deckWithAssets = nextAssets !== deck.assets ? {...deck, assets: nextAssets} : deck;
      const nextDeck = applyDiffOp(deckWithAssets, op, 'redo');
      return {
        deck: nextDeck,
        entry: mkEntry(cmd.label ?? 'Edit element', op, selectionBefore, cmd.coalesceKey),
      };
    }

    case 'deleteElements': {
      const slide = deck.slides.find((s) => s.id === cmd.slideId);
      if (!slide || cmd.elementIds.length === 0) return {deck, entry: null};
      const idSet = new Set(cmd.elementIds);
      const items: Array<{index: number; element: SlideElement}> = [];
      slide.elements.forEach((el, index) => {
        if (idSet.has(el.id)) items.push({index, element: el});
      });
      if (items.length === 0) return {deck, entry: null};
      const op: SlidesDiffOp = {kind: 'elements-remove', slideId: cmd.slideId, items};
      const nextDeck = applyDiffOp(deck, op, 'redo');
      const nextSelection = selectionBefore.filter((id) => !idSet.has(id));
      return {
        deck: nextDeck,
        entry: mkEntry(cmd.label ?? 'Delete element', op, nextSelection),
        nextSelection,
      };
    }

    case 'reorderElements': {
      const slide = deck.slides.find((s) => s.id === cmd.slideId);
      if (!slide) return {deck, entry: null};
      const beforeOrder = slide.elements.map((e) => e.id);
      if (
        beforeOrder.length === cmd.nextOrder.length &&
        beforeOrder.every((id, i) => id === cmd.nextOrder[i])
      ) {
        return {deck, entry: null};
      }
      const op: SlidesDiffOp = {
        kind: 'elements-reorder',
        slideId: cmd.slideId,
        beforeOrder,
        afterOrder: [...cmd.nextOrder],
      };
      const nextDeck = applyDiffOp(deck, op, 'redo');
      return {
        deck: nextDeck,
        entry: mkEntry(cmd.label ?? 'Reorder layers', op, selectionBefore),
      };
    }

    case 'groupElements': {
      const slide = deck.slides.find((s) => s.id === cmd.slideId);
      if (!slide || cmd.elementIds.length < 2) return {deck, entry: null};
      const idSet = new Set(cmd.elementIds);
      const originals: Array<{index: number; element: SlideElement}> = [];
      slide.elements.forEach((el, index) => {
        if (idSet.has(el.id) && !el.locked) originals.push({index, element: el});
      });
      if (originals.length < 2) return {deck, entry: null};
      const groupId = cmd.groupId ?? createSlideUid('grp');
      const group = computeGroupFromElements(
        originals.map((o) => o.element),
        groupId,
      );
      // Insert group at highest selected element's visual position
      const highestIndex = originals[originals.length - 1].index - (originals.length - 1);
      const op: SlidesDiffOp = {
        kind: 'elements-group',
        slideId: cmd.slideId,
        group,
        groupInsertIndex: Math.max(0, highestIndex),
        originals,
      };
      const nextDeck = applyDiffOp(deck, op, 'redo');
      const nextSelection = [group.id];
      return {
        deck: nextDeck,
        entry: mkEntry(cmd.label ?? 'Group elements', op, nextSelection),
        nextSelection,
      };
    }

    case 'ungroupElements': {
      const slide = deck.slides.find((s) => s.id === cmd.slideId);
      if (!slide) return {deck, entry: null};
      const groupIndex = slide.elements.findIndex(
        (e): e is GroupElement => e.id === cmd.groupId && e.type === 'group',
      );
      if (groupIndex < 0) return {deck, entry: null};
      const group = slide.elements[groupIndex] as GroupElement;
      if (group.locked) return {deck, entry: null};
      const projectedChildren = projectGroupChildrenToSlide(group);
      const op: SlidesDiffOp = {
        kind: 'elements-ungroup',
        slideId: cmd.slideId,
        group,
        groupIndex,
        projectedChildren,
      };
      const nextDeck = applyDiffOp(deck, op, 'redo');
      const nextSelection = projectedChildren.map((c) => c.id);
      return {
        deck: nextDeck,
        entry: mkEntry(cmd.label ?? 'Ungroup elements', op, nextSelection),
        nextSelection,
      };
    }

    case 'addSlides': {
      if (cmd.slides.length === 0) return {deck, entry: null};
      let nextAssets = deck.assets ?? {};
      const cleanSlides = cmd.slides.map((s) => ({
        ...s,
        elements: s.elements.map((el) => {
          const ext = externalizeElementAssets(el, nextAssets);
          nextAssets = ext.assets;
          return ext.element;
        }),
      }));
      const baseIndex =
        cmd.insertIndex !== undefined
          ? Math.max(0, Math.min(deck.slides.length, cmd.insertIndex))
          : deck.slides.length;
      const items = cleanSlides.map((slide, offset) => ({index: baseIndex + offset, slide}));
      const afterActiveSlideId = cmd.activateSlideId ?? cleanSlides[0].id;
      const op: SlidesDiffOp = {
        kind: 'slides-add',
        items,
        beforeActiveSlideId: deck.activeSlideId,
        afterActiveSlideId,
      };
      const deckWithAssets = nextAssets !== deck.assets ? {...deck, assets: nextAssets} : deck;
      const nextDeck = applyDiffOp(deckWithAssets, op, 'redo');
      return {
        deck: nextDeck,
        entry: mkEntry(cmd.label ?? 'Add slide', op, []),
        nextSelection: [],
      };
    }

    case 'deleteSlides': {
      if (deck.slides.length <= 1 || cmd.slideIds.length === 0) return {deck, entry: null};
      const idSet = new Set(cmd.slideIds);
      // Never delete every slide; keep at least 1
      const remaining = deck.slides.filter((s) => !idSet.has(s.id));
      if (remaining.length === 0) {
        idSet.delete(deck.slides[0].id);
      }
      const items: Array<{index: number; slide: SlideItem}> = [];
      deck.slides.forEach((slide, index) => {
        if (idSet.has(slide.id)) items.push({index, slide});
      });
      if (items.length === 0) return {deck, entry: null};
      const finalRemaining = deck.slides.filter((s) => !idSet.has(s.id));
      const afterActiveSlideId = finalRemaining.some((s) => s.id === deck.activeSlideId)
        ? deck.activeSlideId
        : finalRemaining[Math.min(items[0].index, finalRemaining.length - 1)].id;
      const op: SlidesDiffOp = {
        kind: 'slides-remove',
        items,
        beforeActiveSlideId: deck.activeSlideId,
        afterActiveSlideId,
      };
      const nextDeck = applyDiffOp(deck, op, 'redo');
      return {
        deck: nextDeck,
        entry: mkEntry(cmd.label ?? 'Delete slide', op, []),
        nextSelection: [],
      };
    }

    case 'duplicateSlides': {
      if (cmd.slideIds.length === 0) return {deck, entry: null};
      const idSet = new Set(cmd.slideIds);
      const matched = deck.slides
        .map((slide, index) => ({slide, index}))
        .filter((x) => idSet.has(x.slide.id));
      if (matched.length === 0) return {deck, entry: null};
      const insertAt = matched[matched.length - 1].index + 1;
      const duplicates = matched.map((m) => duplicateSlideItem(m.slide));
      const items = duplicates.map((slide, offset) => ({index: insertAt + offset, slide}));
      const op: SlidesDiffOp = {
        kind: 'slides-add',
        items,
        beforeActiveSlideId: deck.activeSlideId,
        afterActiveSlideId: duplicates[0].id,
      };
      const nextDeck = applyDiffOp(deck, op, 'redo');
      return {
        deck: nextDeck,
        entry: mkEntry(cmd.label ?? 'Duplicate slide', op, []),
        nextSelection: [],
      };
    }

    case 'moveSlides': {
      if (cmd.slideIds.length === 0 || deck.slides.length <= 1) return {deck, entry: null};
      const beforeOrder = deck.slides.map((s) => s.id);
      const idSet = new Set(cmd.slideIds);
      const moving = beforeOrder.filter((id) => idSet.has(id));
      if (moving.length === 0) return {deck, entry: null};
      const staying = beforeOrder.filter((id) => !idSet.has(id));
      const clampedTarget = Math.max(0, Math.min(staying.length, cmd.targetIndex));
      const afterOrder = [
        ...staying.slice(0, clampedTarget),
        ...moving,
        ...staying.slice(clampedTarget),
      ];
      if (beforeOrder.every((id, i) => id === afterOrder[i])) return {deck, entry: null};
      const op: SlidesDiffOp = {kind: 'slides-reorder', beforeOrder, afterOrder};
      const nextDeck = applyDiffOp(deck, op, 'redo');
      return {
        deck: nextDeck,
        entry: mkEntry(cmd.label ?? 'Reorder slides', op, selectionBefore),
      };
    }

    case 'updateSlide': {
      const slide = deck.slides.find((s) => s.id === cmd.slideId);
      if (!slide) return {deck, entry: null};
      const slideRec = slide as unknown as Record<string, unknown>;
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      let nextAssets = deck.assets ?? {};
      const patchCopy: Record<string, unknown> = {...cmd.patch};

      // Externalize backgroundImage data URLs into deck.assets so undo history stays lean
      const bgImg = patchCopy.backgroundImage as
        | {src?: string; assetId?: string; fit?: 'cover' | 'contain'; opacity?: number}
        | undefined;
      if (bgImg && typeof bgImg.src === 'string' && bgImg.src.startsWith('data:image/')) {
        const reg = registerDeckAsset(nextAssets, bgImg.src);
        nextAssets = reg.assets;
        patchCopy.backgroundImage = {
          ...bgImg,
          assetId: reg.assetId,
          src: '',
        };
      }

      let hasDiff = false;
      for (const [k, v] of Object.entries(patchCopy)) {
        if (slideRec[k] !== v) {
          before[k] = slideRec[k];
          after[k] = v;
          hasDiff = true;
        }
      }
      if (!hasDiff) return {deck, entry: null};
      const op: SlidesDiffOp = {kind: 'slide-patch', slideId: cmd.slideId, before, after};
      const deckWithAssets = nextAssets !== deck.assets ? {...deck, assets: nextAssets} : deck;
      const nextDeck = applyDiffOp(deckWithAssets, op, 'redo');
      return {
        deck: nextDeck,
        entry: mkEntry(cmd.label ?? 'Update slide', op, selectionBefore, cmd.coalesceKey),
      };
    }

    case 'updateMaster': {
      const before: Partial<SlideMasterSettings> = {};
      const after: Partial<SlideMasterSettings> = {};
      let hasDiff = false;
      for (const key of Object.keys(cmd.patch) as Array<keyof SlideMasterSettings>) {
        const val = cmd.patch[key];
        if (val !== undefined && deck.master[key] !== val) {
          (before as Record<string, unknown>)[key] = deck.master[key];
          (after as Record<string, unknown>)[key] = val;
          hasDiff = true;
        }
      }
      if (!hasDiff) return {deck, entry: null};
      const op: SlidesDiffOp = {kind: 'master-patch', before, after};
      const nextDeck = applyDiffOp(deck, op, 'redo');
      return {deck: nextDeck, entry: mkEntry(cmd.label ?? 'Update master', op, selectionBefore)};
    }

    case 'setTheme': {
      const op: SlidesDiffOp = {
        kind: 'deck-slides-replace',
        beforeSlides: deck.slides,
        afterSlides: cmd.nextDeckSlides,
        beforeActiveSlideId: deck.activeSlideId,
        afterActiveSlideId: deck.activeSlideId,
        beforeThemeId: deck.themeId,
        afterThemeId: cmd.themeId,
        beforeMaster: deck.master,
        afterMaster: deck.master,
        beforeSections: deck.sections,
        afterSections: deck.sections,
      };
      const nextDeck = applyDiffOp(deck, op, 'redo');
      return {deck: nextDeck, entry: mkEntry(cmd.label ?? 'Apply theme', op, selectionBefore)};
    }

    case 'setAspectRatio': {
      if (deck.aspectRatio === cmd.aspectRatio) return {deck, entry: null};
      const op: SlidesDiffOp = {
        kind: 'aspect-ratio',
        before: deck.aspectRatio,
        after: cmd.aspectRatio,
      };
      const nextDeck = applyDiffOp(deck, op, 'redo');
      return {deck: nextDeck, entry: mkEntry(cmd.label ?? 'Change slide size', op, selectionBefore)};
    }

    case 'updateSections': {
      const beforeSlideSections: Record<string, string | undefined> = {};
      const afterSlideSections: Record<string, string | undefined> = {};
      const validIds = new Set(cmd.sections.map((s) => s.id));
      for (const s of deck.slides) {
        const nextSecId =
          cmd.slideSectionMap && s.id in cmd.slideSectionMap
            ? cmd.slideSectionMap[s.id]
            : s.sectionId && validIds.has(s.sectionId)
              ? s.sectionId
              : undefined;
        if (s.sectionId !== nextSecId) {
          beforeSlideSections[s.id] = s.sectionId;
          afterSlideSections[s.id] = nextSecId;
        }
      }
      const op: SlidesDiffOp = {
        kind: 'sections',
        beforeSections: deck.sections,
        afterSections: cmd.sections,
        beforeSlideSections,
        afterSlideSections,
      };
      const nextDeck = applyDiffOp(deck, op, 'redo');
      return {deck: nextDeck, entry: mkEntry(cmd.label ?? 'Update sections', op, selectionBefore)};
    }

    case 'replaceSlides': {
      if (cmd.slides.length === 0) return {deck, entry: null};
      let nextAssets = deck.assets ?? {};
      const cleanSlides = cmd.slides.map((s) => ({
        ...s,
        elements: s.elements.map((el) => {
          const ext = externalizeElementAssets(el, nextAssets);
          nextAssets = ext.assets;
          return ext.element;
        }),
      }));
      const afterActiveSlideId = cmd.activeSlideId ?? cleanSlides[0].id;
      const op: SlidesDiffOp = {
        kind: 'deck-slides-replace',
        beforeSlides: deck.slides,
        afterSlides: cleanSlides,
        beforeActiveSlideId: deck.activeSlideId,
        afterActiveSlideId,
        beforeThemeId: deck.themeId,
        afterThemeId: cmd.themeId ?? deck.themeId,
        beforeMaster: deck.master,
        afterMaster: cmd.master ?? deck.master,
        beforeSections: deck.sections,
        afterSections: cmd.sections !== undefined ? cmd.sections : deck.sections,
      };
      const deckWithAssets = nextAssets !== deck.assets ? {...deck, assets: nextAssets} : deck;
      const nextDeck = applyDiffOp(deckWithAssets, op, 'redo');
      return {
        deck: nextDeck,
        entry: mkEntry(cmd.label ?? 'Replace slides', op, []),
        nextSelection: [],
      };
    }
  }
}

export function undoSlidesHistoryEntry(
  deck: PresentationDeck,
  entry: SlidesHistoryEntry,
): {deck: PresentationDeck; selection?: string[]} {
  return {
    deck: applyDiffOp(deck, entry.op, 'undo'),
    selection: entry.selectionBefore,
  };
}

export function redoSlidesHistoryEntry(
  deck: PresentationDeck,
  entry: SlidesHistoryEntry,
): {deck: PresentationDeck; selection?: string[]} {
  return {
    deck: applyDiffOp(deck, entry.op, 'redo'),
    selection: entry.selectionAfter,
  };
}

export function canCoalesceHistoryEntries(
  prev: SlidesHistoryEntry,
  next: SlidesHistoryEntry,
  windowMs = SLIDES_COALESCE_WINDOW_MS,
): boolean {
  if (!prev.coalesceKey || !next.coalesceKey) return false;
  if (prev.coalesceKey !== next.coalesceKey) return false;
  if (next.timestamp - prev.timestamp > windowMs) return false;
  if (prev.op.kind !== next.op.kind) return false;
  if (prev.op.kind === 'elements-patch' && next.op.kind === 'elements-patch') {
    return prev.op.slideId === next.op.slideId;
  }
  if (prev.op.kind === 'slide-patch' && next.op.kind === 'slide-patch') {
    return prev.op.slideId === next.op.slideId;
  }
  return false;
}

export function coalesceHistoryEntries(
  prev: SlidesHistoryEntry,
  next: SlidesHistoryEntry,
): SlidesHistoryEntry {
  if (prev.op.kind === 'elements-patch' && next.op.kind === 'elements-patch') {
    const mergedMap = new Map<
      string,
      {id: string; before: Record<string, unknown>; after: Record<string, unknown>}
    >();
    for (const p of prev.op.patches) {
      mergedMap.set(p.id, {id: p.id, before: {...p.before}, after: {...p.after}});
    }
    for (const p of next.op.patches) {
      const existing = mergedMap.get(p.id);
      if (!existing) {
        mergedMap.set(p.id, {id: p.id, before: {...p.before}, after: {...p.after}});
      } else {
        for (const [k, v] of Object.entries(p.before)) {
          if (!(k in existing.before)) {
            existing.before[k] = v;
          }
        }
        for (const [k, v] of Object.entries(p.after)) {
          existing.after[k] = v;
        }
      }
    }
    return {
      ...prev,
      timestamp: next.timestamp,
      selectionAfter: next.selectionAfter,
      op: {
        kind: 'elements-patch',
        slideId: prev.op.slideId,
        patches: Array.from(mergedMap.values()),
      },
    };
  }

  if (prev.op.kind === 'slide-patch' && next.op.kind === 'slide-patch') {
    const before = {...prev.op.before};
    for (const [k, v] of Object.entries(next.op.before)) {
      if (!(k in before)) before[k] = v;
    }
    const after = {...prev.op.after, ...next.op.after};
    return {
      ...prev,
      timestamp: next.timestamp,
      selectionAfter: next.selectionAfter,
      op: {
        kind: 'slide-patch',
        slideId: prev.op.slideId,
        before,
        after,
      },
    };
  }

  return next;
}
