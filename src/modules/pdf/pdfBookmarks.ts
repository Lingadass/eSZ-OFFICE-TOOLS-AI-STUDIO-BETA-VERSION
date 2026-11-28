import {PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef} from 'pdf-lib';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import type {PdfBookmarkNode} from './pdfTypes';
import type {PdfOutlineItem} from './pdfViewerUtils';
import {extractRawTextRuns, groupPdfTextItemsIntoBlocks} from './pdfTextEdit';

function makeBookmarkId(): string {
  return `bm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Converts the flat depth-annotated `PdfOutlineItem[]` returned by `extractPdfOutline`
 * into an editable hierarchical `PdfBookmarkNode[]` tree.
 */
export function flatOutlineToBookmarkTree(items: PdfOutlineItem[]): PdfBookmarkNode[] {
  const roots: PdfBookmarkNode[] = [];
  const stack: Array<{depth: number; node: PdfBookmarkNode}> = [];

  for (const item of items) {
    const node: PdfBookmarkNode = {
      id: makeBookmarkId(),
      title: item.title || 'Untitled Bookmark',
      pageNumber: Math.max(1, item.pageNumber ?? 1),
      children: [],
    };

    while (stack.length > 0 && stack[stack.length - 1].depth >= item.depth) {
      stack.pop();
    }
    if (stack.length === 0) {
      roots.push(node);
    } else {
      stack[stack.length - 1].node.children.push(node);
    }
    stack.push({depth: item.depth, node});
  }
  return roots;
}

/**
 * Writes a real ISO 32000 `/Outlines` linked-list tree into a PDF's Document Catalog
 * so bookmarks/table of contents work in Adobe Acrobat, Chrome, Preview, Firefox, and eSZ OFFICE.
 */
export async function writeBookmarksToPdfBytes(
  pdfBytes: Uint8Array,
  bookmarks: PdfBookmarkNode[],
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  const pages = doc.getPages();

  if (bookmarks.length === 0 || pages.length === 0) {
    doc.catalog.delete(PDFName.of('Outlines'));
    return doc.save();
  }

  const outlineRoot = PDFDict.withContext(doc.context);
  outlineRoot.set(PDFName.of('Type'), PDFName.of('Outlines'));
  const outlineRootRef = doc.context.register(outlineRoot);

  function buildSiblings(
    nodes: PdfBookmarkNode[],
    parentRef: PDFRef,
  ): {firstRef: PDFRef; lastRef: PDFRef; totalVisible: number} {
    const refs: PDFRef[] = [];
    const dicts: PDFDict[] = [];
    let totalVisible = 0;

    for (const node of nodes) {
      const d = PDFDict.withContext(doc.context);
      const safeTitle = (node.title || 'Bookmark').trim() || 'Bookmark';
      d.set(PDFName.of('Title'), PDFHexString.fromText(safeTitle));
      d.set(PDFName.of('Parent'), parentRef);

      const pageIdx = Math.min(pages.length - 1, Math.max(0, Math.round(node.pageNumber) - 1));
      const targetPage = pages[pageIdx];
      const {height: pageH} = targetPage.getSize();
      const destY =
        typeof node.yRatio === 'number' && Number.isFinite(node.yRatio)
          ? Math.max(0, Math.min(pageH, (1 - node.yRatio) * pageH))
          : pageH;

      // Explicit destination array: [pageRef /XYZ 0 destY 0]
      const destArr = PDFArray.withContext(doc.context);
      destArr.push(targetPage.ref);
      destArr.push(PDFName.of('XYZ'));
      destArr.push(PDFNumber.of(0));
      destArr.push(PDFNumber.of(Number(destY.toFixed(2))));
      destArr.push(PDFNumber.of(0));
      d.set(PDFName.of('Dest'), destArr);

      const ref = doc.context.register(d);
      refs.push(ref);
      dicts.push(d);
      totalVisible += 1;

      if (node.children && node.children.length > 0) {
        const childBuild = buildSiblings(node.children, ref);
        d.set(PDFName.of('First'), childBuild.firstRef);
        d.set(PDFName.of('Last'), childBuild.lastRef);
        d.set(PDFName.of('Count'), PDFNumber.of(childBuild.totalVisible));
        totalVisible += childBuild.totalVisible;
      }
    }

    for (let i = 0; i < dicts.length; i++) {
      if (i > 0) dicts[i].set(PDFName.of('Prev'), refs[i - 1]);
      if (i < dicts.length - 1) dicts[i].set(PDFName.of('Next'), refs[i + 1]);
    }

    return {
      firstRef: refs[0],
      lastRef: refs[refs.length - 1],
      totalVisible,
    };
  }

  const top = buildSiblings(bookmarks, outlineRootRef);
  outlineRoot.set(PDFName.of('First'), top.firstRef);
  outlineRoot.set(PDFName.of('Last'), top.lastRef);
  outlineRoot.set(PDFName.of('Count'), PDFNumber.of(top.totalVisible));
  doc.catalog.set(PDFName.of('Outlines'), outlineRootRef);

  return doc.save();
}

/**
 * Pure heuristic: given heading candidates `{title, pageNumber, yRatio, fontSize, bold}`
 * and the document's median body font size, builds a clean nested H1 -> H2 -> H3 bookmark tree.
 */
export function buildHeadingBookmarkTree(
  candidates: Array<{
    title: string;
    pageNumber: number;
    yRatio: number;
    fontSize: number;
    bold: boolean;
  }>,
  medianBodyFontSize: number,
): PdfBookmarkNode[] {
  const filtered = candidates.filter((c) => {
    const clean = c.title.replace(/\s+/g, ' ').trim();
    if (clean.length < 2 || clean.length > 110) return false;
    if (/^\d+$/.test(clean)) return false; // skip standalone page numbers
    return c.fontSize >= medianBodyFontSize * 1.15 || (c.bold && c.fontSize >= medianBodyFontSize * 1.02 && clean.length <= 72);
  });

  if (filtered.length === 0) return [];

  // Cluster distinct heading font sizes descending to assign depth 0, 1, 2
  const distinctSizes = Array.from(
    new Set(filtered.map((c) => Math.round(c.fontSize))),
  ).sort((a, b) => b - a);
  const topSizes = distinctSizes.slice(0, 3);

  const flat: PdfOutlineItem[] = filtered.slice(0, 120).map((c) => {
    const rounded = Math.round(c.fontSize);
    let depth = topSizes.indexOf(rounded);
    if (depth < 0) depth = Math.min(2, topSizes.length - 1);
    return {
      title: c.title.replace(/\s+/g, ' ').trim(),
      pageNumber: c.pageNumber,
      depth,
    };
  });

  const tree = flatOutlineToBookmarkTree(flat);
  // Preserve exact yRatio onto nodes via traversal
  let idx = 0;
  const assignY = (nodes: PdfBookmarkNode[]) => {
    for (const n of nodes) {
      if (idx < filtered.length) {
        n.yRatio = filtered[idx].yRatio;
        idx++;
      }
      if (n.children.length > 0) assignY(n.children);
    }
  };
  assignY(tree);
  return tree;
}

/**
 * Scans a pdf.js document for larger/bold heading text blocks and auto-generates a
 * nested bookmark/outline tree pointing to exact page + vertical position.
 */
export async function autoGenerateBookmarksFromHeadings(
  pdfDoc: PDFDocumentProxy,
  maxPagesToScan = 120,
): Promise<PdfBookmarkNode[]> {
  const pageLimit = Math.min(pdfDoc.numPages, maxPagesToScan);
  const allFontSizes: number[] = [];
  const candidates: Array<{
    title: string;
    pageNumber: number;
    yRatio: number;
    fontSize: number;
    bold: boolean;
  }> = [];

  for (let p = 1; p <= pageLimit; p++) {
    const page = await pdfDoc.getPage(p);
    const vp = page.getViewport({scale: 1, rotation: 0});
    const content = await page.getTextContent();
    const runs = extractRawTextRuns(content.items);
    const blocks = groupPdfTextItemsIntoBlocks(
      runs,
      vp.width,
      vp.height,
      page.rotate || 0,
      p - 1,
      content.styles as Record<string, {fontFamily?: string}> | undefined,
    );

    for (const b of blocks) {
      allFontSizes.push(b.fontSize);
      const firstLine = b.text.split('\n')[0]?.trim() ?? '';
      if (firstLine && b.lineCount <= 2) {
        candidates.push({
          title: firstLine,
          pageNumber: p,
          yRatio: Math.max(0, Math.min(0.95, b.bbox.y)),
          fontSize: b.fontSize,
          bold: b.bold,
        });
      }
    }
  }

  if (allFontSizes.length === 0) return [];
  allFontSizes.sort((a, b) => a - b);
  const median = allFontSizes[Math.floor(allFontSizes.length / 2)] || 11;
  return buildHeadingBookmarkTree(candidates, median);
}
