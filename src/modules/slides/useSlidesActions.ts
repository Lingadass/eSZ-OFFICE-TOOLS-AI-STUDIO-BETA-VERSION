import {useCallback, useEffect, type MutableRefObject, type RefObject} from 'react';
import {useWorkspaceStore} from '../../core/workspace/useWorkspaceStore';
import {processImageFileForSlide} from './slidesClipboard';
import {
  REPLAY_SLIDES_COACH_EVENT,
  consumePendingSlidesCommand,
  subscribeSlidesCommand,
  type SlidesCommandId,
} from './slidesCommandBus';
import type {SlidesConfirmSpec} from './SlidesDialogs';
import {
  alignElements,
  buildFormatStylePatch,
  distributeElements,
  extractFormatStyle,
  matchElementSize,
  reorderElementIds,
  type AlignKind,
  type AlignRelativeTo,
  type DistributeAxis,
  type LayerDirection,
  type MatchSizeMode,
} from './slidesGeometry';
import {
  cloneSlideElementWithNewIds,
  createDeckFromTemplate,
  createNewElement,
  createSlideFromLayout,
  createSlideUid,
  getSlideTheme,
  parseOutlineToSlides,
} from './slidesPure';
import {
  applyRunStyleToRange,
  changeParagraphIndentLevel,
  clearRunFormatting,
  ensureTextParagraphs,
  getParagraphIndicesForRange,
  getTotalTextLength,
  paragraphsToPlainText,
  replaceAllDeckMatches,
  replaceSingleDeckMatch,
  transformRichTextCase,
  updateParagraphProps,
  type DeckSearchOptions,
  type DeckTextMatch,
  type RunStylePatch,
} from './slidesRichText';
import {replaceDeckFont} from './slidesFonts';
import {getSlideDimensions} from './slidesTextFit';
import type {
  RichTextSelectionRange,
  ShapeKind,
  SlideDialogKind,
  SlideElement,
  SlideItem,
  SlideLayoutKind,
  SlideTheme,
  TextElement,
} from './slidesTypes';
import {useSlidesStore} from './useSlidesStore';

export interface UseSlidesActionsParams {
  fileId: string;
  fileName: string;
  modeRef: MutableRefObject<'view' | 'edit'>;
  activeSlide: SlideItem;
  activeSlideIndex: number;
  activeTheme: SlideTheme;
  primarySelected: SlideElement | null;
  replaceImageInputRef: RefObject<HTMLInputElement | null>;
  replaceImageTargetRef: MutableRefObject<string | null>;
  onEnterEdit: () => void;
  persistDeck: (silent?: boolean) => Promise<boolean>;
  setOpenDialog: (dlg: SlideDialogKind) => void;
  setConfirmSpec: (spec: SlidesConfirmSpec | null) => void;
  setPresenting: (state: {open: boolean; startIndex: number}) => void;
}

export function useSlidesActions({
  fileId,
  fileName,
  modeRef,
  activeSlide,
  activeSlideIndex,
  activeTheme,
  primarySelected,
  replaceImageInputRef,
  replaceImageTargetRef,
  onEnterEdit,
  persistDeck,
  setOpenDialog,
  setConfirmSpec,
  setPresenting,
}: UseSlidesActionsParams) {
  const {pushToast} = useWorkspaceStore();

  const getLiveDoc = useCallback(() => useSlidesStore.getState().docs[fileId], [fileId]);
  const getLiveSlide = useCallback(() => {
    const d = getLiveDoc();
    if (!d) return null;
    return d.deck.slides.find((s) => s.id === d.deck.activeSlideId) ?? d.deck.slides[0] ?? null;
  }, [getLiveDoc]);

  const handleUpdateElements = useCallback(
    (patches: Array<{id: string; patch: Partial<SlideElement>}>, opts?: {coalesceKey?: string}) => {
      if (modeRef.current !== 'edit' || patches.length === 0) return;
      const slide = getLiveSlide();
      if (!slide) return;
      useSlidesStore.getState().dispatch(fileId, {
        type: 'updateElements',
        slideId: slide.id,
        patches,
        coalesceKey: opts?.coalesceKey,
      });
    },
    [fileId, getLiveSlide, modeRef],
  );

  const handleUpdateSingleElement = useCallback(
    (id: string, patch: Partial<SlideElement>) => {
      const slide = getLiveSlide();
      const target = slide?.elements.find((e) => e.id === id);
      let finalPatch = patch;
      if (target?.type === 'text' && target.paragraphs && !('paragraphs' in patch)) {
        const tp = patch as Partial<TextElement>;
        let nextParas = ensureTextParagraphs(target);
        let touched = false;
        const paraPatch: Record<string, unknown> = {};
        if ('align' in tp) paraPatch.align = tp.align;
        if ('listStyle' in tp) paraPatch.listStyle = tp.listStyle;
        if ('customBullet' in tp) paraPatch.customBullet = tp.customBullet;
        if ('dir' in tp) paraPatch.dir = tp.dir;
        if ('spaceBefore' in tp) paraPatch.spaceBefore = tp.spaceBefore;
        if ('spaceAfter' in tp) paraPatch.spaceAfter = tp.spaceAfter;
        if (Object.keys(paraPatch).length > 0) {
          nextParas = updateParagraphProps(
            nextParas,
            nextParas.map((_, i) => i),
            paraPatch,
          );
          touched = true;
        }
        const runPatch: RunStylePatch = {};
        if ('fontFamily' in tp) runPatch.fontFamily = tp.fontFamily;
        if ('fontSize' in tp) runPatch.fontSize = tp.fontSize;
        if ('bold' in tp) runPatch.bold = tp.bold;
        if ('italic' in tp) runPatch.italic = tp.italic;
        if ('underline' in tp) runPatch.underline = tp.underline;
        if ('strikethrough' in tp) runPatch.strike = tp.strikethrough;
        if ('color' in tp) runPatch.color = tp.color;
        if ('highlight' in tp) runPatch.highlight = tp.highlight;
        if ('superscript' in tp) runPatch.superscript = tp.superscript;
        if ('subscript' in tp) runPatch.subscript = tp.subscript;
        if ('letterSpacing' in tp) runPatch.letterSpacing = tp.letterSpacing;
        if (Object.keys(runPatch).length > 0) {
          const totalLen = getTotalTextLength(nextParas);
          nextParas = applyRunStyleToRange(nextParas, 0, totalLen, runPatch);
          touched = true;
        }
        if (touched) {
          finalPatch = {
            ...patch,
            paragraphs: nextParas,
            text: paragraphsToPlainText(nextParas),
          } as Partial<SlideElement>;
        }
      }
      handleUpdateElements([{id, patch: finalPatch}], {coalesceKey: `prop:${id}`});
    },
    [getLiveSlide, handleUpdateElements],
  );

  const handleFormatTextRange = useCallback(
    (elementId: string, range: RichTextSelectionRange | null, patch: RunStylePatch) => {
      const slide = getLiveSlide();
      const target = slide?.elements.find((e) => e.id === elementId);
      if (!target || target.type !== 'text' || target.locked) return;
      const paras = ensureTextParagraphs(target);
      const totalLen = getTotalTextLength(paras);
      const hasRange = Boolean(range && range.start !== range.end);
      const start = hasRange && range ? Math.min(range.start, range.end) : 0;
      const end = hasRange && range ? Math.max(range.start, range.end) : totalLen;
      const nextParas = applyRunStyleToRange(paras, start, end, patch);
      const nextPatch: Partial<TextElement> = {
        paragraphs: nextParas,
        text: paragraphsToPlainText(nextParas),
      };
      if (!hasRange) {
        if ('fontFamily' in patch && patch.fontFamily) nextPatch.fontFamily = patch.fontFamily;
        if ('fontSize' in patch && typeof patch.fontSize === 'number') {
          nextPatch.fontSize = patch.fontSize;
        }
        if ('bold' in patch) nextPatch.bold = patch.bold;
        if ('italic' in patch) nextPatch.italic = patch.italic;
        if ('underline' in patch) nextPatch.underline = patch.underline;
        if ('strike' in patch) nextPatch.strikethrough = patch.strike;
        if ('color' in patch && patch.color) nextPatch.color = patch.color;
        if ('highlight' in patch) nextPatch.highlight = patch.highlight;
        if ('superscript' in patch) nextPatch.superscript = patch.superscript;
        if ('subscript' in patch) nextPatch.subscript = patch.subscript;
        if ('letterSpacing' in patch) nextPatch.letterSpacing = patch.letterSpacing;
        if ('link' in patch) nextPatch.link = patch.link;
      }
      handleUpdateElements([{id: elementId, patch: nextPatch}], {coalesceKey: `rt:${elementId}`});
    },
    [getLiveSlide, handleUpdateElements],
  );

  const handleClearTextFormatting = useCallback(
    (elementId: string, range: RichTextSelectionRange | null) => {
      const slide = getLiveSlide();
      const target = slide?.elements.find((e) => e.id === elementId);
      if (!target || target.type !== 'text' || target.locked) return;
      const paras = ensureTextParagraphs(target);
      const totalLen = getTotalTextLength(paras);
      const hasRange = Boolean(range && range.start !== range.end);
      const start = hasRange && range ? Math.min(range.start, range.end) : 0;
      const end = hasRange && range ? Math.max(range.start, range.end) : totalLen;
      const nextParas = clearRunFormatting(paras, start, end);
      const nextPatch: Partial<TextElement> = {
        paragraphs: nextParas,
        text: paragraphsToPlainText(nextParas),
      };
      if (!hasRange) {
        nextPatch.bold = false;
        nextPatch.italic = false;
        nextPatch.underline = false;
        nextPatch.strikethrough = false;
        nextPatch.highlight = undefined;
        nextPatch.superscript = false;
        nextPatch.subscript = false;
        nextPatch.letterSpacing = 0;
        nextPatch.textTransform = 'none';
      }
      handleUpdateElements([{id: elementId, patch: nextPatch}]);
    },
    [getLiveSlide, handleUpdateElements],
  );

  const handleTransformTextCase = useCallback(
    (elementId: string, range: RichTextSelectionRange | null, mode: 'upper' | 'lower' | 'title') => {
      const slide = getLiveSlide();
      const target = slide?.elements.find((e) => e.id === elementId);
      if (!target || target.type !== 'text' || target.locked) return;
      const paras = ensureTextParagraphs(target);
      const totalLen = getTotalTextLength(paras);
      const hasRange = Boolean(range && range.start !== range.end);
      const start = hasRange && range ? Math.min(range.start, range.end) : 0;
      const end = hasRange && range ? Math.max(range.start, range.end) : totalLen;
      const nextParas = transformRichTextCase(paras, start, end, mode);
      handleUpdateElements([
        {
          id: elementId,
          patch: {
            paragraphs: nextParas,
            text: paragraphsToPlainText(nextParas),
          } as Partial<SlideElement>,
        },
      ]);
    },
    [getLiveSlide, handleUpdateElements],
  );

  const handleChangeTextIndent = useCallback(
    (elementId: string, range: RichTextSelectionRange | null, delta: number) => {
      const slide = getLiveSlide();
      const target = slide?.elements.find((e) => e.id === elementId);
      if (!target || target.type !== 'text' || target.locked) return;
      const paras = ensureTextParagraphs(target);
      const paraIndices = range
        ? getParagraphIndicesForRange(paras, range.start, range.end)
        : paras.map((_, idx) => idx);
      const nextParas = changeParagraphIndentLevel(paras, paraIndices, delta);
      handleUpdateElements([
        {
          id: elementId,
          patch: {
            paragraphs: nextParas,
            text: paragraphsToPlainText(nextParas),
          } as Partial<SlideElement>,
        },
      ]);
    },
    [getLiveSlide, handleUpdateElements],
  );

  const handleSelectDeckMatch = useCallback(
    (match: DeckTextMatch) => {
      const store = useSlidesStore.getState();
      store.setActiveSlide(fileId, match.slideId);
      store.setSelection(fileId, [match.elementId]);
    },
    [fileId],
  );

  const handleReplaceDeckMatch = useCallback(
    (match: DeckTextMatch, replacement: string) => {
      const d = getLiveDoc();
      if (!d || modeRef.current !== 'edit') return;
      const nextSlides = replaceSingleDeckMatch(d.deck.slides, match, replacement);
      useSlidesStore.getState().dispatch(fileId, {
        type: 'replaceSlides',
        slides: nextSlides,
        activeSlideId: match.slideId,
        label: 'Replace text',
      });
      useSlidesStore.getState().setSelection(fileId, [match.elementId]);
    },
    [fileId, getLiveDoc, modeRef],
  );

  const handleReplaceAllDeckMatches = useCallback(
    (query: string, replacement: string, opts: DeckSearchOptions): number => {
      const d = getLiveDoc();
      if (!d || modeRef.current !== 'edit') return 0;
      const {slides: nextSlides, replacedCount} = replaceAllDeckMatches(
        d.deck,
        query,
        replacement,
        opts,
      );
      if (replacedCount > 0) {
        useSlidesStore.getState().dispatch(fileId, {
          type: 'replaceSlides',
          slides: nextSlides,
          activeSlideId: d.deck.activeSlideId,
          label: `Replace ${replacedCount} text match${replacedCount === 1 ? '' : 'es'}`,
        });
        pushToast(
          `Replaced ${replacedCount} occurrence${replacedCount === 1 ? '' : 's'}`,
          'success',
        );
      }
      return replacedCount;
    },
    [fileId, getLiveDoc, modeRef, pushToast],
  );

  const handleReplaceDeckFont = useCallback(
    (fromFont: string, toFont: string): number => {
      const d = getLiveDoc();
      if (!d || modeRef.current !== 'edit') return 0;
      const {slides: nextSlides, updatedCount} = replaceDeckFont(d.deck.slides, fromFont, toFont);
      if (updatedCount > 0) {
        useSlidesStore.getState().dispatch(fileId, {
          type: 'replaceSlides',
          slides: nextSlides,
          activeSlideId: d.deck.activeSlideId,
          label: `Replace font ${fromFont} → ${toFont}`,
        });
        pushToast(
          `Replaced "${fromFont}" with "${toFont}" (${updatedCount} updated)`,
          'success',
        );
      }
      return updatedCount;
    },
    [fileId, getLiveDoc, modeRef, pushToast],
  );

  const handleAppendElement = useCallback(
    (el: SlideElement) => {
      if (modeRef.current !== 'edit') return;
      const slide = getLiveSlide();
      if (!slide) return;
      useSlidesStore.getState().dispatch(fileId, {
        type: 'addElements',
        slideId: slide.id,
        elements: [el],
      });
      useSlidesStore.getState().setSelection(fileId, [el.id]);
    },
    [fileId, getLiveSlide, modeRef],
  );

  const handleAddText = useCallback(() => {
    handleAppendElement(createNewElement('text', activeTheme));
  }, [activeTheme, handleAppendElement]);

  const handleAddShape = useCallback(
    (kind: ShapeKind) => {
      handleAppendElement(createNewElement('shape', activeTheme, {shapeKind: kind}));
    },
    [activeTheme, handleAppendElement],
  );

  const handleInsertImageFile = useCallback(
    async (file: File, replaceElementId?: string | null) => {
      if (modeRef.current !== 'edit') return;
      try {
        const processed = await processImageFileForSlide(file);
        if (processed.notice) pushToast(processed.notice, 'info');
        const assetId = useSlidesStore.getState().registerAsset(fileId, processed.dataUrl);
        if (replaceElementId) {
          handleUpdateSingleElement(replaceElementId, {
            src: '',
            assetId: assetId ?? undefined,
            alt: file.name || 'Slide image',
          } as Partial<SlideElement>);
          pushToast('Replaced slide image', 'success');
          return;
        }
        const el = createNewElement('image', activeTheme, {
          imageSrc: assetId ? '' : processed.dataUrl,
          imageAlt: file.name || 'Slide image',
        });
        if (el.type === 'image') {
          el.width = processed.width;
          el.height = processed.height;
          if (assetId) el.assetId = assetId;
        }
        handleAppendElement(el);
        pushToast(`Inserted ${file.name}`, 'success');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Could not insert image.', 'error');
      }
    },
    [activeTheme, fileId, handleAppendElement, handleUpdateSingleElement, modeRef, pushToast],
  );

  const handleDuplicateSelectedElements = useCallback(() => {
    const d = getLiveDoc();
    const slide = getLiveSlide();
    if (!d || !slide || d.selection.length === 0) return;
    const clones = slide.elements
      .filter((el) => d.selection.includes(el.id))
      .map((el) => {
        const c = cloneSlideElementWithNewIds(el);
        return {...c, x: Math.round(c.x + 24), y: Math.round(c.y + 24)};
      });
    if (clones.length === 0) return;
    useSlidesStore.getState().dispatch(fileId, {
      type: 'addElements',
      slideId: slide.id,
      elements: clones,
      label: 'Duplicate selection',
    });
    useSlidesStore.getState().setSelection(
      fileId,
      clones.map((c) => c.id),
    );
  }, [fileId, getLiveDoc, getLiveSlide]);

  const handleDeleteElements = useCallback(
    (ids?: string[]) => {
      const d = getLiveDoc();
      const slide = getLiveSlide();
      if (!d || !slide) return;
      const targetIds = ids ?? d.selection;
      const unlocked = slide.elements
        .filter((el) => targetIds.includes(el.id) && !el.locked)
        .map((el) => el.id);
      if (unlocked.length === 0) return;
      useSlidesStore.getState().dispatch(fileId, {
        type: 'deleteElements',
        slideId: slide.id,
        elementIds: unlocked,
      });
    },
    [fileId, getLiveDoc, getLiveSlide],
  );

  const handleLayerAction = useCallback(
    (dir: LayerDirection) => {
      const d = getLiveDoc();
      const slide = getLiveSlide();
      if (!d || !slide || d.selection.length === 0) return;
      const currentOrder = slide.elements.map((e) => e.id);
      const nextOrder = reorderElementIds(currentOrder, d.selection, dir);
      useSlidesStore.getState().dispatch(fileId, {
        type: 'reorderElements',
        slideId: slide.id,
        nextOrder,
      });
    },
    [fileId, getLiveDoc, getLiveSlide],
  );

  const handleAlignElements = useCallback(
    (align: AlignKind, relativeTo: AlignRelativeTo = 'selection') => {
      const d = getLiveDoc();
      const slide = getLiveSlide();
      if (!d || !slide || d.selection.length === 0) return;
      const els = slide.elements.filter((el) => d.selection.includes(el.id));
      const dims = getSlideDimensions(d.deck.aspectRatio);
      const modeOpt: AlignRelativeTo = els.length > 1 ? relativeTo : 'slide';
      const patches = alignElements(els, align, modeOpt, dims.width, dims.height);
      if (patches.length > 0) {
        useSlidesStore.getState().dispatch(fileId, {
          type: 'updateElements',
          slideId: slide.id,
          patches,
          label: `Align ${align}`,
        });
      }
    },
    [fileId, getLiveDoc, getLiveSlide],
  );

  const handleDistributeElements = useCallback(
    (axis: DistributeAxis) => {
      const d = getLiveDoc();
      const slide = getLiveSlide();
      if (!d || !slide || d.selection.length < 3) return;
      const els = slide.elements.filter((el) => d.selection.includes(el.id));
      const patches = distributeElements(els, axis);
      if (patches.length > 0) {
        useSlidesStore.getState().dispatch(fileId, {
          type: 'updateElements',
          slideId: slide.id,
          patches,
          label: `Distribute ${axis}`,
        });
      }
    },
    [fileId, getLiveDoc, getLiveSlide],
  );

  const handleMatchElementSize = useCallback(
    (sizeMode: MatchSizeMode) => {
      const d = getLiveDoc();
      const slide = getLiveSlide();
      if (!d || !slide || d.selection.length < 2) return;
      const els = d.selection
        .map((id) => slide.elements.find((el) => el.id === id))
        .filter((el): el is SlideElement => Boolean(el));
      const patches = matchElementSize(els, sizeMode);
      if (patches.length > 0) {
        useSlidesStore.getState().dispatch(fileId, {
          type: 'updateElements',
          slideId: slide.id,
          patches,
          label: `Match ${sizeMode}`,
        });
      }
    },
    [fileId, getLiveDoc, getLiveSlide],
  );

  const handleGroupSelection = useCallback(() => {
    const d = getLiveDoc();
    const slide = getLiveSlide();
    if (!d || !slide || d.selection.length < 2) return;
    useSlidesStore.getState().dispatch(fileId, {
      type: 'groupElements',
      slideId: slide.id,
      elementIds: d.selection,
    });
  }, [fileId, getLiveDoc, getLiveSlide]);

  const handleUngroupSelection = useCallback(() => {
    const d = getLiveDoc();
    const slide = getLiveSlide();
    if (!d || !slide || d.selection.length !== 1) return;
    const target = slide.elements.find((el) => el.id === d.selection[0]);
    if (!target || target.type !== 'group') return;
    useSlidesStore.getState().dispatch(fileId, {
      type: 'ungroupElements',
      slideId: slide.id,
      groupId: target.id,
    });
  }, [fileId, getLiveDoc, getLiveSlide]);

  const handleToggleFormatPainter = useCallback(() => {
    const d = getLiveDoc();
    if (!d) return;
    if (d.formatPainterStyle) {
      useSlidesStore.getState().setFormatPainter(fileId, null);
      return;
    }
    const slide = getLiveSlide();
    const el = slide?.elements.find((item) => item.id === d.selection[0]);
    if (!el) return;
    const style = extractFormatStyle(el);
    if (!style) return;
    useSlidesStore.getState().setFormatPainter(fileId, style);
    pushToast('Format Painter active — click another object to apply style.', 'info');
  }, [fileId, getLiveDoc, getLiveSlide, pushToast]);

  const handleApplyFormatPainter = useCallback(
    (targetElementId: string) => {
      const d = getLiveDoc();
      const slide = getLiveSlide();
      if (!d?.formatPainterStyle || !slide) return;
      const target = slide.elements.find((el) => el.id === targetElementId);
      if (!target || target.locked) return;
      const patch = buildFormatStylePatch(target, d.formatPainterStyle);
      if (patch && Object.keys(patch).length > 0) {
        useSlidesStore.getState().dispatch(fileId, {
          type: 'updateElements',
          slideId: slide.id,
          patches: [{id: target.id, patch}],
          label: 'Apply copied formatting',
        });
      }
      useSlidesStore.getState().setFormatPainter(fileId, null);
    },
    [fileId, getLiveDoc, getLiveSlide],
  );

  // ── Slide-level Actions ────────────────────────────────────────────────
  const handleAddSlide = useCallback(
    (layout: SlideLayoutKind, afterSlideId?: string) => {
      const d = getLiveDoc();
      if (!d) return;
      const theme = getSlideTheme(d.deck.themeId);
      const newSlide = createSlideFromLayout(layout, theme);
      const anchorId = afterSlideId ?? d.deck.activeSlideId;
      const anchorIdx = d.deck.slides.findIndex((s) => s.id === anchorId);
      const anchorSlide = anchorIdx >= 0 ? d.deck.slides[anchorIdx] : undefined;
      if (anchorSlide?.sectionId) newSlide.sectionId = anchorSlide.sectionId;
      useSlidesStore.getState().dispatch(fileId, {
        type: 'addSlides',
        slides: [newSlide],
        insertIndex: anchorIdx >= 0 ? anchorIdx + 1 : d.deck.slides.length,
        activateSlideId: newSlide.id,
      });
    },
    [fileId, getLiveDoc],
  );

  const handleDuplicateSlides = useCallback(
    (slideIds: string[]) => {
      if (slideIds.length === 0) return;
      useSlidesStore.getState().dispatch(fileId, {type: 'duplicateSlides', slideIds});
    },
    [fileId],
  );

  const handleDeleteSlides = useCallback(
    (slideIds: string[]) => {
      const d = getLiveDoc();
      if (!d || d.deck.slides.length <= 1) return;
      const targets = d.deck.slides.filter((s) => slideIds.includes(s.id));
      if (targets.length === 0 || targets.length >= d.deck.slides.length) return;
      const heavySlide = targets.some((s) => s.elements.length > 3) || targets.length > 1;
      const perform = () => {
        useSlidesStore.getState().dispatch(fileId, {
          type: 'deleteSlides',
          slideIds: targets.map((s) => s.id),
        });
      };
      if (heavySlide) {
        setConfirmSpec({
          title: `Delete ${targets.length === 1 ? 'slide' : `${targets.length} slides`}?`,
          body:
            targets.length === 1
              ? `This slide contains ${targets[0].elements.length} objects. Are you sure you want to delete it?`
              : `You are about to remove ${targets.length} selected slides from this deck.`,
          confirmLabel: 'Delete',
          danger: true,
          onConfirm: perform,
        });
      } else {
        perform();
      }
    },
    [fileId, getLiveDoc, setConfirmSpec],
  );

  const handleToggleHideSlide = useCallback(
    (slideId: string) => {
      const d = getLiveDoc();
      const target = d?.deck.slides.find((s) => s.id === slideId);
      if (!target) return;
      useSlidesStore.getState().dispatch(fileId, {
        type: 'updateSlide',
        slideId,
        patch: {hidden: !target.hidden},
      });
    },
    [fileId, getLiveDoc],
  );

  const handleMoveSlides = useCallback(
    (slideIds: string[], targetIndex: number) => {
      useSlidesStore.getState().dispatch(fileId, {type: 'moveSlides', slideIds, targetIndex});
    },
    [fileId],
  );

  const handleAddSection = useCallback(
    (beforeSlideId: string) => {
      const d = getLiveDoc();
      if (!d) return;
      const existing = d.deck.sections ?? [];
      const newSec = {
        id: createSlideUid('sec'),
        name: `Section ${existing.length + 1}`,
        collapsed: false,
      };
      const startIdx = Math.max(
        0,
        d.deck.slides.findIndex((s) => s.id === beforeSlideId),
      );
      const slideSectionMap: Record<string, string | undefined> = {};
      for (let i = startIdx; i < d.deck.slides.length; i += 1) {
        const s = d.deck.slides[i];
        if (i > startIdx && s.sectionId && s.sectionId !== d.deck.slides[startIdx].sectionId) {
          break;
        }
        slideSectionMap[s.id] = newSec.id;
      }
      useSlidesStore.getState().dispatch(fileId, {
        type: 'updateSections',
        sections: [...existing, newSec],
        slideSectionMap,
        label: 'Add slide section',
      });
    },
    [fileId, getLiveDoc],
  );

  const handleRenameSection = useCallback(
    (sectionId: string, name: string) => {
      const d = getLiveDoc();
      if (!d) return;
      const next = (d.deck.sections ?? []).map((sec) =>
        sec.id === sectionId ? {...sec, name} : sec,
      );
      useSlidesStore.getState().dispatch(fileId, {
        type: 'updateSections',
        sections: next,
        label: 'Rename section',
      });
    },
    [fileId, getLiveDoc],
  );

  const handleToggleSectionCollapse = useCallback(
    (sectionId: string) => {
      const d = getLiveDoc();
      if (!d) return;
      const next = (d.deck.sections ?? []).map((sec) =>
        sec.id === sectionId ? {...sec, collapsed: !sec.collapsed} : sec,
      );
      useSlidesStore.getState().dispatch(fileId, {
        type: 'updateSections',
        sections: next,
        label: 'Toggle section',
      });
    },
    [fileId, getLiveDoc],
  );

  const handleDeleteSection = useCallback(
    (sectionId: string) => {
      const d = getLiveDoc();
      if (!d) return;
      const next = (d.deck.sections ?? []).filter((sec) => sec.id !== sectionId);
      const slideSectionMap: Record<string, string | undefined> = {};
      for (const s of d.deck.slides) {
        if (s.sectionId === sectionId) slideSectionMap[s.id] = undefined;
      }
      useSlidesStore.getState().dispatch(fileId, {
        type: 'updateSections',
        sections: next,
        slideSectionMap,
        label: 'Remove section',
      });
    },
    [fileId, getLiveDoc],
  );

  const handleApplyLayout = useCallback(
    (layout: SlideLayoutKind) => {
      const d = getLiveDoc();
      const slide = getLiveSlide();
      if (!d || !slide) return;
      const fresh = createSlideFromLayout(layout, getSlideTheme(d.deck.themeId));
      const nextSlides = d.deck.slides.map((s) =>
        s.id === slide.id ? {...fresh, id: s.id, notes: s.notes, sectionId: s.sectionId} : s,
      );
      useSlidesStore.getState().dispatch(fileId, {
        type: 'replaceSlides',
        slides: nextSlides,
        activeSlideId: slide.id,
        label: `Apply ${layout} layout`,
      });
    },
    [fileId, getLiveDoc, getLiveSlide],
  );

  const handleApplyTemplate = useCallback(
    (templateId: string) => {
      const applyNow = () => {
        const d = getLiveDoc();
        const tplDeck = createDeckFromTemplate(templateId, d?.deck.title ?? fileName);
        useSlidesStore.getState().dispatch(fileId, {
          type: 'replaceSlides',
          slides: tplDeck.slides,
          activeSlideId: tplDeck.activeSlideId,
          themeId: tplDeck.themeId,
          master: tplDeck.master,
          sections: [],
          label: 'Apply deck template',
        });
        pushToast('Applied presentation template', 'success');
      };
      const d = getLiveDoc();
      if (d && d.deck.slides.length > 1) {
        setConfirmSpec({
          title: 'Replace deck with template?',
          body: `This will replace all ${d.deck.slides.length} slides in "${d.deck.title}" with the chosen template.`,
          confirmLabel: 'Apply Template',
          onConfirm: applyNow,
        });
      } else {
        applyNow();
      }
    },
    [fileId, fileName, getLiveDoc, pushToast, setConfirmSpec],
  );

  const handleGenerateFromOutline = useCallback(
    (outlineText: string, replaceAll: boolean) => {
      const d = getLiveDoc();
      if (!d) return;
      const generated = parseOutlineToSlides(outlineText, d.deck.themeId);
      if (generated.length === 0) return;
      if (replaceAll) {
        useSlidesStore.getState().dispatch(fileId, {
          type: 'replaceSlides',
          slides: generated,
          activeSlideId: generated[0].id,
          label: 'Generate slides from outline',
        });
      } else {
        useSlidesStore.getState().dispatch(fileId, {
          type: 'addSlides',
          slides: generated,
          insertIndex: d.deck.slides.length,
          activateSlideId: generated[0].id,
          label: `Append ${generated.length} slides from outline`,
        });
      }
      pushToast(`Generated ${generated.length} slides from outline`, 'success');
    },
    [fileId, getLiveDoc, pushToast],
  );

  const goRelativeSlide = useCallback(
    (delta: number) => {
      const d = getLiveDoc();
      if (!d) return;
      const curIdx = Math.max(0, d.deck.slides.findIndex((s) => s.id === d.deck.activeSlideId));
      const nextIdx = Math.max(0, Math.min(d.deck.slides.length - 1, curIdx + delta));
      const nextSlide = d.deck.slides[nextIdx];
      if (nextSlide) useSlidesStore.getState().setActiveSlide(fileId, nextSlide.id);
    },
    [fileId, getLiveDoc],
  );

  // Ctrl+K Command Palette subscription
  const runSlidesCommand = useCallback(
    (cmdId: SlidesCommandId) => {
      const store = useSlidesStore.getState();
      const ensureEdit = () => {
        if (modeRef.current !== 'edit') onEnterEdit();
      };
      switch (cmdId) {
        case 'slides.enter-edit': onEnterEdit(); break;
        case 'slides.slide.new': ensureEdit(); handleAddSlide('title-content'); break;
        case 'slides.slide.duplicate': ensureEdit(); handleDuplicateSlides([activeSlide.id]); break;
        case 'slides.slide.toggle-hide': ensureEdit(); handleToggleHideSlide(activeSlide.id); break;
        case 'slides.slide.add-section': ensureEdit(); handleAddSection(activeSlide.id); break;
        case 'slides.view.normal': store.setViewMode(fileId, 'normal'); break;
        case 'slides.view.sorter': store.setViewMode(fileId, 'sorter'); break;
        case 'slides.view.outline': store.setViewMode(fileId, 'outline'); break;
        case 'slides.insert.text': ensureEdit(); handleAddText(); break;
        case 'slides.insert.rect': ensureEdit(); handleAddShape('rounded-rect'); break;
        case 'slides.insert.circle': ensureEdit(); handleAddShape('ellipse'); break;
        case 'slides.insert.arrow': ensureEdit(); handleAddShape('arrow-right'); break;
        case 'slides.insert.star': ensureEdit(); handleAddShape('star'); break;
        case 'slides.insert.callout': ensureEdit(); handleAddShape('callout'); break;
        case 'slides.insert.connector': ensureEdit(); handleAddShape('curved-line'); break;
        case 'slides.insert.image':
          ensureEdit();
          replaceImageTargetRef.current = null;
          replaceImageInputRef.current?.click();
          break;
        case 'slides.insert.table': ensureEdit(); setOpenDialog('table'); break;
        case 'slides.insert.chart': ensureEdit(); setOpenDialog('chart'); break;
        case 'slides.style.toggle-shadow':
          ensureEdit();
          if (primarySelected && !primarySelected.locked) {
            handleUpdateSingleElement(primarySelected.id, {
              shadow: primarySelected.shadow?.enabled
                ? undefined
                : {enabled: true, color: '#0F172A', blur: 14, offsetX: 0, offsetY: 6, opacity: 0.2},
            });
          }
          break;
        case 'slides.arrange.group': ensureEdit(); handleGroupSelection(); break;
        case 'slides.arrange.ungroup': ensureEdit(); handleUngroupSelection(); break;
        case 'slides.arrange.align-center': ensureEdit(); handleAlignElements('center'); break;
        case 'slides.arrange.align-middle': ensureEdit(); handleAlignElements('middle'); break;
        case 'slides.arrange.distribute-h': ensureEdit(); handleDistributeElements('horizontal'); break;
        case 'slides.arrange.distribute-v': ensureEdit(); handleDistributeElements('vertical'); break;
        case 'slides.arrange.bring-front': ensureEdit(); handleLayerAction('front'); break;
        case 'slides.arrange.send-back': ensureEdit(); handleLayerAction('back'); break;
        case 'slides.toggle.snap': store.toggleSnap(fileId); break;
        case 'slides.toggle.guides': store.toggleGuides(fileId); break;
        case 'slides.toggle.layers':
          ensureEdit();
          if (!store.docs[fileId]?.showInspector) store.toggleInspector(fileId);
          store.setInspectorTab(fileId, 'layers');
          break;
        case 'slides.edit.undo': store.undo(fileId); break;
        case 'slides.edit.redo': store.redo(fileId); break;
        case 'slides.edit.find-replace': ensureEdit(); setOpenDialog('find-replace'); break;
        case 'slides.edit.format-painter': ensureEdit(); handleToggleFormatPainter(); break;
        case 'slides.present.start': setPresenting({open: true, startIndex: 0}); break;
        case 'slides.present.current': setPresenting({open: true, startIndex: activeSlideIndex}); break;
        case 'slides.dialog.templates': ensureEdit(); setOpenDialog('templates'); break;
        case 'slides.dialog.outline': ensureEdit(); setOpenDialog('outline'); break;
        case 'slides.dialog.master': ensureEdit(); setOpenDialog('master'); break;
        case 'slides.dialog.fonts': ensureEdit(); setOpenDialog('fonts'); break;
        case 'slides.dialog.export': setOpenDialog('export'); break;
        case 'slides.action.save': void persistDeck(false); break;
        case 'slides.action.replay-coach':
          window.dispatchEvent(new CustomEvent(REPLAY_SLIDES_COACH_EVENT));
          break;
      }
    },
    [
      activeSlide.id,
      activeSlideIndex,
      fileId,
      handleAddSection,
      handleAddShape,
      handleAddSlide,
      handleAddText,
      handleAlignElements,
      handleDistributeElements,
      handleDuplicateSlides,
      handleGroupSelection,
      handleLayerAction,
      handleToggleFormatPainter,
      handleToggleHideSlide,
      handleUngroupSelection,
      handleUpdateSingleElement,
      modeRef,
      onEnterEdit,
      persistDeck,
      primarySelected,
      replaceImageInputRef,
      replaceImageTargetRef,
      setOpenDialog,
      setPresenting,
    ],
  );

  useEffect(() => {
    const pending = consumePendingSlidesCommand();
    if (pending) runSlidesCommand(pending);
    return subscribeSlidesCommand(runSlidesCommand);
  }, [runSlidesCommand]);

  return {
    handleUpdateElements,
    handleUpdateSingleElement,
    handleFormatTextRange,
    handleClearTextFormatting,
    handleTransformTextCase,
    handleChangeTextIndent,
    handleSelectDeckMatch,
    handleReplaceDeckMatch,
    handleReplaceAllDeckMatches,
    handleReplaceDeckFont,
    handleAppendElement,
    handleAddText,
    handleAddShape,
    handleInsertImageFile,
    handleDuplicateSelectedElements,
    handleDeleteElements,
    handleLayerAction,
    handleAlignElements,
    handleDistributeElements,
    handleMatchElementSize,
    handleGroupSelection,
    handleUngroupSelection,
    handleToggleFormatPainter,
    handleApplyFormatPainter,
    handleAddSlide,
    handleDuplicateSlides,
    handleDeleteSlides,
    handleToggleHideSlide,
    handleMoveSlides,
    handleAddSection,
    handleRenameSection,
    handleToggleSectionCollapse,
    handleDeleteSection,
    handleApplyLayout,
    handleApplyTemplate,
    handleGenerateFromOutline,
    goRelativeSlide,
  };
}
