import {useCallback, useEffect, useState} from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import type {TabMode} from '../../core/types';
import {savePdfHybrid} from './pdfAnnotWriter';
import {readPdfAnnotationsFromBytes} from './pdfAnnotReader';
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

  const resetBinaryHistory = useCallback(() => {
    setPast([]);
    setFuture([]);
  }, []);

  // Persist current PDF bytes using Hybrid Save Pipeline (default: 'editable' real PDF annotations)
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
      const bakeableAnns = currentAnns.filter(
        (a) => a.tool !== 'redact' && a.tool !== 'add-text' && a.tool !== 'whiteout',
      );
      const remainingRedacts = currentAnns.filter((a) => a.tool === 'redact');
      const needsRewrite =
        Boolean(docEdit?.dirty) || overlaysActive || hasContentEdits || saveMode === 'flattened';

      let outputBytes = state.pdfBytes;
      if (needsRewrite) {
        try {
          if (activePassword) {
            if (!silent) {
              pushToast('Remove password protection first to save annotations into this PDF.', 'warning');
            }
          } else {
            let workingBytes = state.pdfBytes;
            if (currentTextEdits.length > 0 || contentAnns.length > 0) {
              workingBytes = await applyTextEditsToPdfBytes(
                workingBytes,
                currentTextEdits,
                contentAnns,
              );
            }
            if (currentImageEdits.length > 0) {
              workingBytes = await applyImageEditsToPdfBytes(workingBytes, currentImageEdits);
            }
            outputBytes = await savePdfHybrid(workingBytes, bakeableAnns, {
              mode: saveMode,
              watermark: state.watermark,
              headerFooter: state.headerFooter,
              pageNumbers: state.pageNumbers,
            });
            setPdfBytes(outputBytes);
            if (hasContentEdits) {
              storeState.clearTextEdits(fileId);
              storeState.clearImageEdits(fileId);
              if (contentAnns.length > 0) {
                const kept = currentAnns.filter(
                  (a) => a.tool !== 'add-text' && a.tool !== 'whiteout',
                );
                storeState.replaceAnnotations(
                  fileId,
                  saveMode === 'flattened' ? remainingRedacts : kept,
                  false,
                );
              }
            } else if (saveMode === 'flattened') {
              storeState.replaceAnnotations(fileId, remainingRedacts, false);
            }
            storeState.markClean(fileId);
            if (overlaysActive) {
              setWatermark((w) => ({...w, enabled: false}));
              setHeaderFooter((h) => ({...h, enabled: false}));
              setPageNumbers((p) => ({...p, enabled: false}));
            }
          }
        } catch (err) {
          pushToast(
            err instanceof Error ? err.message : 'Could not save annotations into PDF.',
            'error',
          );
          return;
        }
      }

      const blob = new Blob([new Uint8Array(outputBytes)], {type: 'application/pdf'});
      const ok = await saveTabBlob(
        fileId,
        blob,
        `${fileName} (${numPages || 1} pages)`,
        state.currentPage,
      );
      if (ok && !silent) {
        void safetyRecovery.clearRecoveryDraft();
        const saveMsg =
          saveMode === 'flattened'
            ? PDF_UI_STRINGS.announcements.savedFlattened
            : PDF_UI_STRINGS.announcements.savedEditable;
        pushToast(saveMsg, 'success');
        announceSr(saveMsg);
      } else if (ok && silent) {
        void safetyRecovery.clearRecoveryDraft();
      }
    },
    [
      mode,
      fileId,
      fileName,
      numPages,
      activePassword,
      latestStateRef,
      setPdfBytes,
      setWatermark,
      setHeaderFooter,
      setPageNumbers,
      saveTabBlob,
      pushToast,
      safetyRecovery,
      announceSr,
    ],
  );

  // Phase 5: Save As Copy (never overwrite the original file in the vault)
  const handleSaveEditableCopy = useCallback(async () => {
    setSaveMenuOpen(false);
    const state = latestStateRef.current;
    if (!state.pdfBytes) return;
    try {
      const currentAnns = useEditStore.getState().docs[fileId]?.history.present.annotations ?? [];
      const writableAnns = currentAnns.filter((a) => a.tool !== 'redact');
      const copyBytes = activePassword
        ? state.pdfBytes
        : await savePdfHybrid(state.pdfBytes, writableAnns, {
            mode: 'editable',
            watermark: state.watermark,
            headerFooter: state.headerFooter,
            pageNumbers: state.pageNumbers,
          });
      const base = fileName.replace(/\.pdf$/i, '');
      const copyName = `${base} (Copy).pdf`;
      await createFileFromBytes(copyName, 'pdf', copyBytes, folderId, true);
      pushToast(`Saved copy "${copyName}" — original untouched`, 'success');
      announceSr(PDF_UI_STRINGS.announcements.savedCopy(copyName));
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Could not save a copy of this PDF.',
        'error',
      );
    }
  }, [activePassword, fileId, fileName, folderId, latestStateRef, setSaveMenuOpen, createFileFromBytes, pushToast, announceSr]);

  // Save a separate flattened copy into the local vault (keeps working document editable)
  const handleSaveFlattenedCopy = useCallback(async () => {
    setSaveMenuOpen(false);
    const state = latestStateRef.current;
    if (!state.pdfBytes) return;
    if (activePassword) {
      pushToast('Remove password protection first to create a flattened copy.', 'warning');
      return;
    }
    try {
      await safetyRecovery.captureSnapshot('Before Save Flattened Copy', state.pdfBytes);
      const currentAnns = useEditStore.getState().docs[fileId]?.history.present.annotations ?? [];
      const bakeableAnns = currentAnns.filter((a) => a.tool !== 'redact');
      const flatBytes = await savePdfHybrid(state.pdfBytes, bakeableAnns, {
        mode: 'flattened',
        watermark: state.watermark,
        headerFooter: state.headerFooter,
        pageNumbers: state.pageNumbers,
      });
      const base = fileName.replace(/\.pdf$/i, '');
      const copyName = `${base} (Flattened).pdf`;
      await createFileFromBytes(copyName, 'pdf', flatBytes, folderId, true);
      pushToast(`Saved flattened copy "${copyName}"`, 'success');
      announceSr(PDF_UI_STRINGS.announcements.savedCopy(copyName));
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Could not generate flattened PDF copy.',
        'error',
      );
    }
  }, [activePassword, fileId, fileName, folderId, latestStateRef, setSaveMenuOpen, createFileFromBytes, pushToast, safetyRecovery, announceSr]);

  // Export a flattened PDF file directly to the device (ideal for printing/sharing)
  const handleExportFlattenedToDevice = useCallback(async () => {
    setSaveMenuOpen(false);
    const state = latestStateRef.current;
    if (!state.pdfBytes) return;
    try {
      const currentAnns = useEditStore.getState().docs[fileId]?.history.present.annotations ?? [];
      const bakeableAnns = currentAnns.filter((a) => a.tool !== 'redact');
      const flatBytes = activePassword
        ? state.pdfBytes
        : await savePdfHybrid(state.pdfBytes, bakeableAnns, {
            mode: 'flattened',
            watermark: state.watermark,
            headerFooter: state.headerFooter,
            pageNumbers: state.pageNumbers,
          });
      const base = fileName.replace(/\.pdf$/i, '');
      const url = URL.createObjectURL(new Blob([new Uint8Array(flatBytes)], {type: 'application/pdf'}));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${base}-flattened.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      pushToast('Exported flattened PDF for print/sharing', 'success');
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Could not export flattened PDF.',
        'error',
      );
    }
  }, [activePassword, fileId, fileName, latestStateRef, setSaveMenuOpen, pushToast]);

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

  const handleApplyNewBytes = useCallback(
    (nextBytes: Uint8Array, summary: string, nextPassword?: string) => {
      if (mode !== 'edit') return;
      const lower = summary.toLowerCase();
      if (
        pdfBytes &&
        (lower.includes('redact') ||
          lower.includes('flatten') ||
          lower.includes('optimiz') ||
          lower.includes('compress') ||
          lower.includes('scrub'))
      ) {
        void safetyRecovery.captureSnapshot(`Auto backup before: ${summary.slice(0, 48)}`, pdfBytes);
      }
      pushSnapshot();
      if (nextPassword !== undefined || lower.includes('remove')) {
        setActivePassword(nextPassword);
      }
      setPdfBytes(nextBytes);
      pushToast(summary, 'success');
      announceSr(summary);
    },
    [pushSnapshot, pushToast, mode, pdfBytes, setActivePassword, setPdfBytes, safetyRecovery, announceSr],
  );

  const handleRestoreSnapshot = useCallback(
    async (snap: PdfVersionSnapshotMeta) => {
      const bytes = await safetyRecovery.loadSnapshotBytes(snap.id);
      if (!bytes) {
        pushToast('Snapshot bytes could not be loaded from local storage.', 'error');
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
    [safetyRecovery, isEditing, onEnterEdit, pdfBytes, fileId, setPdfBytes, markTabDirty, pushToast, announceSr],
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
      pushToast('Remove password protection first to apply content edits.', 'warning');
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
      await safetyRecovery.captureSnapshot('Auto backup before Content Edits', pdfBytes);
      pushSnapshot();
      let nextBytes = pdfBytes;
      if (currentTextEdits.length > 0 || contentAnns.length > 0) {
        nextBytes = await applyTextEditsToPdfBytes(nextBytes, currentTextEdits, contentAnns);
      }
      if (currentImageEdits.length > 0) {
        nextBytes = await applyImageEditsToPdfBytes(nextBytes, currentImageEdits);
      }
      store.clearTextEdits(fileId);
      store.clearImageEdits(fileId);
      if (contentAnns.length > 0) {
        store.replaceAnnotations(
          fileId,
          currentAnns.filter((a) => a.tool !== 'add-text' && a.tool !== 'whiteout'),
          false,
        );
      }
      setPdfBytes(nextBytes);
      markTabDirty(fileId, true);
      pushToast(
        `Applied ${totalCount} content edit${totalCount > 1 ? 's' : ''} into PDF page streams`,
        'success',
      );
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Failed to commit content edits.',
        'error',
      );
    } finally {
      setCommittingContentEdits(false);
    }
  }, [mode, pdfBytes, committingContentEdits, activePassword, fileId, pushSnapshot, setPdfBytes, markTabDirty, pushToast, safetyRecovery]);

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
    resetBinaryHistory,
    commitSaveToVault,
    handleSaveEditableCopy,
    handleSaveFlattenedCopy,
    handleExportFlattenedToDevice,
    handleApplyNewBytes,
    handleRestoreSnapshot,
    handleRevertToOriginal,
    handleAutoDetectLinks,
    handleCommitContentEdits,
    handleUndo,
    handleRedo,
    handlePrint,
  };
}
