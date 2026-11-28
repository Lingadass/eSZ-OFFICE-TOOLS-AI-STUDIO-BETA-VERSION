/**
 * Lightweight, zero-heavy-dependency Command Palette bus for PDF actions.
 * Imported safely by SearchPalette.tsx without pulling pdf-lib or pdfjs-dist into the main PWA bundle.
 */

export type PdfCommandId =
  | 'pdf.enter-edit'
  | 'pdf.tool.select'
  | 'pdf.tool.hand'
  | 'pdf.tool.edit-text'
  | 'pdf.tool.text'
  | 'pdf.tool.highlight'
  | 'pdf.tool.sticky'
  | 'pdf.tool.freehand'
  | 'pdf.tool.rect'
  | 'pdf.tool.ellipse'
  | 'pdf.tool.line'
  | 'pdf.tool.redact'
  | 'pdf.modal.organize'
  | 'pdf.modal.forms'
  | 'pdf.modal.sign'
  | 'pdf.modal.overlays'
  | 'pdf.modal.find-replace'
  | 'pdf.modal.search-redact'
  | 'pdf.modal.security'
  | 'pdf.modal.convert'
  | 'pdf.modal.ocr'
  | 'pdf.modal.compare'
  | 'pdf.modal.optimize'
  | 'pdf.modal.audit'
  | 'pdf.modal.versions'
  | 'pdf.action.save'
  | 'pdf.action.save-copy'
  | 'pdf.action.save-flattened-copy'
  | 'pdf.action.revert-original'
  | 'pdf.action.toggle-stylus-first'
  | 'pdf.action.replay-coach';

export interface PdfCommandAction {
  id: PdfCommandId;
  label: string;
  category: 'Tools' | 'Pages & Forms' | 'Inspect & Optimize' | 'Save & Safety';
  keywords: string[];
  shortcut?: string;
  requiresEdit?: boolean;
}

export const PDF_COMMAND_ACTIONS: readonly PdfCommandAction[] = [
  {id: 'pdf.enter-edit', label: 'PDF: Enter Edit Mode', category: 'Tools', keywords: ['edit', 'annotate', 'markup']},
  {id: 'pdf.tool.select', label: 'PDF Tool: Select & Markup', category: 'Tools', keywords: ['select', 'pointer', 'cursor'], shortcut: 'V', requiresEdit: true},
  {id: 'pdf.tool.hand', label: 'PDF Tool: Hand / Pan', category: 'Tools', keywords: ['hand', 'pan', 'scroll'], shortcut: 'H'},
  {id: 'pdf.tool.edit-text', label: 'PDF Tool: Edit Existing Text (Beta)', category: 'Tools', keywords: ['edit text', 'replace', 'content', 'beta'], shortcut: 'E', requiresEdit: true},
  {id: 'pdf.tool.text', label: 'PDF Tool: Add Text Box (Unicode / Tamil)', category: 'Tools', keywords: ['text', 'type', 'textbox', 'tamil', 'unicode'], shortcut: 'T', requiresEdit: true},
  {id: 'pdf.tool.highlight', label: 'PDF Tool: Highlight Text', category: 'Tools', keywords: ['highlight', 'marker', 'yellow'], shortcut: 'M', requiresEdit: true},
  {id: 'pdf.tool.sticky', label: 'PDF Tool: Sticky Note Comment', category: 'Tools', keywords: ['note', 'comment', 'sticky'], shortcut: 'N', requiresEdit: true},
  {id: 'pdf.tool.freehand', label: 'PDF Tool: Freehand Pen', category: 'Tools', keywords: ['pen', 'draw', 'ink', 'sketch', 'stylus'], shortcut: 'P', requiresEdit: true},
  {id: 'pdf.tool.rect', label: 'PDF Tool: Rectangle Shape', category: 'Tools', keywords: ['rect', 'rectangle', 'box', 'shape'], shortcut: 'R', requiresEdit: true},
  {id: 'pdf.tool.ellipse', label: 'PDF Tool: Ellipse / Circle Shape', category: 'Tools', keywords: ['ellipse', 'circle', 'oval', 'shape'], shortcut: 'O', requiresEdit: true},
  {id: 'pdf.tool.line', label: 'PDF Tool: Line / Arrow', category: 'Tools', keywords: ['line', 'arrow', 'shape'], shortcut: 'L', requiresEdit: true},
  {id: 'pdf.tool.redact', label: 'PDF Tool: Mark Permanent Redaction', category: 'Tools', keywords: ['redact', 'blackout', 'privacy', 'pii'], requiresEdit: true},
  {id: 'pdf.modal.organize', label: 'PDF: Organize, Merge, Split & Crop Pages', category: 'Pages & Forms', keywords: ['organize', 'merge', 'split', 'rotate', 'crop', 'reorder', 'pages'], requiresEdit: true},
  {id: 'pdf.modal.forms', label: 'PDF: Fill Forms & Form Field Designer', category: 'Pages & Forms', keywords: ['form', 'acroform', 'fields', 'checkbox', 'dropdown', 'fdf']},
  {id: 'pdf.modal.sign', label: 'PDF: Sign Document (Draw / Type / Image)', category: 'Pages & Forms', keywords: ['sign', 'signature', 'initials', 'certificate']},
  {id: 'pdf.modal.overlays', label: 'PDF: Page Numbers, Header/Footer & Watermark', category: 'Pages & Forms', keywords: ['watermark', 'header', 'footer', 'bates', 'page numbers'], requiresEdit: true},
  {id: 'pdf.modal.find-replace', label: 'PDF: Find & Replace Text (Beta)', category: 'Pages & Forms', keywords: ['find', 'replace', 'search'], requiresEdit: true},
  {id: 'pdf.modal.search-redact', label: 'PDF: Search & Redact (PII Presets)', category: 'Pages & Forms', keywords: ['redact', 'email', 'phone', 'ssn', 'pii'], requiresEdit: true},
  {id: 'pdf.modal.compare', label: 'PDF: Compare Two PDFs (Visual + Text Diff)', category: 'Inspect & Optimize', keywords: ['compare', 'diff', 'visual', 'changes']},
  {id: 'pdf.modal.optimize', label: 'PDF: Optimize & Compress PDF (Web / Print / Archive)', category: 'Inspect & Optimize', keywords: ['optimize', 'compress', 'reduce', 'size', 'linearize', 'qpdf']},
  {id: 'pdf.modal.audit', label: 'PDF: Accessibility & PDF/A Compliance Check', category: 'Inspect & Optimize', keywords: ['accessibility', 'pdf/a', 'check', 'audit', 'alt text', 'language']},
  {id: 'pdf.modal.security', label: 'PDF: Encrypt, Permissions & Metadata Scrubber', category: 'Inspect & Optimize', keywords: ['password', 'encrypt', 'protect', 'metadata', 'scrub', 'security'], requiresEdit: true},
  {id: 'pdf.modal.convert', label: 'PDF: Convert PDF to Docs, Sheets, Slides, Markdown or Images', category: 'Inspect & Optimize', keywords: ['convert', 'export', 'docx', 'xlsx', 'pptx', 'markdown', 'png', 'jpg'], requiresEdit: true},
  {id: 'pdf.modal.ocr', label: 'PDF: Offline OCR (Searchable PDF)', category: 'Inspect & Optimize', keywords: ['ocr', 'scan', 'tesseract', 'searchable'], requiresEdit: true},
  {id: 'pdf.action.save', label: 'PDF: Save Editable Annotations Locally', category: 'Save & Safety', keywords: ['save', 'annotations'], shortcut: 'Ctrl+S', requiresEdit: true},
  {id: 'pdf.action.save-copy', label: 'PDF: Save As Copy (Keep Original Untouched)', category: 'Save & Safety', keywords: ['save copy', 'save as', 'duplicate', 'backup'], requiresEdit: true},
  {id: 'pdf.action.save-flattened-copy', label: 'PDF: Save Flattened Copy to Vault', category: 'Save & Safety', keywords: ['flatten', 'print', 'copy'], requiresEdit: true},
  {id: 'pdf.modal.versions', label: 'PDF: Version Snapshots & Revert to Original', category: 'Save & Safety', keywords: ['version', 'snapshot', 'history', 'revert', 'original', 'backup']},
  {id: 'pdf.action.revert-original', label: 'PDF: Revert to Original Document', category: 'Save & Safety', keywords: ['revert', 'reset', 'original', 'undo all']},
  {id: 'pdf.action.toggle-stylus-first', label: 'PDF: Toggle Stylus-First Mode (Tablet Palm Rejection)', category: 'Save & Safety', keywords: ['stylus', 'pen', 'tablet', 'palm', 'touch']},
  {id: 'pdf.action.replay-coach', label: 'PDF: Replay Editor Tips & Shortcuts Guide', category: 'Save & Safety', keywords: ['tips', 'coach', 'tour', 'help', 'shortcuts']},
];

export const PDF_COMMAND_EVENT = 'esz-pdf-command';
export const REPLAY_PDF_COACH_EVENT = 'esz-pdf-replay-coach';

let pendingCommand: {id: PdfCommandId; ts: number} | null = null;

export function filterPdfCommands(query: string, limit = 10): PdfCommandAction[] {
  const q = query.trim().toLowerCase();
  if (!q) return PDF_COMMAND_ACTIONS.slice(0, limit);
  const tokens = q.split(/\s+/).filter(Boolean);
  return PDF_COMMAND_ACTIONS.filter((action) => {
    const haystack = `${action.label} ${action.category} ${action.keywords.join(' ')} ${action.shortcut ?? ''}`.toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  }).slice(0, limit);
}

export function dispatchPdfCommand(id: PdfCommandId): void {
  pendingCommand = {id, ts: Date.now()};
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<PdfCommandId>(PDF_COMMAND_EVENT, {detail: id}));
  }
}

export function consumePendingPdfCommand(maxAgeMs = 4000): PdfCommandId | null {
  if (!pendingCommand) return null;
  const age = Date.now() - pendingCommand.ts;
  const id = pendingCommand.id;
  pendingCommand = null;
  return age <= maxAgeMs ? id : null;
}

export function subscribePdfCommand(handler: (id: PdfCommandId) => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const listener = (evt: Event) => {
    const custom = evt as CustomEvent<PdfCommandId>;
    if (custom.detail) {
      pendingCommand = null;
      handler(custom.detail);
    }
  };
  window.addEventListener(PDF_COMMAND_EVENT, listener);
  return () => window.removeEventListener(PDF_COMMAND_EVENT, listener);
}
