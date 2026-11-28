# eSZ OFFICE — PDF Editing Guide (Phase 0 & Phase 1)

## Overview
eSZ OFFICE runs **100% locally and offline** inside the browser. Phase 0 (Foundations) and Phase 1 (Markup & Annotation) add a full, standard-compliant PDF annotation and markup workflow on top of the virtualized PDF viewer while preserving all STEP 1a/1b performance guarantees (`<= 7` live canvases, canvas pixel cap, mixed page sizes, rotation-aware text layer).

## Implemented Capabilities (Phase 0 & Phase 1)

### Phase 0 — Architecture & Hybrid Save Pipeline
- **Explicit View / Edit Mode**: View mode keeps files strictly read-only. Entering Edit mode reveals the responsive left tool rail (bottom bar on mobile), contextual property bar, object selection layer, and status hints.
- **Per-Document Edit Store (`useEditStore.ts`)**: Command-based undo/redo with **150-step depth**, multi-select (`Shift+click`), copy/cut/paste/duplicate, nudge, z-order (`[`, `]`), lock, group/ungroup (`Ctrl+G` / `Ctrl+Shift+G`), persisted tool defaults & custom stamps in IndexedDB (never `localStorage`).
- **Hybrid Save Pipeline (`pdfAnnotWriter.ts` & `pdfAnnotReader.ts`)**:
  - **Save (Keep Editable — default)**: Writes real ISO 32000 PDF annotation dictionaries (`Highlight`, `Underline`, `StrikeOut`, `Squiggly`, `Text` + `/Popup`, `FreeText` + callout `/CL`, `Ink`, `Square`, `Circle`, `Line` + `/LE`, `Polygon`, `PolyLine`, Cloud `/BE`, `Stamp`, `Link`) along with `/AP /N` Form XObject appearance streams so Adobe Acrobat, Chrome, macOS Preview, and Firefox all render markup identically—and reopening in eSZ OFFICE reloads every annotation losslessly for continued editing.
  - **Save Flattened Copy**: Creates a new vault PDF with all editable annotations and overlays permanently baked into page content streams while keeping your working file editable.
  - **Export Flattened for Print / Print**: Produces a flattened PDF so printed output includes all annotations cleanly.
  - **Preserves native PDF structure**: Existing `/Widget` AcroForm fields and native third-party `/Link` annotations are preserved untouched. All external URLs are strictly validated against the `http:`, `https:`, and `mailto:` allowlist (`javascript:` and other schemes are blocked on write and read).

### Phase 1 — Markup & Annotation Suite
- **Text Markup**: Select real PDF text to open the floating mini-toolbar (5 highlight colors, Underline, Strikethrough, Squiggly, Add Comment, Copy — strictly offline with no web-search action). Generates multi-line/multi-column `QuadPoints`, with automatic drag-rectangle fallback on scanned pages.
- **Sticky Notes & Comments Panel**: Threaded replies, author attribution, status (`Open`, `Accepted`, `Completed`, `Rejected`), filters (author, type, page, status), sorting, jump-to-page, and offline Markdown / Print summary export.
- **Shapes & Callouts**: Rectangle, Rounded Rectangle, Ellipse, Line, Arrow (configurable start/end markers: None, Arrow, Open Arrow, Circle, Diamond, Square), Polygon, Polyline, and Revision Cloud with fill, stroke, opacity, dash styles, and `Shift` constrain (squares/circles & 45° angles).
- **Freehand Ink & Eraser**: Pen, Highlighter Pen (`multiply` blend), stroke-level Eraser, Chaikin smoothing slider, stylus `PointerEvent.pressure` support, and palm / two-finger pinch rejection.
- **Text Box (`FreeText`) & Callout**: Double-click inline editing, auto-grow, movable callout leader tip, and 5 bundled offline fonts (`Liberation Sans`, `Liberation Serif`, `Liberation Mono`, `Carlito`, `Caladea`) embedded via `PdfFontManager`.
- **Stamps**: 7 built-in stamps (`APPROVED`, `CONFIDENTIAL`, `DRAFT`, `FINAL`, `VOID`, `FOR REVIEW`, `SIGN HERE`), dynamic Date/Time/User stamping toggle, and custom text & image stamps saved in IndexedDB.
- **Images**: Insert via file picker, `Ctrl+V` OS clipboard paste, or drag-and-drop onto any page; supports aspect lock, crop, flip horizontal/vertical, rotate, opacity, and replace image.
- **Measure Tools**: Calibrated Distance and Area/Perimeter tools (`mm`, `cm`, `in`, `pt`).
- **Style Reuse**: Persisted per-tool defaults, **Apply to Similar**, and **Format Painter**.

## Edit Mode Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `V` | Select & Text Markup tool |
| `H` | Toggle Hand (Pan) tool |
| `M` | Highlight tool |
| `N` | Sticky Note tool |
| `T` | Text Box tool |
| `P` | Pen (Freehand) tool |
| `R` | Rectangle tool |
| `O` | Ellipse tool |
| `L` | Line tool |
| `Delete` / `Backspace` | Delete selected annotations |
| `Ctrl/Cmd+C` / `X` / `V` / `D` | Copy / Cut / Paste / Duplicate selected annotations (or paste OS image) |
| `Ctrl/Cmd+A` | Select all annotations on current page |
| `Arrow` / `Shift+Arrow` | Nudge selected annotations by 1px / 10px |
| `Ctrl/Cmd+G` / `Ctrl/Cmd+Shift+G` | Group / Ungroup selected annotations |
| `[` / `]` | Send backward / Bring forward |
| `Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z` / `Ctrl/Cmd+Y` | Undo / Redo (150-step depth) |
| `Ctrl/Cmd+S` | Save editable PDF locally |
| `Esc` | Cancel Format Painter / Deselect / Return to Select tool |

## Known Limitations & Roadmap
- **Phase 2 (Content Editing — Edit Existing Text & Images)**, **Phase 3 (Page Organization, Forms, Signatures, Bates/Links)**, and **Phase 4 (Security, True Redaction, PDF/A, OCR, Accessibility & Performance)** are planned for subsequent phases.
- Password-protected PDFs must be unlocked/decrypted via the **Protect** dialog before saving modified annotation dictionaries.
- Zero new npm packages were added in Phase 0/1; all functionality builds on existing `pdf-lib`, `pdfjs-dist`, `zustand`, `lucide-react`, and bundled open-source fonts (`Liberation`, `Carlito`, `Caladea`).
