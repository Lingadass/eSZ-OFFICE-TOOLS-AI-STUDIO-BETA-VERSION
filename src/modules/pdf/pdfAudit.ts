import {PDFArray, PDFBool, PDFDict, PDFDocument, PDFName, PDFStream, PDFString} from 'pdf-lib';
import {decodePdfStr} from './pdfPhase04Shared';

/* -------------------------------------------------------------------------- */
/* PDF/A-Style Archival Check (Report Only) & Accessibility Checker           */
/* -------------------------------------------------------------------------- */

export type PdfAuditStatus = 'pass' | 'warn' | 'fail';

export interface PdfAuditCheckItem {
  id: string;
  category: 'pdfa' | 'accessibility';
  label: string;
  status: PdfAuditStatus;
  detail: string;
}

export interface PdfAuditReport {
  title: string;
  language: string;
  displayDocTitle: boolean;
  isTagged: boolean;
  pageCount: number;
  pdfaChecks: PdfAuditCheckItem[];
  accessibilityChecks: PdfAuditCheckItem[];
  pdfaSummary: {pass: number; warn: number; fail: number};
  accessibilitySummary: {pass: number; warn: number; fail: number};
}

function summarizeChecks(items: PdfAuditCheckItem[]) {
  return {
    pass: items.filter((i) => i.status === 'pass').length,
    warn: items.filter((i) => i.status === 'warn').length,
    fail: items.filter((i) => i.status === 'fail').length,
  };
}

export async function runPdfArchivalAndAccessibilityCheck(
  pdfBytes: Uint8Array,
): Promise<PdfAuditReport> {
  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  const catalog = doc.catalog;
  const pages = doc.getPages();

  const title = doc.getTitle() ?? '';
  const language = decodePdfStr(catalog.lookup(PDFName.of('Lang')));
  const viewerPrefs = catalog.lookup(PDFName.of('ViewerPreferences'));
  const displayDocTitle =
    viewerPrefs instanceof PDFDict &&
    viewerPrefs.lookup(PDFName.of('DisplayDocTitle')) === PDFBool.True;

  const markInfo = catalog.lookup(PDFName.of('MarkInfo'));
  const isMarked =
    markInfo instanceof PDFDict &&
    markInfo.lookup(PDFName.of('Marked')) === PDFBool.True;
  const structTreeRoot = catalog.lookup(PDFName.of('StructTreeRoot'));
  const isTagged = Boolean(structTreeRoot instanceof PDFDict) && isMarked;

  const hasMetadataStream = Boolean(catalog.lookup(PDFName.of('Metadata')));
  const outputIntents = catalog.lookup(PDFName.of('OutputIntents'));
  const hasOutputIntent = outputIntents instanceof PDFArray && outputIntents.size() > 0;
  const isEncrypted = doc.isEncrypted;

  const namesDict = catalog.lookup(PDFName.of('Names'));
  const hasJsNames = namesDict instanceof PDFDict && Boolean(namesDict.lookup(PDFName.of('JavaScript')));
  const hasOpenActionJs = (() => {
    const oa = catalog.lookup(PDFName.of('OpenAction'));
    return oa instanceof PDFDict && decodePdfStr(oa.lookup(PDFName.of('S'))) === 'JavaScript';
  })();
  const hasJavaScript = hasJsNames || hasOpenActionJs;

  let unembeddedStandardFonts = 0;
  let imageXObjectCount = 0;
  for (const page of pages) {
    const res = page.node.lookup(PDFName.of('Resources'));
    if (!(res instanceof PDFDict)) continue;
    const fonts = res.lookup(PDFName.of('Font'));
    if (fonts instanceof PDFDict) {
      for (const [, val] of fonts.entries()) {
        const fontDict = doc.context.lookup(val);
        if (fontDict instanceof PDFDict) {
          const descriptor = fontDict.lookup(PDFName.of('FontDescriptor'));
          if (!(descriptor instanceof PDFDict)) {
            unembeddedStandardFonts++;
          } else {
            const hasStream =
              Boolean(descriptor.lookup(PDFName.of('FontFile'))) ||
              Boolean(descriptor.lookup(PDFName.of('FontFile2'))) ||
              Boolean(descriptor.lookup(PDFName.of('FontFile3')));
            if (!hasStream) unembeddedStandardFonts++;
          }
        }
      }
    }
    const xobjs = res.lookup(PDFName.of('XObject'));
    if (xobjs instanceof PDFDict) {
      for (const [, val] of xobjs.entries()) {
        const obj = doc.context.lookup(val);
        if (obj instanceof PDFStream) {
          const sub = obj.dict.lookup(PDFName.of('Subtype'));
          if (sub instanceof PDFName && sub.asString() === '/Image') {
            imageXObjectCount++;
          }
        }
      }
    }
  }

  const rawTextSample = new TextDecoder('latin1').decode(pdfBytes);
  const hasAltTextTags = /\/Alt\s*\(/.test(rawTextSample);

  const pdfaChecks: PdfAuditCheckItem[] = [
    {
      id: 'pdfa-encryption',
      category: 'pdfa',
      label: 'No Encryption',
      status: isEncrypted ? 'fail' : 'pass',
      detail: isEncrypted
        ? 'PDF is encrypted. PDF/A requires unencrypted archival documents.'
        : 'Document is unencrypted (PDF/A compliant).',
    },
    {
      id: 'pdfa-xmp',
      category: 'pdfa',
      label: 'XMP Metadata Stream',
      status: hasMetadataStream ? 'pass' : 'warn',
      detail: hasMetadataStream
        ? 'Catalog contains an XMP /Metadata stream.'
        : 'Missing XMP /Metadata stream required by strict PDF/A-1b/2b profiles.',
    },
    {
      id: 'pdfa-output-intent',
      category: 'pdfa',
      label: 'Color Profile / OutputIntent',
      status: hasOutputIntent ? 'pass' : 'warn',
      detail: hasOutputIntent
        ? 'Catalog defines an ICC /OutputIntents profile.'
        : 'No /OutputIntents color profile found (recommended for PDF/A archival fidelity).',
    },
    {
      id: 'pdfa-js',
      category: 'pdfa',
      label: 'No Embedded JavaScript',
      status: hasJavaScript ? 'fail' : 'pass',
      detail: hasJavaScript
        ? 'JavaScript actions detected (prohibited by PDF/A).'
        : 'No catalog-level JavaScript actions detected.',
    },
    {
      id: 'pdfa-fonts',
      category: 'pdfa',
      label: 'Embedded Fonts',
      status: unembeddedStandardFonts === 0 ? 'pass' : 'warn',
      detail:
        unembeddedStandardFonts === 0
          ? 'All detected page fonts include embedded font descriptors.'
          : `${unembeddedStandardFonts} font reference(s) appear unembedded (e.g., Base-14 Helvetica/Times). PDF/A requires all fonts to be embedded.`,
    },
  ];

  const accessibilityChecks: PdfAuditCheckItem[] = [
    {
      id: 'a11y-title',
      category: 'accessibility',
      label: 'Document Title',
      status: title.trim() ? 'pass' : 'fail',
      detail: title.trim()
        ? `Title is set to "${title.trim()}".`
        : 'Missing document title. Screen readers announce the raw filename instead.',
    },
    {
      id: 'a11y-language',
      category: 'accessibility',
      label: 'Document Language (/Lang)',
      status: language.trim() ? 'pass' : 'fail',
      detail: language.trim()
        ? `Document language is set to "${language.trim()}".`
        : 'Missing /Lang tag on catalog (e.g. "en-US" or "ta-IN"). Required for screen-reader pronunciation.',
    },
    {
      id: 'a11y-display-title',
      category: 'accessibility',
      label: 'Display Document Title in Window',
      status: displayDocTitle ? 'pass' : 'warn',
      detail: displayDocTitle
        ? '/ViewerPreferences /DisplayDocTitle is enabled.'
        : 'Enable DisplayDocTitle so assistive tech prefers the document title over filename.',
    },
    {
      id: 'a11y-tagged',
      category: 'accessibility',
      label: 'Tagged PDF Structure Tree',
      status: isTagged ? 'pass' : 'warn',
      detail: isTagged
        ? 'Tagged PDF detected (/StructTreeRoot and /MarkInfo /Marked true).'
        : 'Document is not tagged (/StructTreeRoot missing). Reading order may rely on visual layout heuristics.',
    },
    {
      id: 'a11y-alt-text',
      category: 'accessibility',
      label: 'Image Alternative Text (/Alt)',
      status:
        imageXObjectCount === 0
          ? 'pass'
          : hasAltTextTags
            ? 'pass'
            : 'warn',
      detail:
        imageXObjectCount === 0
          ? 'No embedded raster image XObjects found on pages.'
          : hasAltTextTags
            ? `${imageXObjectCount} image(s) detected and /Alt text tags are present in the document.`
            : `${imageXObjectCount} image(s) found without detected /Alt text descriptions in structure tags.`,
    },
  ];

  return {
    title,
    language,
    displayDocTitle,
    isTagged,
    pageCount: pages.length,
    pdfaChecks,
    accessibilityChecks,
    pdfaSummary: summarizeChecks(pdfaChecks),
    accessibilitySummary: summarizeChecks(accessibilityChecks),
  };
}

/**
 * Applies accessibility metadata fixes directly to the PDF catalog (/Title, /Lang, /DisplayDocTitle).
 */
export async function applyPdfAccessibilityFixes(
  pdfBytes: Uint8Array,
  fixes: {title?: string; language?: string; displayDocTitle?: boolean},
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});

  if (fixes.title !== undefined) {
    doc.setTitle(fixes.title.trim());
  }
  if (fixes.language !== undefined) {
    const lang = fixes.language.trim();
    if (lang) {
      doc.catalog.set(PDFName.of('Lang'), PDFString.of(lang));
    } else {
      doc.catalog.delete(PDFName.of('Lang'));
    }
  }
  if (fixes.displayDocTitle !== undefined) {
    let vp = doc.catalog.lookup(PDFName.of('ViewerPreferences'));
    if (!(vp instanceof PDFDict)) {
      vp = doc.context.obj({});
      doc.catalog.set(PDFName.of('ViewerPreferences'), vp);
    }
    (vp as PDFDict).set(
      PDFName.of('DisplayDocTitle'),
      fixes.displayDocTitle ? PDFBool.True : PDFBool.False,
    );
  }

  return doc.save();
}
