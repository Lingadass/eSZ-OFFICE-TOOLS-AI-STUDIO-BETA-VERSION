import {yieldToMainThread} from '../../core/workers/workerPool';
import {extractRawTextRuns, type PdfRawTextRun} from './pdfTextEdit';
import type {SlideItem} from '../slides/slidesTypes';
import {
  escapeHtml,
  groupRunsIntoTextLines,
  openPdfJsTask,
  releaseCanvas,
  throwIfSignalAborted,
} from './pdfPhase04Shared';

/* -------------------------------------------------------------------------- */
/* Extended Converters (PDF -> MD/Text, Docs, Sheets, Slides)                 */
/* Heavy cross-module serializers (docx / xlsx / pptxgenjs) are loaded        */
/* dynamically on demand so opening a PDF never pulls Docs/Sheets/Slides.     */
/* -------------------------------------------------------------------------- */

export async function pdfToTextAndMarkdown(
  pdfBytes: Uint8Array,
  signal?: AbortSignal,
): Promise<{plainText: string; markdown: string; pageCount: number}> {
  throwIfSignalAborted(signal, 'Markdown export');
  const task = openPdfJsTask(pdfBytes);
  try {
    const doc = await task.promise;
    const plainPages: string[] = [];
    const mdPages: string[] = [];

    for (let p = 1; p <= doc.numPages; p++) {
      throwIfSignalAborted(signal, 'Markdown export');
      const page = await doc.getPage(p);
      try {
        const tc = await page.getTextContent();
        const lines = groupRunsIntoTextLines(extractRawTextRuns(tc.items));
        const sizes = lines.map((l) => l.fontSize).sort((a, b) => a - b);
        const medianSize = sizes.length > 0 ? sizes[Math.floor(sizes.length / 2)] : 11;

        const plainLines: string[] = [];
        const mdLines: string[] = [];
        if (doc.numPages > 1) {
          mdLines.push(`<!-- Page ${p} -->`);
        }

        for (const line of lines) {
          plainLines.push(line.text);
          if (line.fontSize >= medianSize * 1.45 && line.text.length <= 120) {
            mdLines.push(`# ${line.text}`);
          } else if (line.fontSize >= medianSize * 1.2 && line.text.length <= 120) {
            mdLines.push(`## ${line.text}`);
          } else if (/^([•●▪◦*-]|\d+[.)])\s+/.test(line.text)) {
            mdLines.push(`- ${line.text.replace(/^([•●▪◦*-]|\d+[.)])\s+/, '')}`);
          } else {
            mdLines.push(line.text);
          }
        }

        plainPages.push(plainLines.join('\n'));
        mdPages.push(mdLines.join('\n\n'));
      } finally {
        page.cleanup();
      }
      if (p < doc.numPages) await yieldToMainThread();
    }

    return {
      plainText: plainPages.join('\n\n---\n\n'),
      markdown: mdPages.join('\n\n---\n\n'),
      pageCount: doc.numPages,
    };
  } finally {
    await task.destroy();
  }
}

/**
 * Best-effort PDF -> Word/Docs (.docx) into eSZ OFFICE's TipTap HTML + OOXML model.
 */
export async function pdfToDocsHtmlAndDocx(
  pdfBytes: Uint8Array,
  title = 'Converted Document',
  signal?: AbortSignal,
): Promise<{html: string; docxBytes: Uint8Array; pageCount: number}> {
  throwIfSignalAborted(signal, 'PDF to Docs conversion');
  const task = openPdfJsTask(pdfBytes);
  try {
    const doc = await task.promise;
    const htmlParts: string[] = [];

    for (let p = 1; p <= doc.numPages; p++) {
      throwIfSignalAborted(signal, 'PDF to Docs conversion');
      const page = await doc.getPage(p);
      try {
        const tc = await page.getTextContent();
        const lines = groupRunsIntoTextLines(extractRawTextRuns(tc.items));
        const sizes = lines.map((l) => l.fontSize).sort((a, b) => a - b);
        const medianSize = sizes.length > 0 ? sizes[Math.floor(sizes.length / 2)] : 11;

        if (p > 1) {
          htmlParts.push('<hr />');
        }

        if (lines.length === 0) {
          htmlParts.push(`<p><em>[Page ${p} contains non-text or scanned graphics]</em></p>`);
          continue;
        }

        for (const line of lines) {
          const safe = escapeHtml(line.text);
          if (line.fontSize >= medianSize * 1.45 && line.text.length <= 120) {
            htmlParts.push(`<h1>${safe}</h1>`);
          } else if (line.fontSize >= medianSize * 1.2 && line.text.length <= 120) {
            htmlParts.push(`<h2>${safe}</h2>`);
          } else {
            htmlParts.push(`<p>${safe}</p>`);
          }
        }
      } finally {
        page.cleanup();
      }
      if (p < doc.numPages) await yieldToMainThread();
    }

    throwIfSignalAborted(signal, 'PDF to Docs conversion');
    const html = htmlParts.join('\n') || `<p>${escapeHtml(title)}</p>`;
    const {htmlToDocxBytes} = await import('../docs/docsPure');
    const docxBytes = await htmlToDocxBytes(html);
    return {html, docxBytes, pageCount: doc.numPages};
  } finally {
    await task.destroy();
  }
}

/**
 * Pure heuristic table row/column detector from pdf.js text runs (best-effort).
 * Splits each visual row by large horizontal gaps into tabular cells.
 */
export function detectTablesFromTextRuns(runs: PdfRawTextRun[]): string[][] {
  const visible = runs.filter((r) => r.str && r.str.trim().length > 0);
  if (visible.length === 0) return [];

  const sorted = [...visible].sort((a, b) => {
    const ay = a.transform[5] ?? 0;
    const by = b.transform[5] ?? 0;
    if (Math.abs(ay - by) > 4.5) return by - ay;
    return (a.transform[4] ?? 0) - (b.transform[4] ?? 0);
  });

  const rows: PdfRawTextRun[][] = [];
  for (const r of sorted) {
    const ry = r.transform[5] ?? 0;
    const last = rows[rows.length - 1];
    const lastY = last?.[0]?.transform[5] ?? 0;
    if (last && Math.abs(lastY - ry) <= 4.5) {
      last.push(r);
    } else {
      rows.push([r]);
    }
  }

  return rows.map((rowRuns) => {
    rowRuns.sort((a, b) => (a.transform[4] ?? 0) - (b.transform[4] ?? 0));
    const cells: string[] = [];
    let current = '';
    for (let i = 0; i < rowRuns.length; i++) {
      const r = rowRuns[i];
      const fs = Math.max(7, Math.hypot(r.transform[0] ?? 10, r.transform[1] ?? 0) || r.height || 10);
      if (i > 0) {
        const prev = rowRuns[i - 1];
        const prevEnd = (prev.transform[4] ?? 0) + (prev.width || prev.str.length * fs * 0.5);
        const gap = (r.transform[4] ?? 0) - prevEnd;
        if (gap >= Math.max(14, fs * 1.4)) {
          cells.push(current.trim());
          current = r.str;
          continue;
        } else if (gap > 2 && !current.endsWith(' ') && !r.str.startsWith(' ')) {
          current += ' ';
        }
      }
      current += r.str;
    }
    if (current.trim().length > 0 || cells.length > 0) {
      cells.push(current.trim());
    }
    return cells;
  });
}

/**
 * Best-effort PDF -> Sheets (.xlsx) using row/column table detection.
 */
export async function pdfToSheetsWorkbookAndXlsx(
  pdfBytes: Uint8Array,
  title = 'Extracted Tables',
  signal?: AbortSignal,
): Promise<{xlsxBytes: Uint8Array; rowCount: number; pageCount: number}> {
  throwIfSignalAborted(signal, 'PDF to Sheets conversion');
  const task = openPdfJsTask(pdfBytes);
  try {
    const doc = await task.promise;
    const {createBlankWorkbook, workbookToXlsxBytes} = await import('../sheets/sheetsPure');
    const wb = createBlankWorkbook('Page 1');
    wb.sheets = [];
    let totalRows = 0;

    for (let p = 1; p <= doc.numPages; p++) {
      throwIfSignalAborted(signal, 'PDF to Sheets conversion');
      const page = await doc.getPage(p);
      try {
        const tc = await page.getTextContent();
        const matrix = detectTablesFromTextRuns(extractRawTextRuns(tc.items));
        const cells: Record<string, {raw: string}> = {};
        matrix.forEach((row, rIdx) => {
          row.forEach((val, cIdx) => {
            if (val !== '') {
              cells[`${rIdx}:${cIdx}`] = {raw: val};
            }
          });
        });
        if (matrix.length === 0) {
          cells['0:0'] = {raw: `${title} — Page ${p} (no tabular text detected)`};
        }
        totalRows += matrix.length;
        wb.sheets.push({
          id: `sheet_pdf_p${p}`,
          name: `Page ${p}`,
          rowCount: Math.max(20, matrix.length + 5),
          colCount: Math.max(10, ...matrix.map((r) => r.length + 2)),
          cells,
          colWidths: {},
          rowHeights: {},
          merges: [],
          freezeRows: 1,
          freezeCols: 0,
          autoFilterEnabled: false,
          columnFilters: {},
          conditionalRules: [],
          validations: [],
          charts: [],
        });
      } finally {
        page.cleanup();
      }
      if (p < doc.numPages) await yieldToMainThread();
    }

    if (wb.sheets.length === 0) {
      return {
        xlsxBytes: workbookToXlsxBytes(createBlankWorkbook('Page 1')),
        rowCount: 0,
        pageCount: 0,
      };
    }

    wb.activeSheetId = wb.sheets[0].id;
    const xlsxBytes = workbookToXlsxBytes(wb);
    return {xlsxBytes, rowCount: totalRows, pageCount: doc.numPages};
  } finally {
    await task.destroy();
  }
}

/**
 * Best-effort PDF -> Slides (.pptx): converts each PDF page into a slide containing
 * extracted title/body text (and optionally a rendered page image when running in browser).
 */
export async function pdfToSlidesDeckAndPptx(
  pdfBytes: Uint8Array,
  title = 'PDF Presentation',
  options?: {includePageImages?: boolean; maxPages?: number; signal?: AbortSignal},
): Promise<{pptxBytes: Uint8Array; slideCount: number}> {
  throwIfSignalAborted(options?.signal, 'PDF to Slides conversion');
  const task = openPdfJsTask(pdfBytes);
  try {
    const doc = await task.promise;
    const {
      createBlankDeck,
      createSlideFromLayout,
      createSlideUid,
      deckToPptxBytes,
      getSlideTheme,
    } = await import('../slides/slidesPure');
    const theme = getSlideTheme('executive-slate');
    const limit = Math.min(doc.numPages, options?.maxPages ?? 40);
    const slides: SlideItem[] = [];

    for (let p = 1; p <= limit; p++) {
      throwIfSignalAborted(options?.signal, 'PDF to Slides conversion');
      const page = await doc.getPage(p);
      try {
        const tc = await page.getTextContent();
        const lines = groupRunsIntoTextLines(extractRawTextRuns(tc.items));
        const slideTitle = lines[0]?.text.slice(0, 90) || `${title} — Page ${p}`;
        const bodyLines = lines.slice(1, 14).map((l) => l.text);

        let pageImgDataUrl: string | undefined;
        if (options?.includePageImages && typeof document !== 'undefined') {
          let canvas: HTMLCanvasElement | null = null;
          try {
            const vp = page.getViewport({scale: 1.25});
            canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.floor(vp.width));
            canvas.height = Math.max(1, Math.floor(vp.height));
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.fillStyle = '#FFFFFF';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              await page.render({canvasContext: ctx, viewport: vp, canvas}).promise;
              pageImgDataUrl = canvas.toDataURL('image/jpeg', 0.82);
            }
          } catch {
            pageImgDataUrl = undefined;
          } finally {
            releaseCanvas(canvas);
          }
        }

        if (pageImgDataUrl) {
          const slide = createSlideFromLayout('blank', theme, {
            notes: [slideTitle, ...bodyLines].join('\n'),
          });
          slide.elements = [
            {
              id: createSlideUid('img'),
              type: 'image',
              x: 56,
              y: 24,
              width: 848,
              height: 492,
              rotation: 0,
              src: pageImgDataUrl,
              alt: `Page ${p}`,
            },
          ];
          slides.push(slide);
        } else {
          slides.push(
            createSlideFromLayout('title-content', theme, {
              title: slideTitle,
              body: bodyLines.join('\n') || `Converted from Page ${p} of ${title}`,
              notes: `Source: Page ${p} of ${title}`,
            }),
          );
        }
      } finally {
        page.cleanup();
      }
      if (p < limit) await yieldToMainThread();
    }

    throwIfSignalAborted(options?.signal, 'PDF to Slides conversion');
    const deck = createBlankDeck(title, 'executive-slate');
    if (slides.length > 0) {
      deck.slides = slides;
      deck.activeSlideId = slides[0].id;
    }
    const pptxBytes = await deckToPptxBytes(deck);
    return {pptxBytes, slideCount: deck.slides.length};
  } finally {
    await task.destroy();
  }
}
