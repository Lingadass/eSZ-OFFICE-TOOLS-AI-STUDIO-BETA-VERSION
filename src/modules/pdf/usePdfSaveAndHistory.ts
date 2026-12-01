import {useCallback, useEffect, useState} from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import type {TabMode} from '../../core/types';
import {savePdfHybrid} from './pdfAnnotWriter';
import {readPdfAnnotationsFromBytes} from './pdfAnnotReader';
import {decryptPdfWithQpdf, encryptPdfWithQpdf} from './pdfEngine';
import type {
  PdfAnnotationItem,
  PdfHeaderFooterConfig,
  PdfPageNumberConfig,
  PdfSaveMode,
  PdfWatermarkConfig,
} from './pdfTypes';
import {useEditStore} from './useEditStore';
import {PDF_UI_STRINGS} from './pdfEditStrings';
import type {PdfVersionSnapshotMeta} from './usePdfSafetyAndRecovery';
import {applyTextEditsToPdfBytes, detectUrlsInPdfDocument} from './pdfTextEdit';
import {applyImageEditsToPdfBytes} from './pdfImageEdit';
import {
  atomicPersist,
  clearPreviousSavedVersion,
  createDefaultAtomicPersistAdapter,
  getPreviousSavedVersion,
  runVerifiedSave,
  verifyPdfBytes,
} from './pdfSaveGuard';

export interface PdfSnapshot {
  bytes: Uint8Array;
  annotations: PdfAnnotationItem[];
}

export interface LatestPdfStateSnapshot {
  pdfBytes: Uint8Array | null;
  annotations: PdfAnnotationItem[];
  watermark: PdfWatermarkConfig;
  headerFooter: PdfHeaderFooterConfig;
  pageNumbers: PdfPageNumberConfig;
  currentPage: number;
}

export interface PdfSaveFailureState {
  message: string;
  isQuotaError: boolean;
  unverified?: boolean;
  outputBytes?: Uint8Array;
  saveMode: PdfSaveMode;
}

export interface UsePdfSaveAndHistoryOptions {
  fileId: string;
  fileName: string;
  folderId: string | null;
  mode: TabMode;
  isEditing: boolean;
  tabDirty: boolean;
  pdfBytes: Uint8Array | null;
  setPdfBytes: React.Dispatch<React.SetStateAction<Uint8Array | null>>;
  pdfDoc: PDFDocumentProxy | null;
  numPages: number;
  activePassword: string | undefined;
  setActivePassword: React.Dispatch<React.SetStateAction<string | undefined>>;
  watermark: PdfWatermarkConfig;
  setWatermark: React.Dispatch<React.SetStateAction<PdfWatermarkConfig>>;
  headerFooter: PdfHeaderFooterConfig;
  setHeaderFooter: React.Dispatch<React.SetStateAction<PdfHeaderFooterConfig>>;
  pageNumbers: PdfPageNumberConfig;
  setPageNumbers: React.Dispatch<React.SetStateAction<PdfPageNumberConfig>>;
  hasActiveOverlays: boolean;
  latestStateRef: React.MutableRefObject<LatestPdfStateSnapshot>;
  setSaveMenuOpen: (open: boolean) => void;
  onEnterEdit: () => void;
  saveTabBlob: (fileId: string, blob: Blob, subtitle: string, lastPage?: number) => Promise<boolean>;
  markTabDirty: (fileId: string, dirty: boolean) => void;
  registerBinarySaveHandler: (fileId: string, fn: (() => Promise<void>) | null) => void;
  createFileFromBytes: (
    name: string,
    moduleType: 'pdf' | 'docs' | 'sheets' | 'slides',
    bytes: Uint8Array,
    folderId: string | null,
    openAfter?: boolean,
  ) => Promise<unknown>;
  pushToast: (msg: string, variant?: 'success' | 'error' | 'info' | 'warning') => void;
  announceSr: (msg: string) => void;
  safetyRecovery: {
    snapshots: PdfVersionSnapshotMeta[];
    captureSnapshot: (label: string, bytes: Uint8Array) => Promise<unknown>;
    loadSnapshotBytes: (id: string) => Promise<Uint8Array | null>;
    clearRecoveryDraft: () => Promise<void>;
  };
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Pure helper: computes updated PDF bytes from current pending edits & overlays without
 * mutating any React state or Zustand store.
 */
async function buildPendingPdfBytes(
  sourceBytes: Uint8Array,
  fileId: string,
  state: LatestPdfStateSnapshot,
  saveMode: PdfSaveMode,
): Promise<{
  bytes: Uint8Array;
  hasContentEdits: boolean;
  overlaysActive: boolean;
  contentAnns: PdfAnnotationItem[];
  currentAnns: PdfAnnotationItem[];
  remainingRedacts: PdfAnnotationItem[];
}> {
  const docEdit = useEditStore.getState().docs[fileId];
  const currentAnns = docEdit?.history.present.annotations ?? [];
  const currentTextEdits = docEdit?.history.present.textEdits ?? [];
  const currentImageEdits = docEdit?.history.present.imageEdits ?? [];
  const overlaysActive =
    state.watermark.enabled || state.headerFooter.enabled || state.pageNumbers.enabled;
  const contentAnns = currentAnns.filter((a) => a.tool === 'add-text' || a.tool === 'whiteout');
  const hasContentEdits =
    currentTextEdits.length > 0 || currentImageEdits.length > 0 || contentAnns.length > 0;
  const bakeableAnns = currentAnns.filter(
    (a) => a.tool !== 'redact' && a.tool !== 'add-text' && a.tool !== 'whiteout',
  );
  const remainingRedacts = currentAnns.filter((a) => a.tool === 'redact');

  let workingBytes = sourceBytes;
  if (currentTextEdits.length > 0 || contentAnns.length > 0) {
    workingBytes = await applyTextEditsToPdfBytes(workingBytes, currentTextEdits, contentAnns);
  }
  if (currentImageEdits.length > 0) {
    workingBytes = await applyImageEditsToPdfBytes(workingBytes, currentImageEdits);
  }
  const outputBytes = await savePdfHybrid(workingBytes, bakeableAnns, {
    mode: saveMode,
    watermark: state.watermark,
    headerFooter: state.headerFooter,
    pageNumbers: state.pageNumbers,
  });

  return {
    bytes: outputBytes,
    hasContentEdits,
    overlaysActive,
    contentAnns,
    currentAnns,
    remainingRedacts,
  };
}

export function usePdfSaveAndHistory(opts: UsePdfSaveAndHistoryOptions) {
  const {
    fileId,
    fileName,
    folderId,
    mode,
    isEditing,
    tabDirty,
    pdfBytes,
    setPdfBytes,
    pdfDoc,
    numPages,
    activePassword,
    setActivePassword,
    watermark,
    setWatermark,
    headerFooter,
    setHeaderFooter,
    pageNumbers,
    setPageNumbers,
    hasActiveOverlays,
    latestStateRef,
    setSaveMenuOpen,
    onEnterEdit,
    saveTabBlob,
    markTabDirty,
    registerBinarySaveHandler,
    createFileFromBytes,
    pushToast,
    announceSr,
    safetyRecovery,
  } = opts;

  const [past, setPast] = useState<PdfSnapshot[]>([]);
  const [future, setFuture] = useState<PdfSnapshot[]>([]);
  const [committingContentEdits, setCommittingContentEdits] = useState(false);
  const [savingInProgress, setSavingInProgress] = useState(false);
  const [saveFailure, setSaveFailure] = useState<PdfSaveFailureState | null>(null);
  const [passwordSaveModal, setPasswordSaveModal] = useState<{
    open: boolean;
    saveMode: PdfSaveMode;
    busy: boolean;
  }>({open: false, saveMode: 'editable', busy: false});
  const [passwordDraftNotice, setPasswordDraftNotice] = useState(false);
  const [undoSaveAvailable, setUndoSaveAvailable] = useState(() =>
    Boolean(getPreviousSavedVersion(fileId)),
  );

  // Sync per-file banner state when switching tabs
  useEffect(() => {
    setSaveFailure(null);
    setPasswordSaveModal({open: false, saveMode: 'editable', busy: false});
    setPasswordDraftNotice(false);
    setUndoSaveAvailable(Boolean(getPreviousSavedVersion(fileId)));
  }, [fileId]);

  const resetBinaryHistory = useCallback(() => {
    setPast([]);
    setFuture([]);
  }, []);

  const commitStorePostSave = useCallback(
    (
      outputBytes: Uint8Array,
      details: {
        hasContentEdits: boolean;
        overlaysActive: boolean;
        contentAnns: PdfAnnotationItem[];
        currentAnns: PdfAnnotationItem[];
        remainingRedacts: PdfAnnotationItem[];
        saveMode: PdfSaveMode;
        rewroteBytes: boolean;
      },
    ) => {
      const storeState = useEditStore.getState();
      if (details.rewroteBytes) {
        setPdfBytes(outputBytes);
        if (details.hasContentEdits) {
          storeState.clearTextEdits(fileId);
          storeState.clearImageEdits(fileId);
          if (details.contentAnns.length > 0) {
            const kept = details.currentAnns.filter(
              (a) => a.tool !== 'add-text' && a.tool !== 'whiteout',
            );
            storeState.replaceAnnotations(
              fileId,
              details.saveMode === 'flattened' ? details.remainingRedacts : kept,
              false,
            );
          }
        } else if (details.saveMode === 'flattened') {
          storeState.replaceAnnotations(fileId, details.remainingRedacts, false);
        }
        storeState.markClean(fileId);
        if (details.overlaysActive) {
          setWatermark((w) => ({...w, enabled: false}));
          setHeaderFooter((h) => ({...h, enabled: false}));
          setPageNumbers((p) => ({...p, enabled: false}));
        }
      }
      setSaveFailure(null);
      setPasswordDraftNotice(false);
      setUndoSaveAvailable(Boolean(getPreviousSavedVersion(fileId)));
      void safetyRecovery.clearRecoveryDraft();
    },
    [
      fileId,
      safetyRecovery,
      setHeaderFooter,
      setPageNumbers,
      setPdfBytes,
      setWatermark,
    ],
  );

  // Atomic, verified persist of current PDF bytes
  const commitSaveToVault = useCallback(
    async (silent = false, saveMode: PdfSaveMode = 'editable') => {
      if (mode !== 'edit') return;
      const state = latestStateRef.current;
      if (!state.pdfBytes) return;

      const storeState = useEditStore.getState();
      const docEdit = storeState.docs[fileId];
      const currentAnns = docEdit?.history.present.annotations ?? [];
      const currentTextEdits = docEdit?.history.present.textEdits ?? [];
      const currentImageEdits = docEdit?.history.present.imageEdits ?? [];
      const overlaysActive =
        state.watermark.enabled || state.headerFooter.enabled || state.pageNumbers.enabled;
      const contentAnns = currentAnns.filter((a) => a.tool === 'add-text' || a.tool === 'whiteout');
      const hasContentEdits =
        currentTextEdits.length > 0 || currentImageEdits.length > 0 || contentAnns.length > 0;
      const needsRewrite =
        Boolean(docEdit?.dirty) || overlaysActive || hasContentEdits || saveMode === 'flattened';

      // §4 Password-protected PDFs with pending edits: NEVER write unedited bytes or clear draft
      if (activePassword && needsRewrite) {
        if (silent) {
          setPasswordDraftNotice(true);
          return;
        }
        setPasswordSaveModal({open: true, saveMode, busy: false});
        return;
      }

      const sourceBytes = state.pdfBytes;
      const previousBlob = new Blob([new Uint8Array(sourceBytes)], {type: 'application/pdf'});
      const adapter = createDefaultAtomicPersistAdapter(saveTabBlob);

      let computedMeta: {
        hasContentEdits: boolean;
        overlaysActive: boolean;
        contentAnns: PdfAnnotationItem[];
        currentAnns: PdfAnnotationItem[];
        remainingRedacts: PdfAnnotationItem[];
      } = {
        hasContentEdits,
        overlaysActive,
        contentAnns,
        currentAnns,
        remainingRedacts: currentAnns.filter((a) => a.tool === 'redact'),
      };

      setSavingInProgress(true);
      try {
        const result = await runVerifiedSave({
          fileId,
          compute: async () => {
            if (!needsRewrite) return sourceBytes;
            const built = await buildPendingPdfBytes(sourceBytes, fileId, state, saveMode);
            computedMeta = built;
            return built.bytes;
          },
          verifyOpts: {
            expectedPages: numPages > 0 ? numPages : undefined,
            expectPassword: activePassword,
          },
          captureSnapshot: needsRewrite
            ? () => safetyRecovery.captureSnapshot('Before Save', sourceBytes)
            : undefined,
          persist: async (verifiedBytes, verification) => {
            const blob = new Blob([new Uint8Array(verifiedBytes)], {type: 'application/pdf'});
            const pages = verification.pageCount || numPages || 1;
            return atomicPersist(
              fileId,
              blob,
              {
                subtitle: `${fileName} (${pages} pages)`,
                lastPage: state.currentPage,
                previousBlob,
              },
              adapter,
            );
          },
          commitUiState: (verifiedBytes) => {
            commitStorePostSave(verifiedBytes, {
              ...computedMeta,
              saveMode,
              rewroteBytes: needsRewrite,
            });
          },
        });

        if (result.ok) {
          if (!silent) {
            const baseMsg =
              saveMode === 'flattened'
                ? PDF_UI_STRINGS.announcements.savedFlattened
                : PDF_UI_STRINGS.announcements.savedEditable;
            const noteSuffix =
              result.notes.length > 0 && result.notes.some((n) => /50 MB|timed out/i.test(n))
                ? ` (${result.notes[0]})`
                : '';
            pushToast(`${baseMsg}${noteSuffix}`, 'success');
            announceSr(baseMsg);
          }
          return;
        }

        if (result.stage === 'blocked') {
          if (!silent && result.blockedReason) {
            pushToast(result.blockedReason, 'warning');
          }
          return;
        }

        // Failure in compute, verify, or persist: keep edits, recovery draft, and dirty flag intact
        setSaveFailure({
          message: result.error || 'Could not verify and save PDF.',
          isQuotaError: Boolean(result.isQuotaError),
          unverified: result.unverified,
          outputBytes: result.outputBytes,
          saveMode,
        });
        markTabDirty(fileId, true);
        if (!silent) {
          pushToast("Couldn't save — your edits are still here.", 'error');
          announceSr("Couldn't save — your edits are still here.");
        }
      } finally {
        setSavingInProgress(false);
      }
    },
    [
      mode,
      latestStateRef,
      fileId,
      activePassword,
      saveTabBlob,
      numPages,
      safetyRecovery,
      fileName,
      commitStorePostSave,
      pushToast,
      announceSr,
      markTabDirty,
    ],
  );

  // §4 Password Modal Option 1 (default): Save editable copy without password
  const handlePasswordSaveDecryptedCopy = useCallback(async () => {
    const state = latestStateRef.current;
    if (!state.pdfBytes || !activePassword) return;
    const requestedMode = passwordSaveModal.saveMode;
    setPasswordSaveModal((m) => ({...m, busy: true}));
    try {
      const decrypted = await decryptPdfWithQpdf(state.pdfBytes, activePassword);
      const built = await buildPendingPdfBytes(decrypted, fileId, state, requestedMode);
      const verification = await verifyPdfBytes(built.bytes, {
        expectedPages: numPages > 0 ? numPages : undefined,
      });
      if (!verification.ok) {
        setPasswordSaveModal({open: false, saveMode: requestedMode, busy: false});
        setSaveFailure({
          message: verification.reason || 'Decrypted PDF copy failed integrity verification.',
          isQuotaError: false,
          unverified: verification.unverified,
          outputBytes: built.bytes,
          saveMode: requestedMode,
        });
        return;
      }
      const base = fileName.replace(/\.pdf$/i, '');
      const copyName = `${base} (Editable Copy).pdf`;
      await createFileFromBytes(copyName, 'pdf', built.bytes, folderId, true);
      setPasswordSaveModal({open: false, saveMode: requestedMode, busy: false});
      pushToast(`Saved decrypted copy "${copyName}" with all edits — original untouched`, 'success');
      announceSr(PDF_UI_STRINGS.announcements.savedCopy(copyName));
    } catch (err) {
      setPasswordSaveModal({open: false, saveMode: requestedMode, busy: false});
      setSaveFailure({
        message:
          err instanceof Error
            ? err.message
            : 'Could not decrypt and save editable copy.',
        isQuotaError: false,
        saveMode: requestedMode,
      });
    }
  }, [
    latestStateRef,
    activePassword,
    passwordSaveModal.saveMode,
    fileId,
    numPages,
    fileName,
    createFileFromBytes,
    folderId,
    pushToast,
    announceSr,
  ]);

  // §4 Password Modal Option 2: Save and re-encrypt with the same password
  const handlePasswordSaveReencrypted = useCallback(async () => {
    const state = latestStateRef.current;
    if (!state.pdfBytes || !activePassword) return;
    const requestedMode = passwordSaveModal.saveMode;
    const sourceBytes = state.pdfBytes;
    const previousBlob = new Blob([new Uint8Array(sourceBytes)], {type: 'application/pdf'});
    const adapter = createDefaultAtomicPersistAdapter(saveTabBlob);

    setPasswordSaveModal((m) => ({...m, busy: true}));
    let computedMeta: {
      hasContentEdits: boolean;
      overlaysActive: boolean;
      contentAnns: PdfAnnotationItem[];
      currentAnns: PdfAnnotationItem[];
      remainingRedacts: PdfAnnotationItem[];
    } | null = null;

    try {
      const result = await runVerifiedSave({
        fileId,
        compute: async () => {
          const decrypted = await decryptPdfWithQpdf(sourceBytes, activePassword);
          const built = await buildPendingPdfBytes(decrypted, fileId, state, requestedMode);
          computedMeta = built;
          return encryptPdfWithQpdf(built.bytes, {
            userPassword: activePassword,
            ownerPassword: activePassword,
            allowPrint: true,
            allowModify: true,
            allowExtract: true,
            allowAnnotate: true,
          });
        },
        verifyOpts: {
          expectedPages: numPages > 0 ? numPages : undefined,
          expectPassword: activePassword,
          renderPageOne: true,
        },
        captureSnapshot: () =>
          safetyRecovery.captureSnapshot('Before Re-encrypted Save', sourceBytes),
        persist: async (verifiedBytes, verification) => {
          const blob = new Blob([new Uint8Array(verifiedBytes)], {type: 'application/pdf'});
          const pages = verification.pageCount || numPages || 1;
          return atomicPersist(
            fileId,
            blob,
            {
              subtitle: `${fileName} (${pages} pages)`,
              lastPage: state.currentPage,
              previousBlob,
            },
            adapter,
          );
        },
        commitUiState: (verifiedBytes) => {
          if (computedMeta) {
            commitStorePostSave(verifiedBytes, {
              ...computedMeta,
              saveMode: requestedMode,
              rewroteBytes: true,
            });
          }
        },
      });

      setPasswordSaveModal({open: false, saveMode: requestedMode, busy: false});

      if (result.ok) {
        pushToast('Saved and re-encrypted PDF with AES-256 protection', 'success');
        announceSr('Saved and re-encrypted PDF with password protection');
      } else if (result.stage === 'blocked') {
        if (result.blockedReason) pushToast(result.blockedReason, 'warning');
      } else {
        setSaveFailure({
          message: result.error || 'Could not re-encrypt and save PDF.',
          isQuotaError: Boolean(result.isQuotaError),
          unverified: result.unverified,
          outputBytes: result.outputBytes,
          saveMode: requestedMode,
        });
        markTabDirty(fileId, true);
      }
    } catch (err) {
      setPasswordSaveModal({open: false, saveMode: requestedMode, busy: false});
      setSaveFailure({
        message: err instanceof Error ? err.message : 'Could not re-encrypt PDF.',
        isQuotaError: false,
        saveMode: requestedMode,
      });
    }
  }, [
    latestStateRef,
    activePassword,
    passwordSaveModal.saveMode,
    saveTabBlob,
    fileId,
    numPages,
    safetyRecovery,
    fileName,
    commitStorePostSave,
    pushToast,
    announceSr,
    markTabDirty,
  ]);

  // §4 Password Modal Option 3: Cancel (preserve edits, draft, and dirty flag)
  const handlePasswordSaveCancel = useCallback(() => {
    setPasswordSaveModal((m) => (m.busy ? m : {...m, open: false}));
    setPasswordDraftNotice(true);
  }, []);

  // §3 Failure UX: Retry save
  const handleRetrySave = useCallback(async () => {
    const modeToRetry = saveFailure?.saveMode ?? 'editable';
    await commitSaveToVault(false, modeToRetry);
  }, [saveFailure?.saveMode, commitSaveToVault]);

  // §3 Failure UX: Download recovery copy (outputBytes if available, else current PDF + pending edits JSON)
  const handleDownloadRecoveryCopy = useCallback(() => {
    const state = latestStateRef.current;
    const base = fileName.replace(/\.pdf$/i, '') || 'document';
    if (saveFailure?.outputBytes && saveFailure.outputBytes.byteLength > 0) {
      const pdfBlob = new Blob([new Uint8Array(saveFailure.outputBytes)], {
        type: 'application/pdf',
      });
      triggerBrowserDownload(pdfBlob, `${base}-recovery.pdf`);
      pushToast(`Downloaded recovery copy "${base}-recovery.pdf"`, 'success');
      return;
    }

    if (state.pdfBytes) {
      const pdfBlob = new Blob([new Uint8Array(state.pdfBytes)], {type: 'application/pdf'});
      triggerBrowserDownload(pdfBlob, `${base}-recovery.pdf`);
    }
    const docEdit = useEditStore.getState().docs[fileId];
    const pendingEditsPayload = {
      fileId,
      fileName,
      exportedAt: new Date().toISOString(),
      annotations: docEdit?.history.present.annotations ?? [],
      textEdits: docEdit?.history.present.textEdits ?? [],
      imageEdits: docEdit?.history.present.imageEdits ?? [],
      watermark: state.watermark,
      headerFooter: state.headerFooter,
      pageNumbers: state.pageNumbers,
    };
    const jsonBlob = new Blob([JSON.stringify(pendingEditsPayload, null, 2)], {
      type: 'application/json',
    });
    triggerBrowserDownload(jsonBlob, `${base}-pending-edits.json`);
    pushToast('Downloaded recovery PDF and pending edits JSON', 'success');
  }, [latestStateRef, fileName, saveFailure?.outputBytes, fileId, pushToast]);

  // §3 Failure UX: Save as new file in a separate vault slot
  const handleSaveAsNewVaultFile = useCallback(async () => {
    const state = latestStateRef.current;
    const bytesToSave = saveFailure?.outputBytes ?? state.pdfBytes;
    if (!bytesToSave) return;
    try {
      const check = await verifyPdfBytes(bytesToSave, {
        allowPageCountChange: true,
        expectPassword: activePassword,
      });
      if (!check.ok) {
        pushToast(
          `Cannot save new vault copy: ${check.reason ?? 'PDF failed verification.'}`,
          'error',
        );
        return;
      }
      const base = fileName.replace(/\.pdf$/i, '') || 'document';
      const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
      const copyName = `${base} (Recovered ${stamp}).pdf`;
      await createFileFromBytes(copyName, 'pdf', bytesToSave, folderId, true);
      setSaveFailure(null);
      pushToast(`Saved verified recovery copy "${copyName}" in vault`, 'success');
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Could not save new vault file.',
        'error',
      );
    }
  }, [latestStateRef, saveFailure?.outputBytes, activePassword, fileName, createFileFromBytes, folderId, pushToast]);

  const handleDismissSaveFailure = useCallback(() => {
    setSaveFailure(null);
  }, []);

  // §3 One-click Undo save (restores previous verified version stored before last successful save)
  const handleUndoLastSave = useCallback(async () => {
    const prev = getPreviousSavedVersion(fileId);
    if (!prev) {
      setUndoSaveAvailable(false);
      pushToast('No previous saved version is available to restore.', 'info');
      return;
    }
    try {
      const prevBytes = new Uint8Array(await prev.blob.arrayBuffer());
      const verification = await verifyPdfBytes(prevBytes, {
        allowPageCountChange: true,
        expectPassword: activePassword,
      });
      if (!verification.ok) {
        pushToast(
          `Could not restore previous save: ${verification.reason ?? 'verification failed'}`,
          'error',
        );
        return;
      }
      const adapter = createDefaultAtomicPersistAdapter(saveTabBlob);
      const persistRes = await atomicPersist(
        fileId,
        prev.blob,
        {
          subtitle: `${fileName} (${verification.pageCount || numPages || 1} pages)`,
          lastPage: latestStateRef.current.currentPage,
        },
        adapter,
      );
      if (!persistRes.ok) {
        pushToast(persistRes.error || 'Could not restore previous saved version.', 'error');
        return;
      }
      clearPreviousSavedVersion(fileId);
      setUndoSaveAvailable(false);
      try {
        const imported = await readPdfAnnotationsFromBytes(prevBytes);
        useEditStore.getState().hydratePdfAnnotations(fileId, imported);
      } catch {
        useEditStore.getState().hydratePdfAnnotations(fileId, []);
      }
      setPdfBytes(prevBytes);
      setSaveFailure(null);
      pushToast('Restored previous saved version', 'success');
      announceSr('Restored previous saved version');
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Could not undo last save.',
        'error',
      );
    }
  }, [fileId, activePassword, saveTabBlob, fileName, numPages, latestStateRef, setPdfBytes, pushToast, announceSr]);

  // Verified helper for creating any new PDF in the vault (Organize, Convert, OCR, Optimize, Thumbnails)
  const handleCreateVerifiedPdf = useCallback(
    async (
      name: string,
      moduleType: 'pdf' | 'docs' | 'sheets' | 'slides',
      bytes: Uint8Array,
      targetFolderId: string | null,
      openAfter = true,
    ) => {
      if (moduleType === 'pdf') {
        const verification = await verifyPdfBytes(bytes, {allowPageCountChange: true});
        if (!verification.ok) {
          const msg = `Blocked saving invalid PDF "${name}": ${verification.reason ?? 'verification failed'}`;
          pushToast(msg, 'error');
          throw new Error(msg);
        }
      }
      return createFileFromBytes(name, moduleType, bytes, targetFolderId, openAfter);
    },
    [createFileFromBytes, pushToast],
  );

  // Phase 5: Save As Copy (never overwrite the original file in the vault) — verified before write
  const handleSaveEditableCopy = useCallback(async () => {
    setSaveMenuOpen(false);
    const state = latestStateRef.current;
    if (!state.pdfBytes) return;

    const base = fileName.replace(/\.pdf$/i, '');
    const copyName = `${base} (Copy).pdf`;
    const sourceBytes = state.pdfBytes;

    const res = await runVerifiedSave({
      fileId: `${fileId}:copy`,
      compute: async () => {
        const baseBytes = activePassword
          ? await decryptPdfWithQpdf(sourceBytes, activePassword)
          : sourceBytes;
        const built = await buildPendingPdfBytes(baseBytes, fileId, state, 'editable');
        return built.bytes;
      },
      verifyOpts: {
        expectedPages: numPages > 0 ? numPages : undefined,
      },
      persist: async (verifiedBytes) => {
        try {
          await createFileFromBytes(copyName, 'pdf', verifiedBytes, folderId, true);
          return {ok: true, byteLength: verifiedBytes.byteLength};
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'Could not create PDF copy in vault.',
          };
        }
      },
      commitUiState: () => undefined,
    });

    if (res.ok) {
      pushToast(`Saved copy "${copyName}" — original untouched`, 'success');
      announceSr(PDF_UI_STRINGS.announcements.savedCopy(copyName));
    } else if (res.stage === 'blocked') {
      if (res.blockedReason) pushToast(res.blockedReason, 'warning');
    } else {
      pushToast(res.error || 'Could not save a copy of this PDF.', 'error');
    }
  }, [
    setSaveMenuOpen,
    latestStateRef,
    fileName,
    fileId,
    activePassword,
    numPages,
    createFileFromBytes,
    folderId,
    pushToast,
    announceSr,
  ]);

  // Save a separate flattened copy into the local vault (verified before write)
  const handleSaveFlattenedCopy = useCallback(async () => {
    setSaveMenuOpen(false);
    const state = latestStateRef.current;
    if (!state.pdfBytes) return;

    const base = fileName.replace(/\.pdf$/i, '');
    const copyName = `${base} (Flattened).pdf`;
    const sourceBytes = state.pdfBytes;

    const res = await runVerifiedSave({
      fileId: `${fileId}:flat-copy`,
      compute: async () => {
        const baseBytes = activePassword
          ? await decryptPdfWithQpdf(sourceBytes, activePassword)
          : sourceBytes;
        const built = await buildPendingPdfBytes(baseBytes, fileId, state, 'flattened');
        return built.bytes;
      },
      verifyOpts: {
        expectedPages: numPages > 0 ? numPages : undefined,
      },
      captureSnapshot: () =>
        safetyRecovery.captureSnapshot('Before Save Flattened Copy', sourceBytes),
      persist: async (verifiedBytes) => {
        try {
          await createFileFromBytes(copyName, 'pdf', verifiedBytes, folderId, true);
          return {ok: true, byteLength: verifiedBytes.byteLength};
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'Could not save flattened PDF copy.',
          };
        }
      },
      commitUiState: () => undefined,
    });

    if (res.ok) {
      pushToast(`Saved flattened copy "${copyName}"`, 'success');
      announceSr(PDF_UI_STRINGS.announcements.savedCopy(copyName));
    } else if (res.stage === 'blocked') {
      if (res.blockedReason) pushToast(res.blockedReason, 'warning');
    } else {
      pushToast(res.error || 'Could not generate flattened PDF copy.', 'error');
    }
  }, [
    setSaveMenuOpen,
    latestStateRef,
    fileName,
    fileId,
    activePassword,
    numPages,
    safetyRecovery,
    createFileFromBytes,
    folderId,
    pushToast,
    announceSr,
  ]);

  // Export a flattened PDF file directly to the device (ideal for printing/sharing)
  const handleExportFlattenedToDevice = useCallback(async () => {
    setSaveMenuOpen(false);
    const state = latestStateRef.current;
    if (!state.pdfBytes) return;
    try {
      const baseBytes = activePassword
        ? await decryptPdfWithQpdf(state.pdfBytes, activePassword)
        : state.pdfBytes;
      const built = await buildPendingPdfBytes(baseBytes, fileId, state, 'flattened');
      const check = await verifyPdfBytes(built.bytes, {
        expectedPages: numPages > 0 ? numPages : undefined,
      });
      if (!check.ok) {
        pushToast(check.reason || 'Flattened PDF failed verification before export.', 'error');
        return;
      }
      const base = fileName.replace(/\.pdf$/i, '');
      triggerBrowserDownload(
        new Blob([new Uint8Array(built.bytes)], {type: 'application/pdf'}),
        `${base}-flattened.pdf`,
      );
      pushToast('Exported flattened PDF for print/sharing', 'success');
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Could not export flattened PDF.',
        'error',
      );
    }
  }, [activePassword, fileId, fileName, latestStateRef, numPages, setSaveMenuOpen, pushToast]);

  // Register binary save handler so WorkspaceView's 5s autosave and Export use it safely
  useEffect(() => {
    registerBinarySaveHandler(fileId, () => commitSaveToVault(true, 'editable'));
    return () => {
      registerBinarySaveHandler(fileId, null);
    };
  }, [fileId, registerBinarySaveHandler, commitSaveToVault]);

  const pushSnapshot = useCallback(() => {
    if (!pdfBytes || mode !== 'edit') return;
    const currentAnns = useEditStore.getState().docs[fileId]?.history.present.annotations ?? [];
    setPast((prev) => [...prev.slice(-24), {bytes: pdfBytes, annotations: currentAnns}]);
    setFuture([]);
    markTabDirty(fileId, true);
  }, [pdfBytes, markTabDirty, fileId, mode]);

  // Verified in-memory byte replacement (Organize, Forms, Overlays, Security, Optimize, Redact, etc.)
  const handleApplyNewBytes = useCallback(
    async (
      nextBytes: Uint8Array,
      summary: string,
      nextPassword?: string,
    ): Promise<boolean> => {
      if (mode !== 'edit') return false;
      const lower = summary.toLowerCase();
      const shouldSnapshot = Boolean(
        pdfBytes &&
          (lower.includes('redact') ||
            lower.includes('flatten') ||
            lower.includes('optimiz') ||
            lower.includes('compress') ||
            lower.includes('scrub')),
      );
      const resolvedPassword =
        nextPassword !== undefined || lower.includes('remove') ? nextPassword : activePassword;

      const res = await runVerifiedSave({
        fileId: `${fileId}:apply`,
        allowDuringBackgroundJob: true,
        compute: async () => nextBytes,
        verifyOpts: {
          allowPageCountChange: true,
          expectPassword: resolvedPassword,
        },
        captureSnapshot:
          shouldSnapshot && pdfBytes
            ? () =>
                safetyRecovery.captureSnapshot(
                  `Auto backup before: ${summary.slice(0, 48)}`,
                  pdfBytes,
                )
            : undefined,
        commitUiState: (verifiedBytes) => {
          pushSnapshot();
          if (nextPassword !== undefined || lower.includes('remove')) {
            setActivePassword(nextPassword);
            if (!nextPassword) setPasswordDraftNotice(false);
          }
          setPdfBytes(verifiedBytes);
        },
      });

      if (!res.ok) {
        pushToast(
          `Blocked applying "${summary}": ${res.error ?? 'PDF verification failed.'}`,
          'error',
        );
        return false;
      }

      pushToast(summary, 'success');
      announceSr(summary);
      return true;
    },
    [
      mode,
      pdfBytes,
      activePassword,
      fileId,
      safetyRecovery,
      pushSnapshot,
      setActivePassword,
      setPdfBytes,
      pushToast,
      announceSr,
    ],
  );

  const handleRestoreSnapshot = useCallback(
    async (snap: PdfVersionSnapshotMeta) => {
      const bytes = await safetyRecovery.loadSnapshotBytes(snap.id);
      if (!bytes) {
        pushToast('Snapshot bytes could not be loaded from local storage.', 'error');
        return;
      }
      const check = await verifyPdfBytes(bytes, {
        allowPageCountChange: true,
        expectPassword: activePassword,
      });
      if (!check.ok) {
        pushToast(
          `Snapshot failed integrity check: ${check.reason ?? 'invalid PDF'}`,
          'error',
        );
        return;
      }
      if (!isEditing) onEnterEdit();
      if (pdfBytes) {
        await safetyRecovery.captureSnapshot(`Before restoring "${snap.label.slice(0, 32)}"`, pdfBytes);
      }
      try {
        const imported = await readPdfAnnotationsFromBytes(bytes);
        useEditStore.getState().hydratePdfAnnotations(fileId, imported);
      } catch {
        useEditStore.getState().hydratePdfAnnotations(fileId, []);
      }
      setPdfBytes(bytes);
      markTabDirty(fileId, true);
      const msg = snap.isOriginal
        ? PDF_UI_STRINGS.announcements.revertedOriginal
        : PDF_UI_STRINGS.announcements.snapshotRestored(snap.label);
      pushToast(msg, 'success');
      announceSr(msg);
    },
    [
      safetyRecovery,
      activePassword,
      isEditing,
      onEnterEdit,
      pdfBytes,
      fileId,
      setPdfBytes,
      markTabDirty,
      pushToast,
      announceSr,
    ],
  );

  const handleRevertToOriginal = useCallback(async () => {
    const orig = safetyRecovery.snapshots.find((s) => s.isOriginal);
    if (!orig) {
      pushToast('Original baseline snapshot is not available for this document.', 'info');
      return;
    }
    await handleRestoreSnapshot(orig);
  }, [safetyRecovery.snapshots, handleRestoreSnapshot, pushToast]);

  const handleAutoDetectLinks = useCallback(async () => {
    if (!pdfDoc || mode !== 'edit') return;
    try {
      const detected = await detectUrlsInPdfDocument(pdfDoc);
      if (detected.length === 0) {
        pushToast('No plain-text URLs or email addresses were detected in this PDF.', 'info');
        return;
      }
      const store = useEditStore.getState();
      const existing = store.docs[fileId]?.history.present.annotations ?? [];
      const toAdd = detected
        .filter((d) => {
          return !existing.some(
            (a) =>
              a.tool === 'link' &&
              a.pageIndex === d.pageIndex &&
              a.linkTarget?.type === 'url' &&
              a.linkTarget.value === d.url &&
              Math.abs(a.x - d.bbox.x) < 0.04 &&
              Math.abs(a.y - d.bbox.y) < 0.04,
          );
        })
        .map((d) => ({
          pageIndex: d.pageIndex,
          tool: 'link' as const,
          x: d.bbox.x,
          y: d.bbox.y,
          width: d.bbox.width,
          height: d.bbox.height,
          color: '#2563EB',
          opacity: 0.9,
          strokeWidth: 1,
          linkTarget: {type: 'url' as const, value: d.url},
          text: d.label,
        }));
      if (toAdd.length === 0) {
        pushToast('All detected URLs and emails already have clickable links.', 'info');
        return;
      }
      store.addAnnotations(fileId, toAdd);
      pushToast(
        `Created ${toAdd.length} clickable link${toAdd.length > 1 ? 's' : ''} from detected URLs/emails`,
        'success',
      );
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Failed to scan document for links.',
        'error',
      );
    }
  }, [pdfDoc, mode, fileId, pushToast]);

  const handleCommitContentEdits = useCallback(async () => {
    if (mode !== 'edit' || !pdfBytes || committingContentEdits) return;
    if (activePassword) {
      setPasswordSaveModal({open: true, saveMode: 'editable', busy: false});
      return;
    }
    const store = useEditStore.getState();
    const docEdit = store.docs[fileId];
    const currentAnns = docEdit?.history.present.annotations ?? [];
    const currentTextEdits = docEdit?.history.present.textEdits ?? [];
    const currentImageEdits = docEdit?.history.present.imageEdits ?? [];
    const contentAnns = currentAnns.filter((a) => a.tool === 'add-text' || a.tool === 'whiteout');
    const totalCount = currentTextEdits.length + currentImageEdits.length + contentAnns.length;
    if (totalCount === 0) return;

    setCommittingContentEdits(true);
    try {
      const res = await runVerifiedSave({
        fileId: `${fileId}:content`,
        compute: async () => {
          let nextBytes = pdfBytes;
          if (currentTextEdits.length > 0 || contentAnns.length > 0) {
            nextBytes = await applyTextEditsToPdfBytes(nextBytes, currentTextEdits, contentAnns);
          }
          if (currentImageEdits.length > 0) {
            nextBytes = await applyImageEditsToPdfBytes(nextBytes, currentImageEdits);
          }
          return nextBytes;
        },
        verifyOpts: {
          expectedPages: numPages > 0 ? numPages : undefined,
        },
        captureSnapshot: () =>
          safetyRecovery.captureSnapshot('Auto backup before Content Edits', pdfBytes),
        commitUiState: (verifiedBytes) => {
          pushSnapshot();
          store.clearTextEdits(fileId);
          store.clearImageEdits(fileId);
          if (contentAnns.length > 0) {
            store.replaceAnnotations(
              fileId,
              currentAnns.filter((a) => a.tool !== 'add-text' && a.tool !== 'whiteout'),
              false,
            );
          }
          setPdfBytes(verifiedBytes);
          markTabDirty(fileId, true);
        },
      });

      if (res.ok) {
        pushToast(
          `Applied ${totalCount} content edit${totalCount > 1 ? 's' : ''} into PDF page streams`,
          'success',
        );
      } else if (res.stage === 'blocked') {
        if (res.blockedReason) pushToast(res.blockedReason, 'warning');
      } else {
        setSaveFailure({
          message: res.error || 'Failed to verify and commit content edits.',
          isQuotaError: Boolean(res.isQuotaError),
          unverified: res.unverified,
          outputBytes: res.outputBytes,
          saveMode: 'editable',
        });
        pushToast("Couldn't apply content edits — your edits are still here.", 'error');
      }
    } finally {
      setCommittingContentEdits(false);
    }
  }, [
    mode,
    pdfBytes,
    committingContentEdits,
    activePassword,
    fileId,
    numPages,
    safetyRecovery,
    pushSnapshot,
    setPdfBytes,
    markTabDirty,
    pushToast,
  ]);

  const handleUndo = useCallback(() => {
    if (mode !== 'edit') return;
    const store = useEditStore.getState();
    if (store.canUndoDoc(fileId)) {
      store.undo(fileId);
      markTabDirty(fileId, true);
      announceSr(PDF_UI_STRINGS.announcements.undoApplied);
      return;
    }
    if (past.length === 0 || !pdfBytes) return;
    const prev = past[past.length - 1];
    const currentAnns = store.docs[fileId]?.history.present.annotations ?? [];
    setFuture((f) => [{bytes: pdfBytes, annotations: currentAnns}, ...f.slice(0, 24)]);
    setPast((p) => p.slice(0, -1));
    setPdfBytes(prev.bytes);
    store.replaceAnnotations(fileId, prev.annotations, false);
    markTabDirty(fileId, true);
    announceSr(PDF_UI_STRINGS.announcements.undoApplied);
  }, [mode, past, pdfBytes, setPdfBytes, markTabDirty, fileId, announceSr]);

  const handleRedo = useCallback(() => {
    if (mode !== 'edit') return;
    const store = useEditStore.getState();
    if (store.canRedoDoc(fileId)) {
      store.redo(fileId);
      markTabDirty(fileId, true);
      announceSr(PDF_UI_STRINGS.announcements.redoApplied);
      return;
    }
    if (future.length === 0 || !pdfBytes) return;
    const next = future[0];
    const currentAnns = store.docs[fileId]?.history.present.annotations ?? [];
    setPast((p) => [...p.slice(-24), {bytes: pdfBytes, annotations: currentAnns}]);
    setFuture((f) => f.slice(1));
    setPdfBytes(next.bytes);
    store.replaceAnnotations(fileId, next.annotations, false);
    markTabDirty(fileId, true);
    announceSr(PDF_UI_STRINGS.announcements.redoApplied);
  }, [mode, future, pdfBytes, setPdfBytes, markTabDirty, fileId, announceSr]);

  const handlePrint = useCallback(async () => {
    if (!pdfBytes) return;
    if (isEditing && tabDirty) {
      await commitSaveToVault(true, 'editable');
    }
    const baseBytes = latestStateRef.current.pdfBytes ?? pdfBytes;
    const currentAnns = useEditStore.getState().docs[fileId]?.history.present.annotations ?? [];
    const bakeableAnns = currentAnns.filter((a) => a.tool !== 'redact');
    let bytesToPrint = baseBytes;
    if (!activePassword && (bakeableAnns.length > 0 || hasActiveOverlays)) {
      try {
        bytesToPrint = await savePdfHybrid(baseBytes, bakeableAnns, {
          mode: 'flattened',
          watermark,
          headerFooter,
          pageNumbers,
        });
      } catch {
        bytesToPrint = baseBytes;
      }
    }
    const url = URL.createObjectURL(
      new Blob([new Uint8Array(bytesToPrint)], {type: 'application/pdf'}),
    );
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.src = url;
    document.body.appendChild(iframe);
    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        pushToast('Use Export to download and print on this browser.', 'info');
      }
      window.setTimeout(() => {
        iframe.remove();
        URL.revokeObjectURL(url);
      }, 60_000);
    };
  }, [
    pdfBytes,
    isEditing,
    tabDirty,
    commitSaveToVault,
    latestStateRef,
    fileId,
    activePassword,
    hasActiveOverlays,
    watermark,
    headerFooter,
    pageNumbers,
    pushToast,
  ]);

  return {
    past,
    future,
    committingContentEdits,
    savingInProgress,
    saveFailure,
    passwordSaveModal,
    passwordDraftNotice,
    undoSaveAvailable,
    resetBinaryHistory,
    commitSaveToVault,
    handleSaveEditableCopy,
    handleSaveFlattenedCopy,
    handleExportFlattenedToDevice,
    handleApplyNewBytes,
    handleCreateVerifiedPdf,
    handleRestoreSnapshot,
    handleRevertToOriginal,
    handleAutoDetectLinks,
    handleCommitContentEdits,
    handlePasswordSaveDecryptedCopy,
    handlePasswordSaveReencrypted,
    handlePasswordSaveCancel,
    handleRetrySave,
    handleDownloadRecoveryCopy,
    handleSaveAsNewVaultFile,
    handleDismissSaveFailure,
    handleUndoLastSave,
    handleUndo,
    handleRedo,
    handlePrint,
  };
}
