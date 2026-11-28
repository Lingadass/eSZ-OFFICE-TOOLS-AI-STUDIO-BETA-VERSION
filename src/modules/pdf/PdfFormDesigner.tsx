import React, {useEffect, useRef, useState} from 'react';
import {
  AlignLeft,
  Calendar,
  CheckSquare,
  ChevronDown,
  CircleDot,
  Download,
  Eraser,
  Eye,
  EyeOff,
  FileCheck2,
  List,
  MousePointerClick,
  PenTool,
  Save,
  Sparkles,
  Trash2,
  Type,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  PdfAutofillProfile,
  PdfFormFieldFormat,
  PdfFormFieldInfo,
  PdfFormFieldType,
} from './pdfTypes';

export interface PdfFormDesignerProps {
  fields: PdfFormFieldInfo[];
  selectedField: PdfFormFieldInfo | null;
  highlightFields: boolean;
  formDirty: boolean;
  savingForm: boolean;
  detectingFields: boolean;
  unsignedSignatureCount: number;
  validationErrorCount: number;
  autofillProfile: PdfAutofillProfile;
  onToggleHighlight: () => void;
  onSelectField: (fieldId: string | null) => void;
  onAddField: (type: PdfFormFieldType) => void;
  onUpdateFieldProps: (fieldId: string, patch: Partial<PdfFormFieldInfo>) => void;
  onDeleteField: (fieldId: string) => void;
  onAutoDetect: () => void;
  onAutoFill: () => void;
  onSaveProfile: (profile: PdfAutofillProfile) => Promise<void>;
  onJumpToPage: (page: number) => void;
  onJumpToNextSignature: () => void;
  onExportData: (format: 'json' | 'csv' | 'xfdf' | 'fdf') => void;
  onImportData: (file: File) => void;
  onClearForm: () => void;
  onSaveForm: (flatten: boolean) => void;
  onClose: () => void;
}

const FIELD_PALETTE: Array<{
  type: PdfFormFieldType;
  label: string;
  Icon: React.FC<{className?: string}>;
}> = [
  {type: 'text', label: 'Text', Icon: Type},
  {type: 'multiline', label: 'Multiline', Icon: AlignLeft},
  {type: 'checkbox', label: 'Checkbox', Icon: CheckSquare},
  {type: 'radio', label: 'Radio', Icon: CircleDot},
  {type: 'dropdown', label: 'Dropdown', Icon: ChevronDown},
  {type: 'listbox', label: 'List Box', Icon: List},
  {type: 'date', label: 'Date', Icon: Calendar},
  {type: 'signature', label: 'Signature', Icon: PenTool},
  {type: 'button', label: 'Button', Icon: MousePointerClick},
];

export const PdfFormDesigner: React.FC<PdfFormDesignerProps> = ({
  fields,
  selectedField,
  highlightFields,
  formDirty,
  savingForm,
  detectingFields,
  unsignedSignatureCount,
  validationErrorCount,
  autofillProfile,
  onToggleHighlight,
  onSelectField,
  onAddField,
  onUpdateFieldProps,
  onDeleteField,
  onAutoDetect,
  onAutoFill,
  onSaveProfile,
  onJumpToPage,
  onJumpToNextSignature,
  onExportData,
  onImportData,
  onClearForm,
  onSaveForm,
  onClose,
}) => {
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileDraft, setProfileDraft] = useState<PdfAutofillProfile>(autofillProfile);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmFlatten, setConfirmFlatten] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setProfileDraft(autofillProfile);
  }, [autofillProfile]);

  const handleSaveProfileClick = async () => {
    await onSaveProfile(profileDraft);
    setProfileOpen(false);
  };

  return (
    <aside
      data-testid="pdf-form-designer-panel"
      aria-label="PDF Form Designer"
      className="flex w-80 shrink-0 flex-col border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2.5 dark:border-slate-800">
        <div>
          <h2 className="text-xs font-bold text-slate-900 dark:text-slate-100">
            Forms & Designer
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {fields.length} field{fields.length === 1 ? '' : 's'}
            {validationErrorCount > 0 ? ` · ${validationErrorCount} attention` : ''}
            {formDirty ? ' · Unsaved' : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close form designer"
          className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        {/* Guided Sign Here banner */}
        {unsignedSignatureCount > 0 && (
          <button
            type="button"
            data-testid="pdf-forms-sign-here-btn"
            onClick={onJumpToNextSignature}
            className="flex w-full items-center justify-between rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-left text-xs font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200"
          >
            <span className="inline-flex items-center gap-1.5">
              <PenTool className="h-3.5 w-3.5" />
              Sign here ({unsignedSignatureCount} remaining)
            </span>
            <span className="text-[10px] underline">Jump →</span>
          </button>
        )}

        {/* Quick Actions: Auto-detect, Highlight, Auto-fill */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            data-testid="pdf-forms-autodetect-btn"
            disabled={detectingFields}
            onClick={onAutoDetect}
            className="inline-flex min-h-[32px] items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-200"
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            {detectingFields ? 'Scanning…' : 'Auto-Detect'}
          </button>

          <button
            type="button"
            data-testid="pdf-forms-highlight-toggle"
            onClick={onToggleHighlight}
            className={`inline-flex min-h-[32px] items-center justify-center gap-1.5 rounded-lg border px-2 text-[11px] font-semibold ${
              highlightFields
                ? 'border-blue-600 bg-blue-700 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
            }`}
          >
            {highlightFields ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            Highlight
          </button>

          <button
            type="button"
            data-testid="pdf-forms-autofill-btn"
            onClick={onAutoFill}
            className="inline-flex min-h-[32px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <UserCheck className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
            Auto-Fill
          </button>

          <button
            type="button"
            data-testid="pdf-forms-profile-toggle"
            onClick={() => setProfileOpen((o) => !o)}
            className="inline-flex min-h-[32px] items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {profileOpen ? 'Hide Profile' : 'Edit Profile'}
          </button>
        </div>

        {/* Local Autofill Profile Editor (IndexedDB) */}
        {profileOpen && (
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-950">
            <p className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
              Saved Local Autofill Profile
            </p>
            {(
              [
                ['fullName', 'Full Name'],
                ['email', 'Email'],
                ['phone', 'Phone'],
                ['address', 'Address'],
                ['city', 'City'],
                ['country', 'Country'],
                ['company', 'Company'],
                ['title', 'Job Title'],
              ] as const
            ).map(([key, label]) => (
              <div key={key}>
                <label className="block text-[10px] font-medium text-slate-500">{label}</label>
                <input
                  type="text"
                  value={profileDraft[key]}
                  onChange={(e) =>
                    setProfileDraft((p) => ({...p, [key]: e.target.value}))
                  }
                  placeholder={label}
                  className="mt-0.5 h-7 w-full rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            ))}
            <button
              type="button"
              onClick={() => void handleSaveProfileClick()}
              className="mt-1 min-h-[30px] w-full rounded-lg bg-blue-700 text-xs font-semibold text-white hover:bg-blue-800"
            >
              Save Local Profile
            </button>
          </div>
        )}

        {/* Add Field Palette */}
        <div>
          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Add Field to Page
          </p>
          <div className="grid grid-cols-3 gap-1.5">
            {FIELD_PALETTE.map(({type, label, Icon}) => (
              <button
                key={type}
                type="button"
                data-testid={`pdf-add-field-${type}`}
                onClick={() => onAddField(type)}
                className="flex flex-col items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 py-2 text-[10px] font-semibold text-slate-700 hover:border-blue-500 hover:bg-blue-50 hover:text-blue-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-blue-950/40"
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Selected Field Properties */}
        {selectedField && selectedField.id && (
          <div
            data-testid="pdf-form-field-properties"
            className="space-y-2.5 rounded-xl border border-blue-200 bg-blue-50/40 p-2.5 dark:border-blue-900/60 dark:bg-blue-950/20"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wide text-blue-800 dark:text-blue-300">
                Field Properties ({selectedField.type})
              </span>
              <button
                type="button"
                onClick={() => onDeleteField(selectedField.id!)}
                aria-label="Delete selected form field"
                className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 dark:text-rose-400 dark:hover:bg-rose-950/40"
              >
                <Trash2 className="h-3 w-3" /> Delete
              </button>
            </div>

            <div>
              <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                Field Name
              </label>
              <input
                type="text"
                value={selectedField.name}
                onChange={(e) =>
                  onUpdateFieldProps(selectedField.id!, {name: e.target.value})
                }
                className="mt-0.5 h-7 w-full rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                Tooltip / Label
              </label>
              <input
                type="text"
                value={selectedField.tooltip ?? ''}
                onChange={(e) =>
                  onUpdateFieldProps(selectedField.id!, {tooltip: e.target.value})
                }
                placeholder="Hover hint or field label"
                className="mt-0.5 h-7 w-full rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>

            {selectedField.type === 'button' && (
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                  Button Label
                </label>
                <input
                  type="text"
                  value={selectedField.buttonLabel ?? ''}
                  onChange={(e) =>
                    onUpdateFieldProps(selectedField.id!, {buttonLabel: e.target.value})
                  }
                  className="mt-0.5 h-7 w-full rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            {selectedField.type === 'radio' && (
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                  Radio Group Name
                </label>
                <input
                  type="text"
                  value={selectedField.radioGroupName ?? selectedField.name}
                  onChange={(e) =>
                    onUpdateFieldProps(selectedField.id!, {radioGroupName: e.target.value})
                  }
                  className="mt-0.5 h-7 w-full rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            {(selectedField.type === 'dropdown' ||
              selectedField.type === 'listbox' ||
              selectedField.type === 'radio') && (
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                  Options (one per line)
                </label>
                <textarea
                  rows={3}
                  value={(selectedField.options ?? []).join('\n')}
                  onChange={(e) =>
                    onUpdateFieldProps(selectedField.id!, {
                      options: e.target.value
                        .split('\n')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
                  className="mt-0.5 w-full rounded-md border border-slate-200 bg-white p-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            {(selectedField.type === 'text' ||
              selectedField.type === 'multiline' ||
              selectedField.type === 'date') && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                      Default Value
                    </label>
                    <input
                      type="text"
                      value={String(selectedField.defaultValue ?? '')}
                      onChange={(e) =>
                        onUpdateFieldProps(selectedField.id!, {defaultValue: e.target.value})
                      }
                      className="mt-0.5 h-7 w-full rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                      Max Length
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={5000}
                      value={selectedField.maxLength ?? ''}
                      onChange={(e) => {
                        const n = parseInt(e.target.value, 10);
                        onUpdateFieldProps(selectedField.id!, {
                          maxLength: Number.isFinite(n) && n > 0 ? n : undefined,
                        });
                      }}
                      placeholder="Unlimited"
                      className="mt-0.5 h-7 w-full rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                      Format / Validate
                    </label>
                    <select
                      value={selectedField.format ?? 'none'}
                      onChange={(e) =>
                        onUpdateFieldProps(selectedField.id!, {
                          format: e.target.value as PdfFormFieldFormat,
                        })
                      }
                      className="mt-0.5 h-7 w-full rounded-md border border-slate-200 bg-white px-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    >
                      <option value="none">None</option>
                      <option value="number">Number</option>
                      <option value="date">Date</option>
                      <option value="email">Email</option>
                      <option value="phone">Phone</option>
                      <option value="regex">Custom Regex</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                      Font Size
                    </label>
                    <input
                      type="number"
                      min={6}
                      max={36}
                      value={selectedField.fontSize ?? 11}
                      onChange={(e) =>
                        onUpdateFieldProps(selectedField.id!, {
                          fontSize: Math.max(6, Math.min(36, Number(e.target.value) || 11)),
                        })
                      }
                      className="mt-0.5 h-7 w-full rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                {selectedField.format === 'regex' && (
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                      Regex Pattern
                    </label>
                    <input
                      type="text"
                      value={selectedField.validationPattern ?? ''}
                      onChange={(e) =>
                        onUpdateFieldProps(selectedField.id!, {validationPattern: e.target.value})
                      }
                      placeholder="e.g. ^[A-Z]{2}-\d{4}$"
                      className="mt-0.5 h-7 w-full rounded-md border border-slate-200 bg-white px-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                )}
              </>
            )}

            {/* Style & Tab Order */}
            <div className="grid grid-cols-3 gap-1.5">
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                  Border
                </label>
                <input
                  type="color"
                  value={selectedField.borderColor ?? '#2563EB'}
                  onChange={(e) =>
                    onUpdateFieldProps(selectedField.id!, {borderColor: e.target.value})
                  }
                  className="mt-0.5 h-7 w-full cursor-pointer rounded border border-slate-200 bg-white p-0.5"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                  Fill
                </label>
                <input
                  type="color"
                  value={selectedField.fillColor ?? '#FFFFFF'}
                  onChange={(e) =>
                    onUpdateFieldProps(selectedField.id!, {fillColor: e.target.value})
                  }
                  className="mt-0.5 h-7 w-full cursor-pointer rounded border border-slate-200 bg-white p-0.5"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                  Tab #
                </label>
                <input
                  type="number"
                  min={1}
                  value={selectedField.tabOrder ?? 1}
                  onChange={(e) =>
                    onUpdateFieldProps(selectedField.id!, {
                      tabOrder: Math.max(1, parseInt(e.target.value, 10) || 1),
                    })
                  }
                  className="mt-0.5 h-7 w-full rounded-md border border-slate-200 bg-white px-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex items-center gap-4 pt-0.5">
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={Boolean(selectedField.required)}
                  onChange={(e) =>
                    onUpdateFieldProps(selectedField.id!, {required: e.target.checked})
                  }
                  className="h-3.5 w-3.5 accent-rose-600"
                />
                Required
              </label>
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={Boolean(selectedField.readOnly)}
                  onChange={(e) =>
                    onUpdateFieldProps(selectedField.id!, {readOnly: e.target.checked})
                  }
                  className="h-3.5 w-3.5 accent-blue-700"
                />
                Read-only
              </label>
            </div>
          </div>
        )}

        {/* Fields Directory */}
        <div>
          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Fields in Document ({fields.length})
          </p>
          {fields.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-200 p-3 text-center text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
              No form fields yet. Add fields above or click Auto-Detect.
            </p>
          ) : (
            <ul className="max-h-44 space-y-1 overflow-y-auto">
              {fields.map((f) => {
                const isSel = selectedField?.id === f.id;
                return (
                  <li key={f.id ?? f.name}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectField(f.id ?? null);
                        onJumpToPage((f.pageIndex ?? 0) + 1);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg border px-2 py-1.5 text-left text-[11px] transition-colors ${
                        isSel
                          ? 'border-blue-600 bg-blue-50 font-semibold text-blue-900 dark:bg-blue-950/50 dark:text-blue-200'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200'
                      }`}
                    >
                      <span className="truncate">
                        {f.name}
                        {f.required && <span className="ml-1 font-bold text-rose-600">*</span>}
                      </span>
                      <span className="ml-2 shrink-0 text-[10px] text-slate-400">
                        p.{(f.pageIndex ?? 0) + 1} · {f.type}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Form Data Import / Export */}
        <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-950">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
              Form Data Import / Export
            </span>
            <input
              ref={importInputRef}
              type="file"
              accept=".json,.csv,.xfdf,.fdf,application/json,text/csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImportData(file);
                e.currentTarget.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex h-6 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[10px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <Upload className="h-3 w-3" /> Import
            </button>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {(['json', 'csv', 'xfdf', 'fdf'] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => onExportData(fmt)}
                className="inline-flex h-7 items-center justify-center gap-1 rounded-md border border-slate-200 bg-white text-[10px] font-semibold uppercase text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <Download className="h-2.5 w-2.5" />
                {fmt}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Footer Lifecycle Actions */}
      <div className="space-y-2 border-t border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
        <button
          type="button"
          data-testid="pdf-forms-save-btn"
          disabled={savingForm || (!formDirty && fields.length === 0)}
          onClick={() => onSaveForm(false)}
          className="inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-xl bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" />
          {savingForm ? 'Saving Form…' : 'Save Form to PDF'}
        </button>

        <div className="grid grid-cols-2 gap-1.5">
          {confirmClear ? (
            <button
              type="button"
              onClick={() => {
                onClearForm();
                setConfirmClear(false);
              }}
              className="min-h-[32px] rounded-lg bg-rose-700 px-2 text-[11px] font-semibold text-white hover:bg-rose-800"
            >
              Confirm Clear?
            </button>
          ) : (
            <button
              type="button"
              disabled={fields.length === 0}
              onClick={() => {
                setConfirmClear(true);
                setConfirmFlatten(false);
              }}
              className="inline-flex min-h-[32px] items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <Eraser className="h-3.5 w-3.5" /> Clear Form
            </button>
          )}

          {confirmFlatten ? (
            <button
              type="button"
              onClick={() => {
                onSaveForm(true);
                setConfirmFlatten(false);
              }}
              className="min-h-[32px] rounded-lg bg-amber-600 px-2 text-[11px] font-semibold text-white hover:bg-amber-700"
            >
              Confirm Flatten?
            </button>
          ) : (
            <button
              type="button"
              disabled={savingForm || fields.length === 0}
              onClick={() => {
                setConfirmFlatten(true);
                setConfirmClear(false);
              }}
              className="inline-flex min-h-[32px] items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <FileCheck2 className="h-3.5 w-3.5" /> Flatten Form
            </button>
          )}
        </div>
      </div>
    </aside>
  );
};
