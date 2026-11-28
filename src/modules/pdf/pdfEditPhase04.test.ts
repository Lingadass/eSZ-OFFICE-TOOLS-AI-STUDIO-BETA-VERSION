import {describe, expect, it} from 'vitest';
import {PDFDocument, PDFName, PDFString, StandardFonts, rgb} from 'pdf-lib';

// Node 22 polyfill for ES2025 Uint8Array.prototype.toHex required by pdfjs-dist v5
if (typeof (Uint8Array.prototype as {toHex?: () => string}).toHex !== 'function') {
  (Uint8Array.prototype as unknown as {toHex: (this: Uint8Array) => string}).toHex =
    function toHex(this: Uint8Array) {
      let out = '';
      for (let i = 0; i < this.length; i++) {
        out += this[i].toString(16).padStart(2, '0');
      }
      return out;
    };
}
import {
  OPTIMIZE_PRESETS,
  addPdfAttachment,
  applyPdfAccessibilityFixes,
  comparePdfDocuments,
  comparePdfTextLines,
  computeVisualDiffRgba,
  detectTablesFromTextRuns,
  extractPdfLayers,
  listPdfAttachments,
  optimizePdfBytes,
  pdfToDocsHtmlAndDocx,
  pdfToSheetsWorkbookAndXlsx,
  pdfToSlidesDeckAndPptx,
  pdfToTextAndMarkdown,
  removePdfAttachment,
  runPdfArchivalAndAccessibilityCheck,
  setPdfLayerVisibility,
} from './pdfPhase04';

async function buildTextPdf(pages: string[], meta?: {title?: string; author?: string}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  if (meta?.title) doc.setTitle(meta.title);
  if (meta?.author) doc.setAuthor(meta.author);
  const font = await doc.embedFont(StandardFonts.Helvetica);

  for (const content of pages) {
    const page = doc.addPage([595, 842]);
    const lines = content.split('\n');
    let y = 760;
    for (const line of lines) {
      page.drawText(line, {x: 50, y, size: 12, font, color: rgb(0.1, 0.1, 0.1)});
      y -= 20;
    }
  }
  return doc.save();
}

async function buildPdfWithOcgLayers(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);

  const ocg1Ref = doc.context.register(
    doc.context.obj({
      Type: PDFName.of('OCG'),
      Name: PDFString.of('Floor Plan'),
    }),
  );
  const ocg2Ref = doc.context.register(
    doc.context.obj({
      Type: PDFName.of('OCG'),
      Name: PDFString.of('Electrical Grid'),
    }),
  );

  doc.catalog.set(
    PDFName.of('OCProperties'),
    doc.context.obj({
      OCGs: [ocg1Ref, ocg2Ref],
      D: {
        BaseState: PDFName.of('ON'),
        ON: [ocg1Ref],
        OFF: [ocg2Ref],
      },
    }),
  );

  return doc.save();
}

describe('Phase 4 — Compare, Optimize, Converters, Attachments, Layers & Audit', () => {
  it('computes deterministic LCS line-by-line text diffs', () => {
    const diff = comparePdfTextLines(
      ['Clause 1: Payment', 'Amount: $100', 'Signed by Alice'],
      ['Clause 1: Payment', 'Amount: $150', 'Net 30 Terms', 'Signed by Alice'],
    );
    expect(diff.filter((d) => d.kind === 'same').map((d) => d.text)).toEqual([
      'Clause 1: Payment',
      'Signed by Alice',
    ]);
    expect(diff.filter((d) => d.kind === 'removed').map((d) => d.text)).toEqual(['Amount: $100']);
    expect(diff.filter((d) => d.kind === 'added').map((d) => d.text)).toEqual([
      'Amount: $150',
      'Net 30 Terms',
    ]);
  });

  it('computes RGBA visual diff overlay metrics accurately', () => {
    // 4 pixels: 2 identical white, 1 darker in A (removed -> crimson), 1 darker in B (added -> blue)
    const rgbaA = new Uint8ClampedArray([
      255, 255, 255, 255,
      255, 255, 255, 255,
      20, 20, 20, 255,
      255, 255, 255, 255,
    ]);
    const rgbaB = new Uint8ClampedArray([
      255, 255, 255, 255,
      255, 255, 255, 255,
      255, 255, 255, 255,
      10, 10, 10, 255,
    ]);
    const out = new Uint8ClampedArray(rgbaA.length);
    const stats = computeVisualDiffRgba(rgbaA, rgbaB, out, 20);
    expect(stats.diffPixelCount).toBe(2);
    expect(stats.diffPercent).toBe(50);
    // Pixel 2 -> crimson (225, 29, 72)
    expect(out[8]).toBe(225);
    expect(out[9]).toBe(29);
    expect(out[10]).toBe(72);
    // Pixel 3 -> royal blue (37, 99, 235)
    expect(out[12]).toBe(37);
    expect(out[13]).toBe(99);
    expect(out[14]).toBe(235);
  });

  it('compares two multi-page PDF documents and reports changed pages', async () => {
    const pdfA = await buildTextPdf(['Header Alpha\nLine One\nUnchanged', 'Page Two Same']);
    const pdfB = await buildTextPdf(['Header Alpha\nLine Modified\nUnchanged', 'Page Two Same']);
    const report = await comparePdfDocuments(pdfA, pdfB);

    expect(report.pageCountA).toBe(2);
    expect(report.pageCountB).toBe(2);
    expect(report.changedPages).toEqual([1]);
    expect(report.totalAdded).toBe(1);
    expect(report.totalRemoved).toBe(1);
    expect(report.pages[1].hasChanges).toBe(false);
  });

  it('optimizes PDFs with Web, Print, and Smallest presets including metadata scrub & attachment removal', async () => {
    const base = await buildTextPdf(['Quarterly Revenue Report\nTotal: $1,250,000'], {
      title: 'Confidential Q4 Report',
      author: 'Finance Team',
    });
    const withAtt = await addPdfAttachment(
      base,
      'appendix.txt',
      new TextEncoder().encode('Supplemental numbers for Q4'),
      {mimeType: 'text/plain'},
    );

    const optSmallest = await optimizePdfBytes(withAtt, {
      ...OPTIMIZE_PRESETS.smallest,
      downsampleImages: false, // Node test env without DOM canvas
    });
    expect(optSmallest.originalSize).toBe(withAtt.byteLength);
    expect(optSmallest.optimizedSize).toBeGreaterThan(0);
    expect(optSmallest.removedMetadata).toBe(true);
    expect(optSmallest.removedAttachments).toBe(true);

    const reloaded = await PDFDocument.load(optSmallest.bytes);
    expect(reloaded.getTitle() ?? '').toBe('');
    expect(reloaded.getAuthor() ?? '').toBe('');
    const remainingAtts = await listPdfAttachments(optSmallest.bytes);
    expect(remainingAtts.length).toBe(0);
  });

  it('converts PDF to Markdown, plain text, Docs (.docx), Sheets (.xlsx), and Slides (.pptx)', async () => {
    const pdfBytes = await buildTextPdf([
      'Project Roadmap\n- Milestone 1: Launch\n- Milestone 2: Scale',
      'Q1 Summary\nRevenue Growth 24%',
    ]);

    const textRes = await pdfToTextAndMarkdown(pdfBytes);
    expect(textRes.pageCount).toBe(2);
    expect(textRes.plainText).toContain('Project Roadmap');
    expect(textRes.markdown).toContain('- Milestone 1: Launch');

    const docsRes = await pdfToDocsHtmlAndDocx(pdfBytes, 'Roadmap');
    expect(docsRes.pageCount).toBe(2);
    expect(docsRes.html).toContain('Project Roadmap');
    // DOCX is a ZIP container starting with PK (0x50, 0x4B)
    expect(docsRes.docxBytes[0]).toBe(0x50);
    expect(docsRes.docxBytes[1]).toBe(0x4b);

    const sheetsRes = await pdfToSheetsWorkbookAndXlsx(pdfBytes, 'Roadmap');
    expect(sheetsRes.pageCount).toBe(2);
    expect(sheetsRes.rowCount).toBeGreaterThan(0);
    expect(sheetsRes.xlsxBytes[0]).toBe(0x50);
    expect(sheetsRes.xlsxBytes[1]).toBe(0x4b);

    const slidesRes = await pdfToSlidesDeckAndPptx(pdfBytes, 'Roadmap', {
      includePageImages: false,
    });
    expect(slidesRes.slideCount).toBe(2);
    expect(slidesRes.pptxBytes[0]).toBe(0x50);
    expect(slidesRes.pptxBytes[1]).toBe(0x4b);
  });

  it('detects tabular rows and columns from spaced text runs', () => {
    const matrix = detectTablesFromTextRuns([
      {str: 'Item', width: 25, height: 11, transform: [11, 0, 0, 11, 50, 700]},
      {str: 'Qty', width: 20, height: 11, transform: [11, 0, 0, 11, 180, 700]},
      {str: 'Price', width: 28, height: 11, transform: [11, 0, 0, 11, 280, 700]},
      {str: 'Widget A', width: 45, height: 11, transform: [11, 0, 0, 11, 50, 680]},
      {str: '10', width: 14, height: 11, transform: [11, 0, 0, 11, 180, 680]},
      {str: '$49.00', width: 35, height: 11, transform: [11, 0, 0, 11, 280, 680]},
    ]);
    expect(matrix).toEqual([
      ['Item', 'Qty', 'Price'],
      ['Widget A', '10', '$49.00'],
    ]);
  });

  it('supports embedded PDF attachments add, list, extract, and remove round-trip', async () => {
    const base = await buildTextPdf(['Document with attachment']);
    const payload = new TextEncoder().encode('hello-esz-attachment');

    const withOne = await addPdfAttachment(base, 'notes.txt', payload, {
      mimeType: 'text/plain',
      description: 'Attached note',
    });
    const list1 = await listPdfAttachments(withOne);
    expect(list1.length).toBe(1);
    expect(list1[0].name).toBe('notes.txt');
    expect(new TextDecoder().decode(list1[0].data)).toBe('hello-esz-attachment');

    const afterRemove = await removePdfAttachment(withOne, 'notes.txt');
    const list2 = await listPdfAttachments(afterRemove);
    expect(list2.length).toBe(0);
  });

  it('reads and toggles PDF Optional Content Groups (OCG layers)', async () => {
    const layered = await buildPdfWithOcgLayers();
    const layers = await extractPdfLayers(layered);
    expect(layers.length).toBe(2);
    expect(layers.map((l) => [l.name, l.visible])).toEqual([
      ['Floor Plan', true],
      ['Electrical Grid', false],
    ]);

    const toggled = await setPdfLayerVisibility(layered, {
      [layers[0].id]: false,
      [layers[1].id]: true,
    });
    const after = await extractPdfLayers(toggled);
    expect(after.map((l) => [l.name, l.visible])).toEqual([
      ['Floor Plan', false],
      ['Electrical Grid', true],
    ]);
  });

  it('runs PDF/A & Accessibility checks and applies Quick Fix metadata successfully', async () => {
    const bare = await buildTextPdf(['Accessibility test document']);
    const initial = await runPdfArchivalAndAccessibilityCheck(bare);

    expect(initial.pdfaChecks.find((c) => c.id === 'pdfa-encryption')?.status).toBe('pass');
    expect(initial.accessibilityChecks.find((c) => c.id === 'a11y-title')?.status).toBe('fail');
    expect(initial.accessibilityChecks.find((c) => c.id === 'a11y-language')?.status).toBe('fail');
    expect(initial.accessibilityChecks.find((c) => c.id === 'a11y-display-title')?.status).toBe('warn');

    const fixed = await applyPdfAccessibilityFixes(bare, {
      title: 'Annual Accessibility Report',
      language: 'en-US',
      displayDocTitle: true,
    });
    const rechecked = await runPdfArchivalAndAccessibilityCheck(fixed);

    expect(rechecked.title).toBe('Annual Accessibility Report');
    expect(rechecked.language).toBe('en-US');
    expect(rechecked.displayDocTitle).toBe(true);
    expect(rechecked.accessibilityChecks.find((c) => c.id === 'a11y-title')?.status).toBe('pass');
    expect(rechecked.accessibilityChecks.find((c) => c.id === 'a11y-language')?.status).toBe('pass');
    expect(rechecked.accessibilityChecks.find((c) => c.id === 'a11y-display-title')?.status).toBe('pass');
  });
});
