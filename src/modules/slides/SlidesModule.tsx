import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {useWorkspaceStore} from '../../core/workspace/useWorkspaceStore';
import type {OfficeModuleProps} from '../pdf/PdfModule';
import type {SlidesCanvasHandle} from './SlidesCanvas';
import type {SlidesContextMenuState} from './SlidesContextMenu';
import type {SlidesConfirmSpec} from './SlidesDialogs';
import type {SelectionScreenRect} from './SlidesFloatingToolbar';
import {
  SlidesShell,
  type SlidesFontControls,
  type SlidesRichTextControls,
} from './SlidesShell';
import {
  deleteCustomFont,
  loadRecentSlideFonts,
  loadStoredCustomFonts,
  recordRecentSlideFont,
  registerCustomFontsInDocument,
  saveCustomFont,
  type StoredCustomFont,
} from './slidesCustomFonts';
import {collectDeckFonts} from './slidesFonts';
import {createBlankDeck, createSlideUid, getSlideTheme} from './slidesPure';
import {extractRunFormatAtOffset, type RunStylePatch} from './slidesRichText';
import {buildSlidesContextMenuItems} from './slidesShellHelpers';
import {analyzeSlideTextFit, getSlideDimensions} from './slidesTextFit';
import type {
  PresentationDeck,
  RichTextSelectionRange,
  SlideChartKind,
  SlideDialogKind,
  SlideRibbonTab,
  SlidesExportFidelityReport,
} from './slidesTypes';
import {useSlidesActions} from './useSlidesActions';
import {useSlidesFileIO} from './useSlidesFileIO';
import {useSlidesKeyboard} from './useSlidesKeyboard';
import {useSlidesRecovery} from './useSlidesRecovery';
import {useSlidesStore} from './useSlidesStore';

const FALLBACK_DECK = createBlankDeck('Untitled.pptx');

const SlidesModule: React.FC<OfficeModuleProps> = ({
  tab,
  fileRecord,
  mode,
  onEnterEdit,
  onDoneEditing,
  onToggleFavorite,
}) => {
  const {markTabDirty, pushToast} = useWorkspaceStore();

  const fileId = tab.fileId;
  const isEditing = mode === 'edit';
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const doc = useSlidesStore((s) => s.docs[fileId]);
  const clipboard = useSlidesStore((s) => s.clipboard);

  const canvasRef = useRef<SlidesCanvasHandle | null>(null);
  const replaceImageInputRef = useRef<HTMLInputElement | null>(null);
  const replaceImageTargetRef = useRef<string | null>(null);

  const [ribbonTab, setRibbonTab] = useState<SlideRibbonTab>('home');
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [richSelection, setRichSelection] = useState<RichTextSelectionRange | null>(null);
  const [selectionRect, setSelectionRect] = useState<SelectionScreenRect | null>(null);
  const [contextMenu, setContextMenu] = useState<SlidesContextMenuState | null>(null);
  const [openDialog, setOpenDialog] = useState<SlideDialogKind>(null);
  const [confirmSpec, setConfirmSpec] = useState<SlidesConfirmSpec | null>(null);
  const [fidelityReport, setFidelityReport] = useState<SlidesExportFidelityReport | null>(null);
  const [defaultChartKind, setDefaultChartKind] = useState<SlideChartKind>('bar');
  const [presenting, setPresenting] = useState<{open: boolean; startIndex: number}>({
    open: false,
    startIndex: 0,
  });
  const [customFonts, setCustomFonts] = useState<StoredCustomFont[]>([]);
  const [recentFonts, setRecentFonts] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [stored, recent] = await Promise.all([
        loadStoredCustomFonts(),
        loadRecentSlideFonts(),
      ]);
      if (cancelled) return;
      setCustomFonts(stored);
      setRecentFonts(recent);
      await registerCustomFontsInDocument(stored);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const deck: PresentationDeck = doc?.deck ?? FALLBACK_DECK;
  const selection = doc?.selection ?? [];
  const selectedSlideIds = doc?.selectedSlideIds ?? [deck.activeSlideId];
  const viewMode = doc?.viewMode ?? 'normal';
  const zoom = doc?.zoom ?? 1;
  const zoomPct = Math.round(zoom * 100);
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

  const handleFidelityReport = useCallback((report: SlidesExportFidelityReport) => {
    setFidelityReport(report);
    setOpenDialog('fidelity-report');
  }, []);

  const fileIO = useSlidesFileIO({
    fileId,
    fileName: tab.name,
    discardNonce: tab.discardNonce,
    activeSlideIndex,
    canvasRef,
    customFonts,
    onFidelityReport: handleFidelityReport,
  });

  // Sync store dirty flag into workspace tab dirty indicator
  useEffect(() => {
    if (!fileIO.loadingDeck && doc) {
      markTabDirty(fileId, doc.dirty);
    }
  }, [doc?.dirty, fileId, fileIO.loadingDeck, markTabDirty]);

  // Clear edit-only transient UI when returning to View mode
  useEffect(() => {
    if (!isEditing) {
      useSlidesStore.getState().clearSelection(fileId);
      useSlidesStore.getState().setFormatPainter(fileId, null);
      setEditingTextId(null);
      setRichSelection(null);
      setSelectionRect(null);
      setContextMenu(null);
      setOpenDialog((prev) => (prev === 'export' || prev === 'fidelity-report' ? prev : null));
    }
  }, [fileId, isEditing]);

  // Reset rich text selection when exiting text editor or switching slides
  useEffect(() => {
    if (!editingTextId) setRichSelection(null);
  }, [editingTextId, activeSlide.id]);

  const activeRichFormat = useMemo<RunStylePatch | null>(() => {
    if (!editingTextId) return null;
    const el = activeSlide.elements.find((x) => x.id === editingTextId);
    if (!el || el.type !== 'text') return null;
    const offset = richSelection ? Math.min(richSelection.start, richSelection.end) : 0;
    return extractRunFormatAtOffset(el, offset);
  }, [activeSlide.elements, editingTextId, richSelection]);

  // Crash recovery & 5-second dirty autosave
  const {recoveredDraft, restoreRecoveredDraft, discardRecoveredDraft} = useSlidesRecovery({
    fileId,
    fileName: tab.name,
    isEditing,
    ready: !fileIO.loadingDeck,
  });

  const actions = useSlidesActions({
    fileId,
    fileName: tab.name,
    modeRef,
    activeSlide,
    activeSlideIndex,
    activeTheme,
    primarySelected,
    replaceImageInputRef,
    replaceImageTargetRef,
    onEnterEdit,
    persistDeck: fileIO.persistDeck,
    setOpenDialog,
    setConfirmSpec,
    setPresenting,
  });

  // Full edit-mode keyboard engine
  useSlidesKeyboard({
    fileId,
    enabled: isEditing && viewMode === 'normal',
    isPresenting: presenting.open,
    hasOpenDialog: Boolean(openDialog || confirmSpec),
    isEditingText: Boolean(editingTextId),
    onSave: () => void fileIO.persistDeck(false),
    onStartPresent: () => setPresenting({open: true, startIndex: 0}),
    onOpenFindReplace: () => setOpenDialog('find-replace'),
    onStartInlineTextEdit: (id) => setEditingTextId(id),
    onStartRenameElement: () => {
      const store = useSlidesStore.getState();
      if (!store.docs[fileId]?.showInspector) store.toggleInspector(fileId);
      store.setInspectorTab(fileId, 'layers');
    },
    onPasteImageFile: (file) => void actions.handleInsertImageFile(file),
    onToast: (msg, tone) => pushToast(msg, tone ?? 'info'),
  });

  const richTextControls = useMemo<SlidesRichTextControls>(() => {
    const activeTextId = editingTextId ?? (primarySelected?.type === 'text' ? primarySelected.id : null);
    return {
      editingTextId,
      selection: richSelection,
      activeFormat: activeRichFormat,
      onEditingTextIdChange: setEditingTextId,
      onSelectionChange: setRichSelection,
      onFormatRange: (patch) => {
        if (activeTextId) {
          actions.handleFormatTextRange(
            activeTextId,
            editingTextId ? richSelection : null,
            patch,
          );
        }
      },
      onClearFormatting: () => {
        if (activeTextId) {
          actions.handleClearTextFormatting(
            activeTextId,
            editingTextId ? richSelection : null,
          );
        }
      },
      onTransformCase: (mode) => {
        if (activeTextId) {
          actions.handleTransformTextCase(
            activeTextId,
            editingTextId ? richSelection : null,
            mode,
          );
        }
      },
      onChangeIndent: (delta) => {
        if (activeTextId) {
          actions.handleChangeTextIndent(
            activeTextId,
            editingTextId ? richSelection : null,
            delta,
          );
        }
      },
      onSelectMatch: actions.handleSelectDeckMatch,
      onReplaceMatch: actions.handleReplaceDeckMatch,
      onReplaceAll: actions.handleReplaceAllDeckMatches,
    };
  }, [actions, activeRichFormat, editingTextId, primarySelected, richSelection]);

  const customFontFamilies = useMemo(() => customFonts.map((f) => f.family), [customFonts]);
  const deckFontNames = useMemo(
    () => collectDeckFonts(deck, customFontFamilies).map((f) => f.family),
    [customFontFamilies, deck],
  );

  const handleRecordRecentFont = useCallback((family: string) => {
    void recordRecentSlideFont(family).then((next) => setRecentFonts(next));
  }, []);

  const handleUploadCustomFont = useCallback(
    async (fileName: string, bytes: Uint8Array, familyOverride?: string) => {
      const res = await saveCustomFont(fileName, bytes, familyOverride);
      if (!res.ok) return {ok: false, error: res.error};
      setCustomFonts(res.allFonts);
      pushToast(`Installed local font "${res.font.family}"`, 'success');
      return {ok: true, family: res.font.family};
    },
    [pushToast],
  );

  const handleDeleteCustomFont = useCallback(
    async (id: string) => {
      const next = await deleteCustomFont(id);
      setCustomFonts(next);
      pushToast('Removed local custom font', 'info');
    },
    [pushToast],
  );

  const fontControls = useMemo<SlidesFontControls>(
    () => ({
      deckFonts: deckFontNames,
      recentFonts,
      customFonts,
      customFontFamilies,
      onRecordRecentFont: handleRecordRecentFont,
      onReplaceDeckFont: actions.handleReplaceDeckFont,
      onUploadCustomFont: handleUploadCustomFont,
      onDeleteCustomFont: handleDeleteCustomFont,
    }),
    [
      actions.handleReplaceDeckFont,
      customFontFamilies,
      customFonts,
      deckFontNames,
      handleDeleteCustomFont,
      handleRecordRecentFont,
      handleUploadCustomFont,
      recentFonts,
    ],
  );

  // View-mode navigation shortcuts (Arrow / PageUp / PageDown / F5)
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
        actions.goRelativeSlide(1);
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        actions.goRelativeSlide(-1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [actions, confirmSpec, isEditing, openDialog, presenting.open]);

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
        onDuplicateElements: actions.handleDuplicateSelectedElements,
        onDeleteElements: () => actions.handleDeleteElements(),
        onLayerAction: actions.handleLayerAction,
        onGroup: actions.handleGroupSelection,
        onUngroup: actions.handleUngroupSelection,
        onToggleLock: (id) => {
          const el = activeSlide.elements.find((x) => x.id === id);
          if (el) actions.handleUpdateSingleElement(id, {locked: !el.locked});
        },
        onToggleHideElement: (id) => {
          const el = activeSlide.elements.find((x) => x.id === id);
          if (el) actions.handleUpdateSingleElement(id, {hidden: !el.hidden});
        },
        onToggleFormatPainter: actions.handleToggleFormatPainter,
        onSelectAll: () => useSlidesStore.getState().selectAllOnSlide(fileId),
        onAddText: actions.handleAddText,
        onAddRect: () => actions.handleAddShape('rounded-rect'),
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
        onAddSlideAfter: (sid) => actions.handleAddSlide('title-content', sid),
        onDuplicateSlide: (sid) => actions.handleDuplicateSlides([sid]),
        onToggleHideSlide: actions.handleToggleHideSlide,
        onAddSectionAt: actions.handleAddSection,
        onDeleteSlide: (sid) => actions.handleDeleteSlides([sid]),
      }),
    [actions, activeSlide, clipboard, contextMenu, deck.aspectRatio, deck.slides, fileId, isEditing, pushToast, selectedElements],
  );

  if (fileIO.loadingDeck) {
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
    <SlidesShell
      fileId={fileId}
      fileName={tab.name}
      dirty={tab.dirty}
      isFavorite={Boolean(fileRecord?.isFavorite)}
      isEditing={isEditing}
      deck={deck}
      activeSlide={activeSlide}
      activeSlideIndex={activeSlideIndex}
      activeTheme={activeTheme}
      selection={selection}
      selectedElements={selectedElements}
      primarySelected={primarySelected}
      selectedSlideIds={selectedSlideIds}
      viewMode={viewMode}
      zoom={zoom}
      zoomPct={zoomPct}
      showGuides={showGuides}
      snapEnabled={snapEnabled}
      showFilmstrip={showFilmstrip}
      showInspector={showInspector}
      showNotes={showNotes}
      inspectorTab={inspectorTab}
      formatPainterStyle={formatPainterStyle}
      canUndo={canUndo}
      canRedo={canRedo}
      overflowIds={slideTextFit.overflowIds}
      hiddenSlideCount={hiddenSlideCount}
      ribbonTab={ribbonTab}
      richText={richTextControls}
      fontControls={fontControls}
      selectionRect={selectionRect}
      contextMenu={contextMenu}
      contextMenuItems={contextMenuItems}
      openDialog={openDialog}
      confirmSpec={confirmSpec}
      fidelityReport={fidelityReport}
      defaultChartKind={defaultChartKind}
      presenting={presenting}
      recoveredDraft={recoveredDraft}
      savingDeck={fileIO.savingDeck}
      saveError={fileIO.saveError}
      canvasRef={canvasRef}
      replaceImageInputRef={replaceImageInputRef}
      replaceImageTargetRef={replaceImageTargetRef}
      onChangeRibbonTab={setRibbonTab}
      onSelectionRectChange={setSelectionRect}
      onContextMenuChange={setContextMenu}
      onOpenDialog={(dlg, chartK) => {
        if (chartK) setDefaultChartKind(chartK);
        setOpenDialog(dlg);
      }}
      onCloseDialog={() => {
        setOpenDialog(null);
        setConfirmSpec(null);
      }}
      onSetPresenting={setPresenting}
      onEnterEdit={onEnterEdit}
      onDoneEditing={onDoneEditing}
      onToggleFavorite={onToggleFavorite}
      onPersistDeck={fileIO.persistDeck}
      onDownloadRecoveryCopy={fileIO.downloadRecoveryCopy}
      onDismissSaveError={fileIO.dismissSaveError}
      onRestoreRecoveredDraft={restoreRecoveredDraft}
      onDiscardRecoveredDraft={discardRecoveredDraft}
      onExportFormat={fileIO.handleExportFormat}
      onUpdateElements={actions.handleUpdateElements}
      onUpdateSingleElement={actions.handleUpdateSingleElement}
      onAppendElement={actions.handleAppendElement}
      onAddText={actions.handleAddText}
      onAddShape={actions.handleAddShape}
      onInsertImageFile={actions.handleInsertImageFile}
      onDuplicateSelectedElements={actions.handleDuplicateSelectedElements}
      onDeleteElements={actions.handleDeleteElements}
      onLayerAction={actions.handleLayerAction}
      onAlignElements={actions.handleAlignElements}
      onDistributeElements={actions.handleDistributeElements}
      onMatchElementSize={actions.handleMatchElementSize}
      onGroupSelection={actions.handleGroupSelection}
      onUngroupSelection={actions.handleUngroupSelection}
      onToggleFormatPainter={actions.handleToggleFormatPainter}
      onApplyFormatPainter={actions.handleApplyFormatPainter}
      onAddSlide={actions.handleAddSlide}
      onDuplicateSlides={actions.handleDuplicateSlides}
      onDeleteSlides={actions.handleDeleteSlides}
      onToggleHideSlide={actions.handleToggleHideSlide}
      onMoveSlides={actions.handleMoveSlides}
      onAddSection={actions.handleAddSection}
      onRenameSection={actions.handleRenameSection}
      onToggleSectionCollapse={actions.handleToggleSectionCollapse}
      onDeleteSection={actions.handleDeleteSection}
      onApplyLayout={actions.handleApplyLayout}
      onApplyTemplate={actions.handleApplyTemplate}
      onGenerateFromOutline={actions.handleGenerateFromOutline}
      onGoRelativeSlide={actions.goRelativeSlide}
      onToast={(msg, tone) => pushToast(msg, tone ?? 'info')}
    />
  );
};

export default SlidesModule;
