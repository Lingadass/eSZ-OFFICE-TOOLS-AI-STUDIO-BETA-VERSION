import * as pdfjsLib from 'pdfjs-dist';
import {PDFDocument} from 'pdf-lib';
import {yieldToMainThread} from '../../core/workers/workerPool';
import {ensurePdfJsWorker} from './pdfEngine';
import {releaseCanvas, throwIfSignalAborted} from './pdfPhase04Shared';
import {textToPdfBytes} from './pdfPure';

export async function imagesToPdfBytes(
  imageFiles: File[],
  signal?: AbortSignal,
): Promise<Uint8Array> {
  throwIfSignalAborted(signal, 'Images to PDF conversion');
  const doc = await PDFDocument.create();
  doc.setCreator('eSZ OFFICE');

  for (let i = 0; i < imageFiles.length; i++) {
    throwIfSignalAborted(signal, 'Images to PDF conversion');
    const file = imageFiles[i];
    const buffer = await file.arrayBuffer();
    const isPng = file.type === 'image/png' || file.name.toLowerCase().endsWith('.png');
    const isJpg =
      file.type === 'image/jpeg' ||
      file.name.toLowerCase().endsWith('.jpg') ||
      file.name.toLowerCase().endsWith('.jpeg');

    let embedded;
    if (isPng) {
      embedded = await doc.embedPng(buffer);
    } else if (isJpg) {
      embedded = await doc.embedJpg(buffer);
    } else {
      // Convert WebP/BMP/GIF to PNG via canvas
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      try {
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(bitmap, 0, 0);
        const pngBlob = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Image conversion failed'))),
            'image/png',
          ),
        );
        embedded = await doc.embedPng(await pngBlob.arrayBuffer());
      } finally {
        bitmap.close();
        releaseCanvas(canvas);
      }
    }

    const page = doc.addPage([embedded.width, embedded.height]);
    page.drawImage(embedded, {
      x: 0,
      y: 0,
      width: embedded.width,
      height: embedded.height,
    });
    if (i < imageFiles.length - 1) await yieldToMainThread();
  }

  return doc.save();
}

export async function pdfToImagesZip(
  pdfBytes: Uint8Array,
  format: 'png' | 'jpeg' = 'png',
  scale = 2,
  onProgress?: (page: number, total: number) => void,
  signal?: AbortSignal,
): Promise<{zipBlob: Blob; pageCount: number}> {
  throwIfSignalAborted(signal, 'PDF to Images export');
  ensurePdfJsWorker();
  const [{default: JSZip}, loadingTask] = await Promise.all([
    import('jszip'),
    Promise.resolve(pdfjsLib.getDocument({data: new Uint8Array(pdfBytes)})),
  ]);
  const doc = await loadingTask.promise;
  const zip = new JSZip();

  try {
    const total = doc.numPages;
    for (let p = 1; p <= total; p++) {
      throwIfSignalAborted(signal, 'PDF to Images export');
      onProgress?.(p, total);
      const page = await doc.getPage(p);
      let canvas: HTMLCanvasElement | null = null;
      try {
        const viewport = page.getViewport({scale});
        canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;

        if (format === 'jpeg') {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }

        await page.render({canvasContext: ctx, viewport, canvas}).promise;
        throwIfSignalAborted(signal, 'PDF to Images export');

        const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
        const blob = await new Promise<Blob | null>((res) =>
          canvas?.toBlob((b) => res(b), mime, 0.92),
        );
        if (blob) {
          const ext = format === 'jpeg' ? 'jpg' : 'png';
          const pad = String(p).padStart(3, '0');
          zip.file(`page-${pad}.${ext}`, await blob.arrayBuffer());
        }
      } finally {
        releaseCanvas(canvas);
        page.cleanup();
      }
      if (p < total) await yieldToMainThread();
    }

    throwIfSignalAborted(signal, 'PDF to Images export');
    const zipBlob = await zip.generateAsync({type: 'blob'});
    return {zipBlob, pageCount: total};
  } finally {
    await loadingTask.destroy();
  }
}

function extractXmlTagTexts(xmlStr: string, tagName: string): string[] {
  if (typeof DOMParser !== 'undefined') {
    const xmlDoc = new DOMParser().parseFromString(xmlStr, 'application/xml');
    return Array.from(xmlDoc.getElementsByTagName(tagName))
      .map((el) => el.textContent ?? '')
      .filter((s) => s.trim().length > 0);
  }
  // Pure fallback for non-DOM environments (Node/Vitest)
  const escapedTag = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`<${escapedTag}[^>]*>([\\s\\S]*?)</${escapedTag}>`, 'g');
  const out: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(xmlStr)) !== null) {
    const decoded = match[1]
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
    if (decoded.trim().length > 0) out.push(decoded);
  }
  return out;
}

function extractDocxParagraphs(xmlStr: string): string[] {
  if (typeof DOMParser !== 'undefined') {
    const xmlDoc = new DOMParser().parseFromString(xmlStr, 'application/xml');
    const paragraphs = Array.from(xmlDoc.getElementsByTagName('w:p'));
    return paragraphs
      .map((p) =>
        Array.from(p.getElementsByTagName('w:t'))
          .map((t) => t.textContent ?? '')
          .join(''),
      )
      .filter((line) => line.trim().length > 0);
  }
  const out: string[] = [];
  const pRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
  let match: RegExpExecArray | null;
  while ((match = pRe.exec(xmlStr)) !== null) {
    const joined = extractXmlTagTexts(match[1], 'w:t').join('');
    if (joined.trim().length > 0) out.push(joined);
  }
  return out;
}

/**
 * Best-effort client-side conversion for .txt, .md, .docx, and .pptx to PDF.
 */
export async function officeFileToPdfBestEffort(file: File): Promise<Uint8Array> {
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.csv')) {
    const text = await file.text();
    return textToPdfBytes(text, file.name);
  }

  if (lower.endsWith('.docx')) {
    const {default: JSZip} = await import('jszip');
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const xmlStr = await zip.file('word/document.xml')?.async('string');
    if (!xmlStr) {
      throw new Error('Could not read word/document.xml from .docx archive.');
    }
    const lines = extractDocxParagraphs(xmlStr);
    return textToPdfBytes(
      lines.join('\n\n') || '(Empty DOCX document)',
      file.name.replace(/\.docx$/i, ''),
    );
  }

  if (lower.endsWith('.pptx')) {
    const {default: JSZip} = await import('jszip');
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const slidePaths = Object.keys(zip.files)
      .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
      .sort((a, b) => {
        const na = Number.parseInt(a.match(/slide(\d+)\.xml/i)?.[1] ?? '0', 10);
        const nb = Number.parseInt(b.match(/slide(\d+)\.xml/i)?.[1] ?? '0', 10);
        return na - nb;
      });
    const sections: string[] = [];
    for (let i = 0; i < slidePaths.length; i++) {
      const xmlStr = await zip.file(slidePaths[i])?.async('string');
      if (!xmlStr) continue;
      const texts = extractXmlTagTexts(xmlStr, 'a:t');
      sections.push(`--- Slide ${i + 1} ---\n${texts.join('\n')}`);
    }
    return textToPdfBytes(
      sections.join('\n\n') || '(Empty PPTX presentation)',
      file.name.replace(/\.pptx$/i, ''),
    );
  }

  throw new Error('Supported conversion inputs: PNG, JPG, WebP, TXT, MD, CSV, DOCX, PPTX.');
}
