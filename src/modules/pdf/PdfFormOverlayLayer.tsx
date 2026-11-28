import React, {useRef} from 'react';
import {AlertCircle, PenTool} from 'lucide-react';
import type {PdfFormFieldInfo, PdfNormalizedBox} from './pdfTypes';

export interface PdfFormOverlayLayerProps {
  pageIndex: number;
  cssWidth: number;
  cssHeight: number;
  scale: number;
  fields: PdfFormFieldInfo[];
  highlightFields: boolean;
  designerActive: boolean;
  selectedFieldId: string | null;
  validationErrors: Map<string, string>;
  handTool: boolean;
  onSelectField: (fieldId: string | null) => void;
  onChangeValue: (fieldId: string, value: string | boolean) => void;
  onUpdateRect: (fieldId: string, rect: PdfNormalizedBox) => void;
  onClickSignatureField: (field: PdfFormFieldInfo) => void;
  onTabNavigate: (fieldId: string, backwards: boolean) => void;
}

export const PdfFormOverlayLayer: React.FC<PdfFormOverlayLayerProps> = React.memo(
  ({
    pageIndex,
    cssWidth,
    cssHeight,
    scale,
    fields,
    highlightFields,
    designerActive,
    selectedFieldId,
    validationErrors,
    handTool,
    onSelectField,
    onChangeValue,
    onUpdateRect,
    onClickSignatureField,
    onTabNavigate,
  }) => {
    const dragRef = useRef<{
      fieldId: string;
      mode: 'move' | 'resize';
      startClientX: number;
      startClientY: number;
      startRect: PdfNormalizedBox;
    } | null>(null);

    const pageFields = fields.filter(
      (f) => (f.pageIndex ?? 0) === pageIndex && Boolean(f.rect),
    );

    if (pageFields.length === 0) return null;

    const handlePointerDownControl = (
      e: React.PointerEvent<HTMLElement>,
      field: PdfFormFieldInfo,
      mode: 'move' | 'resize',
    ) => {
      if (!designerActive || !field.id || !field.rect) return;
      e.stopPropagation();
      e.preventDefault();
      onSelectField(field.id);
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = {
        fieldId: field.id,
        mode,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startRect: {...field.rect},
      };
    };

    const handlePointerMoveControl = (e: React.PointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (!drag || cssWidth <= 0 || cssHeight <= 0) return;
      e.stopPropagation();
      const dx = (e.clientX - drag.startClientX) / cssWidth;
      const dy = (e.clientY - drag.startClientY) / cssHeight;

      if (drag.mode === 'move') {
        const nextX = Math.max(0, Math.min(1 - drag.startRect.width, drag.startRect.x + dx));
        const nextY = Math.max(0, Math.min(1 - drag.startRect.height, drag.startRect.y + dy));
        onUpdateRect(drag.fieldId, {
          ...drag.startRect,
          x: nextX,
          y: nextY,
        });
      } else {
        const nextW = Math.max(0.02, Math.min(1 - drag.startRect.x, drag.startRect.width + dx));
        const nextH = Math.max(0.018, Math.min(1 - drag.startRect.y, drag.startRect.height + dy));
        onUpdateRect(drag.fieldId, {
          ...drag.startRect,
          width: nextW,
          height: nextH,
        });
      }
    };

    const handlePointerUpControl = (e: React.PointerEvent<HTMLElement>) => {
      if (!dragRef.current) return;
      e.stopPropagation();
      dragRef.current = null;
    };

    const handleKeyDown = (e: React.KeyboardEvent, fieldId: string) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        onTabNavigate(fieldId, e.shiftKey);
      }
    };

    return (
      <div
        data-testid={`pdf-form-layer-${pageIndex + 1}`}
        className={`absolute inset-0 z-30 ${handTool ? 'pointer-events-none' : 'pointer-events-none'}`}
      >
        {pageFields.map((field) => {
          const rect = field.rect!;
          const fieldId = field.id ?? field.name;
          const isSelected = designerActive && selectedFieldId === fieldId;
          const errorMsg = validationErrors.get(fieldId);
          const isRequiredEmpty = Boolean(
            field.required &&
              (field.type === 'checkbox'
                ? !field.value
                : field.type === 'signature'
                  ? !field.signedImageDataUrl
                  : !String(field.value ?? '').trim()),
          );

          const fontSizePx = Math.max(9, Math.min(26, Math.round((field.fontSize ?? 11) * scale)));

          const boxStyle: React.CSSProperties = {
            left: `${rect.x * 100}%`,
            top: `${rect.y * 100}%`,
            width: `${rect.width * 100}%`,
            height: `${rect.height * 100}%`,
          };

          const baseBg = highlightFields
            ? 'bg-blue-50/85 hover:bg-blue-100/80'
            : 'bg-white/75 hover:bg-blue-50/50';
          const borderClass = isSelected
            ? 'ring-2 ring-blue-600 border-blue-600'
            : errorMsg || isRequiredEmpty
              ? 'border-rose-500 ring-1 ring-rose-500/60'
              : highlightFields
                ? 'border-blue-500/70'
                : 'border-slate-400/70';

          return (
            <div
              key={fieldId}
              data-pdf-form-field={field.name}
              data-pdf-form-type={field.type}
              data-pdf-form-required={field.required ? 'true' : 'false'}
              title={errorMsg ? `${field.tooltip || field.name}: ${errorMsg}` : field.tooltip || field.name}
              style={boxStyle}
              onClick={(e) => {
                e.stopPropagation();
                if (designerActive) onSelectField(fieldId);
              }}
              className={`pointer-events-auto absolute rounded-[3px] border transition-colors ${baseBg} ${borderClass}`}
            >
              {/* Required badge */}
              {field.required && (
                <span
                  aria-label="Required field"
                  title={errorMsg || 'Required field'}
                  className="pointer-events-none absolute -right-1.5 -top-1.5 z-10 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-rose-600 text-[9px] font-bold leading-none text-white shadow-xs"
                >
                  *
                </span>
              )}

              {/* Validation warning icon (for format errors when non-empty) */}
              {errorMsg && !isRequiredEmpty && (
                <span
                  title={errorMsg}
                  className="pointer-events-none absolute -right-1.5 -top-1.5 z-10 flex h-4 w-4 items-center justify-center rounded-full bg-amber-500 text-white shadow-xs"
                >
                  <AlertCircle className="h-2.5 w-2.5" />
                </span>
              )}

              {/* Designer drag-handle bar when designerActive */}
              {designerActive && (
                <div
                  onPointerDown={(e) => handlePointerDownControl(e, field, 'move')}
                  onPointerMove={handlePointerMoveControl}
                  onPointerUp={handlePointerUpControl}
                  onPointerCancel={handlePointerUpControl}
                  className={`absolute -top-4 left-0 z-20 flex max-w-full cursor-move items-center gap-1 rounded-t px-1.5 py-0.5 text-[9px] font-semibold leading-none whitespace-nowrap shadow-xs ${
                    isSelected
                      ? 'bg-blue-700 text-white'
                      : 'bg-slate-800/80 text-white hover:bg-blue-700'
                  }`}
                >
                  <span className="truncate">{field.name}</span>
                </div>
              )}

              {/* Field control by type */}
              {field.type === 'checkbox' ? (
                <label className="flex h-full w-full cursor-pointer items-center justify-center">
                  <input
                    type="checkbox"
                    data-pdf-form-input={fieldId}
                    aria-label={field.tooltip || field.name}
                    checked={Boolean(field.value)}
                    disabled={field.readOnly}
                    onChange={(e) => onChangeValue(fieldId, e.target.checked)}
                    onKeyDown={(e) => handleKeyDown(e, fieldId)}
                    className="h-[80%] w-[80%] min-h-[12px] min-w-[12px] cursor-pointer accent-blue-700"
                  />
                </label>
              ) : field.type === 'multiline' ? (
                <textarea
                  data-pdf-form-input={fieldId}
                  aria-label={field.tooltip || field.name}
                  value={String(field.value ?? '')}
                  readOnly={field.readOnly}
                  maxLength={field.maxLength}
                  placeholder={field.tooltip || field.name}
                  onFocus={() => designerActive && onSelectField(fieldId)}
                  onChange={(e) => onChangeValue(fieldId, e.target.value)}
                  onKeyDown={(e) => handleKeyDown(e, fieldId)}
                  style={{fontSize: `${fontSizePx}px`}}
                  className="h-full w-full resize-none bg-transparent px-1 py-0.5 leading-snug text-slate-900 placeholder:text-slate-400 focus:bg-white/95 focus:outline-none"
                />
              ) : field.type === 'dropdown' ? (
                <select
                  data-pdf-form-input={fieldId}
                  aria-label={field.tooltip || field.name}
                  value={String(field.value ?? '')}
                  disabled={field.readOnly}
                  onFocus={() => designerActive && onSelectField(fieldId)}
                  onChange={(e) => onChangeValue(fieldId, e.target.value)}
                  onKeyDown={(e) => handleKeyDown(e, fieldId)}
                  style={{fontSize: `${fontSizePx}px`}}
                  className="h-full w-full bg-transparent px-1 text-slate-900 focus:bg-white/95 focus:outline-none"
                >
                  <option value="">Select…</option>
                  {(field.options ?? []).map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              ) : field.type === 'listbox' ? (
                <select
                  data-pdf-form-input={fieldId}
                  aria-label={field.tooltip || field.name}
                  size={Math.min(4, Math.max(2, (field.options ?? []).length))}
                  value={String(field.value ?? '')}
                  disabled={field.readOnly}
                  onFocus={() => designerActive && onSelectField(fieldId)}
                  onChange={(e) => onChangeValue(fieldId, e.target.value)}
                  onKeyDown={(e) => handleKeyDown(e, fieldId)}
                  style={{fontSize: `${Math.max(9, fontSizePx - 1)}px`}}
                  className="h-full w-full bg-transparent px-1 text-slate-900 focus:bg-white/95 focus:outline-none"
                >
                  {(field.options ?? []).map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              ) : field.type === 'radio' ? (
                <div
                  role="radiogroup"
                  aria-label={field.tooltip || field.name}
                  className="flex h-full w-full flex-wrap items-center gap-x-2 gap-y-0.5 overflow-hidden px-1"
                >
                  {(field.options && field.options.length > 0 ? field.options : ['Option 1', 'Option 2']).map(
                    (opt, idx) => (
                      <label
                        key={opt}
                        style={{fontSize: `${Math.max(9, fontSizePx - 1)}px`}}
                        className="inline-flex cursor-pointer items-center gap-1 text-slate-900"
                      >
                        <input
                          type="radio"
                          data-pdf-form-input={idx === 0 ? fieldId : undefined}
                          name={`pdf_radio_${fieldId}`}
                          value={opt}
                          checked={String(field.value ?? '') === opt}
                          disabled={field.readOnly}
                          onChange={() => onChangeValue(fieldId, opt)}
                          onKeyDown={(e) => handleKeyDown(e, fieldId)}
                          className="h-3 w-3 accent-blue-700"
                        />
                        <span className="truncate">{opt}</span>
                      </label>
                    ),
                  )}
                </div>
              ) : field.type === 'signature' ? (
                <button
                  type="button"
                  data-pdf-form-input={fieldId}
                  data-pdf-signature-field={field.name}
                  aria-label={field.signedImageDataUrl ? `Signed: ${field.name}` : `Sign here: ${field.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onClickSignatureField(field);
                  }}
                  onKeyDown={(e) => handleKeyDown(e, fieldId)}
                  className="flex h-full w-full items-center justify-center overflow-hidden px-1.5 text-blue-800 hover:bg-blue-100/70 focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {field.signedImageDataUrl ? (
                    <div className="flex h-full w-full flex-col items-center justify-center overflow-hidden">
                      <img
                        src={field.signedImageDataUrl}
                        alt={`Signature for ${field.name}`}
                        className="max-h-[78%] max-w-full object-contain"
                      />
                      {(field.signedCaption || field.signedDateStamp) && (
                        <span className="w-full truncate text-center text-[8px] font-medium text-slate-700">
                          {[field.signedCaption, field.signedDateStamp].filter(Boolean).join(' · ')}
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded bg-amber-100/95 px-1.5 py-0.5 text-[10px] font-bold text-amber-900 ring-1 ring-amber-400">
                      <PenTool className="h-3 w-3 shrink-0" />
                      Sign here
                    </span>
                  )}
                </button>
              ) : field.type === 'button' ? (
                <button
                  type="button"
                  data-pdf-form-input={fieldId}
                  disabled={field.readOnly}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (designerActive) onSelectField(fieldId);
                  }}
                  onKeyDown={(e) => handleKeyDown(e, fieldId)}
                  style={{fontSize: `${fontSizePx}px`}}
                  className="flex h-full w-full items-center justify-center rounded-[2px] bg-slate-100/95 px-2 font-semibold text-slate-800 hover:bg-slate-200"
                >
                  {field.buttonLabel || field.name}
                </button>
              ) : (
                <input
                  type={field.type === 'date' ? 'date' : 'text'}
                  data-pdf-form-input={fieldId}
                  aria-label={field.tooltip || field.name}
                  value={String(field.value ?? '')}
                  readOnly={field.readOnly}
                  maxLength={field.maxLength}
                  placeholder={field.type === 'date' ? undefined : field.tooltip || field.name}
                  onFocus={() => designerActive && onSelectField(fieldId)}
                  onChange={(e) => onChangeValue(fieldId, e.target.value)}
                  onKeyDown={(e) => handleKeyDown(e, fieldId)}
                  style={{fontSize: `${fontSizePx}px`}}
                  className="h-full w-full bg-transparent px-1 text-slate-900 placeholder:text-slate-400 focus:bg-white/95 focus:outline-none"
                />
              )}

              {/* Bottom-right resize handle in Designer mode */}
              {designerActive && isSelected && (
                <div
                  role="presentation"
                  title="Drag to resize field"
                  onPointerDown={(e) => handlePointerDownControl(e, field, 'resize')}
                  onPointerMove={handlePointerMoveControl}
                  onPointerUp={handlePointerUpControl}
                  onPointerCancel={handlePointerUpControl}
                  className="absolute -bottom-1.5 -right-1.5 z-20 h-3 w-3 cursor-nwse-resize rounded-xs border border-white bg-blue-700 shadow-xs"
                />
              )}
            </div>
          );
        })}
      </div>
    );
  },
);
PdfFormOverlayLayer.displayName = 'PdfFormOverlayLayer';
