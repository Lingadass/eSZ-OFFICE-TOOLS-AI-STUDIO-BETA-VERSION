/**
 * Lightweight, zero-heavy-dependency Command Palette bus for Slides actions.
 * Imported safely by SearchPalette.tsx without pulling konva, pptxgenjs, or pdf-lib into the main PWA bundle.
 */

export type SlidesCommandId =
  | 'slides.enter-edit'
  | 'slides.slide.new'
  | 'slides.slide.duplicate'
  | 'slides.slide.toggle-hide'
  | 'slides.slide.add-section'
  | 'slides.view.normal'
  | 'slides.view.sorter'
  | 'slides.view.outline'
  | 'slides.insert.text'
  | 'slides.insert.rect'
  | 'slides.insert.circle'
  | 'slides.insert.arrow'
  | 'slides.insert.star'
  | 'slides.insert.callout'
  | 'slides.insert.connector'
  | 'slides.insert.image'
  | 'slides.insert.table'
  | 'slides.insert.chart'
  | 'slides.style.toggle-shadow'
  | 'slides.arrange.group'
  | 'slides.arrange.ungroup'
  | 'slides.arrange.align-center'
  | 'slides.arrange.align-middle'
  | 'slides.arrange.distribute-h'
  | 'slides.arrange.distribute-v'
  | 'slides.arrange.bring-front'
  | 'slides.arrange.send-back'
  | 'slides.toggle.snap'
  | 'slides.toggle.guides'
  | 'slides.toggle.layers'
  | 'slides.edit.undo'
  | 'slides.edit.redo'
  | 'slides.edit.find-replace'
  | 'slides.edit.format-painter'
  | 'slides.present.start'
  | 'slides.present.current'
  | 'slides.dialog.templates'
  | 'slides.dialog.outline'
  | 'slides.dialog.master'
  | 'slides.dialog.fonts'
  | 'slides.dialog.export'
  | 'slides.action.save'
  | 'slides.action.replay-coach';

export interface SlidesCommandAction {
  id: SlidesCommandId;
  label: string;
  category: 'Slides' | 'Insert' | 'Arrange' | 'View & Present' | 'Save & Help';
  keywords: string[];
  shortcut?: string;
  requiresEdit?: boolean;
}

export const SLIDES_COMMAND_ACTIONS: readonly SlidesCommandAction[] = [
  {id: 'slides.enter-edit', label: 'Slides: Enter Edit Mode', category: 'Slides', keywords: ['edit', 'modify', 'slides'], shortcut: 'E'},
  {id: 'slides.slide.new', label: 'Slides: New Slide', category: 'Slides', keywords: ['new slide', 'add slide', 'insert slide'], requiresEdit: true},
  {id: 'slides.slide.duplicate', label: 'Slides: Duplicate Active Slide', category: 'Slides', keywords: ['duplicate', 'copy slide'], requiresEdit: true},
  {id: 'slides.slide.toggle-hide', label: 'Slides: Hide / Unhide Active Slide', category: 'Slides', keywords: ['hide', 'skip', 'unhide', 'slide'], requiresEdit: true},
  {id: 'slides.slide.add-section', label: 'Slides: Add Section at Active Slide', category: 'Slides', keywords: ['section', 'group slides', 'chapter'], requiresEdit: true},
  {id: 'slides.view.normal', label: 'Slides View: Normal Canvas', category: 'View & Present', keywords: ['normal', 'canvas', 'editor', 'view']},
  {id: 'slides.view.sorter', label: 'Slides View: Slide Sorter Grid', category: 'View & Present', keywords: ['sorter', 'grid', 'overview', 'reorder']},
  {id: 'slides.view.outline', label: 'Slides View: Editable Outline', category: 'View & Present', keywords: ['outline', 'text view', 'notes', 'script']},
  {id: 'slides.insert.text', label: 'Slides Insert: Text Box', category: 'Insert', keywords: ['text', 'textbox', 'heading', 'bullet'], requiresEdit: true},
  {id: 'slides.insert.rect', label: 'Slides Insert: Rounded Rectangle', category: 'Insert', keywords: ['shape', 'rectangle', 'box', 'card'], requiresEdit: true},
  {id: 'slides.insert.circle', label: 'Slides Insert: Circle / Ellipse', category: 'Insert', keywords: ['shape', 'circle', 'ellipse', 'oval'], requiresEdit: true},
  {id: 'slides.insert.arrow', label: 'Slides Insert: Right Arrow', category: 'Insert', keywords: ['shape', 'arrow', 'connector'], requiresEdit: true},
  {id: 'slides.insert.star', label: 'Slides Insert: 5-Point Star', category: 'Insert', keywords: ['shape', 'star', 'badge', 'highlight'], requiresEdit: true},
  {id: 'slides.insert.callout', label: 'Slides Insert: Speech Callout', category: 'Insert', keywords: ['shape', 'callout', 'speech', 'bubble', 'annotation'], requiresEdit: true},
  {id: 'slides.insert.connector', label: 'Slides Insert: Curved Connector', category: 'Insert', keywords: ['shape', 'connector', 'curve', 'line', 'flow'], requiresEdit: true},
  {id: 'slides.insert.image', label: 'Slides Insert: Image from Device', category: 'Insert', keywords: ['image', 'photo', 'picture', 'upload'], requiresEdit: true},
  {id: 'slides.insert.table', label: 'Slides Insert: Editable Table', category: 'Insert', keywords: ['table', 'grid', 'rows', 'columns'], requiresEdit: true},
  {id: 'slides.insert.chart', label: 'Slides Insert: Data Chart (Bar / Line / Pie)', category: 'Insert', keywords: ['chart', 'graph', 'bar', 'line', 'pie'], requiresEdit: true},
  {id: 'slides.style.toggle-shadow', label: 'Slides Style: Toggle Drop Shadow on Selection', category: 'Arrange', keywords: ['shadow', 'elevation', 'depth', 'style'], requiresEdit: true},
  {id: 'slides.arrange.group', label: 'Slides Arrange: Group Selected Objects', category: 'Arrange', keywords: ['group', 'combine', 'objects'], shortcut: 'Ctrl+G', requiresEdit: true},
  {id: 'slides.arrange.ungroup', label: 'Slides Arrange: Ungroup Selected Group', category: 'Arrange', keywords: ['ungroup', 'split', 'break'], shortcut: 'Ctrl+Shift+G', requiresEdit: true},
  {id: 'slides.arrange.align-center', label: 'Slides Arrange: Align Center Horizontally', category: 'Arrange', keywords: ['align', 'center', 'horizontal'], requiresEdit: true},
  {id: 'slides.arrange.align-middle', label: 'Slides Arrange: Align Middle Vertically', category: 'Arrange', keywords: ['align', 'middle', 'vertical'], requiresEdit: true},
  {id: 'slides.arrange.distribute-h', label: 'Slides Arrange: Distribute Horizontally', category: 'Arrange', keywords: ['distribute', 'spacing', 'horizontal'], requiresEdit: true},
  {id: 'slides.arrange.distribute-v', label: 'Slides Arrange: Distribute Vertically', category: 'Arrange', keywords: ['distribute', 'spacing', 'vertical'], requiresEdit: true},
  {id: 'slides.arrange.bring-front', label: 'Slides Arrange: Bring to Front', category: 'Arrange', keywords: ['front', 'layer', 'z-order', 'top'], shortcut: 'Ctrl+Shift+]', requiresEdit: true},
  {id: 'slides.arrange.send-back', label: 'Slides Arrange: Send to Back', category: 'Arrange', keywords: ['back', 'layer', 'z-order', 'bottom'], shortcut: 'Ctrl+Shift+[', requiresEdit: true},
  {id: 'slides.toggle.snap', label: 'Slides: Toggle Smart Snapping', category: 'View & Present', keywords: ['snap', 'smart guides', 'align'], requiresEdit: true},
  {id: 'slides.toggle.guides', label: 'Slides: Toggle Ruler Guides Overlay', category: 'View & Present', keywords: ['guides', 'ruler', 'grid'], requiresEdit: true},
  {id: 'slides.toggle.layers', label: 'Slides: Open Layers Panel', category: 'View & Present', keywords: ['layers', 'z-order', 'objects', 'inspector'], requiresEdit: true},
  {id: 'slides.edit.undo', label: 'Slides: Undo Last Action', category: 'Slides', keywords: ['undo', 'revert'], shortcut: 'Ctrl+Z', requiresEdit: true},
  {id: 'slides.edit.redo', label: 'Slides: Redo Action', category: 'Slides', keywords: ['redo'], shortcut: 'Ctrl+Y', requiresEdit: true},
  {id: 'slides.edit.find-replace', label: 'Slides: Find & Replace Text', category: 'Slides', keywords: ['find', 'search', 'replace', 'text'], shortcut: 'Ctrl+F', requiresEdit: true},
  {id: 'slides.edit.format-painter', label: 'Slides: Copy Style (Format Painter)', category: 'Arrange', keywords: ['format painter', 'copy style', 'brush'], requiresEdit: true},
  {id: 'slides.present.start', label: 'Slides: Present From Beginning', category: 'View & Present', keywords: ['present', 'slideshow', 'play', 'fullscreen'], shortcut: 'F5'},
  {id: 'slides.present.current', label: 'Slides: Present From Current Slide', category: 'View & Present', keywords: ['present', 'current slide', 'slideshow']},
  {id: 'slides.dialog.templates', label: 'Slides: Browse Presentation Templates', category: 'Insert', keywords: ['template', 'starter', 'deck'], requiresEdit: true},
  {id: 'slides.dialog.outline', label: 'Slides: Generate Slides from Outline', category: 'Insert', keywords: ['outline', 'markdown', 'generate'], requiresEdit: true},
  {id: 'slides.dialog.master', label: 'Slides: Configure Slide Master', category: 'Slides', keywords: ['master', 'footer', 'slide numbers'], requiresEdit: true},
  {id: 'slides.dialog.fonts', label: 'Slides: Manage & Replace Fonts', category: 'Slides', keywords: ['font', 'fonts', 'typography', 'replace font', 'custom font', 'ttf', 'woff2'], requiresEdit: true},
  {id: 'slides.dialog.export', label: 'Slides: Export Presentation (PPTX / PDF / PNG)', category: 'Save & Help', keywords: ['export', 'download', 'pptx', 'pdf', 'png']},
  {id: 'slides.action.save', label: 'Slides: Save Presentation Locally', category: 'Save & Help', keywords: ['save', 'commit'], shortcut: 'Ctrl+S', requiresEdit: true},
  {id: 'slides.action.replay-coach', label: 'Slides: Replay Editor Tips & Shortcuts Guide', category: 'Save & Help', keywords: ['tips', 'coach', 'tour', 'help', 'shortcuts']},
];

export const SLIDES_COMMAND_EVENT = 'esz-slides-command';
export const REPLAY_SLIDES_COACH_EVENT = 'esz-slides-replay-coach';
export const SLIDES_COACH_DISMISSED_KEY = 'slides_coach_marks_dismissed_v1';

let pendingCommand: {id: SlidesCommandId; ts: number} | null = null;

export function filterSlidesCommands(query: string, limit = 10): SlidesCommandAction[] {
  const q = query.trim().toLowerCase();
  if (!q) return SLIDES_COMMAND_ACTIONS.slice(0, limit);
  const tokens = q.split(/\s+/).filter(Boolean);
  return SLIDES_COMMAND_ACTIONS.filter((action) => {
    const haystack = `${action.label} ${action.category} ${action.keywords.join(' ')} ${action.shortcut ?? ''}`.toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  }).slice(0, limit);
}

export function dispatchSlidesCommand(id: SlidesCommandId): void {
  pendingCommand = {id, ts: Date.now()};
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<SlidesCommandId>(SLIDES_COMMAND_EVENT, {detail: id}));
  }
}

export function consumePendingSlidesCommand(maxAgeMs = 4000): SlidesCommandId | null {
  if (!pendingCommand) return null;
  const age = Date.now() - pendingCommand.ts;
  const id = pendingCommand.id;
  pendingCommand = null;
  return age <= maxAgeMs ? id : null;
}

export function subscribeSlidesCommand(handler: (id: SlidesCommandId) => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const listener = (evt: Event) => {
    const custom = evt as CustomEvent<SlidesCommandId>;
    if (custom.detail) {
      pendingCommand = null;
      handler(custom.detail);
    }
  };
  window.addEventListener(SLIDES_COMMAND_EVENT, listener);
  return () => window.removeEventListener(SLIDES_COMMAND_EVENT, listener);
}
