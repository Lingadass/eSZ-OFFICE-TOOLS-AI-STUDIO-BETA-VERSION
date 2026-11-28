/**
 * Unicode & Complex-Script (Tamil / Indic / CJK / Arabic / Emoji) utilities for PDF text boxes.
 *
 * Strategy:
 * 1. Live Editing (`PdfEditLayer.tsx`): Uses browser HarfBuzz shaping with a Tamil/Unicode-capable
 *    fallback font stack ("Noto Sans Tamil", "Latha", "Nirmala UI", system-ui, sans-serif).
 * 2. Editable PDF Save (`pdfAnnotWriter.ts`):
 *    - Always writes exact UTF-16BE `/Contents` (`PDFHexString.fromText(text)`) and lossless
 *      base64 UTF-8 `ESZData` so reopening preserves every Tamil/Unicode codepoint intact.
 *    - When `containsComplexUnicode(text)` is true (glyphs outside bundled Liberation/Carlito/Caladea
 *      Latin/Cyrillic/Greek tables or Indic scripts requiring GSUB/GPOS shaping), renders a crisp
 *      2x DPR browser Canvas PNG XObject into the annotation `/AP /N` appearance stream so Adobe Acrobat,
 *      Chrome, macOS Preview, and flattened exports display properly shaped Tamil ligatures & vowel signs.
 * 3. Node / headless fallback: returns `null` from `renderUnicodeTextToPngBytes` cleanly without throwing.
 */

const TAMIL_REGEX = /[\u0B80-\u0BFF]/;

// Scripts requiring complex shaping or glyphs not covered by bundled Latin/Cyrillic/Greek TTFs
// (Tamil, Devanagari, Bengali, Gurmukhi, Gujarati, Oriya, Telugu, Kannada, Malayalam, Sinhala,
//  Arabic, Hebrew, Thai, CJK Unified Ideographs, Hiragana/Katakana, Hangul, Emoji/Symbols > U+27FF)
const COMPLEX_UNICODE_REGEX =
  /[\u0590-\u077F\u0900-\u0E7F\u1100-\u11FF\u3000-\u9FFF\uAC00-\uD7AF\u{1F000}-\u{1FAFF}]/u;

export const PDF_UNICODE_FONT_FALLBACK_STACK =
  '"Noto Sans Tamil", "Latha", "Nirmala UI", "Tamil Sangam MN", system-ui, sans-serif';

export function containsTamilScript(text?: string | null): boolean {
  if (!text) return false;
  return TAMIL_REGEX.test(text);
}

export function containsComplexUnicode(text?: string | null): boolean {
  if (!text) return false;
  return COMPLEX_UNICODE_REGEX.test(text);
}

/**
 * Encodes any JavaScript UTF-16 string into a PDF UTF-16BE hex string with BOM (`FEFF...`),
 * compliant with ISO 32000-1 Section 7.9.2.2 (Text String Type).
 */
export function encodePdfUtf16BeHex(text: string): string {
  let hex = 'FEFF';
  for (let i = 0; i < text.length; i++) {
    const codeUnit = text.charCodeAt(i);
    hex += codeUnit.toString(16).toUpperCase().padStart(4, '0');
  }
  return hex;
}

/**
 * Decodes a PDF UTF-16BE hex string (with optional `FEFF` BOM) back into a JavaScript string.
 */
export function decodePdfUtf16BeHex(hex: string): string {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  if (clean.length < 4) return '';
  const start = clean.toUpperCase().startsWith('FEFF') ? 4 : 0;
  let out = '';
  for (let i = start; i + 3 < clean.length; i += 4) {
    const codeUnit = Number.parseInt(clean.slice(i, i + 4), 16);
    if (!Number.isNaN(codeUnit)) {
      out += String.fromCharCode(codeUnit);
    }
  }
  return out;
}

export interface UnicodeTextRenderOptions {
  text: string;
  widthPt: number;
  heightPt: number;
  fontFamily?: string;
  fontSizePt: number;
  colorHex: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  align?: 'left' | 'center' | 'right';
  lineHeight?: number;
  dpr?: number;
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidthPx: number,
): string[] {
  const paragraphs = text.replace(/\r\n/g, '\n').split('\n');
  const lines: string[] = [];
  const safeMax = Math.max(24, maxWidthPx);

  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= safeMax || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines.length > 0 ? lines : [''];
}

/**
 * Renders Tamil or other complex Unicode text onto a transparent high-DPI HTML canvas using
 * the browser's native HarfBuzz text shaper and returns PNG bytes suitable for `pdfDoc.embedPng(...)`.
 * Returns `null` in non-DOM environments (e.g., Node/Vitest) so callers fall back safely.
 */
export function renderUnicodeTextToPngBytes(
  opts: UnicodeTextRenderOptions,
): Uint8Array | null {
  if (typeof document === 'undefined' || !opts.text.trim()) return null;

  try {
    const dpr = Math.max(1.5, Math.min(3, opts.dpr ?? 2));
    const cssW = Math.max(24, Math.ceil(opts.widthPt));
    const cssH = Math.max(18, Math.ceil(opts.heightPt));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    const fontWeight = opts.bold ? '700' : '400';
    const fontStyle = opts.italic ? 'italic' : 'normal';
    const fontFamily = `"${opts.fontFamily || 'Liberation Sans'}", ${PDF_UNICODE_FONT_FALLBACK_STACK}`;
    ctx.font = `${fontStyle} ${fontWeight} ${opts.fontSizePt}px ${fontFamily}`;
    ctx.fillStyle = opts.colorHex || '#0F172A';
    ctx.textBaseline = 'top';

    const padX = 5;
    const padY = 4;
    const lineHeightPx = opts.fontSizePt * (opts.lineHeight ?? 1.35);
    const lines = wrapCanvasText(ctx, opts.text, cssW - padX * 2);

    let y = padY;
    for (const line of lines) {
      if (y > cssH) break;
      if (line) {
        const lineW = ctx.measureText(line).width;
        let x = padX;
        if (opts.align === 'center') x = Math.max(padX, (cssW - lineW) / 2);
        else if (opts.align === 'right') x = Math.max(padX, cssW - padX - lineW);

        ctx.fillText(line, x, y);
        if (opts.underline) {
          ctx.strokeStyle = opts.colorHex || '#0F172A';
          ctx.lineWidth = Math.max(0.8, opts.fontSizePt * 0.07);
          ctx.beginPath();
          ctx.moveTo(x, y + opts.fontSizePt * 1.05);
          ctx.lineTo(x + lineW, y + opts.fontSizePt * 1.05);
          ctx.stroke();
        }
      }
      y += lineHeightPx;
    }

    const dataUrl = canvas.toDataURL('image/png');
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return null;
    const binary = atob(dataUrl.slice(commaIdx + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}
