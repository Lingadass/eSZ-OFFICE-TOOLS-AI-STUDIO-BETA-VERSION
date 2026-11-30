import {describe, expect, it} from 'vitest';
import {
  flattenSlideElementsForExport,
  hashAssetDataUrl,
  migrateDeck,
  registerDeckAsset,
  resolveImageSrc,
  sanitizePastedText,
  sanitizeSlideElementLink,
  sanitizeSlideLinkUrl,
} from './slidesMigrate';
import {createBlankDeck, deckToPdfBytes, deckToPptxBytes} from './slidesPure';
import {CURRENT_SLIDES_SCHEMA_VERSION, type GroupElement, type ImageElement} from './slidesTypes';

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

describe('slidesMigrate (S0.1)', () => {
  it('migrates legacy v1 PersistedSlidesMeta without data loss and sets schemaVersion 2', () => {
    const legacy = {
      version: 1,
      deck: {
        title: 'Legacy Pitch',
        themeId: 'executive-slate',
        aspectRatio: '16:9',
        master: {footerText: 'Acme', showSlideNumbers: true, showAccentBar: false},
        activeSlideId: 's1',
        slides: [
          {
            id: 's1',
            layout: 'title',
            background: '#FFFFFF',
            transition: 'fade',
            notes: 'Speaker note',
            elements: [
              {
                id: 't1',
                type: 'text',
                x: 60,
                y: 80,
                width: 600,
                height: 100,
                rotation: 0,
                text: 'Welcome',
                fontFamily: 'DM Sans',
                fontSize: 42,
                color: '#0F172A',
              },
              {
                id: 'img1',
                type: 'image',
                x: 100,
                y: 220,
                width: 300,
                height: 200,
                rotation: 0,
                src: TINY_PNG,
                alt: 'Tiny pixel',
              },
            ],
          },
        ],
      },
    };

    const res = migrateDeck(legacy);
    expect(res.recoveredFromError).toBe(false);
    expect(res.migratedFromVersion).toBe(1);
    expect(res.deck.schemaVersion).toBe(CURRENT_SLIDES_SCHEMA_VERSION);
    expect(res.deck.title).toBe('Legacy Pitch');
    expect(res.deck.slides).toHaveLength(1);
    expect(res.deck.slides[0].elements).toHaveLength(2);
    expect(res.deck.slides[0].elements[0].zIndex).toBe(0);
    expect(res.deck.slides[0].elements[1].zIndex).toBe(1);

    const img = res.deck.slides[0].elements[1] as ImageElement;
    expect(img.assetId).toBeTruthy();
    expect(img.src).toBe('');
    expect(resolveImageSrc(img, res.deck.assets)).toBe(TINY_PNG);
  });

  it('is strictly idempotent when called repeatedly', () => {
    const base = createBlankDeck('Idempotence Deck');
    const first = migrateDeck(base);
    const second = migrateDeck(first.deck);
    expect(second.recoveredFromError).toBe(false);
    expect(second.deck).toEqual(first.deck);
  });

  it('recovers gracefully without throwing on null, primitives, or corrupt slides', () => {
    for (const bad of [null, undefined, 'corrupt', 42, {}, {slides: []}]) {
      const res = migrateDeck(bad, 'Fallback Deck');
      expect(res.recoveredFromError).toBe(true);
      expect(res.warning).toBeTruthy();
      expect(res.deck.slides.length).toBeGreaterThanOrEqual(1);
      expect(res.deck.activeSlideId).toBe(res.deck.slides[0].id);
      expect(res.deck.schemaVersion).toBe(CURRENT_SLIDES_SCHEMA_VERSION);
    }
  });

  it('sanitizes element links strictly to http, https, and mailto allowlist', () => {
    expect(sanitizeSlideLinkUrl('https://example.com/path?a=1')).toBe('https://example.com/path?a=1');
    expect(sanitizeSlideLinkUrl('http://localhost:3000')).toBe('http://localhost:3000/');
    expect(sanitizeSlideLinkUrl('mailto:team@example.com')).toBe('mailto:team@example.com');
    expect(sanitizeSlideLinkUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeSlideLinkUrl('JAVASCRIPT:\u0000alert(1)')).toBeNull();
    expect(sanitizeSlideLinkUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(sanitizeSlideLinkUrl('vbscript:msgbox(1)')).toBeNull();
    expect(sanitizeSlideLinkUrl('file:///etc/passwd')).toBeNull();
    expect(sanitizeSlideLinkUrl('//evil.example.com')).toBeNull();

    expect(sanitizeSlideElementLink({type: 'url', value: 'javascript:alert(1)'})).toBeUndefined();
    expect(sanitizeSlideElementLink({type: 'url', value: 'https://example.org'})).toEqual({
      type: 'url',
      value: 'https://example.org/',
    });
    expect(sanitizeSlideElementLink({type: 'slide', value: 'slide_2'})).toEqual({
      type: 'slide',
      value: 'slide_2',
    });
  });

  it('sanitizes pasted text while preserving Unicode and Tamil text', () => {
    const raw = 'வணக்கம்\u0000 <script>alert(1)</script>Hello\r\nWorld\u0007!';
    const cleaned = sanitizePastedText(raw);
    expect(cleaned).toContain('வணக்கம்');
    expect(cleaned).toContain('Hello\nWorld!');
    expect(cleaned).not.toContain('<script>');
    expect(cleaned).not.toContain('\u0000');
  });

  it('deduplicates identical image assets via content hash', () => {
    const h1 = hashAssetDataUrl(TINY_PNG);
    const r1 = registerDeckAsset({}, TINY_PNG);
    const r2 = registerDeckAsset(r1.assets, TINY_PNG);
    expect(r1.assetId).toBe(h1);
    expect(r2.assetId).toBe(h1);
    expect(Object.keys(r2.assets)).toHaveLength(1);
  });

  it('flattens GroupElement children and respects hidden flags during export', async () => {
    const group: GroupElement = {
      id: 'grp_1',
      type: 'group',
      x: 100,
      y: 100,
      width: 200,
      height: 100,
      rotation: 0,
      children: [
        {
          id: 'child_t1',
          type: 'text',
          x: 10,
          y: 20,
          width: 150,
          height: 40,
          rotation: 0,
          text: 'Grouped Text',
          fontFamily: 'DM Sans',
          fontSize: 18,
          color: '#0F172A',
        },
        {
          id: 'child_hidden',
          type: 'text',
          x: 10,
          y: 60,
          width: 150,
          height: 30,
          rotation: 0,
          hidden: true,
          text: 'Hidden Child',
          fontFamily: 'DM Sans',
          fontSize: 14,
          color: '#0F172A',
        },
      ],
    };

    const flatVisible = flattenSlideElementsForExport([group], {includeHidden: false});
    expect(flatVisible).toHaveLength(1);
    expect(flatVisible[0].x).toBe(110);
    expect(flatVisible[0].y).toBe(120);

    const flatAll = flattenSlideElementsForExport([group], {includeHidden: true});
    expect(flatAll).toHaveLength(2);

    const deck = createBlankDeck('Group Export');
    deck.slides[0].elements.push(group);
    const migrated = migrateDeck(deck).deck;
    const pptxBytes = await deckToPptxBytes(migrated);
    expect(pptxBytes.byteLength).toBeGreaterThan(1000);
    expect(pptxBytes[0]).toBe(0x50); // 'P'
    expect(pptxBytes[1]).toBe(0x4b); // 'K'

    const pdfBytes = await deckToPdfBytes(migrated);
    expect(pdfBytes.byteLength).toBeGreaterThan(500);
    expect(new TextDecoder().decode(pdfBytes.subarray(0, 5))).toBe('%PDF-');
  });

  it('prunes orphaned assets and invalid sectionIds during migration', () => {
    const deck = createBlankDeck('Prune Test');
    const raw = {
      ...deck,
      assets: {orphan_asset: TINY_PNG},
      sections: [{id: 'sec_1', name: 'Intro'}],
      slides: [
        {
          ...deck.slides[0],
          sectionId: 'missing_sec',
          guides: [
            {id: 'g1', orientation: 'vertical', position: 480},
            {id: 'g2', orientation: 'invalid', position: 100},
          ],
        },
      ],
    };
    const res = migrateDeck(raw);
    expect(res.deck.assets).toEqual({});
    expect(res.deck.slides[0].sectionId).toBeUndefined();
    expect(res.deck.slides[0].guides).toHaveLength(1);
    expect(res.deck.sections).toHaveLength(1);
  });
});
