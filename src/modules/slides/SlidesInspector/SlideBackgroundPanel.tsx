import React, {useRef} from 'react';
import {Image as ImageIcon, Plus, Trash2} from 'lucide-react';
import {processImageFileForSlide} from '../slidesClipboard';
import {getSlideTheme} from '../slidesPure';
import {
  SLIDE_GRADIENT_PRESETS,
  getThemeColorSwatches,
} from '../slidesShapes';
import {getSlideDimensions} from '../slidesTextFit';
import type {
  SlideAspectRatio,
  SlideGuide,
  SlideItem,
  SlideMasterSettings,
  SlideSection,
  SlideTransitionKind,
} from '../slidesTypes';

interface SlideBackgroundPanelProps {
  slide: SlideItem;
  themeId?: string;
  sections?: SlideSection[];
  aspectRatio?: SlideAspectRatio;
  master: SlideMasterSettings;
  readOnly?: boolean;
  onUpdateSlide: (patch: Partial<SlideItem>) => void;
  onUpdateMaster: (patch: Partial<SlideMasterSettings>) => void;
}

export const SlideBackgroundPanel: React.FC<SlideBackgroundPanelProps> = ({
  slide,
  themeId = 'executive-slate',
  sections = [],
  aspectRatio = '16:9',
  master,
  readOnly = false,
  onUpdateSlide,
  onUpdateMaster,
}) => {
  const bgFileInputRef = useRef<HTMLInputElement | null>(null);
  const dims = getSlideDimensions(aspectRatio);
  const theme = getSlideTheme(themeId);
  const swatches = getThemeColorSwatches(theme);
  const guides = slide.guides ?? [];

  const bgMode: 'solid' | 'gradient' = slide.backgroundGradient ? 'gradient' : 'solid';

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

  const handleUploadBgImage = async (file: File) => {
    try {
      const processed = await processImageFileForSlide(file);
      onUpdateSlide({
        backgroundImage: {
          src: processed.dataUrl,
          fit: 'cover',
          opacity: 1,
        },
      });
    } catch {
      // Ignore invalid image files silently
    }
  };

  return (
    <div className="space-y-3.5 p-3 text-xs">
      <input
        ref={bgFileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleUploadBgImage(f);
          e.target.value = '';
        }}
      />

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

      {/* Background Fill: Solid vs Linear Gradient */}
      <div className="space-y-2 border-t border-slate-200 pt-2.5 dark:border-slate-800">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-slate-700 dark:text-slate-200">Slide Background</span>
          <div className="inline-flex rounded-md border border-slate-200 p-0.5 text-[10px] dark:border-slate-700">
            <button
              type="button"
              disabled={readOnly}
              onClick={() => onUpdateSlide({backgroundGradient: undefined})}
              className={`rounded px-1.5 py-0.5 ${
                bgMode === 'solid'
                  ? 'bg-orange-600 font-semibold text-white'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
              }`}
            >
              Solid
            </button>
            <button
              type="button"
              disabled={readOnly}
              onClick={() =>
                onUpdateSlide({
                  backgroundGradient: slide.backgroundGradient ?? {
                    type: 'linear',
                    from: slide.background || theme.background,
                    to: theme.surface,
                    angle: 135,
                  },
                })
              }
              className={`rounded px-1.5 py-0.5 ${
                bgMode === 'gradient'
                  ? 'bg-orange-600 font-semibold text-white'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
              }`}
            >
              Gradient
            </button>
          </div>
        </div>

        {bgMode === 'solid' ? (
          <>
            <div className="flex items-center gap-2">
              <input
                type="color"
                disabled={readOnly}
                aria-label="Inspector slide background"
                value={slide.background}
                onChange={(e) =>
                  onUpdateSlide({background: e.target.value, backgroundGradient: undefined})
                }
                className="h-8 w-10 cursor-pointer rounded border border-slate-300 bg-transparent dark:border-slate-700"
              />
              <span className="font-mono text-slate-600 dark:text-slate-300">
                {slide.background.toUpperCase()}
              </span>
            </div>
            <div className="flex flex-wrap gap-1">
              {swatches.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  disabled={readOnly}
                  title={`Set background ${hex}`}
                  aria-label={`Set slide background ${hex}`}
                  onClick={() => onUpdateSlide({background: hex, backgroundGradient: undefined})}
                  className="h-5 w-5 rounded border border-black/15 transition-transform hover:scale-110"
                  style={{backgroundColor: hex}}
                />
              ))}
            </div>
          </>
        ) : (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-0.5 block text-[10px] text-slate-500">From</label>
                <input
                  type="color"
                  disabled={readOnly}
                  aria-label="Gradient start color"
                  value={slide.backgroundGradient?.from ?? '#0F172A'}
                  onChange={(e) =>
                    onUpdateSlide({
                      backgroundGradient: {
                        type: 'linear',
                        from: e.target.value,
                        to: slide.backgroundGradient?.to ?? '#1D4ED8',
                        angle: slide.backgroundGradient?.angle ?? 135,
                      },
                    })
                  }
                  className="h-7 w-full cursor-pointer rounded border border-slate-300 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="mb-0.5 block text-[10px] text-slate-500">To</label>
                <input
                  type="color"
                  disabled={readOnly}
                  aria-label="Gradient end color"
                  value={slide.backgroundGradient?.to ?? '#1D4ED8'}
                  onChange={(e) =>
                    onUpdateSlide({
                      backgroundGradient: {
                        type: 'linear',
                        from: slide.backgroundGradient?.from ?? '#0F172A',
                        to: e.target.value,
                        angle: slide.backgroundGradient?.angle ?? 135,
                      },
                    })
                  }
                  className="h-7 w-full cursor-pointer rounded border border-slate-300 dark:border-slate-700"
                />
              </div>
            </div>
            <div>
              <div className="mb-0.5 flex justify-between text-[10px] text-slate-500">
                <span>Angle</span>
                <span className="font-mono">{Math.round(slide.backgroundGradient?.angle ?? 135)}°</span>
              </div>
              <input
                type="range"
                min={0}
                max={360}
                step={15}
                disabled={readOnly}
                aria-label="Background gradient angle"
                value={slide.backgroundGradient?.angle ?? 135}
                onChange={(e) =>
                  onUpdateSlide({
                    backgroundGradient: {
                      type: 'linear',
                      from: slide.backgroundGradient?.from ?? '#0F172A',
                      to: slide.backgroundGradient?.to ?? '#1D4ED8',
                      angle: Number(e.target.value),
                    },
                  })
                }
                className="w-full accent-orange-600"
              />
            </div>
            <div className="grid grid-cols-3 gap-1">
              {SLIDE_GRADIENT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  disabled={readOnly}
                  title={preset.label}
                  onClick={() => onUpdateSlide({backgroundGradient: {...preset.gradient}})}
                  className="h-6 rounded border border-black/15 text-[9px] font-semibold text-white shadow-2xs transition-transform hover:scale-[1.03]"
                  style={{
                    background: `linear-gradient(${preset.gradient.angle}deg, ${preset.gradient.from}, ${preset.gradient.to})`,
                  }}
                >
                  <span className="sr-only">{preset.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Background Image */}
        <div className="space-y-1.5 pt-1">
          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              disabled={readOnly}
              onClick={() => bgFileInputRef.current?.click()}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            >
              <ImageIcon className="h-3 w-3" />
              {slide.backgroundImage ? 'Change BG Image…' : 'Background Image…'}
            </button>
            {slide.backgroundImage && !readOnly && (
              <button
                type="button"
                onClick={() => onUpdateSlide({backgroundImage: undefined})}
                title="Remove background image"
                aria-label="Remove background image"
                className="rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
              >
                Clear
              </button>
            )}
          </div>
          {slide.backgroundImage && (
            <div className="grid grid-cols-2 gap-2 pt-0.5">
              <div>
                <label className="mb-0.5 block text-[10px] text-slate-500">Fit</label>
                <select
                  disabled={readOnly}
                  value={slide.backgroundImage.fit ?? 'cover'}
                  onChange={(e) =>
                    onUpdateSlide({
                      backgroundImage: {
                        ...slide.backgroundImage,
                        fit: e.target.value as 'cover' | 'contain',
                      },
                    })
                  }
                  className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="cover">Cover</option>
                  <option value="contain">Contain</option>
                </select>
              </div>
              <div>
                <label className="mb-0.5 block text-[10px] text-slate-500">
                  Opacity ({Math.round((slide.backgroundImage.opacity ?? 1) * 100)}%)
                </label>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  disabled={readOnly}
                  value={slide.backgroundImage.opacity ?? 1}
                  onChange={(e) =>
                    onUpdateSlide({
                      backgroundImage: {
                        ...slide.backgroundImage,
                        opacity: Number(e.target.value),
                      },
                    })
                  }
                  className="mt-1 w-full accent-orange-600"
                />
              </div>
            </div>
          )}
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
};
