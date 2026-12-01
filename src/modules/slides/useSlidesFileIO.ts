import {useCallback, useEffect, useState, type RefObject} from 'react';
import {saveBlobToDevice} from '../../core/file-io/fileSystemAccess';
import {getDocMeta, loadFileBlob} from '../../core/storage/fileRepository';
import {useWorkspaceStore} from '../../core/workspace/useWorkspaceStore';
import type {SlidesCanvasHandle} from './SlidesCanvas';
import type {StoredCustomFont} from './slidesCustomFonts';
import {migrateDeck} from './slidesMigrate';
import {
  buildDeckPreviewText,
  buildPersistedSlidesMeta,
  createBlankDeck,
  deckToPdfBytes,
  deckToPptxWithReport,
  pptxBytesToDeck,
} from './slidesPure';
import {saveSlidesAtomically} from './slidesRecovery';
import type {
  PersistedSlidesMeta,
  PresentationDeck,
  SlidesExportFidelityReport,
} from './slidesTypes';
import {useSlidesStore} from './useSlidesStore';

export interface SlidesSaveErrorState {
  message: string;
  failedAt: number;
}

export interface UseSlidesFileIOParams {
  fileId: string;
  fileName: string;
  discardNonce?: number;
  activeSlideIndex: number;
  canvasRef: RefObject<SlidesCanvasHandle | null>;
  customFonts?: StoredCustomFont[];
  onFidelityReport?: (report: SlidesExportFidelityReport) => void;
}

export function useSlidesFileIO({
  fileId,
  fileName,
  discardNonce,
  activeSlideIndex,
  canvasRef,
  customFonts,
  onFidelityReport,
}: UseSlidesFileIOParams) {
  const {
    markTabDirty,
    registerBinarySaveHandler,
    saveTabBlob,
    createFileFromBytes,
    pushToast,
  } = useWorkspaceStore();

  const [loadingDeck, setLoadingDeck] = useState(true);
  const [savingDeck, setSavingDeck] = useState(false);
  const [saveError, setSaveError] = useState<SlidesSaveErrorState | null>(null);

  // Hydrate deck from Dexie metadata or PPTX binary via safe migrateDeck
  useEffect(() => {
    let cancelled = false;
    setLoadingDeck(true);
    setSaveError(null);

    (async () => {
      try {
        const [meta, blob] = await Promise.all([
          getDocMeta<PersistedSlidesMeta>(fileId),
          loadFileBlob(fileId),
        ]);
        if (cancelled) return;

        let loadedDeck: PresentationDeck;
        if (meta && meta.deck) {
          const migrated = migrateDeck(meta, fileName);
          loadedDeck = migrated.deck;
          if (migrated.recoveredFromError) {
            pushToast('Recovered presentation from damaged metadata into a clean deck.', 'info');
          }
        } else if (blob && blob.size > 0) {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const parsed = await pptxBytesToDeck(bytes, fileName);
          loadedDeck = migrateDeck(parsed, fileName).deck;
        } else {
          loadedDeck = migrateDeck(createBlankDeck(fileName), fileName).deck;
        }

        if (cancelled) return;
        const store = useSlidesStore.getState();
        store.initDoc(fileId, loadedDeck);
        if (typeof window !== 'undefined') {
          if (window.innerWidth < 768 && store.docs[fileId]?.showFilmstrip) {
            store.toggleFilmstrip(fileId);
          }
          if (window.innerWidth < 1180 && store.docs[fileId]?.showInspector) {
            store.toggleInspector(fileId);
          }
        }
      } catch (err) {
        if (!cancelled) {
          pushToast(
            err instanceof Error ? err.message : 'Unable to open presentation.',
            'error',
          );
          useSlidesStore.getState().initDoc(fileId, createBlankDeck(fileName));
        }
      } finally {
        if (!cancelled) setLoadingDeck(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [fileId, fileName, discardNonce, pushToast]);

  // Verified atomic save (temp meta + round-trip verify + PPTX ZIP/XML verify + commit)
  // Never clears dirty flag before persistence succeeds; surfaces persistent error banner on failure.
  const persistDeck = useCallback(
    async (silent = false): Promise<boolean> => {
      const session = useSlidesStore.getState().docs[fileId];
      if (!session) return false;
      setSavingDeck(true);
      try {
        const previewText = buildDeckPreviewText(session.deck);
        await saveSlidesAtomically({
          fileId,
          deck: session.deck,
          writePptxBlob: async (bytes) => {
            const pptxBlob = new Blob([bytes.buffer as ArrayBuffer], {
              type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            });
            await saveTabBlob(fileId, pptxBlob, previewText);
          },
        });
        useSlidesStore.getState().markSaved(fileId);
        markTabDirty(fileId, false);
        setSaveError(null);
        if (!silent) pushToast(`Saved ${fileName}`, 'success');
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save presentation.';
        setSaveError({message: msg, failedAt: Date.now()});
        pushToast(msg, 'error');
        return false;
      } finally {
        setSavingDeck(false);
      }
    },
    [fileId, fileName, markTabDirty, pushToast, saveTabBlob],
  );

  // Register workspace save handler so global Save/Done uses the same verified atomic save
  useEffect(() => {
    registerBinarySaveHandler(fileId, async () => {
      const ok = await persistDeck(true);
      if (!ok) {
        throw new Error('Presentation save failed. Your edits are preserved in memory.');
      }
    });
    return () => registerBinarySaveHandler(fileId, null);
  }, [fileId, persistDeck, registerBinarySaveHandler]);

  const downloadRecoveryCopy = useCallback(async () => {
    const session = useSlidesStore.getState().docs[fileId];
    if (!session) return;
    const baseName = session.deck.title.replace(/\.(pptx|pdf|png|svg|json)$/i, '') || 'Presentation';
    try {
      const {bytes} = await deckToPptxWithReport(session.deck, {includeHiddenSlides: true});
      await saveBlobToDevice(
        new Blob([bytes.buffer as ArrayBuffer], {
          type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        }),
        `${baseName}-recovery.pptx`,
        'slides',
      );
      pushToast(`Downloaded recovery copy ${baseName}-recovery.pptx`, 'success');
    } catch {
      // Fall back to raw JSON deck snapshot if PPTX generation itself failed
      const jsonText = JSON.stringify(buildPersistedSlidesMeta(session.deck), null, 2);
      await saveBlobToDevice(
        new Blob([jsonText], {type: 'application/json'}),
        `${baseName}-recovery.json`,
        'slides',
      );
      pushToast(`Downloaded JSON recovery snapshot ${baseName}-recovery.json`, 'info');
    }
  }, [fileId, pushToast]);

  const handleExportFormat = useCallback(
    async (
      format: 'pptx' | 'pdf' | 'png' | 'svg',
      destination: 'device' | 'vault',
      opts?: {includeHiddenSlides?: boolean},
    ) => {
      const d = useSlidesStore.getState().docs[fileId];
      if (!d) return;
      const baseName = d.deck.title.replace(/\.(pptx|pdf|png|svg)$/i, '') || 'Presentation';
      try {
        if (format === 'pptx') {
          const {bytes, report} = await deckToPptxWithReport(d.deck, {
            includeHiddenSlides: opts?.includeHiddenSlides ?? false,
          });
          if (destination === 'vault') {
            await createFileFromBytes(`${baseName}.pptx`, 'slides', bytes);
            pushToast(`Saved ${baseName}.pptx to vault`, 'success');
          } else {
            await saveBlobToDevice(
              new Blob([bytes.buffer as ArrayBuffer], {
                type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
              }),
              `${baseName}.pptx`,
              'slides',
            );
            pushToast(`Exported ${baseName}.pptx`, 'success');
          }
          if (report.approximations.length > 0 && onFidelityReport) {
            onFidelityReport(report);
          }
        } else if (format === 'pdf') {
          const bytes = await deckToPdfBytes(d.deck, {
            includeHiddenSlides: opts?.includeHiddenSlides ?? false,
            customFonts: customFonts?.map((f) => ({
              family: f.family,
              format: f.format,
              bytes: f.bytes,
            })),
          });
          if (destination === 'vault') {
            await createFileFromBytes(`${baseName}.pdf`, 'pdf', bytes);
            pushToast(`Saved ${baseName}.pdf to vault`, 'success');
          } else {
            await saveBlobToDevice(
              new Blob([bytes.buffer as ArrayBuffer], {type: 'application/pdf'}),
              `${baseName}.pdf`,
              'pdf',
            );
            pushToast(`Exported ${baseName}.pdf`, 'success');
          }
        } else if (format === 'svg') {
          const {slideToSvgString} = await import('./slidesSvgExport');
          const activeSlide =
            d.deck.slides[activeSlideIndex] ?? d.deck.slides[0];
          const svgText = slideToSvgString(
            activeSlide,
            activeSlideIndex,
            d.deck.slides.length,
            d.deck,
          );
          await saveBlobToDevice(
            new Blob([svgText], {type: 'image/svg+xml;charset=utf-8'}),
            `${baseName}-slide-${activeSlideIndex + 1}.svg`,
            'slides',
          );
          pushToast(`Saved Slide ${activeSlideIndex + 1} SVG`, 'success');
        } else {
          const dataUrl = canvasRef.current?.exportPngDataUrl();
          if (!dataUrl) {
            pushToast('Switch to Normal view to export the active slide PNG.', 'info');
            return;
          }
          const resp = await fetch(dataUrl);
          const blob = await resp.blob();
          await saveBlobToDevice(blob, `${baseName}-slide-${activeSlideIndex + 1}.png`, 'slides');
          pushToast(`Saved Slide ${activeSlideIndex + 1} PNG`, 'success');
        }
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Export failed.', 'error');
      }
    },
    [activeSlideIndex, canvasRef, createFileFromBytes, customFonts, fileId, onFidelityReport, pushToast],
  );

  return {
    loadingDeck,
    savingDeck,
    saveError,
    dismissSaveError: () => setSaveError(null),
    persistDeck,
    downloadRecoveryCopy,
    handleExportFormat,
  };
}
