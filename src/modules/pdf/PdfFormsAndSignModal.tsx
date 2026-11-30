import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  BookmarkPlus,
  Camera,
  CheckSquare,
  Download,
  Eraser,
  Info,
  PenTool,
  SlidersHorizontal,
  Trash2,
  Type,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  PdfFormFieldInfo,
  PdfSavedSignature,
  PdfSignatureFontStyle,
} from './pdfTypes';
import {
  extractRichPdfFormFields,
  saveRichPdfFormFields,
  validateFormFieldValue,
} from './pdfForms';
import {
  SIGNATURE_FONT_STYLES,
  composeSignatureWithStamp,
  loadSavedSignatures,
  removeSignatureBackground,
  renderTypedSignatureToPng,
  saveSavedSignatures,
} from './pdfSignatureUtils';
import {releaseCanvas} from './pdfPhase04Shared';
import {usePdfModalA11y} from './usePdfModalA11y';

interface PdfFormsAndSignModalProps {
  open: boolean;
  initialTab?: 'forms' | 'signature';
  onClose: () => void;
  pdfBytes: Uint8Array;
  onApplyBytes: (nextBytes: Uint8Array, summary: string) => void;
  onReadySignature: (dataUrl: string, placeImmediately: boolean) => void;
  onToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
  /** Optional Phase 3 callbacks linking modal with inline form layer & Form Designer */
  liveFields?: PdfFormFieldInfo[];
  targetSignatureFieldId?: string | null;
  unsignedSignatureFields?: PdfFormFieldInfo[];
  onStampSignatureField?: (
    fieldId: string,
    dataUrl: string,
    meta?: {dateStamp?: string; caption?: string},
  ) => void;
  onOpenFormDesigner?: () => void;
  onAutoFillForm?: () => void;
  onExportFormData?: (format: 'json' | 'csv' | 'xfdf' | 'fdf') => void;
  onImportFormData?: (file: File) => void;
}

export const PdfFormsAndSignModal: React.FC<PdfFormsAndSignModalProps> = ({
  open,
  initialTab = 'signature',
  onClose,
  pdfBytes,
  onApplyBytes,
  onReadySignature,
  onToast,
  liveFields,
  targetSignatureFieldId,
  unsignedSignatureFields = [],
  onStampSignatureField,
  onOpenFormDesigner,
  onAutoFillForm,
  onExportFormData,
  onImportFormData,
}) => {
  const [tab, setTab] = useState<'forms' | 'signature'>(initialTab);
  const [fields, setFields] = useState<PdfFormFieldInfo[]>([]);
  const [loadingFields, setLoadingFields] = useState(false);
  const [flattenAfter, setFlattenAfter] = useState(false);

  // Signature creation state
  const [signMode, setSignMode] = useState<'draw' | 'type' | 'upload' | 'camera'>('draw');
  const [sigKind, setSigKind] = useState<'signature' | 'initials'>('signature');
  const [inkColor, setInkColor] = useState('#0F172A');
  const [penWidth, setPenWidth] = useState(3);
  const [typedName, setTypedName] = useState('');
  const [typedStyle, setTypedStyle] = useState<PdfSignatureFontStyle>('classic-script');
  const [rawUploadedUrl, setRawUploadedUrl] = useState<string | null>(null);
  const [processedUploadedUrl, setProcessedUploadedUrl] = useState<string | null>(null);
  const [removeBgEnabled, setRemoveBgEnabled] = useState(true);
  const [bgThreshold, setBgThreshold] = useState(215);
  const [hasDrawn, setHasDrawn] = useState(false);

  // Camera state
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraRawUrl, setCameraRawUrl] = useState<string | null>(null);
  const [cameraCleanUrl, setCameraCleanUrl] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);

  // Companion Date + Text Stamp
  const [includeDateStamp, setIncludeDateStamp] = useState(false);
  const [stampCaption, setStampCaption] = useState('');

  // Saved Signatures & Initials Library (IndexedDB)
  const [savedSignatures, setSavedSignatures] = useState<PdfSavedSignature[]>([]);
  const [selectedSavedId, setSelectedSavedId] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const importFormRef = useRef<HTMLInputElement | null>(null);

  const stopCamera = useCallback(() => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  const handleClose = useCallback(() => {
    stopCamera();
    onClose();
  }, [stopCamera, onClose]);

  usePdfModalA11y({open, busy: loadingFields, onClose: handleClose});

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  useEffect(() => {
    if (!open) {
      stopCamera();
      releaseCanvas(canvasRef.current);
      return;
    }
    setTab(initialTab);
    setSelectedSavedId(null);
    void loadSavedSignatures().then(setSavedSignatures);

    if (liveFields) {
      setFields(liveFields);
      setLoadingFields(false);
    } else {
      setLoadingFields(true);
      void extractRichPdfFormFields(pdfBytes)
        .then(setFields)
        .catch(() => setFields([]))
        .finally(() => setLoadingFields(false));
    }
  }, [open, initialTab, pdfBytes, liveFields, stopCamera]);

  // Stop camera if leaving camera tab
  useEffect(() => {
    if (signMode !== 'camera' || tab !== 'signature') {
      stopCamera();
    }
  }, [signMode, tab, stopCamera]);

  // Re-run background removal when threshold or toggle changes for uploaded image
  useEffect(() => {
    if (!rawUploadedUrl) {
      setProcessedUploadedUrl(null);
      return;
    }
    if (!removeBgEnabled) {
      setProcessedUploadedUrl(rawUploadedUrl);
      return;
    }
    let cancelled = false;
    void removeSignatureBackground(rawUploadedUrl, bgThreshold).then((clean) => {
      if (!cancelled) setProcessedUploadedUrl(clean);
    });
    return () => {
      cancelled = true;
    };
  }, [rawUploadedUrl, removeBgEnabled, bgThreshold]);

  // Re-run background removal for camera capture
  useEffect(() => {
    if (!cameraRawUrl) {
      setCameraCleanUrl(null);
      return;
    }
    let cancelled = false;
    void removeSignatureBackground(cameraRawUrl, bgThreshold).then((clean) => {
      if (!cancelled) setCameraCleanUrl(clean);
    });
    return () => {
      cancelled = true;
    };
  }, [cameraRawUrl, bgThreshold]);

  useEffect(() => {
    if (!open || tab !== 'signature' || signMode !== 'draw') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasDrawn(false);
  }, [open, tab, signMode]);

  if (!open) return null;

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
    setHasDrawn(false);
    setSelectedSavedId(null);
  };

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handleDrawDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!ctx) return;
    const pt = getCanvasPoint(e);
    drawingRef.current = true;
    setSelectedSavedId(null);
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = penWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    setHasDrawn(true);
  };

  const handleDrawMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const pt = getCanvasPoint(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
  };

  const handleDrawUp = () => {
    drawingRef.current = false;
  };

  const handleSignatureUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSelectedSavedId(null);
        setRawUploadedUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const startCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError('Camera access is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {facingMode: 'environment', width: {ideal: 960}, height: {ideal: 480}},
        audio: false,
      });
      mediaStreamRef.current = stream;
      setCameraActive(true);
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
        }
      }, 40);
    } catch {
      setCameraError('Camera permission denied or no camera available. You can upload a photo instead.');
    }
  };

  const captureCameraFrame = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;
    const off = document.createElement('canvas');
    try {
      off.width = video.videoWidth;
      off.height = video.videoHeight;
      const ctx = off.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, off.width, off.height);
      setSelectedSavedId(null);
      setCameraRawUrl(off.toDataURL('image/png'));
      stopCamera();
    } finally {
      releaseCanvas(off);
    }
  };

  const getRawActiveSignatureUrl = (): string | null => {
    if (selectedSavedId) {
      const found = savedSignatures.find((s) => s.id === selectedSavedId);
      if (found) return found.dataUrl;
    }
    if (signMode === 'draw') {
      if (!hasDrawn || !canvasRef.current) return null;
      return canvasRef.current.toDataURL('image/png');
    }
    if (signMode === 'type') {
      return renderTypedSignatureToPng(typedName, typedStyle, inkColor);
    }
    if (signMode === 'upload') {
      return processedUploadedUrl;
    }
    return cameraCleanUrl;
  };

  const handleSaveToLibrary = async () => {
    const url = getRawActiveSignatureUrl();
    if (!url) {
      onToast('Draw, type, upload, or capture a signature first.', 'info');
      return;
    }
    const label =
      typedName.trim() ||
      (sigKind === 'initials' ? `Initials ${savedSignatures.length + 1}` : `Signature ${savedSignatures.length + 1}`);
    const nextItem: PdfSavedSignature = {
      id: `sig_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label,
      kind: sigKind,
      dataUrl: url,
      createdAt: Date.now(),
    };
    const nextList = [nextItem, ...savedSignatures];
    setSavedSignatures(nextList);
    setSelectedSavedId(nextItem.id);
    await saveSavedSignatures(nextList);
    onToast(`Saved ${sigKind} locally for future reuse.`, 'success');
  };

  const handleDeleteSavedSignature = async (id: string) => {
    const nextList = savedSignatures.filter((s) => s.id !== id);
    setSavedSignatures(nextList);
    if (selectedSavedId === id) setSelectedSavedId(null);
    await saveSavedSignatures(nextList);
  };

  const handleConfirmSignature = async (mode: 'place' | 'stamp' | 'field') => {
    const rawUrl = getRawActiveSignatureUrl();
    if (!rawUrl) {
      onToast('Create, upload, or select a saved signature first.', 'info');
      return;
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    if (mode === 'field' && onStampSignatureField) {
      const targetId =
        targetSignatureFieldId ?? unsignedSignatureFields[0]?.id ?? null;
      if (targetId) {
        onStampSignatureField(targetId, rawUrl, {
          dateStamp: includeDateStamp ? todayStr : undefined,
          caption: stampCaption.trim() || undefined,
        });
        onClose();
        return;
      }
    }

    const finalUrl =
      includeDateStamp || stampCaption.trim()
        ? await composeSignatureWithStamp(rawUrl, {
            includeDate: includeDateStamp,
            dateText: todayStr,
            captionText: stampCaption.trim() || undefined,
            inkColor,
          })
        : rawUrl;

    onReadySignature(finalUrl, mode === 'stamp');
    onClose();
  };

  const handleApplyForm = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const next = await saveRichPdfFormFields(pdfBytes, fields, {flatten: flattenAfter});
      onApplyBytes(
        next,
        flattenAfter ? 'Filled and flattened PDF form' : 'Updated PDF form fields',
      );
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update form fields.', 'error');
    }
  };

  const activeTargetSigField =
    (targetSignatureFieldId &&
      fields.find((f) => f.id === targetSignatureFieldId)) ||
    unsignedSignatureFields[0] ||
    null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="PDF Forms and Signature"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loadingFields) handleClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            Forms & Signature Suite
          </h2>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close Forms and Signature modal"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Main Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-2.5 dark:border-slate-800 dark:bg-slate-950">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setTab('signature')}
              className={`inline-flex min-h-[36px] items-center gap-2 rounded-xl px-4 text-xs font-semibold ${
                tab === 'signature'
                  ? 'bg-blue-700 text-white'
                  : 'border border-slate-200 bg-white text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200'
              }`}
            >
              <PenTool className="h-3.5 w-3.5" /> Signatures & Initials
            </button>
            <button
              type="button"
              onClick={() => setTab('forms')}
              className={`inline-flex min-h-[36px] items-center gap-2 rounded-xl px-4 text-xs font-semibold ${
                tab === 'forms'
                  ? 'bg-blue-700 text-white'
                  : 'border border-slate-200 bg-white text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200'
              }`}
            >
              <CheckSquare className="h-3.5 w-3.5" /> Form Fields ({fields.length})
            </button>
          </div>

          {onOpenFormDesigner && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenFormDesigner();
              }}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-800 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-200"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" /> Open Form Designer
            </button>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'signature' && (
            <div className="space-y-4">
              {/* Guided Sign Here banner */}
              {activeTargetSigField && onStampSignatureField && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200">
                  <span>
                    <strong>Sign Here:</strong> Target field{' '}
                    <span className="font-mono">{activeTargetSigField.name}</span> (Page{' '}
                    {(activeTargetSigField.pageIndex ?? 0) + 1})
                  </span>
                </div>
              )}

              {/* Saved Signatures & Initials Library */}
              {savedSignatures.length > 0 && (
                <div data-testid="pdf-saved-signatures-library" className="space-y-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    Saved Signatures & Initials ({savedSignatures.length})
                  </p>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {savedSignatures.map((item) => {
                      const active = selectedSavedId === item.id;
                      return (
                        <div
                          key={item.id}
                          className={`group relative flex flex-col items-center rounded-xl border p-2 transition-colors ${
                            active
                              ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600 dark:bg-blue-950/30'
                              : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-950'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedSavedId(active ? null : item.id)}
                            className="flex h-12 w-full items-center justify-center overflow-hidden"
                          >
                            <img
                              src={item.dataUrl}
                              alt={item.label}
                              className="max-h-full max-w-full object-contain"
                            />
                          </button>
                          <div className="mt-1 flex w-full items-center justify-between gap-1 text-[10px] text-slate-500">
                            <span className="truncate font-medium">
                              {item.label} ({item.kind === 'initials' ? 'Init' : 'Sig'})
                            </span>
                            <button
                              type="button"
                              aria-label={`Delete saved ${item.label}`}
                              onClick={() => void handleDeleteSavedSignature(item.id)}
                              className="rounded p-0.5 text-slate-400 hover:bg-rose-100 hover:text-rose-600"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Mode Selector + Kind + Ink Color */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['draw', 'Draw', PenTool],
                      ['type', 'Type', Type],
                      ['upload', 'Upload', Upload],
                      ['camera', 'Camera', Camera],
                    ] as const
                  ).map(([id, label, Icon]) => (
                    <button
                      key={id}
                      type="button"
                      data-testid={`pdf-sign-mode-${id}`}
                      onClick={() => {
                        setSignMode(id);
                        setSelectedSavedId(null);
                      }}
                      className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold ${
                        signMode === id
                          ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                          : 'border border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  {/* Signature vs Initials toggle */}
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-semibold dark:border-slate-700 dark:bg-slate-950">
                    <button
                      type="button"
                      onClick={() => setSigKind('signature')}
                      className={`rounded-md px-2 py-1 ${
                        sigKind === 'signature'
                          ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-800 dark:text-white'
                          : 'text-slate-500'
                      }`}
                    >
                      Signature
                    </button>
                    <button
                      type="button"
                      onClick={() => setSigKind('initials')}
                      className={`rounded-md px-2 py-1 ${
                        sigKind === 'initials'
                          ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-800 dark:text-white'
                          : 'text-slate-500'
                      }`}
                    >
                      Initials
                    </button>
                  </div>

                  {(signMode === 'draw' || signMode === 'type') && (
                    <div className="flex items-center gap-1.5">
                      {['#0F172A', '#1D4ED8', '#DC2626'].map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setInkColor(c)}
                          aria-label={`Ink color ${c}`}
                          className={`h-5 w-5 rounded-full border-2 ${
                            inkColor === c ? 'scale-110 border-blue-500' : 'border-slate-300'
                          }`}
                          style={{backgroundColor: c}}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Draw Pad */}
              {signMode === 'draw' && (
                <div className="space-y-2">
                  <div className="relative overflow-hidden rounded-xl border border-slate-300 bg-white dark:border-slate-700">
                    <canvas
                      ref={canvasRef}
                      width={560}
                      height={176}
                      onPointerDown={handleDrawDown}
                      onPointerMove={handleDrawMove}
                      onPointerUp={handleDrawUp}
                      onPointerCancel={handleDrawUp}
                      className="h-44 w-full touch-none cursor-crosshair"
                    />
                    <div className="absolute right-2.5 top-2.5 flex items-center gap-1.5">
                      <select
                        aria-label="Pen thickness"
                        value={penWidth}
                        onChange={(e) => setPenWidth(Number(e.target.value))}
                        className="h-8 rounded-lg border border-slate-200 bg-white/95 px-2 text-xs text-slate-700"
                      >
                        <option value={2}>Fine</option>
                        <option value={3}>Medium</option>
                        <option value={5}>Bold</option>
                      </select>
                      <button
                        type="button"
                        onClick={clearCanvas}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white/95 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <Eraser className="h-3.5 w-3.5" /> Clear
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-slate-500">
                    Draw your {sigKind} with mouse, stylus, or finger. Output is a transparent PNG.
                  </p>
                </div>
              )}

              {/* Type Signature with 4 script/calligraphy styles */}
              {signMode === 'type' && (
                <div className="space-y-3">
                  <input
                    type="text"
                    value={typedName}
                    onChange={(e) => {
                      setTypedName(e.target.value);
                      setSelectedSavedId(null);
                    }}
                    placeholder={sigKind === 'initials' ? 'Type your initials (e.g. LK)...' : 'Type your full name...'}
                    className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    {SIGNATURE_FONT_STYLES.map((st) => {
                      const active = typedStyle === st.id;
                      return (
                        <button
                          key={st.id}
                          type="button"
                          data-testid={`pdf-sign-style-${st.id}`}
                          onClick={() => {
                            setTypedStyle(st.id);
                            setSelectedSavedId(null);
                          }}
                          className={`flex flex-col items-center justify-center rounded-xl border bg-white px-3 py-3 text-center transition-colors ${
                            active
                              ? 'border-blue-600 ring-2 ring-blue-500/30'
                              : 'border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          <span
                            className="max-w-full truncate text-2xl italic"
                            style={{fontFamily: st.previewFontFamily, color: inkColor}}
                          >
                            {typedName.trim() || (sigKind === 'initials' ? 'E.S.' : 'Signature')}
                          </span>
                          <span className="mt-1 text-[10px] font-semibold text-slate-500">
                            {st.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Upload with automatic background removal */}
              {signMode === 'upload' && (
                <div className="space-y-3">
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => handleSignatureUpload(e.target.files?.[0])}
                    className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-xl file:border-0 file:bg-blue-50 file:px-4 file:py-2 file:text-xs font-semibold file:text-blue-700 dark:text-slate-300"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950">
                    <label className="inline-flex items-center gap-2 font-medium text-slate-700 dark:text-slate-200">
                      <input
                        type="checkbox"
                        checked={removeBgEnabled}
                        onChange={(e) => setRemoveBgEnabled(e.target.checked)}
                        className="h-4 w-4 accent-blue-700"
                      />
                      Auto-remove paper/white background
                    </label>
                    {removeBgEnabled && (
                      <label className="inline-flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                        Cleanup:
                        <input
                          type="range"
                          min={140}
                          max={245}
                          value={bgThreshold}
                          onChange={(e) => setBgThreshold(Number(e.target.value))}
                          className="w-24 accent-blue-700"
                        />
                      </label>
                    )}
                  </div>
                  {processedUploadedUrl && (
                    <div className="flex h-32 items-center justify-center rounded-xl border border-slate-200 bg-[repeating-conic-gradient(#f1f5f9_0%_25%,#ffffff_0%_50%)] bg-[length:16px_16px] p-3">
                      <img
                        src={processedUploadedUrl}
                        alt="Processed signature preview"
                        className="max-h-full object-contain"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Camera Capture with automatic background removal */}
              {signMode === 'camera' && (
                <div className="space-y-3">
                  {cameraError && (
                    <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                      {cameraError}
                    </p>
                  )}

                  {!cameraActive && !cameraCleanUrl && (
                    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center dark:border-slate-700 dark:bg-slate-950">
                      <Camera className="mx-auto h-7 w-7 text-slate-400" />
                      <p className="mt-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Sign on white paper and hold it up to your camera
                      </p>
                      <p className="mt-1 text-[11px] text-slate-500">
                        Paper background is removed locally on your device — nothing is uploaded.
                      </p>
                      <button
                        type="button"
                        onClick={() => void startCamera()}
                        className="mt-3 inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800"
                      >
                        <Camera className="h-3.5 w-3.5" /> Start Camera
                      </button>
                    </div>
                  )}

                  {cameraActive && (
                    <div className="space-y-2">
                      <div className="overflow-hidden rounded-xl border border-slate-300 bg-black">
                        <video
                          ref={videoRef}
                          autoPlay
                          playsInline
                          muted
                          className="h-48 w-full object-cover"
                        />
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={stopCamera}
                          className="min-h-[34px] rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={captureCameraFrame}
                          className="min-h-[34px] rounded-lg bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800"
                        >
                          Capture & Remove Background
                        </button>
                      </div>
                    </div>
                  )}

                  {cameraCleanUrl && !cameraActive && (
                    <div className="space-y-2">
                      <div className="flex h-32 items-center justify-center rounded-xl border border-slate-200 bg-[repeating-conic-gradient(#f1f5f9_0%_25%,#ffffff_0%_50%)] bg-[length:16px_16px] p-3">
                        <img
                          src={cameraCleanUrl}
                          alt="Captured signature"
                          className="max-h-full object-contain"
                        />
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <label className="inline-flex items-center gap-2 text-slate-600 dark:text-slate-300">
                          Background cleanup:
                          <input
                            type="range"
                            min={140}
                            max={245}
                            value={bgThreshold}
                            onChange={(e) => setBgThreshold(Number(e.target.value))}
                            className="w-28 accent-blue-700"
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setCameraRawUrl(null);
                            setCameraCleanUrl(null);
                            void startCamera();
                          }}
                          className="font-semibold text-blue-700 hover:underline dark:text-blue-400"
                        >
                          Retake
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Companion Date + Text Stamp */}
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={includeDateStamp}
                    onChange={(e) => setIncludeDateStamp(e.target.checked)}
                    className="h-4 w-4 accent-blue-700"
                  />
                  Attach date stamp ({new Date().toISOString().slice(0, 10)})
                </label>
                <input
                  type="text"
                  value={stampCaption}
                  onChange={(e) => setStampCaption(e.target.value)}
                  placeholder="Optional text stamp (e.g. Signer name / title)"
                  className="h-8 min-w-[200px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>

              {/* Honest Cryptographic Signing Disclosure */}
              <div
                data-testid="pdf-pkcs7-disclosure"
                className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400"
              >
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                <span>
                  Creates a <strong>visible signature</strong> locally on your device. Cryptographic PKCS#7 certificate signing (<code>.p12</code>/<code>.pfx</code>) is not yet included in the offline build.
                </span>
              </div>

              {/* Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  data-testid="pdf-save-signature-library-btn"
                  onClick={() => void handleSaveToLibrary()}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <BookmarkPlus className="h-3.5 w-3.5" /> Save to Library
                </button>

                <div className="flex flex-wrap gap-2">
                  {activeTargetSigField && onStampSignatureField && (
                    <button
                      type="button"
                      data-testid="pdf-apply-to-sig-field-btn"
                      onClick={() => void handleConfirmSignature('field')}
                      className="min-h-[38px] rounded-xl bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700"
                    >
                      Sign Field ({activeTargetSigField.name})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleConfirmSignature('stamp')}
                    className="min-h-[38px] rounded-xl border border-slate-200 px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200"
                  >
                    Stamp on Page
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleConfirmSignature('place')}
                    className="min-h-[38px] rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800"
                  >
                    Click Page to Place
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'forms' && (
            <div className="space-y-4">
              {/* Quick Toolbar inside Forms Tab */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950">
                <div className="flex flex-wrap items-center gap-1.5">
                  {onAutoFillForm && (
                    <button
                      type="button"
                      onClick={onAutoFillForm}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    >
                      <UserCheck className="h-3.5 w-3.5 text-blue-700" /> Auto-Fill Profile
                    </button>
                  )}
                  {onImportFormData && (
                    <>
                      <input
                        ref={importFormRef}
                        type="file"
                        accept=".json,.csv,.xfdf,.fdf"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) onImportFormData(file);
                          e.currentTarget.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => importFormRef.current?.click()}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        <Upload className="h-3.5 w-3.5" /> Import Data
                      </button>
                    </>
                  )}
                </div>

                {onExportFormData && fields.length > 0 && (
                  <div className="flex items-center gap-1">
                    {(['json', 'csv', 'xfdf', 'fdf'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => onExportFormData(fmt)}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[10px] font-semibold uppercase text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        <Download className="h-3 w-3" /> {fmt}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {loadingFields ? (
                <p className="text-xs text-slate-500">Scanning PDF for interactive AcroForm fields...</p>
              ) : fields.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 text-center dark:border-slate-800 dark:bg-slate-950">
                  <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                    No interactive AcroForm fields found in this PDF.
                  </p>
                  <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                    Open the Form Designer to add fields directly onto pages or run Auto-Detect to convert a flat form automatically.
                  </p>
                </div>
              ) : (
                <form onSubmit={(e) => void handleApplyForm(e)} className="space-y-4">
                  <div className="space-y-2.5">
                    {fields.map((f, idx) => {
                      const err = validateFormFieldValue(f);
                      return (
                        <div
                          key={f.id ?? f.name}
                          className={`rounded-xl border p-3 ${
                            err
                              ? 'border-rose-300 bg-rose-50/40 dark:border-rose-800 dark:bg-rose-950/20'
                              : 'border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                              {f.name}
                              {f.required && <span className="ml-1 text-rose-600">*</span>}
                            </label>
                            <span className="text-[10px] text-slate-400">
                              Page {(f.pageIndex ?? 0) + 1} · {f.type}
                            </span>
                          </div>
                          {f.type === 'checkbox' ? (
                            <label className="mt-2 inline-flex items-center gap-2 text-xs">
                              <input
                                type="checkbox"
                                checked={Boolean(f.value)}
                                disabled={f.readOnly}
                                onChange={(e) =>
                                  setFields((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? {...item, value: e.target.checked} : item,
                                    ),
                                  )
                                }
                                className="h-4 w-4 accent-blue-600"
                              />
                              Checked
                            </label>
                          ) : (f.type === 'dropdown' || f.type === 'listbox' || f.type === 'radio') &&
                            f.options ? (
                            <select
                              value={String(f.value)}
                              disabled={f.readOnly}
                              onChange={(e) =>
                                setFields((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? {...item, value: e.target.value} : item,
                                  ),
                                )
                              }
                              className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                            >
                              <option value="">Select option...</option>
                              {f.options.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          ) : f.type === 'multiline' ? (
                            <textarea
                              rows={2}
                              value={String(f.value)}
                              readOnly={f.readOnly}
                              maxLength={f.maxLength}
                              onChange={(e) =>
                                setFields((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? {...item, value: e.target.value} : item,
                                  ),
                                )
                              }
                              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                            />
                          ) : f.type === 'signature' ? (
                            <p className="mt-1.5 text-xs text-slate-500">
                              {f.signedImageDataUrl
                                ? 'Visible signature attached.'
                                : 'Switch to Signatures tab to sign this field.'}
                            </p>
                          ) : (
                            <input
                              type={f.type === 'date' ? 'date' : 'text'}
                              value={String(f.value)}
                              readOnly={f.readOnly}
                              maxLength={f.maxLength}
                              onChange={(e) =>
                                setFields((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? {...item, value: e.target.value} : item,
                                  ),
                                )
                              }
                              className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                            />
                          )}
                          {err && <p className="mt-1 text-[11px] font-medium text-rose-600">{err}</p>}
                        </div>
                      );
                    })}
                  </div>

                  <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={flattenAfter}
                      onChange={(e) => setFlattenAfter(e.target.checked)}
                      className="h-4 w-4 accent-blue-600"
                    />
                    Flatten form fields permanently after saving
                  </label>

                  <button
                    type="submit"
                    className="min-h-[40px] rounded-xl bg-blue-700 px-5 text-xs font-semibold text-white hover:bg-blue-800"
                  >
                    Apply Form Values
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
