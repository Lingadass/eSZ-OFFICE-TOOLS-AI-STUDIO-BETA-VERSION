import type {PdfAnnotationTool} from './pdfTypes';

export const PDF_HIGHLIGHT_SWATCHES = [
  {name: 'Yellow', hex: '#FACC15'},
  {name: 'Green', hex: '#4ADE80'},
  {name: 'Blue', hex: '#60A5FA'},
  {name: 'Pink', hex: '#F472B6'},
  {name: 'Orange', hex: '#FB923C'},
] as const;

export const PDF_STROKE_SWATCHES = [
  '#1D4ED8',
  '#DC2626',
  '#15803D',
  '#D97706',
  '#7C3AED',
  '#0F172A',
  '#FFFFFF',
] as const;

export const PDF_BUNDLED_FONT_FAMILIES = [
  {label: 'Liberation Sans', value: 'Liberation Sans'},
  {label: 'Liberation Serif', value: 'Liberation Serif'},
  {label: 'Liberation Mono', value: 'Liberation Mono'},
  {label: 'Carlito (Calibri)', value: 'Carlito'},
  {label: 'Caladea (Cambria)', value: 'Caladea'},
] as const;

export const BUILTIN_STAMPS = [
  {name: 'Approved', label: 'APPROVED', color: '#15803D'},
  {name: 'Rejected', label: 'REJECTED', color: '#DC2626'},
  {name: 'Draft', label: 'DRAFT', color: '#D97706'},
  {name: 'Confidential', label: 'CONFIDENTIAL', color: '#B91C1C'},
  {name: 'Reviewed', label: 'REVIEWED', color: '#1D4ED8'},
  {name: 'Paid', label: 'PAID', color: '#047857'},
  {name: 'Void', label: 'VOID', color: '#475569'},
] as const;

export const PDF_TOOL_HINTS: Record<PdfAnnotationTool, string> = {
  select: 'Click to select objects · Shift+click for multi-select · Select PDF text for quick markup',
  highlight: 'Select text or drag across scanned areas to highlight · Esc to cancel',
  underline: 'Select text or drag to underline · Esc to cancel',
  strikethrough: 'Select text or drag to strikethrough · Esc to cancel',
  squiggly: 'Select text or drag to add a squiggly underline · Esc to cancel',
  sticky: 'Click anywhere on a page to place a comment note · Esc to cancel',
  freehand: 'Click and drag to draw freehand ink (stylus pressure supported) · Esc to cancel',
  'highlighter-pen': 'Drag to draw a translucent multiply highlighter stroke · Esc to cancel',
  eraser: 'Click or drag over any freehand ink stroke to erase it · Esc to cancel',
  rect: 'Click and drag to draw a rectangle · Hold Shift for square · Esc to cancel',
  'rounded-rect': 'Click and drag to draw a rounded rectangle · Hold Shift for square · Esc to cancel',
  ellipse: 'Click and drag to draw an ellipse · Hold Shift for circle · Esc to cancel',
  line: 'Click and drag to draw a line · Hold Shift for 45° angles · Esc to cancel',
  arrow: 'Click and drag to draw an arrow · Hold Shift for 45° angles · Esc to cancel',
  polygon: 'Click to add vertices · Double-click or click start point to close polygon · Esc to cancel',
  polyline: 'Click to add vertices · Double-click or press Enter to finish polyline · Esc to cancel',
  cloud: 'Click and drag to draw a revision cloud · Hold Shift for square · Esc to cancel',
  text: 'Click anywhere on a page to place a text box (Unicode & Tamil supported) · Double-click existing text to edit',
  callout: 'Click to place a callout box with leader arrow · Drag the tip to point anywhere',
  stamp: 'Click anywhere on a page to place the selected stamp · Esc to cancel',
  image: 'Click to place image, paste with Ctrl+V, or drag & drop an image onto any page',
  signature: 'Click on a page to place your signature · Esc to cancel',
  link: 'Click and drag to create a clickable link area (URL or page jump) · Esc to cancel',
  'measure-distance': 'Click and drag between two points to measure distance · Esc to cancel',
  'measure-area': 'Click vertices to measure polygon area & perimeter · Double-click to finish',
  redact: 'Drag to mark regions for permanent pixel-level redaction · Esc to cancel',
  'edit-text': 'Edit Text (Beta / Best-effort): hover and click any PDF text block to edit in place · Esc to cancel',
  'add-text': 'Click anywhere to add selectable/searchable real PDF page text · Esc to cancel',
  'edit-image': 'Edit Images (Beta): click an existing PDF image to move, resize, rotate, replace, crop, delete, or extract',
  whiteout: 'Click and drag to draw a whiteout / eraser rectangle over page content · Esc to cancel',
};

export const PDF_FONT_MATCH_WHY_EXPLANATION =
  'PDF files frequently embed only a partial subset of their original font (containing only the glyphs originally used on the page) or reference proprietary system fonts not available offline. eSZ OFFICE automatically substitutes the closest metric-compatible open-source font bundled locally (Liberation Sans/Serif/Mono, Carlito, or Caladea) so line widths and layout stay closely aligned without any server uploads.';

/**
 * Centralized i18n-ready UI strings for PDF Editing Phase 5 (discoverability,
 * forgiveness, touch/stylus, accessibility announcements, safety warnings, and Unicode/Tamil support).
 */
export const PDF_UI_STRINGS = {
  coachMarks: {
    badge: 'PDF Editor Tips',
    skipLabel: 'Dismiss',
    nextLabel: 'Next',
    prevLabel: 'Back',
    doneLabel: 'Got it',
    steps: [
      {
        title: 'Draw, Markup & Edit in Place',
        body: 'Use the left tool rail (or bottom bar on mobile) for highlights (M), text boxes (T), freehand pen (P), shapes (R/O/L), and Beta in-place text editing (E).',
      },
      {
        title: 'Command Palette (Ctrl+K) & Shortcuts',
        body: 'Press Ctrl+K anywhere to jump straight to Compare, Optimize, Accessibility Check, Forms, Organize, OCR, Redact, or any drawing tool.',
      },
      {
        title: 'Safe Saving, Autosave & Version Snapshots',
        body: 'Edits autosave locally every 5 seconds. Use the Save menu to keep editable annotations, save a copy without overwriting the original, or restore automatic Version Snapshots.',
      },
      {
        title: 'Touch, Stylus & Unicode/Tamil Ready',
        body: 'Two-finger pan/zoom never starts a stray stroke. Toggle Stylus-First mode on tablets so fingers scroll while your pen draws. Text boxes preserve Unicode & Tamil scripts.',
      },
    ],
  },
  recovery: {
    title: 'Unsaved PDF edit draft recovered',
    description: 'An automatic local draft from an earlier editing session was found on this device.',
    restoreBtn: 'Restore Draft',
    discardBtn: 'Discard',
  },
  largeFileWarning: {
    title: 'Large PDF detected',
    description:
      'Editing, full-document OCR, or heavy optimization on very large PDFs (>25 MB or >150 pages) may take extra memory on mobile devices. Your original file stays backed up in Version Snapshots.',
    dismissBtn: 'Dismiss',
  },
  safety: {
    redactionPermanentTitle: 'Redaction is permanent',
    redactionPermanentBody:
      'Redacted pixels and underlying text streams cannot be recovered from the resulting PDF. An automatic Version Snapshot will be saved locally before redaction runs.',
    flattenPermanentTitle: 'Flattening is permanent',
    flattenPermanentBody:
      'Flattening bakes interactive annotations and form fields into static page graphics. Use "Save Flattened Copy" to keep your working document editable.',
    revertOriginalTitle: 'Revert to Original PDF?',
    revertOriginalBody:
      'This replaces your current unsaved changes with the original PDF bytes captured when this document was opened. A snapshot of your current state will be saved first.',
    saveCopyLabel: 'Save As Copy (Keep Original)',
    saveCopyHint: 'Creates a new file in your vault without modifying this original PDF',
    versionsMenuLabel: 'Version Snapshots & Revert',
    versionsMenuHint: 'Restore automatic backups or revert to original PDF',
  },
  stylusFirst: {
    label: 'Stylus-First Mode',
    activeHint: 'Stylus-First ON: Finger touches pan/scroll; only stylus pen or mouse draws.',
    inactiveHint: 'Stylus-First OFF: Touch, stylus, and mouse can draw on the page.',
  },
  unicodeNotice: {
    tamilBadge: 'Unicode / Tamil',
    tooltip:
      'Tamil & complex Unicode scripts are preserved losslessly in UTF-16BE PDF metadata and rendered with native HarfBuzz shaping on export.',
  },
  announcements: {
    toolSelected: (label: string) => `Selected tool: ${label}`,
    handMode: (active: boolean) => (active ? 'Hand pan mode enabled' : 'Hand pan mode disabled'),
    stylusMode: (active: boolean) =>
      active ? 'Stylus-first mode enabled. Finger touches will scroll.' : 'Stylus-first mode disabled.',
    undoApplied: 'Undid last PDF edit',
    redoApplied: 'Redid PDF edit',
    savedEditable: 'Saved editable PDF annotations locally',
    savedFlattened: 'Saved flattened PDF locally',
    savedCopy: (name: string) => `Saved copy ${name} to local vault`,
    revertedOriginal: 'Reverted PDF to original opening snapshot',
    snapshotRestored: (label: string) => `Restored version snapshot: ${label}`,
    jobCancelled: (label: string) => `Cancelled ${label}`,
  },
} as const;

export function formatDynamicStampText(baseLabel: string, author: string): string {
  const now = new Date();
  const dateStr = now.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
  const timeStr = now.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${baseLabel.toUpperCase()}\n${author || 'Local User'} · ${dateStr} ${timeStr}`;
}
