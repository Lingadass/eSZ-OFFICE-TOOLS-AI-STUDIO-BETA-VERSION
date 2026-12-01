import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Check, ChevronDown, Search, SlidersHorizontal} from 'lucide-react';
import {
  SLIDE_FONT_CATALOG,
  cleanSlideFontName,
  getSlideFontStatus,
  resolveSlideFontStack,
} from './slidesFonts';

export interface SlidesFontPickerProps {
  value: string;
  disabled?: boolean;
  deckFonts?: readonly string[];
  recentFonts?: readonly string[];
  customFonts?: readonly string[];
  widthClass?: string;
  ariaLabel?: string;
  onChange: (family: string) => void;
  onOpenFontsDialog?: () => void;
}

interface FontPickerGroup {
  id: string;
  label: string;
  items: string[];
}

export const SlidesFontPicker: React.FC<SlidesFontPickerProps> = ({
  value,
  disabled = false,
  deckFonts = [],
  recentFonts = [],
  customFonts = [],
  widthClass = 'w-32',
  ariaLabel = 'Text font family',
  onChange,
  onOpenFontsDialog,
}) => {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [menuPos, setMenuPos] = useState<{left: number; top: number; maxHeight: number} | null>(
    null,
  );
  const [query, setQuery] = useState('');
  const [highlightIndex, setHighlightIndex] = useState(0);

  const activeClean = cleanSlideFontName(value) || 'Carlito';
  const activeLower = activeClean.toLowerCase();

  const groups = useMemo<FontPickerGroup[]>(() => {
    const q = query.trim().toLowerCase();
    const matches = (name: string) => !q || name.toLowerCase().includes(q);

    const dedupeList = (list: readonly string[]) => {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const raw of list) {
        const clean = cleanSlideFontName(raw);
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        if (matches(clean)) out.push(clean);
      }
      return out;
    };

    const result: FontPickerGroup[] = [];

    const docItems = dedupeList(deckFonts);
    if (docItems.length > 0) {
      result.push({id: 'deck', label: 'Document Fonts', items: docItems});
    }

    const recentItems = dedupeList(recentFonts);
    if (recentItems.length > 0) {
      result.push({id: 'recent', label: 'Recent', items: recentItems});
    }

    const customItems = dedupeList(customFonts);
    if (customItems.length > 0) {
      result.push({id: 'custom', label: 'Custom Fonts (Local)', items: customItems});
    }

    const offlineItems = dedupeList(
      SLIDE_FONT_CATALOG.filter((e) => e.group === 'office' || e.group === 'bundled').map(
        (e) => e.family,
      ),
    );
    if (offlineItems.length > 0) {
      result.push({id: 'offline', label: 'Office & Offline Bundled', items: offlineItems});
    }

    const systemItems = dedupeList(
      SLIDE_FONT_CATALOG.filter((e) => e.group === 'system').map((e) => e.family),
    );
    if (systemItems.length > 0) {
      result.push({id: 'system', label: 'Classic & System', items: systemItems});
    }

    return result;
  }, [customFonts, deckFonts, query, recentFonts]);

  const flatItems = useMemo(() => {
    const out: Array<{groupId: string; family: string}> = [];
    for (const g of groups) {
      for (const fam of g.items) {
        out.push({groupId: g.id, family: fam});
      }
    }
    return out;
  }, [groups]);

  useEffect(() => {
    if (!menuPos) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) {
        return;
      }
      setMenuPos(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuPos(null);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuPos]);

  useEffect(() => {
    setHighlightIndex(0);
  }, [query]);

  const toggleOpen = () => {
    if (disabled) return;
    if (menuPos) {
      setMenuPos(null);
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const popW = 276;
    const left = Math.max(12, Math.min(vw - popW - 12, rect.left));
    const spaceBelow = vh - rect.bottom - 16;
    const maxHeight = Math.max(220, Math.min(380, spaceBelow));
    const top =
      spaceBelow >= 220 ? rect.bottom + 6 : Math.max(12, rect.top - Math.min(360, rect.top - 16));
    setQuery('');
    setHighlightIndex(0);
    setMenuPos({left, top, maxHeight});
  };

  const handleSelect = (family: string) => {
    onChange(family);
    setMenuPos(null);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (flatItems.length > 0) {
        setHighlightIndex((idx) => (idx + 1) % flatItems.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (flatItems.length > 0) {
        setHighlightIndex((idx) => (idx - 1 + flatItems.length) % flatItems.length);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const picked = flatItems[highlightIndex];
      if (picked) {
        handleSelect(picked.family);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setMenuPos(null);
    }
  };

  let runningFlatIndex = -1;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={Boolean(menuPos)}
        onMouseDown={(e) => e.preventDefault()}
        onClick={toggleOpen}
        title={`Font: ${activeClean}`}
        className={`inline-flex h-7 ${widthClass} shrink-0 items-center justify-between gap-1 rounded border border-slate-200 bg-slate-50 px-2 text-left text-xs text-slate-800 transition-colors hover:bg-slate-100 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800`}
      >
        <span
          className="truncate"
          style={{fontFamily: resolveSlideFontStack(activeClean, customFonts)}}
        >
          {activeClean}
        </span>
        <ChevronDown className="h-3 w-3 shrink-0 opacity-65" />
      </button>

      {menuPos && (
        <div
          ref={menuRef}
          role="dialog"
          aria-label="Choose font family"
          data-slides-format-ui="true"
          style={{left: menuPos.left, top: menuPos.top}}
          className="fixed z-50 flex w-[276px] flex-col rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900"
        >
          <div className="border-b border-slate-100 p-2 dark:border-slate-800">
            <div className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 dark:border-slate-700 dark:bg-slate-950">
              <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <input
                ref={searchInputRef}
                type="text"
                aria-label="Search fonts"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="Search fonts..."
                className="w-full bg-transparent text-xs text-slate-800 outline-none placeholder:text-slate-400 dark:text-slate-100"
              />
            </div>
          </div>

          <div
            role="listbox"
            aria-label="Available slide fonts"
            style={{maxHeight: Math.max(150, menuPos.maxHeight - 88)}}
            className="overflow-y-auto py-1"
          >
            {groups.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-slate-400">
                No matching fonts
              </div>
            ) : (
              groups.map((group) => (
                <div key={group.id} className="mb-1 last:mb-0">
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                    {group.label}
                  </div>
                  {group.items.map((fam) => {
                    runningFlatIndex += 1;
                    const itemIndex = runningFlatIndex;
                    const isSelected = fam.toLowerCase() === activeLower;
                    const isHighlighted = itemIndex === highlightIndex;
                    const info = getSlideFontStatus(fam, customFonts);
                    const shortBadge =
                      info.status === 'custom'
                        ? 'Custom'
                        : info.status === 'bundled'
                          ? 'Offline'
                          : info.status === 'metric-mapped'
                            ? 'Mapped'
                            : null;

                    return (
                      <button
                        key={`${group.id}-${fam}`}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => setHighlightIndex(itemIndex)}
                        onClick={() => handleSelect(fam)}
                        className={`flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors ${
                          isSelected
                            ? 'bg-orange-50 text-orange-800 dark:bg-orange-950/60 dark:text-orange-200'
                            : isHighlighted
                              ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                              : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                            {isSelected && <Check className="h-3 w-3 text-orange-600 dark:text-orange-400" />}
                          </span>
                          <span
                            className="truncate text-[13px]"
                            style={{fontFamily: resolveSlideFontStack(fam, customFonts)}}
                          >
                            {fam}
                          </span>
                        </span>
                        {shortBadge && (
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold ${
                              info.status === 'custom'
                                ? 'bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300'
                                : info.status === 'bundled'
                                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                            }`}
                          >
                            {shortBadge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>

          {onOpenFontsDialog && (
            <div className="border-t border-slate-100 p-1.5 dark:border-slate-800">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setMenuPos(null);
                  onOpenFontsDialog();
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold text-orange-700 hover:bg-orange-50 dark:text-orange-300 dark:hover:bg-orange-950/40"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Manage &amp; Replace Fonts...
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
};
