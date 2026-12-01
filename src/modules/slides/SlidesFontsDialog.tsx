import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ShieldCheck,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import type {StoredCustomFont} from './slidesCustomFonts';
import {
  SLIDE_FONT_CATALOG,
  collectDeckFonts,
  detectMissingDeckFonts,
  resolveSlideFontStack,
} from './slidesFonts';
import type {PresentationDeck} from './slidesTypes';
import {useSlidesModalA11y} from './useSlidesModalA11y';

export interface SlidesFontsDialogProps {
  open: boolean;
  deck: PresentationDeck;
  customFonts: StoredCustomFont[];
  readOnly?: boolean;
  onClose: () => void;
  onReplaceDeckFont: (fromFont: string, toFont: string) => number;
  onUploadCustomFont: (
    fileName: string,
    bytes: Uint8Array,
    familyOverride?: string,
  ) => Promise<{ok: boolean; error?: string; family?: string}>;
  onDeleteCustomFont: (id: string) => Promise<void>;
}

function formatByteSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

const SlidesFontsDialog: React.FC<SlidesFontsDialogProps> = ({
  open,
  deck,
  customFonts,
  readOnly = false,
  onClose,
  onReplaceDeckFont,
  onUploadCustomFont,
  onDeleteCustomFont,
}) => {
  const [tab, setTab] = useState<'deck' | 'custom'>('deck');
  const [replaceTargets, setReplaceTargets] = useState<Record<string, string>>({});
  const [replaceMessage, setReplaceMessage] = useState<string | null>(null);
  const [familyOverride, setFamilyOverride] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadBusy, setUploadBusy] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useSlidesModalA11y({
    open,
    containerRef: dialogRef,
    busy: uploadBusy,
    onClose,
  });

  useEffect(() => {
    if (open) {
      setReplaceMessage(null);
      setUploadError(null);
      requestAnimationFrame(() => closeBtnRef.current?.focus());
    }
  }, [open]);

  const customFamilyNames = useMemo(() => customFonts.map((f) => f.family), [customFonts]);
  const deckFonts = useMemo(
    () => collectDeckFonts(deck, customFamilyNames),
    [customFamilyNames, deck],
  );
  const missingFonts = useMemo(
    () => detectMissingDeckFonts(deck, customFamilyNames),
    [customFamilyNames, deck],
  );

  const targetChoices = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const f of [
      ...customFamilyNames,
      ...SLIDE_FONT_CATALOG.map((c) => c.family),
    ]) {
      const k = f.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      list.push(f);
    }
    return list;
  }, [customFamilyNames]);

  if (!open) return null;

  const handleApplyReplace = (fromFont: string, defaultTarget: string) => {
    if (readOnly) return;
    const toFont = replaceTargets[fromFont] || defaultTarget;
    if (!toFont || toFont.toLowerCase() === fromFont.toLowerCase()) return;
    const count = onReplaceDeckFont(fromFont, toFont);
    if (count > 0) {
      setReplaceMessage(
        `Replaced "${fromFont}" with "${toFont}" across ${count} text reference${count === 1 ? '' : 's'} (Ctrl+Z to undo).`,
      );
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);
    setUploadBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const res = await onUploadCustomFont(file.name, bytes, familyOverride.trim() || undefined);
      if (!res.ok) {
        setUploadError(res.error || 'Could not import font.');
      } else {
        setFamilyOverride('');
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to read font file.');
    } finally {
      setUploadBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !uploadBusy) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="slides-fonts-dialog-title"
        className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Type className="h-4 w-4 text-orange-600 dark:text-orange-400" />
            <h2
              id="slides-fonts-dialog-title"
              className="text-sm font-semibold text-slate-900 dark:text-slate-100"
            >
              Manage &amp; Replace Fonts
            </h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            disabled={uploadBusy}
            onClick={onClose}
            aria-label="Close fonts dialog"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div
          role="tablist"
          aria-label="Font manager sections"
          className="flex items-center gap-1 border-b border-slate-200 bg-slate-50 px-5 pt-2 dark:border-slate-800 dark:bg-slate-950/60"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'deck'}
            onClick={() => setTab('deck')}
            className={`rounded-t-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              tab === 'deck'
                ? 'border-b-2 border-orange-600 bg-white text-orange-700 dark:border-orange-400 dark:bg-slate-900 dark:text-orange-300'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Deck Fonts ({deckFonts.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'custom'}
            onClick={() => setTab('custom')}
            className={`rounded-t-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              tab === 'custom'
                ? 'border-b-2 border-orange-600 bg-white text-orange-700 dark:border-orange-400 dark:bg-slate-900 dark:text-orange-300'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Custom Local Fonts ({customFonts.length})
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'deck' ? (
            <div className="space-y-4">
              {missingFonts.length > 0 ? (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div>
                    <div className="font-semibold">
                      {missingFonts.length} font{missingFonts.length === 1 ? '' : 's'} not bundled
                      offline
                    </div>
                    <p className="mt-0.5 text-[11px] opacity-90">
                      Non-bundled fonts render with a close offline fallback and embed a metric
                      substitute in PDF export. Replace them across the deck below or upload a
                      local font file in the Custom Local Fonts tab.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    All fonts in this deck are bundled offline, metric-mapped, or locally installed.
                  </span>
                </div>
              )}

              {replaceMessage && (
                <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-medium text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-200">
                  {replaceMessage}
                </div>
              )}

              {deckFonts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 py-8 text-center text-xs text-slate-500 dark:border-slate-700">
                  No text elements in this presentation yet.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {deckFonts.map((item) => {
                    const defaultTarget =
                      item.substitute && item.substitute.toLowerCase() !== item.family.toLowerCase()
                        ? item.substitute
                        : targetChoices.find(
                            (c) => c.toLowerCase() !== item.family.toLowerCase(),
                          ) || 'Carlito';
                    const chosenTarget = replaceTargets[item.family] ?? defaultTarget;
                    const slidesPreview =
                      item.slideIndices.length <= 4
                        ? item.slideIndices.map((i) => i + 1).join(', ')
                        : `${item.slideIndices.slice(0, 3).map((i) => i + 1).join(', ')} +${
                            item.slideIndices.length - 3
                          }`;

                    return (
                      <div
                        key={item.family}
                        className="flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-950/50"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100"
                              style={{
                                fontFamily: resolveSlideFontStack(item.family, customFamilyNames),
                              }}
                            >
                              {item.family}
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                item.status === 'bundled'
                                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : item.status === 'metric-mapped'
                                    ? 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                                    : item.status === 'custom'
                                      ? 'bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300'
                                      : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                              }`}
                            >
                              {item.badge}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {item.count} use{item.count === 1 ? '' : 's'} · Slide
                            {item.slideIndices.length === 1 ? '' : 's'} {slidesPreview}
                          </div>
                        </div>

                        {!readOnly && (
                          <div className="flex shrink-0 items-center gap-1.5">
                            <ArrowRight className="hidden h-3.5 w-3.5 text-slate-400 sm:block" />
                            <select
                              aria-label={`Replace ${item.family} with`}
                              value={chosenTarget}
                              onChange={(e) =>
                                setReplaceTargets((prev) => ({
                                  ...prev,
                                  [item.family]: e.target.value,
                                }))
                              }
                              className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                            >
                              {targetChoices.map((choice) => (
                                <option key={choice} value={choice}>
                                  {choice}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={chosenTarget.toLowerCase() === item.family.toLowerCase()}
                              onClick={() => handleApplyReplace(item.family, defaultTarget)}
                              className="h-8 rounded-md bg-orange-600 px-2.5 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-40"
                            >
                              Replace
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    100% Local &amp; Offline Custom Fonts
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                    Import .ttf, .otf, or .woff2 font files (up to 5 MB). Fonts are stored locally
                    in IndexedDB on this device, embedded in PDF export (.ttf/.otf), and never sent
                    to any server.
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-2 rounded-xl border border-slate-200 p-3 sm:flex-row sm:items-end dark:border-slate-800">
                <div className="min-w-0 flex-1">
                  <label
                    htmlFor="slides-custom-font-name"
                    className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300"
                  >
                    Optional Display Name (defaults to filename)
                  </label>
                  <input
                    id="slides-custom-font-name"
                    type="text"
                    maxLength={64}
                    value={familyOverride}
                    onChange={(e) => {
                      setFamilyOverride(e.target.value);
                      setUploadError(null);
                    }}
                    placeholder="e.g. Brand Display Sans"
                    className="h-8 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".ttf,.otf,.woff2,font/ttf,font/otf,font/woff2"
                  className="hidden"
                  onChange={(e) => void handleFileChange(e)}
                />
                <button
                  type="button"
                  disabled={uploadBusy}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md bg-orange-600 px-3 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {uploadBusy ? 'Importing...' : 'Import Font File'}
                </button>
              </div>

              {uploadError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
                  {uploadError}
                </div>
              )}

              {customFonts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 py-8 text-center text-xs text-slate-500 dark:border-slate-700">
                  No custom local fonts installed yet. Import a .ttf, .otf, or .woff2 file above.
                </div>
              ) : (
                <div className="space-y-2">
                  {customFonts.map((font) => (
                    <div
                      key={font.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/50"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {font.family}
                          </span>
                          <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-violet-700 dark:bg-violet-950/60 dark:text-violet-300">
                            {font.format}
                          </span>
                          <span className="text-[11px] text-slate-400">
                            {formatByteSize(font.sizeBytes)}
                          </span>
                        </div>
                        <p
                          className="mt-1 truncate text-sm text-slate-700 dark:text-slate-200"
                          style={{fontFamily: resolveSlideFontStack(font.family, customFamilyNames)}}
                        >
                          The quick brown fox jumps over the lazy dog 0123456789
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void onDeleteCustomFont(font.id)}
                        aria-label={`Remove custom font ${font.family}`}
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 text-rose-600 hover:bg-rose-50 dark:border-slate-700 dark:text-rose-400 dark:hover:bg-rose-950/40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
          <span>
            Bundled offline fonts: Carlito, Caladea, Liberation Sans, Liberation Serif, Liberation
            Mono
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

export default SlidesFontsDialog;
