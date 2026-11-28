# Third-Party Licenses — eSZ OFFICE

This document tracks the open-source licenses of all third-party rendering, document processing, OCR, cryptography, UI, and font assets bundled in **eSZ OFFICE**. Every dependency is permissive (MIT, Apache-2.0, BSD-2-Clause, ISC, or SIL OFL 1.1) and runs 100% client-side offline.

## PDF Rendering, Editing, Security & OCR Libraries

| Package | Version | License | Author / Source | Role in eSZ OFFICE |
| --- | --- | --- | --- | --- |
| `pdfjs-dist` | `^6.5.438` | **Apache-2.0** | Mozilla Foundation — https://github.com/mozilla/pdf.js | Local PDF canvas rendering, textLayer extraction, AcroForm reading, and outline parsing. |
| `pdf-lib` | `^1.17.1` | **MIT** | Andrew Dillon — https://github.com/Hopding/pdf-lib | ISO 32000 PDF annotation dictionaries, `/AP /N` Form XObjects, AcroForm creation/filling/flattening, page manipulation, and PDF baking. |
| `@pdf-lib/fontkit` | `^1.1.1` | **MIT** | Devon Govett / Hopding — https://github.com/Hopding/fontkit | TrueType font embedding & subsetting inside `pdf-lib` for bundled offline fonts. |
| `@mssio/qpdf-wasm` | `^1.1.0` | **Apache-2.0** | QPDF / MSSIO — https://github.com/qpdf/qpdf | Client-side WASM real AES-256 / RC4 PDF password encryption, permission flags, decryption, and fast-web-view linearization. |
| `tesseract.js` | `^7.0.0` | **Apache-2.0** | Naptha / Jerome Wu — https://github.com/naptha/tesseract.js | Offline browser OCR engine generating invisible searchable text layers on scanned PDFs. |

## Office Document, Spreadsheet, Presentation & Archive Libraries

| Package | Version | License | Author / Source | Role in eSZ OFFICE |
| --- | --- | --- | --- | --- |
| `docx` | `^9.15.4` | **MIT** | Dolan Miu — https://github.com/dolanmiu/docx | Native `.docx` generation for Docs module and PDF-to-Word conversion. |
| `docx-preview` | `0.4.1` | **Apache-2.0** | Volodymyr Baydalka — https://github.com/VolodymyrBaydalka/docxjs | Read-only View Mode renderer directly from stored `.docx` OOXML bytes. |
| `mammoth` | `^1.13.0` | **BSD-2-Clause** | Michael Williamson — https://github.com/mwilliamson/mammoth.js | Legacy fallback `.docx` HTML importer. |
| `@tiptap/*` | `^3.34.0` | **MIT** | Tiptap GmbH — https://github.com/ueberdosis/tiptap | Rich-text editor runtime and extensions for Docs module. |
| `xlsx` (SheetJS CE) | `^0.18.5` | **Apache-2.0** | SheetJS LLC — https://sheetjs.com | Local `.xlsx` / `.csv` parsing and export for Sheets and PDF table conversion. **Security Note**: The npm `xlsx@0.18.5` release is unmaintained and carries known advisories (Prototype Pollution & ReDoS on untrusted files). All direct imports are isolated behind `src/modules/sheets/xlsxAdapter.ts` so the engine can be swapped cleanly in a future upgrade without modifying spreadsheet logic. |
| `pptxgenjs` | `^4.0.1` | **MIT** | Brent Ely — https://github.com/gitbrent/PptxGenJS | Native PowerPoint `.pptx` generation for Slides and PDF-to-Slides export. |
| `konva` / `react-konva` | `^10.9.1` / `^19.3.2` | **MIT** | Anton Lavrenov — https://github.com/konvajs/konva | Vector slide canvas editor for Slides module. |
| `jszip` | `^3.10.2` | **MIT OR GPL-3.0-or-later** | Stuart Knightley — https://github.com/Stuk/jszip | Reading/writing OOXML containers and local `.zip` vault backups. |
| `wawoff2` | `^2.0.1` | **MIT** | Google / fonttools — https://github.com/Ayms/wawoff2 | Offline WOFF2 font decompression helper. |

## Application Shell, Storage & PWA Runtime

| Package | Version | License | Author / Source | Role in eSZ OFFICE |
| --- | --- | --- | --- | --- |
| `react` / `react-dom` | `^19.0.1` | **MIT** | Meta Platforms, Inc. — https://react.dev | UI component runtime. |
| `react-router-dom` | `^7.18.5` | **MIT** | Remix Software Inc. — https://reactrouter.com | Client-side routing. |
| `zustand` | `^5.1.0` | **MIT** | Poimandres — https://github.com/pmndrs/zustand | Workspace, PDF edit history, and theme state stores. |
| `dexie` | `^4.4.7` | **Apache-2.0** | David Fahlander — https://dexie.org | IndexedDB structured vault, 5s recovery drafts, and PDF version snapshots. |
| `lucide-react` | `^0.546.0` | **ISC** | Lucide Contributors — https://lucide.dev | Crisp SVG interface icons. |
| `motion` | `^12.23.24` | **MIT** | Framer B.V. — https://motion.dev | UI transition primitives (respects `prefers-reduced-motion`). |
| `tailwindcss` / `@tailwindcss/vite` | `^4.3.3` | **MIT** | Tailwind Labs, Inc. — https://tailwindcss.com | Utility CSS design system. |
| `vite-plugin-pwa` / `workbox-window` | `^2.0.0` / `^7.4.1` | **MIT** | Vite PWA / Google Chrome Team | Offline Service Worker precaching & PWA manifest. |

## Bundled Offline Fonts

All offline document fonts in `/public/fonts/*.woff2` and `/public/fonts/*.ttf` are self-hosted and precached by the service worker under the **SIL Open Font License 1.1 (OFL-1.1)**:

| Font Family | Metric Substitute For | Version / Source | License | Files |
| --- | --- | --- | --- | --- |
| **Liberation Serif** | Times New Roman | `2.1.5` — Red Hat, Inc. / Google Corp. (`https://github.com/liberationfonts/liberation-fonts`) | **SIL OFL 1.1** | `liberation-serif-{400,700}-{normal,italic}.{woff2,ttf}` |
| **Liberation Sans** | Arial | `2.1.5` — Red Hat, Inc. / Google Corp. (`https://github.com/liberationfonts/liberation-fonts`) | **SIL OFL 1.1** | `liberation-sans-{400,700}-{normal,italic}.{woff2,ttf}` |
| **Liberation Mono** | Courier New | `2.1.5` — Red Hat, Inc. / Google Corp. (`https://github.com/liberationfonts/liberation-fonts`) | **SIL OFL 1.1** | `liberation-mono-{400,700}-{normal,italic}.{woff2,ttf}` |
| **Carlito** | Calibri | `5.3.0` (`@fontsource/carlito`, upstream Google Crosextra / Łukasz Dziedzic) | **SIL OFL 1.1** | `carlito-{400,700}-{normal,italic}.{woff2,ttf}` |
| **Caladea** | Cambria | `5.3.0` (`@fontsource/caladea`, upstream Google Crosextra / Huerta Tipográfica) | **SIL OFL 1.1** | `caladea-{400,700}-{normal,italic}.{woff2,ttf}` |
