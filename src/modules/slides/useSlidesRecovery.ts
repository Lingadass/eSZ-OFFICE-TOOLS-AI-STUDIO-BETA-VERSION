import {useCallback, useEffect, useState} from 'react';
import {
  clearSlidesRecoveryDraft,
  readSlidesRecoveryDraft,
  writeSlidesRecoveryDraft,
  type SlidesRecoveryDraft,
} from './slidesRecovery';
import {useSlidesStore} from './useSlidesStore';

const AUTOSAVE_INTERVAL_MS = 5000;

export function useSlidesRecovery(params: {
  fileId: string;
  fileName: string;
  isEditing: boolean;
  ready: boolean;
}) {
  const {fileId, fileName, isEditing, ready} = params;
  const [recoveredDraft, setRecoveredDraft] = useState<SlidesRecoveryDraft | null>(null);

  // Check for unrecovered crash draft when file loads
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setRecoveredDraft(null);

    const check = async () => {
      const draft = await readSlidesRecoveryDraft(fileId);
      if (!cancelled && draft) {
        setRecoveredDraft(draft);
      }
    };
    void check();
    return () => {
      cancelled = true;
    };
  }, [fileId, ready]);

  // Autosave dirty deck to IndexedDB recoverySnapshots every 5 seconds
  useEffect(() => {
    if (!ready || !isEditing) return;
    const id = window.setInterval(() => {
      const session = useSlidesStore.getState().docs[fileId];
      if (!session || !session.dirty) return;
      void writeSlidesRecoveryDraft(fileId, fileName, session.deck).catch(() => undefined);
    }, AUTOSAVE_INTERVAL_MS);

    return () => window.clearInterval(id);
  }, [fileId, fileName, isEditing, ready]);

  const restoreRecoveredDraft = useCallback(async () => {
    if (!recoveredDraft) return false;
    useSlidesStore.getState().replaceDocDeck(fileId, recoveredDraft.deck, true);
    setRecoveredDraft(null);
    await clearSlidesRecoveryDraft(fileId);
    return true;
  }, [fileId, recoveredDraft]);

  const discardRecoveredDraft = useCallback(async () => {
    setRecoveredDraft(null);
    await clearSlidesRecoveryDraft(fileId);
  }, [fileId]);

  const clearRecoveryDraft = useCallback(async () => {
    setRecoveredDraft(null);
    await clearSlidesRecoveryDraft(fileId);
  }, [fileId]);

  return {
    recoveredDraft,
    restoreRecoveredDraft,
    discardRecoveredDraft,
    clearRecoveryDraft,
  };
}
