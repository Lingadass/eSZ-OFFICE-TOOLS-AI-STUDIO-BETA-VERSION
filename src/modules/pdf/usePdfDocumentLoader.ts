import {useCallback, useEffect, useRef, useState} from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import {getSetting, loadFileBlob, setSetting} from '../../core/storage/fileRepository';
import {ensurePdfJsWorker, ensureValidPdfBytes} from './pdfEngine';
import {readPdfAnnotationsFromBytes} from './pdfAnnotReader';
import type {PdfZoomMode} from './pdfTypes';
import {useEditStore} from './useEditStore';
import {
  type PdfOutlineItem,
  type PdfPageBaseSize,
  type PdfSearchMatch,
  extractPdfOutline,
  findTextOccurrences,
  getRememberedPdfZoomKey,
  loadAllPdfPageBaseSizes,
  parseRememberedPdfZoom,
  serializeRememberedPdfZoom,
} from './pdfViewerUtils';
import {
  type PdfDigitalSignatureInfo,
  detectPdfDigitalSignature,
} from './pdfSaveGuard';

const EMPTY_DIGITAL_SIGNATURE_INFO: PdfDigitalSignatureInfo = {
  hasSignedByteRange: false,
  signatureCount: 0,
  signerNames: [],
};

export interface UsePdfDocumentLoaderOptions {
  fileId: string;
  fileName: string;
  discardNonce: number;
  lastPage?: number;
  presentationMode: boolean;
  setHandTool: (v: boolean) => void;
  setPresentationMode: (v: boolean) => void;
  resetBinaryHistory: () => void;
  latestCurrentPageRef: React.MutableRefObject<number>;
  setCurrentPage: (p: number) => void;
  setPageInput: (v: string) => void;
  setScrollSignal: React.Dispatch<React.SetStateAction<number>>;
  zoomMode: PdfZoomMode;
  setZoomMode: React.Dispatch<React.SetStateAction<PdfZoomMode>>;
  zoom: number;
  setZoom: React.Dispatch<React.SetStateAction<number>>;
  jumpToPage: (pageNum: number) => void;
  pushToast: (msg: string, variant?: 'success' | 'error' | 'info' | 'warning') => void;
}

export function usePdfDocumentLoader(opts: UsePdfDocumentLoaderOptions) {
  const {
    fileId,
    fileName,
    discardNonce,
    lastPage,
    presentationMode,
    setHandTool,
    setPresentationMode,
    resetBinaryHistory,
    latestCurrentPageRef,
    setCurrentPage,
    setPageInput,
    setScrollSignal,
    zoomMode,
    setZoomMode,
    zoom,
    setZoom,
    jumpToPage,
    pushToast,
  } = opts;

  const passwordInputRef = useRef<HTMLInputElement | null>(null);
  const zoomHydratedFileIdRef = useRef<string | null>(null);
  const searchRunIdRef = useRef(0);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageBaseSizes, setPageBaseSizes] = useState<PdfPageBaseSize[]>([]);
  const [firstPageRendered, setFirstPageRendered] = useState(false);
  const [outline, setOutline] = useState<PdfOutlineItem[]>([]);

  const [passwordNeeded, setPasswordNeeded] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [activePassword, setActivePassword] = useState<string | undefined>(undefined);
  const [passwordAttemptNonce, setPasswordAttemptNonce] = useState(0);
  const [digitalSignatureInfo, setDigitalSignatureInfo] = useState<PdfDigitalSignatureInfo>(
    EMPTY_DIGITAL_SIGNATURE_INFO,
  );

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchExecutedQuery, setSearchExecutedQuery] = useState('');
  const [searchMatchCase, setSearchMatchCase] = useState(false);
  const [searchMatches, setSearchMatches] = useState<PdfSearchMatch[]>([]);
  const [searchHasRun, setSearchHasRun] = useState(false);
  const [searchIdx, setSearchIdx] = useState(0);
  const [searching, setSearching] = useState(false);

  // Load binary blob for this tab and hydrate editable PDF annotations
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setPasswordNeeded(false);
    setPasswordError(null);
    setPasswordInput('');
    setShowPassword(false);
    useEditStore.getState().resetDoc(fileId);
    resetBinaryHistory();
    setSearchMatches([]);
    setSearchExecutedQuery('');
    setSearchHasRun(false);
    setHandTool(false);
    setPresentationMode(false);
    setActivePassword(undefined);
    setDigitalSignatureInfo(EMPTY_DIGITAL_SIGNATURE_INFO);

    const loadInitial = async () => {
      try {
        const rawBlob = await loadFileBlob(fileId);
        if (cancelled) return;
        const blobToUse = rawBlob ?? new Blob([''], {type: 'application/pdf'});
        const validBytes = await ensureValidPdfBytes(blobToUse, fileName);
        if (cancelled) return;

        try {
          const imported = await readPdfAnnotationsFromBytes(validBytes);
          if (!cancelled) {
            useEditStore.getState().hydratePdfAnnotations(fileId, imported);
          }
        } catch {
          if (!cancelled) {
            useEditStore.getState().hydratePdfAnnotations(fileId, []);
          }
        }

        void detectPdfDigitalSignature(validBytes)
          .then((sigInfo) => {
            if (!cancelled) {
              setDigitalSignatureInfo(sigInfo);
            }
          })
          .catch(() => undefined);

        setPdfBytes(validBytes);
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Unable to open PDF file.');
          setLoading(false);
        }
      }
    };

    void loadInitial();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId, discardNonce]);

  // Remember zoom: hydrate per-document zoom preference on open
  useEffect(() => {
    let cancelled = false;
    zoomHydratedFileIdRef.current = null;

    const hydrateZoom = async () => {
      try {
        const storedRaw = await getSetting<string>(getRememberedPdfZoomKey(fileId), '');
        if (cancelled) return;
        const parsed = parseRememberedPdfZoom(storedRaw);
        if (parsed) {
          setZoomMode(parsed.zoomMode);
          setZoom(parsed.zoom);
        } else {
          setZoomMode('fit-width');
          setZoom(1.1);
        }
      } catch {
        // Fallback safely to default fit-width
      } finally {
        if (!cancelled) {
          zoomHydratedFileIdRef.current = fileId;
        }
      }
    };

    void hydrateZoom();
    return () => {
      cancelled = true;
    };
  }, [fileId, setZoom, setZoomMode]);

  // Remember zoom: persist zoomMode & zoom whenever the user adjusts zoom
  useEffect(() => {
    if (zoomHydratedFileIdRef.current !== fileId || presentationMode) return;
    const timer = window.setTimeout(() => {
      void setSetting(
        getRememberedPdfZoomKey(fileId),
        serializeRememberedPdfZoom({zoomMode, zoom}),
      );
    }, 180);
    return () => window.clearTimeout(timer);
  }, [fileId, zoomMode, zoom, presentationMode]);

  // Parse pdfBytes with pdf.js whenever bytes or activePassword changes
  useEffect(() => {
    if (!pdfBytes) return;
    const signal = {cancelled: false};
    ensurePdfJsWorker();

    const task = pdfjsLib.getDocument({
      data: new Uint8Array(pdfBytes),
      password: activePassword,
    });

    const openWithPdfJs = async () => {
      setLoading(true);
      setLoadError(null);
      setFirstPageRendered(false);
      setPageBaseSizes([]);
      try {
        const doc = await task.promise;
        if (signal.cancelled) {
          await task.destroy();
          return;
        }

        const initialPage = Math.min(
          doc.numPages,
          Math.max(1, latestCurrentPageRef.current || lastPage || 1),
        );

        const sizesPromise = loadAllPdfPageBaseSizes(doc, {
          signal,
          onFirstPageReady: (firstSize) => {
            if (signal.cancelled) return;
            const seeded = Array.from({length: doc.numPages}, () => ({...firstSize}));
            setPageBaseSizes(seeded);
            setPdfDoc(doc);
            setNumPages(doc.numPages);
            setPasswordNeeded(false);
            setPasswordError(null);
            setCurrentPage(initialPage);
            setPageInput(String(initialPage));
            if (initialPage === 1) {
              setLoading(false);
            }
          },
          onProgress: (allSizes) => {
            if (signal.cancelled) return;
            setPageBaseSizes(allSizes);
            if (initialPage > 1) {
              setLoading(false);
              setScrollSignal((s) => s + 1);
            }
          },
        });

        void extractPdfOutline(doc, 250).then((items) => {
          if (!signal.cancelled) setOutline(items);
        });

        await sizesPromise;
        if (!signal.cancelled) setLoading(false);
      } catch (err: unknown) {
        if (signal.cancelled) return;
        const pwErr = err as {name?: string; code?: number};
        if (pwErr?.name === 'PasswordException') {
          setPasswordNeeded(true);
          setLoadError(null);
          if (pwErr.code === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD) {
            setPasswordError('Incorrect password. Please try again.');
            setPasswordInput('');
            window.setTimeout(() => passwordInputRef.current?.focus(), 0);
          } else {
            setPasswordError(null);
          }
        } else {
          setLoadError(err instanceof Error ? err.message : 'Failed to render PDF document.');
        }
        setLoading(false);
      }
    };

    void openWithPdfJs();

    return () => {
      signal.cancelled = true;
      void task.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfBytes, activePassword, passwordAttemptNonce]);

  const executeSearch = useCallback(
    async (rawQuery: string, matchCase: boolean) => {
      const runId = ++searchRunIdRef.current;
      const needle = rawQuery;
      if (!pdfDoc || !needle.trim()) {
        setSearchMatches([]);
        setSearchExecutedQuery('');
        setSearchHasRun(false);
        setSearchIdx(0);
        setSearching(false);
        return;
      }

      setSearching(true);
      setSearchExecutedQuery(needle);
      try {
        const matches: PdfSearchMatch[] = [];
        for (let p = 1; p <= pdfDoc.numPages; p++) {
          if (searchRunIdRef.current !== runId) return;
          const page = await pdfDoc.getPage(p);
          const content = await page.getTextContent();
          const text = content.items.map((item) => ('str' in item ? item.str : '')).join('');
          const occurrences = findTextOccurrences(text, needle, matchCase);
          for (let i = 0; i < occurrences.length; i++) {
            matches.push({
              pageNumber: p,
              matchIndexOnPage: i,
              globalIndex: matches.length,
            });
          }
        }
        if (searchRunIdRef.current !== runId) return;
        setSearchMatches(matches);
        setSearchHasRun(true);
        setSearchIdx(0);
        if (matches.length > 0) {
          jumpToPage(matches[0].pageNumber);
        } else {
          pushToast(`No matches for "${needle.trim()}"`, 'info');
        }
      } finally {
        if (searchRunIdRef.current === runId) {
          setSearching(false);
        }
      }
    },
    [pdfDoc, jumpToPage, pushToast],
  );

  const cycleSearchMatch = useCallback(
    (delta: number) => {
      if (searchMatches.length === 0) return;
      const nextIdx = (searchIdx + delta + searchMatches.length) % searchMatches.length;
      setSearchIdx(nextIdx);
      jumpToPage(searchMatches[nextIdx].pageNumber);
    },
    [searchMatches, searchIdx, jumpToPage],
  );

  const runSearch = useCallback(
    async (e?: React.FormEvent) => {
      e?.preventDefault();
      if (searchHasRun && searchMatches.length > 0 && searchQuery === searchExecutedQuery) {
        cycleSearchMatch(1);
        return;
      }
      await executeSearch(searchQuery, searchMatchCase);
    },
    [searchHasRun, searchMatches.length, searchQuery, searchExecutedQuery, cycleSearchMatch, executeSearch, searchMatchCase],
  );

  const handleToggleMatchCase = useCallback(() => {
    const nextCase = !searchMatchCase;
    setSearchMatchCase(nextCase);
    if (searchQuery.trim()) {
      void executeSearch(searchQuery, nextCase);
    }
  }, [searchMatchCase, searchQuery, executeSearch]);

  const submitPassword = useCallback((pw: string) => {
    setPasswordError(null);
    setActivePassword(pw);
    setPasswordAttemptNonce((n) => n + 1);
  }, []);

  return {
    loading,
    loadError,
    pdfBytes,
    setPdfBytes,
    pdfDoc,
    numPages,
    pageBaseSizes,
    firstPageRendered,
    setFirstPageRendered,
    outline,
    passwordNeeded,
    passwordInput,
    setPasswordInput,
    passwordError,
    setPasswordError,
    showPassword,
    setShowPassword,
    activePassword,
    setActivePassword,
    digitalSignatureInfo,
    passwordInputRef,
    submitPassword,
    searchOpen,
    setSearchOpen,
    searchQuery,
    setSearchQuery,
    searchExecutedQuery,
    setSearchExecutedQuery,
    searchMatchCase,
    searchMatches,
    setSearchMatches,
    searchHasRun,
    setSearchHasRun,
    searchIdx,
    searching,
    cycleSearchMatch,
    runSearch,
    handleToggleMatchCase,
  };
}
