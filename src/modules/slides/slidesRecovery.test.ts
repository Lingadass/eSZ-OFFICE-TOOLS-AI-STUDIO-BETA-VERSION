import {describe, expect, it} from 'vitest';
import {
  clearSlidesRecoveryDraft,
  getSlidesRecoveryKey,
  getSlidesTempMetaKey,
  readSlidesRecoveryDraft,
  saveSlidesAtomically,
  writeSlidesRecoveryDraft,
  type SlidesStorageAdapter,
} from './slidesRecovery';
import {createBlankDeck} from './slidesPure';
import type {PersistedSlidesMeta} from './slidesTypes';

function createMemoryAdapter(): {
  adapter: SlidesStorageAdapter;
  recovery: Map<string, {title: string; contentText: string; savedAt: number; dirty: boolean}>;
  meta: Map<string, PersistedSlidesMeta>;
} {
  const recovery = new Map<
    string,
    {title: string; contentText: string; savedAt: number; dirty: boolean}
  >();
  const meta = new Map<string, PersistedSlidesMeta>();

  const adapter: SlidesStorageAdapter = {
    async putRecovery(key, title, contentText, savedAt) {
      recovery.set(key, {title, contentText, savedAt, dirty: true});
    },
    async getRecovery(key) {
      return recovery.get(key);
    },
    async deleteRecovery(key) {
      recovery.delete(key);
    },
    async saveMeta(key, value) {
      // Simulate real JSON persistence round-trip
      meta.set(key, JSON.parse(JSON.stringify(value)) as PersistedSlidesMeta);
    },
    async getMeta(key) {
      return meta.get(key) ?? null;
    },
    async deleteMeta(key) {
      meta.delete(key);
    },
  };

  return {adapter, recovery, meta};
}

describe('slidesRecovery & atomic save (S0.2)', () => {
  it('writes, reads, and clears IndexedDB recovery drafts cleanly', async () => {
    const {adapter, recovery} = createMemoryAdapter();
    const deck = createBlankDeck('Draft Deck');
    const fileId = 'slides-1';

    await writeSlidesRecoveryDraft(fileId, 'Draft Deck.pptx', deck, adapter);
    expect(recovery.has(getSlidesRecoveryKey(fileId))).toBe(true);

    const restored = await readSlidesRecoveryDraft(fileId, adapter);
    expect(restored).not.toBeNull();
    expect(restored!.deck.title).toBe('Draft Deck');
    expect(restored!.deck.slides).toHaveLength(deck.slides.length);

    await clearSlidesRecoveryDraft(fileId, adapter);
    expect(await readSlidesRecoveryDraft(fileId, adapter)).toBeNull();
  });

  it('verifies temp write + PPTX zip signature, commits final meta/blob, and clears recovery only after success', async () => {
    const {adapter, recovery, meta} = createMemoryAdapter();
    const deck = createBlankDeck('Atomic Save Deck');
    const fileId = 'slides-atomic-ok';

    await writeSlidesRecoveryDraft(fileId, 'Atomic Save Deck.pptx', deck, adapter);
    let committedBytes: Uint8Array | null = null;

    const result = await saveSlidesAtomically({
      fileId,
      deck,
      adapter,
      writePptxBlob: async (bytes) => {
        // Recovery draft MUST still exist until blob commit finishes
        expect(recovery.has(getSlidesRecoveryKey(fileId))).toBe(true);
        committedBytes = bytes;
      },
    });

    expect(committedBytes).not.toBeNull();
    expect(result.bytes[0]).toBe(0x50); // 'P'
    expect(result.bytes[1]).toBe(0x4b); // 'K'
    expect(meta.has(fileId)).toBe(true);
    expect(meta.has(getSlidesTempMetaKey(fileId))).toBe(false);
    expect(recovery.has(getSlidesRecoveryKey(fileId))).toBe(false);
  });

  it('preserves recovery draft when blob save fails so edits are never lost', async () => {
    const {adapter, recovery, meta} = createMemoryAdapter();
    const deck = createBlankDeck('Failed Save Deck');
    const fileId = 'slides-atomic-fail';

    await writeSlidesRecoveryDraft(fileId, 'Failed Save Deck.pptx', deck, adapter);

    await expect(
      saveSlidesAtomically({
        fileId,
        deck,
        adapter,
        writePptxBlob: async () => {
          throw new Error('QuotaExceededError: disk full');
        },
      }),
    ).rejects.toThrow('QuotaExceededError');

    // Recovery draft MUST remain intact!
    expect(recovery.has(getSlidesRecoveryKey(fileId))).toBe(true);
    const restored = await readSlidesRecoveryDraft(fileId, adapter);
    expect(restored?.deck.title).toBe('Failed Save Deck');
    expect(meta.has(getSlidesTempMetaKey(fileId))).toBe(true);
  });
});
