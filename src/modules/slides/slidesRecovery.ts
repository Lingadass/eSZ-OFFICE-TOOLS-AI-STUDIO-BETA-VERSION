import {db} from '../../core/storage/db';
import {getDocMeta, saveDocMeta} from '../../core/storage/fileRepository';
import {migrateDeck} from './slidesMigrate';
import {buildPersistedSlidesMeta, deckToPptxBytes} from './slidesPure';
import type {PersistedSlidesMeta, PresentationDeck} from './slidesTypes';

export interface SlidesRecoveryDraft {
  fileId: string;
  title: string;
  savedAt: number;
  deck: PresentationDeck;
}

export interface SlidesStorageAdapter {
  putRecovery: (key: string, title: string, contentText: string, savedAt: number) => Promise<void>;
  getRecovery: (
    key: string,
  ) => Promise<{title: string; contentText: string; savedAt: number; dirty: boolean} | undefined>;
  deleteRecovery: (key: string) => Promise<void>;
  saveMeta: (key: string, meta: PersistedSlidesMeta) => Promise<void>;
  getMeta: (key: string) => Promise<PersistedSlidesMeta | null>;
  deleteMeta: (key: string) => Promise<void>;
}

export function getSlidesRecoveryKey(fileId: string): string {
  return `slides:${fileId}`;
}

export function getSlidesTempMetaKey(fileId: string): string {
  return `__slides_tmp_${fileId}`;
}

const defaultAdapter: SlidesStorageAdapter = {
  async putRecovery(key, title, contentText, savedAt) {
    await db.recoverySnapshots.put({
      fileId: key,
      title,
      contentText,
      savedAt,
      dirty: true,
    });
  },
  async getRecovery(key) {
    return db.recoverySnapshots.get(key);
  },
  async deleteRecovery(key) {
    await db.recoverySnapshots.delete(key);
  },
  async saveMeta(key, meta) {
    await saveDocMeta(key, meta);
  },
  async getMeta(key) {
    return getDocMeta<PersistedSlidesMeta>(key);
  },
  async deleteMeta(key) {
    await db.docMeta.delete(key);
  },
};

export async function writeSlidesRecoveryDraft(
  fileId: string,
  title: string,
  deck: PresentationDeck,
  adapter: SlidesStorageAdapter = defaultAdapter,
): Promise<void> {
  const payload = JSON.stringify(buildPersistedSlidesMeta(deck));
  await adapter.putRecovery(getSlidesRecoveryKey(fileId), title, payload, Date.now());
}

export async function readSlidesRecoveryDraft(
  fileId: string,
  adapter: SlidesStorageAdapter = defaultAdapter,
): Promise<SlidesRecoveryDraft | null> {
  try {
    const snap = await adapter.getRecovery(getSlidesRecoveryKey(fileId));
    if (!snap || !snap.dirty || !snap.contentText) return null;
    const parsed: unknown = JSON.parse(snap.contentText);
    const migrated = migrateDeck(parsed, snap.title);
    if (migrated.recoveredFromError) return null;
    return {
      fileId,
      title: snap.title,
      savedAt: snap.savedAt,
      deck: migrated.deck,
    };
  } catch {
    return null;
  }
}

export async function clearSlidesRecoveryDraft(
  fileId: string,
  adapter: SlidesStorageAdapter = defaultAdapter,
): Promise<void> {
  try {
    await adapter.deleteRecovery(getSlidesRecoveryKey(fileId));
  } catch {
    // Ignore storage cleanup errors
  }
}

export interface AtomicSlidesSaveParams {
  fileId: string;
  deck: PresentationDeck;
  writePptxBlob: (bytes: Uint8Array, previewText?: string) => Promise<void>;
  adapter?: SlidesStorageAdapter;
}

export interface AtomicSlidesSaveResult {
  bytes: Uint8Array;
  verifiedAt: number;
}

/**
 * Atomic, verified Slides save:
 * 1. Serializes deck meta to a temp IndexedDB key and reads it back to verify valid JSON + slide count.
 * 2. Generates the .pptx binary and verifies the ZIP signature ('PK') + non-zero payload.
 * 3. Commits final docMeta and .pptx blob.
 * 4. ONLY after both commits succeed, deletes the temp meta key and clears the recovery draft.
 * On any failure, the recovery draft stays intact so edits are never lost.
 */
export async function saveSlidesAtomically(
  params: AtomicSlidesSaveParams,
): Promise<AtomicSlidesSaveResult> {
  const adapter = params.adapter ?? defaultAdapter;
  const {fileId, deck, writePptxBlob} = params;
  const meta = buildPersistedSlidesMeta(deck);
  const tempKey = getSlidesTempMetaKey(fileId);

  // Step 1: Write temp meta & verify round-trip read
  await adapter.saveMeta(tempKey, meta);
  const verifiedTemp = await adapter.getMeta(tempKey);
  if (
    !verifiedTemp ||
    !verifiedTemp.deck ||
    !Array.isArray(verifiedTemp.deck.slides) ||
    verifiedTemp.deck.slides.length !== deck.slides.length
  ) {
    throw new Error('Save verification failed: presentation metadata could not be verified.');
  }

  // Step 2: Generate & verify .pptx binary (ZIP header + slide XML structure)
  const bytes = await deckToPptxBytes(deck);
  const {verifyPptxArchiveBytes} = await import('./slidesPptxFidelity');
  const validZip = await verifyPptxArchiveBytes(bytes, deck.slides.length);
  if (!validZip) {
    throw new Error('Save verification failed: generated PPTX archive is invalid.');
  }

  // Step 3: Commit final meta + PPTX blob
  await adapter.saveMeta(fileId, meta);
  await writePptxBlob(bytes);

  // Step 4: Clean up temp key and recovery draft ONLY after verified commit
  await adapter.deleteMeta(tempKey).catch(() => undefined);
  await clearSlidesRecoveryDraft(fileId, adapter);

  return {
    bytes,
    verifiedAt: Date.now(),
  };
}
