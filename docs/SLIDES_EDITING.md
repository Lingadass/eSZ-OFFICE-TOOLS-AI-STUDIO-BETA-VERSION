# eSZ OFFICE Slides — Editing & Architecture Guide (Phase S0: Foundations)

This document describes the capabilities, keyboard shortcuts, architecture, and honest boundaries of **eSZ OFFICE Slides** as of **Phase S0 (Foundations: Model, Editing Core, Structure)**.

---

## 1. Key Capabilities (100% Offline, Local-First)

- **Multi-Select & Transform Canvas**:
  - Click, `Shift+Click`, or drag-marquee selection across all unlocked, visible elements on a slide.
  - Multi-element move, scale, and rotate with `Konva.Transformer`.
  - Hold `Shift` during resize to preserve aspect ratio or during rotation to snap in `15°` increments. Hold `Alt` during drag to temporarily bypass snapping.
- **Smart Snapping, Ruler Guides & Equal-Spacing Hints**:
  - Automatic snapping to slide edges, slide centerlines, sibling element edges/centers, and user-created draggable horizontal/vertical guides.
  - Equal-spacing gap indicators appear automatically when an element is centered between two siblings.
- **Grouping & Layer Stacking (`Layers` Tab)**:
  - Group (`Ctrl+G`) and Ungroup (`Ctrl+Shift+G`) elements cleanly with full undo/redo support.
  - Drag-and-drop layer reordering (front-to-back visual stacking), inline layer rename (`F2` or double-click), Lock/Unlock, and Hide/Show toggles.
- **Arrange & Formatting Tools**:
  - Align (`Left`, `Center`, `Right`, `Top`, `Middle`, `Bottom`) relative to the slide or the current multi-selection.
  - Distribute (`Horizontal`, `Vertical` for 3+ selected objects) and Match Size (`Width`, `Height`, `Both`).
  - Contextual Floating Mini-Toolbar above the active selection, Format Painter (copy/apply style across text and shapes), Flip Horizontal / Vertical, Opacity, Rotation, Lock Aspect Ratio, Accessibility Alt Text, and safe Links (`http:`, `https:`, `mailto:`, or internal Jump to Slide).
- **Slide Structure & Organization**:
  - **Normal View**: Filmstrip + Konva Canvas + Speaker Notes + Tabbed Inspector (`Properties` | `Layers`).
  - **Slide Sorter Grid**: Responsive multi-select thumbnail grid with drag-and-drop multi-slide reordering and quick duplicate/hide/delete.
  - **Editable Outline View**: Structured live outline synced bidirectionally with slide titles, body text boxes, and speaker notes.
  - **Collapsible Sections & Hidden Slides**: Group slides into named collapsible sections; hide/skip optional slides in Presenter mode and choose whether to include hidden slides during PPTX/PDF export.
- **Clipboard, Image Drop & Command Palette (`Ctrl+K`)**:
  - Cross-file internal element clipboard (`Ctrl+C` / `Ctrl+X` / `Ctrl+V` / `Ctrl+D`) preserving embedded image assets.
  - Drag-and-drop or OS clipboard paste for PNG, JPEG, WebP, and GIF images (12 MB limit; oversized images > 2048 px or > 2 MB are automatically downscaled with an inline notice).
  - Full `Ctrl+K` Command Palette integration + accessible Context Menu (right-click or 550 ms touch long-press) + responsive Mobile Bottom Sheet (`44 px` touch targets) + replayable First-Run Tips (also available in Settings).
- **Atomic Verified Saves & Crash Recovery**:
  - Dirty decks autosave every 5 seconds into IndexedDB (`recoverySnapshots`), never `localStorage`.
  - Manual/Done saves write to a temporary IndexedDB key, verify round-trip readability, verify generated `.pptx` ZIP (`PK`) integrity, commit the final metadata + blob, and only then clear the recovery draft.

---

## 2. Keyboard Shortcuts (Edit Mode)

| Shortcut | Action |
| --- | --- |
| `Ctrl+Z` | Undo last command (up to 120 reversible diff entries) |
| `Ctrl+Y` / `Ctrl+Shift+Z` | Redo |
| `Ctrl+S` | Verified local save |
| `Ctrl+K` | Open Command Palette (Slides & Workspace actions) |
| `Ctrl+A` | Select all unlocked visible objects on active slide |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copy / Cut / Paste objects (or paste OS clipboard image) |
| `Ctrl+D` | Duplicate selected objects |
| `Delete` / `Backspace` | Delete selected unlocked objects |
| `Arrow Keys` | Nudge selected objects by `1 px` |
| `Shift + Arrow Keys` | Nudge selected objects by `10 px` |
| `Ctrl+G` / `Ctrl+Shift+G` | Group / Ungroup selection |
| `Ctrl+]` / `Ctrl+[` | Bring Forward / Send Backward |
| `Ctrl+Shift+]` / `Ctrl+Shift+[` | Bring to Front / Send to Back |
| `Tab` / `Shift+Tab` | Cycle selection through elements on slide |
| `Enter` | Edit selected text box inline |
| `F2` | Focus Layers panel to rename selected object |
| `Escape` | Exit text editing / cancel Format Painter / clear selection |
| `F5` | Start Presenter Slide Show |

---

## 3. Architecture & Key Design Decisions

### Schema v2 & Migration (`slidesMigrate.ts`)
- Every deck is normalized through `migrateDeck()` on load. Legacy v1 decks and malformed JSON payloads never throw; orphans are pruned and damaged files recover cleanly to a valid blank deck with a user notice.
- Inline `data:image/...` strings are extracted into a deduplicated `deck.assets` map keyed by deterministic content hash (`assetId`), keeping undo history and serialized metadata compact.
- Element URL links pass through `sanitizeSlideLinkUrl()` enforcing a strict `http:`, `https:`, and `mailto:` allowlist.

### Grouping Architecture (`GroupElement` vs. flat `groupId`)
- Phase S0 implements groups as an explicit `GroupElement` (`type: 'group'`, `children: SlideElement[]` stored in group-local coordinates) rather than flat `groupId` tagging alone.
- **Rationale**: A dedicated container node maps cleanly to Konva `<Group>`, keeps z-order drag-and-drop in the Layers panel atomic, prevents orphaned `groupId` states during undo/redo or partial deletes, and flattens deterministically to absolute slide coordinates during `.pptx` and `.pdf` export (`flattenSlideElementsForExport`). `groupId?` remains on `SlideElementBase` for child metadata and backward-compatible migration.

### Command-Based Undo/Redo (`slidesCommands.ts` & `useSlidesStore.ts`)
- Each open presentation tab gets an isolated session under `useSlidesStore.docs[fileId]` while sharing a cross-file element `clipboard`.
- Instead of cloning full deck snapshots on every edit, commands emit compact reversible diff ops (`elements-add`, `elements-remove`, `elements-patch`, `elements-reorder`, `elements-group`, `slides-move`, `sections-update`, etc.) with 800 ms coalescing for rapid typing/nudging/dragging and a 120-entry stack cap.
- Image binary strings live in `deck.assets` and are never duplicated inside history entries.

### Bundle & Fault Isolation
- Heavy export/import libraries (`pptxgenjs`, `jszip`, `pdf-lib`) are dynamically imported inside `slidesPure.ts` only when saving, importing, or exporting.
- `SlidesPresenter`, `SlidesDialogs`, `SlidesSorterView`, and `SlidesOutlineView` are code-split via `React.lazy`.
- Filmstrip, Stage, and Inspector each sit inside an inline `<ErrorBoundary>` and individual canvas elements sit inside `SlideElementErrorBoundary` so one malformed element cannot crash the entire presentation.

---

## 4. Current Scope & Honest Limitations (Phase S0)

- **Transitions & Animations**: Slide transitions (`None`, `Fade`, `Slide`, `Zoom`) are supported in Presenter mode. Per-object entrance/emphasis/exit animation timelines are not yet implemented (planned for a later phase).
- **Slide Master**: Footer text, slide numbers, and top accent bar are editable globally; full custom layout master editing is not yet implemented.
- **Charts & Media**: Bar, Line, and Pie charts are supported natively; embedded audio/video playback and advanced chart types are out of scope for Phase S0.
- **PPTX Round-Trip Fidelity (Beta)**: Standard text, shapes, images, tables, charts, speaker notes, and flattened groups export cleanly to `.pptx` and `.pdf`. Advanced PowerPoint SmartArt, embedded macros, and complex theme gradients imported from external decks are simplified on import.
