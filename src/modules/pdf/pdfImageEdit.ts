import {PDFDocument, degrees, rgb} from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import type {PDFPageProxy} from 'pdfjs-dist';
import type {PdfImageEditItem, PdfNormalizedBox} from './pdfTypes';
import {displayRectToPdfRect, pdfPagePointToDisplayPoint} from './pdfCoordUtils';
import {normalizeRotation} from './pdfViewerUtils';

export interface PdfDetectedImage {
  id: string;
  pageIndex: number;
  objectName: string;
  bbox: PdfNormalizedBox;
}

type Matrix6 = [number, number, number, number, number, number];

function multiplyMatrix(m1: Matrix6, m2: Matrix6): Matrix6 {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrixToPoint(m: Matrix6, x: number, y: number): {x: number; y: number} {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  };
}

/**
 * Pure helper that walks a pdf.js operator list (`fnArray`, `argsArray`), tracks the 2D graphics
 * CTM stack (`save` / `restore` / `transform`), and extracts normalized bounding boxes for all
 * painted PDF image XObjects & inline images.
 */
export function extractImageBboxesFromOperatorList(
  fnArray: readonly number[],
  argsArray: readonly unknown[],
  pageWidthPt: number,
  pageHeightPt: number,
  rotationDeg = 0,
  pageIndex = 0,
): PdfDetectedImage[] {
  const OPS = pdfjsLib.OPS;
  const stack: Matrix6[] = [];
  let ctm: Matrix6 = [1, 0, 0, 1, 0, 0];
  const images: PdfDetectedImage[] = [];

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i] as unknown[] | undefined;

    if (fn === OPS.save) {
      stack.push([...ctm] as Matrix6);
    } else if (fn === OPS.restore) {
      ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
      const nextM: Matrix6 = [
        Number(args[0]) || 0,
        Number(args[1]) || 0,
        Number(args[2]) || 0,
        Number(args[3]) || 0,
        Number(args[4]) || 0,
        Number(args[5]) || 0,
      ];
      ctm = multiplyMatrix(ctm, nextM);
    } else if (
      fn === OPS.paintImageXObject ||
      fn === OPS.paintInlineImageXObject ||
      fn === OPS.paintImageMaskXObject
    ) {
      // PDF images are painted onto the unit square [0,0]..[1,1] transformed by CTM
      const corners = [
        applyMatrixToPoint(ctm, 0, 0),
        applyMatrixToPoint(ctm, 1, 0),
        applyMatrixToPoint(ctm, 0, 1),
        applyMatrixToPoint(ctm, 1, 1),
      ].map((pt) => pdfPagePointToDisplayPoint(pt, pageWidthPt, pageHeightPt, rotationDeg));

      const xs = corners.map((c) => c.x);
      const ys = corners.map((c) => c.y);
      const minX = Math.max(0, Math.min(1, Math.min(...xs)));
      const maxX = Math.max(0, Math.min(1, Math.max(...xs)));
      const minY = Math.max(0, Math.min(1, Math.min(...ys)));
      const maxY = Math.max(0, Math.min(1, Math.max(...ys)));
      const w = maxX - minX;
      const h = maxY - minY;

      // Skip tiny 1x1 spacer masks or degenerate transforms
      if (w < 0.015 || h < 0.015) continue;

      const objectName =
        typeof args?.[0] === 'string' && args[0] ? args[0] : `img_${pageIndex}_${images.length}`;
      images.push({
        id: `pimg_${pageIndex}_${images.length}_${objectName}`,
        pageIndex,
        objectName,
        bbox: {x: minX, y: minY, width: w, height: h},
      });
    }
  }

  return images;
}

/**
 * Inspects a pdf.js page's operator list to detect existing embedded image XObjects & their boxes.
 */
export async function detectPageImagesFromPdfJs(
  page: PDFPageProxy,
  pageIndex: number,
): Promise<PdfDetectedImage[]> {
  try {
    const vp = page.getViewport({scale: 1, rotation: 0});
    const opList = await page.getOperatorList();
    return extractImageBboxesFromOperatorList(
      opList.fnArray,
      opList.argsArray,
      vp.width,
      vp.height,
      page.rotate || 0,
      pageIndex,
    );
  } catch {
    return [];
  }
}

/**
 * Crops a normalized image region directly from a rendered page canvas as a high-res PNG DataURL
 * (used for both "Extract Image" and moving/rotating/cropping existing PDF images).
 */
export function extractImageRegionFromCanvas(
  canvas: HTMLCanvasElement | null,
  bbox: PdfNormalizedBox,
  crop?: {x: number; y: number; width: number; height: number},
): string | null {
  if (!canvas || canvas.width < 4 || canvas.height < 4) return null;
  try {
    const cx = crop ? bbox.x + bbox.width * crop.x : bbox.x;
    const cy = crop ? bbox.y + bbox.height * crop.y : bbox.y;
    const cw = crop ? bbox.width * crop.width : bbox.width;
    const ch = crop ? bbox.height * crop.height : bbox.height;

    const sx = Math.max(0, Math.floor(cx * canvas.width));
    const sy = Math.max(0, Math.floor(cy * canvas.height));
    const sw = Math.max(2, Math.min(canvas.width - sx, Math.ceil(cw * canvas.width)));
    const sh = Math.max(2, Math.min(canvas.height - sy, Math.ceil(ch * canvas.height)));

    const out = document.createElement('canvas');
    out.width = sw;
    out.height = sh;
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
    const dataUrl = out.toDataURL('image/png');
    out.width = 0;
    out.height = 0;
    return dataUrl;
  } catch {
    return null;
  }
}

function decodeDataUrl(dataUrl: string): {bytes: Uint8Array; isPng: boolean} | null {
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/i);
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return {bytes, isPng: mime.includes('png')};
}

function parseHexBg(hex?: string) {
  const clean = (hex ?? '#FFFFFF').replace('#', '').trim();
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
    const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
    const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return rgb(r, g, b);
  }
  return rgb(1, 1, 1);
}

/**
 * Commits Phase 2 existing-image edits (delete, move, resize, rotate, flip, crop, replace)
 * into the PDF page content stream cleanly.
 */
export async function applyImageEditsToPdfBytes(
  pdfBytes: Uint8Array,
  imageEdits: PdfImageEditItem[],
): Promise<Uint8Array> {
  if (imageEdits.length === 0) return pdfBytes;

  const doc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  const pages = doc.getPages();

  for (const edit of imageEdits) {
    const page = pages[edit.pageIndex];
    if (!page) continue;
    const {width: pageW, height: pageH} = page.getSize();
    const rot = normalizeRotation(page.getRotation().angle);

    // 1. Always cover the original image location with sampled page background color
    const [ox1, oy1, ox2, oy2] = displayRectToPdfRect(edit.originalBbox, pageW, pageH, rot);
    page.drawRectangle({
      x: Math.max(0, ox1 - 1),
      y: Math.max(0, oy1 - 1),
      width: Math.max(2, ox2 - ox1 + 2),
      height: Math.max(2, oy2 - oy1 + 2),
      color: parseHexBg(edit.backgroundColor),
      opacity: 1,
    });

    if (edit.deleted) continue;

    // 2. Embed replacement or extracted image snapshot and draw at new geometry
    const sourceUrl = edit.replacementDataUrl || edit.originalImageDataUrl;
    if (!sourceUrl) continue;
    const decoded = decodeDataUrl(sourceUrl);
    if (!decoded) continue;

    try {
      const embedded = decoded.isPng
        ? await doc.embedPng(decoded.bytes)
        : await doc.embedJpg(decoded.bytes);
      const [nx1, ny1, nx2, ny2] = displayRectToPdfRect(
        {x: edit.x, y: edit.y, width: edit.width, height: edit.height},
        pageW,
        pageH,
        rot,
      );
      const drawW = Math.max(4, nx2 - nx1);
      const drawH = Math.max(4, ny2 - ny1);
      const effectiveRot = -(edit.rotation || 0);
      page.drawImage(embedded, {
        x: nx1,
        y: ny1,
        width: drawW,
        height: drawH,
        opacity: edit.opacity ?? 1,
        rotate: effectiveRot !== 0 ? degrees(effectiveRot) : undefined,
      });
    } catch {
      // Skip unreadable image data cleanly
    }
  }

  return doc.save();
}
