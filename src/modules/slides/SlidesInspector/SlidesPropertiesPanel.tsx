import React, {useState} from 'react';
import {Eye, EyeOff, Group, Lock, Trash2, Ungroup, Unlock} from 'lucide-react';
import type {
  AlignKind,
  AlignRelativeTo,
  DistributeAxis,
  LayerDirection,
  MatchSizeMode,
} from '../slidesGeometry';
import type {RunStylePatch} from '../slidesRichText';
import type {
  RichTextSelectionRange,
  SlideAspectRatio,
  SlideChartKind,
  SlideElement,
  SlideItem,
  SlideMasterSettings,
  SlideSection,
} from '../slidesTypes';
import {CommonElementSection} from './CommonElementSection';
import {ImagePropertiesSection} from './ImagePropertiesSection';
import {ShapePropertiesSection} from './ShapePropertiesSection';
import {SlideBackgroundPanel} from './SlideBackgroundPanel';
import {TextPropertiesSection} from './TextPropertiesSection';

export interface SlidesPropertiesPanelProps {
  slide: SlideItem;
  slides: SlideItem[];
  themeId?: string;
  sections?: SlideSection[];
  selectedElements: SlideElement[];
  aspectRatio?: SlideAspectRatio;
  master: SlideMasterSettings;
  readOnly?: boolean;
  editingText?: boolean;
  richSelection?: RichTextSelectionRange | null;
  deckFonts?: readonly string[];
  recentFonts?: readonly string[];
  customFonts?: readonly string[];
  onFormatTextRange?: (patch: RunStylePatch) => void;
  onClearTextFormatting?: () => void;
  onChangeTextIndent?: (delta: number) => void;
  onRecordRecentFont?: (family: string) => void;
  onOpenFontsDialog?: () => void;
  onUpdateElement: (id: string, patch: Partial<SlideElement>) => void;
  onDeleteElements: (ids: string[]) => void;
  onLayerAction: (dir: LayerDirection) => void;
  onAlignElements: (align: AlignKind, relativeTo: AlignRelativeTo) => void;
  onDistributeElements?: (axis: DistributeAxis) => void;
  onMatchElementSize?: (mode: MatchSizeMode) => void;
  onGroupSelection?: () => void;
  onUngroupSelection?: () => void;
  onReplaceImage?: (elementId: string) => void;
  onUpdateSlide: (patch: Partial<SlideItem>) => void;
  onUpdateMaster: (patch: Partial<SlideMasterSettings>) => void;
}

export const SlidesPropertiesPanel: React.FC<SlidesPropertiesPanelProps> = ({
  slide,
  slides,
  themeId = 'executive-slate',
  sections = [],
  selectedElements,
  aspectRatio = '16:9',
  master,
  readOnly = false,
  editingText = false,
  richSelection = null,
  deckFonts = [],
  recentFonts = [],
  customFonts = [],
  onFormatTextRange,
  onClearTextFormatting,
  onChangeTextIndent,
  onRecordRecentFont,
  onOpenFontsDialog,
  onUpdateElement,
  onDeleteElements,
  onLayerAction,
  onAlignElements,
  onDistributeElements,
  onMatchElementSize,
  onGroupSelection,
  onUngroupSelection,
  onReplaceImage,
  onUpdateSlide,
  onUpdateMaster,
}) => {
  const [alignTarget, setAlignTarget] = useState<AlignRelativeTo>('selection');

  // ── 0 Selected: Slide Properties & Background ─────────────────────────
  if (selectedElements.length === 0) {
    return (
      <SlideBackgroundPanel
        slide={slide}
        themeId={themeId}
        sections={sections}
        aspectRatio={aspectRatio}
        master={master}
        readOnly={readOnly}
        onUpdateSlide={onUpdateSlide}
        onUpdateMaster={onUpdateMaster}
      />
    );
  }

  // ── >1 Selected: Multi-Select Arrange Panel ───────────────────────────
  if (selectedElements.length > 1) {
    const unlockedIds = selectedElements.filter((el) => !el.locked).map((el) => el.id);
    return (
      <div className="space-y-3.5 p-3 text-xs">
        <div className="rounded-lg border border-orange-200 bg-orange-50/70 px-2.5 py-2 text-orange-900 dark:border-orange-900/60 dark:bg-orange-950/30 dark:text-orange-200">
          <span className="font-semibold">{selectedElements.length} objects selected</span>
          {unlockedIds.length < selectedElements.length && (
            <span className="ml-1 text-[11px] opacity-80">
              ({selectedElements.length - unlockedIds.length} locked)
            </span>
          )}
        </div>

        {onGroupSelection && !readOnly && (
          <button
            type="button"
            disabled={unlockedIds.length < 2}
            onClick={onGroupSelection}
            className="flex w-full items-center justify-center gap-1.5 rounded-md bg-orange-600 py-1.5 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-40"
          >
            <Group className="h-3.5 w-3.5" />
            Group Objects (Ctrl+G)
          </button>
        )}

        <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-700 dark:text-slate-200">Align</span>
            <div className="inline-flex rounded-md border border-slate-200 p-0.5 text-[10px] dark:border-slate-700">
              {(['selection', 'slide'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setAlignTarget(mode)}
                  className={`rounded px-1.5 py-0.5 capitalize ${
                    alignTarget === mode
                      ? 'bg-orange-600 font-semibold text-white'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {(
              [
                ['left', 'Left'],
                ['center', 'Center'],
                ['right', 'Right'],
                ['top', 'Top'],
                ['middle', 'Middle'],
                ['bottom', 'Bottom'],
              ] as const
            ).map(([al, label]) => (
              <button
                key={al}
                type="button"
                disabled={readOnly}
                onClick={() => onAlignElements(al, alignTarget)}
                className="rounded border border-slate-200 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {onDistributeElements && (
          <div className="space-y-1.5 border-t border-slate-200 pt-3 dark:border-slate-800">
            <div className="font-semibold text-slate-700 dark:text-slate-200">
              Distribute {selectedElements.length < 3 ? '(select 3+)' : ''}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={readOnly || unlockedIds.length < 3}
                onClick={() => onDistributeElements('horizontal')}
                className="rounded border border-slate-200 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Horizontal
              </button>
              <button
                type="button"
                disabled={readOnly || unlockedIds.length < 3}
                onClick={() => onDistributeElements('vertical')}
                className="rounded border border-slate-200 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Vertical
              </button>
            </div>
          </div>
        )}

        {onMatchElementSize && (
          <div className="space-y-1.5 border-t border-slate-200 pt-3 dark:border-slate-800">
            <div className="font-semibold text-slate-700 dark:text-slate-200">Match Size</div>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  ['width', 'Width'],
                  ['height', 'Height'],
                  ['both', 'Both'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  disabled={readOnly}
                  onClick={() => onMatchElementSize(mode)}
                  className="rounded border border-slate-200 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-1.5 border-t border-slate-200 pt-3 dark:border-slate-800">
          <div className="font-semibold text-slate-700 dark:text-slate-200">Arrange Order</div>
          <div className="grid grid-cols-2 gap-1.5">
            {(
              [
                ['front', 'Bring Front'],
                ['forward', 'Forward'],
                ['backward', 'Backward'],
                ['back', 'Send Back'],
              ] as const
            ).map(([dir, label]) => (
              <button
                key={dir}
                type="button"
                disabled={readOnly}
                onClick={() => onLayerAction(dir)}
                className="rounded border border-slate-200 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {!readOnly && (
          <button
            type="button"
            disabled={unlockedIds.length === 0}
            onClick={() => onDeleteElements(unlockedIds)}
            className="flex w-full items-center justify-center gap-1.5 rounded-md border border-rose-200 bg-rose-50 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete Selected ({unlockedIds.length})
          </button>
        )}
      </div>
    );
  }

  // ── Single Element Selected ───────────────────────────────────────────
  const single = selectedElements[0];
  const isLocked = Boolean(single.locked);
  const disabled = readOnly || isLocked;

  return (
    <div className="space-y-3 p-3 text-xs">
      {/* Quick Status Bar: Name + Lock/Hide + Ungroup */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            disabled={readOnly}
            aria-label="Object name"
            value={single.name ?? ''}
            onChange={(e) => onUpdateElement(single.id, {name: e.target.value || undefined})}
            placeholder={`${single.type[0].toUpperCase()}${single.type.slice(1)} name`}
            className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
          />
          <button
            type="button"
            disabled={readOnly}
            onClick={() => onUpdateElement(single.id, {locked: !single.locked})}
            title={isLocked ? 'Unlock object' : 'Lock object'}
            aria-label={isLocked ? 'Unlock object' : 'Lock object'}
            className={`inline-flex h-7 w-7 items-center justify-center rounded border ${
              isLocked
                ? 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                : 'border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            {isLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            disabled={readOnly}
            onClick={() => onUpdateElement(single.id, {hidden: !single.hidden})}
            title={single.hidden ? 'Show object' : 'Hide object'}
            aria-label={single.hidden ? 'Show object' : 'Hide object'}
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {single.hidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          </button>
        </div>

        {single.type === 'group' && onUngroupSelection && !readOnly && (
          <button
            type="button"
            disabled={isLocked}
            onClick={onUngroupSelection}
            className="flex w-full items-center justify-center gap-1.5 rounded-md border border-orange-300 bg-orange-50 py-1 text-xs font-semibold text-orange-800 hover:bg-orange-100 disabled:opacity-40 dark:border-orange-800 dark:bg-orange-950/40 dark:text-orange-200"
          >
            <Ungroup className="h-3.5 w-3.5" />
            Ungroup ({single.children.length} objects)
          </button>
        )}
      </div>

      {/* Element-Specific Section */}
      {single.type === 'text' && (
        <TextPropertiesSection
          element={single}
          slides={slides}
          themeId={themeId}
          aspectRatio={aspectRatio}
          disabled={disabled}
          editingText={editingText}
          richSelection={richSelection}
          deckFonts={deckFonts}
          recentFonts={recentFonts}
          customFonts={customFonts}
          onUpdate={(patch) => onUpdateElement(single.id, patch)}
          onFormatTextRange={onFormatTextRange}
          onClearTextFormatting={onClearTextFormatting}
          onChangeTextIndent={onChangeTextIndent}
          onRecordRecentFont={onRecordRecentFont}
          onOpenFontsDialog={onOpenFontsDialog}
        />
      )}

      {single.type === 'shape' && (
        <ShapePropertiesSection
          element={single}
          themeId={themeId}
          disabled={disabled}
          onUpdate={(patch) => onUpdateElement(single.id, patch)}
        />
      )}

      {single.type === 'image' && (
        <ImagePropertiesSection
          element={single}
          disabled={disabled}
          readOnly={readOnly}
          onUpdate={(patch) => onUpdateElement(single.id, patch)}
          onReplaceImage={onReplaceImage}
        />
      )}

      {single.type === 'table' && (
        <div className="space-y-2 border-t border-slate-200 pt-2.5 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <span className="font-medium text-slate-700 dark:text-slate-200">Table Cells</span>
            {!disabled && (
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => {
                    const cols = single.rows[0]?.length ?? 3;
                    onUpdateElement(single.id, {
                      rows: [
                        ...single.rows,
                        Array.from({length: cols}, (_, c) => `Cell ${c + 1}`),
                      ],
                    });
                  }}
                  className="rounded border border-slate-300 px-1.5 py-0.5 text-[11px] hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  +Row
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateElement(single.id, {
                      rows: single.rows.map((r, rIdx) => [
                        ...r,
                        rIdx === 0 ? `Col ${r.length + 1}` : '',
                      ]),
                    })
                  }
                  className="rounded border border-slate-300 px-1.5 py-0.5 text-[11px] hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  +Col
                </button>
              </div>
            )}
          </div>
          <div className="max-h-40 space-y-1 overflow-y-auto">
            {single.rows.map((row, rIdx) => (
              <div
                key={rIdx}
                className="grid gap-1"
                style={{gridTemplateColumns: `repeat(${row.length}, minmax(0, 1fr))`}}
              >
                {row.map((cell, cIdx) => (
                  <input
                    key={cIdx}
                    type="text"
                    disabled={disabled}
                    aria-label={`Table row ${rIdx + 1} column ${cIdx + 1}`}
                    value={cell}
                    onChange={(e) => {
                      const nextRows = single.rows.map((r, ri) =>
                        ri === rIdx
                          ? r.map((v, ci) => (ci === cIdx ? e.target.value : v))
                          : r,
                      );
                      onUpdateElement(single.id, {rows: nextRows});
                    }}
                    className="rounded border border-slate-300 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-950"
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      )}

      {single.type === 'chart' && (
        <div className="space-y-2 border-t border-slate-200 pt-2.5 dark:border-slate-800">
          <div>
            <label className="mb-0.5 block text-[11px] text-slate-500">Chart Title</label>
            <input
              type="text"
              disabled={disabled}
              value={single.title}
              onChange={(e) => onUpdateElement(single.id, {title: e.target.value})}
              className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="mb-0.5 block text-[11px] text-slate-500">Chart Type</label>
            <select
              disabled={disabled}
              aria-label="Selected chart type"
              value={single.chartKind}
              onChange={(e) =>
                onUpdateElement(single.id, {chartKind: e.target.value as SlideChartKind})
              }
              className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="bar">Bar Chart</option>
              <option value="line">Line Chart</option>
              <option value="pie">Pie Chart</option>
            </select>
          </div>
          <div className="space-y-1">
            <div className="text-[11px] font-medium text-slate-500">Data Points</div>
            {single.labels.map((lbl, idx) => (
              <div key={idx} className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  disabled={disabled}
                  aria-label={`Chart label ${idx + 1}`}
                  value={lbl}
                  onChange={(e) => {
                    const nextLabels = [...single.labels];
                    nextLabels[idx] = e.target.value;
                    onUpdateElement(single.id, {labels: nextLabels});
                  }}
                  className="rounded border border-slate-300 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-950"
                />
                <input
                  type="number"
                  disabled={disabled}
                  aria-label={`Chart value ${idx + 1}`}
                  value={single.values[idx] ?? 0}
                  onChange={(e) => {
                    const nextVals = [...single.values];
                    nextVals[idx] = Number(e.target.value) || 0;
                    onUpdateElement(single.id, {values: nextVals});
                  }}
                  className="rounded border border-slate-300 bg-white px-1.5 py-1 text-[11px] tabular-nums dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Common Transform, Drop Shadow, Alt Text, Link, Align & Arrange */}
      <CommonElementSection
        single={single}
        slide={slide}
        slides={slides}
        disabled={disabled}
        isLocked={isLocked}
        readOnly={readOnly}
        onUpdateElement={onUpdateElement}
        onDeleteElements={onDeleteElements}
        onAlignElements={onAlignElements}
        onLayerAction={onLayerAction}
      />
    </div>
  );
};
