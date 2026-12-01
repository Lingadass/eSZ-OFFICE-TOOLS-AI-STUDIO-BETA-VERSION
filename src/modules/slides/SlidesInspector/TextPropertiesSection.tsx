import React, {useState} from 'react';
import {
  AlertTriangle,
  Indent,
  Link2,
  Outdent,
  RemoveFormatting,
  Strikethrough,
  Subscript,
  Superscript,
} from 'lucide-react';
import {SlidesFontPicker} from '../SlidesFontPicker';
import {getSlideFontStatus} from '../slidesFonts';
import {sanitizeSlideLinkUrl} from '../slidesMigrate';
import {getSlideTheme} from '../slidesPure';
import {textToParagraphs, type RunStylePatch} from '../slidesRichText';
import {getThemeColorSwatches} from '../slidesShapes';
import {fitTextToSlideBox, getSlideDimensions} from '../slidesTextFit';
import type {
  RichTextSelectionRange,
  SlideAspectRatio,
  SlideElement,
  SlideElementLink,
  SlideItem,
  SlideListStyle,
  TextAutoFitMode,
  TextDirection,
  TextElement,
  TextTransformKind,
  TextVerticalAlign,
} from '../slidesTypes';

interface TextPropertiesSectionProps {
  element: TextElement;
  slides?: SlideItem[];
  themeId?: string;
  aspectRatio?: SlideAspectRatio;
  disabled: boolean;
  editingText?: boolean;
  richSelection?: RichTextSelectionRange | null;
  deckFonts?: readonly string[];
  recentFonts?: readonly string[];
  customFonts?: readonly string[];
  onUpdate: (patch: Partial<SlideElement>) => void;
  onFormatTextRange?: (patch: RunStylePatch) => void;
  onClearTextFormatting?: () => void;
  onChangeTextIndent?: (delta: number) => void;
  onRecordRecentFont?: (family: string) => void;
  onOpenFontsDialog?: () => void;
}

export const TextPropertiesSection: React.FC<TextPropertiesSectionProps> = ({
  element,
  slides = [],
  themeId = 'executive-slate',
  aspectRatio = '16:9',
  disabled,
  editingText = false,
  richSelection = null,
  deckFonts = [],
  recentFonts = [],
  customFonts = [],
  onUpdate,
  onFormatTextRange,
  onClearTextFormatting,
  onChangeTextIndent,
  onRecordRecentFont,
  onOpenFontsDialog,
}) => {
  const dims = getSlideDimensions(aspectRatio);
  const theme = getSlideTheme(themeId);
  const swatches = getThemeColorSwatches(theme);

  const hasRangeSelection = Boolean(
    editingText && richSelection && richSelection.start !== richSelection.end,
  );

  const [linkMode, setLinkMode] = useState<'url' | 'slide'>(
    element.link?.type === 'slide' ? 'slide' : 'url',
  );
  const [linkUrlDraft, setLinkUrlDraft] = useState(
    element.link?.type === 'url' ? element.link.value : '',
  );
  const [linkSlideDraft, setLinkSlideDraft] = useState(
    element.link?.type === 'slide' ? element.link.value : slides[0]?.id ?? '',
  );
  const [linkError, setLinkError] = useState<string | null>(null);

  const selectedTextFit = fitTextToSlideBox({
    text: element.text,
    listStyle: element.listStyle,
    customBullet: element.customBullet,
    width: element.width,
    height: element.height,
    fontSize: element.fontSize,
    lineHeight: element.lineHeight ?? 1.35,
    padding: element.padding ?? 4,
    bold: element.bold,
    italic: element.italic,
    fontFamily: element.fontFamily,
    columns: element.columns,
    autoFitMode: element.autoFitMode,
    allowAutoShrink: element.autoShrink !== false,
    spaceBefore: element.spaceBefore,
    spaceAfter: element.spaceAfter,
  });

  const applyCharStyle = (patch: RunStylePatch, fallbackPatch: Partial<SlideElement>) => {
    if (hasRangeSelection && onFormatTextRange) {
      onFormatTextRange(patch);
    } else {
      onUpdate(fallbackPatch);
    }
  };

  const applyLink = () => {
    setLinkError(null);
    let nextLink: SlideElementLink | undefined;
    if (linkMode === 'url') {
      const trimmed = linkUrlDraft.trim();
      if (!trimmed) {
        setLinkError('Enter an https://, http://, or mailto: URL.');
        return;
      }
      const safe = sanitizeSlideLinkUrl(trimmed);
      if (!safe) {
        setLinkError('Blocked protocol. Only http://, https://, and mailto: links are allowed.');
        return;
      }
      nextLink = {type: 'url', value: safe};
    } else {
      if (!linkSlideDraft) return;
      nextLink = {type: 'slide', value: linkSlideDraft};
    }
    if (hasRangeSelection && onFormatTextRange) {
      onFormatTextRange({link: nextLink});
    } else {
      onUpdate({link: nextLink});
    }
  };

  const clearLink = () => {
    setLinkError(null);
    setLinkUrlDraft('');
    if (hasRangeSelection && onFormatTextRange) {
      onFormatTextRange({link: undefined});
    } else {
      onUpdate({link: undefined});
    }
  };

  const autoFitMode: TextAutoFitMode =
    element.autoFitMode ?? (element.autoShrink === false ? 'none' : 'shrink');

  return (
    <div className="space-y-2.5 border-t border-slate-200 pt-2.5 dark:border-slate-800">
      <div>
        <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
          Text Content
        </label>
        <textarea
          disabled={disabled}
          aria-label="Selected text content"
          rows={3}
          value={element.text}
          onChange={(e) => {
            const nextText = e.target.value;
            onUpdate({
              text: nextText,
              paragraphs: textToParagraphs(nextText, {
                align: element.align,
                listStyle: element.listStyle,
                customBullet: element.customBullet,
                dir: element.dir,
                spaceBefore: element.spaceBefore,
                spaceAfter: element.spaceAfter,
              }),
            });
          }}
          className="w-full rounded-md border border-slate-300 bg-white p-2 text-xs dark:border-slate-700 dark:bg-slate-950"
        />
      </div>

      {/* Font Family & Status */}
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <label className="text-[10px] font-medium text-slate-500">Font Family</label>
          {onOpenFontsDialog && !disabled && (
            <button
              type="button"
              onClick={onOpenFontsDialog}
              className="text-[10px] font-semibold text-orange-600 hover:underline dark:text-orange-400"
            >
              Manage Fonts
            </button>
          )}
        </div>
        <SlidesFontPicker
          value={element.fontFamily}
          disabled={disabled}
          deckFonts={deckFonts}
          recentFonts={recentFonts}
          customFonts={customFonts}
          widthClass="w-full"
          ariaLabel="Inspector font family"
          onChange={(family) => {
            onRecordRecentFont?.(family);
            applyCharStyle({fontFamily: family}, {fontFamily: family});
          }}
          onOpenFontsDialog={onOpenFontsDialog}
        />
        <div className="flex items-center justify-between text-[10px] text-slate-400">
          <span>{getSlideFontStatus(element.fontFamily, customFonts).badge}</span>
        </div>
      </div>

      {/* Typography Details: Line Height, Letter Spacing */}
      <div className="grid grid-cols-2 gap-1.5">
        <label className="flex items-center gap-1 rounded border border-slate-200 px-2 py-1 dark:border-slate-800">
          <span className="text-[10px] font-semibold text-slate-400">LINE</span>
          <input
            type="number"
            step={0.1}
            min={0.9}
            max={3}
            disabled={disabled}
            aria-label="Line height"
            value={Number((element.lineHeight ?? 1.35).toFixed(2))}
            onChange={(e) =>
              onUpdate({lineHeight: Math.max(0.9, Math.min(3, Number(e.target.value) || 1.35))})
            }
            className="w-full bg-transparent text-right font-mono text-xs tabular-nums outline-none"
          />
        </label>
        <label className="flex items-center gap-1 rounded border border-slate-200 px-2 py-1 dark:border-slate-800">
          <span className="text-[10px] font-semibold text-slate-400">TRACK</span>
          <input
            type="number"
            step={0.5}
            min={-2}
            max={16}
            disabled={disabled}
            aria-label="Letter spacing"
            value={element.letterSpacing ?? 0}
            onChange={(e) => {
              const v = Math.max(-2, Math.min(16, Number(e.target.value) || 0));
              applyCharStyle({letterSpacing: v}, {letterSpacing: v});
            }}
            className="w-full bg-transparent text-right font-mono text-xs tabular-nums outline-none"
          />
        </label>
      </div>

      {/* Paragraph Spacing & Inner Padding */}
      <div className="grid grid-cols-3 gap-1.5">
        <label className="flex flex-col rounded border border-slate-200 px-1.5 py-1 dark:border-slate-800">
          <span className="text-[9px] font-semibold uppercase text-slate-400">Before</span>
          <input
            type="number"
            min={0}
            max={120}
            step={2}
            disabled={disabled}
            aria-label="Space before paragraph"
            value={element.spaceBefore ?? 0}
            onChange={(e) =>
              onUpdate({spaceBefore: Math.max(0, Math.min(120, Number(e.target.value) || 0))})
            }
            className="w-full bg-transparent font-mono text-xs tabular-nums outline-none"
          />
        </label>
        <label className="flex flex-col rounded border border-slate-200 px-1.5 py-1 dark:border-slate-800">
          <span className="text-[9px] font-semibold uppercase text-slate-400">After</span>
          <input
            type="number"
            min={0}
            max={120}
            step={2}
            disabled={disabled}
            aria-label="Space after paragraph"
            value={element.spaceAfter ?? 0}
            onChange={(e) =>
              onUpdate({spaceAfter: Math.max(0, Math.min(120, Number(e.target.value) || 0))})
            }
            className="w-full bg-transparent font-mono text-xs tabular-nums outline-none"
          />
        </label>
        <label className="flex flex-col rounded border border-slate-200 px-1.5 py-1 dark:border-slate-800">
          <span className="text-[9px] font-semibold uppercase text-slate-400">Padding</span>
          <input
            type="number"
            min={0}
            max={40}
            step={1}
            disabled={disabled}
            aria-label="Text box padding"
            value={element.padding ?? 4}
            onChange={(e) =>
              onUpdate({padding: Math.max(0, Math.min(40, Number(e.target.value) || 0))})
            }
            className="w-full bg-transparent font-mono text-xs tabular-nums outline-none"
          />
        </label>
      </div>

      {/* Vertical Align & Script/Strike/Clear */}
      <div className="grid grid-cols-2 gap-1.5">
        <div>
          <label className="mb-0.5 block text-[10px] text-slate-500">Vertical Align</label>
          <div className="grid grid-cols-3 gap-0.5 rounded-md border border-slate-200 p-0.5 dark:border-slate-700">
            {(['top', 'middle', 'bottom'] as TextVerticalAlign[]).map((va) => (
              <button
                key={va}
                type="button"
                disabled={disabled}
                onClick={() => onUpdate({verticalAlign: va})}
                className={`rounded py-0.5 text-[10px] capitalize ${
                  (element.verticalAlign ?? 'top') === va
                    ? 'bg-orange-600 font-semibold text-white'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {va.slice(0, 3)}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className="mb-0.5 block text-[10px] text-slate-500">Style</label>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={disabled}
              title="Strikethrough"
              aria-label="Strikethrough"
              aria-pressed={Boolean(element.strikethrough)}
              onClick={() =>
                applyCharStyle(
                  {strike: !element.strikethrough},
                  {strikethrough: !element.strikethrough},
                )
              }
              className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border ${
                element.strikethrough
                  ? 'border-orange-400 bg-orange-50 text-orange-700 dark:border-orange-700 dark:bg-orange-950/60 dark:text-orange-300'
                  : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <Strikethrough className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={disabled}
              title="Superscript"
              aria-label="Superscript"
              aria-pressed={Boolean(element.superscript)}
              onClick={() =>
                applyCharStyle(
                  {superscript: !element.superscript, subscript: false},
                  {superscript: !element.superscript, subscript: false},
                )
              }
              className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border ${
                element.superscript
                  ? 'border-orange-400 bg-orange-50 text-orange-700 dark:border-orange-700 dark:bg-orange-950/60 dark:text-orange-300'
                  : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <Superscript className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={disabled}
              title="Subscript"
              aria-label="Subscript"
              aria-pressed={Boolean(element.subscript)}
              onClick={() =>
                applyCharStyle(
                  {subscript: !element.subscript, superscript: false},
                  {subscript: !element.subscript, superscript: false},
                )
              }
              className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border ${
                element.subscript
                  ? 'border-orange-400 bg-orange-50 text-orange-700 dark:border-orange-700 dark:bg-orange-950/60 dark:text-orange-300'
                  : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <Subscript className="h-3.5 w-3.5" />
            </button>
            {onClearTextFormatting && (
              <button
                type="button"
                disabled={disabled}
                title="Clear formatting"
                aria-label="Clear text formatting"
                onClick={onClearTextFormatting}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <RemoveFormatting className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Case & List Style + Indent */}
      <div className="grid grid-cols-2 gap-1.5">
        <div>
          <label className="mb-0.5 block text-[10px] text-slate-500">Text Case</label>
          <select
            disabled={disabled}
            aria-label="Text transform"
            value={element.textTransform ?? 'none'}
            onChange={(e) => onUpdate({textTransform: e.target.value as TextTransformKind})}
            className="h-7 w-full rounded border border-slate-300 bg-white px-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="none">Normal</option>
            <option value="uppercase">UPPERCASE</option>
            <option value="lowercase">lowercase</option>
            <option value="capitalize">Title Case</option>
          </select>
        </div>
        <div>
          <label className="mb-0.5 block text-[10px] text-slate-500">List Style</label>
          <div className="flex items-center gap-1">
            <select
              disabled={disabled}
              aria-label="Inspector list style"
              value={element.listStyle ?? 'none'}
              onChange={(e) => onUpdate({listStyle: e.target.value as SlideListStyle})}
              className="h-7 min-w-0 flex-1 rounded border border-slate-300 bg-white px-1 text-[11px] dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="none">None</option>
              <option value="bullet">• Bullet</option>
              <option value="numbered">1. Number</option>
              <option value="alpha">a. Alpha</option>
              <option value="roman">i. Roman</option>
              <option value="dash">– Dash</option>
              <option value="custom">Custom</option>
            </select>
            {onChangeTextIndent && (
              <>
                <button
                  type="button"
                  disabled={disabled}
                  title="Outdent"
                  aria-label="Decrease indent"
                  onClick={() => onChangeTextIndent(-1)}
                  className="inline-flex h-7 w-6 shrink-0 items-center justify-center rounded border border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <Outdent className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  title="Indent"
                  aria-label="Increase indent"
                  onClick={() => onChangeTextIndent(1)}
                  className="inline-flex h-7 w-6 shrink-0 items-center justify-center rounded border border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <Indent className="h-3 w-3" />
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {element.listStyle === 'custom' && (
        <label className="flex items-center justify-between gap-2 rounded border border-slate-200 px-2 py-1 dark:border-slate-800">
          <span className="text-[10px] text-slate-500">Custom Bullet</span>
          <input
            type="text"
            maxLength={3}
            disabled={disabled}
            aria-label="Custom bullet character"
            value={element.customBullet ?? '▸'}
            onChange={(e) => onUpdate({customBullet: e.target.value || '▸'})}
            className="w-16 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-center text-xs dark:border-slate-700 dark:bg-slate-950"
          />
        </label>
      )}

      {/* Direction, Columns & Auto-fit Mode */}
      <div className="grid grid-cols-3 gap-1.5">
        <div>
          <label className="mb-0.5 block text-[10px] text-slate-500">Direction</label>
          <div className="grid grid-cols-2 gap-0.5 rounded-md border border-slate-200 p-0.5 dark:border-slate-700">
            {(['ltr', 'rtl'] as TextDirection[]).map((dir) => (
              <button
                key={dir}
                type="button"
                disabled={disabled}
                onClick={() => onUpdate({dir})}
                className={`rounded py-0.5 text-[10px] uppercase ${
                  (element.dir ?? 'ltr') === dir
                    ? 'bg-orange-600 font-semibold text-white'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {dir}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className="mb-0.5 block text-[10px] text-slate-500">Columns</label>
          <div className="grid grid-cols-3 gap-0.5 rounded-md border border-slate-200 p-0.5 dark:border-slate-700">
            {([1, 2, 3] as const).map((cols) => (
              <button
                key={cols}
                type="button"
                disabled={disabled}
                onClick={() => onUpdate({columns: cols})}
                className={`rounded py-0.5 text-[10px] font-mono ${
                  (element.columns ?? 1) === cols
                    ? 'bg-orange-600 font-semibold text-white'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {cols}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className="mb-0.5 block text-[10px] text-slate-500">Auto-Fit</label>
          <select
            disabled={disabled}
            aria-label="Text auto-fit mode"
            value={autoFitMode}
            onChange={(e) => {
              const mode = e.target.value as TextAutoFitMode;
              onUpdate({autoFitMode: mode, autoShrink: mode === 'shrink'});
            }}
            className="h-7 w-full rounded border border-slate-300 bg-white px-1 text-[10px] dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="shrink">Shrink</option>
            <option value="resize-shape">Resize</option>
            <option value="none">None</option>
          </select>
        </div>
      </div>

      {/* Text Fill, Highlight, Box Fill & Box Border */}
      <div className="grid grid-cols-4 gap-1.5">
        <div>
          <label className="mb-0.5 block text-[10px] text-slate-500">Text</label>
          <input
            type="color"
            disabled={disabled}
            aria-label="Inspector text color"
            value={element.color}
            onChange={(e) =>
              applyCharStyle({color: e.target.value}, {color: e.target.value})
            }
            className="h-7 w-full cursor-pointer rounded border border-slate-300 dark:border-slate-700"
          />
        </div>
        <div>
          <div className="mb-0.5 flex items-center justify-between text-[10px] text-slate-500">
            <span>Hilite</span>
            {element.highlight && !disabled && (
              <button
                type="button"
                onClick={() => applyCharStyle({highlight: undefined}, {highlight: undefined})}
                className="text-[9px] text-orange-600 hover:underline"
              >
                ×
              </button>
            )}
          </div>
          <input
            type="color"
            disabled={disabled}
            aria-label="Inspector text highlight"
            value={element.highlight ?? '#FEF08A'}
            onChange={(e) =>
              applyCharStyle({highlight: e.target.value}, {highlight: e.target.value})
            }
            className="h-7 w-full cursor-pointer rounded border border-slate-300 dark:border-slate-700"
          />
        </div>
        <div>
          <div className="mb-0.5 flex items-center justify-between text-[10px] text-slate-500">
            <span>Fill</span>
            {element.fill && element.fill !== 'transparent' && !disabled && (
              <button
                type="button"
                onClick={() => onUpdate({fill: 'transparent'})}
                className="text-[9px] text-orange-600 hover:underline"
              >
                ×
              </button>
            )}
          </div>
          <input
            type="color"
            disabled={disabled}
            aria-label="Inspector text box background"
            value={element.fill && element.fill !== 'transparent' ? element.fill : '#FFFFFF'}
            onChange={(e) => onUpdate({fill: e.target.value})}
            className="h-7 w-full cursor-pointer rounded border border-slate-300 dark:border-slate-700"
          />
        </div>
        <div>
          <div className="mb-0.5 flex items-center justify-between text-[10px] text-slate-500">
            <span>Border</span>
            {(element.borderWidth ?? 0) > 0 && !disabled && (
              <button
                type="button"
                onClick={() => onUpdate({borderColor: 'transparent', borderWidth: 0})}
                className="text-[9px] text-orange-600 hover:underline"
              >
                ×
              </button>
            )}
          </div>
          <input
            type="color"
            disabled={disabled}
            aria-label="Text box border color"
            value={
              element.borderColor && element.borderColor !== 'transparent'
                ? element.borderColor
                : '#CBD5E1'
            }
            onChange={(e) =>
              onUpdate({
                borderColor: e.target.value,
                borderWidth: Math.max(1, element.borderWidth || 1.5),
              })
            }
            className="h-7 w-full cursor-pointer rounded border border-slate-300 dark:border-slate-700"
          />
        </div>
      </div>

      {/* Quick Theme Text Swatches */}
      <div className="flex flex-wrap gap-1">
        {swatches.map((hex) => (
          <button
            key={hex}
            type="button"
            disabled={disabled}
            title={`Text color ${hex}`}
            aria-label={`Set text color ${hex}`}
            onClick={() => applyCharStyle({color: hex}, {color: hex})}
            className="h-4 w-4 rounded-sm border border-black/15 transition-transform hover:scale-110"
            style={{backgroundColor: hex}}
          />
        ))}
      </div>

      {/* Hyperlink Editor (Active in Presenter mode) */}
      <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2 dark:border-slate-800 dark:bg-slate-950/60">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
            <Link2 className="h-3 w-3 text-orange-600 dark:text-orange-400" />
            {hasRangeSelection ? 'Selection Link' : 'Text Link'}
          </span>
          <div className="inline-flex rounded border border-slate-200 p-0.5 text-[10px] dark:border-slate-700">
            {(['url', 'slide'] as const).map((m) => (
              <button
                key={m}
                type="button"
                disabled={disabled}
                onClick={() => {
                  setLinkMode(m);
                  setLinkError(null);
                }}
                className={`rounded px-1.5 py-0.5 uppercase ${
                  linkMode === m
                    ? 'bg-orange-600 font-semibold text-white'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        {linkMode === 'url' ? (
          <input
            type="url"
            disabled={disabled}
            aria-label="Hyperlink URL"
            value={linkUrlDraft}
            onChange={(e) => {
              setLinkUrlDraft(e.target.value);
              setLinkError(null);
            }}
            placeholder="https://example.com or mailto:..."
            className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
          />
        ) : (
          <select
            disabled={disabled}
            aria-label="Target slide link"
            value={linkSlideDraft}
            onChange={(e) => setLinkSlideDraft(e.target.value)}
            className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
          >
            {slides.map((s, idx) => (
              <option key={s.id} value={s.id}>
                Slide {idx + 1}{s.name ? ` — ${s.name}` : ''}
              </option>
            ))}
          </select>
        )}

        {linkError && (
          <p className="text-[10px] font-medium text-rose-600 dark:text-rose-400">{linkError}</p>
        )}

        <div className="flex items-center justify-between gap-1.5">
          <button
            type="button"
            disabled={disabled}
            onClick={applyLink}
            className="flex-1 rounded bg-slate-900 py-1 text-[10px] font-semibold text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-slate-100 dark:text-slate-900"
          >
            Apply Link
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={clearLink}
            className="rounded border border-slate-300 px-2 py-1 text-[10px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Remove
          </button>
        </div>
        <p className="text-[9px] text-slate-400">Links activate in Presenter mode.</p>
      </div>

      {/* Spell-check toggle */}
      <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-[11px] text-slate-700 dark:text-slate-300">
        <input
          type="checkbox"
          disabled={disabled}
          checked={element.spellCheck !== false}
          onChange={(e) => onUpdate({spellCheck: e.target.checked})}
        />
        Enable browser spell-check
      </label>

      {(selectedTextFit.wasAutoShrunk ||
        (element.originalFontSize && element.originalFontSize > element.fontSize)) &&
        !selectedTextFit.stillOverflows && (
          <div className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">
            Auto-fitted to{' '}
            <span className="font-mono font-semibold">{selectedTextFit.fittedFontSize}px</span>
          </div>
        )}

      {selectedTextFit.stillOverflows && (
        <div className="space-y-1.5 rounded-md border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          <div className="flex items-start gap-1.5">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>Text exceeds box height even at minimum font size.</span>
          </div>
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              onUpdate({
                height: Math.min(
                  Math.max(element.height, selectedTextFit.recommendedHeight),
                  Math.max(element.height, dims.height - element.y - 12),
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
  );
};
