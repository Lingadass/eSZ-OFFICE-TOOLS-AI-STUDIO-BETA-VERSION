import React, {Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  MessageSquareText,
  PanelLeft,
  PanelRight,
  Play,
  RotateCcw,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {saveBlobToDevice} from '../../core/file-io/fileSystemAccess';
import {getDocMeta, loadFileBlob} from '../../core/storage/fileRepository';
import {useWorkspaceStore} from '../../core/workspace/useWorkspaceStore';
import {ErrorBoundary} from '../../shell/ErrorBoundary';
import {ViewModeMobileBar, ViewModeToolbar} from '../../shell/ViewModeToolbar';
import type {OfficeModuleProps} from '../pdf/PdfModule';
import {SlidesCanvas, type SlidesCanvasHandle} from './SlidesCanvas';
import {SlidesCoachMarks} from './SlidesCoachMarks';
import {SlidesContextMenu, type SlidesContextMenuState} from './SlidesContextMenu';
import type {SlidesConfirmSpec} from './SlidesDialogs';
import {SlideFilmstrip} from './SlidesFilmstrip';
import {SlidesFloatingToolbar, type SelectionScreenRect} from './SlidesFloatingToolbar';
import {SlidesInspector} from './SlidesInspector/SlidesInspector';
import {SlidesMobileSheet} from './SlidesMobileSheet';
import {SlidesRibbon} from './SlidesRibbon';
import {processImageFileForSlide} from './slidesClipboard';
import {
  REPLAY_SLIDES_COACH_EVENT,
  consumePendingSlidesCommand,
  subscribeSlidesCommand,
  type SlidesCommandId,
} from './slidesCommandBus';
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
import {migrateDeck} from './slidesMigrate';
import {
  applyThemeToDeck,
  buildDeckPreviewText,
  cloneSlideElementWithNewIds,
  createBlankDeck,
  createDeckFromTemplate,
  createNewElement,
  createSlideFromLayout,
  createSlideUid,
  deckToPdfBytes,
  deckToPptxBytes,
  getSlideTheme,
  parseOutlineToSlides,
  pptxBytesToDeck,
} from './slidesPure';
import {saveSlidesAtomically} from './slidesRecovery';
import {buildSlidesContextMenuItems} from './slidesShellHelpers';
import {analyzeSlideTextFit, getSlideDimensions} from './slidesTextFit';
import type {
  PersistedSlidesMeta,
  PresentationDeck,
  ShapeKind,
  SlideAspectRatio,
  SlideChartKind,
  SlideDialogKind,
  SlideElement,
  SlideLayoutKind,
  SlideMasterSettings,
  SlideRibbonTab,
  SlideTransitionKind,
} from './slidesTypes';
import {useSlidesKeyboard} from './useSlidesKeyboard';
import {useSlidesRecovery} from './useSlidesRecovery';
import {useSlidesStore} from './useSlidesStore';

const SlidesPresenter = lazy(() => import('./SlidesPresenter'));
const SlidesDialogs = lazy(() => import('./SlidesDialogs'));
const SlidesSorterView = lazy(() => import('./SlidesSorterView'));
const SlidesOutlineView = lazy(() => import('./SlidesOutlineView'));

const FALLBACK_DECK = createBlankDeck('Untitled.pptx');

const SlidesModule: React.FC<OfficeModuleProps> = ({
  tab,
  fileRecord,
  mode,
  onEnterEdit,
  onDoneEditing,
  onToggleFavorite,
}) => {
  const {
    markTabDirty,
    registerBinarySaveHandler,
    saveTabBlob,
    createFileFromBytes,
    pushToast,
  } = useWorkspaceStore();

  const fileId = tab.fileId;
  const isEditing = mode === 'edit';
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const doc = useSlidesStore((s) => s.docs[fileId]);
  const clipboard = useSlidesStore((s) => s.clipboard);

  const canvasRef = useRef<SlidesCanvasHandle | null>(null);
  const replaceImageInputRef = useRef<HTMLInputElement | null>(null);
  const replaceImageTargetRef = useRef<string | null>(null);

  const [loadingDeck, setLoadingDeck] = useState(true);
  const [ribbonTab, setRibbonTab] = useState<SlideRibbonTab>('home');
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [selectionRect, setSelectionRect] = useState<SelectionScreenRect | null>(null);
  const [contextMenu, setContextMenu] = useState<SlidesContextMenuState | null>(null);
  const [openDialog, setOpenDialog] = useState<SlideDialogKind>(null);
  const [confirmSpec, setConfirmSpec] = useState<SlidesConfirmSpec | null>(null);
  const [defaultChartKind, setDefaultChartKind] = useState<SlideChartKind>('bar');
  const [presenting, setPresenting] = useState<{open: boolean; startIndex: number}>({
    open: false,
    startIndex: 0,
  });

  const deck: PresentationDeck = doc?.deck ?? FALLBACK_DECK;
  const selection = doc?.selection ?? [];
  const selectedSlideIds = doc?.selectedSlideIds ?? [deck.activeSlideId];
  const viewMode = doc?.viewMode ?? 'normal';
  const zoomPct = Math.round((doc?.zoom ?? 1) * 100);
  const showGuides = doc?.showGuides ?? true;
  const snapEnabled = doc?.snapEnabled ?? true;
  const showFilmstrip = doc?.showFilmstrip ?? true;
  const showInspector = doc?.showInspector ?? true;
  const showNotes = doc?.showNotes ?? true;
  const inspectorTab = doc?.inspectorTab ?? 'properties';
  const formatPainterStyle = doc?.formatPainterStyle ?? null;
  const canUndo = (doc?.past.length ?? 0) > 0;
  const canRedo = (doc?.future.length ?? 0) > 0;

  const activeSlideIndex = useMemo(() => {
    const idx = deck.slides.findIndex((s) => s.id === deck.activeSlideId);
    return idx >= 0 ? idx : 0;
  }, [deck.slides, deck.activeSlideId]);

  const activeSlide = deck.slides[activeSlideIndex] ?? deck.slides[0];
  const activeTheme = useMemo(() => getSlideTheme(deck.themeId), [deck.themeId]);
  const selectedElements = useMemo(() => {
    if (selection.length === 0) return [];
    const set = new Set(selection);
    return activeSlide.elements.filter((el) => set.has(el.id));
  }, [activeSlide.elements, selection]);
  const primarySelected = selectedElements.length === 1 ? selectedElements[0] : null;
  const slideTextFit = useMemo(() => analyzeSlideTextFit(activeSlide), [activeSlide]);
  const hiddenSlideCount = useMemo(
    () => deck.slides.filter((s) => s.hidden).length,
    [deck.slides],
  );

  // Sync store dirty flag into workspace tab dirty indicator
  useEffect(() => {
    if (!loadingDeck && doc) {
      markTabDirty(fileId, doc.dirty);
    }
  }, [doc?.dirty, fileId, loadingDeck, markTabDirty]);

  // Clear edit-only transient UI when returning to View mode
  useEffect(() => {
    if (!isEditing) {
      useSlidesStore.getState().clearSelection(fileId);
      useSlidesStore.getState().setFormatPainter(fileId, null);
      setEditingTextId(null);
      setSelectionRect(null);
      setContextMenu(null);
      setOpenDialog((prev) => (prev === 'export' ? prev : null));
    }
  }, [fileId, isEditing]);

  // Hydrate deck from Dexie metadata or PPTX binary via safe migrateDeck
  useEffect(() => {
    let cancelled = false;
    setLoadingDeck(true);

    (async () => {
      try {
        const [meta, blob] = await Promise.all([
          getDocMeta<PersistedSlidesMeta>(fileId),
          loadFileBlob(fileId),
        ]);
        if (cancelled) return;

        let loadedDeck: PresentationDeck;
        if (meta && meta.deck) {
          const migrated = migrateDeck(meta, tab.name);
          loadedDeck = migrated.deck;
          if (migrated.recoveredFromError) {
            pushToast('Recovered presentation from damaged metadata into a clean deck.', 'info');
          }
        } else if (blob && blob.size > 0) {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const parsed = await pptxBytesToDeck(bytes, tab.name);
          loadedDeck = migrateDeck(parsed, tab.name).deck;
        } else {
          loadedDeck = migrateDeck(createBlankDeck(tab.name), tab.name).deck;
        }

        if (cancelled) return;
        const store = useSlidesStore.getState();
        store.initDoc(fileId, loadedDeck);
        // Responsive initial sidebar state on smaller screens
        if (typeof window !== 'undefined') {
          if (window.innerWidth < 768 && store.docs[fileId]?.showFilmstrip) {
            store.toggleFilmstrip(fileId);
          }
          if (window.innerWidth < 1180 && store.docs[fileId]?.showInspector) {
            store.toggleInspector(fileId);
          }
        }
      } catch (err) {
        if (!cancelled) {
          pushToast(
            err instanceof Error ? err.message : 'Unable to open presentation.',
            'error',
          );
          useSlidesStore.getState().initDoc(fileId, createBlankDeck(tab.name));
        }
      } finally {
        if (!cancelled) setLoadingDeck(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [fileId, tab.name, tab.discardNonce, pushToast]);

  // Crash recovery & 5-second dirty autosave
  const {
    recoveredDraft,
    restoreRecoveredDraft,
    discardRecoveredDraft,
  } = useSlidesRecovery({
    fileId,
    fileName: tab.name,
    isEditing,
    ready: !loadingDeck,
  });

  // Verified atomic save (temp meta + round-trip verify + PPTX PK verify + commit)
  const persistDeck = useCallback(
    async (silent = false): Promise<boolean> => {
      const session = useSlidesStore.getState().docs[fileId];
      if (!session) return false;
      try {
        const previewText = buildDeckPreviewText(session.deck);
        await saveSlidesAtomically({
          fileId,
          deck: session.deck,
          writePptxBlob: async (bytes) => {
            const pptxBlob = new Blob([bytes.buffer as ArrayBuffer], {
              type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            });
            await saveTabBlob(fileId, pptxBlob, previewText);
          },
        });
        useSlidesStore.getState().markSaved(fileId);
        markTabDirty(fileId, false);
        if (!silent) pushToast(`Saved ${tab.name}`, 'success');
        return true;
      } catch (err) {
        pushToast(
          err instanceof Error ? err.message : 'Failed to save presentation.',
          'error',
        );
        return false;
      }
    },
    [fileId, markTabDirty, pushToast, saveTabBlob, tab.name],
  );

  // Register workspace save handler
  useEffect(() => {
    registerBinarySaveHandler(fileId, async () => {
      await persistDeck(true);
    });
    return () => registerBinarySaveHandler(fileId, null);
  }, [fileId, persistDeck, registerBinarySaveHandler]);

  // ── Core Store Dispatch Helpers ────────────────────────────────────────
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
    [fileId, getLiveSlide],
  );

  const handleUpdateSingleElement = useCallback(
    (id: string, patch: Partial<SlideElement>) => {
      handleUpdateElements([{id, patch}], {coalesceKey: `prop:${id}`});
    },
    [handleUpdateElements],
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
    [fileId, getLiveSlide],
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
    [activeTheme, fileId, handleAppendElement, handleUpdateSingleElement, pushToast],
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
      useSlidesStore.getState().dispatch(fileId, {
        type: 'duplicateSlides',
        slideIds,
      });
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
    [fileId, getLiveDoc],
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
      useSlidesStore.getState().dispatch(fileId, {
        type: 'moveSlides',
        slideIds,
        targetIndex,
      });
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
    [activeSlideIndex, fileId, getLiveDoc, getLiveSlide],
  );

  const handleApplyTemplate = useCallback(
    (templateId: string) => {
      const applyNow = () => {
        const d = getLiveDoc();
        const tplDeck = createDeckFromTemplate(templateId, d?.deck.title ?? tab.name);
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
    [fileId, getLiveDoc, pushToast, tab.name],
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

  const handleExportFormat = useCallback(
    async (
      format: 'pptx' | 'pdf' | 'png',
      destination: 'device' | 'vault',
      opts?: {includeHiddenSlides?: boolean},
    ) => {
      const d = getLiveDoc();
      if (!d) return;
      const baseName = d.deck.title.replace(/\.(pptx|pdf|png)$/i, '') || 'Presentation';
      try {
        if (format === 'pptx') {
          const bytes = await deckToPptxBytes(d.deck, {
            includeHiddenSlides: opts?.includeHiddenSlides ?? false,
          });
          if (destination === 'vault') {
            await createFileFromBytes(`${baseName}.pptx`, 'slides', bytes);
            pushToast(`Saved ${baseName}.pptx to vault`, 'success');
          } else {
            await saveBlobToDevice(
              new Blob([bytes.buffer as ArrayBuffer], {
                type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
              }),
              `${baseName}.pptx`,
              'slides',
            );
            pushToast(`Exported ${baseName}.pptx`, 'success');
          }
        } else if (format === 'pdf') {
          const bytes = await deckToPdfBytes(d.deck, {
            includeHiddenSlides: opts?.includeHiddenSlides ?? false,
          });
          if (destination === 'vault') {
            await createFileFromBytes(`${baseName}.pdf`, 'pdf', bytes);
            pushToast(`Saved ${baseName}.pdf to vault`, 'success');
          } else {
            await saveBlobToDevice(
              new Blob([bytes.buffer as ArrayBuffer], {type: 'application/pdf'}),
              `${baseName}.pdf`,
              'pdf',
            );
            pushToast(`Exported ${baseName}.pdf`, 'success');
          }
        } else {
          const dataUrl = canvasRef.current?.exportPngDataUrl();
          if (!dataUrl) {
            pushToast('Switch to Normal view to export the active slide PNG.', 'info');
            return;
          }
          const resp = await fetch(dataUrl);
          const blob = await resp.blob();
          await saveBlobToDevice(blob, `${baseName}-slide-${activeSlideIndex + 1}.png`, 'slides');
          pushToast(`Saved Slide ${activeSlideIndex + 1} PNG`, 'success');
        }
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Export failed.', 'error');
      }
    },
    [activeSlideIndex, createFileFromBytes, getLiveDoc, pushToast],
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

  // Full edit-mode keyboard engine
  useSlidesKeyboard({
    fileId,
    enabled: isEditing && viewMode === 'normal',
    isPresenting: presenting.open,
    hasOpenDialog: Boolean(openDialog || confirmSpec || editingTextId),
    onSave: () => void persistDeck(false),
    onStartPresent: () => setPresenting({open: true, startIndex: 0}),
    onStartInlineTextEdit: (id) => setEditingTextId(id),
    onStartRenameElement: () => {
      const store = useSlidesStore.getState();
      if (!store.docs[fileId]?.showInspector) store.toggleInspector(fileId);
      store.setInspectorTab(fileId, 'layers');
    },
    onPasteImageFile: (file) => void handleInsertImageFile(file),
    onToast: (msg, tone) => pushToast(msg, tone ?? 'info'),
  });

  // View-mode navigation shortcuts (Arrow / PageUp / PageDown / F5 / Ctrl+S)
  useEffect(() => {
    if (isEditing || presenting.open || openDialog || confirmSpec) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) {
        return;
      }
      if (e.key === 'F5') {
        e.preventDefault();
        setPresenting({open: true, startIndex: 0});
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        goRelativeSlide(1);
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        goRelativeSlide(-1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmSpec, goRelativeSlide, isEditing, openDialog, presenting.open]);

  // Ctrl+K Command Palette subscription
  const runSlidesCommand = useCallback(
    (cmdId: SlidesCommandId) => {
      const store = useSlidesStore.getState();
      const ensureEdit = () => {
        if (modeRef.current !== 'edit') onEnterEdit();
      };
      switch (cmdId) {
        case 'slides.enter-edit':
          onEnterEdit();
          break;
        case 'slides.slide.new':
          ensureEdit();
          handleAddSlide('title-content');
          break;
        case 'slides.slide.duplicate':
          ensureEdit();
          handleDuplicateSlides([activeSlide.id]);
          break;
        case 'slides.slide.toggle-hide':
          ensureEdit();
          handleToggleHideSlide(activeSlide.id);
          break;
        case 'slides.slide.add-section':
          ensureEdit();
          handleAddSection(activeSlide.id);
          break;
        case 'slides.view.normal':
          store.setViewMode(fileId, 'normal');
          break;
        case 'slides.view.sorter':
          store.setViewMode(fileId, 'sorter');
          break;
        case 'slides.view.outline':
          store.setViewMode(fileId, 'outline');
          break;
        case 'slides.insert.text':
          ensureEdit();
          handleAddText();
          break;
        case 'slides.insert.rect':
          ensureEdit();
          handleAddShape('rounded-rect');
          break;
        case 'slides.insert.circle':
          ensureEdit();
          handleAddShape('ellipse');
          break;
        case 'slides.insert.arrow':
          ensureEdit();
          handleAddShape('arrow-right');
          break;
        case 'slides.insert.star':
          ensureEdit();
          handleAddShape('star');
          break;
        case 'slides.insert.callout':
          ensureEdit();
          handleAddShape('callout');
          break;
        case 'slides.insert.connector':
          ensureEdit();
          handleAddShape('curved-line');
          break;
        case 'slides.insert.image':
          ensureEdit();
          replaceImageTargetRef.current = null;
          replaceImageInputRef.current?.click();
          break;
        case 'slides.insert.table':
          ensureEdit();
          setOpenDialog('table');
          break;
        case 'slides.insert.chart':
          ensureEdit();
          setOpenDialog('chart');
          break;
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
        case 'slides.arrange.group':
          ensureEdit();
          handleGroupSelection();
          break;
        case 'slides.arrange.ungroup':
          ensureEdit();
          handleUngroupSelection();
          break;
        case 'slides.arrange.align-center':
          ensureEdit();
          handleAlignElements('center');
          break;
        case 'slides.arrange.align-middle':
          ensureEdit();
          handleAlignElements('middle');
          break;
        case 'slides.arrange.distribute-h':
          ensureEdit();
          handleDistributeElements('horizontal');
          break;
        case 'slides.arrange.distribute-v':
          ensureEdit();
          handleDistributeElements('vertical');
          break;
        case 'slides.arrange.bring-front':
          ensureEdit();
          handleLayerAction('front');
          break;
        case 'slides.arrange.send-back':
          ensureEdit();
          handleLayerAction('back');
          break;
        case 'slides.toggle.snap':
          store.toggleSnap(fileId);
          break;
        case 'slides.toggle.guides':
          store.toggleGuides(fileId);
          break;
        case 'slides.toggle.layers':
          ensureEdit();
          if (!store.docs[fileId]?.showInspector) store.toggleInspector(fileId);
          store.setInspectorTab(fileId, 'layers');
          break;
        case 'slides.edit.undo':
          store.undo(fileId);
          break;
        case 'slides.edit.redo':
          store.redo(fileId);
          break;
        case 'slides.edit.format-painter':
          ensureEdit();
          handleToggleFormatPainter();
          break;
        case 'slides.present.start':
          setPresenting({open: true, startIndex: 0});
          break;
        case 'slides.present.current':
          setPresenting({open: true, startIndex: activeSlideIndex});
          break;
        case 'slides.dialog.templates':
          ensureEdit();
          setOpenDialog('templates');
          break;
        case 'slides.dialog.outline':
          ensureEdit();
          setOpenDialog('outline');
          break;
        case 'slides.dialog.master':
          ensureEdit();
          setOpenDialog('master');
          break;
        case 'slides.dialog.export':
          setOpenDialog('export');
          break;
        case 'slides.action.save':
          void persistDeck(false);
          break;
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
      onEnterEdit,
      persistDeck,
      primarySelected,
    ],
  );

  useEffect(() => {
    const pending = consumePendingSlidesCommand();
    if (pending) runSlidesCommand(pending);
    return subscribeSlidesCommand(runSlidesCommand);
  }, [runSlidesCommand]);

  const contextMenuItems = useMemo(
    () =>
      buildSlidesContextMenuItems({
        menu: contextMenu,
        readOnly: !isEditing,
        activeSlide,
        slides: deck.slides,
        selectedElements,
        hasClipboard: Boolean(clipboard && clipboard.elements.length > 0),
        onCut: () => useSlidesStore.getState().cutSelection(fileId),
        onCopy: () => {
          const count = useSlidesStore.getState().copySelection(fileId);
          if (count > 0) pushToast(`Copied ${count} object${count > 1 ? 's' : ''}`, 'info');
        },
        onPaste: () => useSlidesStore.getState().pasteClipboard(fileId),
        onDuplicateElements: handleDuplicateSelectedElements,
        onDeleteElements: () => handleDeleteElements(),
        onLayerAction: handleLayerAction,
        onGroup: handleGroupSelection,
        onUngroup: handleUngroupSelection,
        onToggleLock: (id) => {
          const el = activeSlide.elements.find((x) => x.id === id);
          if (el) handleUpdateSingleElement(id, {locked: !el.locked});
        },
        onToggleHideElement: (id) => {
          const el = activeSlide.elements.find((x) => x.id === id);
          if (el) handleUpdateSingleElement(id, {hidden: !el.hidden});
        },
        onToggleFormatPainter: handleToggleFormatPainter,
        onSelectAll: () => useSlidesStore.getState().selectAllOnSlide(fileId),
        onAddText: handleAddText,
        onAddRect: () => handleAddShape('rounded-rect'),
        onAddCenterGuides: () => {
          const dims = getSlideDimensions(deck.aspectRatio);
          const existing = activeSlide.guides ?? [];
          useSlidesStore.getState().dispatch(fileId, {
            type: 'updateSlide',
            slideId: activeSlide.id,
            patch: {
              guides: [
                ...existing,
                {id: createSlideUid('gd'), orientation: 'vertical', position: dims.width / 2},
                {id: createSlideUid('gd'), orientation: 'horizontal', position: dims.height / 2},
              ],
            },
          });
        },
        onAddSlideAfter: (sid) => handleAddSlide('title-content', sid),
        onDuplicateSlide: (sid) => handleDuplicateSlides([sid]),
        onToggleHideSlide: handleToggleHideSlide,
        onAddSectionAt: handleAddSection,
        onDeleteSlide: (sid) => handleDeleteSlides([sid]),
      }),
    [
      activeSlide,
      clipboard,
      contextMenu,
      deck.aspectRatio,
      deck.slides,
      fileId,
      handleAddSection,
      handleAddShape,
      handleAddSlide,
      handleAddText,
      handleDeleteElements,
      handleDeleteSlides,
      handleDuplicateSelectedElements,
      handleDuplicateSlides,
      handleGroupSelection,
      handleLayerAction,
      handleToggleFormatPainter,
      handleToggleHideSlide,
      handleUngroupSelection,
      handleUpdateSingleElement,
      isEditing,
      pushToast,
      selectedElements,
    ],
  );

  if (loadingDeck) {
    return (
      <div className="flex h-full flex-col gap-3 p-6">
        <div className="h-16 animate-pulse rounded-xl bg-slate-200 dark:bg-slate-800" />
        <div className="flex flex-1 gap-4">
          <div className="hidden w-52 animate-pulse rounded-xl bg-slate-200 md:block dark:bg-slate-800" />
          <div className="flex-1 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-900" />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-100 dark:bg-slate-950">
      {/* Hidden shared image picker (insert or replace image) */}
      <input
        ref={replaceImageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          const targetId = replaceImageTargetRef.current;
          replaceImageTargetRef.current = null;
          e.target.value = '';
          if (f) void handleInsertImageFile(f, targetId);
        }}
      />

      {/* Non-blocking Crash Recovery Banner */}
      {recoveredDraft && (
        <div
          role="status"
          data-testid="slides-recovery-banner"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-100"
        >
          <span className="flex items-center gap-2 font-medium">
            <RotateCcw className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            Unsaved offline recovery draft found ({new Date(recoveredDraft.savedAt).toLocaleTimeString()}).
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                await restoreRecoveredDraft();
                pushToast('Restored unsaved presentation draft', 'success');
              }}
              className="rounded-md bg-amber-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-700"
            >
              Restore Draft
            </button>
            <button
              type="button"
              onClick={() => void discardRecoveredDraft()}
              className="rounded-md border border-amber-400/60 px-2.5 py-1 text-xs font-medium hover:bg-amber-100 dark:hover:bg-amber-900/50"
            >
              Discard
            </button>
          </div>
        </div>
      )}

      {/* Top Bar: Slim View Mode Toolbar OR 5-tab Ribbon */}
      {isEditing ? (
        <SlidesRibbon
          activeTab={ribbonTab}
          onChangeTab={setRibbonTab}
          dirty={tab.dirty}
          isFavorite={Boolean(fileRecord?.isFavorite)}
          canUndo={canUndo}
          canRedo={canRedo}
          themeId={deck.themeId}
          aspectRatio={deck.aspectRatio}
          slideTransition={activeSlide.transition}
          slideBackground={activeSlide.background}
          hasSlideGradient={Boolean(activeSlide.backgroundGradient)}
          selectedElement={primarySelected}
          selectedCount={selectedElements.length}
          viewMode={viewMode}
          snapEnabled={snapEnabled}
          showGuides={showGuides}
          formatPainterActive={Boolean(formatPainterStyle)}
          onChangeViewMode={(m) => useSlidesStore.getState().setViewMode(fileId, m)}
          onToggleSnap={() => useSlidesStore.getState().toggleSnap(fileId)}
          onToggleGuides={() => useSlidesStore.getState().toggleGuides(fileId)}
          onToggleFormatPainter={handleToggleFormatPainter}
          onGroupSelection={handleGroupSelection}
          onUngroupSelection={handleUngroupSelection}
          onSave={() => void persistDeck(false)}
          onUndo={() => useSlidesStore.getState().undo(fileId)}
          onRedo={() => useSlidesStore.getState().redo(fileId)}
          onToggleFavorite={onToggleFavorite}
          onAddSlide={(layout) => handleAddSlide(layout)}
          onDuplicateSlide={() => handleDuplicateSlides(selectedSlideIds)}
          onDeleteSlide={() => handleDeleteSlides(selectedSlideIds)}
          onApplyLayout={handleApplyLayout}
          onAddText={handleAddText}
          onAddShape={handleAddShape}
          onInsertImageFile={(f) => void handleInsertImageFile(f)}
          onOpenDialog={(dlg, chartK) => {
            if (chartK) setDefaultChartKind(chartK);
            setOpenDialog(dlg);
          }}
          onUpdateSelectedElement={(patch) => {
            if (primarySelected) handleUpdateSingleElement(primarySelected.id, patch);
          }}
          onDeleteSelectedElement={() => handleDeleteElements()}
          onDuplicateSelectedElement={handleDuplicateSelectedElements}
          onLayerAction={(dir) => handleLayerAction(dir)}
          onAlignElement={(al) => handleAlignElements(al)}
          onSelectTheme={(themeId) => {
            const themed = applyThemeToDeck(deck, themeId);
            useSlidesStore.getState().dispatch(fileId, {
              type: 'setTheme',
              themeId,
              nextDeckSlides: themed.slides,
            });
          }}
          onChangeAspectRatio={(ratio: SlideAspectRatio) =>
            useSlidesStore.getState().dispatch(fileId, {type: 'setAspectRatio', aspectRatio: ratio})
          }
          onChangeBackground={(hex) =>
            useSlidesStore.getState().dispatch(fileId, {
              type: 'updateSlide',
              slideId: activeSlide.id,
              patch: {background: hex, backgroundGradient: undefined},
              coalesceKey: `bg:${activeSlide.id}`,
            })
          }
          onToggleSlideGradient={() =>
            useSlidesStore.getState().dispatch(fileId, {
              type: 'updateSlide',
              slideId: activeSlide.id,
              patch: {
                backgroundGradient: activeSlide.backgroundGradient
                  ? undefined
                  : {
                      type: 'linear',
                      from: activeTheme.background,
                      to: activeTheme.surface,
                      angle: 135,
                    },
              },
            })
          }
          onChangeTransition={(tr: SlideTransitionKind) =>
            useSlidesStore.getState().dispatch(fileId, {
              type: 'updateSlide',
              slideId: activeSlide.id,
              patch: {transition: tr},
            })
          }
          onApplyTransitionAll={(tr) => {
            const nextSlides = deck.slides.map((s) => ({...s, transition: tr}));
            useSlidesStore.getState().dispatch(fileId, {
              type: 'replaceSlides',
              slides: nextSlides,
              activeSlideId: activeSlide.id,
              label: `Apply ${tr} transition to all slides`,
            });
            pushToast(`Applied ${tr} transition to all slides`, 'success');
          }}
          onStartPresent={(fromStart) =>
            setPresenting({open: true, startIndex: fromStart ? 0 : activeSlideIndex})
          }
          onExportPdf={() => void handleExportFormat('pdf', 'vault')}
          onExportPng={() => void handleExportFormat('png', 'device')}
          onPrint={() => window.print()}
          onDoneEditing={onDoneEditing}
        />
      ) : (
        <ViewModeToolbar
          fileName={tab.name}
          moduleType="slides"
          zoomLabel={`${zoomPct}%`}
          onZoomOut={() => useSlidesStore.getState().setZoom(fileId, (doc?.zoom ?? 1) - 0.1)}
          onZoomIn={() => useSlidesStore.getState().setZoom(fileId, (doc?.zoom ?? 1) + 0.1)}
          onZoomReset={() => useSlidesStore.getState().setZoom(fileId, 1)}
          isFavorite={Boolean(fileRecord?.isFavorite)}
          onToggleFavorite={onToggleFavorite}
          onPrint={() => window.print()}
          onExport={() => setOpenDialog('export')}
          exportLabel="Export or download presentation"
          onEdit={onEnterEdit}
          leadingSlot={
            <button
              type="button"
              onClick={() => useSlidesStore.getState().toggleFilmstrip(fileId)}
              aria-label="Toggle slide thumbnails"
              aria-pressed={showFilmstrip}
              title="Toggle slide thumbnails"
              className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                showFilmstrip
                  ? 'border-orange-500 bg-orange-50 text-orange-700 dark:border-orange-500 dark:bg-orange-950/60 dark:text-orange-300'
                  : 'border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <PanelLeft className="h-3.5 w-3.5" />
            </button>
          }
          navigationSlot={
            <div className="flex shrink-0 items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-950">
              <button
                type="button"
                disabled={activeSlideIndex <= 0}
                onClick={() => goRelativeSlide(-1)}
                aria-label="Previous slide"
                className="flex h-7 w-7 items-center justify-center rounded-md text-slate-700 hover:bg-slate-200/70 disabled:opacity-35 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="whitespace-nowrap px-1.5 text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                {activeSlideIndex + 1} / {deck.slides.length}
              </span>
              <button
                type="button"
                disabled={activeSlideIndex >= deck.slides.length - 1}
                onClick={() => goRelativeSlide(1)}
                aria-label="Next slide"
                className="flex h-7 w-7 items-center justify-center rounded-md text-slate-700 hover:bg-slate-200/70 disabled:opacity-35 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          }
          extraActionsSlot={
            <button
              type="button"
              data-testid="slides-present-btn"
              onClick={() => setPresenting({open: true, startIndex: activeSlideIndex})}
              aria-label="Present slide show (F5)"
              title="Present slide show (F5)"
              className="hidden h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 sm:inline-flex dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Present
            </button>
          }
        />
      )}

      {/* Main Workspace with Per-Pane Error Boundaries */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {showFilmstrip && viewMode === 'normal' && (
          <div className="absolute inset-y-0 left-0 z-20 flex shadow-xl md:static md:z-auto md:shadow-none">
            <ErrorBoundary variant="inline" label="Slide Filmstrip" resetKey={fileId}>
              <SlideFilmstrip
                slides={deck.slides}
                activeSlideId={activeSlide.id}
                selectedSlideIds={selectedSlideIds}
                sections={deck.sections}
                themeId={deck.themeId}
                aspectRatio={deck.aspectRatio}
                master={deck.master}
                assets={deck.assets}
                readOnly={!isEditing}
                onSelectSlide={(id, opts) => {
                  const store = useSlidesStore.getState();
                  if (opts?.shiftKey) store.toggleSlideSelection(fileId, id, true);
                  else if (opts?.metaOrCtrlKey) store.toggleSlideSelection(fileId, id, false);
                  else store.setActiveSlide(fileId, id);
                  if (typeof window !== 'undefined' && window.innerWidth < 768) {
                    store.toggleFilmstrip(fileId);
                  }
                }}
                onAddSlide={(layout) => handleAddSlide(layout)}
                onDuplicateSlide={(sid) => handleDuplicateSlides([sid])}
                onDeleteSlide={(sid) => handleDeleteSlides([sid])}
                onToggleHideSlide={handleToggleHideSlide}
                onReorderSlides={(fromIdx, toIdx) => {
                  const s = deck.slides[fromIdx];
                  if (s) handleMoveSlides([s.id], toIdx);
                }}
                onMoveSlides={handleMoveSlides}
                onAddSection={handleAddSection}
                onRenameSection={handleRenameSection}
                onToggleSectionCollapse={handleToggleSectionCollapse}
                onDeleteSection={handleDeleteSection}
                onContextMenuSlide={(slideId, cx, cy) =>
                  setContextMenu({x: cx, y: cy, target: 'slide', slideId})
                }
                onCloseMobile={() => useSlidesStore.getState().toggleFilmstrip(fileId)}
              />
            </ErrorBoundary>
          </div>
        )}

        {/* Center Pane: Normal Canvas | Sorter Grid | Editable Outline */}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <ErrorBoundary variant="inline" label="Slide Stage" resetKey={`${fileId}-${viewMode}`}>
            {viewMode === 'sorter' ? (
              <Suspense fallback={<div className="flex-1 animate-pulse bg-slate-100 dark:bg-slate-950" />}>
                <SlidesSorterView
                  slides={deck.slides}
                  activeSlideId={activeSlide.id}
                  selectedSlideIds={selectedSlideIds}
                  sections={deck.sections}
                  themeId={deck.themeId}
                  aspectRatio={deck.aspectRatio}
                  master={deck.master}
                  assets={deck.assets}
                  readOnly={!isEditing}
                  onSelectSlide={(id, opts) => {
                    const store = useSlidesStore.getState();
                    if (opts?.shiftKey) store.toggleSlideSelection(fileId, id, true);
                    else if (opts?.metaOrCtrlKey) store.toggleSlideSelection(fileId, id, false);
                    else store.setActiveSlide(fileId, id);
                  }}
                  onOpenSlideNormal={(id) => {
                    const store = useSlidesStore.getState();
                    store.setActiveSlide(fileId, id);
                    store.setViewMode(fileId, 'normal');
                  }}
                  onAddSlide={(layout) => handleAddSlide(layout)}
                  onDuplicateSlides={handleDuplicateSlides}
                  onDeleteSlides={handleDeleteSlides}
                  onToggleHideSlide={handleToggleHideSlide}
                  onMoveSlides={handleMoveSlides}
                  onContextMenuSlide={(slideId, cx, cy) =>
                    setContextMenu({x: cx, y: cy, target: 'slide', slideId})
                  }
                />
              </Suspense>
            ) : viewMode === 'outline' ? (
              <Suspense fallback={<div className="flex-1 animate-pulse bg-slate-100 dark:bg-slate-950" />}>
                <SlidesOutlineView
                  slides={deck.slides}
                  activeSlideId={activeSlide.id}
                  readOnly={!isEditing}
                  onSelectSlide={(id) => useSlidesStore.getState().setActiveSlide(fileId, id)}
                  onOpenSlideNormal={(id) => {
                    const store = useSlidesStore.getState();
                    store.setActiveSlide(fileId, id);
                    store.setViewMode(fileId, 'normal');
                  }}
                  onUpdateElementText={(slideId, elementId, text) =>
                    useSlidesStore.getState().dispatch(fileId, {
                      type: 'updateElements',
                      slideId,
                      patches: [{id: elementId, patch: {text}}],
                      coalesceKey: `outline-text:${elementId}`,
                    })
                  }
                  onUpdateSlideNotes={(slideId, notes) =>
                    useSlidesStore.getState().dispatch(fileId, {
                      type: 'updateSlide',
                      slideId,
                      patch: {notes},
                      coalesceKey: `notes:${slideId}`,
                    })
                  }
                  onAddSlide={(layout) => handleAddSlide(layout)}
                  onReorderSlides={(fromIdx, toIdx) => {
                    const s = deck.slides[fromIdx];
                    if (s) handleMoveSlides([s.id], toIdx);
                  }}
                />
              </Suspense>
            ) : (
              <>
                <div className="relative flex min-h-0 flex-1 flex-col">
                  <SlidesCanvas
                    ref={canvasRef}
                    slide={activeSlide}
                    slideIndex={activeSlideIndex}
                    slideCount={deck.slides.length}
                    themeId={deck.themeId}
                    aspectRatio={deck.aspectRatio}
                    master={deck.master}
                    assets={deck.assets}
                    selectedElementIds={isEditing ? selection : []}
                    onSelectElements={(ids) => useSlidesStore.getState().setSelection(fileId, ids)}
                    onUpdateElements={handleUpdateElements}
                    zoom={zoomPct}
                    readOnly={!isEditing}
                    showGuides={showGuides}
                    snapEnabled={snapEnabled}
                    formatPainterActive={Boolean(formatPainterStyle)}
                    editingTextId={editingTextId}
                    onEditingTextIdChange={setEditingTextId}
                    onApplyFormatPainter={handleApplyFormatPainter}
                    onDeleteElement={(id) => handleDeleteElements([id])}
                    onDropImageFile={(f) => void handleInsertImageFile(f)}
                    onContextMenu={(evt) => {
                      if (evt.targetType === 'element' && evt.elementId) {
                        if (!selection.includes(evt.elementId)) {
                          useSlidesStore.getState().setSelection(fileId, [evt.elementId]);
                        }
                        setContextMenu({
                          x: evt.clientX,
                          y: evt.clientY,
                          target: 'element',
                          elementId: evt.elementId,
                        });
                      } else {
                        setContextMenu({x: evt.clientX, y: evt.clientY, target: 'canvas'});
                      }
                    }}
                    onMoveUserGuide={(guideId, nextPos) => {
                      const nextGuides = (activeSlide.guides ?? []).map((g) =>
                        g.id === guideId ? {...g, position: Math.round(nextPos)} : g,
                      );
                      useSlidesStore.getState().dispatch(fileId, {
                        type: 'updateSlide',
                        slideId: activeSlide.id,
                        patch: {guides: nextGuides},
                        coalesceKey: `guide:${guideId}`,
                      });
                    }}
                    onAddUserGuide={(orientation, position) => {
                      const nextGuides = [
                        ...(activeSlide.guides ?? []),
                        {id: createSlideUid('gd'), orientation, position: Math.round(position)},
                      ];
                      useSlidesStore.getState().dispatch(fileId, {
                        type: 'updateSlide',
                        slideId: activeSlide.id,
                        patch: {guides: nextGuides},
                      });
                    }}
                    onSelectionScreenRectChange={(domRect) =>
                      setSelectionRect(
                        domRect
                          ? {
                              left: domRect.left,
                              top: domRect.top,
                              width: domRect.width,
                              height: domRect.height,
                            }
                          : null,
                      )
                    }
                  />

                  {/* Helpful Empty-Slide Onboarding Hint */}
                  {isEditing && activeSlide.elements.length === 0 && (
                    <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center px-4">
                      <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white/95 px-3.5 py-2 text-xs text-slate-600 shadow-md backdrop-blur-xs dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-300">
                        <Sparkles className="h-3.5 w-3.5 text-orange-500" />
                        <span>Click Text or Shape to start — or drop an image onto the slide</span>
                      </div>
                    </div>
                  )}
                </div>

                {showNotes && (
                  <div
                    data-testid="slides-notes-panel"
                    className="shrink-0 border-t border-slate-200 bg-white px-4 py-2 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="mb-1 flex items-center justify-between">
                      <label
                        htmlFor={`speaker-notes-${fileId}`}
                        className="text-[11px] font-semibold text-slate-500 dark:text-slate-400"
                      >
                        Speaker Notes — Slide {activeSlideIndex + 1}
                      </label>
                      {isEditing && (
                        <span className="hidden text-[11px] text-slate-400 sm:inline">
                          Double-click text to edit · Hold Alt to bypass snapping · Ctrl+K for actions
                        </span>
                      )}
                    </div>
                    {isEditing ? (
                      <textarea
                        id={`speaker-notes-${fileId}`}
                        rows={2}
                        value={activeSlide.notes}
                        onChange={(e) =>
                          useSlidesStore.getState().dispatch(fileId, {
                            type: 'updateSlide',
                            slideId: activeSlide.id,
                            patch: {notes: e.target.value},
                            coalesceKey: `notes:${activeSlide.id}`,
                          })
                        }
                        placeholder="Click to add speaker notes for Presenter Mode..."
                        className="w-full resize-none rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-orange-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
                      />
                    ) : (
                      <div
                        id={`speaker-notes-${fileId}`}
                        className="max-h-20 min-h-[38px] overflow-y-auto rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs whitespace-pre-wrap text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
                      >
                        {activeSlide.notes.trim() || 'No speaker notes for this slide.'}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </ErrorBoundary>
        </div>

        {/* Right Tabbed Inspector (Properties | Layers) */}
        {isEditing && showInspector && viewMode === 'normal' && (
          <div className="absolute inset-y-0 right-0 z-20 flex shadow-xl xl:static xl:z-auto xl:shadow-none">
            <ErrorBoundary variant="inline" label="Slide Inspector" resetKey={fileId}>
              <SlidesInspector
                activeTab={inspectorTab}
                onChangeTab={(t) => useSlidesStore.getState().setInspectorTab(fileId, t)}
                slide={activeSlide}
                slides={deck.slides}
                themeId={deck.themeId}
                sections={deck.sections}
                selectedElements={selectedElements}
                selectedIds={selection}
                aspectRatio={deck.aspectRatio}
                master={deck.master}
                readOnly={!isEditing}
                onSelectElements={(ids) => useSlidesStore.getState().setSelection(fileId, ids)}
                onToggleSelectElement={(id) => useSlidesStore.getState().toggleSelection(fileId, id)}
                onUpdateElement={handleUpdateSingleElement}
                onDeleteElements={handleDeleteElements}
                onLayerAction={handleLayerAction}
                onAlignElements={handleAlignElements}
                onDistributeElements={handleDistributeElements}
                onMatchElementSize={handleMatchElementSize}
                onGroupSelection={handleGroupSelection}
                onUngroupSelection={handleUngroupSelection}
                onReplaceImage={(elementId) => {
                  replaceImageTargetRef.current = elementId;
                  replaceImageInputRef.current?.click();
                }}
                onReorderElements={(nextOrder) =>
                  useSlidesStore.getState().dispatch(fileId, {
                    type: 'reorderElements',
                    slideId: activeSlide.id,
                    nextOrder,
                  })
                }
                onUpdateSlide={(patch) =>
                  useSlidesStore.getState().dispatch(fileId, {
                    type: 'updateSlide',
                    slideId: activeSlide.id,
                    patch,
                  })
                }
                onUpdateMaster={(patch: Partial<SlideMasterSettings>) =>
                  useSlidesStore.getState().dispatch(fileId, {type: 'updateMaster', patch})
                }
                onClose={() => useSlidesStore.getState().toggleInspector(fileId)}
              />
            </ErrorBoundary>
          </div>
        )}
      </div>

      {/* Desktop Bottom Status Bar */}
      <footer className="hidden shrink-0 items-center justify-between gap-2 border-t border-slate-200 bg-white px-3 py-1 text-xs text-slate-600 md:flex dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => useSlidesStore.getState().toggleFilmstrip(fileId)}
            aria-label="Toggle slides filmstrip"
            aria-pressed={showFilmstrip}
            className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium ${
              showFilmstrip
                ? 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300'
                : 'hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <PanelLeft className="h-3.5 w-3.5" />
            <span>Slides</span>
          </button>
          <span className="font-mono text-[11px] tabular-nums">
            Slide {activeSlideIndex + 1} of {deck.slides.length}
          </span>
          <span className="text-slate-300 dark:text-slate-700">·</span>
          <span data-testid="slides-aspect-ratio" className="font-mono text-[11px] text-slate-500">
            {deck.aspectRatio}
          </span>
          <span className="text-slate-300 dark:text-slate-700">·</span>
          <span className="truncate text-[11px] text-slate-500">Theme: {activeTheme.name}</span>
          {slideTextFit.overflowIds.length > 0 && (
            <button
              type="button"
              data-testid="slides-overflow-warning"
              onClick={() => {
                if (isEditing) {
                  useSlidesStore.getState().setSelection(fileId, [slideTextFit.overflowIds[0]]);
                  if (!showInspector) useSlidesStore.getState().toggleInspector(fileId);
                  useSlidesStore.getState().setInspectorTab(fileId, 'properties');
                }
              }}
              className="inline-flex h-5 shrink-0 items-center gap-1 rounded border border-amber-300 bg-amber-50 px-1.5 text-[11px] font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
            >
              <AlertTriangle className="h-3 w-3 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>Text overflow ({slideTextFit.overflowIds.length})</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => useSlidesStore.getState().toggleNotes(fileId)}
            aria-label="Toggle speaker notes panel"
            aria-pressed={showNotes}
            className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium ${
              showNotes
                ? 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300'
                : 'hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <MessageSquareText className="h-3.5 w-3.5" />
            <span>Notes</span>
          </button>

          {isEditing && (
            <button
              type="button"
              onClick={() => useSlidesStore.getState().toggleInspector(fileId)}
              aria-label="Toggle inspector sidebar"
              aria-pressed={showInspector}
              className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium ${
                showInspector
                  ? 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300'
                  : 'hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <PanelRight className="h-3.5 w-3.5" />
              <span>Inspector</span>
            </button>
          )}

          <div className="mx-1 h-3.5 w-px bg-slate-200 dark:bg-slate-700" />

          <button
            type="button"
            onClick={() => useSlidesStore.getState().setZoom(fileId, (doc?.zoom ?? 1) - 0.1)}
            aria-label="Zoom out slide"
            className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="w-9 text-center font-mono text-[11px] tabular-nums">{zoomPct}%</span>
          <button
            type="button"
            onClick={() => useSlidesStore.getState().setZoom(fileId, (doc?.zoom ?? 1) + 0.1)}
            aria-label="Zoom in slide"
            className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>
      </footer>

      {/* Mobile Edit Bottom Sheet vs View-Mode Mobile Bar */}
      {isEditing ? (
        <SlidesMobileSheet
          slideIndex={activeSlideIndex}
          slideCount={deck.slides.length}
          canUndo={canUndo}
          canRedo={canRedo}
          readOnly={!isEditing}
          onPrevSlide={() => goRelativeSlide(-1)}
          onNextSlide={() => goRelativeSlide(1)}
          onUndo={() => useSlidesStore.getState().undo(fileId)}
          onRedo={() => useSlidesStore.getState().redo(fileId)}
          onAddSlide={() => handleAddSlide('title-content')}
          onAddText={handleAddText}
          onAddShape={handleAddShape}
          onPickImage={() => {
            replaceImageTargetRef.current = null;
            replaceImageInputRef.current?.click();
          }}
          onToggleFilmstrip={() => useSlidesStore.getState().toggleFilmstrip(fileId)}
          onToggleInspector={() => useSlidesStore.getState().toggleInspector(fileId)}
          onPresent={() => setPresenting({open: true, startIndex: activeSlideIndex})}
        />
      ) : (
        <ViewModeMobileBar
          moduleType="slides"
          onEdit={onEnterEdit}
          onExport={() => setOpenDialog('export')}
          secondarySlot={
            <button
              type="button"
              onClick={() => setPresenting({open: true, startIndex: activeSlideIndex})}
              aria-label="Present slide show"
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>Present</span>
            </button>
          }
        />
      )}

      {/* Contextual Floating Mini-Toolbar */}
      {isEditing && viewMode === 'normal' && !editingTextId && (
        <SlidesFloatingToolbar
          rect={selectionRect}
          selectedElements={selectedElements}
          formatPainterActive={Boolean(formatPainterStyle)}
          onUpdateElement={handleUpdateSingleElement}
          onDuplicate={handleDuplicateSelectedElements}
          onDelete={() => handleDeleteElements()}
          onGroup={handleGroupSelection}
          onUngroup={handleUngroupSelection}
          onAlign={(al) => handleAlignElements(al)}
          onDistribute={handleDistributeElements}
          onToggleFormatPainter={handleToggleFormatPainter}
        />
      )}

      {/* Accessible Context Menu */}
      <SlidesContextMenu
        menu={contextMenu}
        items={contextMenuItems}
        onClose={() => setContextMenu(null)}
      />

      {/* First-run Slides Coach Marks */}
      <SlidesCoachMarks visible={isEditing && !presenting.open && !openDialog && !confirmSpec} />

      {/* Lazy-Loaded Modal Dialogs & Confirmation */}
      {(openDialog || confirmSpec) && (
        <Suspense fallback={null}>
          <SlidesDialogs
            openDialog={openDialog}
            confirmSpec={confirmSpec}
            defaultChartKind={defaultChartKind}
            deckTitle={deck.title}
            hiddenSlideCount={hiddenSlideCount}
            master={deck.master}
            onClose={() => {
              setOpenDialog(null);
              setConfirmSpec(null);
            }}
            onApplyTemplate={handleApplyTemplate}
            onGenerateFromOutline={handleGenerateFromOutline}
            onCreateChart={(spec) => {
              handleAppendElement(
                createNewElement('chart', activeTheme, {
                  chartKind: spec.kind,
                  chartTitle: spec.title,
                  chartLabels: spec.labels,
                  chartValues: spec.values,
                }),
              );
              pushToast(`Inserted ${spec.kind} chart`, 'success');
            }}
            onCreateTable={(rows, cols) => {
              handleAppendElement(
                createNewElement('table', activeTheme, {tableRows: rows, tableCols: cols}),
              );
              pushToast(`Inserted ${rows}×${cols} table`, 'success');
            }}
            onUpdateMaster={(patch) =>
              useSlidesStore.getState().dispatch(fileId, {type: 'updateMaster', patch})
            }
            onExportFormat={(fmt, dest, opts) => void handleExportFormat(fmt, dest, opts)}
          />
        </Suspense>
      )}

      {/* Lazy-Loaded Full-Screen Presenter Mode */}
      {presenting.open && (
        <Suspense fallback={null}>
          <SlidesPresenter
            deck={deck}
            initialIndex={presenting.startIndex}
            onExit={() => setPresenting({open: false, startIndex: activeSlideIndex})}
          />
        </Suspense>
      )}
    </div>
  );
};

export default SlidesModule;
