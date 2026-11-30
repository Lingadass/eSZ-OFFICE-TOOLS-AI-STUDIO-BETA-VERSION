import React, {memo, useEffect, useRef, useState} from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  FolderPlus,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {SlideSvgRenderer} from './SlidesCanvas';
import {getSlideDimensions} from './slidesTextFit';
import type {
  SlideAspectRatio,
  SlideItem,
  SlideLayoutKind,
  SlideMasterSettings,
  SlideSection,
} from './slidesTypes';

interface LazySlideThumbnailProps {
  slide: SlideItem;
  slideIndex: number;
  slideCount: number;
  themeId: string;
  aspectRatio: SlideAspectRatio;
  master: SlideMasterSettings;
  assets?: Record<string, string>;
  eager?: boolean;
}

export const LazySlideThumbnail: React.FC<LazySlideThumbnailProps> = memo(
  ({slide, slideIndex, slideCount, themeId, aspectRatio, master, assets, eager = false}) => {
    const hostRef = useRef<HTMLDivElement>(null);
    const [visible, setVisible] = useState(eager || slideIndex < 12);

    useEffect(() => {
      if (visible) return;
      const el = hostRef.current;
      if (!el || typeof IntersectionObserver === 'undefined') {
        setVisible(true);
        return;
      }
      const obs = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            setVisible(true);
            obs.disconnect();
          }
        },
        {rootMargin: '220px 0px'},
      );
      obs.observe(el);
      return () => obs.disconnect();
    }, [visible]);

    const dims = getSlideDimensions(aspectRatio);

    return (
      <div
        ref={hostRef}
        className={`relative block ${dims.cssAspect} w-full overflow-hidden rounded border border-slate-200 bg-white dark:border-slate-700`}
      >
        {visible ? (
          <SlideSvgRenderer
            slide={slide}
            slideIndex={slideIndex}
            slideCount={slideCount}
            themeId={themeId}
            aspectRatio={aspectRatio}
            master={master}
            assets={assets}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-slate-100 text-[10px] font-medium text-slate-400 dark:bg-slate-900">
            Slide {slideIndex + 1}
          </div>
        )}
        {slide.hidden && (
          <div
            aria-label="Hidden slide"
            className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-900/35"
          >
            <span className="inline-flex items-center gap-1 rounded bg-slate-900/85 px-1.5 py-0.5 text-[10px] font-semibold text-white">
              <EyeOff className="h-3 w-3" />
              Hidden
            </span>
          </div>
        )}
      </div>
    );
  },
);
LazySlideThumbnail.displayName = 'LazySlideThumbnail';

export interface SlideFilmstripProps {
  slides: SlideItem[];
  activeSlideId: string;
  selectedSlideIds?: string[];
  sections?: SlideSection[];
  themeId: string;
  aspectRatio?: SlideAspectRatio;
  master: SlideMasterSettings;
  assets?: Record<string, string>;
  onSelectSlide: (id: string, opts?: {shiftKey?: boolean; metaOrCtrlKey?: boolean}) => void;
  onAddSlide: (layout: SlideLayoutKind) => void;
  onDuplicateSlide: (id: string) => void;
  onDeleteSlide: (id: string) => void;
  onToggleHideSlide?: (id: string) => void;
  onReorderSlides: (fromIndex: number, toIndex: number) => void;
  onMoveSlides?: (slideIds: string[], targetIndex: number) => void;
  onAddSection?: (beforeSlideId: string) => void;
  onRenameSection?: (sectionId: string, name: string) => void;
  onToggleSectionCollapse?: (sectionId: string) => void;
  onDeleteSection?: (sectionId: string) => void;
  onContextMenuSlide?: (slideId: string, clientX: number, clientY: number) => void;
  onCloseMobile?: () => void;
  readOnly?: boolean;
}

export const SlideFilmstrip: React.FC<SlideFilmstripProps> = ({
  slides,
  activeSlideId,
  selectedSlideIds,
  sections = [],
  themeId,
  aspectRatio = '16:9',
  master,
  assets,
  onSelectSlide,
  onAddSlide,
  onDuplicateSlide,
  onDeleteSlide,
  onToggleHideSlide,
  onReorderSlides,
  onMoveSlides,
  onAddSection,
  onRenameSection,
  onToggleSectionCollapse,
  onDeleteSection,
  onContextMenuSlide,
  onCloseMobile,
  readOnly = false,
}) => {
  const [dragSlideIds, setDragSlideIds] = useState<string[] | null>(null);
  const [dragFromIdx, setDragFromIdx] = useState<number | null>(null);
  const [dropTargetIdx, setDropTargetIdx] = useState<number | null>(null);
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [editingSectionName, setEditingSectionName] = useState('');
  const longPressTimerRef = useRef<number | null>(null);

  const selectedSet = new Set(
    selectedSlideIds && selectedSlideIds.length > 0 ? selectedSlideIds : [activeSlideId],
  );
  const sectionById = new Map(sections.map((s) => [s.id, s]));

  // Build ordered render rows so sections appear as collapsible headers above their slides
  const renderedSections = new Set<string>();

  const commitSectionRename = (sectionId: string) => {
    const trimmed = editingSectionName.trim();
    if (trimmed && onRenameSection) {
      onRenameSection(sectionId, trimmed);
    }
    setEditingSectionId(null);
  };

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  return (
    <aside
      aria-label="Slide thumbnails"
      data-testid="slides-filmstrip"
      className="flex h-full w-56 shrink-0 flex-col border-r border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="flex items-center justify-between border-b border-slate-200 px-2.5 py-2 dark:border-slate-800">
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
          Slides ({slides.length})
          {selectedSet.size > 1 && (
            <span className="ml-1 font-normal text-orange-600 dark:text-orange-400">
              · {selectedSet.size} sel
            </span>
          )}
        </span>
        <div className="flex items-center gap-1">
          {!readOnly && onAddSection && (
            <button
              type="button"
              onClick={() => onAddSection(activeSlideId)}
              title="Add section at current slide"
              aria-label="Add slide section"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
          )}
          {!readOnly && (
            <button
              type="button"
              onClick={() => onAddSlide('title-content')}
              aria-label="Add new slide to filmstrip"
              className="inline-flex h-7 items-center gap-1 rounded-md bg-orange-600 px-2 text-xs font-semibold text-white hover:bg-orange-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Slide
            </button>
          )}
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close slides panel"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 md:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto p-2.5">
        {slides.map((slide, idx) => {
          const section = slide.sectionId ? sectionById.get(slide.sectionId) : undefined;
          const showSectionHeader = Boolean(section && !renderedSections.has(section.id));
          if (section) renderedSections.add(section.id);

          const isCollapsed = Boolean(section?.collapsed);
          const sectionSlideCount = section
            ? slides.filter((s) => s.sectionId === section.id).length
            : 0;

          const active = slide.id === activeSlideId;
          const isSelected = selectedSet.has(slide.id);
          const showDropBefore = dropTargetIdx === idx;

          return (
            <React.Fragment key={slide.id}>
              {showSectionHeader && section && (
                <div className="flex items-center justify-between gap-1 rounded-md border border-slate-200 bg-slate-100 px-1.5 py-1 text-[11px] font-semibold text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
                  <button
                    type="button"
                    onClick={() => onToggleSectionCollapse?.(section.id)}
                    aria-label={isCollapsed ? `Expand section ${section.name}` : `Collapse section ${section.name}`}
                    className="inline-flex min-w-0 flex-1 items-center gap-1 text-left"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    )}
                    {editingSectionId === section.id ? (
                      <input
                        type="text"
                        autoFocus
                        value={editingSectionName}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setEditingSectionName(e.target.value)}
                        onBlur={() => commitSectionRename(section.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitSectionRename(section.id);
                          if (e.key === 'Escape') setEditingSectionId(null);
                        }}
                        className="w-full rounded border border-orange-400 bg-white px-1 py-0.5 text-[11px] font-medium text-slate-900 outline-none dark:bg-slate-900 dark:text-slate-100"
                      />
                    ) : (
                      <span
                        onDoubleClick={(e) => {
                          if (readOnly || !onRenameSection) return;
                          e.stopPropagation();
                          setEditingSectionId(section.id);
                          setEditingSectionName(section.name);
                        }}
                        className="truncate"
                      >
                        {section.name}
                      </span>
                    )}
                    <span className="shrink-0 font-mono text-[10px] font-normal text-slate-400">
                      ({sectionSlideCount})
                    </span>
                  </button>
                  {!readOnly && editingSectionId !== section.id && (
                    <div className="flex shrink-0 items-center gap-0.5">
                      {onRenameSection && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSectionId(section.id);
                            setEditingSectionName(section.name);
                          }}
                          aria-label={`Rename section ${section.name}`}
                          className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-800"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                      )}
                      {onDeleteSection && (
                        <button
                          type="button"
                          onClick={() => onDeleteSection(section.id)}
                          aria-label={`Delete section ${section.name}`}
                          className="rounded p-0.5 text-slate-400 hover:bg-rose-100 hover:text-rose-600 dark:hover:bg-rose-950"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {!isCollapsed && (
                <div
                  draggable={!readOnly}
                  onDragStart={(e) => {
                    if (readOnly) return;
                    const moving = isSelected ? Array.from(selectedSet) : [slide.id];
                    setDragSlideIds(moving);
                    setDragFromIdx(idx);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragOver={(e) => {
                    if (readOnly) return;
                    e.preventDefault();
                    setDropTargetIdx(idx);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (!readOnly) {
                      if (onMoveSlides && dragSlideIds && dragSlideIds.length > 0) {
                        onMoveSlides(dragSlideIds, idx);
                      } else if (dragFromIdx !== null && dragFromIdx !== idx) {
                        onReorderSlides(dragFromIdx, idx);
                      }
                    }
                    setDragSlideIds(null);
                    setDragFromIdx(null);
                    setDropTargetIdx(null);
                  }}
                  onDragEnd={() => {
                    setDragSlideIds(null);
                    setDragFromIdx(null);
                    setDropTargetIdx(null);
                  }}
                  onContextMenu={(e) => {
                    if (!onContextMenuSlide) return;
                    e.preventDefault();
                    onContextMenuSlide(slide.id, e.clientX, e.clientY);
                  }}
                  onTouchStart={(e) => {
                    if (!onContextMenuSlide || e.touches.length !== 1) return;
                    const t = e.touches[0];
                    const cx = t.clientX;
                    const cy = t.clientY;
                    clearLongPress();
                    longPressTimerRef.current = window.setTimeout(() => {
                      onContextMenuSlide(slide.id, cx, cy);
                    }, 550);
                  }}
                  onTouchMove={clearLongPress}
                  onTouchEnd={clearLongPress}
                  className={`group relative rounded-lg border p-1.5 transition-colors ${
                    showDropBefore
                      ? 'border-t-2 border-t-orange-500'
                      : ''
                  } ${
                    active
                      ? 'border-orange-500 bg-orange-50/80 ring-1 ring-orange-400/40 dark:border-orange-500 dark:bg-orange-950/30'
                      : isSelected
                        ? 'border-orange-300 bg-orange-50/40 dark:border-orange-700 dark:bg-orange-950/20'
                        : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950 dark:hover:border-slate-700'
                  } ${slide.hidden ? 'opacity-65' : ''}`}
                >
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="flex min-w-0 items-center gap-1 font-mono font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                      <span>{idx + 1}</span>
                      {slide.name && (
                        <span className="truncate font-sans text-[10px] font-normal text-slate-500 dark:text-slate-400">
                          {slide.name}
                        </span>
                      )}
                    </span>
                    {!readOnly && (
                      <div className="flex items-center gap-0.5 opacity-80 group-hover:opacity-100">
                        {onToggleHideSlide && (
                          <button
                            type="button"
                            onClick={() => onToggleHideSlide(slide.id)}
                            title={slide.hidden ? 'Unhide slide' : 'Hide slide in slideshow'}
                            aria-label={slide.hidden ? `Unhide slide ${idx + 1}` : `Hide slide ${idx + 1}`}
                            className={`rounded p-0.5 hover:bg-slate-200 dark:hover:bg-slate-800 ${
                              slide.hidden ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500'
                            }`}
                          >
                            {slide.hidden ? (
                              <Eye className="h-3 w-3" />
                            ) : (
                              <EyeOff className="h-3 w-3" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => onReorderSlides(idx, idx - 1)}
                          aria-label={`Move slide ${idx + 1} up`}
                          className="rounded p-0.5 text-slate-500 hover:bg-slate-200 disabled:opacity-30 dark:hover:bg-slate-800"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === slides.length - 1}
                          onClick={() => onReorderSlides(idx, idx + 1)}
                          aria-label={`Move slide ${idx + 1} down`}
                          className="rounded p-0.5 text-slate-500 hover:bg-slate-200 disabled:opacity-30 dark:hover:bg-slate-800"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicateSlide(slide.id)}
                          aria-label={`Duplicate slide ${idx + 1}`}
                          className="rounded p-0.5 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={slides.length <= 1}
                          onClick={() => onDeleteSlide(slide.id)}
                          aria-label={`Delete slide ${idx + 1}`}
                          className="rounded p-0.5 text-slate-500 hover:bg-rose-100 hover:text-rose-600 disabled:opacity-30 dark:hover:bg-rose-950/60"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={(e) =>
                      onSelectSlide(slide.id, {
                        shiftKey: e.shiftKey,
                        metaOrCtrlKey: e.metaKey || e.ctrlKey,
                      })
                    }
                    aria-label={`Select slide ${idx + 1}`}
                    aria-current={active ? 'page' : undefined}
                    className="block w-full text-left"
                  >
                    <LazySlideThumbnail
                      slide={slide}
                      slideIndex={idx}
                      slideCount={slides.length}
                      themeId={themeId}
                      aspectRatio={aspectRatio}
                      master={master}
                      assets={assets}
                    />
                  </button>
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>
    </aside>
  );
};
