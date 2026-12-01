import fs from 'node:fs';
import path from 'node:path';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {db} from '../../core/storage/db';
import {
  base64ToBytes,
  bytesToBase64,
  deleteCustomFont,
  deserializeCustomFonts,
  loadRecentSlideFonts,
  loadStoredCustomFonts,
  pushRecentFontList,
  recordRecentSlideFont,
  registerCustomFontsInDocument,
  saveCustomFont,
  serializeCustomFonts,
  type StoredCustomFont,
} from './slidesCustomFonts';
import {
  BUNDLED_SLIDE_FONTS,
  MAX_CUSTOM_FONT_BYTES,
  SLIDE_FONT_CATALOG,
  cleanSlideFontName,
  collectDeckFonts,
  detectFontFormatFromBytes,
  detectMissingDeckFonts,
  getSlideFontStatus,
  inferSlideFontCategory,
  replaceDeckFont,
  resolveSlideFontStack,
  sanitizeCustomFontName,
  validateCustomFontUpload,
} from './slidesFonts';
import {createBlankDeck, deckToPdfBytes} from './slidesPure';
import {slideToSvgString} from './slidesSvgExport';
import type {GroupElement, PresentationDeck, TextElement} from './slidesTypes';

function makeDeckWithFonts(): PresentationDeck {
  const deck = createBlankDeck('Typography Test');
  const t1: TextElement = {
    id: 'txt-1',
    type: 'text',
    x: 40,
    y: 40,
    width: 400,
    height: 100,
    rotation: 0,
    text: 'Quarterly Café Report — 2026',
    fontFamily: 'Calibri',
    fontSize: 28,
    bold: true,
    color: '#0F172A',
    paragraphs: [
      {
        runs: [
          {text: 'Quarterly ', fontFamily: 'Calibri', bold: true},
          {text: 'Café ', fontFamily: 'Cambria', italic: true},
          {text: 'Report — 2026', fontFamily: 'Obscure Proprietary Font'},
        ],
      },
    ],
  };

  const t2: TextElement = {
    id: 'txt-2',
    type: 'text',
    x: 40,
    y: 160,
    width: 400,
    height: 80,
    rotation: 0,
    text: 'const ready = true;',
    fontFamily: 'Courier New',
    fontSize: 18,
    color: '#1E293B',
  };

  const groupedChild: TextElement = {
    id: 'txt-grouped',
    type: 'text',
    x: 0,
    y: 0,
    width: 200,
    height: 50,
    rotation: 0,
    text: 'Grouped Caption',
    fontFamily: 'Obscure Proprietary Font',
    fontSize: 14,
    color: '#334155',
  };

  const grp: GroupElement = {
    id: 'grp-1',
    type: 'group',
    x: 500,
    y: 100,
    width: 200,
    height: 50,
    rotation: 0,
    children: [groupedChild],
  };

  deck.slides[0].elements = [t1, t2, grp];
  return deck;
}

describe('slidesFonts — Offline Registry & Metric-Compatible Stack Resolution', () => {
  it('exposes bundled SIL OFL fonts and curated catalog entries', () => {
    expect(BUNDLED_SLIDE_FONTS).toContain('Carlito');
    expect(BUNDLED_SLIDE_FONTS).toContain('Caladea');
    expect(BUNDLED_SLIDE_FONTS).toContain('Liberation Sans');
    expect(BUNDLED_SLIDE_FONTS).toContain('Liberation Serif');
    expect(BUNDLED_SLIDE_FONTS).toContain('Liberation Mono');
    expect(SLIDE_FONT_CATALOG.length).toBeGreaterThanOrEqual(15);
  });

  it('cleans CSS font lists and infers categories accurately', () => {
    expect(cleanSlideFontName("'Times New Roman', serif;")).toBe('Times New Roman');
    expect(cleanSlideFontName(undefined)).toBe('');
    expect(inferSlideFontCategory('Calibri')).toBe('sans');
    expect(inferSlideFontCategory('Cambria')).toBe('serif');
    expect(inferSlideFontCategory('Courier New')).toBe('mono');
    expect(inferSlideFontCategory('JetBrains Mono')).toBe('mono');
    expect(inferSlideFontCategory('Playfair Display')).toBe('serif');
    expect(inferSlideFontCategory('sans-serif')).toBe('sans');
    expect(inferSlideFontCategory('')).toBe('sans');
  });

  it('resolves metric-compatible offline stacks preserving canonical names first', () => {
    const calibriStack = resolveSlideFontStack('Calibri');
    expect(calibriStack.startsWith('Calibri, Carlito,')).toBe(true);
    expect(calibriStack).toContain('sans-serif');

    const cambriaStack = resolveSlideFontStack('Cambria');
    expect(cambriaStack.startsWith('Cambria, Caladea,')).toBe(true);
    expect(cambriaStack).toContain('serif');

    const arialStack = resolveSlideFontStack('Arial');
    expect(arialStack.startsWith("Arial, 'Liberation Sans',")).toBe(true);

    const timesStack = resolveSlideFontStack('Times New Roman');
    expect(timesStack.startsWith("'Times New Roman', 'Liberation Serif',")).toBe(true);

    const monoStack = resolveSlideFontStack('Courier New');
    expect(monoStack.startsWith("'Courier New', 'Liberation Mono',")).toBe(true);
    expect(monoStack).toContain('monospace');

    // Custom fonts stay primary without duplicate substitution
    const customStack = resolveSlideFontStack('Brand Sans', ['Brand Sans']);
    expect(customStack.startsWith("'Brand Sans',")).toBe(true);
  });

  it('classifies font status across bundled, metric-mapped, custom, and system-fallback', () => {
    expect(getSlideFontStatus('Carlito').status).toBe('bundled');
    expect(getSlideFontStatus('Calibri')).toMatchObject({
      status: 'metric-mapped',
      substitute: 'Carlito',
    });
    expect(getSlideFontStatus('My Brand Display', ['My Brand Display']).status).toBe('custom');
    expect(getSlideFontStatus('Obscure Serif Font')).toMatchObject({
      status: 'system-fallback',
      substitute: 'Liberation Serif',
    });
    expect(getSlideFontStatus('Obscure Mono')).toMatchObject({
      status: 'system-fallback',
      substitute: 'Liberation Mono',
    });
    expect(getSlideFontStatus('Unknown Display')).toMatchObject({
      status: 'system-fallback',
      substitute: 'Carlito',
    });
  });
});

describe('slidesFonts — Deck Audit, Missing Fonts & Whole-Deck Replacement', () => {
  it('collects deck fonts across elements, rich runs, and nested groups', () => {
    const deck = makeDeckWithFonts();
    const fonts = collectDeckFonts(deck);
    const names = fonts.map((f) => f.family);

    expect(names).toContain('Calibri');
    expect(names).toContain('Cambria');
    expect(names).toContain('Courier New');
    expect(names).toContain('Obscure Proprietary Font');

    const missing = detectMissingDeckFonts(deck);
    expect(missing.map((m) => m.family)).toEqual(['Obscure Proprietary Font']);

    // Once installed as a custom local font, it is no longer reported missing
    const missingWithCustom = detectMissingDeckFonts(deck, ['Obscure Proprietary Font']);
    expect(missingWithCustom).toHaveLength(0);
  });

  it('replaces fonts immutably across text elements, rich runs, and grouped children', () => {
    const deck = makeDeckWithFonts();
    const {slides: nextSlides, updatedCount} = replaceDeckFont(
      deck.slides,
      'obscure proprietary font',
      'Carlito',
    );

    // 1 run inside txt-1 + 1 grouped TextElement inside grp-1
    expect(updatedCount).toBe(2);
    expect(nextSlides).not.toBe(deck.slides);

    const updatedT1 = nextSlides[0].elements[0] as TextElement;
    expect(updatedT1.paragraphs?.[0].runs[2].fontFamily).toBe('Carlito');

    const updatedGrp = nextSlides[0].elements[2] as GroupElement;
    expect((updatedGrp.children[0] as TextElement).fontFamily).toBe('Carlito');

    // Original deck stays untouched
    const origT1 = deck.slides[0].elements[0] as TextElement;
    expect(origT1.paragraphs?.[0].runs[2].fontFamily).toBe('Obscure Proprietary Font');

    // No-op when replacing identical font or missing font
    expect(replaceDeckFont(nextSlides, 'Carlito', 'Carlito').updatedCount).toBe(0);
    expect(replaceDeckFont(nextSlides, 'Nonexistent', 'Arial').updatedCount).toBe(0);
  });
});

describe('slidesFonts — Custom Font Magic-Byte Validation & Sanitization', () => {
  it('detects TTF, Apple TTF, OTF, and WOFF2 magic headers and rejects invalid bytes', () => {
    const ttf = new Uint8Array([0x00, 0x01, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0, 0]);
    const appleTtf = new Uint8Array([0x74, 0x72, 0x75, 0x65, 0, 0, 0, 0, 0, 0, 0, 0]);
    const otf = new Uint8Array([0x4f, 0x54, 0x54, 0x4f, 0, 0, 0, 0, 0, 0, 0, 0]);
    const woff2 = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0, 0, 0, 0, 0, 0, 0, 0]);
    const junk = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]);

    expect(detectFontFormatFromBytes(ttf)).toBe('ttf');
    expect(detectFontFormatFromBytes(appleTtf)).toBe('ttf');
    expect(detectFontFormatFromBytes(otf)).toBe('otf');
    expect(detectFontFormatFromBytes(woff2)).toBe('woff2');
    expect(detectFontFormatFromBytes(junk)).toBeNull();
    expect(detectFontFormatFromBytes(new Uint8Array([0x00, 0x01]))).toBeNull();
  });

  it('sanitizes custom font names cleanly', () => {
    expect(sanitizeCustomFontName('C:\\fonts\\My_Brand-Bold.woff2')).toBe('My Brand Bold');
    expect(sanitizeCustomFontName(`Bad"Name';<script>{}`)).toBe('BadNamescript');
    expect(sanitizeCustomFontName(`${'A'.repeat(100)}.ttf`).length).toBe(64);
  });

  it('validates custom font uploads against empty, oversized, malformed, and reserved inputs', () => {
    const validOtf = new Uint8Array([0x4f, 0x54, 0x54, 0x4f, 1, 2, 3, 4, 5, 6, 7, 8]);
    const okRes = validateCustomFontUpload('Acme_Display.otf', validOtf);
    expect(okRes).toEqual({
      ok: true,
      format: 'otf',
      family: 'Acme Display',
      sizeBytes: 12,
    });

    const overrideRes = validateCustomFontUpload('f.otf', validOtf, 'Custom Brand');
    expect(overrideRes.ok && overrideRes.family).toBe('Custom Brand');

    expect(validateCustomFontUpload('empty.ttf', new Uint8Array()).ok).toBe(false);
    expect(
      validateCustomFontUpload('huge.ttf', new Uint8Array(MAX_CUSTOM_FONT_BYTES + 1)).ok,
    ).toBe(false);
    expect(
      validateCustomFontUpload('image.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0])).ok,
    ).toBe(false);
    expect(validateCustomFontUpload('serif.otf', validOtf).ok).toBe(false);
    expect(validateCustomFontUpload(';;;.otf', validOtf).ok).toBe(false);
  });
});

describe('slidesCustomFonts — Serialization, IndexedDB Persistence & FontFace Registry', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('round-trips custom font records through JSON/base64 serialization', () => {
    const sampleBytes = new Uint8Array([0x00, 0x01, 0x00, 0x00, 10, 20, 30, 40, 50, 60, 70, 80]);
    const b64 = bytesToBase64(sampleBytes);
    expect(Array.from(base64ToBytes(b64))).toEqual(Array.from(sampleBytes));

    const records: StoredCustomFont[] = [
      {
        id: 'cf-1',
        family: 'Acme Sans',
        format: 'ttf',
        bytes: sampleBytes,
        sizeBytes: sampleBytes.byteLength,
        addedAt: 1700000000000,
      },
    ];
    const serialized = serializeCustomFonts(records);
    const restored = deserializeCustomFonts(serialized);
    expect(restored).toHaveLength(1);
    expect(restored[0].family).toBe('Acme Sans');
    expect(restored[0].format).toBe('ttf');
    expect(Array.from(restored[0].bytes)).toEqual(Array.from(sampleBytes));

    expect(deserializeCustomFonts('not-valid-json')).toEqual([]);
    expect(deserializeCustomFonts('{"not":"array"}')).toEqual([]);
    expect(deserializeCustomFonts('[{"bad":true}]')).toEqual([]);
    expect(deserializeCustomFonts(null)).toEqual([]);
  });

  it('deduplicates and caps recent fonts list at 8 items', () => {
    let list: string[] = [];
    for (const fam of [
      'Calibri',
      'Arial',
      'Cambria',
      'Georgia',
      'Verdana',
      'Carlito',
      'Caladea',
      'Liberation Sans',
      'Liberation Mono',
      'calibri',
    ]) {
      list = pushRecentFontList(list, fam);
    }
    expect(list.length).toBe(8);
    expect(list[0]).toBe('calibri');
    expect(list.filter((f) => f.toLowerCase() === 'calibri').length).toBe(1);
    expect(pushRecentFontList(list, '')).toEqual(list);
  });

  it('saves, loads, registers via FontFace, deletes custom fonts, and tracks recent fonts', async () => {
    const kv = new Map<string, {key: string; value: string | boolean | number}>();
    vi.spyOn(db.settings, 'get').mockImplementation((async (key: string) =>
      kv.get(key)) as typeof db.settings.get);
    vi.spyOn(db.settings, 'put').mockImplementation((async (entry: {key: string; value: string | boolean | number}) => {
      kv.set(entry.key, entry);
      return entry.key;
    }) as typeof db.settings.put);

    const addedFaces = new Set<unknown>();
    class MockFontFace {
      family: string;
      constructor(family: string, _source: ArrayBuffer) {
        this.family = family;
      }
      async load() {
        return this;
      }
    }
    vi.stubGlobal('FontFace', MockFontFace);
    vi.stubGlobal('document', {
      fonts: {
        add: (f: unknown) => addedFaces.add(f),
        delete: (f: unknown) => addedFaces.delete(f),
      },
    });

    const invalidRes = await saveCustomFont('bad.png', new Uint8Array([1, 2, 3]));
    expect(invalidRes.ok).toBe(false);

    const validTtf = new Uint8Array([0x00, 0x01, 0x00, 0x00, 1, 2, 3, 4, 5, 6, 7, 8]);
    const saved = await saveCustomFont('Studio_Heading.ttf', validTtf);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.font.family).toBe('Studio Heading');
    expect(addedFaces.size).toBe(1);

    const loaded = await loadStoredCustomFonts();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].family).toBe('Studio Heading');

    // Re-registering already registered font is idempotent
    await registerCustomFontsInDocument(loaded);
    expect(addedFaces.size).toBe(1);

    // Deleting removes from IndexedDB and unregisters from document.fonts
    const afterDelete = await deleteCustomFont(saved.font.id);
    expect(afterDelete).toHaveLength(0);
    expect(addedFaces.size).toBe(0);

    // Recent font tracking
    expect(await loadRecentSlideFonts()).toEqual([]);
    const r1 = await recordRecentSlideFont('Calibri');
    expect(r1).toEqual(['Calibri']);
    const r2 = await recordRecentSlideFont('Cambria');
    expect(r2).toEqual(['Cambria', 'Calibri']);
    expect(await loadRecentSlideFonts()).toEqual(['Cambria', 'Calibri']);
  });
});

describe('Stage 3 PDF & SVG Export Font Embedding Parity', () => {
  it('embeds bundled SIL OFL TrueType fonts and custom TTF fonts in deckToPdfBytes', async () => {
    const deck = makeDeckWithFonts();
    const ttfPath = path.resolve(process.cwd(), 'public', 'fonts', 'carlito-400-normal.ttf');
    const rawTtf = new Uint8Array(fs.readFileSync(ttfPath));

    // Assign custom font to one run to exercise custom TTF embedding path
    const t1 = deck.slides[0].elements[0] as TextElement;
    t1.paragraphs![0].runs[2].fontFamily = 'Brand Custom Sans';

    const pdfBytes = await deckToPdfBytes(deck, {
      customFonts: [{family: 'Brand Custom Sans', format: 'ttf', bytes: rawTtf}],
    });

    expect(pdfBytes.byteLength).toBeGreaterThan(2000);
    const header = new TextDecoder('latin1').decode(pdfBytes.subarray(0, 8));
    expect(header.startsWith('%PDF-')).toBe(true);

    // Verify embedded TrueType font descriptors are present inside PDF object graph
    const {PDFDocument, PDFDict, PDFName} = await import('pdf-lib');
    const parsedPdf = await PDFDocument.load(pdfBytes);
    let hasFontDescriptor = false;
    let hasEmbeddedTrueType = false;
    for (const [, obj] of parsedPdf.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFDict) {
        if (obj.has(PDFName.of('FontDescriptor'))) hasFontDescriptor = true;
        if (obj.has(PDFName.of('FontFile2'))) hasEmbeddedTrueType = true;
      }
    }
    expect(hasFontDescriptor).toBe(true);
    expect(hasEmbeddedTrueType).toBe(true);
  });

  it('emits metric-compatible offline font stacks in exported SVG', () => {
    const deck = makeDeckWithFonts();
    const svg = slideToSvgString(deck.slides[0], 0, 1, deck);
    expect(svg).toContain('Calibri, Carlito');
    expect(svg).toContain('Cambria, Caladea');
    expect(svg).toContain('Liberation Mono');
  });
});

