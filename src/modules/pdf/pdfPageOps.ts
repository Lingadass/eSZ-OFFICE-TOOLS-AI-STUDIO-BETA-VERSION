import {PDFDocument, degrees} from 'pdf-lib';
import type {PdfPageCropBox} from './pdfTypes';
import {normalizeRotation} from './pdfViewerUtils';

export const PDF_PAGE_SIZE_PRESETS = [
  {id: 'a4', label: 'A4 (210 × 297 mm)', widthPt: 595.28, heightPt: 841.89},
  {id: 'letter', label: 'US Letter (8.5 × 11 in)', widthPt: 612, heightPt: 792},
  {id: 'legal', label: 'US Legal (8.5 × 14 in)', widthPt: 612, heightPt: 1008},
  {id: 'a3', label: 'A3 (297 × 420 mm)', widthPt: 841.89, heightPt: 1190.55},
  {id: 'a5', label: 'A5 (148 × 210 mm)', widthPt: 419.53, heightPt: 595.28},
] as const;

/**
 * Inserts all pages from `donorPdfBytes` into `targetPdfBytes` at `insertAtIndex` (0-based).
 */
export async function insertPagesFromPdfBytes(
  targetPdfBytes: Uint8Array,
  donorPdfBytes: Uint8Array,
  insertAtIndex: number,
): Promise<Uint8Array> {
  const targetDoc = await PDFDocument.load(targetPdfBytes, {ignoreEncryption: true});
  const donorDoc = await PDFDocument.load(donorPdfBytes, {ignoreEncryption: true});
  const copiedPages = await targetDoc.copyPages(donorDoc, donorDoc.getPageIndices());
  const clampedIdx = Math.max(0, Math.min(targetDoc.getPageCount(), insertAtIndex));

  for (let i = 0; i < copiedPages.length; i++) {
    targetDoc.insertPage(clampedIdx + i, copiedPages[i]);
  }
  return targetDoc.save();
}

/**
 * Inserts a PNG or JPEG image as a new PDF page at `insertAtIndex` (0-based),
 * sized to match the image aspect ratio cleanly within an A4 sheet.
 */
export async function insertImageAsPageBytes(
  targetPdfBytes: Uint8Array,
  imageBytes: Uint8Array,
  isPng: boolean,
  insertAtIndex: number,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(targetPdfBytes, {ignoreEncryption: true});
  const embedded = isPng ? await doc.embedPng(imageBytes) : await doc.embedJpg(imageBytes);
  const {width: imgW, height: imgH} = embedded.scale(1);
  const landscape = imgW > imgH;
  const pageW = landscape ? 841.89 : 595.28;
  const pageH = landscape ? 595.28 : 841.89;
  const margin = 24;
  const scale = Math.min((pageW - margin * 2) / Math.max(1, imgW), (pageH - margin * 2) / Math.max(1, imgH));
  const drawW = imgW * scale;
  const drawH = imgH * scale;

  const clampedIdx = Math.max(0, Math.min(doc.getPageCount(), insertAtIndex));
  const page = doc.insertPage(clampedIdx, [pageW, pageH]);
  page.drawImage(embedded, {
    x: (pageW - drawW) / 2,
    y: (pageH - drawH) / 2,
    width: drawW,
    height: drawH,
  });
  return doc.save();
}

/**
 * Duplicates one or more pages (0-based indices), inserting each duplicate immediately after its original.
 */
export async function duplicatePagesBytes(
  pdfBytes: Uint8Array,
  pageIndices: number[],
): Promise<Uint8Array> {
  const src = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  const total = src.getPageCount();
  const dupSet = new Set(pageIndices.filter((i) => i >= 0 && i < total));
  if (dupSet.size === 0) return pdfBytes;

  const out = await PDFDocument.create();
  out.setTitle(src.getTitle() ?? '');
  out.setAuthor(src.getAuthor() ?? '');
  out.setCreator(src.getCreator() || 'eSZ OFFICE');

  for (let i = 0; i < total; i++) {
    const [orig] = await out.copyPages(src, [i]);
    out.addPage(orig);
    if (dupSet.has(i)) {
      const [copy] = await out.copyPages(src, [i]);
      out.addPage(copy);
    }
  }
  return out.save();
}

/**
 * Crops selected pages by setting a real PDF `/CropBox` derived from visual top/right/bottom/left
 * normalized insets (0..0.45), accounting for each page's rotation (0/90/180/270°).
 */
export async function cropPagesBytes(
  pdfBytes: Uint8Array,
  crop: PdfPageCropBox,
  targetPageIndices: number[],
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  const pages = doc.getPages();

  const clampInset = (v: number) => Math.max(0, Math.min(0.45, Number.isFinite(v) ? v : 0));
  const visTop = clampInset(crop.top);
  const visRight = clampInset(crop.right);
  const visBottom = clampInset(crop.bottom);
  const visLeft = clampInset(crop.left);

  for (const idx of targetPageIndices) {
    const page = pages[idx];
    if (!page) continue;

    const currentBox = page.getCropBox();
    const rot = normalizeRotation(page.getRotation().angle);

    // Map visual edge insets back into unrotated PDF page edges (left, bottom, right, top)
    let uLeft = visLeft;
    let uRight = visRight;
    let uTop = visTop;
    let uBottom = visBottom;

    if (rot === 90) {
      uLeft = visTop;
      uRight = visBottom;
      uTop = visRight;
      uBottom = visLeft;
    } else if (rot === 180) {
      uLeft = visRight;
      uRight = visLeft;
      uTop = visBottom;
      uBottom = visTop;
    } else if (rot === 270) {
      uLeft = visBottom;
      uRight = visTop;
      uTop = visLeft;
      uBottom = visRight;
    }

    const newX = currentBox.x + currentBox.width * uLeft;
    const newY = currentBox.y + currentBox.height * uBottom;
    const newW = Math.max(36, currentBox.width * (1 - uLeft - uRight));
    const newH = Math.max(36, currentBox.height * (1 - uTop - uBottom));

    page.setCropBox(newX, newY, newW, newH);
  }

  return doc.save();
}

/**
 * Resizes target pages to `(targetWidthPt, targetHeightPt)` while optionally scaling and centering
 * existing page content cleanly using `PDFDocument.embedPage`.
 */
export async function resizePagesBytes(
  pdfBytes: Uint8Array,
  targetWidthPt: number,
  targetHeightPt: number,
  targetPageIndices: number[],
  scaleContent = true,
): Promise<Uint8Array> {
  const src = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  const total = src.getPageCount();
  const targetSet = new Set(targetPageIndices.filter((i) => i >= 0 && i < total));
  if (targetSet.size === 0) return pdfBytes;

  const out = await PDFDocument.create();
  out.setTitle(src.getTitle() ?? '');
  out.setAuthor(src.getAuthor() ?? '');
  out.setCreator(src.getCreator() || 'eSZ OFFICE');

  const safeW = Math.max(72, Math.min(4000, targetWidthPt));
  const safeH = Math.max(72, Math.min(4000, targetHeightPt));

  for (let i = 0; i < total; i++) {
    if (!targetSet.has(i)) {
      const [copied] = await out.copyPages(src, [i]);
      out.addPage(copied);
      continue;
    }

    const srcPage = src.getPage(i);
    const {width: oldW, height: oldH} = srcPage.getSize();
    const embedded = await out.embedPage(srcPage);
    const newPage = out.addPage([safeW, safeH]);

    const factor = scaleContent
      ? Math.min(safeW / Math.max(1, oldW), safeH / Math.max(1, oldH))
      : 1;
    const drawW = oldW * factor;
    const drawH = oldH * factor;

    newPage.drawPage(embedded, {
      x: (safeW - drawW) / 2,
      y: (safeH - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  }

  return out.save();
}

/**
 * Deskews (straightens) one or more pages by `angleDeg` (-15°..+15°) around the page center
 * using `PDFDocument.embedPage`, ideal for crooked scanned documents.
 */
export async function deskewPagesBytes(
  pdfBytes: Uint8Array,
  targetPageIndices: number[],
  angleDeg: number,
): Promise<Uint8Array> {
  const clampedAngle = Math.max(-15, Math.min(15, angleDeg));
  if (Math.abs(clampedAngle) < 0.05) return pdfBytes;

  const src = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  const total = src.getPageCount();
  const targetSet = new Set(targetPageIndices.filter((i) => i >= 0 && i < total));
  if (targetSet.size === 0) return pdfBytes;

  const out = await PDFDocument.create();
  out.setTitle(src.getTitle() ?? '');
  out.setAuthor(src.getAuthor() ?? '');
  out.setCreator(src.getCreator() || 'eSZ OFFICE');

  const rad = (-clampedAngle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  for (let i = 0; i < total; i++) {
    if (!targetSet.has(i)) {
      const [copied] = await out.copyPages(src, [i]);
      out.addPage(copied);
      continue;
    }

    const srcPage = src.getPage(i);
    const {width: w, height: h} = srcPage.getSize();
    const embedded = await out.embedPage(srcPage);
    const newPage = out.addPage([w, h]);

    // Rotate around page center (w/2, h/2)
    const cx = w / 2;
    const cy = h / 2;
    const dx = cx - (cx * cos - cy * sin);
    const dy = cy - (cx * sin + cy * cos);

    newPage.drawPage(embedded, {
      x: dx,
      y: dy,
      width: w,
      height: h,
      rotate: degrees(-clampedAngle),
    });
  }

  return out.save();
}
