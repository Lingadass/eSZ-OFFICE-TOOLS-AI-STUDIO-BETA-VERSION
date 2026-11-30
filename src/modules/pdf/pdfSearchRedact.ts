import {PDFDocument, PDFName} from 'pdf-lib';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import type {PdfAnnotationItem, PdfNormalizedBox} from './pdfTypes';
import {pdfPagePointToDisplayPoint} from './pdfCoordUtils';
import {extractRawTextRuns, type PdfRawTextRun} from './pdfTextEdit';

export interface PdfRedactPreset {
  id: string;
  label: string;
  description: string;
  pattern: string;
  flags: string;
}

export const PDF_REDACT_PATTERN_PRESETS: PdfRedactPreset[] = [
  {
    id: 'email',
    label: 'Email Addresses',
    description: 'Matches standard user@domain.tld email addresses',
    pattern: '[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}',
    flags: 'gi',
  },
  {
    id: 'phone',
    label: 'Phone Numbers',
    description: 'Matches international and local phone formats (+91, +1, dashed, spaced)',
    pattern: '(?:\\+?\\d{1,3}[\\s.-]?)?(?:\\(?\\d{3,5}\\)?[\\s.-]?)?\\d{3,5}[\\s.-]?\\d{4}',
    flags: 'g',
  },
  {
    id: 'aadhaar',
    label: 'Aadhaar-style (12-digit ID)',
    description: 'Matches 12-digit grouped IDs (XXXX XXXX XXXX or XXXX-XXXX-XXXX)',
    pattern: '\\b[2-9]\\d{3}[\\s-]?\\d{4}[\\s-]?\\d{4}\\b',
    flags: 'g',
  },
  {
    id: 'pan',
    label: 'PAN-style (ABCDE1234F)',
    description: 'Matches 10-character alphanumeric PAN format',
    pattern: '\\b[A-Z]{5}[0-9]{4}[A-Z]\\b',
    flags: 'g',
  },
  {
    id: 'ssn',
    label: 'SSN-style (XXX-XX-XXXX)',
    description: 'Matches 9-digit hyphenated Social Security numbers',
    pattern: '\\b\\d{3}-\\d{2}-\\d{4}\\b',
    flags: 'g',
  },
  {
    id: 'card',
    label: 'Credit / Debit Cards',
    description: 'Matches 16-digit grouped payment card numbers',
    pattern: '\\b(?:\\d{4}[\\s-]?){3}\\d{4}\\b',
    flags: 'g',
  },
];

export interface PdfRedactMatchItem {
  id: string;
  pageIndex: number;
  pageNumber: number;
  matchedText: string;
  contextSnippet: string;
  bbox: PdfNormalizedBox;
}

/**
 * Pure, testable matcher: searches raw PDF text runs for a keyword or regular expression,
 * returning exact normalized page bounding boxes for every occurrence.
 */
export function matchRedactionRunsOnPage(
  runs: PdfRawTextRun[],
  queryOrRegex: string,
  options: {
    useRegex?: boolean;
    matchCase?: boolean;
    pageWidthPt: number;
    pageHeightPt: number;
    rotationDeg?: number;
    pageIndex: number;
  },
): PdfRedactMatchItem[] {
  const trimmed = queryOrRegex.trim();
  if (!trimmed) return [];

  let regex: RegExp;
  try {
    const flags = options.matchCase ? 'g' : 'gi';
    regex = options.useRegex
      ? new RegExp(trimmed, flags)
      : new RegExp(trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
  } catch {
    return [];
  }

  const safeW = Math.max(1, options.pageWidthPt);
  const safeH = Math.max(1, options.pageHeightPt);
  const rot = options.rotationDeg ?? 0;
  const matches: PdfRedactMatchItem[] = [];

  for (let rIdx = 0; rIdx < runs.length; rIdx++) {
    const item = runs[rIdx];
    if (!item || typeof item.str !== 'string' || !item.str) continue;
    const t = item.transform;
    if (!Array.isArray(t) || t.length < 6) continue;

    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    let guard = 0;
    while ((m = regex.exec(item.str)) !== null && guard < 200) {
      guard++;
      const matchedText = m[0];
      if (!matchedText) {
        regex.lastIndex++;
        continue;
      }

      const fontH = Math.max(6, Math.hypot(t[2], t[3]) || item.height || 11);
      const totalRunW = Math.max(4, Math.abs(item.width || item.str.length * fontH * 0.52));
      const startFrac = m.index / Math.max(1, item.str.length);
      const lenFrac = matchedText.length / Math.max(1, item.str.length);
      const subX = t[4] + totalRunW * startFrac;
      const subW = Math.max(8, totalRunW * lenFrac);

      const padPt = 1.5;
      const p1 = pdfPagePointToDisplayPoint(
        {x: subX - padPt, y: t[5] - fontH * 0.25 - padPt},
        safeW,
        safeH,
        rot,
      );
      const p2 = pdfPagePointToDisplayPoint(
        {x: subX + subW + padPt, y: t[5] + fontH * 0.92 + padPt},
        safeW,
        safeH,
        rot,
      );

      const minX = Math.max(0, Math.min(1, Math.min(p1.x, p2.x)));
      const maxX = Math.max(0, Math.min(1, Math.max(p1.x, p2.x)));
      const minY = Math.max(0, Math.min(1, Math.min(p1.y, p2.y)));
      const maxY = Math.max(0, Math.min(1, Math.max(p1.y, p2.y)));

      const cStart = Math.max(0, m.index - 18);
      const cEnd = Math.min(item.str.length, m.index + matchedText.length + 18);
      const contextSnippet = `${cStart > 0 ? '…' : ''}${item.str.slice(cStart, cEnd)}${cEnd < item.str.length ? '…' : ''}`;

      matches.push({
        id: `rm_p${options.pageIndex}_r${rIdx}_${matches.length}`,
        pageIndex: options.pageIndex,
        pageNumber: options.pageIndex + 1,
        matchedText,
        contextSnippet,
        bbox: {
          x: minX,
          y: minY,
          width: Math.max(0.01, maxX - minX),
          height: Math.max(0.01, maxY - minY),
        },
      });
    }
  }

  return matches;
}

/**
 * Searches all pages of a pdf.js document for redaction matches (keyword, regex, or PII preset).
 */
export async function searchPdfForRedactions(
  pdfDoc: PDFDocumentProxy,
  queryOrRegex: string,
  options: {useRegex?: boolean; matchCase?: boolean} = {},
): Promise<PdfRedactMatchItem[]> {
  const all: PdfRedactMatchItem[] = [];
  for (let p = 1; p <= pdfDoc.numPages; p++) {
    const page = await pdfDoc.getPage(p);
    try {
      const vp = page.getViewport({scale: 1, rotation: 0});
      const content = await page.getTextContent();
      const runs = extractRawTextRuns(content.items);
      const pageMatches = matchRedactionRunsOnPage(runs, queryOrRegex, {
        useRegex: options.useRegex,
        matchCase: options.matchCase,
        pageWidthPt: vp.width,
        pageHeightPt: vp.height,
        rotationDeg: page.rotate || 0,
        pageIndex: p - 1,
      });
      all.push(...pageMatches);
    } finally {
      page.cleanup();
    }
  }
  return all;
}

/**
 * Converts selected search-and-redact matches into standard `redact` annotation items
 * for the mark-then-apply workflow.
 */
export function redactMatchesToAnnotations(
  matches: PdfRedactMatchItem[],
): Array<Partial<PdfAnnotationItem> & {pageIndex: number; tool: 'redact'}> {
  return matches.map((m) => ({
    pageIndex: m.pageIndex,
    tool: 'redact' as const,
    x: m.bbox.x,
    y: m.bbox.y,
    width: m.bbox.width,
    height: m.bbox.height,
    color: '#000000',
    fillColor: '#000000',
    strokeColor: '#EF4444',
    opacity: 1,
    strokeWidth: 1.5,
    text: `Redaction: ${m.matchedText}`,
  }));
}

/**
 * Scrubs identifying document metadata (Title, Author, Subject, Keywords, Creator, Producer,
 * XMP /Metadata stream) from PDF bytes for privacy-grade redaction.
 */
export async function scrubPdfMetadataBytes(pdfBytes: Uint8Array): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  doc.setTitle('');
  doc.setAuthor('');
  doc.setSubject('');
  doc.setKeywords([]);
  doc.setCreator('');
  doc.setProducer('');
  try {
    doc.catalog.delete(PDFName.of('Metadata'));
  } catch {
    // Ignore if no XMP stream present
  }
  return doc.save();
}
