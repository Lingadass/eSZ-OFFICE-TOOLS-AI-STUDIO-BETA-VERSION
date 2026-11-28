import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  type PDFFont,
  type PDFImage,
  type PDFRef,
} from 'pdf-lib';

/* -------------------------------------------------------------------------- */
/* PDF Appearance Stream & Geometry Helpers for Annotation Writer             */
/* -------------------------------------------------------------------------- */

export function parseHexToUnitRgb(hex?: string): [number, number, number] | null {
  if (!hex || hex === 'transparent') return null;
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = Number.parseInt(clean[0] + clean[0], 16) / 255;
    const g = Number.parseInt(clean[1] + clean[1], 16) / 255;
    const b = Number.parseInt(clean[2] + clean[2], 16) / 255;
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
  }
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
    const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
    const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
  }
  return [0.11, 0.31, 0.85];
}

export function fmt(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return Number(n.toFixed(3)).toString();
}

export function makePdfNumberArray(doc: PDFDocument, values: number[]): PDFArray {
  const arr = PDFArray.withContext(doc.context);
  for (const v of values) {
    arr.push(PDFNumber.of(Number.isFinite(v) ? Number(v.toFixed(3)) : 0));
  }
  return arr;
}

export function formatPdfDate(timestamp: number): string {
  const d = new Date(timestamp || Date.now());
  const pad = (n: number) => String(n).padStart(2, '0');
  return `D:${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(
    d.getUTCHours(),
  )}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

export function mapLineEndToPdfName(end?: string): string {
  if (end === 'arrow') return 'OpenArrow';
  if (end === 'dot') return 'Circle';
  if (end === 'square') return 'Square';
  return 'None';
}

export function dataUrlToBytes(dataUrl: string): {bytes: Uint8Array; isPng: boolean} | null {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const header = dataUrl.slice(0, commaIdx);
  const base64 = dataUrl.slice(commaIdx + 1);
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return {bytes, isPng: header.includes('image/png')};
  } catch {
    return null;
  }
}

export function wrapFontText(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
): string[] {
  const paragraphs = text.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  const safeMax = Math.max(20, maxWidth);
  for (const para of paragraphs) {
    if (!para.trim()) {
      out.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      let width = 0;
      try {
        width = font.widthOfTextAtSize(candidate, fontSize);
      } catch {
        width = candidate.length * fontSize * 0.55;
      }
      if (width <= safeMax || !line) {
        line = candidate;
      } else {
        out.push(line);
        line = word;
      }
    }
    if (line) out.push(line);
  }
  return out.length > 0 ? out : [''];
}

export function buildLineEndingOps(
  tipX: number,
  tipY: number,
  fromX: number,
  fromY: number,
  style: string | undefined,
  strokeWidth: number,
  strokeRgb: [number, number, number],
): string {
  if (!style || style === 'none') return '';
  const angle = Math.atan2(tipY - fromY, tipX - fromX);
  const size = Math.max(6, strokeWidth * 3.2);
  const [r, g, b] = strokeRgb;

  if (style === 'arrow') {
    const a1 = angle - Math.PI * 0.82;
    const a2 = angle + Math.PI * 0.82;
    const x1 = tipX + Math.cos(a1) * size;
    const y1 = tipY + Math.sin(a1) * size;
    const x2 = tipX + Math.cos(a2) * size;
    const y2 = tipY + Math.sin(a2) * size;
    return [
      `${fmt(r)} ${fmt(g)} ${fmt(b)} rg`,
      `${fmt(tipX)} ${fmt(tipY)} m ${fmt(x1)} ${fmt(y1)} l ${fmt(x2)} ${fmt(y2)} l h f`,
    ].join('\n');
  }
  if (style === 'dot') {
    const rad = Math.max(2.5, strokeWidth * 1.4);
    const k = 0.55228475 * rad;
    return [
      `${fmt(r)} ${fmt(g)} ${fmt(b)} rg`,
      `${fmt(tipX + rad)} ${fmt(tipY)} m`,
      `${fmt(tipX + rad)} ${fmt(tipY + k)} ${fmt(tipX + k)} ${fmt(tipY + rad)} ${fmt(tipX)} ${fmt(tipY + rad)} c`,
      `${fmt(tipX - k)} ${fmt(tipY + rad)} ${fmt(tipX - rad)} ${fmt(tipY + k)} ${fmt(tipX - rad)} ${fmt(tipY)} c`,
      `${fmt(tipX - rad)} ${fmt(tipY - k)} ${fmt(tipX - k)} ${fmt(tipY - rad)} ${fmt(tipX)} ${fmt(tipY - rad)} c`,
      `${fmt(tipX + k)} ${fmt(tipY - rad)} ${fmt(tipX + rad)} ${fmt(tipY - k)} ${fmt(tipX + rad)} ${fmt(tipY)} c`,
      'f',
    ].join('\n');
  }
  if (style === 'square') {
    const half = Math.max(2.5, strokeWidth * 1.4);
    return `${fmt(r)} ${fmt(g)} ${fmt(b)} rg\n${fmt(tipX - half)} ${fmt(tipY - half)} ${fmt(half * 2)} ${fmt(half * 2)} re f`;
  }
  return '';
}

export function createAppearanceFormStream(
  doc: PDFDocument,
  bbox: [number, number, number, number],
  contentOps: string,
  options?: {
    opacity?: number;
    multiply?: boolean;
    font?: PDFFont;
    image?: PDFImage;
  },
): PDFRef {
  const resources = PDFDict.withContext(doc.context);

  const opacity = Math.min(1, Math.max(0.05, options?.opacity ?? 1));
  const gsDict = PDFDict.withContext(doc.context);
  gsDict.set(PDFName.of('Type'), PDFName.of('ExtGState'));
  gsDict.set(PDFName.of('ca'), PDFNumber.of(Number(opacity.toFixed(3))));
  gsDict.set(PDFName.of('CA'), PDFNumber.of(Number(opacity.toFixed(3))));
  if (options?.multiply) {
    gsDict.set(PDFName.of('BM'), PDFName.of('Multiply'));
  }
  const gsMap = PDFDict.withContext(doc.context);
  gsMap.set(PDFName.of('GS1'), doc.context.register(gsDict));
  resources.set(PDFName.of('ExtGState'), gsMap);

  if (options?.font) {
    const fontMap = PDFDict.withContext(doc.context);
    fontMap.set(PDFName.of('F1'), options.font.ref);
    resources.set(PDFName.of('Font'), fontMap);
  }

  if (options?.image) {
    const xObjMap = PDFDict.withContext(doc.context);
    xObjMap.set(PDFName.of('Im1'), options.image.ref);
    resources.set(PDFName.of('XObject'), xObjMap);
  }

  const stream = doc.context.flateStream(contentOps, {
    Type: 'XObject',
    Subtype: 'Form',
    FormType: 1,
    BBox: makePdfNumberArray(doc, bbox),
    Resources: resources,
  });

  return doc.context.register(stream);
}

export function buildDashOp(style?: string, sw = 2): string {
  if (style === 'dashed') return `[${fmt(sw * 3)} ${fmt(sw * 2)}] 0 d`;
  if (style === 'dotted') return `[${fmt(sw)} ${fmt(sw * 1.8)}] 0 d`;
  return '[] 0 d';
}

export function buildEllipseOps(cx: number, cy: number, rx: number, ry: number): string {
  const kx = rx * 0.55228475;
  const ky = ry * 0.55228475;
  return [
    `${fmt(cx + rx)} ${fmt(cy)} m`,
    `${fmt(cx + rx)} ${fmt(cy + ky)} ${fmt(cx + kx)} ${fmt(cy + ry)} ${fmt(cx)} ${fmt(cy + ry)} c`,
    `${fmt(cx - kx)} ${fmt(cy + ry)} ${fmt(cx - rx)} ${fmt(cy + ky)} ${fmt(cx - rx)} ${fmt(cy)} c`,
    `${fmt(cx - rx)} ${fmt(cy - ky)} ${fmt(cx - kx)} ${fmt(cy - ry)} ${fmt(cx)} ${fmt(cy - ry)} c`,
    `${fmt(cx + kx)} ${fmt(cy - ry)} ${fmt(cx + rx)} ${fmt(cy - ky)} ${fmt(cx + rx)} ${fmt(cy)} c`,
  ].join('\n');
}

export function buildRoundedRectOps(
  x: number,
  y: number,
  w: number,
  h: number,
  rRaw: number,
): string {
  const r = Math.max(0, Math.min(rRaw, w / 2, h / 2));
  if (r < 0.5) return `${fmt(x)} ${fmt(y)} ${fmt(w)} ${fmt(h)} re`;
  const k = r * 0.55228475;
  return [
    `${fmt(x + r)} ${fmt(y)} m`,
    `${fmt(x + w - r)} ${fmt(y)} l`,
    `${fmt(x + w - r + k)} ${fmt(y)} ${fmt(x + w)} ${fmt(y + r - k)} ${fmt(x + w)} ${fmt(y + r)} c`,
    `${fmt(x + w)} ${fmt(y + h - r)} l`,
    `${fmt(x + w)} ${fmt(y + h - r + k)} ${fmt(x + w - r + k)} ${fmt(y + h)} ${fmt(x + w - r)} ${fmt(y + h)} c`,
    `${fmt(x + r)} ${fmt(y + h)} l`,
    `${fmt(x + r - k)} ${fmt(y + h)} ${fmt(x)} ${fmt(y + h - r + k)} ${fmt(x)} ${fmt(y + h - r)} c`,
    `${fmt(x)} ${fmt(y + r)} l`,
    `${fmt(x)} ${fmt(y + r - k)} ${fmt(x + r - k)} ${fmt(y)} ${fmt(x + r)} ${fmt(y)} c`,
    'h',
  ].join('\n');
}

export function buildCloudOps(x: number, y: number, w: number, h: number): string {
  const safeW = Math.max(12, w);
  const safeH = Math.max(12, h);
  const step = Math.max(10, Math.min(20, Math.min(safeW, safeH) / 3));
  const cols = Math.max(2, Math.round(safeW / step));
  const rows = Math.max(2, Math.round(safeH / step));
  const dx = safeW / cols;
  const dy = safeH / rows;
  const bulgeX = dx * 0.36;
  const bulgeY = dy * 0.36;

  const ops: string[] = [`${fmt(x)} ${fmt(y + safeH)} m`];
  for (let i = 0; i < cols; i++) {
    const x1 = x + i * dx;
    const x2 = x1 + dx;
    ops.push(
      `${fmt(x1 + dx * 0.25)} ${fmt(y + safeH + bulgeX)} ${fmt(x2 - dx * 0.25)} ${fmt(y + safeH + bulgeX)} ${fmt(x2)} ${fmt(y + safeH)} c`,
    );
  }
  for (let i = 0; i < rows; i++) {
    const y1 = y + safeH - i * dy;
    const y2 = y1 - dy;
    ops.push(
      `${fmt(x + safeW + bulgeY)} ${fmt(y1 - dy * 0.25)} ${fmt(x + safeW + bulgeY)} ${fmt(y2 + dy * 0.25)} ${fmt(x + safeW)} ${fmt(y2)} c`,
    );
  }
  for (let i = 0; i < cols; i++) {
    const x1 = x + safeW - i * dx;
    const x2 = x1 - dx;
    ops.push(
      `${fmt(x1 - dx * 0.25)} ${fmt(y - bulgeX)} ${fmt(x2 + dx * 0.25)} ${fmt(y - bulgeX)} ${fmt(x2)} ${fmt(y)} c`,
    );
  }
  for (let i = 0; i < rows; i++) {
    const y1 = y + i * dy;
    const y2 = y1 + dy;
    ops.push(
      `${fmt(x - bulgeY)} ${fmt(y1 + dy * 0.25)} ${fmt(x - bulgeY)} ${fmt(y2 - dy * 0.25)} ${fmt(x)} ${fmt(y2)} c`,
    );
  }
  ops.push('h');
  return ops.join('\n');
}

export function buildSquigglyOps(
  x1: number,
  x2: number,
  y: number,
  amp = 1.8,
  period = 5,
): string {
  const start = Math.min(x1, x2);
  const end = Math.max(x1, x2);
  if (end - start < 2) return `${fmt(start)} ${fmt(y)} m ${fmt(end)} ${fmt(y)} l`;
  const half = Math.max(2, period / 2);
  const ops: string[] = [`${fmt(start)} ${fmt(y)} m`];
  let cx = start;
  let sign = 1;
  while (cx < end) {
    const nx = Math.min(end, cx + half);
    const mx = (cx + nx) / 2;
    ops.push(
      `${fmt(mx)} ${fmt(y + sign * amp)} ${fmt(mx)} ${fmt(y + sign * amp)} ${fmt(nx)} ${fmt(y)} c`,
    );
    cx = nx;
    sign *= -1;
  }
  return ops.join('\n');
}
