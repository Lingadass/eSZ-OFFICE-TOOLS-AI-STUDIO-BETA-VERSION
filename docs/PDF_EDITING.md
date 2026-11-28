# eSZ OFFICE — PDF Editing Guide (Phase 0, Phase 1 & Phase 2)

## Overview
eSZ OFFICE runs **100% locally and offline** inside the browser. Phases 0–2 deliver a standard-compliant PDF annotation suite and direct PDF content-editing toolkit on top of the virtualized PDF viewer while preserving all STEP 1a/1b performance guarantees (`<= 7` live canvases, canvas pixel cap, mixed page sizes, rotation-aware text layer).

## Implemented Capabilities

### Phase 0 — Architecture & Hybrid Save Pipeline
- **Explicit View / Edit Mode**: View mode keeps files strictly read-only. Entering Edit mode reveals the responsive left tool rail (bottom bar on mobile), contextual property bar, object selection layer, and status hints.
- **Per-Document Edit Store (`useEditStore.ts`)**: Command-based undo/redo with **150-step depth**, multi-select (`Shift+click`), copy/cut/paste/duplicate, nudge, z-order (`[`, `]`), lock, group/ungroup (`Ctrl+G` / `Ctrl+Shift+G`), persisted tool defaults & custom stamps in IndexedDB (never `localStorage`).
- **Hybrid Save Pipeline (`pdfAnnotWriter.ts` & `pdfAnnotReader.ts`)**:
  - **Save (Keep Editable — default)**: Commits pending Phase 2 page-content edits cleanly into PDF content streams and writes Phase 1 markup as real ISO 32000 PDF annotation dictionaries (`Highlight`, `Underline`, `StrikeOut`, `Squiggly`, `Text` + `/Popup`, `FreeText` + callout `/CL`, `Ink`, `Square`, `Circle`, `Line` + `/LE`, `Polygon`, `PolyLine`, Cloud `/BE`, `Stamp`, `Link`) with `/AP /N` Form XObject appearance streams.
  - **Save Flattened Copy**: Creates a new vault PDF with all editable annotations and overlays permanently baked into page content streams while keeping your working file editable.
  - **Export Flattened for Print / Print**: Produces a print-ready flattened PDF.
  - **Security**: Native `/Widget` AcroForm fields and native `/Link` annotations are preserved. All links (manual and auto-detected) are validated against the strict `http:`, `https:`, and `mailto:` allowlist (`javascript:` and other schemes are always blocked).

### Phase 1 — Markup & Annotation Suite
- **Text Markup**: Select real PDF text for the floating mini-toolbar (5 highlight colors, Underline, Strikethrough, Squiggly, Add Comment, Copy — strictly offline with no web-search action) with multi-line `QuadPoints` and drag-rectangle fallback on scanned pages.
- **Sticky Notes & Comments Panel**: Threaded replies, author attribution, status (`Open`, `Accepted`, `Completed`, `Rejected`), filters, sorting, jump-to-page, and offline Markdown / Print export.
- **Shapes & Callouts**: Rectangle, Rounded Rectangle, Ellipse, Line, Arrow (configurable start/end markers), Polygon, Polyline, and Revision Cloud with `Shift` constrain.
- **Freehand Ink & Eraser**: Pen, Highlighter Pen (`multiply`), stroke Eraser, Chaikin smoothing, stylus pressure, and palm/pinch rejection.
- **Text Box (`FreeText`) & Callout**: Double-click inline editing, movable leader tip, and 5 bundled offline fonts (`Liberation Sans`, `Liberation Serif`, `Liberation Mono`, `Carlito`, `Caladea`).
- **Stamps, Images & Measure Tools**: 7 built-in stamps + dynamic Date/Time/User toggle + custom IndexedDB stamps; image paste/drop/crop/flip/rotate; calibrated Distance and Area/Perimeter measurements.

### Phase 2 — Edit Existing Content
1. **Edit Text in Place (Beta / Best-effort)**:
   - Press **`E`** or pick **Edit Text** on the left tool rail to reveal dashed outlines over detected PDF text blocks.
   - Click any block to open an inline editor directly over the page with automatically sampled page background color, font family/size/color/bold/italic/alignment controls, **Add paragraph below**, and **Revert**.
   - Commits real selectable, searchable PDF text on **Apply Content Edits** or **Save**.
   - **Honest Font-Matching Notice**: Because PDFs frequently embed subsetted commercial fonts (e.g. Arial, Times New Roman, Calibri) that cannot legally or technically be re-encoded for arbitrary new characters offline, eSZ OFFICE maps to the closest bundled metric-compatible open-source font (`Liberation Sans`, `Liberation Serif`, `Liberation Mono`, `Carlito`, `Caladea`) and displays a non-blocking banner (e.g. *"Using Liberation Sans as a close match"*) with a **"Why?"** explanation popover.
2. **Add New Page Text Anywhere**:
   - Adds real selectable/searchable PDF page text (via Text flyout → **Add Page Text**) with optional **Invisible OCR-style text layer** mode for scanned pages.
3. **Edit Existing PDF Images**:
   - Detects existing PDF image XObjects directly from the pdf.js operator list (`paintImageXObject` + CTM stack).
   - Select any detected image to move, resize (8 handles), rotate, flip H/V, crop, adjust opacity, replace from file, delete, or extract as PNG.
4. **Edit/Add Links & Auto-Detect URLs**:
   - Create/edit/delete URL, internal page, and email links, or click **Make Links Clickable** to scan the document for plain-text URLs and email addresses (strict `http:`, `https:`, `mailto:` allowlist only).
5. **Bookmarks / Outline Editor**:
   - Switch to the **Outline** sidebar tab in Edit mode to add, rename, adjust target page, reorder, nest (indent/outdent), delete bookmarks, **Auto-generate from headings**, and write real ISO 32000 `/Outlines` into the PDF catalog.
6. **Page-Level Editing in Edit Mode**:
   - **Pages Sidebar**: Drag-and-drop thumbnail reorder, multi-select checkboxes, **+ Blank**, **Duplicate**, **Extract**, and **Delete** (with inline confirmation + `Ctrl+Z` undo). Zero DOM `<canvas>` elements are added to the sidebar.
   - **Organize Modal**: Duplicate selected pages, **Insert PDF...** at position, **Insert Image Page...** at position, plus a **Crop, Resize & Deskew** tab with live visual `/CropBox` drag handles (Current / All / Range), page resize presets (`A4`, `Letter`, `Legal`, `A3`, `A5`, Custom mm + scale content), and `-15°..+15°` deskew with alignment grid preview.
7. **Search & Redact (PII Presets + Metadata Scrub)**:
   - Search across all pages by keyword, regex, or built-in PII presets (**Email**, **Phone**, **Aadhaar**, **PAN**, **SSN**, **Credit Card**).
   - Review matches individually, **Mark for Preview**, or **Confirm Permanent True Redaction** (rasterizes redacted pages to permanently destroy underlying text/graphics) with optional **Metadata & XMP Scrub**.
8. **Whiteout Rectangle & Find/Replace Text (Beta)**:
   - **Whiteout** (Draw flyout) paints an opaque background-sampled patch into page content streams.
   - **Find & Replace** scans text blocks across all pages with per-match context preview and selective replacement.

## Edit Mode Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `V` | Select & Text Markup tool |
| `E` | Edit Text in Place (Beta) tool |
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
| `Ctrl/Cmd+S` | Save PDF locally (commits content edits + preserves editable annotations) |
| `Esc` | Cancel Format Painter / Deselect / Return to Select tool |

## Known Limitations (Honest Beta / Best-Effort Disclosure)
- **In-place text editing & Find/Replace**: Complex PDFs with heavy multi-column kerning, rotated/curved text paths, gradient/photo backgrounds behind text, or non-Latin scripts outside the bundled open-source font glyph sets may show minor metric reflow or background patch seams. Use **Revert** or `Ctrl+Z` at any time.
- **Image replacement / extraction**: Existing image extraction captures the rendered visual region at current display resolution; replacing or moving covers the original region using the sampled page background color.
- **Password-protected PDFs**: Encrypted PDFs must be unlocked/decrypted via **Protect** before writing modified content streams, bookmarks, or annotation dictionaries.
- **Zero new dependencies**: Phases 0–2 added zero npm packages; everything runs offline on existing `pdf-lib`, `pdfjs-dist`, `zustand`, `lucide-react`, and bundled open-source fonts (`Liberation`, `Carlito`, `Caladea`).
