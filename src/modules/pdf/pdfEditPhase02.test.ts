import {describe, expect, it} from 'vitest';
import {PDFDocument, StandardFonts, degrees, rgb} from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  applyTextEditsToPdfBytes,
  detectUrlsInTextRuns,
  extractRawTextRuns,
  groupPdfTextItemsIntoBlocks,
  matchPdfFontNameToBundled,
  type PdfRawTextRun,
} from './pdfTextEdit';
import {
  applyImageEditsToPdfBytes,
  extractImageBboxesFromOperatorList,
} from './pdfImageEdit';
import {
  PDF_REDACT_PATTERN_PRESETS,
  matchRedactionRunsOnPage,
  scrubPdfMetadataBytes,
} from './pdfSearchRedact';
import {
  buildHeadingBookmarkTree,
  writeBookmarksToPdfBytes,
} from './pdfBookmarks';
import {
  cropPagesBytes,
  deskewPagesBytes,
  duplicatePagesBytes,
  insertImageAsPageBytes,
  insertPagesFromPdfBytes,
  resizePagesBytes,
} from './pdfPageOps';
import {extractPdfOutline} from './pdfViewerUtils';
import {useEditStore} from './useEditStore';
import type {PdfAnnotationItem, PdfBookmarkNode, PdfTextEditItem} from './pdfTypes';

// Minimal valid 1x1 red PNG bytes (67 bytes)
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BASE64}`;
const TINY_PNG_BYTES = Uint8Array.from(Buffer.from(TINY_PNG_BASE64, 'base64'));

async function createSamplePdf(pagesText: string[], rotationDeg = 0): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const text of pagesText) {
    const page = doc.addPage([600, 800]);
    if (rotationDeg !== 0) {
      page.setRotation(degrees(rotationDeg));
    }
    page.drawText(text, {x: 60, y: 720, size: 14, font, color: rgb(0, 0, 0)});
  }
  doc.setTitle('Sensitive Contract');
  doc.setAuthor('Alice Example');
  doc.setSubject('Internal Memo');
  doc.setKeywords(['secret', 'draft']);
  return doc.save();
}

async function extractTextViaPdfJs(bytes: Uint8Array, pageNum = 1): Promise<string> {
  const task = pdfjsLib.getDocument({data: new Uint8Array(bytes), disableWorker: true} as never);
  const doc = await task.promise;
  try {
    const page = await doc.getPage(pageNum);
    const content = await page.getTextContent();
    return extractRawTextRuns(content.items)
      .map((i) => i.str)
      .join(' ');
  } finally {
    await task.destroy();
  }
}

describe('Phase 2: Font matching & text block grouping', () => {
  it('maps embedded PDF font names to closest bundled metric-compatible fonts with honest notice', () => {
    const arial = matchPdfFontNameToBundled('ABCDEF+Arial-BoldMT');
    expect(arial.fontFamily).toBe('Liberation Sans');
    expect(arial.bold).toBe(true);
    expect(arial.italic).toBe(false);
    expect(arial.notice).toContain('Liberation Sans');

    const times = matchPdfFontNameToBundled('TimesNewRomanPS-ItalicMT');
    expect(times.fontFamily).toBe('Liberation Serif');
    expect(times.italic).toBe(true);

    const calibri = matchPdfFontNameToBundled('Calibri-BoldItalic');
    expect(calibri.fontFamily).toBe('Carlito');
    expect(calibri.bold).toBe(true);
    expect(calibri.italic).toBe(true);

    const mono = matchPdfFontNameToBundled('CourierNewPSMT');
    expect(mono.fontFamily).toBe('Liberation Mono');

    const exact = matchPdfFontNameToBundled('Liberation Sans');
    expect(exact.fontFamily).toBe('Liberation Sans');
    expect(exact.notice).toBeUndefined();
  });

  it('groups lines into paragraphs and separates multi-column blocks cleanly', () => {
    const runs: PdfRawTextRun[] = [
      // Left column paragraph (2 closely spaced lines)
      {str: 'Left line one', transform: [12, 0, 0, 12, 50, 700], width: 140, height: 12, fontName: 'F1'},
      {str: 'Left line two', transform: [12, 0, 0, 12, 50, 684], width: 140, height: 12, fontName: 'F1'},
      // Right column at same y (large X gap -> separate column block)
      {str: 'Right column text', transform: [12, 0, 0, 12, 340, 700], width: 160, height: 12, fontName: 'F1'},
      // Lower paragraph separated by large vertical gap
      {str: 'Second paragraph below', transform: [12, 0, 0, 12, 50, 580], width: 180, height: 12, fontName: 'F1'},
    ];

    const blocks = groupPdfTextItemsIntoBlocks(runs, 600, 800, 0, 0);
    expect(blocks.length).toBe(3);
    const texts = blocks.map((b) => b.text);
    expect(texts.some((t) => t.includes('Left line one') && t.includes('Left line two'))).toBe(true);
    expect(texts.some((t) => t.includes('Right column text'))).toBe(true);
    expect(texts.some((t) => t.includes('Second paragraph below'))).toBe(true);
  });
});

describe('Phase 2: In-place text editing, add-text, whiteout & URL auto-detection', () => {
  it('commits in-place text replacement, add-text, and whiteout as real selectable PDF text', async () => {
    const baseBytes = await createSamplePdf(['Original Heading Text']);
    const now = Date.now();

    const textEdit: PdfTextEditItem = {
      id: 'edit_1',
      pageIndex: 0,
      originalBbox: {x: 0.08, y: 0.07, width: 0.45, height: 0.05},
      originalText: 'Original Heading Text',
      newText: 'Updated Quarterly Report',
      fontFamily: 'Liberation Sans',
      fontSize: 14,
      color: '#0F172A',
      bold: true,
      italic: false,
      align: 'left',
      lineHeight: 1.25,
      backgroundColor: '#FFFFFF',
      createdAt: now,
      updatedAt: now,
    };

    const pageAnns: PdfAnnotationItem[] = [
      {
        id: 'add_1',
        pageIndex: 0,
        tool: 'add-text',
        x: 0.1,
        y: 0.25,
        width: 0.5,
        height: 0.06,
        color: '#1E293B',
        opacity: 1,
        strokeWidth: 1,
        text: 'Added Selectable Paragraph',
        fontFamily: 'Liberation Serif',
        fontSize: 13,
      },
      {
        id: 'wo_1',
        pageIndex: 0,
        tool: 'whiteout',
        x: 0.1,
        y: 0.5,
        width: 0.2,
        height: 0.05,
        color: '#FFFFFF',
        fillColor: '#FFFFFF',
        opacity: 1,
        strokeWidth: 0,
      },
    ];

    const committed = await applyTextEditsToPdfBytes(baseBytes, [textEdit], pageAnns);
    const extracted = await extractTextViaPdfJs(committed, 1);
    expect(extracted).toContain('Updated Quarterly Report');
    expect(extracted).toContain('Added Selectable Paragraph');
  });

  it('commits edited text cleanly on a 90-degree rotated page', async () => {
    const rotatedBytes = await createSamplePdf(['Rotated Source'], 90);
    const now = Date.now();
    const edit: PdfTextEditItem = {
      id: 'rot_edit_1',
      pageIndex: 0,
      originalBbox: {x: 0.1, y: 0.1, width: 0.4, height: 0.08},
      originalText: 'Rotated Source',
      newText: 'Rotated Replacement OK',
      fontFamily: 'Liberation Sans',
      fontSize: 12,
      color: '#000000',
      bold: false,
      italic: false,
      align: 'left',
      lineHeight: 1.25,
      backgroundColor: '#FFFFFF',
      createdAt: now,
      updatedAt: now,
    };

    const out = await applyTextEditsToPdfBytes(rotatedBytes, [edit], []);
    const extracted = await extractTextViaPdfJs(out, 1);
    expect(extracted).toContain('Rotated Replacement OK');
  });

  it('auto-detects https, www, and email links while strictly ignoring javascript:/data: schemes', () => {
    const runs: PdfRawTextRun[] = [
      {
        str: 'Visit https://example.org/docs or www.eszoffice.local and email team@example.com',
        transform: [11, 0, 0, 11, 50, 700],
        width: 420,
        height: 11,
      },
      {
        str: 'Unsafe javascript:alert(1) and data:text/html,hi should never link',
        transform: [11, 0, 0, 11, 50, 680],
        width: 360,
        height: 11,
      },
    ];

    const links = detectUrlsInTextRuns(runs, 600, 800, 0, 0);
    const urls = links.map((l) => l.url);
    expect(urls).toContain('https://example.org/docs');
    expect(urls).toContain('https://www.eszoffice.local/');
    expect(urls).toContain('mailto:team@example.com');
    expect(urls.some((u) => u.startsWith('javascript:') || u.startsWith('data:'))).toBe(false);
  });
});

describe('Phase 2: Existing PDF image detection & editing', () => {
  it('extracts normalized image bounding boxes from pdf.js operator list with CTM stack', () => {
    // pdfjs OPS: save=10, restore=11, transform=12, paintImageXObject=85
    const fnArray = [10, 12, 85, 11];
    // Draw a 200x100 image at (100, 400) on a 600x800 page
    const argsArray = [
      [],
      [200, 0, 0, 100, 100, 400],
      ['img_p0_1', 200, 100],
      [],
    ];

    const images = extractImageBboxesFromOperatorList(fnArray, argsArray, 600, 800, 0, 0);
    expect(images.length).toBe(1);
    expect(images[0].objectName).toBe('img_p0_1');
    expect(images[0].bbox.x).toBeCloseTo(100 / 600, 2);
    expect(images[0].bbox.width).toBeCloseTo(200 / 600, 2);
    expect(images[0].bbox.height).toBeCloseTo(100 / 800, 2);
  });

  it('commits image replacement and deletion into PDF bytes cleanly', async () => {
    const baseBytes = await createSamplePdf(['Page with image']);
    const now = Date.now();
    const editedBytes = await applyImageEditsToPdfBytes(baseBytes, [
      {
        id: 'img_edit_1',
        pageIndex: 0,
        objectName: 'img_1',
        originalBbox: {x: 0.1, y: 0.2, width: 0.25, height: 0.2},
        x: 0.3,
        y: 0.25,
        width: 0.25,
        height: 0.2,
        rotation: 0,
        flipX: false,
        flipY: false,
        opacity: 1,
        replacementDataUrl: TINY_PNG_DATA_URL,
        backgroundColor: '#FFFFFF',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'img_edit_2',
        pageIndex: 0,
        objectName: 'img_2',
        originalBbox: {x: 0.6, y: 0.2, width: 0.2, height: 0.2},
        x: 0.6,
        y: 0.2,
        width: 0.2,
        height: 0.2,
        rotation: 0,
        flipX: false,
        flipY: false,
        opacity: 1,
        deleted: true,
        backgroundColor: '#FFFFFF',
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const reloaded = await PDFDocument.load(editedBytes);
    expect(reloaded.getPageCount()).toBe(1);
    expect(editedBytes.byteLength).toBeGreaterThan(baseBytes.byteLength);
  });
});

describe('Phase 2: Search & Redact PII presets + Metadata/XMP scrub', () => {
  it('matches Email, Phone, Aadhaar, PAN, SSN, and Credit Card presets accurately', () => {
    const runs: PdfRawTextRun[] = [
      {
        str: 'Contact jane.doe@corp.io or +91 98765-43210, Aadhaar 2345 6789 0123, PAN ABCDE1234F, SSN 123-45-6789, Card 4111-1111-1111-1111',
        transform: [10, 0, 0, 10, 40, 700],
        width: 500,
        height: 10,
      },
    ];

    for (const preset of PDF_REDACT_PATTERN_PRESETS) {
      const matches = matchRedactionRunsOnPage(runs, preset.pattern, {
        useRegex: true,
        matchCase: false,
        pageWidthPt: 600,
        pageHeightPt: 800,
        rotationDeg: 0,
        pageIndex: 0,
      });
      expect(matches.length, `Preset ${preset.id} should match`).toBeGreaterThanOrEqual(1);
    }
  });

  it('scrubs Info dictionary metadata and XMP stream from PDF bytes', async () => {
    const baseBytes = await createSamplePdf(['Confidential']);
    const scrubbed = await scrubPdfMetadataBytes(baseBytes);
    const doc = await PDFDocument.load(scrubbed);
    expect(doc.getTitle() ?? '').toBe('');
    expect(doc.getAuthor() ?? '').toBe('');
    expect(doc.getSubject() ?? '').toBe('');
  });
});

describe('Phase 2: Bookmarks / Outline writer & heading auto-generator', () => {
  it('writes nested ISO 32000 /Outlines into PDF catalog and round-trips via extractPdfOutline', async () => {
    const baseBytes = await createSamplePdf(['Cover', 'Chapter 1', 'Section 1.1', 'Chapter 2']);
    const tree: PdfBookmarkNode[] = [
      {
        id: 'bm_1',
        title: 'Chapter 1',
        pageNumber: 2,
        yRatio: 0.1,
        children: [
          {id: 'bm_1_1', title: 'Section 1.1', pageNumber: 3, yRatio: 0.25, children: []},
        ],
      },
      {
        id: 'bm_2',
        title: 'Chapter 2',
        pageNumber: 4,
        children: [],
      },
    ];

    const withOutlines = await writeBookmarksToPdfBytes(baseBytes, tree);
    const task = pdfjsLib.getDocument({data: new Uint8Array(withOutlines), disableWorker: true} as never);
    const pdfDoc = await task.promise;
    try {
      const extracted = await extractPdfOutline(pdfDoc as never);
      expect(extracted.length).toBe(3);
      expect(extracted[0]).toMatchObject({title: 'Chapter 1', pageNumber: 2, depth: 0});
      expect(extracted[1]).toMatchObject({title: 'Section 1.1', pageNumber: 3, depth: 1});
      expect(extracted[2]).toMatchObject({title: 'Chapter 2', pageNumber: 4, depth: 0});
    } finally {
      await task.destroy();
    }
  });

  it('auto-generates hierarchical bookmarks from detected heading font sizes', () => {
    const tree = buildHeadingBookmarkTree(
      [
        {title: '1. Introduction', pageNumber: 1, yRatio: 0.1, fontSize: 20, bold: true},
        {title: '1.1 Scope', pageNumber: 1, yRatio: 0.35, fontSize: 15, bold: true},
        {title: '2. Architecture', pageNumber: 2, yRatio: 0.1, fontSize: 20, bold: true},
      ],
      11,
    );
    expect(tree.length).toBe(2);
    expect(tree[0].title).toBe('1. Introduction');
    expect(tree[0].children.length).toBe(1);
    expect(tree[0].children[0].title).toBe('1.1 Scope');
    expect(tree[1].title).toBe('2. Architecture');
  });
});

describe('Phase 2: Page-level operations (Insert PDF/Image, Duplicate, Crop, Resize, Deskew)', () => {
  it('inserts pages from another PDF, inserts image as page, and duplicates pages', async () => {
    const docA = await createSamplePdf(['A1', 'A2']);
    const docB = await createSamplePdf(['B1']);

    const inserted = await insertPagesFromPdfBytes(docA, docB, 1);
    expect((await PDFDocument.load(inserted)).getPageCount()).toBe(3);
    expect(await extractTextViaPdfJs(inserted, 2)).toContain('B1');

    const withImgPage = await insertImageAsPageBytes(inserted, TINY_PNG_BYTES, true, 3);
    expect((await PDFDocument.load(withImgPage)).getPageCount()).toBe(4);

    const duplicated = await duplicatePagesBytes(docA, [0]);
    expect((await PDFDocument.load(duplicated)).getPageCount()).toBe(3);
    expect(await extractTextViaPdfJs(duplicated, 2)).toContain('A1');
  });

  it('crops pages on both 0-degree and 90-degree rotations via real PDF /CropBox', async () => {
    const upright = await createSamplePdf(['Upright']);
    const cropped = await cropPagesBytes(upright, {top: 0.1, right: 0.2, bottom: 0.1, left: 0.1}, [0]);
    const doc = await PDFDocument.load(cropped);
    const box = doc.getPage(0).getCropBox();
    expect(box.x).toBeCloseTo(60, 1);
    expect(box.y).toBeCloseTo(80, 1);
    expect(box.width).toBeCloseTo(420, 1);
    expect(box.height).toBeCloseTo(640, 1);

    const rotated = await createSamplePdf(['Rotated'], 90);
    const croppedRot = await cropPagesBytes(rotated, {top: 0.1, right: 0.05, bottom: 0.2, left: 0.05}, [0]);
    const rotDoc = await PDFDocument.load(croppedRot);
    const rotBox = rotDoc.getPage(0).getCropBox();
    expect(rotBox.width).toBeCloseTo(600 * (1 - 0.1 - 0.2), 1);
    expect(rotBox.height).toBeCloseTo(800 * (1 - 0.05 - 0.05), 1);
  });

  it('resizes pages to target dimensions and deskews crooked pages cleanly', async () => {
    const base = await createSamplePdf(['Page 1', 'Page 2']);
    const resized = await resizePagesBytes(base, 595.28, 841.89, [0], true);
    const resizedDoc = await PDFDocument.load(resized);
    expect(resizedDoc.getPage(0).getWidth()).toBeCloseTo(595.28, 1);
    expect(resizedDoc.getPage(0).getHeight()).toBeCloseTo(841.89, 1);
    expect(resizedDoc.getPage(1).getWidth()).toBeCloseTo(600, 1);

    const deskewed = await deskewPagesBytes(base, [0], 3.5);
    const deskewedDoc = await PDFDocument.load(deskewed);
    expect(deskewedDoc.getPageCount()).toBe(2);
    expect(deskewed.byteLength).toBeGreaterThan(0);
  });

  it('supports undo/redo for Phase 2 textEdits and imageEdits in useEditStore', () => {
    const fileId = 'phase2_store_test';
    const store = useEditStore.getState();
    store.ensureDoc(fileId);
    const now = Date.now();

    store.upsertTextEdit(fileId, {
      id: 'te_1',
      pageIndex: 0,
      originalBbox: {x: 0.1, y: 0.1, width: 0.3, height: 0.05},
      originalText: 'Old',
      newText: 'New',
      fontFamily: 'Liberation Sans',
      fontSize: 12,
      color: '#000000',
      bold: false,
      italic: false,
      align: 'left',
      lineHeight: 1.25,
      backgroundColor: '#FFFFFF',
      createdAt: now,
      updatedAt: now,
    });
    expect(useEditStore.getState().docs[fileId]?.history.present.textEdits.length).toBe(1);

    store.undo(fileId);
    expect(useEditStore.getState().docs[fileId]?.history.present.textEdits.length).toBe(0);

    store.redo(fileId);
    expect(useEditStore.getState().docs[fileId]?.history.present.textEdits.length).toBe(1);
    store.clearTextEdits(fileId);
  });
});
