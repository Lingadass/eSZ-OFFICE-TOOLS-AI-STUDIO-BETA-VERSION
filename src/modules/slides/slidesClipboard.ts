export const SLIDES_MAX_IMAGE_FILE_BYTES = 12 * 1024 * 1024; // 12 MB hard limit
export const SLIDES_DOWNSCALE_THRESHOLD_BYTES = 2 * 1024 * 1024; // 2 MB auto-downscale trigger
export const SLIDES_MAX_IMAGE_DIMENSION = 2048;

const ALLOWED_IMAGE_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

export interface ProcessedSlideImage {
  dataUrl: string;
  width: number;
  height: number;
  naturalWidth: number;
  naturalHeight: number;
  wasDownscaled: boolean;
  notice?: string;
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image file.'));
    img.src = src;
  });
}

export function fitImageBoxToSlide(
  naturalW: number,
  naturalH: number,
  maxW = 480,
  maxH = 340,
): {width: number; height: number} {
  if (naturalW <= 0 || naturalH <= 0) return {width: 420, height: 280};
  const scale = Math.min(1, maxW / naturalW, maxH / naturalH);
  return {
    width: Math.max(80, Math.round(naturalW * scale)),
    height: Math.max(60, Math.round(naturalH * scale)),
  };
}

/**
 * Validates, decodes, and downscales oversized dropped/pasted/picked image files
 * so offline presentations stay fast and memory-safe.
 */
export async function processImageFileForSlide(file: File): Promise<ProcessedSlideImage> {
  const mime = (file.type || '').toLowerCase();
  if (mime && !ALLOWED_IMAGE_MIME.has(mime)) {
    throw new Error('Unsupported image format. Please use PNG, JPEG, WebP, or GIF.');
  }
  if (file.size > SLIDES_MAX_IMAGE_FILE_BYTES) {
    throw new Error(
      `Image is too large (${Math.round(file.size / (1024 * 1024))} MB). Maximum allowed size is 12 MB.`,
    );
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  if (!rawDataUrl.startsWith('data:image/')) {
    throw new Error('The selected file is not a valid image.');
  }

  // Non-DOM / test fallback
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      dataUrl: rawDataUrl,
      width: 420,
      height: 280,
      naturalWidth: 420,
      naturalHeight: 280,
      wasDownscaled: false,
    };
  }

  const img = await loadHtmlImage(rawDataUrl);
  const natW = img.naturalWidth || 420;
  const natH = img.naturalHeight || 280;
  const needsDownscale =
    natW > SLIDES_MAX_IMAGE_DIMENSION ||
    natH > SLIDES_MAX_IMAGE_DIMENSION ||
    file.size > SLIDES_DOWNSCALE_THRESHOLD_BYTES;

  let finalDataUrl = rawDataUrl;
  let finalNatW = natW;
  let finalNatH = natH;
  let wasDownscaled = false;
  let notice: string | undefined;

  if (needsDownscale && mime !== 'image/gif') {
    const scale = Math.min(
      1,
      SLIDES_MAX_IMAGE_DIMENSION / Math.max(natW, natH),
      file.size > SLIDES_DOWNSCALE_THRESHOLD_BYTES ? 0.8 : 1,
    );
    const targetW = Math.max(64, Math.round(natW * scale));
    const targetH = Math.max(64, Math.round(natH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const outputMime = mime === 'image/png' ? 'image/png' : 'image/jpeg';
      finalDataUrl = canvas.toDataURL(outputMime, 0.88);
      finalNatW = targetW;
      finalNatH = targetH;
      wasDownscaled = true;
      notice = `Large image automatically resized to ${targetW}×${targetH} for smooth offline performance.`;
    }
  }

  const fitted = fitImageBoxToSlide(finalNatW, finalNatH);
  return {
    dataUrl: finalDataUrl,
    width: fitted.width,
    height: fitted.height,
    naturalWidth: finalNatW,
    naturalHeight: finalNatH,
    wasDownscaled,
    notice,
  };
}
