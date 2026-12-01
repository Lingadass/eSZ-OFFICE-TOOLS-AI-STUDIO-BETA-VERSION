# eSZ OFFICE — PDF Editing Guide (Phases 0–5 & Production Hardening)

## Overview
eSZ OFFICE runs **100% locally and offline** inside the browser. Phases 0–5 and the production hardening pass deliver a standard-compliant PDF annotation suite, direct PDF content-editing toolkit, interactive AcroForm filling & Form Designer, visible Signatures suite, visual/text PDF comparison, optimization presets, extended Office/Markdown converters, attachments & OCG layers panels, File Vault batch PDF operations, PDF/A & Accessibility auditing, and Tamil/Unicode shaping — while preserving strict performance, bundle-splitting, memory-release, security, and accessibility invariants (`<= 7` live canvases, canvas pixel cap, mixed page sizes, rotation-aware text layer).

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

### Phase 3 — Forms & Signatures
1. **Inline Form Filling Directly on the Page (`PdfFormOverlayLayer.tsx`)**:
   - Click directly inside interactive AcroForm fields on any PDF page to type, toggle, or select (`text`, `multiline`, `checkbox`, `radio`, `dropdown`, `listbox`, `date`, `button`, and `signature` fields).
   - Full **`Tab` / `Shift+Tab`** keyboard navigation across fields (including automatically jumping across pages).
   - **Field Highlighting Toggle**: Highlights all fillable fields cleanly with a blue tint so fields are immediately discoverable.
   - **Required-Field Markers & Live Validation**: Displays required indicators (`*` + red border) and validates `required`, `maxLength`, `number`, `date`, `email`, `phone`, and custom `regex` rules.
   - **Auto-Fill from Saved Profile**: Save your local profile (Full Name, Email, Phone, Address, City, Country, Company, Job Title) in IndexedDB (`db.settings`, never `localStorage`) and fill matching fields in one click.
2. **Form Designer (`PdfFormDesigner.tsx` & `pdfForms.ts`)**:
   - Open the docked **Forms** side panel in Edit mode to add real ISO 32000 AcroForm fields onto any page: **Text**, **Multiline**, **Checkbox**, **Radio Group**, **Dropdown**, **List Box**, **Date**, **Signature** (`/FT /Sig`), and **Button**.
   - Drag fields directly on the page to reposition and use the corner handle to resize (rotation-aware for `0°/90°/180°/270°` pages).
   - **Properties Inspector**: Edit `name`, `defaultValue`, `tooltip` (`/TU`), `required`, `readOnly`, `maxLength`, `fontSize`, `borderColor`, `fillColor`, `tabOrder`, `format`/`validationPattern`, `options`, `radioGroupName`, and `buttonLabel`.
   - **Auto-Detect Fields**: Scans flat/non-interactive PDF forms for underline blanks (`____`), colon-ended field labels (`Name:`, `Email:`, `Date:`, `Signature:`), and checkbox brackets (`[ ]`, `☐`) to generate editable interactive fields automatically.
3. **Signatures & Initials Suite (`PdfFormsAndSignModal.tsx` & `pdfSignatureUtils.ts`)**:
   - **Draw**: Smooth pointer canvas with pen thickness, ink colors, and transparent PNG output.
   - **Type**: 4 distinct offline signature styles (*Classic Script*, *Calligraphy*, *Formal Serif*, *Handwritten*) rendered locally to transparent PNG without external font CDNs.
   - **Upload**: Upload a signature photo/PNG with automatic paper/white background removal and cleanup threshold slider.
   - **Camera Capture**: Capture a handwritten signature on paper via your device camera (`getUserMedia`) with automatic on-device background removal.
   - **Saved Signatures & Initials Library**: Save multiple signatures and initials locally in IndexedDB (never `localStorage`) for one-click reuse across documents.
   - **Guided "Sign Here" Flow**: Highlights unsigned signature fields directly on the page and in the toolbar; clicking **Sign Here** jumps straight to the next unsigned field and stamps your signature inside it.
   - **Date + Text Companion Stamps**: Optionally attach today's date (`YYYY-MM-DD`) and/or a custom signer caption alongside any placed or field-stamped signature.
4. **Form Data Import / Export & Lifecycle**:
   - **Export** current form data locally in **JSON**, **CSV**, **XFDF** (XML), and **FDF** (`%FDF-1.2`) formats.
   - **Import** form data from **JSON**, **CSV**, **XFDF**, or **FDF** files into matching fields.
   - **Clear Form** (with inline confirmation) and **Flatten Form** (permanently bakes filled values into static page content via `form.flatten()` with inline confirmation).

### Phase 4 — Organize, Optimize & Convert (Extended)
1. **Compare Two PDFs (`PdfCompareModal.tsx` & `pdfCompare.ts`)**:
   - Compare the active PDF against another PDF from your File Vault or local disk completely offline.
   - **Visual Diff Overlay & Side-by-Side**: Highlights removed pixels in crimson and added pixels in royal blue with an adjustable sensitivity slider and pixel-delta percentage, or switches to side-by-side page inspection.
   - **Text Diff Report**: Deterministic LCS line-by-line text comparison per page with added/removed summary badges and page jump pills.
2. **Optimize Presets (`PdfOptimizeAndAuditModal.tsx`, `pdfOptimize.ts`, `pdfAudit.ts`)**:
   - One-click **Web (Balanced)**, **Print (High Quality)**, and **Smallest File** presets with live **Before → After** size & percentage savings preview before applying or saving a copy.
   - Configurable JPEG downsampling (DPI & quality), **Linearize for Fast Web View** (`@mssio/qpdf-wasm`), metadata scrubbing (Author, Title, Producer, XMP), and embedded attachment stripping.
3. **Extended Offline Converters (`PdfSecurityAndConvertModal.tsx`, `pdfConverters.ts`, `pdfConvert.ts`)**:
   - **PDF → Word / Docs (`.docx`)** *(Best-effort)*: Extracts headings and paragraphs directly into an editable Docs file saved in your File Vault.
   - **PDF → Markdown / Plain Text (`.md` / `.txt`)**: Exports structured Markdown or plain text across all pages.
   - **PDF → Sheets (`.xlsx`)** *(Best-effort)*: Heuristic row/column gap table detection into a multi-sheet workbook saved in your File Vault.
   - **PDF → Slides (`.pptx`)** *(Best-effort)*: Converts each page into a presentation slide (with optional rendered page snapshot images + extracted speaker notes) saved directly in your File Vault.
   - Keeps existing **Images → PDF**, **PDF → Images (`.zip`)**, **Office/Text → PDF**, and **OCR to Searchable PDF**.
4. **Attachments & Layers (OCG) Sidebar Panels (`PdfAttachmentsAndLayersPanel.tsx`)**:
   - **Attachments (Paperclip tab)**: List embedded `/Names /EmbeddedFiles`, extract/download individual attachments, and add or remove attachments in Edit mode.
   - **Layers / OCG (Layers tab)**: List Optional Content Groups (`/OCProperties /OCGs`) and toggle/save visibility states (`/D /ON` and `/D /OFF`). Zero DOM `<canvas>` elements are rendered in the sidebar.
5. **Batch PDF Operations in File Vault (`FileManagerView.tsx` & `PdfBatchOperationsModal.tsx`)**:
   - Multi-select PDFs directly in the local File Manager (or click **Select All PDFs**) and launch **Batch PDF Tools** to run **Batch Optimize**, **Merge Selected PDFs**, **Batch Watermark & Page Numbers**, **Batch Export Markdown (`.zip`)**, or **Batch Flatten Forms & Scrub Metadata** with live progress and per-file summaries without overwriting originals.
6. **PDF/A Archival Check (Report Only) & Accessibility Checker (`PdfOptimizeAndAuditModal.tsx`)**:
   - **PDF/A Check (Report Only)**: Inspects encryption, XMP `/Metadata` stream, `/OutputIntents` color profile, catalog JavaScript, and embedded fonts.
   - **Accessibility Checker + Quick Fix**: Audits Document Title, `/Lang`, `/ViewerPreferences /DisplayDocTitle`, Tagged PDF (`/StructTreeRoot` + `/MarkInfo`), and Image `/Alt` tags — with an inline **Quick Fix** form to write Title, BCP-47 Language (e.g., `en-US`, `ta-IN`, `hi-IN`), and `DisplayDocTitle` directly into the PDF.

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
| `Tab` / `Shift+Tab` | Move to next / previous interactive form field across pages |
| `Delete` / `Backspace` | Delete selected annotations |
| `Ctrl/Cmd+C` / `X` / `V` / `D` | Copy / Cut / Paste / Duplicate selected annotations (or paste OS image) |
| `Ctrl/Cmd+A` | Select all annotations on current page |
| `Arrow` / `Shift+Arrow` | Nudge selected annotations by 1px / 10px |
| `Ctrl/Cmd+G` / `Ctrl/Cmd+Shift+G` | Group / Ungroup selected annotations |
| `[` / `]` | Send backward / Bring forward |
| `Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z` / `Ctrl/Cmd+Y` | Undo / Redo (150-step depth) |
| `Ctrl/Cmd+K` | Open global Command Palette (search files + 30+ PDF tools, Compare, Optimize, Audit, Forms, OCR, Redact, Snapshots) |
| `Ctrl/Cmd+S` | Save PDF locally (commits content edits + preserves editable annotations) |
| `Esc` | Cancel Format Painter / Deselect / Return to Select tool |

## Phase 5 — UX Quality Bar, Safety, Accessibility & Unicode/Tamil Support
- **Discoverability**:
  - Dismissible 4-step **First-Run PDF Editor Coach Marks** (`src/modules/pdf/PdfCoachMarks.tsx`) persisted in IndexedDB (`pdf_coach_marks_dismissed_v1`) and replayable anytime via **Settings → Replay PDF Editor Tips** or `Ctrl+K`.
  - **Command Palette (`Ctrl+K`)** (`src/modules/pdf/pdfCommandBus.ts` + `src/shell/SearchPalette.tsx`): 30+ searchable PDF actions (tools, Compare, Optimize, Accessibility Check, Forms, Sign, Organize, Overlays, Convert, OCR, Redact, Save Copy, Version Snapshots, Stylus-First Mode) with zero heavy PDF imports in the main PWA bundle.
- **Forgiveness & Safety**:
  - **5-second IndexedDB Edit Autosave & Crash Recovery** (`src/modules/pdf/usePdfSafetyAndRecovery.ts`): snapshots dirty annotations/text-edits/image-edits to `db.recoverySnapshots` every 5 seconds and presents a non-blocking **Restore Draft / Discard** banner on reopen after unexpected close.
  - **Automatic Version Snapshots & Revert to Original** (`src/modules/pdf/PdfVersionSnapshotsModal.tsx`): captures the original baseline PDF on open and automatically snapshots before destructive actions (permanent redaction, flattening, content-edit commit, optimization, metadata scrub) into `db.docVersions` + `db.fileBlobs`.
  - **Save As Copy (Never Silently Overwrite Original)**: explicit **Save As Copy (Keep Original)** alongside **Save (Keep Editable)**, **Save Flattened Copy**, and **Export Flattened for Print**.
  - **Large-PDF Warning**: non-blocking dismissible banner for PDFs exceeding `25 MB` or `150 pages`.
- **Touch, Stylus & Performance**:
  - `44px` minimum mobile touch targets on the responsive bottom tool rail (`PdfToolRail.tsx`), long-press context menu, enlarged resize/rotate handles on coarse touch pointers, and **two-finger pan/zoom draw abort** (`activePointers >= 2`).
  - **Stylus-First Mode** (`pdf_stylus_first_v1` in IndexedDB): when enabled on tablets, finger touches pan/scroll cleanly while only stylus (`pointerType === 'pen'`) or mouse draws.
  - **`requestAnimationFrame` pointermove throttling** in `PdfEditLayer.tsx`, strict `<= 7` live page canvases / `0` sidebar canvases, and **cancellable job runner** (`runCancellableJob` in `src/core/workers/workerPool.ts`) supporting `AbortSignal` and `> 500ms` delayed progress reporting.
- **Accessibility & i18n-Ready Strings**:
  - Centralized `PDF_UI_STRINGS` (`src/modules/pdf/pdfEditStrings.ts`), ARIA toolbar labels, visible `:focus-visible` focus rings (`src/index.css`), `prefers-reduced-motion` compliance, and `aria-live="polite"` screen-reader announcements for tool switches, undo/redo, stylus mode, and save actions.
- **Tamil & Complex Unicode Text Support (`src/modules/pdf/pdfUnicodeText.ts`)**:
  - Live text boxes render Tamil (`U+0B80–U+0BFF`) and other complex scripts via browser HarfBuzz shaping (`"Noto Sans Tamil", "Latha", "Nirmala UI", "Tamil Sangam MN", system-ui, sans-serif`) with a subtle `Unicode / Tamil` badge in Edit mode.
  - On Editable Save (`pdfAnnotWriter.ts`), exact Unicode codepoints are stored losslessly in ISO 32000 UTF-16BE `/Contents` (`PDFHexString.fromText`) and `ESZData`, verified by automated round-trip tests (`"வணக்கம் உலகம் — eSZ OFFICE"`).
  - For visual appearance streams (`/AP /N`) and flattened exports (`pdfPure.ts`), complex-script text boxes automatically render a crisp 2× DPR HarfBuzz Canvas PNG XObject so Tamil ligatures and vowel signs display accurately across Chrome, Adobe Acrobat, and macOS Preview without garbling.

## Production Hardening (Steps 1–7)
- **Modular Architecture**: Oversized PDF files were split cleanly into focused modules (`pdfCompare.ts`, `pdfOptimize.ts`, `pdfConverters.ts`, `pdfAttachmentsAndLayers.ts`, `pdfAudit.ts`, `pdfPhase04Shared.ts`, `pdfAnnotGeometry.ts`, `pdfAnnotSerialize.ts`, `pdfFormDataFormats.ts`, `pdfFormDetectAndValidate.ts`, `PdfEditVectorLayer.tsx`, `PdfEditHtmlOverlays.tsx`, `PdfOverlaysControls.tsx`, `PdfOverlaysPreviewPane.tsx`, `PdfOrganizePagesTab.tsx`, `PdfOrganizeGeometryTab.tsx`, `PdfOrganizeToolsTabs.tsx`, `PdfModalsHost.tsx`, `PdfWorkspaceChrome.tsx`, and dedicated hooks).
- **Bundle Splitting & Lazy Loading**: All 8 PDF modals (`PdfModalsHost.tsx`), secondary panels (`PdfCommentsPanel`, `PdfFormDesigner`, `PdfBookmarksEditor`, `PdfAttachmentsAndLayersPanel`), secondary app views (`FileManagerView`, `SettingsView`, `ImplementationReportView`, `LegalViews`), and heavy converters (`jszip`, `docsPure`, `sheetsPure`, `slidesPure`) are dynamically code-split and loaded only on demand.
- **Scoped Error Isolation**: Tab-scoped inline `<ErrorBoundary variant="inline">` isolates active document crashes in `WorkspaceView.tsx`, and `<ErrorBoundary variant="modal">` isolates lazy-loaded PDF dialogs in `PdfModalsHost.tsx`.
- **Memory & Cancellation Hygiene**: Long-running offline engines (`pdfCompare`, `pdfOptimize`, `pdfConverters`, `pdfConvert`, `pdfOcrWorker`, `pdfEngine.applyTrueRedactions`) accept `AbortSignal`, yield between pages, call `page.cleanup()`, and zero out offscreen canvases via `releaseCanvas()` to prevent GPU/memory leaks.
- **Uniform Modal Accessibility**: All 8 PDF modals share `usePdfModalA11y` for `Escape` dismissal when idle, focus restoration to the triggering button, and guarded backdrop closing.
- **Security & Offline Purity**: Automated regression tests enforce strict `http:`/`https:`/`mailto:` URL allowlisting, production CSP & security headers (`vite.config.ts`), `public/assets` hygiene (`scripts/check-public-assets.mjs`), and zero `localStorage`, unsafe HTML sinks, or unexpected network APIs inside `src/modules/pdf/`.

## Safe Save (Atomic & Verified PDF Persistence)
Every PDF write path in eSZ OFFICE (in-place save, Save As Copy, Save Flattened Copy, Content-Edit commit, Form save, Modal edits, and Batch PDF operations) passes through a shared transactional save pipeline (`src/modules/pdf/pdfSaveGuard.ts`) designed so user edits are **never silently lost or overwritten with corrupt bytes**:

1. **Strict Transaction Order (`runVerifiedSave`)**:
   - Acquires a per-file save mutex and blocks concurrent saves while background PDF workers (OCR, Optimize, Convert, Redact, Batch) are active.
   - **Step 1 — Compute**: Builds the updated PDF bytes without mutating any React state, Zustand edit store, overlays, or recovery drafts.
   - **Step 2 — Verify (`verifyPdfBytes`)**: Confirms `%PDF-` header and `%%EOF` trailer, re-parses with `pdf-lib` (rejecting unexpected encryption), checks expected page count (or explicit delta), runs a lazy-loaded `pdf.js` page-1 render (`<= 256 px` offscreen canvas) with blank-output detection, and supports optional lazy-loaded `qpdf-wasm --check` in a Web Worker.
   - **Step 3 — Snapshot**: Captures a local pre-save version snapshot of the previous bytes.
   - **Step 4 — Atomic Persist (`atomicPersist`)**: Stages the new blob to a temporary key (OPFS `.tmp` or IndexedDB `fileBlobs` temp entry), reads it back to verify exact byte length and SHA-256 digest, commits via `saveTabBlob`, and removes the temp staging entry. On any failure, the temp entry is deleted and the previous file version remains untouched.
   - **Step 5 — Commit UI State**: Only after verification and persistence both succeed are `pdfBytes`, `useEditStore` pending edits, overlays, and the crash-recovery draft cleared.
   - **Step 6 — One-Click Undo Save**: Keeps the previous verified version locally until the next successful save so users can restore it in one click.
2. **Failure UX ("Never Lose Work")**:
   - If any step fails or verification times out, edit mode stays active, the tab displays an **Unsaved changes** indicator, recovery drafts stay intact, and a persistent error banner (`"Couldn't save — your edits are still here."`) offers **Retry**, **Download recovery copy** (downloads generated bytes if available, or current in-memory PDF + JSON of all pending edits), **Save as new file**, and **Dismiss**.
   - Storage quota failures (`StorageQuotaError` / `QuotaExceededError`) display a targeted message with direct links to the **Storage Panel** (`/settings`) and **Trash Cleanup** (`/files`).
3. **Password-Protected PDFs**:
   - Pending edits on an encrypted PDF never overwrite the file with unedited bytes and never clear the recovery draft.
   - Explicit Save opens a modal offering: **(1) Save editable copy without password** (default — decrypts via `qpdf-wasm`, applies all edits, verifies, saves new file), **(2) Save and re-encrypt with the same password** (decrypts → applies edits → re-encrypts AES-256 → verifies re-opening with the password → commits atomically), or **(3) Cancel** (preserves all edits and draft).
   - Silent 5-second autosave preserves recovery snapshots and displays a subtle `"Edits kept in draft — password-protected file"` status chip.
4. **Digitally Signed PDFs (`/ByteRange`)**:
   - On open, `detectPdfDigitalSignature()` inspects AcroForm `/Sig` dictionaries and `/ByteRange` markers. When present, eSZ OFFICE displays a warning banner (`"Editing will invalidate existing digital signatures"`) and defaults the primary Save button to **Save Copy**.
5. **Honest Verification Limits**:
   - Verification is strictly time-boxed to **5 seconds** via `AbortSignal`; a timeout returns `unverified` and aborts without overwriting the file.
   - Deep `qpdf-wasm --check` is automatically skipped on files larger than **50 MB** and surfaced honestly in verification notes.

## Known Limitations (Honest Beta / Best-Effort Disclosure)
- **Tamil & Complex Script Shaping inside PDF Vector Streams**: Client-side `pdf-lib` cannot run OpenType GSUB/GPOS Indic glyph shaping natively, and bundled offline fonts (`Liberation`, `Carlito`, `Caladea`) cover Latin/Cyrillic/Greek scripts. eSZ OFFICE solves this cleanly for PDF text/callout boxes via lossless UTF-16BE `/Contents` preservation + 2× DPR browser HarfBuzz Canvas PNG appearance rendering; however, visual text inside complex-script appearance streams is rasterized rather than vector outline glyphs, and OS-level Tamil font availability (e.g. Noto Sans Tamil / Nirmala UI / Tamil Sangam MN) determines exact glyph styling on-device.
- **Cryptographic PDF Signing (PKCS#7 / `.p12` / `.pfx`)**: eSZ OFFICE currently creates **visible signatures** (embedded PNG signature graphics + optional date/caption stamp and real ISO 32000 `/FT /Sig` AcroForm widget fields) 100% locally. Full cryptographic PKCS#7/CMS detached digital signing with X.509 `.p12`/`.pfx` certificates and `/ByteRange` digest embedding requires heavy ASN.1/DER/PKCS#12 libraries and is **not yet included** in this offline build. The Signature Suite clearly discloses this in the UI.
- **In-place text editing & Find/Replace**: Complex PDFs with heavy multi-column kerning, rotated/curved text paths, gradient/photo backgrounds behind text, or non-Latin scripts outside the bundled open-source font glyph sets may show minor metric reflow or background patch seams. Use **Revert to Original** or `Ctrl+Z` at any time.
- **Image replacement / extraction**: Existing image extraction captures the rendered visual region at current display resolution; replacing or moving covers the original region using the sampled page background color.
- **Password-protected PDFs**: Saving pending edits on an encrypted PDF prompts you to either **Save an editable copy without password** (recommended default) or **Save and re-encrypt with the same password** (AES-256 via `@mssio/qpdf-wasm`, verified by re-opening with the password before persisting). Silent autosave keeps edits safely in your local recovery draft without overwriting unedited bytes.
- **PDF/A Archival Check (Report Only)**: Checks structural PDF/A readiness indicators locally and reports Pass/Warn/Fail findings; it does not perform full ISO 19005 color-space/font-subset PDF/A conversion.
- **PDF → Docs / Sheets / Slides Converters (Best-effort)**: Text-based PDFs convert cleanly into headings, paragraphs, heuristic tables, and slides. Scanned PDFs should be run through **OCR** first, and complex multi-column magazine layouts may require light formatting adjustments after opening in Docs/Sheets/Slides.
- **Zero new dependencies**: Phases 0–5 added zero npm packages beyond the core suite; everything runs 100% offline on `pdf-lib`, `pdfjs-dist`, `@mssio/qpdf-wasm`, `tesseract.js`, `jszip`, `xlsx`, `pptxgenjs`, `docx`, `zustand`, `dexie`, `lucide-react`, and bundled open-source fonts (`Liberation`, `Carlito`, `Caladea`).

