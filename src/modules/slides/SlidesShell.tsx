import React, {Suspense, lazy, type MutableRefObject, type RefObject} from 'react';
import {Play, Sparkles} from 'lucide-react';
import {ErrorBoundary} from '../../shell/ErrorBoundary';
import {ViewModeMobileBar} from '../../shell/ViewModeToolbar';
import {SlidesCanvas, type SlidesCanvasHandle} from './SlidesCanvas';
import {SlidesCoachMarks} from './SlidesCoachMarks';
import {
  SlidesContextMenu,
  type SlidesContextMenuItem,
  type SlidesContextMenuState,
} from './SlidesContextMenu';
import type {SlidesConfirmSpec} from './SlidesDialogs';
import {SlideFilmstrip} from './SlidesFilmstrip';
import {SlidesFloatingToolbar, type SelectionScreenRect} from './SlidesFloatingToolbar';
import {SlidesInspector} from './SlidesInspector/SlidesInspector';
import {SlidesMobileSheet} from './SlidesMobileSheet';
import {SlidesRibbon} from './SlidesRibbon';
import {SlidesStatusBar} from './SlidesStatusBar';
import {SlidesNotesPanel, SlidesTopBanners, SlidesViewHeader} from './SlidesTopBanners';
import type {
  AlignKind,
  AlignRelativeTo,
  DistributeAxis,
  LayerDirection,
  MatchSizeMode,
} from './slidesGeometry';
import {applyThemeToDeck, createNewElement, createSlideUid} from './slidesPure';
import type {DeckSearchOptions, DeckTextMatch, RunStylePatch} from './slidesRichText';
import type {
  PresentationDeck,
  RichTextSelectionRange,
  ShapeKind,
  SlideAspectRatio,
  SlideChartKind,
  SlideDialogKind,
  SlideElement,
  SlideInspectorTab,
  SlideItem,
  SlideLayoutKind,
  SlideMasterSettings,
  SlideRibbonTab,
  SlideTheme,
  SlideTransitionKind,
  SlideViewMode,
  SlidesExportFidelityReport,
  SlidesFormatStyle,
} from './slidesTypes';
import type {StoredCustomFont} from './slidesCustomFonts';
import type {SlidesSaveErrorState} from './useSlidesFileIO';
import {useSlidesStore} from './useSlidesStore';

const SlidesPresenter = lazy(() => import('./SlidesPresenter'));
const SlidesDialogs = lazy(() => import('./SlidesDialogs'));
const SlidesFindReplaceDialog = lazy(() => import('./SlidesFindReplaceDialog'));
const SlidesFontsDialog = lazy(() => import('./SlidesFontsDialog'));
const SlidesSorterView = lazy(() => import('./SlidesSorterView'));
const SlidesOutlineView = lazy(() => import('./SlidesOutlineView'));

export interface SlidesRichTextControls {
  editingTextId: string | null;
  selection: RichTextSelectionRange | null;
  activeFormat: RunStylePatch | null;
  onEditingTextIdChange: (id: string | null) => void;
  onSelectionChange: (range: RichTextSelectionRange | null) => void;
  onFormatRange: (patch: RunStylePatch) => void;
  onClearFormatting: () => void;
  onTransformCase: (mode: 'upper' | 'lower' | 'title') => void;
  onChangeIndent: (delta: number) => void;
  onSelectMatch: (match: DeckTextMatch) => void;
  onReplaceMatch: (match: DeckTextMatch, replacement: string) => void;
  onReplaceAll: (query: string, replacement: string, opts: DeckSearchOptions) => number;
}

export interface SlidesFontControls {
  deckFonts: string[];
  recentFonts: string[];
  customFonts: StoredCustomFont[];
  customFontFamilies: string[];
  onRecordRecentFont: (family: string) => void;
  onReplaceDeckFont: (fromFont: string, toFont: string) => number;
  onUploadCustomFont: (
    fileName: string,
    bytes: Uint8Array,
    familyOverride?: string,
  ) => Promise<{ok: boolean; error?: string; family?: string}>;
  onDeleteCustomFont: (id: string) => Promise<void>;
}

export interface SlidesShellProps {
  fileId: string;
  fileName: string;
  dirty: boolean;
  isFavorite: boolean;
  isEditing: boolean;
  deck: PresentationDeck;
  activeSlide: SlideItem;
  activeSlideIndex: number;
  activeTheme: SlideTheme;
  selection: string[];
  selectedElements: SlideElement[];
  primarySelected: SlideElement | null;
  selectedSlideIds: string[];
  viewMode: SlideViewMode;
  zoom: number;
  zoomPct: number;
  showGuides: boolean;
  snapEnabled: boolean;
  showFilmstrip: boolean;
  showInspector: boolean;
  showNotes: boolean;
  inspectorTab: SlideInspectorTab;
  formatPainterStyle: SlidesFormatStyle | null;
  canUndo: boolean;
  canRedo: boolean;
  overflowIds: string[];
  hiddenSlideCount: number;
  ribbonTab: SlideRibbonTab;
  richText: SlidesRichTextControls;
  fontControls: SlidesFontControls;
  selectionRect: SelectionScreenRect | null;
  contextMenu: SlidesContextMenuState | null;
  contextMenuItems: SlidesContextMenuItem[];
  openDialog: SlideDialogKind;
  confirmSpec: SlidesConfirmSpec | null;
  fidelityReport: SlidesExportFidelityReport | null;
  defaultChartKind: SlideChartKind;
  presenting: {open: boolean; startIndex: number};
  recoveredDraft: {savedAt: number} | null;
  savingDeck: boolean;
  saveError: SlidesSaveErrorState | null;
  canvasRef: RefObject<SlidesCanvasHandle | null>;
  replaceImageInputRef: RefObject<HTMLInputElement | null>;
  replaceImageTargetRef: MutableRefObject<string | null>;
  onChangeRibbonTab: (tab: SlideRibbonTab) => void;
  onSelectionRectChange: (rect: SelectionScreenRect | null) => void;
  onContextMenuChange: (menu: SlidesContextMenuState | null) => void;
  onOpenDialog: (dlg: SlideDialogKind, chartKind?: SlideChartKind) => void;
  onCloseDialog: () => void;
  onSetPresenting: (state: {open: boolean; startIndex: number}) => void;
  onEnterEdit: () => void;
  onDoneEditing: () => void;
  onToggleFavorite: () => void;
  onPersistDeck: (silent?: boolean) => Promise<boolean>;
  onDownloadRecoveryCopy: () => Promise<void>;
  onDismissSaveError: () => void;
  onRestoreRecoveredDraft: () => Promise<boolean | void>;
  onDiscardRecoveredDraft: () => Promise<void>;
  onExportFormat: (
    format: 'pptx' | 'pdf' | 'png' | 'svg',
    destination: 'device' | 'vault',
    opts?: {includeHiddenSlides?: boolean},
  ) => Promise<void>;
  onUpdateElements: (
    patches: Array<{id: string; patch: Partial<SlideElement>}>,
    opts?: {coalesceKey?: string},
  ) => void;
  onUpdateSingleElement: (id: string, patch: Partial<SlideElement>) => void;
  onAppendElement: (el: SlideElement) => void;
  onAddText: () => void;
  onAddShape: (kind: ShapeKind) => void;
  onInsertImageFile: (file: File, replaceElementId?: string | null) => Promise<void>;
  onDuplicateSelectedElements: () => void;
  onDeleteElements: (ids?: string[]) => void;
  onLayerAction: (dir: LayerDirection) => void;
  onAlignElements: (align: AlignKind, relativeTo?: AlignRelativeTo) => void;
  onDistributeElements: (axis: DistributeAxis) => void;
  onMatchElementSize: (sizeMode: MatchSizeMode) => void;
  onGroupSelection: () => void;
  onUngroupSelection: () => void;
  onToggleFormatPainter: () => void;
  onApplyFormatPainter: (targetElementId: string) => void;
  onAddSlide: (layout: SlideLayoutKind, afterSlideId?: string) => void;
  onDuplicateSlides: (slideIds: string[]) => void;
  onDeleteSlides: (slideIds: string[]) => void;
  onToggleHideSlide: (slideId: string) => void;
  onMoveSlides: (slideIds: string[], targetIndex: number) => void;
  onAddSection: (beforeSlideId: string) => void;
  onRenameSection: (sectionId: string, name: string) => void;
  onToggleSectionCollapse: (sectionId: string) => void;
  onDeleteSection: (sectionId: string) => void;
  onApplyLayout: (layout: SlideLayoutKind) => void;
  onApplyTemplate: (templateId: string) => void;
  onGenerateFromOutline: (outlineText: string, replaceAll: boolean) => void;
  onGoRelativeSlide: (delta: number) => void;
  onToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export const SlidesShell: React.FC<SlidesShellProps> = (props) => {
  const {
    fileId,
    fileName,
    dirty,
    isFavorite,
    isEditing,
    deck,
    activeSlide,
    activeSlideIndex,
    activeTheme,
    selection,
    selectedElements,
    primarySelected,
    selectedSlideIds,
    viewMode,
    zoom,
    zoomPct,
    showGuides,
    snapEnabled,
    showFilmstrip,
    showInspector,
    showNotes,
    inspectorTab,
    formatPainterStyle,
    canUndo,
    canRedo,
    overflowIds,
    hiddenSlideCount,
    ribbonTab,
    richText,
    fontControls,
    selectionRect,
    contextMenu,
    contextMenuItems,
    openDialog,
    confirmSpec,
    fidelityReport,
    defaultChartKind,
    presenting,
    recoveredDraft,
    savingDeck,
    saveError,
    canvasRef,
    replaceImageInputRef,
    replaceImageTargetRef,
  } = props;

  const store = useSlidesStore.getState;
  const isEditingText = Boolean(richText.editingTextId);
  const nonFindDialog =
    openDialog === 'find-replace' || openDialog === 'fonts' ? null : openDialog;

  const openInspectorProperties = () => {
    const s = store();
    if (!s.docs[fileId]?.showInspector) s.toggleInspector(fileId);
    s.setInspectorTab(fileId, 'properties');
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-100 dark:bg-slate-950">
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
          if (f) void props.onInsertImageFile(f, targetId);
        }}
      />

      <SlidesTopBanners
        saveError={saveError}
        savingDeck={savingDeck}
        recoveredDraft={recoveredDraft}
        onRetrySave={() => void props.onPersistDeck(false)}
        onDownloadRecoveryCopy={() => void props.onDownloadRecoveryCopy()}
        onDismissSaveError={props.onDismissSaveError}
        onRestoreRecoveredDraft={() => {
          void props.onRestoreRecoveredDraft().then(() => {
            props.onToast('Restored unsaved presentation draft', 'success');
          });
        }}
        onDiscardRecoveredDraft={() => void props.onDiscardRecoveredDraft()}
      />

      {isEditing ? (
        <SlidesRibbon
          activeTab={ribbonTab}
          onChangeTab={props.onChangeRibbonTab}
          dirty={dirty}
          isFavorite={isFavorite}
          canUndo={canUndo}
          canRedo={canRedo}
          themeId={deck.themeId}
          aspectRatio={deck.aspectRatio}
          slideTransition={activeSlide.transition}
          slideBackground={activeSlide.background}
          hasSlideGradient={Boolean(activeSlide.backgroundGradient)}
          selectedElement={primarySelected}
          selectedCount={selectedElements.length}
          editingText={isEditingText}
          richFormat={richText.activeFormat}
          deckFonts={fontControls.deckFonts}
          recentFonts={fontControls.recentFonts}
          customFonts={fontControls.customFontFamilies}
          viewMode={viewMode}
          snapEnabled={snapEnabled}
          showGuides={showGuides}
          formatPainterActive={Boolean(formatPainterStyle)}
          onChangeViewMode={(m) => store().setViewMode(fileId, m)}
          onToggleSnap={() => store().toggleSnap(fileId)}
          onToggleGuides={() => store().toggleGuides(fileId)}
          onToggleFormatPainter={props.onToggleFormatPainter}
          onRecordRecentFont={fontControls.onRecordRecentFont}
          onFormatTextRange={richText.onFormatRange}
          onClearTextFormatting={richText.onClearFormatting}
          onTransformTextCase={richText.onTransformCase}
          onChangeTextIndent={richText.onChangeIndent}
          onGroupSelection={props.onGroupSelection}
          onUngroupSelection={props.onUngroupSelection}
          onSave={() => void props.onPersistDeck(false)}
          onUndo={() => store().undo(fileId)}
          onRedo={() => store().redo(fileId)}
          onToggleFavorite={props.onToggleFavorite}
          onAddSlide={(layout) => props.onAddSlide(layout)}
          onDuplicateSlide={() => props.onDuplicateSlides(selectedSlideIds)}
          onDeleteSlide={() => props.onDeleteSlides(selectedSlideIds)}
          onApplyLayout={props.onApplyLayout}
          onAddText={props.onAddText}
          onAddShape={props.onAddShape}
          onInsertImageFile={(f) => void props.onInsertImageFile(f)}
          onOpenDialog={props.onOpenDialog}
          onUpdateSelectedElement={(patch) => {
            if (primarySelected) props.onUpdateSingleElement(primarySelected.id, patch);
          }}
          onDeleteSelectedElement={() => props.onDeleteElements()}
          onDuplicateSelectedElement={props.onDuplicateSelectedElements}
          onLayerAction={props.onLayerAction}
          onAlignElement={(al) => props.onAlignElements(al)}
          onSelectTheme={(themeId) => {
            const themed = applyThemeToDeck(deck, themeId);
            store().dispatch(fileId, {type: 'setTheme', themeId, nextDeckSlides: themed.slides});
          }}
          onChangeAspectRatio={(ratio: SlideAspectRatio) =>
            store().dispatch(fileId, {type: 'setAspectRatio', aspectRatio: ratio})
          }
          onChangeBackground={(hex) =>
            store().dispatch(fileId, {
              type: 'updateSlide',
              slideId: activeSlide.id,
              patch: {background: hex, backgroundGradient: undefined},
              coalesceKey: `bg:${activeSlide.id}`,
            })
          }
          onToggleSlideGradient={() =>
            store().dispatch(fileId, {
              type: 'updateSlide',
              slideId: activeSlide.id,
              patch: {
                backgroundGradient: activeSlide.backgroundGradient
                  ? undefined
                  : {type: 'linear', from: activeTheme.background, to: activeTheme.surface, angle: 135},
              },
            })
          }
          onChangeTransition={(tr: SlideTransitionKind) =>
            store().dispatch(fileId, {type: 'updateSlide', slideId: activeSlide.id, patch: {transition: tr}})
          }
          onApplyTransitionAll={(tr) => {
            store().dispatch(fileId, {
              type: 'replaceSlides',
              slides: deck.slides.map((s) => ({...s, transition: tr})),
              activeSlideId: activeSlide.id,
              label: `Apply ${tr} transition to all slides`,
            });
            props.onToast(`Applied ${tr} transition to all slides`, 'success');
          }}
          onStartPresent={(fromStart) =>
            props.onSetPresenting({open: true, startIndex: fromStart ? 0 : activeSlideIndex})
          }
          onExportPdf={() => void props.onExportFormat('pdf', 'vault')}
          onExportPng={() => void props.onExportFormat('png', 'device')}
          onPrint={() => window.print()}
          onDoneEditing={props.onDoneEditing}
        />
      ) : (
        <SlidesViewHeader
          fileName={fileName}
          zoomPct={zoomPct}
          isFavorite={isFavorite}
          showFilmstrip={showFilmstrip}
          activeSlideIndex={activeSlideIndex}
          slideCount={deck.slides.length}
          onZoomOut={() => store().setZoom(fileId, zoom - 0.1)}
          onZoomIn={() => store().setZoom(fileId, zoom + 0.1)}
          onZoomReset={() => store().setZoom(fileId, 1)}
          onToggleFavorite={props.onToggleFavorite}
          onPrint={() => window.print()}
          onExport={() => props.onOpenDialog('export')}
          onEdit={props.onEnterEdit}
          onToggleFilmstrip={() => store().toggleFilmstrip(fileId)}
          onPrevSlide={() => props.onGoRelativeSlide(-1)}
          onNextSlide={() => props.onGoRelativeSlide(1)}
          onPresent={() => props.onSetPresenting({open: true, startIndex: activeSlideIndex})}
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
                  const s = store();
                  if (opts?.shiftKey) s.toggleSlideSelection(fileId, id, true);
                  else if (opts?.metaOrCtrlKey) s.toggleSlideSelection(fileId, id, false);
                  else s.setActiveSlide(fileId, id);
                  if (typeof window !== 'undefined' && window.innerWidth < 768) {
                    s.toggleFilmstrip(fileId);
                  }
                }}
                onAddSlide={(layout) => props.onAddSlide(layout)}
                onDuplicateSlide={(sid) => props.onDuplicateSlides([sid])}
                onDeleteSlide={(sid) => props.onDeleteSlides([sid])}
                onToggleHideSlide={props.onToggleHideSlide}
                onReorderSlides={(fromIdx, toIdx) => {
                  const s = deck.slides[fromIdx];
                  if (s) props.onMoveSlides([s.id], toIdx);
                }}
                onMoveSlides={props.onMoveSlides}
                onAddSection={props.onAddSection}
                onRenameSection={props.onRenameSection}
                onToggleSectionCollapse={props.onToggleSectionCollapse}
                onDeleteSection={props.onDeleteSection}
                onContextMenuSlide={(slideId, cx, cy) =>
                  props.onContextMenuChange({x: cx, y: cy, target: 'slide', slideId})
                }
                onCloseMobile={() => store().toggleFilmstrip(fileId)}
              />
            </ErrorBoundary>
          </div>
        )}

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
                    const s = store();
                    if (opts?.shiftKey) s.toggleSlideSelection(fileId, id, true);
                    else if (opts?.metaOrCtrlKey) s.toggleSlideSelection(fileId, id, false);
                    else s.setActiveSlide(fileId, id);
                  }}
                  onOpenSlideNormal={(id) => {
                    store().setActiveSlide(fileId, id);
                    store().setViewMode(fileId, 'normal');
                  }}
                  onAddSlide={(layout) => props.onAddSlide(layout)}
                  onDuplicateSlides={props.onDuplicateSlides}
                  onDeleteSlides={props.onDeleteSlides}
                  onToggleHideSlide={props.onToggleHideSlide}
                  onMoveSlides={props.onMoveSlides}
                  onContextMenuSlide={(slideId, cx, cy) =>
                    props.onContextMenuChange({x: cx, y: cy, target: 'slide', slideId})
                  }
                />
              </Suspense>
            ) : viewMode === 'outline' ? (
              <Suspense fallback={<div className="flex-1 animate-pulse bg-slate-100 dark:bg-slate-950" />}>
                <SlidesOutlineView
                  slides={deck.slides}
                  activeSlideId={activeSlide.id}
                  readOnly={!isEditing}
                  onSelectSlide={(id) => store().setActiveSlide(fileId, id)}
                  onOpenSlideNormal={(id) => {
                    store().setActiveSlide(fileId, id);
                    store().setViewMode(fileId, 'normal');
                  }}
                  onUpdateElementText={(slideId, elementId, text) =>
                    store().dispatch(fileId, {
                      type: 'updateElements',
                      slideId,
                      patches: [{id: elementId, patch: {text}}],
                      coalesceKey: `outline-text:${elementId}`,
                    })
                  }
                  onUpdateSlideNotes={(slideId, notes) =>
                    store().dispatch(fileId, {
                      type: 'updateSlide',
                      slideId,
                      patch: {notes},
                      coalesceKey: `notes:${slideId}`,
                    })
                  }
                  onAddSlide={(layout) => props.onAddSlide(layout)}
                  onReorderSlides={(fromIdx, toIdx) => {
                    const s = deck.slides[fromIdx];
                    if (s) props.onMoveSlides([s.id], toIdx);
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
                    onSelectElements={(ids) => store().setSelection(fileId, ids)}
                    onUpdateElements={props.onUpdateElements}
                    zoom={zoomPct}
                    readOnly={!isEditing}
                    showGuides={showGuides}
                    snapEnabled={snapEnabled}
                    formatPainterActive={Boolean(formatPainterStyle)}
                    editingTextId={richText.editingTextId}
                    onEditingTextIdChange={richText.onEditingTextIdChange}
                    richSelection={richText.selection}
                    onRichSelectionChange={richText.onSelectionChange}
                    onApplyFormatPainter={props.onApplyFormatPainter}
                    onDeleteElement={(id) => props.onDeleteElements([id])}
                    onDropImageFile={(f) => void props.onInsertImageFile(f)}
                    onContextMenu={(evt) => {
                      if (evt.targetType === 'element' && evt.elementId) {
                        if (!selection.includes(evt.elementId)) {
                          store().setSelection(fileId, [evt.elementId]);
                        }
                        props.onContextMenuChange({
                          x: evt.clientX,
                          y: evt.clientY,
                          target: 'element',
                          elementId: evt.elementId,
                        });
                      } else {
                        props.onContextMenuChange({x: evt.clientX, y: evt.clientY, target: 'canvas'});
                      }
                    }}
                    onMoveUserGuide={(guideId, nextPos) => {
                      const nextGuides = (activeSlide.guides ?? []).map((g) =>
                        g.id === guideId ? {...g, position: Math.round(nextPos)} : g,
                      );
                      store().dispatch(fileId, {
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
                      store().dispatch(fileId, {
                        type: 'updateSlide',
                        slideId: activeSlide.id,
                        patch: {guides: nextGuides},
                      });
                    }}
                    onSelectionScreenRectChange={(domRect) =>
                      props.onSelectionRectChange(
                        domRect
                          ? {left: domRect.left, top: domRect.top, width: domRect.width, height: domRect.height}
                          : null,
                      )
                    }
                  />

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
                  <SlidesNotesPanel
                    fileId={fileId}
                    activeSlideIndex={activeSlideIndex}
                    notes={activeSlide.notes}
                    isEditing={isEditing}
                    onChangeNotes={(notes) =>
                      store().dispatch(fileId, {
                        type: 'updateSlide',
                        slideId: activeSlide.id,
                        patch: {notes},
                        coalesceKey: `notes:${activeSlide.id}`,
                      })
                    }
                  />
                )}
              </>
            )}
          </ErrorBoundary>
        </div>

        {isEditing && showInspector && viewMode === 'normal' && (
          <div className="absolute inset-y-0 right-0 z-20 flex shadow-xl xl:static xl:z-auto xl:shadow-none">
            <ErrorBoundary variant="inline" label="Slide Inspector" resetKey={fileId}>
              <SlidesInspector
                activeTab={inspectorTab}
                onChangeTab={(t) => store().setInspectorTab(fileId, t)}
                slide={activeSlide}
                slides={deck.slides}
                themeId={deck.themeId}
                sections={deck.sections}
                selectedElements={selectedElements}
                selectedIds={selection}
                aspectRatio={deck.aspectRatio}
                master={deck.master}
                readOnly={!isEditing}
                editingText={isEditingText}
                richSelection={richText.selection}
                deckFonts={fontControls.deckFonts}
                recentFonts={fontControls.recentFonts}
                customFonts={fontControls.customFontFamilies}
                onFormatTextRange={richText.onFormatRange}
                onClearTextFormatting={richText.onClearFormatting}
                onChangeTextIndent={richText.onChangeIndent}
                onRecordRecentFont={fontControls.onRecordRecentFont}
                onOpenFontsDialog={() => props.onOpenDialog('fonts')}
                onSelectElements={(ids) => store().setSelection(fileId, ids)}
                onToggleSelectElement={(id) => store().toggleSelection(fileId, id)}
                onUpdateElement={props.onUpdateSingleElement}
                onDeleteElements={props.onDeleteElements}
                onLayerAction={props.onLayerAction}
                onAlignElements={props.onAlignElements}
                onDistributeElements={props.onDistributeElements}
                onMatchElementSize={props.onMatchElementSize}
                onGroupSelection={props.onGroupSelection}
                onUngroupSelection={props.onUngroupSelection}
                onReplaceImage={(elementId) => {
                  replaceImageTargetRef.current = elementId;
                  replaceImageInputRef.current?.click();
                }}
                onReorderElements={(nextOrder) =>
                  store().dispatch(fileId, {type: 'reorderElements', slideId: activeSlide.id, nextOrder})
                }
                onUpdateSlide={(patch) =>
                  store().dispatch(fileId, {type: 'updateSlide', slideId: activeSlide.id, patch})
                }
                onUpdateMaster={(patch: Partial<SlideMasterSettings>) =>
                  store().dispatch(fileId, {type: 'updateMaster', patch})
                }
                onClose={() => store().toggleInspector(fileId)}
              />
            </ErrorBoundary>
          </div>
        )}
      </div>

      <SlidesStatusBar
        activeSlideIndex={activeSlideIndex}
        slideCount={deck.slides.length}
        aspectRatio={deck.aspectRatio}
        themeName={activeTheme.name}
        overflowCount={overflowIds.length}
        isEditing={isEditing}
        showFilmstrip={showFilmstrip}
        showNotes={showNotes}
        showInspector={showInspector}
        zoomPct={zoomPct}
        onToggleFilmstrip={() => store().toggleFilmstrip(fileId)}
        onToggleNotes={() => store().toggleNotes(fileId)}
        onToggleInspector={() => store().toggleInspector(fileId)}
        onZoomOut={() => store().setZoom(fileId, zoom - 0.1)}
        onZoomIn={() => store().setZoom(fileId, zoom + 0.1)}
        onClickOverflow={() => {
          if (isEditing && overflowIds.length > 0) {
            store().setSelection(fileId, [overflowIds[0]]);
            openInspectorProperties();
          }
        }}
      />

      {isEditing ? (
        <SlidesMobileSheet
          slideIndex={activeSlideIndex}
          slideCount={deck.slides.length}
          canUndo={canUndo}
          canRedo={canRedo}
          readOnly={!isEditing}
          onPrevSlide={() => props.onGoRelativeSlide(-1)}
          onNextSlide={() => props.onGoRelativeSlide(1)}
          onUndo={() => store().undo(fileId)}
          onRedo={() => store().redo(fileId)}
          onAddSlide={() => props.onAddSlide('title-content')}
          onAddText={props.onAddText}
          onAddShape={props.onAddShape}
          onPickImage={() => {
            replaceImageTargetRef.current = null;
            replaceImageInputRef.current?.click();
          }}
          onToggleFilmstrip={() => store().toggleFilmstrip(fileId)}
          onToggleInspector={() => store().toggleInspector(fileId)}
          onPresent={() => props.onSetPresenting({open: true, startIndex: activeSlideIndex})}
        />
      ) : (
        <ViewModeMobileBar
          moduleType="slides"
          onEdit={props.onEnterEdit}
          onExport={() => props.onOpenDialog('export')}
          secondarySlot={
            <button
              type="button"
              onClick={() => props.onSetPresenting({open: true, startIndex: activeSlideIndex})}
              aria-label="Present slide show"
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>Present</span>
            </button>
          }
        />
      )}

      {isEditing && viewMode === 'normal' && (
        <SlidesFloatingToolbar
          rect={selectionRect}
          selectedElements={selectedElements}
          formatPainterActive={Boolean(formatPainterStyle)}
          editingText={isEditingText}
          richFormat={richText.activeFormat}
          onUpdateElement={props.onUpdateSingleElement}
          onFormatTextRange={richText.onFormatRange}
          onClearTextFormatting={richText.onClearFormatting}
          onOpenTextLink={openInspectorProperties}
          onDuplicate={props.onDuplicateSelectedElements}
          onDelete={() => props.onDeleteElements()}
          onGroup={props.onGroupSelection}
          onUngroup={props.onUngroupSelection}
          onAlign={(al) => props.onAlignElements(al)}
          onDistribute={props.onDistributeElements}
          onToggleFormatPainter={props.onToggleFormatPainter}
        />
      )}

      <SlidesContextMenu
        menu={contextMenu}
        items={contextMenuItems}
        onClose={() => props.onContextMenuChange(null)}
      />

      <SlidesCoachMarks visible={isEditing && !presenting.open && !openDialog && !confirmSpec} />

      {(nonFindDialog || confirmSpec) && (
        <Suspense fallback={null}>
          <SlidesDialogs
            openDialog={nonFindDialog}
            confirmSpec={confirmSpec}
            fidelityReport={fidelityReport}
            defaultChartKind={defaultChartKind}
            deckTitle={deck.title}
            hiddenSlideCount={hiddenSlideCount}
            master={deck.master}
            onClose={props.onCloseDialog}
            onApplyTemplate={props.onApplyTemplate}
            onGenerateFromOutline={props.onGenerateFromOutline}
            onCreateChart={(spec) => {
              props.onAppendElement(
                createNewElement('chart', activeTheme, {
                  chartKind: spec.kind,
                  chartTitle: spec.title,
                  chartLabels: spec.labels,
                  chartValues: spec.values,
                }),
              );
              props.onToast(`Inserted ${spec.kind} chart`, 'success');
            }}
            onCreateTable={(rows, cols) => {
              props.onAppendElement(
                createNewElement('table', activeTheme, {tableRows: rows, tableCols: cols}),
              );
              props.onToast(`Inserted ${rows}×${cols} table`, 'success');
            }}
            onUpdateMaster={(patch) => store().dispatch(fileId, {type: 'updateMaster', patch})}
            onExportFormat={(fmt, dest, opts) => void props.onExportFormat(fmt, dest, opts)}
          />
        </Suspense>
      )}

      {openDialog === 'find-replace' && (
        <Suspense fallback={null}>
          <SlidesFindReplaceDialog
            open
            deck={deck}
            activeSlideId={activeSlide.id}
            readOnly={!isEditing}
            onClose={props.onCloseDialog}
            onSelectMatch={richText.onSelectMatch}
            onReplaceMatch={richText.onReplaceMatch}
            onReplaceAll={richText.onReplaceAll}
          />
        </Suspense>
      )}

      {openDialog === 'fonts' && (
        <Suspense fallback={null}>
          <SlidesFontsDialog
            open
            deck={deck}
            customFonts={fontControls.customFonts}
            readOnly={!isEditing}
            onClose={props.onCloseDialog}
            onReplaceDeckFont={fontControls.onReplaceDeckFont}
            onUploadCustomFont={fontControls.onUploadCustomFont}
            onDeleteCustomFont={fontControls.onDeleteCustomFont}
          />
        </Suspense>
      )}

      {presenting.open && (
        <Suspense fallback={null}>
          <SlidesPresenter
            deck={deck}
            initialIndex={presenting.startIndex}
            onExit={() => props.onSetPresenting({open: false, startIndex: activeSlideIndex})}
          />
        </Suspense>
      )}
    </div>
  );
};
