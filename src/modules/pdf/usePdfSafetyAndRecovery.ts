import {useCallback, useEffect, useRef, useState} from 'react';
import {db} from '../../core/storage/db';
import type {PdfAnnotationItem, PdfImageEditItem, PdfTextEditItem} from './pdfTypes';
import {useEditStore} from './useEditStore';

export const PDF_LARGE_FILE_BYTES_THRESHOLD = 25 * 1024 * 1024; // 25 MB
export const PDF_LARGE_PAGE_COUNT_THRESHOLD = 150;
const MAX_SNAPSHOTS_PER_FILE = 12;

export interface PdfDraftRecoveryPayload {
  savedAt: number;
  annotations: PdfAnnotationItem[];
  textEdits: PdfTextEditItem[];
  imageEdits: PdfImageEditItem[];
}

export interface PdfVersionSnapshotMeta {
  id: string;
  fileId: string;
  label: string;
  byteLength: number;
  pageCount: number;
  isOriginal: boolean;
  savedAt: number;
}

function getRecoveryKey(fileId: string): string {
  return `pdf-edit:${fileId}`;
}

function getSnapshotBlobKey(snapshotId: string): string {
  return `pdf-ver:${snapshotId}`;
}

export async function clearPdfEditRecoveryDraft(fileId: string): Promise<void> {
  try {
    await db.recoverySnapshots.delete(getRecoveryKey(fileId));
  } catch {
    // Ignore storage cleanup errors
  }
}

export async function savePdfVersionSnapshot(params: {
  fileId: string;
  label: string;
  bytes: Uint8Array;
  pageCount: number;
  isOriginal?: boolean;
}): Promise<PdfVersionSnapshotMeta | null> {
  try {
    const id = params.isOriginal
      ? `pdf_orig_${params.fileId}`
      : `pdf_snap_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    if (params.isOriginal) {
      const existingOrig = await db.docVersions.get(id);
      if (existingOrig) {
        const parsed = parseSnapshotRecord(existingOrig);
        if (parsed) return parsed;
      }
    }

    const blob = new Blob([new Uint8Array(params.bytes)], {type: 'application/pdf'});
    const now = Date.now();
    await db.fileBlobs.put({
      fileId: getSnapshotBlobKey(id),
      blob,
      updatedAt: now,
    });

    const metaJson = JSON.stringify({
      kind: 'pdf-snapshot',
      byteLength: params.bytes.byteLength,
      pageCount: params.pageCount,
      isOriginal: Boolean(params.isOriginal),
    });

    await db.docVersions.put({
      id,
      fileId: params.fileId,
      label: params.label,
      html: metaJson,
      wordCount: params.bytes.byteLength,
      savedAt: now,
    });

    // Prune older non-original snapshots beyond cap to protect local quota
    const allForFile = await db.docVersions.where('fileId').equals(params.fileId).toArray();
    const nonOriginals = allForFile
      .filter((r) => r.id !== `pdf_orig_${params.fileId}`)
      .sort((a, b) => b.savedAt - a.savedAt);
    if (nonOriginals.length > MAX_SNAPSHOTS_PER_FILE) {
      const toRemove = nonOriginals.slice(MAX_SNAPSHOTS_PER_FILE);
      for (const old of toRemove) {
        await db.docVersions.delete(old.id);
        await db.fileBlobs.delete(getSnapshotBlobKey(old.id));
      }
    }

    return {
      id,
      fileId: params.fileId,
      label: params.label,
      byteLength: params.bytes.byteLength,
      pageCount: params.pageCount,
      isOriginal: Boolean(params.isOriginal),
      savedAt: now,
    };
  } catch {
    return null;
  }
}

function parseSnapshotRecord(record: {
  id: string;
  fileId: string;
  label: string;
  html: string;
  wordCount: number;
  savedAt: number;
}): PdfVersionSnapshotMeta | null {
  try {
    const parsed = JSON.parse(record.html) as {
      kind?: string;
      byteLength?: number;
      pageCount?: number;
      isOriginal?: boolean;
    };
    if (parsed.kind !== 'pdf-snapshot') return null;
    return {
      id: record.id,
      fileId: record.fileId,
      label: record.label,
      byteLength: parsed.byteLength ?? record.wordCount ?? 0,
      pageCount: parsed.pageCount ?? 1,
      isOriginal: Boolean(parsed.isOriginal),
      savedAt: record.savedAt,
    };
  } catch {
    return null;
  }
}

export async function listPdfVersionSnapshots(fileId: string): Promise<PdfVersionSnapshotMeta[]> {
  try {
    const rows = await db.docVersions.where('fileId').equals(fileId).toArray();
    return rows
      .map(parseSnapshotRecord)
      .filter((x): x is PdfVersionSnapshotMeta => x !== null)
      .sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export async function loadPdfVersionSnapshotBytes(snapshotId: string): Promise<Uint8Array | null> {
  try {
    const rec = await db.fileBlobs.get(getSnapshotBlobKey(snapshotId));
    if (!rec?.blob) return null;
    return new Uint8Array(await rec.blob.arrayBuffer());
  } catch {
    return null;
  }
}

export function usePdfSafetyAndRecovery(params: {
  fileId: string;
  fileName: string;
  isEditing: boolean;
  pdfBytes: Uint8Array | null;
  numPages: number;
}) {
  const {fileId, fileName, isEditing, pdfBytes, numPages} = params;
  const [recoveredDraft, setRecoveredDraft] = useState<PdfDraftRecoveryPayload | null>(null);
  const [snapshots, setSnapshots] = useState<PdfVersionSnapshotMeta[]>([]);
  const [largeWarningDismissed, setLargeWarningDismissed] = useState(false);
  const baselineCapturedForRef = useRef<string | null>(null);

  const isLargePdf =
    !largeWarningDismissed &&
    ((pdfBytes?.byteLength ?? 0) > PDF_LARGE_FILE_BYTES_THRESHOLD ||
      numPages > PDF_LARGE_PAGE_COUNT_THRESHOLD);

  const refreshSnapshots = useCallback(async () => {
    const list = await listPdfVersionSnapshots(fileId);
    setSnapshots(list);
  }, [fileId]);

  // Reset per-file warning state and check for unrecovered crash draft
  useEffect(() => {
    let cancelled = false;
    setLargeWarningDismissed(false);
    setRecoveredDraft(null);
    baselineCapturedForRef.current = null;

    const checkDraft = async () => {
      try {
        const snap = await db.recoverySnapshots.get(getRecoveryKey(fileId));
        if (cancelled || !snap || !snap.dirty || !snap.contentText) return;
        const parsed = JSON.parse(snap.contentText) as Partial<PdfDraftRecoveryPayload>;
        const anns = Array.isArray(parsed.annotations) ? parsed.annotations : [];
        const textEdits = Array.isArray(parsed.textEdits) ? parsed.textEdits : [];
        const imageEdits = Array.isArray(parsed.imageEdits) ? parsed.imageEdits : [];
        if (anns.length > 0 || textEdits.length > 0 || imageEdits.length > 0) {
          setRecoveredDraft({
            savedAt: snap.savedAt,
            annotations: anns,
            textEdits,
            imageEdits,
          });
        }
      } catch {
        // Ignore malformed recovery records
      }
    };

    void checkDraft();
    void refreshSnapshots();
    return () => {
      cancelled = true;
    };
  }, [fileId, refreshSnapshots]);

  // Capture original baseline snapshot automatically once PDF loads
  useEffect(() => {
    if (!pdfBytes || numPages <= 0) return;
    if (baselineCapturedForRef.current === fileId) return;
    baselineCapturedForRef.current = fileId;

    void savePdfVersionSnapshot({
      fileId,
      label: 'Original Document (Baseline)',
      bytes: pdfBytes,
      pageCount: numPages,
      isOriginal: true,
    }).then(() => {
      void refreshSnapshots();
    });
  }, [fileId, numPages, pdfBytes, refreshSnapshots]);

  // 5-second IndexedDB autosave of PDF edit state while editing & dirty
  useEffect(() => {
    if (!isEditing) return;
    const intervalId = window.setInterval(() => {
      const doc = useEditStore.getState().docs[fileId];
      if (!doc || !doc.dirty) return;
      const present = doc.history.present;
      const payload = JSON.stringify({
        annotations: present.annotations,
        textEdits: present.textEdits,
        imageEdits: present.imageEdits,
      });
      void db.recoverySnapshots
        .put({
          fileId: getRecoveryKey(fileId),
          title: fileName,
          contentText: payload,
          savedAt: Date.now(),
          dirty: true,
        })
        .catch(() => undefined);
    }, 5000);

    return () => window.clearInterval(intervalId);
  }, [fileId, fileName, isEditing]);

  const captureSnapshot = useCallback(
    async (label: string, bytesOverride?: Uint8Array) => {
      const targetBytes = bytesOverride ?? pdfBytes;
      if (!targetBytes) return null;
      const created = await savePdfVersionSnapshot({
        fileId,
        label,
        bytes: targetBytes,
        pageCount: numPages || 1,
        isOriginal: false,
      });
      await refreshSnapshots();
      return created;
    },
    [fileId, numPages, pdfBytes, refreshSnapshots],
  );

  const restoreRecoveredDraft = useCallback(async () => {
    if (!recoveredDraft) return false;
    const store = useEditStore.getState();
    store.replaceAnnotations(fileId, recoveredDraft.annotations, true);
    for (const te of recoveredDraft.textEdits) {
      store.upsertTextEdit(fileId, te, false);
    }
    for (const ie of recoveredDraft.imageEdits) {
      store.upsertImageEdit(fileId, ie, false);
    }
    setRecoveredDraft(null);
    await clearPdfEditRecoveryDraft(fileId);
    return true;
  }, [fileId, recoveredDraft]);

  const discardRecoveredDraft = useCallback(async () => {
    setRecoveredDraft(null);
    await clearPdfEditRecoveryDraft(fileId);
  }, [fileId]);

  const clearRecoveryDraft = useCallback(async () => {
    setRecoveredDraft(null);
    await clearPdfEditRecoveryDraft(fileId);
  }, [fileId]);

  return {
    recoveredDraft,
    restoreRecoveredDraft,
    discardRecoveredDraft,
    clearRecoveryDraft,
    snapshots,
    refreshSnapshots,
    captureSnapshot,
    loadSnapshotBytes: loadPdfVersionSnapshotBytes,
    isLargePdf,
    dismissLargeWarning: () => setLargeWarningDismissed(true),
  };
}
