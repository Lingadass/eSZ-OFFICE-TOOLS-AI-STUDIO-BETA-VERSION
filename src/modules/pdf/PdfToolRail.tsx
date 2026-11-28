import React, {useRef, useState} from 'react';
import {
  ArrowUpRight,
  Circle,
  Cloud,
  Eraser,
  FilePenLine,
  Hand,
  Highlighter,
  Image as ImageIcon,
  Link2,
  MessageSquare,
  MessageSquareQuote,
  Minus,
  MousePointer2,
  PenLine,
  PenTool,
  Pentagon,
  Plus,
  Replace,
  Ruler,
  Scan,
  Search,
  ShieldAlert,
  Sparkles,
  Spline,
  Square,
  SquareRoundCorner,
  Stamp,
  Strikethrough,
  Trash2,
  Type,
  Underline,
  Waves,
} from 'lucide-react';
import type {PdfAnnotationTool} from './pdfTypes';
import {useEditStore} from './useEditStore';
import {BUILTIN_STAMPS, PDF_UI_STRINGS} from './pdfEditStrings';

export interface PdfToolRailProps {
  fileId: string;
  handTool: boolean;
  onToggleHandTool: (active: boolean) => void;
  onOpenSignaturePad: () => void;
  onAutoDetectLinks?: () => void;
  onOpenFindReplaceRedact?: (tab?: 'replace' | 'redact') => void;
  onToast?: (message: string, variant?: 'success' | 'error' | 'info') => void;
  onAnnounce?: (message: string) => void;
}

type FlyoutGroup =
  | 'markup'
  | 'draw'
  | 'shapes'
  | 'text'
  | 'stamps'
  | 'images'
  | 'links'
  | 'measure'
  | 'redact'
  | null;

const MARKUP_TOOLS: Array<{id: PdfAnnotationTool; label: string; shortcut?: string; icon: React.ReactNode}> = [
  {id: 'highlight', label: 'Highlight', shortcut: 'M', icon: <Highlighter className="h-4 w-4" />},
  {id: 'underline', label: 'Underline', icon: <Underline className="h-4 w-4" />},
  {id: 'strikethrough', label: 'Strikethrough', icon: <Strikethrough className="h-4 w-4" />},
  {id: 'squiggly', label: 'Squiggly', icon: <Waves className="h-4 w-4" />},
];

const DRAW_TOOLS: Array<{id: PdfAnnotationTool; label: string; shortcut?: string; icon: React.ReactNode}> = [
  {id: 'freehand', label: 'Pen', shortcut: 'P', icon: <PenTool className="h-4 w-4" />},
  {id: 'highlighter-pen', label: 'Highlighter Pen', icon: <Highlighter className="h-4 w-4" />},
  {id: 'eraser', label: 'Stroke Eraser', icon: <Eraser className="h-4 w-4" />},
  {id: 'whiteout', label: 'Whiteout Rectangle', icon: <Square className="h-4 w-4" />},
];

const SHAPE_TOOLS: Array<{id: PdfAnnotationTool; label: string; shortcut?: string; icon: React.ReactNode}> = [
  {id: 'rect', label: 'Rectangle', shortcut: 'R', icon: <Square className="h-4 w-4" />},
  {id: 'rounded-rect', label: 'Rounded Rect', icon: <SquareRoundCorner className="h-4 w-4" />},
  {id: 'ellipse', label: 'Ellipse', shortcut: 'O', icon: <Circle className="h-4 w-4" />},
  {id: 'line', label: 'Line', shortcut: 'L', icon: <Minus className="h-4 w-4" />},
  {id: 'arrow', label: 'Arrow', icon: <ArrowUpRight className="h-4 w-4" />},
  {id: 'polygon', label: 'Polygon', icon: <Pentagon className="h-4 w-4" />},
  {id: 'polyline', label: 'Polyline', icon: <Spline className="h-4 w-4" />},
  {id: 'cloud', label: 'Revision Cloud', icon: <Cloud className="h-4 w-4" />},
];

const TEXT_TOOLS: Array<{id: PdfAnnotationTool; label: string; shortcut?: string; icon: React.ReactNode}> = [
  {id: 'text', label: 'Text Box (Annot)', shortcut: 'T', icon: <Type className="h-4 w-4" />},
  {id: 'add-text', label: 'Add Page Text', icon: <FilePenLine className="h-4 w-4" />},
  {id: 'callout', label: 'Callout Note', icon: <MessageSquareQuote className="h-4 w-4" />},
];

const MEASURE_TOOLS: Array<{id: PdfAnnotationTool; label: string; shortcut?: string; icon: React.ReactNode}> = [
  {id: 'measure-distance', label: 'Measure Distance', icon: <Ruler className="h-4 w-4" />},
  {id: 'measure-area', label: 'Measure Area & Perimeter', icon: <Pentagon className="h-4 w-4" />},
];

export const PdfToolRail: React.FC<PdfToolRailProps> = ({
  fileId,
  handTool,
  onToggleHandTool,
  onOpenSignaturePad,
  onAutoDetectLinks,
  onOpenFindReplaceRedact,
  onToast,
  onAnnounce,
}) => {
  const docState = useEditStore((s) => s.docs[fileId]);
  const customStamps = useEditStore((s) => s.customStamps);
  const stylusFirstMode = useEditStore((s) => s.stylusFirstMode);
  const activeTool: PdfAnnotationTool = docState?.activeTool ?? 'select';
  const pendingStamp = docState?.pendingStamp ?? {name: 'Approved', label: 'APPROVED', color: '#15803D', isDynamic: false};

  const [openFlyout, setOpenFlyout] = useState<FlyoutGroup>(null);
  const [dynamicStampToggle, setDynamicStampToggle] = useState<boolean>(Boolean(pendingStamp.isDynamic));
  const [customStampLabel, setCustomStampLabel] = useState('');
  const [customStampColor, setCustomStampColor] = useState('#1D4ED8');

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const stampImageInputRef = useRef<HTMLInputElement | null>(null);

  const selectTool = (tool: PdfAnnotationTool) => {
    onToggleHandTool(false);
    useEditStore.getState().setActiveTool(fileId, tool);
    setOpenFlyout(null);
    onAnnounce?.(PDF_UI_STRINGS.announcements.toolSelected(tool));
  };

  const isGroupActive = (tools: Array<{id: PdfAnnotationTool}>) =>
    !handTool && tools.some((t) => t.id === activeTool);

  const railBtnClass = (active: boolean) =>
    `relative flex h-11 w-11 shrink-0 items-center justify-center rounded-lg transition-colors md:h-9 md:w-9 ${
      active
        ? 'bg-blue-600 text-white shadow-xs'
        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
    }`;

  const handleChooseStamp = (stamp: {name: string; label: string; color: string; imageDataUrl?: string; isDynamic?: boolean}) => {
    onToggleHandTool(false);
    const store = useEditStore.getState();
    store.setPendingStamp(fileId, {
      ...stamp,
      isDynamic: stamp.imageDataUrl ? false : (stamp.isDynamic ?? dynamicStampToggle),
    });
    store.setActiveTool(fileId, 'stamp');
    setOpenFlyout(null);
    onToast?.(`Click on any page to place "${stamp.label}" stamp.`, 'info');
  };

  const handleCreateTextStamp = () => {
    const label = customStampLabel.trim();
    if (!label) return;
    const saved = useEditStore.getState().addCustomStamp({
      label: label.toUpperCase(),
      kind: 'text',
      color: customStampColor,
      text: label.toUpperCase(),
      isDynamic: dynamicStampToggle,
    });
    setCustomStampLabel('');
    handleChooseStamp({
      name: saved.id,
      label: saved.label,
      color: saved.color,
      isDynamic: saved.isDynamic,
    });
  };

  const handleUploadStampImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const label = file.name.replace(/\.[^.]+$/, '').slice(0, 18) || 'Image Stamp';
        const saved = useEditStore.getState().addCustomStamp({
          label,
          kind: 'image',
          color: '#0F172A',
          imageDataUrl: reader.result,
        });
        handleChooseStamp({
          name: saved.id,
          label: saved.label,
          color: saved.color,
          imageDataUrl: saved.imageDataUrl,
        });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handlePickInsertImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onToggleHandTool(false);
        const store = useEditStore.getState();
        store.setPendingImageDataUrl(fileId, reader.result);
        store.setActiveTool(fileId, 'image');
        onToast?.('Click anywhere on a page to place the image.', 'info');
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const renderFlyout = () => {
    if (!openFlyout) return null;

    if (openFlyout === 'images') {
      return (
        <div
          data-pdf-tool-flyout="images"
          className="absolute bottom-14 left-2 z-40 w-52 rounded-xl border border-slate-200 bg-white p-1.5 shadow-2xl md:bottom-auto md:left-13 md:top-48 dark:border-slate-700 dark:bg-slate-900"
        >
          <button
            type="button"
            onClick={() => {
              setOpenFlyout(null);
              imageInputRef.current?.click();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ImageIcon className="h-4 w-4" />
            Insert New Image...
          </button>
          <button
            type="button"
            onClick={() => selectTool('edit-image')}
            className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              !handTool && activeTool === 'edit-image'
                ? 'bg-blue-600 text-white'
                : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <Scan className="h-4 w-4" />
            Edit Existing PDF Images
          </button>
        </div>
      );
    }

    if (openFlyout === 'links') {
      return (
        <div
          data-pdf-tool-flyout="links"
          className="absolute bottom-14 left-2 z-40 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-2xl md:bottom-auto md:left-13 md:top-60 dark:border-slate-700 dark:bg-slate-900"
        >
          <button
            type="button"
            onClick={() => selectTool('link')}
            className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              !handTool && activeTool === 'link'
                ? 'bg-blue-600 text-white'
                : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <Link2 className="h-4 w-4" />
            Draw Link Box (URL / Page)
          </button>
          {onAutoDetectLinks && (
            <button
              type="button"
              onClick={() => {
                setOpenFlyout(null);
                onAutoDetectLinks();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-950/40"
            >
              <Sparkles className="h-4 w-4" />
              Make Links Clickable (Auto)
            </button>
          )}
        </div>
      );
    }

    if (openFlyout === 'redact') {
      return (
        <div
          data-pdf-tool-flyout="redact"
          className="absolute bottom-14 left-2 z-40 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-2xl md:bottom-auto md:bottom-2 md:left-13 dark:border-slate-700 dark:bg-slate-900"
        >
          <button
            type="button"
            onClick={() => selectTool('redact')}
            className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              !handTool && activeTool === 'redact'
                ? 'bg-rose-600 text-white'
                : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <ShieldAlert className="h-4 w-4" />
            Mark Redaction Box
          </button>
          {onOpenFindReplaceRedact && (
            <>
              <button
                type="button"
                onClick={() => {
                  setOpenFlyout(null);
                  onOpenFindReplaceRedact('redact');
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-950/40"
              >
                <Search className="h-4 w-4" />
                Search &amp; Redact (PII Presets)
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenFlyout(null);
                  onOpenFindReplaceRedact('replace');
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Replace className="h-4 w-4" />
                Find &amp; Replace Text (Beta)
              </button>
            </>
          )}
        </div>
      );
    }

    if (openFlyout === 'stamps') {
      return (
        <div
          data-pdf-stamp-flyout="true"
          className="absolute bottom-14 left-2 z-40 w-64 rounded-xl border border-slate-200 bg-white p-3 shadow-2xl md:bottom-auto md:left-13 md:top-16 dark:border-slate-700 dark:bg-slate-900"
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">Stamps</span>
            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={dynamicStampToggle}
                onChange={(e) => setDynamicStampToggle(e.target.checked)}
                className="accent-blue-600"
              />
              Dynamic (Date/User)
            </label>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {BUILTIN_STAMPS.map((st) => (
              <button
                key={st.name}
                type="button"
                onClick={() => handleChooseStamp(st)}
                style={{borderColor: st.color, color: st.color}}
                className="rounded-md border-2 px-2 py-1 text-[10px] font-extrabold tracking-wider transition hover:opacity-85"
              >
                {st.label}
              </button>
            ))}
          </div>

          {customStamps.length > 0 && (
            <div className="mt-2.5 border-t border-slate-100 pt-2 dark:border-slate-800">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                Custom Library
              </p>
              <div className="max-h-28 space-y-1 overflow-y-auto">
                {customStamps.map((cs) => (
                  <div key={cs.id} className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        handleChooseStamp({
                          name: cs.id,
                          label: cs.label,
                          color: cs.color,
                          imageDataUrl: cs.imageDataUrl,
                          isDynamic: cs.isDynamic,
                        })
                      }
                      className="flex flex-1 items-center gap-2 truncate rounded border border-slate-200 px-2 py-1 text-left text-[11px] font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                    >
                      {cs.imageDataUrl ? (
                        <img src={cs.imageDataUrl} alt="" className="h-4 w-6 object-contain" />
                      ) : (
                        <span className="h-2.5 w-2.5 rounded-full" style={{backgroundColor: cs.color}} />
                      )}
                      <span className="truncate">{cs.label}</span>
                    </button>
                    <button
                      type="button"
                      title="Delete custom stamp"
                      onClick={() => useEditStore.getState().deleteCustomStamp(cs.id)}
                      className="rounded p-1 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="mt-2.5 border-t border-slate-100 pt-2 dark:border-slate-800">
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
              Create Custom Stamp
            </p>
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={customStampLabel}
                onChange={(e) => setCustomStampLabel(e.target.value)}
                placeholder="Stamp text..."
                className="h-7 flex-1 rounded border border-slate-200 px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
              <input
                type="color"
                value={customStampColor}
                onChange={(e) => setCustomStampColor(e.target.value)}
                className="h-7 w-7 cursor-pointer rounded border border-slate-200 p-0"
              />
              <button
                type="button"
                onClick={handleCreateTextStamp}
                className="flex h-7 w-7 items-center justify-center rounded bg-blue-600 text-white hover:bg-blue-700"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => stampImageInputRef.current?.click()}
              className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-slate-300 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <ImageIcon className="h-3.5 w-3.5" /> Upload Image Stamp
            </button>
          </div>
        </div>
      );
    }

    const list =
      openFlyout === 'markup'
        ? MARKUP_TOOLS
        : openFlyout === 'draw'
          ? DRAW_TOOLS
          : openFlyout === 'shapes'
            ? SHAPE_TOOLS
            : openFlyout === 'text'
              ? TEXT_TOOLS
              : MEASURE_TOOLS;

    return (
      <div
        data-pdf-tool-flyout={openFlyout}
        className="absolute bottom-14 left-2 z-40 w-52 rounded-xl border border-slate-200 bg-white p-1.5 shadow-2xl md:bottom-auto md:left-13 md:top-12 dark:border-slate-700 dark:bg-slate-900"
      >
        {list.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => selectTool(item.id)}
            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              !handTool && activeTool === item.id
                ? 'bg-blue-600 text-white'
                : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <span className="flex items-center gap-2">
              {item.icon}
              {item.label}
            </span>
            {'shortcut' in item && item.shortcut && (
              <kbd className="rounded bg-black/10 px-1 py-0.5 text-[10px] font-mono">
                {item.shortcut}
              </kbd>
            )}
          </button>
        ))}
      </div>
    );
  };

  return (
    <aside
      data-pdf-tool-rail="true"
      role="toolbar"
      aria-label="PDF annotation and editing tools"
      className="relative z-20 flex shrink-0 items-center gap-1 overflow-x-auto border-t border-slate-200 bg-white px-2 py-1.5 md:w-12 md:flex-col md:overflow-visible md:border-r md:border-t-0 md:px-0 md:py-2 dark:border-slate-800 dark:bg-slate-900"
    >
      {/* Select & Hand */}
      <button
        type="button"
        aria-label="Select and Text Markup (V)"
        aria-pressed={!handTool && activeTool === 'select'}
        title="Select & Text Markup (V)"
        onClick={() => selectTool('select')}
        className={railBtnClass(!handTool && activeTool === 'select')}
      >
        <MousePointer2 className="h-4 w-4" />
      </button>
      <button
        type="button"
        title="Hand / Pan Tool (H)"
        onClick={() => {
          onToggleHandTool(!handTool);
          setOpenFlyout(null);
        }}
        className={railBtnClass(handTool)}
      >
        <Hand className="h-4 w-4" />
      </button>

      {/* Phase 2: Edit Existing PDF Text (Beta) */}
      <button
        type="button"
        data-pdf-tool="edit-text"
        title="Edit Existing Text in Place — Beta (E)"
        onClick={() => selectTool('edit-text')}
        className={railBtnClass(!handTool && activeTool === 'edit-text')}
      >
        <FilePenLine className="h-4 w-4" />
        <span className="absolute right-0.5 top-0.5 text-[8px] font-bold leading-none opacity-80">β</span>
      </button>

      <span className="mx-0.5 h-5 w-px bg-slate-200 md:my-0.5 md:h-px md:w-6 dark:bg-slate-700" />

      {/* Markup Group */}
      <button
        type="button"
        title="Text Markup (Highlight M, Underline, Strike, Squiggly)"
        onClick={() => setOpenFlyout(openFlyout === 'markup' ? null : 'markup')}
        className={railBtnClass(isGroupActive(MARKUP_TOOLS))}
      >
        <Highlighter className="h-4 w-4" />
        <span className="absolute bottom-1 right-1 h-1 w-1 rounded-full bg-current opacity-60" />
      </button>

      {/* Sticky Note */}
      <button
        type="button"
        title="Sticky Note Comment (N)"
        onClick={() => selectTool('sticky')}
        className={railBtnClass(!handTool && activeTool === 'sticky')}
      >
        <MessageSquare className="h-4 w-4" />
      </button>

      {/* Text Box, Add Page Text & Callout */}
      <button
        type="button"
        title="Text Box (T), Add Page Text & Callout"
        onClick={() => setOpenFlyout(openFlyout === 'text' ? null : 'text')}
        className={railBtnClass(isGroupActive(TEXT_TOOLS))}
      >
        <Type className="h-4 w-4" />
        <span className="absolute bottom-1 right-1 h-1 w-1 rounded-full bg-current opacity-60" />
      </button>

      {/* Freehand Draw, Eraser & Whiteout */}
      <button
        type="button"
        title="Freehand Pen (P), Highlighter Pen, Eraser & Whiteout"
        onClick={() => setOpenFlyout(openFlyout === 'draw' ? null : 'draw')}
        className={railBtnClass(isGroupActive(DRAW_TOOLS))}
      >
        <PenTool className="h-4 w-4" />
        <span className="absolute bottom-1 right-1 h-1 w-1 rounded-full bg-current opacity-60" />
      </button>

      {/* Shapes Group */}
      <button
        type="button"
        title="Shapes (Rect R, Ellipse O, Line L, Arrow, Polygon, Cloud)"
        onClick={() => setOpenFlyout(openFlyout === 'shapes' ? null : 'shapes')}
        className={railBtnClass(isGroupActive(SHAPE_TOOLS))}
      >
        <Square className="h-4 w-4" />
        <span className="absolute bottom-1 right-1 h-1 w-1 rounded-full bg-current opacity-60" />
      </button>

      <span className="mx-0.5 h-5 w-px bg-slate-200 md:my-0.5 md:h-px md:w-6 dark:bg-slate-700" />

      {/* Stamps */}
      <button
        type="button"
        title="Stamps (Built-in, Dynamic & Custom)"
        onClick={() => setOpenFlyout(openFlyout === 'stamps' ? null : 'stamps')}
        className={railBtnClass(!handTool && activeTool === 'stamp')}
      >
        <Stamp className="h-4 w-4" />
        <span className="absolute bottom-1 right-1 h-1 w-1 rounded-full bg-current opacity-60" />
      </button>

      {/* Images (Insert New / Edit Existing PDF Images) */}
      <button
        type="button"
        title="Insert Image or Edit Existing PDF Images"
        onClick={() => setOpenFlyout(openFlyout === 'images' ? null : 'images')}
        className={railBtnClass(!handTool && (activeTool === 'image' || activeTool === 'edit-image'))}
      >
        <ImageIcon className="h-4 w-4" />
        <span className="absolute bottom-1 right-1 h-1 w-1 rounded-full bg-current opacity-60" />
      </button>

      {/* Signature */}
      <button
        type="button"
        title="Insert Signature"
        onClick={() => {
          setOpenFlyout(null);
          onOpenSignaturePad();
        }}
        className={railBtnClass(!handTool && activeTool === 'signature')}
      >
        <PenLine className="h-4 w-4" />
      </button>

      {/* Links (Add Link + Auto-Detect URLs) */}
      <button
        type="button"
        title="Add Link or Make Links Clickable (Auto-Detect URLs)"
        onClick={() => setOpenFlyout(openFlyout === 'links' ? null : 'links')}
        className={railBtnClass(!handTool && activeTool === 'link')}
      >
        <Link2 className="h-4 w-4" />
        <span className="absolute bottom-1 right-1 h-1 w-1 rounded-full bg-current opacity-60" />
      </button>

      {/* Measure */}
      <button
        type="button"
        title="Measure Distance & Area"
        onClick={() => setOpenFlyout(openFlyout === 'measure' ? null : 'measure')}
        className={railBtnClass(isGroupActive(MEASURE_TOOLS))}
      >
        <Ruler className="h-4 w-4" />
        <span className="absolute bottom-1 right-1 h-1 w-1 rounded-full bg-current opacity-60" />
      </button>

      {/* Redact & Find/Replace */}
      <button
        type="button"
        aria-label="Redact, Search and Redact, or Find and Replace Text"
        title="Redact, Search & Redact (PII), or Find & Replace Text"
        onClick={() => setOpenFlyout(openFlyout === 'redact' ? null : 'redact')}
        className={railBtnClass(!handTool && activeTool === 'redact')}
      >
        <ShieldAlert className="h-4 w-4" />
        <span className="absolute bottom-1 right-1 h-1 w-1 rounded-full bg-current opacity-60" />
      </button>

      <span className="mx-0.5 h-5 w-px bg-slate-200 md:my-0.5 md:h-px md:w-6 dark:bg-slate-700" />

      {/* Phase 5: Stylus-First Mode toggle (tablet palm/finger rejection) */}
      <button
        type="button"
        data-testid="pdf-stylus-first-btn"
        aria-label={PDF_UI_STRINGS.stylusFirst.label}
        aria-pressed={stylusFirstMode}
        title={
          stylusFirstMode
            ? PDF_UI_STRINGS.stylusFirst.activeHint
            : PDF_UI_STRINGS.stylusFirst.inactiveHint
        }
        onClick={() => {
          const next = !stylusFirstMode;
          useEditStore.getState().setStylusFirstMode(next);
          onToast?.(
            next
              ? PDF_UI_STRINGS.stylusFirst.activeHint
              : PDF_UI_STRINGS.stylusFirst.inactiveHint,
            'info',
          );
          onAnnounce?.(PDF_UI_STRINGS.announcements.stylusMode(next));
        }}
        className={`relative flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border transition-colors md:h-9 md:w-9 ${
          stylusFirstMode
            ? 'border-violet-500 bg-violet-600 text-white shadow-xs'
            : 'border-transparent text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white'
        }`}
      >
        <PenTool className="h-3.5 w-3.5" />
        <span className="absolute bottom-0.5 right-0.5 text-[7px] font-black leading-none tracking-tighter">
          PEN
        </span>
      </button>

      {renderFlyout()}

      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={handlePickInsertImage}
      />
      <input
        ref={stampImageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={handleUploadStampImage}
      />
    </aside>
  );
};
