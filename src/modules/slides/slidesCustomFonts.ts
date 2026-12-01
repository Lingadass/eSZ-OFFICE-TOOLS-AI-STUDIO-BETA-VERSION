import {db} from '../../core/storage/db';
import {
  cleanSlideFontName,
  validateCustomFontUpload,
  type CustomFontFormat,
} from './slidesFonts';

export const SLIDES_CUSTOM_FONTS_KEY = 'slides_custom_fonts_v1';
export const SLIDES_RECENT_FONTS_KEY = 'slides_recent_fonts_v1';
const MAX_RECENT_FONTS = 8;

export interface StoredCustomFont {
  id: string;
  family: string;
  format: CustomFontFormat;
  bytes: Uint8Array;
  sizeBytes: number;
  addedAt: number;
}

interface SerializedCustomFont {
  id: string;
  family: string;
  format: CustomFontFormat;
  base64: string;
  sizeBytes: number;
  addedAt: number;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  const chunkSize = 0x4000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(base64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function serializeCustomFonts(fonts: StoredCustomFont[]): string {
  const payload: SerializedCustomFont[] = fonts.map((f) => ({
    id: f.id,
    family: f.family,
    format: f.format,
    base64: bytesToBase64(f.bytes),
    sizeBytes: f.sizeBytes,
    addedAt: f.addedAt,
  }));
  return JSON.stringify(payload);
}

export function deserializeCustomFonts(raw: unknown): StoredCustomFont[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: StoredCustomFont[] = [];
    for (const item of parsed) {
      if (
        !item ||
        typeof item !== 'object' ||
        typeof item.id !== 'string' ||
        typeof item.family !== 'string' ||
        typeof item.base64 !== 'string' ||
        (item.format !== 'ttf' && item.format !== 'otf' && item.format !== 'woff2')
      ) {
        continue;
      }
      const bytes = base64ToBytes(item.base64);
      if (bytes.byteLength === 0) continue;
      out.push({
        id: item.id,
        family: item.family,
        format: item.format,
        bytes,
        sizeBytes: typeof item.sizeBytes === 'number' ? item.sizeBytes : bytes.byteLength,
        addedAt: typeof item.addedAt === 'number' ? item.addedAt : Date.now(),
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function pushRecentFontList(current: readonly string[], family: string): string[] {
  const clean = cleanSlideFontName(family);
  if (!clean) return [...current];
  const lower = clean.toLowerCase();
  const deduped = current.filter((f) => cleanSlideFontName(f).toLowerCase() !== lower);
  return [clean, ...deduped].slice(0, MAX_RECENT_FONTS);
}

const registeredFaces = new Map<string, FontFace>();

/**
 * Loads all locally uploaded custom fonts from IndexedDB (Dexie settings store).
 */
export async function loadStoredCustomFonts(): Promise<StoredCustomFont[]> {
  try {
    const entry = await db.settings.get(SLIDES_CUSTOM_FONTS_KEY);
    return deserializeCustomFonts(entry?.value);
  } catch {
    return [];
  }
}

/**
 * Registers stored custom fonts into the browser's document.fonts registry (offline, local-only).
 */
export async function registerCustomFontsInDocument(fonts: StoredCustomFont[]): Promise<void> {
  if (typeof document === 'undefined' || typeof FontFace === 'undefined' || !document.fonts) {
    return;
  }
  const activeIds = new Set(fonts.map((f) => f.id));

  // Unregister removed custom fonts
  for (const [id, face] of registeredFaces.entries()) {
    if (!activeIds.has(id)) {
      try {
        document.fonts.delete(face);
      } catch {
        // Ignore font removal errors
      }
      registeredFaces.delete(id);
    }
  }

  for (const font of fonts) {
    if (registeredFaces.has(font.id)) continue;
    try {
      const bufferCopy = font.bytes.slice().buffer;
      const face = new FontFace(font.family, bufferCopy);
      await face.load();
      document.fonts.add(face);
      registeredFaces.set(font.id, face);
    } catch {
      // Skip malformed runtime font gracefully without breaking the editor
    }
  }
}

export type SaveCustomFontResult =
  | {ok: true; font: StoredCustomFont; allFonts: StoredCustomFont[]}
  | {ok: false; error: string};

/**
 * Validates and persists a locally uploaded .ttf / .otf / .woff2 font into IndexedDB
 * and immediately registers it in document.fonts. Never makes any network request.
 */
export async function saveCustomFont(
  fileName: string,
  bytes: Uint8Array,
  familyOverride?: string,
): Promise<SaveCustomFontResult> {
  const validation = validateCustomFontUpload(fileName, bytes, familyOverride);
  if (!validation.ok) {
    return {ok: false, error: validation.error};
  }

  const existing = await loadStoredCustomFonts();
  const lowerFamily = validation.family.toLowerCase();
  const filtered = existing.filter((f) => f.family.toLowerCase() !== lowerFamily);

  const font: StoredCustomFont = {
    id: `cfont-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    family: validation.family,
    format: validation.format,
    bytes: bytes.slice(),
    sizeBytes: validation.sizeBytes,
    addedAt: Date.now(),
  };

  const nextFonts = [font, ...filtered];
  await db.settings.put({
    key: SLIDES_CUSTOM_FONTS_KEY,
    value: serializeCustomFonts(nextFonts),
  });
  await registerCustomFontsInDocument(nextFonts);

  return {ok: true, font, allFonts: nextFonts};
}

/**
 * Deletes a locally stored custom font from IndexedDB and unregisters it from document.fonts.
 */
export async function deleteCustomFont(id: string): Promise<StoredCustomFont[]> {
  const existing = await loadStoredCustomFonts();
  const nextFonts = existing.filter((f) => f.id !== id);
  await db.settings.put({
    key: SLIDES_CUSTOM_FONTS_KEY,
    value: serializeCustomFonts(nextFonts),
  });
  await registerCustomFontsInDocument(nextFonts);
  return nextFonts;
}

export async function loadRecentSlideFonts(): Promise<string[]> {
  try {
    const entry = await db.settings.get(SLIDES_RECENT_FONTS_KEY);
    if (typeof entry?.value !== 'string') return [];
    const parsed = JSON.parse(entry.value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      .slice(0, MAX_RECENT_FONTS);
  } catch {
    return [];
  }
}

export async function recordRecentSlideFont(family: string): Promise<string[]> {
  const current = await loadRecentSlideFonts();
  const next = pushRecentFontList(current, family);
  try {
    await db.settings.put({
      key: SLIDES_RECENT_FONTS_KEY,
      value: JSON.stringify(next),
    });
  } catch {
    // Non-fatal persistence failure
  }
  return next;
}
