import {useCallback, useEffect, useMemo, useState} from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import type {
  PdfAutofillProfile,
  PdfFormFieldInfo,
  PdfFormFieldType,
  PdfNormalizedBox,
} from './pdfTypes';
import {
  autoDetectFormFieldsInPdf,
  autoFillFieldsFromProfile,
  createDefaultFormField,
  exportFormDataCsv,
  exportFormDataFdf,
  exportFormDataJson,
  exportFormDataXfdf,
  extractRichPdfFormFields,
  importFormDataCsv,
  importFormDataFdf,
  importFormDataJson,
  importFormDataXfdf,
  saveRichPdfFormFields,
  validateFormFieldValue,
} from './pdfForms';
import {
  DEFAULT_AUTOFILL_PROFILE,
  loadAutofillProfile,
  saveAutofillProfile,
} from './pdfSignatureUtils';

export interface UsePdfFormsOptions {
  pdfBytes: Uint8Array | null;
  pdfDoc: PDFDocumentProxy | null;
  fileName: string;
  currentPage: number;
  isEditing: boolean;
  onApplyBytes: (nextBytes: Uint8Array, summary: string) => void | Promise<boolean | void>;
  onJumpToPage: (page: number) => void;
  onOpenSignatureModal: (targetFieldId?: string) => void;
  onToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

function triggerDownloadText(filename: string, content: string, mime: string) {
  const blob = new Blob([content], {type: mime});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function usePdfForms({
  pdfBytes,
  pdfDoc,
  fileName,
  currentPage,
  isEditing,
  onApplyBytes,
  onJumpToPage,
  onOpenSignatureModal,
  onToast,
}: UsePdfFormsOptions) {
  const [fields, setFields] = useState<PdfFormFieldInfo[]>([]);
  const [deletedFieldNames, setDeletedFieldNames] = useState<string[]>([]);
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null);
  const [highlightFields, setHighlightFields] = useState(true);
  const [formDirty, setFormDirty] = useState(false);
  const [savingForm, setSavingForm] = useState(false);
  const [detectingFields, setDetectingFields] = useState(false);
  const [formsDesignerOpen, setFormsDesignerOpen] = useState(false);
  const [pendingSignFieldId, setPendingSignFieldId] = useState<string | null>(null);
  const [autofillProfile, setAutofillProfile] = useState<PdfAutofillProfile>(
    DEFAULT_AUTOFILL_PROFILE,
  );

  // Load saved autofill profile from IndexedDB once
  useEffect(() => {
    void loadAutofillProfile().then(setAutofillProfile);
  }, []);

  // Extract AcroForm fields whenever PDF bytes change
  useEffect(() => {
    if (!pdfBytes) {
      setFields([]);
      setDeletedFieldNames([]);
      setFormDirty(false);
      return;
    }
    let cancelled = false;
    void extractRichPdfFormFields(pdfBytes)
      .then((extracted) => {
        if (cancelled) return;
        setFields(extracted);
        setDeletedFieldNames([]);
        setFormDirty(false);
        setSelectedFieldId((prev) =>
          prev && extracted.some((f) => f.id === prev) ? prev : null,
        );
      })
      .catch(() => {
        if (!cancelled) setFields([]);
      });
    return () => {
      cancelled = true;
    };
  }, [pdfBytes]);

  // Close designer when exiting edit mode
  useEffect(() => {
    if (!isEditing) {
      setFormsDesignerOpen(false);
      setSelectedFieldId(null);
    }
  }, [isEditing]);

  // Validation map keyed by field id
  const validationErrors = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of fields) {
      if (!f.id) continue;
      const err = validateFormFieldValue(f);
      if (err) map.set(f.id, err);
    }
    return map;
  }, [fields]);

  const unsignedSignatureFields = useMemo(
    () => fields.filter((f) => f.type === 'signature' && !f.signedImageDataUrl),
    [fields],
  );

  const selectedField = useMemo(
    () => fields.find((f) => f.id === selectedFieldId) ?? null,
    [fields, selectedFieldId],
  );

  const updateFieldValue = useCallback((fieldId: string, value: string | boolean) => {
    setFields((prev) =>
      prev.map((f) => (f.id === fieldId ? {...f, value} : f)),
    );
    setFormDirty(true);
  }, []);

  const updateFieldProps = useCallback(
    (fieldId: string, patch: Partial<PdfFormFieldInfo>) => {
      setFields((prev) =>
        prev.map((f) => (f.id === fieldId ? {...f, ...patch} : f)),
      );
      setFormDirty(true);
    },
    [],
  );

  const updateFieldRect = useCallback((fieldId: string, rect: PdfNormalizedBox) => {
    setFields((prev) =>
      prev.map((f) => (f.id === fieldId ? {...f, rect} : f)),
    );
    setFormDirty(true);
  }, []);

  const addNewField = useCallback(
    (type: PdfFormFieldType) => {
      const pageIdx = Math.max(0, currentPage - 1);
      setFields((prev) => {
        const created = createDefaultFormField(type, pageIdx, prev);
        setSelectedFieldId(created.id ?? null);
        return [...prev, created];
      });
      setFormDirty(true);
      onToast(`Added ${type} field on page ${currentPage}. Drag to position.`, 'info');
    },
    [currentPage, onToast],
  );

  const deleteField = useCallback(
    (fieldId: string) => {
      setFields((prev) => {
        const target = prev.find((f) => f.id === fieldId);
        if (target && !target.isNew) {
          setDeletedFieldNames((del) =>
            del.includes(target.name) ? del : [...del, target.name],
          );
        }
        return prev.filter((f) => f.id !== fieldId);
      });
      setSelectedFieldId((curr) => (curr === fieldId ? null : curr));
      setFormDirty(true);
    },
    [],
  );

  const handleAutoDetectFields = useCallback(async () => {
    if (!pdfDoc || detectingFields) return;
    setDetectingFields(true);
    try {
      const detected = await autoDetectFormFieldsInPdf(pdfDoc, fields);
      if (detected.length === 0) {
        onToast(
          'No flat form lines, labels, or checkboxes were detected on this PDF.',
          'info',
        );
        return;
      }
      setFields((prev) => [...prev, ...detected]);
      setSelectedFieldId(detected[0].id ?? null);
      setFormDirty(true);
      onToast(
        `Detected ${detected.length} interactive form field${detected.length > 1 ? 's' : ''}. Click Save Form to embed them.`,
        'success',
      );
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Auto-detect form fields failed.',
        'error',
      );
    } finally {
      setDetectingFields(false);
    }
  }, [pdfDoc, detectingFields, fields, onToast]);

  const handleSaveAutofillProfile = useCallback(
    async (profile: PdfAutofillProfile) => {
      setAutofillProfile(profile);
      await saveAutofillProfile(profile);
      onToast('Autofill profile saved locally on this device.', 'success');
    },
    [onToast],
  );

  const handleAutoFill = useCallback(() => {
    const hasAnyValue = Object.values(autofillProfile).some((v) => v.trim().length > 0);
    if (!hasAnyValue) {
      onToast('Fill in your local Autofill Profile first.', 'info');
      return;
    }
    const {fields: next, filledCount} = autoFillFieldsFromProfile(fields, autofillProfile);
    if (filledCount === 0) {
      onToast('No matching fillable text/date fields found for your profile.', 'info');
      return;
    }
    setFields(next);
    setFormDirty(true);
    onToast(`Auto-filled ${filledCount} form field${filledCount > 1 ? 's' : ''}.`, 'success');
  }, [autofillProfile, fields, onToast]);

  const handleClearForm = useCallback(() => {
    setFields((prev) =>
      prev.map((f) => ({
        ...f,
        value: f.type === 'checkbox' ? false : '',
        signedImageDataUrl: undefined,
        signedDateStamp: undefined,
        signedCaption: undefined,
      })),
    );
    setFormDirty(true);
    onToast('Cleared all form field values. Save to apply to PDF.', 'info');
  }, [onToast]);

  const handleSaveFormToPdf = useCallback(
    async (flatten = false) => {
      if (!pdfBytes || savingForm) return;
      // Validate required fields before flatten (warn on save)
      const invalidCount = Array.from(validationErrors.values()).length;
      if (flatten && invalidCount > 0) {
        onToast(
          `${invalidCount} field${invalidCount > 1 ? 's have' : ' has'} validation issues — please review highlighted fields.`,
          'warning',
        );
      }

      setSavingForm(true);
      try {
        const nextBytes = await saveRichPdfFormFields(pdfBytes, fields, {
          flatten,
          deletedFieldNames,
        });
        const applied = await onApplyBytes(
          nextBytes,
          flatten ? 'Saved and flattened PDF form permanently' : 'Saved PDF form fields',
        );
        if (applied !== false) {
          setDeletedFieldNames([]);
          setFormDirty(false);
        }
      } catch (err) {
        onToast(
          err instanceof Error ? err.message : 'Failed to save PDF form fields.',
          'error',
        );
      } finally {
        setSavingForm(false);
      }
    },
    [pdfBytes, savingForm, validationErrors, fields, deletedFieldNames, onApplyBytes, onToast],
  );

  const handleExportFormData = useCallback(
    (format: 'json' | 'csv' | 'xfdf' | 'fdf') => {
      if (fields.length === 0) {
        onToast('No form fields to export.', 'info');
        return;
      }
      const base = fileName.replace(/\.pdf$/i, '') || 'form-data';
      if (format === 'json') {
        triggerDownloadText(`${base}.json`, exportFormDataJson(fields), 'application/json');
      } else if (format === 'csv') {
        triggerDownloadText(`${base}.csv`, exportFormDataCsv(fields), 'text/csv;charset=utf-8');
      } else if (format === 'xfdf') {
        triggerDownloadText(`${base}.xfdf`, exportFormDataXfdf(fields, fileName), 'application/vnd.adobe.xfdf');
      } else {
        triggerDownloadText(`${base}.fdf`, exportFormDataFdf(fields, fileName), 'application/vnd.fdf');
      }
      onToast(`Exported form data as ${format.toUpperCase()}.`, 'success');
    },
    [fields, fileName, onToast],
  );

  const handleImportFormData = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
        let res: {fields: PdfFormFieldInfo[]; updatedCount: number};
        if (ext === 'json' || text.trim().startsWith('{')) {
          res = importFormDataJson(text, fields);
        } else if (ext === 'xfdf' || text.includes('<xfdf')) {
          res = importFormDataXfdf(text, fields);
        } else if (ext === 'fdf' || text.startsWith('%FDF')) {
          res = importFormDataFdf(text, fields);
        } else {
          res = importFormDataCsv(text, fields);
        }
        setFields(res.fields);
        setFormDirty(true);
        onToast(
          `Imported values into ${res.updatedCount} matching form field${res.updatedCount === 1 ? '' : 's'}.`,
          'success',
        );
      } catch (err) {
        onToast(
          err instanceof Error ? err.message : 'Failed to import form data file.',
          'error',
        );
      }
    },
    [fields, onToast],
  );

  /** Guided "Sign here" jump: navigates to the next unsigned signature field and opens signature picker. */
  const handleJumpToNextSignatureField = useCallback(() => {
    if (unsignedSignatureFields.length === 0) {
      onToast('All signature fields are signed.', 'success');
      return;
    }
    const next = unsignedSignatureFields[0];
    const targetPage = (next.pageIndex ?? 0) + 1;
    onJumpToPage(targetPage);
    setSelectedFieldId(next.id ?? null);
    setPendingSignFieldId(next.id ?? null);
    onOpenSignatureModal(next.id);
  }, [unsignedSignatureFields, onJumpToPage, onOpenSignatureModal, onToast]);

  const handleClickSignatureField = useCallback(
    (field: PdfFormFieldInfo) => {
      setSelectedFieldId(field.id ?? null);
      setPendingSignFieldId(field.id ?? null);
      onOpenSignatureModal(field.id);
    },
    [onOpenSignatureModal],
  );

  /** Stamps a signature PNG into the currently targeted signature field (or next unsigned one). */
  const stampSignatureIntoField = useCallback(
    (
      fieldId: string,
      dataUrl: string,
      meta?: {dateStamp?: string; caption?: string},
    ) => {
      setFields((prev) =>
        prev.map((f) =>
          f.id === fieldId
            ? {
                ...f,
                signedImageDataUrl: dataUrl,
                signedDateStamp: meta?.dateStamp,
                signedCaption: meta?.caption,
                value: 'Signed',
              }
            : f,
        ),
      );
      setPendingSignFieldId(null);
      setFormDirty(true);
      onToast('Signature applied to signature field. Click Save Form to embed into PDF.', 'success');
    },
    [onToast],
  );

  /** Cross-page Tab / Shift+Tab navigation handler */
  const handleTabNavigate = useCallback(
    (currentFieldId: string, backwards: boolean) => {
      const focusable = fields.filter((f) => !f.readOnly && f.type !== 'unknown');
      const idx = focusable.findIndex((f) => f.id === currentFieldId);
      if (idx === -1 || focusable.length <= 1) return;
      const nextIdx = (idx + (backwards ? -1 : 1) + focusable.length) % focusable.length;
      const nextField = focusable[nextIdx];
      if (!nextField?.id) return;
      const targetPage = (nextField.pageIndex ?? 0) + 1;
      if (targetPage !== currentPage) {
        onJumpToPage(targetPage);
      }
      window.setTimeout(() => {
        const el = document.querySelector<HTMLElement>(
          `[data-pdf-form-input="${nextField.id}"]`,
        );
        el?.focus();
      }, targetPage !== currentPage ? 140 : 10);
    },
    [fields, currentPage, onJumpToPage],
  );

  return {
    fields,
    selectedFieldId,
    selectedField,
    setSelectedFieldId,
    highlightFields,
    setHighlightFields,
    formDirty,
    savingForm,
    detectingFields,
    formsDesignerOpen,
    setFormsDesignerOpen,
    pendingSignFieldId,
    setPendingSignFieldId,
    autofillProfile,
    validationErrors,
    unsignedSignatureFields,
    updateFieldValue,
    updateFieldProps,
    updateFieldRect,
    addNewField,
    deleteField,
    handleAutoDetectFields,
    handleSaveAutofillProfile,
    handleAutoFill,
    handleClearForm,
    handleSaveFormToPdf,
    handleExportFormData,
    handleImportFormData,
    handleJumpToNextSignatureField,
    handleClickSignatureField,
    stampSignatureIntoField,
    handleTabNavigate,
  };
}
