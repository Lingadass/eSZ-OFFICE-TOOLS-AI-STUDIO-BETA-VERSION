import React, {useState} from 'react';
import {FlipHorizontal2, FlipVertical2, Link2, Trash2} from 'lucide-react';
import {sanitizeSlideLinkUrl} from '../slidesMigrate';
import {getShadowPresets} from '../slidesShapes';
import type {AlignKind, AlignRelativeTo, LayerDirection} from '../slidesGeometry';
import type {SlideElement, SlideItem} from '../slidesTypes';

interface CommonElementSectionProps {
  single: SlideElement;
  slide: SlideItem;
  slides: SlideItem[];
  disabled: boolean;
  isLocked: boolean;
  readOnly: boolean;
  onUpdateElement: (id: string, patch: Partial<SlideElement>) => void;
  onDeleteElements: (ids: string[]) => void;
  onAlignElements: (align: AlignKind, relativeTo: AlignRelativeTo) => void;
  onLayerAction: (dir: LayerDirection) => void;
}

export const CommonElementSection: React.FC<CommonElementSectionProps> = ({
  single,
  slide,
  slides,
  disabled,
  isLocked,
  readOnly,
  onUpdateElement,
  onDeleteElements,
  onAlignElements,
  onLayerAction,
}) => {
  const [linkUrlDraft, setLinkUrlDraft] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);

  const shadowPresets = getShadowPresets();
  const shadow = single.shadow;
  const currentLinkType = single.link?.type ?? 'none';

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

  return (
    <>
      {/* Drop Shadow Effect */}
      <div className="space-y-2 border-t border-slate-200 pt-2.5 dark:border-slate-800">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-slate-700 dark:text-slate-200">Drop Shadow</span>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              disabled={disabled}
              checked={Boolean(shadow?.enabled)}
              onChange={(e) =>
                onUpdateElement(single.id, {
                  shadow: e.target.checked
                    ? (shadow
                        ? {...shadow, enabled: true}
                        : {...shadowPresets[0].shadow})
                    : undefined,
                })
              }
            />
            On
          </label>
        </div>

        {shadow?.enabled && (
          <div className="space-y-1.5">
            <div className="grid grid-cols-3 gap-1">
              {shadowPresets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onUpdateElement(single.id, {shadow: {...preset.shadow}})}
                  className="rounded border border-slate-200 py-1 text-[10px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <div>
                <label className="mb-0.5 block text-[10px] text-slate-500">Color</label>
                <input
                  type="color"
                  disabled={disabled}
                  aria-label="Shadow color"
                  value={shadow.color}
                  onChange={(e) =>
                    onUpdateElement(single.id, {shadow: {...shadow, color: e.target.value}})
                  }
                  className="h-6 w-full cursor-pointer rounded border border-slate-300 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="mb-0.5 block text-[10px] text-slate-500">Blur</label>
                <input
                  type="number"
                  min={0}
                  max={48}
                  disabled={disabled}
                  value={shadow.blur}
                  onChange={(e) =>
                    onUpdateElement(single.id, {
                      shadow: {...shadow, blur: Math.max(0, Math.min(48, Number(e.target.value) || 0))},
                    })
                  }
                  className="h-6 w-full rounded border border-slate-300 bg-white px-1.5 text-[11px] tabular-nums dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="mb-0.5 block text-[10px] text-slate-500">Y Offset</label>
                <input
                  type="number"
                  min={-24}
                  max={32}
                  disabled={disabled}
                  value={shadow.offsetY}
                  onChange={(e) =>
                    onUpdateElement(single.id, {
                      shadow: {
                        ...shadow,
                        offsetY: Math.max(-24, Math.min(32, Number(e.target.value) || 0)),
                      },
                    })
                  }
                  className="h-6 w-full rounded border border-slate-300 bg-white px-1.5 text-[11px] tabular-nums dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            </div>
          </div>
        )}
      </div>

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
                onUpdateElement(single.id, {
                  rotation: (((Number(e.target.value) || 0) % 360) + 360) % 360,
                })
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
    </>
  );
};
