import React, {useState} from 'react';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  Group,
  Link2,
  Lock,
  Plus,
  Trash2,
  Ungroup,
  Unlock,
} from 'lucide-react';
import {sanitizeSlideLinkUrl} from '../slidesMigrate';
import {fitTextToSlideBox, getSlideDimensions} from '../slidesTextFit';
import type {
  AlignKind,
  AlignRelativeTo,
  DistributeAxis,
  LayerDirection,
  MatchSizeMode,
} from '../slidesGeometry';
import type {
  SlideAspectRatio,
  SlideChartKind,
  SlideElement,
  SlideGuide,
  SlideItem,
  SlideMasterSettings,
  SlideSection,
  SlideTransitionKind,
} from '../slidesTypes';

export interface SlidesPropertiesPanelProps {
  slide: SlideItem;
  slides: SlideItem[];
  sections?: SlideSection[];
  selectedElements: SlideElement[];
  aspectRatio?: SlideAspectRatio;
  master: SlideMasterSettings;
  readOnly?: boolean;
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
  sections = [],
  selectedElements,
  aspectRatio = '16:9',
  master,
  readOnly = false,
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
  const dims = getSlideDimensions(aspectRatio);
  const [alignTarget, setAlignTarget] = useState<AlignRelativeTo>('selection');
  const [linkUrlDraft, setLinkUrlDraft] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);

  const single = selectedElements.length === 1 ? selectedElements[0] : null;
  const multi = selectedElements.length > 1;

  const selectedTextFit =
    single?.type === 'text'
      ? fitTextToSlideBox({
          text: single.text,
          listStyle: single.listStyle,
          width: single.width,
          height: single.height,
          fontSize: single.fontSize,
          lineHeight: single.lineHeight ?? 1.35,
          padding: single.padding ?? 4,
          bold: single.bold,
          italic: single.italic,
          fontFamily: single.fontFamily,
          allowAutoShrink: single.autoShrink !== false,
        })
      : null;

  // ── 0 Selected: Slide Properties ──────────────────────────────────────
  if (selectedElements.length === 0) {
    const guides = slide.guides ?? [];
    const addGuide = (orientation: 'horizontal' | 'vertical') => {
      const next: SlideGuide = {
        id: `gd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        orientation,
        position: Math.round(orientation === 'vertical' ? dims.width / 2 : dims.height / 2),
      };
      onUpdateSlide({guides: [...guides, next]});
    };

    const removeGuide = (guideId: string) => {
      onUpdateSlide({guides: guides.filter((g) => g.id !== guideId)});
    };

    return (
      <div className="space-y-3.5 p-3 text-xs">
        <div>
          <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
            Slide Label
          </label>
          <input
            type="text"
            disabled={readOnly}
            value={slide.name ?? ''}
            onChange={(e) => onUpdateSlide({name: e.target.value || undefined})}
            placeholder="Optional slide name"
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
          />
        </div>

        <div>
          <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
            Slide Background
          </label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              disabled={readOnly}
              aria-label="Inspector slide background"
              value={slide.background}
              onChange={(e) => onUpdateSlide({background: e.target.value})}
              className="h-8 w-10 cursor-pointer rounded border border-slate-300 bg-transparent dark:border-slate-700"
            />
            <span className="font-mono text-slate-600 dark:text-slate-300">
              {slide.background.toUpperCase()}
            </span>
          </div>
        </div>

        <div>
          <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
            Slide Transition
          </label>
          <select
            disabled={readOnly}
            aria-label="Inspector slide transition"
            value={slide.transition}
            onChange={(e) => onUpdateSlide({transition: e.target.value as SlideTransitionKind})}
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="none">None</option>
            <option value="fade">Fade</option>
            <option value="slide">Slide</option>
            <option value="zoom">Zoom</option>
          </select>
        </div>

        {sections.length > 0 && (
          <div>
            <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
              Section
            </label>
            <select
              disabled={readOnly}
              aria-label="Slide section"
              value={slide.sectionId ?? ''}
              onChange={(e) => onUpdateSlide({sectionId: e.target.value || undefined})}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="">No section</option>
              {sections.map((sec) => (
                <option key={sec.id} value={sec.id}>
                  {sec.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <label className="flex cursor-pointer items-center gap-2 text-slate-700 dark:text-slate-300">
          <input
            type="checkbox"
            disabled={readOnly}
            checked={Boolean(slide.hidden)}
            onChange={(e) => onUpdateSlide({hidden: e.target.checked})}
          />
          Hide / skip slide during slideshow
        </label>

        {/* User Guides */}
        <div className="space-y-1.5 border-t border-slate-200 pt-3 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              Guides ({guides.length})
            </span>
            {!readOnly && (
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => addGuide('vertical')}
                  className="inline-flex items-center gap-0.5 rounded border border-slate-200 px-1.5 py-0.5 text-[10px] font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  <Plus className="h-2.5 w-2.5" />V
                </button>
                <button
                  type="button"
                  onClick={() => addGuide('horizontal')}
                  className="inline-flex items-center gap-0.5 rounded border border-slate-200 px-1.5 py-0.5 text-[10px] font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  <Plus className="h-2.5 w-2.5" />H
                </button>
              </div>
            )}
          </div>
          {guides.length > 0 && (
            <div className="space-y-1">
              {guides.map((g) => (
                <div
                  key={g.id}
                  className="flex items-center justify-between rounded border border-slate-200 px-2 py-1 text-[11px] dark:border-slate-800"
                >
                  <span className="font-mono text-slate-600 dark:text-slate-300">
                    {g.orientation === 'vertical' ? 'X' : 'Y'} = {Math.round(g.position)}px
                  </span>
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => removeGuide(g.id)}
                      aria-label="Remove guide"
                      className="rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Slide Master */}
        <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
          <div className="font-semibold text-slate-700 dark:text-slate-200">Slide Master</div>
          <div>
            <label className="mb-1 block text-slate-600 dark:text-slate-300">Footer Text</label>
            <input
              type="text"
              disabled={readOnly}
              value={master.footerText}
              onChange={(e) => onUpdateMaster({footerText: e.target.value})}
              placeholder="eSZ OFFICE"
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              disabled={readOnly}
              checked={master.showSlideNumbers}
              onChange={(e) => onUpdateMaster({showSlideNumbers: e.target.checked})}
            />
            Show slide numbers
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              disabled={readOnly}
              checked={master.showAccentBar}
              onChange={(e) => onUpdateMaster({showAccentBar: e.target.checked})}
            />
            Show top theme accent bar
          </label>
        </div>
      </div>
    );
  }

  // ── >1 Selected: Multi-Select Arrange Panel ───────────────────────────
  if (multi) {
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

        {/* Group */}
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

        {/* Align */}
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

        {/* Distribute */}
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

        {/* Match Size */}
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

        {/* Layer Order */}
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
  if (!single) return null;
  const isLocked = Boolean(single.locked);
  const disabled = readOnly || isLocked;

  const handleSizeChange = (key: 'width' | 'height', rawVal: number) => {
    const val = Math.max(20, rawVal || 20);
    if (single.lockAspectRatio && single.width > 0 && single.height > 0) {
      const ratio = single.width / single.height;
      if (key === 'width') {
        onUpdateElement(single.id, {width: val, height: Math.max(20, Math.round(val / ratio))});
      } else {
        onUpdateElement(single.id, {height: val, width: Math.max(20, Math.round(val * ratio))});
      }
    } else {
      onUpdateElement(single.id, {[key]: val});
    }
  };

  const currentLinkType = single.link?.type ?? 'none';

  return (
    <div className="space-y-3 p-3 text-xs">
      {/* Quick Status Bar: Name + Lock/Hide/Flip */}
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

      {/* Text Editor Controls */}
      {single.type === 'text' && (
        <div className="space-y-2 border-t border-slate-200 pt-2.5 dark:border-slate-800">
          <label className="block font-medium text-slate-600 dark:text-slate-300">
            Text Content
          </label>
          <textarea
            disabled={disabled}
            aria-label="Selected text content"
            rows={4}
            value={single.text}
            onChange={(e) => onUpdateElement(single.id, {text: e.target.value})}
            className="w-full rounded-md border border-slate-300 bg-white p-2 text-xs dark:border-slate-700 dark:bg-slate-950"
          />
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-0.5 block text-[11px] text-slate-500">Text Fill</label>
              <input
                type="color"
                disabled={disabled}
                aria-label="Inspector text color"
                value={single.color}
                onChange={(e) => onUpdateElement(single.id, {color: e.target.value})}
                className="h-7 w-full cursor-pointer rounded border border-slate-300 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] text-slate-500">Box Fill</label>
              <input
                type="color"
                disabled={disabled}
                aria-label="Inspector text box background"
                value={single.fill && single.fill !== 'transparent' ? single.fill : '#FFFFFF'}
                onChange={(e) => onUpdateElement(single.id, {fill: e.target.value})}
                className="h-7 w-full cursor-pointer rounded border border-slate-300 dark:border-slate-700"
              />
            </div>
          </div>
          <label className="flex cursor-pointer items-center gap-2 pt-1 text-[11px] text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              disabled={disabled}
              checked={single.autoShrink !== false}
              onChange={(e) => onUpdateElement(single.id, {autoShrink: e.target.checked})}
            />
            Auto-shrink text to fit box
          </label>
          {selectedTextFit &&
            (selectedTextFit.wasAutoShrunk ||
              (single.originalFontSize && single.originalFontSize > single.fontSize)) &&
            !selectedTextFit.stillOverflows && (
              <div className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">
                Auto-fitted to{' '}
                <span className="font-mono font-semibold">{selectedTextFit.fittedFontSize}px</span>
              </div>
            )}
          {selectedTextFit?.stillOverflows && (
            <div className="space-y-1.5 rounded-md border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
              <div className="flex items-start gap-1.5">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>Text exceeds box height even at minimum font size.</span>
              </div>
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  onUpdateElement(single.id, {
                    height: Math.min(
                      Math.max(single.height, selectedTextFit.recommendedHeight),
                      Math.max(single.height, dims.height - single.y - 12),
                    ),
                    hasOverflow: false,
                  })
                }
                className="w-full rounded bg-amber-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
              >
                Expand box to fit
              </button>
            </div>
          )}
        </div>
      )}

      {/* Shape Controls */}
      {single.type === 'shape' && (
        <div className="space-y-2 border-t border-slate-200 pt-2.5 dark:border-slate-800">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-0.5 block text-[11px] text-slate-500">Shape Fill</label>
              <input
                type="color"
                disabled={disabled}
                aria-label="Shape fill color"
                value={single.fill}
                onChange={(e) => onUpdateElement(single.id, {fill: e.target.value})}
                className="h-7 w-full cursor-pointer rounded border border-slate-300 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] text-slate-500">Border</label>
              <input
                type="color"
                disabled={disabled}
                aria-label="Shape stroke color"
                value={single.stroke && single.stroke !== 'transparent' ? single.stroke : '#0F172A'}
                onChange={(e) =>
                  onUpdateElement(single.id, {
                    stroke: e.target.value,
                    strokeWidth: Math.max(2, single.strokeWidth || 2),
                  })
                }
                className="h-7 w-full cursor-pointer rounded border border-slate-300 dark:border-slate-700"
              />
            </div>
          </div>
          {single.shapeKind !== 'line' && (
            <div>
              <label className="mb-0.5 block text-[11px] text-slate-500">Shape Label</label>
              <input
                type="text"
                disabled={disabled}
                value={single.label ?? ''}
                onChange={(e) => onUpdateElement(single.id, {label: e.target.value})}
                placeholder="Optional centered label"
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          )}
        </div>
      )}

      {/* Image Controls */}
      {single.type === 'image' && (
        <div className="space-y-2 border-t border-slate-200 pt-2.5 dark:border-slate-800">
          {onReplaceImage && !readOnly && (
            <button
              type="button"
              disabled={isLocked}
              onClick={() => onReplaceImage(single.id)}
              className="w-full rounded-md border border-slate-300 bg-slate-50 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            >
              Replace Image…
            </button>
          )}
          <div>
            <label className="mb-0.5 block text-[11px] text-slate-500">Corner Radius (px)</label>
            <input
              type="number"
              min={0}
              max={120}
              disabled={disabled}
              value={single.cornerRadius ?? 0}
              onChange={(e) =>
                onUpdateElement(single.id, {cornerRadius: Math.max(0, Number(e.target.value) || 0)})
              }
              className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
        </div>
      )}

      {/* Table Controls */}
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

      {/* Chart Controls */}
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

      {/* Position, Size, Rotation, Opacity & Flip */}
      <div className="space-y-2 border-t border-slate-200 pt-2.5 dark:border-slate-800">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-slate-700 dark:text-slate-200">Transform</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={disabled}
              onClick={() => onUpdateElement(single.id, {flipX: !single.flipX})}
              title="Flip horizontal"
              aria-label="Flip horizontal"
              className={`rounded border p-1 ${
                single.flipX
                  ? 'border-orange-400 bg-orange-50 text-orange-700 dark:border-orange-700 dark:bg-orange-950/50 dark:text-orange-300'
                  : 'border-slate-200 text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800'
              }`}
            >
              <FlipHorizontal2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onUpdateElement(single.id, {flipY: !single.flipY})}
              title="Flip vertical"
              aria-label="Flip vertical"
              className={`rounded border p-1 ${
                single.flipY
                  ? 'border-orange-400 bg-orange-50 text-orange-700 dark:border-orange-700 dark:bg-orange-950/50 dark:text-orange-300'
                  : 'border-slate-200 text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800'
              }`}
            >
              <FlipVertical2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              ['X', 'x', single.x],
              ['Y', 'y', single.y],
              ['W', 'width', single.width],
              ['H', 'height', single.height],
            ] as const
          ).map(([lbl, key, val]) => (
            <label
              key={key}
              className="flex items-center gap-1.5 rounded border border-slate-200 px-2 py-1 dark:border-slate-800"
            >
              <span className="text-[10px] font-semibold text-slate-400">{lbl}</span>
              <input
                type="number"
                disabled={disabled}
                aria-label={`Element ${lbl}`}
                value={Math.round(val)}
                onChange={(e) => {
                  const n = Number(e.target.value) || 0;
                  if (key === 'width' || key === 'height') handleSizeChange(key, n);
                  else onUpdateElement(single.id, {[key]: n});
                }}
                className="w-full bg-transparent text-right font-mono text-xs tabular-nums outline-none"
              />
            </label>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <label className="flex items-center gap-1.5 rounded border border-slate-200 px-2 py-1 dark:border-slate-800">
            <span className="text-[10px] font-semibold text-slate-400">ROT°</span>
            <input
              type="number"
              disabled={disabled}
              aria-label="Element rotation"
              value={Math.round(single.rotation || 0)}
              onChange={(e) =>
                onUpdateElement(single.id, {rotation: ((Number(e.target.value) || 0) % 360 + 360) % 360})
              }
              className="w-full bg-transparent text-right font-mono text-xs tabular-nums outline-none"
            />
          </label>
          <label className="flex items-center gap-1.5 rounded border border-slate-200 px-2 py-1 dark:border-slate-800">
            <span className="text-[10px] font-semibold text-slate-400">OPA%</span>
            <input
              type="number"
              min={5}
              max={100}
              disabled={disabled}
              aria-label="Element opacity"
              value={Math.round((single.opacity ?? 1) * 100)}
              onChange={(e) =>
                onUpdateElement(single.id, {
                  opacity: Math.max(0.05, Math.min(1, (Number(e.target.value) || 100) / 100)),
                })
              }
              className="w-full bg-transparent text-right font-mono text-xs tabular-nums outline-none"
            />
          </label>
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-700 dark:text-slate-300">
          <input
            type="checkbox"
            disabled={disabled}
            checked={Boolean(single.lockAspectRatio)}
            onChange={(e) => onUpdateElement(single.id, {lockAspectRatio: e.target.checked})}
          />
          Lock aspect ratio
        </label>
      </div>

      {/* Accessibility Alt Text & Safe Link */}
      <div className="space-y-2 border-t border-slate-200 pt-2.5 dark:border-slate-800">
        <div>
          <label className="mb-0.5 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
            Alt Text (Accessibility)
          </label>
          <input
            type="text"
            disabled={disabled}
            aria-label="Element alt text"
            value={single.altText ?? (single.type === 'image' ? single.alt : '')}
            onChange={(e) => {
              const val = e.target.value;
              if (single.type === 'image') {
                onUpdateElement(single.id, {altText: val || undefined, alt: val || 'Image'});
              } else {
                onUpdateElement(single.id, {altText: val || undefined});
              }
            }}
            placeholder="Describe this object for screen readers"
            className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
          />
        </div>

        <div>
          <label className="mb-0.5 flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300">
            <Link2 className="h-3 w-3" />
            Link
          </label>
          <select
            disabled={disabled}
            aria-label="Element link type"
            value={currentLinkType}
            onChange={(e) => {
              const kind = e.target.value;
              setLinkError(null);
              setLinkUrlDraft(null);
              if (kind === 'none') {
                onUpdateElement(single.id, {link: undefined});
              } else if (kind === 'slide') {
                onUpdateElement(single.id, {
                  link: {type: 'slide', value: slides[0]?.id ?? slide.id},
                });
              } else {
                setLinkUrlDraft(single.link?.type === 'url' ? single.link.value : 'https://');
              }
            }}
            className="mb-1.5 w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="none">None</option>
            <option value="url">Web / Email URL</option>
            <option value="slide">Jump to Slide</option>
          </select>

          {(currentLinkType === 'url' || linkUrlDraft !== null) && (
            <div className="space-y-1">
              <div className="flex gap-1">
                <input
                  type="url"
                  disabled={disabled}
                  aria-label="Element link URL"
                  value={linkUrlDraft ?? (single.link?.type === 'url' ? single.link.value : '')}
                  onChange={(e) => {
                    setLinkUrlDraft(e.target.value);
                    setLinkError(null);
                  }}
                  placeholder="https://example.com"
                  className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    const raw = linkUrlDraft ?? '';
                    const safe = sanitizeSlideLinkUrl(raw);
                    if (!safe) {
                      setLinkError('Only http://, https://, or mailto: links are allowed.');
                      return;
                    }
                    setLinkError(null);
                    setLinkUrlDraft(null);
                    onUpdateElement(single.id, {link: {type: 'url', value: safe}});
                  }}
                  className="rounded-md bg-orange-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-orange-700"
                >
                  Apply
                </button>
              </div>
              {linkError && <p className="text-[10px] text-rose-600 dark:text-rose-400">{linkError}</p>}
            </div>
          )}

          {currentLinkType === 'slide' && (
            <select
              disabled={disabled}
              aria-label="Target slide for link"
              value={single.link?.value ?? ''}
              onChange={(e) =>
                onUpdateElement(single.id, {link: {type: 'slide', value: e.target.value}})
              }
              className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              {slides.map((s, idx) => (
                <option key={s.id} value={s.id}>
                  Slide {idx + 1}
                  {s.name ? ` — ${s.name}` : ''}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Align & Layer Order */}
      <div className="space-y-2 border-t border-slate-200 pt-2.5 dark:border-slate-800">
        <div className="font-semibold text-slate-700 dark:text-slate-200">Align to Slide</div>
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
              disabled={disabled}
              onClick={() => onAlignElements(al, 'slide')}
              className="rounded border border-slate-200 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {label}
            </button>
          ))}
        </div>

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

        {!readOnly && (
          <button
            type="button"
            disabled={isLocked}
            onClick={() => onDeleteElements([single.id])}
            className="flex w-full items-center justify-center gap-1.5 rounded-md border border-rose-200 bg-rose-50 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete Object
          </button>
        )}
      </div>
    </div>
  );
};
