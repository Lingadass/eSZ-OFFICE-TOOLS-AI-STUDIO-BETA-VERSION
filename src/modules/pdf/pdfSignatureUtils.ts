import {getSetting, setSetting} from '../../core/storage/fileRepository';
import type {
  PdfAutofillProfile,
  PdfSavedSignature,
  PdfSignatureFontStyle,
} from './pdfTypes';

const SAVED_SIGNATURES_KEY = 'pdf_saved_signatures_v1';
const AUTOFILL_PROFILE_KEY = 'pdf_autofill_profile_v1';

export const DEFAULT_AUTOFILL_PROFILE: PdfAutofillProfile = {
  fullName: '',
  email: '',
  phone: '',
  address: '',
  city: '',
  country: '',
  company: '',
  title: '',
};

export interface SignatureStylePreset {
  id: PdfSignatureFontStyle;
  label: string;
  previewFontFamily: string;
  canvasFont: string;
  italicSkew: number;
  letterSpacing: number;
}

export const SIGNATURE_FONT_STYLES: SignatureStylePreset[] = [
  {
    id: 'classic-script',
    label: 'Classic Script',
    previewFontFamily: '"Brush Script MT", "Segoe Script", "Apple Chancery", Georgia, cursive',
    canvasFont: 'italic 64px "Brush Script MT", "Segoe Script", "Apple Chancery", Georgia, cursive',
    italicSkew: -0.14,
    letterSpacing: 0,
  },
  {
    id: 'calligraphy',
    label: 'Calligraphy',
    previewFontFamily: '"Snell Roundhand", "Zapfino", "Lucida Handwriting", "Palatino Linotype", serif',
    canvasFont: 'italic 58px "Snell Roundhand", "Lucida Handwriting", "Palatino Linotype", Georgia, serif',
    italicSkew: -0.22,
    letterSpacing: 1,
  },
  {
    id: 'elegant-serif',
    label: 'Formal Serif',
    previewFontFamily: 'Georgia, "Times New Roman", "Liberation Serif", serif',
    canvasFont: 'italic 54px Georgia, "Times New Roman", "Liberation Serif", serif',
    italicSkew: -0.08,
    letterSpacing: 0.5,
  },
  {
    id: 'handwritten',
    label: 'Handwritten',
    previewFontFamily: '"Segoe Print", "Bradley Hand", "Comic Sans MS", cursive',
    canvasFont: '50px "Segoe Print", "Bradley Hand", "Chalkboard SE", cursive',
    italicSkew: -0.1,
    letterSpacing: 1.5,
  },
];

/**
 * Renders a typed signature string into a crisp transparent PNG data URL using the selected offline style.
 */
export function renderTypedSignatureToPng(
  text: string,
  styleId: PdfSignatureFontStyle = 'classic-script',
  inkColor = '#0F172A',
): string | null {
  const trimmed = text.trim();
  if (!trimmed || typeof document === 'undefined') return null;

  const preset =
    SIGNATURE_FONT_STYLES.find((s) => s.id === styleId) ?? SIGNATURE_FONT_STYLES[0];

  const off = document.createElement('canvas');
  off.width = 620;
  off.height = 190;
  const ctx = off.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, off.width, off.height);
  ctx.save();
  ctx.fillStyle = inkColor;
  ctx.font = preset.canvasFont;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  // Apply gentle calligraphic slant transform around center
  ctx.translate(off.width / 2, off.height / 2);
  if (preset.italicSkew !== 0) {
    ctx.transform(1, 0, preset.italicSkew, 1, 0, 0);
  }
  ctx.fillText(trimmed, 0, 4, off.width - 64);

  // Subtle decorative flourish underline for calligraphy / classic-script styles
  if (styleId === 'calligraphy') {
    const metrics = ctx.measureText(trimmed);
    const halfW = Math.min((off.width - 96) / 2, Math.max(40, metrics.width * 0.48));
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-halfW, 38);
    ctx.quadraticCurveTo(0, 46, halfW, 34);
    ctx.stroke();
  }
  ctx.restore();

  return off.toDataURL('image/png');
}

/**
 * Pure RGBA pixel processor that strips white/paper background pixels into alpha transparency
 * while preserving dark, blue, red, and anti-aliased signature ink edges.
 * Exported directly for deterministic Node/Vitest testing.
 */
export function stripLightBackgroundRgba(
  data: Uint8ClampedArray,
  threshold = 215,
): void {
  const safeThreshold = Math.max(120, Math.min(250, Math.round(threshold)));
  const featherBand = 28;
  const lowCut = Math.max(80, safeThreshold - featherBand);

  for (let i = 0; i + 3 < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];
    if (a === 0) continue;

    // Relative luminance (BT.601) and chroma (saturation spread)
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const chroma = maxC - minC;

    // Paper backgrounds have high luminance and low chroma; colored inks have higher chroma
    const effectiveLuma = luma - chroma * 0.45;

    if (effectiveLuma >= safeThreshold) {
      data[i + 3] = 0;
    } else if (effectiveLuma > lowCut) {
      const ratio = (safeThreshold - effectiveLuma) / (safeThreshold - lowCut);
      data[i + 3] = Math.round(a * Math.max(0, Math.min(1, ratio)));
    }
  }
}

/**
 * Removes light/paper background from an uploaded or camera-captured signature image,
 * trimming extra blank padding and returning a clean transparent PNG data URL.
 */
export async function removeSignatureBackground(
  imageDataUrl: string,
  threshold = 215,
): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return imageDataUrl;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxW = 900;
        const maxH = 380;
        const scale = Math.min(1, maxW / Math.max(1, img.width), maxH / Math.max(1, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', {willReadFrequently: true});
        if (!ctx) {
          resolve(imageDataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const imgData = ctx.getImageData(0, 0, w, h);
        stripLightBackgroundRgba(imgData.data, threshold);
        ctx.putImageData(imgData, 0, 0);

        // Trim transparent border margins with slight padding
        let minX = w;
        let minY = h;
        let maxX = 0;
        let maxY = 0;
        let hasInk = false;
        const px = imgData.data;
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const alpha = px[(y * w + x) * 4 + 3];
            if (alpha > 18) {
              hasInk = true;
              if (x < minX) minX = x;
              if (y < minY) minY = y;
              if (x > maxX) maxX = x;
              if (y > maxY) maxY = y;
            }
          }
        }

        if (!hasInk) {
          resolve(canvas.toDataURL('image/png'));
          return;
        }

        const pad = 12;
        const cropX = Math.max(0, minX - pad);
        const cropY = Math.max(0, minY - pad);
        const cropW = Math.min(w - cropX, maxX - minX + 1 + pad * 2);
        const cropH = Math.min(h - cropY, maxY - minY + 1 + pad * 2);

        const out = document.createElement('canvas');
        out.width = Math.max(1, cropW);
        out.height = Math.max(1, cropH);
        const outCtx = out.getContext('2d');
        if (!outCtx) {
          resolve(canvas.toDataURL('image/png'));
          return;
        }
        outCtx.drawImage(canvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
        resolve(out.toDataURL('image/png'));
      } catch {
        resolve(imageDataUrl);
      }
    };
    img.onerror = () => resolve(imageDataUrl);
    img.src = imageDataUrl;
  });
}

/**
 * Composes a signature transparent PNG with an optional date and/or signer caption line underneath.
 */
export async function composeSignatureWithStamp(
  signatureDataUrl: string,
  options: {
    includeDate?: boolean;
    dateText?: string;
    captionText?: string;
    inkColor?: string;
  },
): Promise<string> {
  const lines: string[] = [];
  if (options.captionText?.trim()) {
    lines.push(options.captionText.trim());
  }
  if (options.includeDate) {
    const d = options.dateText?.trim() || new Date().toISOString().slice(0, 10);
    lines.push(`Signed: ${d}`);
  }
  if (lines.length === 0 || typeof document === 'undefined' || typeof Image === 'undefined') {
    return signatureDataUrl;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const sigW = Math.max(240, img.width);
        const sigH = Math.max(80, img.height);
        const stampBandH = Math.max(36, Math.round(sigH * 0.28));
        const canvas = document.createElement('canvas');
        canvas.width = sigW;
        canvas.height = sigH + stampBandH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(signatureDataUrl);
          return;
        }
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, sigW, sigH);

        const ink = options.inkColor || '#0F172A';
        ctx.strokeStyle = ink;
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = Math.max(1, Math.round(sigH * 0.01));
        ctx.beginPath();
        ctx.moveTo(12, sigH + 3);
        ctx.lineTo(sigW - 12, sigH + 3);
        ctx.stroke();

        ctx.globalAlpha = 0.9;
        ctx.fillStyle = ink;
        const fontSize = Math.max(14, Math.min(24, Math.round(stampBandH * 0.52)));
        ctx.font = `600 ${fontSize}px "Liberation Sans", Arial, sans-serif`;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.fillText(lines.join('  ·  '), 14, sigH + stampBandH / 2 + 2, sigW - 28);

        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(signatureDataUrl);
      }
    };
    img.onerror = () => resolve(signatureDataUrl);
    img.src = signatureDataUrl;
  });
}

/**
 * Loads saved signatures & initials from IndexedDB (never localStorage).
 */
export async function loadSavedSignatures(): Promise<PdfSavedSignature[]> {
  try {
    const raw = await getSetting<string>(SAVED_SIGNATURES_KEY, '[]');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PdfSavedSignature =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.dataUrl === 'string' &&
        (item.kind === 'signature' || item.kind === 'initials'),
    );
  } catch {
    return [];
  }
}

export async function saveSavedSignatures(items: PdfSavedSignature[]): Promise<void> {
  await setSetting(SAVED_SIGNATURES_KEY, JSON.stringify(items.slice(0, 24)));
}

/**
 * Loads the user's local autofill profile from IndexedDB (never localStorage).
 */
export async function loadAutofillProfile(): Promise<PdfAutofillProfile> {
  try {
    const raw = await getSetting<string>(AUTOFILL_PROFILE_KEY, '');
    if (!raw) return {...DEFAULT_AUTOFILL_PROFILE};
    const parsed = JSON.parse(raw) as Partial<PdfAutofillProfile>;
    return {
      fullName: typeof parsed.fullName === 'string' ? parsed.fullName : '',
      email: typeof parsed.email === 'string' ? parsed.email : '',
      phone: typeof parsed.phone === 'string' ? parsed.phone : '',
      address: typeof parsed.address === 'string' ? parsed.address : '',
      city: typeof parsed.city === 'string' ? parsed.city : '',
      country: typeof parsed.country === 'string' ? parsed.country : '',
      company: typeof parsed.company === 'string' ? parsed.company : '',
      title: typeof parsed.title === 'string' ? parsed.title : '',
    };
  } catch {
    return {...DEFAULT_AUTOFILL_PROFILE};
  }
}

export async function saveAutofillProfile(profile: PdfAutofillProfile): Promise<void> {
  await setSetting(AUTOFILL_PROFILE_KEY, JSON.stringify(profile));
}
