import {describe, expect, it} from 'vitest';
import JSZip from 'jszip';
import {PDFDocument, StandardFonts} from 'pdf-lib';
import {
  JobCancelledError,
  isWebWorkerSupported,
  runCancellableJob,
  yieldToMainThread,
} from '../../core/workers/workerPool';
import {
  applyPdfFormFields,
  applyTrueRedactions,
  ensureValidPdfBytes,
  getPdfFormFields,
} from './pdfEngine';
import {OPTIMIZE_PRESETS, optimizePdfBytes} from './pdfOptimize';
import {comparePdfDocuments} from './pdfCompare';
import {
  pdfToDocsHtmlAndDocx,
  pdfToSheetsWorkbookAndXlsx,
  pdfToSlidesDeckAndPptx,
  pdfToTextAndMarkdown,
} from './pdfConverters';
import {
  imagesToPdfBytes,
  officeFileToPdfBestEffort,
  pdfToImagesZip,
} from './pdfConvert';
import {addPdfAttachment, listPdfAttachments} from './pdfAttachmentsAndLayers';
import {releaseCanvas, throwIfSignalAborted} from './pdfPhase04Shared';
import {createBlankPdfBytes} from './pdfPure';
import {
  containsComplexUnicode,
  containsTamilScript,
  decodePdfUtf16BeHex,
  encodePdfUtf16BeHex,
  renderUnicodeTextToPngBytes,
} from './pdfUnicodeText';
import {PDF_UI_STRINGS, formatDynamicStampText} from './pdfEditStrings';
import {
  composeSignatureWithStamp,
  removeSignatureBackground,
  renderTypedSignatureToPng,
  stripLightBackgroundRgba,
} from './pdfSignatureUtils';

// Valid 1x1 transparent PNG
const TINY_1X1_PNG = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64',
  ),
);

async function makeMultiLinePdf(pages: string[][]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Quarterly Report');
  doc.setAuthor('eSZ Test');
  doc.setSubject('Hardening Suite');
  doc.setKeywords(['pdf', 'offline']);
  const font = await doc.embedFont(StandardFonts.Helvetica);

  for (const lines of pages) {
    const page = doc.addPage([612, 792]);
    let y = 730;
    for (let i = 0; i < lines.length; i++) {
      page.drawText(lines[i], {
        x: 54,
        y,
        size: i === 0 ? 18 : 11,
        font,
      });
      y -= 24;
    }
  }
  return new Uint8Array(await doc.save());
}

describe('Step 4 & 5 Hardening — pdfEngine, AcroForm & Redaction', () => {
  it('ensureValidPdfBytes passes through real PDFs and wraps plain text into valid PDF bytes', async () => {
    const realPdf = await createBlankPdfBytes('Sample', 'Hello PDF');
    const passthrough = await ensureValidPdfBytes(
      new Blob([new Uint8Array(realPdf)], {type: 'application/pdf'}),
      'Sample',
    );
    expect(passthrough.byteLength).toBe(realPdf.byteLength);
    expect(new TextDecoder('latin1').decode(passthrough.slice(0, 5))).toBe('%PDF-');

    const wrapped = await ensureValidPdfBytes(
      new Blob(['Plain text starter content'], {type: 'text/plain'}),
      'Starter Note',
    );
    expect(new TextDecoder('latin1').decode(wrapped.slice(0, 5))).toBe('%PDF-');
    const loaded = await PDFDocument.load(wrapped);
    expect(loaded.getPageCount()).toBe(1);
  });

  it('getPdfFormFields & applyPdfFormFields round-trip text, checkbox, dropdown, radio, and flatten', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 800]);
    const form = doc.getForm();

    const nameField = form.createTextField('applicant.name');
    nameField.setText('Initial');
    nameField.addToPage(page, {x: 50, y: 700, width: 200, height: 24});

    const agreeBox = form.createCheckBox('applicant.agree');
    agreeBox.addToPage(page, {x: 50, y: 650, width: 18, height: 18});

    const roleDrop = form.createDropdown('applicant.role');
    roleDrop.setOptions(['Engineer', 'Designer', 'Lead']);
    roleDrop.select('Engineer');
    roleDrop.addToPage(page, {x: 50, y: 600, width: 150, height: 24});

    const tierRadio = form.createRadioGroup('applicant.tier');
    tierRadio.addOptionToPage('Standard', page, {x: 50, y: 550, width: 16, height: 16});
    tierRadio.addOptionToPage('Priority', page, {x: 120, y: 550, width: 16, height: 16});
    tierRadio.select('Standard');

    const bytes = new Uint8Array(await doc.save());
    const initialFields = await getPdfFormFields(bytes);
    expect(initialFields.map((f) => f.type)).toEqual(['text', 'checkbox', 'dropdown', 'radio']);
    expect(initialFields[0].value).toBe('Initial');
    expect(initialFields[1].value).toBe(false);

    const updatedBytes = await applyPdfFormFields(bytes, [
      {name: 'applicant.name', type: 'text', value: 'Aarav'},
      {name: 'applicant.agree', type: 'checkbox', value: true},
      {name: 'applicant.role', type: 'dropdown', value: 'Lead'},
      {name: 'applicant.tier', type: 'radio', value: 'Priority'},
    ]);
    const updatedFields = await getPdfFormFields(updatedBytes);
    expect(updatedFields.find((f) => f.name === 'applicant.name')?.value).toBe('Aarav');
    expect(updatedFields.find((f) => f.name === 'applicant.agree')?.value).toBe(true);
    expect(updatedFields.find((f) => f.name === 'applicant.role')?.value).toBe('Lead');
    expect(updatedFields.find((f) => f.name === 'applicant.tier')?.value).toBe('Priority');

    const flattened = await applyPdfFormFields(updatedBytes, updatedFields, true);
    const afterFlatten = await getPdfFormFields(flattened);
    expect(afterFlatten).toHaveLength(0);
  });

  it('applyTrueRedactions short-circuits on empty redactions and honours AbortSignal', async () => {
    const pdf = await createBlankPdfBytes('RedactTest', 'Sensitive line');
    const unchanged = await applyTrueRedactions(pdf, []);
    expect(unchanged).toBe(pdf);

    const ac = new AbortController();
    ac.abort();
    await expect(
      applyTrueRedactions(
        pdf,
        [
          {
            id: 'r1',
            pageIndex: 0,
            tool: 'redact',
            x: 0.1,
            y: 0.1,
            width: 0.2,
            height: 0.05,
            color: '#000000',
            opacity: 1,
            strokeWidth: 1,
          },
        ],
        undefined,
        ac.signal,
      ),
    ).rejects.toThrow(/Cancelled/i);
  });
});

describe('Step 4 & 5 Hardening — pdfOptimize & pdfCompare', () => {
  it('optimizePdfBytes scrubs metadata and embedded attachments when configured and honours AbortSignal', async () => {
    const base = await makeMultiLinePdf([['Annual Summary', 'Revenue grew 12% YoY']]);
    const withAtt = await addPdfAttachment(base, 'notes.txt', new TextEncoder().encode('secret'), {
      mimeType: 'text/plain',
    });
    expect((await listPdfAttachments(withAtt)).length).toBe(1);

    const opt = await optimizePdfBytes(withAtt, {
      ...OPTIMIZE_PRESETS.smallest,
      downsampleImages: false,
      removeMetadata: true,
      removeAttachments: true,
    });
    expect(opt.removedMetadata).toBe(true);
    expect(opt.removedAttachments).toBe(true);
    expect(opt.optimizedSize).toBeGreaterThan(0);

    const reloaded = await PDFDocument.load(opt.bytes);
    expect(reloaded.getTitle() ?? '').toBe('');
    expect(reloaded.getAuthor() ?? '').toBe('');
    expect(await listPdfAttachments(opt.bytes)).toHaveLength(0);

    const ac = new AbortController();
    ac.abort();
    await expect(optimizePdfBytes(base, OPTIMIZE_PRESETS.web, ac.signal)).rejects.toThrow(
      JobCancelledError,
    );
  });

  it('comparePdfDocuments detects identical docs, line diffs, page count diffs, and AbortSignal', async () => {
    const pdfA = await makeMultiLinePdf([['Project Plan', 'Milestone Alpha', 'Budget 100k']]);
    const pdfB = await makeMultiLinePdf([
      ['Project Plan', 'Milestone Beta', 'Budget 100k'],
      ['Appendix', 'Added page two'],
    ]);

    const same = await comparePdfDocuments(pdfA, pdfA);
    expect(same.changedPages).toEqual([]);
    expect(same.totalAdded).toBe(0);
    expect(same.totalRemoved).toBe(0);

    const diff = await comparePdfDocuments(pdfA, pdfB);
    expect(diff.pageCountA).toBe(1);
    expect(diff.pageCountB).toBe(2);
    expect(diff.changedPages).toEqual([1, 2]);
    expect(diff.totalAdded).toBeGreaterThan(0);
    expect(diff.totalRemoved).toBeGreaterThan(0);

    const ac = new AbortController();
    ac.abort();
    await expect(comparePdfDocuments(pdfA, pdfB, ac.signal)).rejects.toThrow(JobCancelledError);
  });
});

describe('Step 4 & 5 Hardening — Dynamic Converters & pdfConvert', () => {
  it('lazy-loaded PDF -> MD/DOCX/XLSX/PPTX converters produce valid archives and honour AbortSignal', async () => {
    const pdf = await makeMultiLinePdf([
      ['Q4 Executive Summary', 'Revenue    420000', '- Item one', 'Closing remarks'],
    ]);

    const md = await pdfToTextAndMarkdown(pdf);
    expect(md.pageCount).toBe(1);
    expect(md.markdown).toContain('# Q4 Executive Summary');
    expect(md.markdown).toContain('- Item one');

    const docs = await pdfToDocsHtmlAndDocx(pdf, 'Summary');
    expect(docs.pageCount).toBe(1);
    expect(docs.html).toContain('<h1>Q4 Executive Summary</h1>');
    expect(docs.docxBytes[0]).toBe(0x50); // 'P'
    expect(docs.docxBytes[1]).toBe(0x4b); // 'K'

    const sheets = await pdfToSheetsWorkbookAndXlsx(pdf, 'Summary');
    expect(sheets.pageCount).toBe(1);
    expect(sheets.rowCount).toBeGreaterThan(0);
    expect(sheets.xlsxBytes[0]).toBe(0x50);
    expect(sheets.xlsxBytes[1]).toBe(0x4b);

    const slides = await pdfToSlidesDeckAndPptx(pdf, 'Summary', {includePageImages: false});
    expect(slides.slideCount).toBe(1);
    expect(slides.pptxBytes[0]).toBe(0x50);
    expect(slides.pptxBytes[1]).toBe(0x4b);

    const ac = new AbortController();
    ac.abort();
    await expect(pdfToTextAndMarkdown(pdf, ac.signal)).rejects.toThrow(JobCancelledError);
    await expect(pdfToDocsHtmlAndDocx(pdf, 'S', ac.signal)).rejects.toThrow(JobCancelledError);
    await expect(pdfToSheetsWorkbookAndXlsx(pdf, 'S', ac.signal)).rejects.toThrow(JobCancelledError);
    await expect(pdfToSlidesDeckAndPptx(pdf, 'S', {signal: ac.signal})).rejects.toThrow(
      JobCancelledError,
    );
  });

  it('officeFileToPdfBestEffort handles TXT, MD, CSV, DOCX, PPTX, malformed DOCX, and unsupported types', async () => {
    const txtPdf = await officeFileToPdfBestEffort(
      new File(['Hello plain text'], 'readme.txt', {type: 'text/plain'}),
    );
    expect(new TextDecoder('latin1').decode(txtPdf.slice(0, 5))).toBe('%PDF-');

    const mdPdf = await officeFileToPdfBestEffort(
      new File(['# Heading\nBody line'], 'notes.md', {type: 'text/markdown'}),
    );
    expect(new TextDecoder('latin1').decode(mdPdf.slice(0, 5))).toBe('%PDF-');

    // Synthetic .docx
    const docxZip = new JSZip();
    docxZip.file(
      'word/document.xml',
      '<w:document><w:body><w:p><w:r><w:t>Hello &amp; Welcome</w:t></w:r></w:p></w:body></w:document>',
    );
    const docxBuf = await docxZip.generateAsync({type: 'uint8array'});
    const docxPdf = await officeFileToPdfBestEffort(
      new File([new Uint8Array(docxBuf)], 'sample.docx'),
    );
    expect(new TextDecoder('latin1').decode(docxPdf.slice(0, 5))).toBe('%PDF-');

    // Malformed .docx missing word/document.xml
    const badDocxBuf = await new JSZip().generateAsync({type: 'uint8array'});
    await expect(
      officeFileToPdfBestEffort(new File([new Uint8Array(badDocxBuf)], 'broken.docx')),
    ).rejects.toThrow(/word\/document\.xml/i);

    // Synthetic .pptx
    const pptxZip = new JSZip();
    pptxZip.file('ppt/slides/slide1.xml', '<p:sld><a:t>Slide Title</a:t><a:t>Bullet</a:t></p:sld>');
    const pptxBuf = await pptxZip.generateAsync({type: 'uint8array'});
    const pptxPdf = await officeFileToPdfBestEffort(
      new File([new Uint8Array(pptxBuf)], 'deck.pptx'),
    );
    expect(new TextDecoder('latin1').decode(pptxPdf.slice(0, 5))).toBe('%PDF-');

    // Unsupported extension
    await expect(
      officeFileToPdfBestEffort(new File(['data'], 'archive.exe')),
    ).rejects.toThrow(/Supported conversion inputs/i);
  });

  it('imagesToPdfBytes embeds PNG files cleanly and pdfToImagesZip honours AbortSignal', async () => {
    const pngFile = new File([TINY_1X1_PNG], 'pixel.png', {type: 'image/png'});
    const outPdf = await imagesToPdfBytes([pngFile]);
    const loaded = await PDFDocument.load(outPdf);
    expect(loaded.getPageCount()).toBe(1);

    const ac = new AbortController();
    ac.abort();
    await expect(imagesToPdfBytes([pngFile], ac.signal)).rejects.toThrow(JobCancelledError);
    await expect(pdfToImagesZip(outPdf, 'png', 1, undefined, ac.signal)).rejects.toThrow(
      JobCancelledError,
    );
  });
});

describe('Step 4 & 5 Hardening — Unicode, Strings, Signature RGBA, Canvas Cleanup & WorkerPool', () => {
  it('pdfUnicodeText detects Tamil/complex scripts and round-trips UTF-16BE hex cleanly', () => {
    expect(containsTamilScript('வணக்கம்')).toBe(true);
    expect(containsTamilScript('Hello World')).toBe(false);
    expect(containsTamilScript(null)).toBe(false);

    expect(containsComplexUnicode('வணக்கம்')).toBe(true);
    expect(containsComplexUnicode('नमस्ते')).toBe(true);
    expect(containsComplexUnicode('مرحبا')).toBe(true);
    expect(containsComplexUnicode('こんにちは')).toBe(true);
    expect(containsComplexUnicode('Plain ASCII 123')).toBe(false);

    const tamil = 'தமிழ் ஆவணம் 2026';
    const hex = encodePdfUtf16BeHex(tamil);
    expect(hex.startsWith('FEFF')).toBe(true);
    expect(decodePdfUtf16BeHex(hex)).toBe(tamil);
    expect(decodePdfUtf16BeHex('')).toBe('');

    // Safe non-DOM fallback
    expect(
      renderUnicodeTextToPngBytes({
        text: tamil,
        widthPt: 120,
        heightPt: 30,
        fontSizePt: 12,
        colorHex: '#000000',
      }),
    ).toBeNull();
  });

  it('pdfEditStrings formats dynamic stamps and accessibility announcements', () => {
    const stamp = formatDynamicStampText('approved', 'Priya');
    expect(stamp.startsWith('APPROVED\nPriya · ')).toBe(true);
    expect(formatDynamicStampText('draft', '')).toContain('Local User');
    expect(PDF_UI_STRINGS.announcements.toolSelected('Highlight')).toBe('Selected tool: Highlight');
    expect(PDF_UI_STRINGS.announcements.handMode(true)).toContain('enabled');
    expect(PDF_UI_STRINGS.announcements.handMode(false)).toContain('disabled');
    expect(PDF_UI_STRINGS.announcements.stylusMode(true)).toContain('Finger touches will scroll');
    expect(PDF_UI_STRINGS.announcements.savedCopy('a.pdf')).toContain('a.pdf');
    expect(PDF_UI_STRINGS.announcements.snapshotRestored('Before Save')).toContain('Before Save');
    expect(PDF_UI_STRINGS.announcements.jobCancelled('OCR')).toBe('Cancelled OCR');
  });

  it('pdfSignatureUtils strips white paper background while preserving dark & colored ink', async () => {
    // 4 pixels: pure white paper, dark black ink, blue ink, already-transparent pixel
    const rgba = new Uint8ClampedArray([
      252, 252, 250, 255, // white paper -> alpha 0
      18, 22, 30, 255, // black ink -> alpha 255
      25, 80, 220, 255, // royal blue ink -> alpha 255
      200, 200, 200, 0, // already transparent -> alpha 0
    ]);
    stripLightBackgroundRgba(rgba, 215);
    expect(rgba[3]).toBe(0);
    expect(rgba[7]).toBe(255);
    expect(rgba[11]).toBe(255);
    expect(rgba[15]).toBe(0);

    // Safe non-DOM fallbacks
    expect(renderTypedSignatureToPng('Aarav')).toBeNull();
    expect(await removeSignatureBackground('data:image/png;base64,abc')).toBe(
      'data:image/png;base64,abc',
    );
    expect(
      await composeSignatureWithStamp('data:image/png;base64,abc', {
        includeDate: true,
        captionText: 'Aarav',
      }),
    ).toBe('data:image/png;base64,abc');
  });

  it('releaseCanvas & throwIfSignalAborted clean up safely', () => {
    const fakeCanvas = {width: 800, height: 600} as HTMLCanvasElement;
    releaseCanvas(fakeCanvas);
    expect(fakeCanvas.width).toBe(0);
    expect(fakeCanvas.height).toBe(0);
    expect(() => releaseCanvas(null)).not.toThrow();

    const ac = new AbortController();
    expect(() => throwIfSignalAborted(ac.signal, 'test')).not.toThrow();
    ac.abort();
    expect(() => throwIfSignalAborted(ac.signal, 'test')).toThrow(JobCancelledError);
  });

  it('workerPool runCancellableJob supports delayed progress, cancellation, and yieldToMainThread', async () => {
    expect(typeof isWebWorkerSupported()).toBe('boolean');
    await yieldToMainThread();

    // Fast job: progress never becomes visible
    const fastEvents: boolean[] = [];
    const fastRes = await runCancellableJob({
      label: 'quick task',
      showProgressAfterMs: 250,
      onProgress: (s) => fastEvents.push(s.visible),
      run: async ({report}) => {
        report(50, 'halfway');
        return 42;
      },
    });
    expect(fastRes).toBe(42);
    expect(fastEvents.every((v) => v === false)).toBe(true);

    // Longer job: progress becomes visible after threshold
    const slowStates: Array<{visible: boolean; percent: number}> = [];
    const slowRes = await runCancellableJob({
      label: 'slow task',
      showProgressAfterMs: 10,
      onProgress: (s) => slowStates.push({visible: s.visible, percent: s.percent}),
      run: async ({report, throwIfAborted}) => {
        await new Promise((r) => setTimeout(r, 30));
        throwIfAborted();
        report(75, 'almost');
        return 'done';
      },
    });
    expect(slowRes).toBe('done');
    expect(slowStates.some((s) => s.visible)).toBe(true);
    expect(slowStates[slowStates.length - 1].visible).toBe(false);

    // Pre-aborted job throws JobCancelledError immediately
    const preAbort = new AbortController();
    preAbort.abort();
    await expect(
      runCancellableJob({
        label: 'aborted job',
        controller: preAbort,
        run: async () => 'never',
      }),
    ).rejects.toThrow(JobCancelledError);
  });
});
