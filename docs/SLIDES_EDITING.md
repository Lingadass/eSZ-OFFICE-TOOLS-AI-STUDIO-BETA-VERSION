# eSZ OFFICE Slides — Editing & Fidelity Guide (Stages 1 & 2)

This guide documents the Slides editor architecture, export fidelity guarantees, verified local save flow, and rich text editing features implemented in Stages 1 and 2.

---

## Stage 1 — Architecture, Fidelity, Accessibility & Verified Save

### Modular Editor Architecture
`SlidesModule.tsx` is decomposed into focused, maintainable modules:
- `SlidesModule.tsx` — top-level state coordination & store hooks
- `SlidesShell.tsx` — main workspace layout, error boundaries, and lazy dialogs
- `SlidesTopBanners.tsx` — save-error banner, recovery draft banner, view-mode header, speaker notes panel
- `SlidesStatusBar.tsx` — slide counter, theme indicator, overflow warning badge, zoom & panel toggles
- `useSlidesFileIO.ts` — deck loading, verified atomic save, recovery export, and PPTX/PDF/PNG/SVG export orchestration
- `useSlidesActions.ts` — undoable element, slide, section, rich text, and Find & Replace actions

### PPTX, PDF & SVG Export Fidelity
- **OOXML Post-Processor (`slidesPptxFidelity.ts`)**: Enhances PptxGenJS output with native OOXML linear gradients (`<a:gradFill>`), drop shadows (`<a:outerShdw>`), arrow heads (`<a:tailEnd>`), rotated text/shapes, multi-column text (`numCol`), RTL direction (`rtl="1"`), and rich run metadata.
- **Export Fidelity Report**: Whenever any slide feature uses a fallback approximation during export, the Export Fidelity Report dialog lists exact slide numbers, elements, and fallback behavior.
- **Vector SVG Export (`slidesSvgExport.ts`)**: Generates crisp standalone `.svg` files matching canvas shapes, gradients, shadows, charts, tables, and rich multi-run text.
- **Dialog Accessibility (`useSlidesModalA11y.ts`)**: All Slides modals implement `role="dialog"`, `aria-modal="true"`, keyboard focus trapping (`Tab`/`Shift+Tab`), `Escape` to dismiss, and focus restoration to the triggering control on close.
- **Verified Atomic Save (`slidesRecovery.ts`)**: Before committing PPTX bytes to the local vault, `saveSlidesAtomically` verifies the ZIP archive header and OOXML structure (`ppt/presentation.xml` + slide entries). Failed saves preserve the unsaved state and present an actionable recovery banner with Retry and Download Recovery Copy options.

---

## Stage 2 — Rich Text Editing

### Schema v3 & Migration
- `TextElement` supports structured `paragraphs: SlideTextParagraph[]`, where each paragraph contains styled `SlideTextRun[]` runs (font family, font size, bold, italic, underline, strikethrough, color, highlight, superscript, subscript, letter spacing, and sanitized links) plus paragraph-level alignment (`left`/`center`/`right`/`justify`), list style (`none`/`bullet`/`numbered`/`alpha`/`roman`/`dash`/`custom`), nesting level (`0..4`), `spaceBefore`, `spaceAfter`, `dir` (`ltr`/`rtl`), and box-level `columns` (`1..3`), `autoFitMode` (`none`/`shrink`/`resize-shape`), and `spellCheck`.
- Existing v1/v2 decks automatically migrate to schema v3 on load while keeping plain `text` synchronized for legacy compatibility.

### In-Place Rich Text Editor (`SlidesRichTextEditor.tsx`)
- Double-click any text box (or press `Enter` while selected) to edit inline on the slide canvas.
- Built with imperative DOM nodes (`document.createElement` / `document.createTextNode`, zero `innerHTML`) and full IME composition support (`compositionstart` / `compositionend`).
- **Keyboard Shortcuts**:
  - `Ctrl/Cmd+B`, `Ctrl/Cmd+I`, `Ctrl/Cmd+U` — toggle bold, italic, underline on the selected character range
  - `Tab` / `Shift+Tab` — increase or decrease list indentation (up to 5 levels)
  - `Ctrl/Cmd+V` — paste plain text cleanly by default
  - `Ctrl/Cmd+Shift+V` — paste formatted rich HTML through the strict DOM-free sanitizer (preserves bold/italic/underline/strike/highlight/super/sub/lists/safe links while stripping scripts, styles, iframes, and unsafe URLs)
  - `Ctrl/Cmd+F` or `Ctrl/Cmd+H` — open Find & Replace across the current slide or entire deck
  - `Escape` — exit text editing
- Formatting buttons in the **Ribbon**, **Floating Mini-Toolbar**, and **Inspector** preserve the active text selection so you can style sub-ranges live.

### Interactive Hyperlinks (Presenter-Only)
- Hyperlinks (`http://`, `https://`, `mailto:`, or internal slide jumps) can be attached to selected text runs or elements in the Inspector.
- All external URLs are validated with a strict protocol allowlist (`sanitizeSlideLinkUrl`).
- Links remain non-navigable during editing so clicking text edits it normally, and activate cleanly during **Presenter Mode**.

### Find & Replace (`SlidesFindReplaceDialog.tsx`)
- Open via `Ctrl/Cmd+F`, `Ctrl/Cmd+H`, the Ribbon **Find** button, or the `Ctrl+K` Command Palette (`Slides: Find & Replace Text`).
- Supports **Match Case**, **Whole Word**, **All Slides / Current Slide** scope, live match navigation, and **Replace / Replace All** while preserving per-run formatting and full `Ctrl+Z` undo history.
