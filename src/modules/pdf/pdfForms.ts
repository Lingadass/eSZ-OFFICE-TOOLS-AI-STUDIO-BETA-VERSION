import {
  PDFArray,
  PDFButton,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFOptionList,
  PDFRadioGroup,
  PDFRef,
  PDFSignature,
  PDFString,
  PDFTextField,
  StandardFonts,
  rgb,
  type PDFField,
  type PDFPage,
} from 'pdf-lib';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import type {
  PdfAutofillProfile,
  PdfFormFieldFormat,
  PdfFormFieldInfo,
  PdfFormFieldType,
  PdfNormalizedBox,
} from './pdfTypes';
import {displayRectToPdfRect, pdfRectToDisplayRect} from './pdfCoordUtils';
import {normalizeRotation} from './pdfViewerUtils';
import {extractRawTextRuns, type PdfRawTextRun} from './pdfTextEdit';

const FLAG_READ_ONLY = 1 << 0; // Bit 1
const FLAG_REQUIRED = 1 << 1; // Bit 2
const FLAG_MULTILINE = 1 << 12; // Bit 13

function hexToRgbColor(hex?: string) {
  if (!hex || hex === 'transparent') return undefined;
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return undefined;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  return rgb(r, g, b);
}

function decodePdfStringValue(val: unknown): string {
  if (val instanceof PDFString) return val.decodeText();
  if (val instanceof PDFHexString) return val.decodeText();
  if (val instanceof PDFName) return val.decodeText();
  return '';
}

function readNumericRect(dict: PDFDict): [number, number, number, number] | null {
  const rectObj = dict.lookup(PDFName.of('Rect'));
  if (!(rectObj instanceof PDFArray) || rectObj.size() < 4) return null;
  const nums: number[] = [];
  for (let i = 0; i < 4; i++) {
    const item = rectObj.lookup(i);
    if (item instanceof PDFNumber) {
      nums.push(item.asNumber());
    } else {
      return null;
    }
  }
  return [
    Math.min(nums[0], nums[2]),
    Math.min(nums[1], nums[3]),
    Math.max(nums[0], nums[2]),
    Math.max(nums[1], nums[3]),
  ];
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array | null {
  const parts = dataUrl.split(',');
  if (parts.length < 2) return null;
  try {
    const binary = atob(parts[1]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function inferFieldFormat(name: string, tooltip?: string): PdfFormFieldFormat {
  const combined = `${name} ${tooltip ?? ''}`
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase();
  if (/\b(email|e mail)\b/.test(combined)) return 'email';
  if (/\b(date|dob|birthday|signed\s*on)\b/.test(combined)) return 'date';
  if (/\b(phone|tel|mobile|fax)\b/.test(combined)) return 'phone';
  if (/\b(amount|total|price|qty|quantity|age|zip|postal|number)\b/.test(combined)) return 'number';
  return 'none';
}

function inferStandardFont(family?: string): StandardFonts {
  const lower = (family ?? '').toLowerCase();
  if (lower.includes('serif') || lower.includes('times') || lower.includes('georgia')) {
    return StandardFonts.TimesRoman;
  }
  if (lower.includes('mono') || lower.includes('courier')) {
    return StandardFonts.Courier;
  }
  return StandardFonts.Helvetica;
}

/**
 * Extracts all interactive AcroForm fields with exact display-space coordinates,
 * flags (required / readOnly / multiline), tooltips, maxLength, options, and current values.
 */
export async function extractRichPdfFormFields(
  pdfBytes: Uint8Array,
): Promise<PdfFormFieldInfo[]> {
  const pdfDoc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  const pages = pdfDoc.getPages();

  // Map page Ref tag -> page index + metrics
  const pageRefToIndex = new Map<string, number>();
  const widgetRefToPageIndex = new Map<string, number>();

  pages.forEach((page, pageIndex) => {
    pageRefToIndex.set(page.ref.toString(), pageIndex);
    const annots = page.node.lookup(PDFName.of('Annots'));
    if (annots instanceof PDFArray) {
      for (let i = 0; i < annots.size(); i++) {
        const raw = annots.get(i);
        if (raw instanceof PDFRef) {
          widgetRefToPageIndex.set(raw.toString(), pageIndex);
        }
      }
    }
  });

  const form = pdfDoc.getForm();
  const fields = form.getFields();
  const result: PdfFormFieldInfo[] = [];

  for (let idx = 0; idx < fields.length; idx++) {
    const field: PDFField = fields[idx];
    const name = field.getName();
    const dict = field.acroField.dict;
    const widgets = field.acroField.getWidgets();

    // Read flags (/Ff), tooltip (/TU), default value (/DV)
    const ffObj = dict.lookup(PDFName.of('Ff'));
    const ff = ffObj instanceof PDFNumber ? ffObj.asNumber() : 0;
    const required = Boolean(ff & FLAG_REQUIRED) || field.isRequired();
    const readOnly = Boolean(ff & FLAG_READ_ONLY) || field.isReadOnly();
    const tooltip = decodePdfStringValue(dict.lookup(PDFName.of('TU'))) || undefined;
    const defaultValRaw = decodePdfStringValue(dict.lookup(PDFName.of('DV')));

    // Determine page index and display bounding box from widgets
    let pageIndex = 0;
    let combinedRect: [number, number, number, number] | null = null;
    for (const w of widgets) {
      const pRef = w.P();
      if (pRef && pageRefToIndex.has(pRef.toString())) {
        pageIndex = pageRefToIndex.get(pRef.toString())!;
      } else {
        // Scan widget reference against page /Annots
        const wRef = pdfDoc.context.getObjectRef(w.dict);
        if (wRef && widgetRefToPageIndex.has(wRef.toString())) {
          pageIndex = widgetRefToPageIndex.get(wRef.toString())!;
        }
      }
      const r = readNumericRect(w.dict);
      if (r) {
        if (!combinedRect) {
          combinedRect = [...r] as [number, number, number, number];
        } else {
          combinedRect = [
            Math.min(combinedRect[0], r[0]),
            Math.min(combinedRect[1], r[1]),
            Math.max(combinedRect[2], r[2]),
            Math.max(combinedRect[3], r[3]),
          ];
        }
      }
    }
    // Also fallback to merged field/widget dict rect
    if (!combinedRect) {
      combinedRect = readNumericRect(dict);
    }

    const page = pages[pageIndex] ?? pages[0];
    let displayRect: PdfNormalizedBox | undefined;
    if (combinedRect && page) {
      const {width, height} = page.getSize();
      const rot = normalizeRotation(page.getRotation().angle);
      displayRect = pdfRectToDisplayRect(combinedRect, width, height, rot);
    }

    let type: PdfFormFieldType = 'unknown';
    let value: string | boolean = '';
    let options: string[] | undefined;
    let maxLength: number | undefined;
    let buttonLabel: string | undefined;
    let format: PdfFormFieldFormat = inferFieldFormat(name, tooltip);

    if (field instanceof PDFTextField) {
      const isMulti = Boolean(ff & FLAG_MULTILINE) || field.isMultiline();
      type = isMulti ? 'multiline' : format === 'date' ? 'date' : 'text';
      value = field.getText() ?? '';
      maxLength = field.getMaxLength() ?? undefined;
    } else if (field instanceof PDFCheckBox) {
      type = 'checkbox';
      value = field.isChecked();
      format = 'none';
    } else if (field instanceof PDFDropdown) {
      type = 'dropdown';
      options = field.getOptions();
      value = field.getSelected()[0] ?? '';
      format = 'none';
    } else if (field instanceof PDFOptionList) {
      type = 'listbox';
      options = field.getOptions();
      value = field.getSelected()[0] ?? '';
      format = 'none';
    } else if (field instanceof PDFRadioGroup) {
      type = 'radio';
      options = field.getOptions();
      value = field.getSelected() ?? '';
      format = 'none';
    } else if (field instanceof PDFSignature) {
      type = 'signature';
      value = '';
      format = 'none';
    } else if (field instanceof PDFButton) {
      type = 'button';
      value = '';
      format = 'none';
      const firstWidget = widgets[0];
      const mk = firstWidget?.dict.lookup(PDFName.of('MK'));
      if (mk instanceof PDFDict) {
        buttonLabel = decodePdfStringValue(mk.lookup(PDFName.of('CA'))) || name;
      } else {
        buttonLabel = name;
      }
    } else {
      const ft = dict.lookup(PDFName.of('FT'));
      if (ft instanceof PDFName && ft.asString() === '/Sig') {
        type = 'signature';
        value = '';
        format = 'none';
      }
    }

    result.push({
      id: `ff_${idx}_${name.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
      name,
      type,
      value,
      options,
      pageIndex,
      rect: displayRect,
      defaultValue: type === 'checkbox' ? defaultValRaw === 'Yes' : defaultValRaw || undefined,
      tooltip,
      required,
      readOnly,
      maxLength,
      fontFamily: 'Helvetica',
      fontSize: 11,
      borderColor: '#64748B',
      fillColor: '#FFFFFF',
      tabOrder: idx + 1,
      format,
      radioGroupName: type === 'radio' ? name : undefined,
      buttonLabel,
      isNew: false,
    });
  }

  // Sort deterministically by page, then top-to-bottom, left-to-right for natural Tab navigation
  result.sort((a, b) => {
    const pA = a.pageIndex ?? 0;
    const pB = b.pageIndex ?? 0;
    if (pA !== pB) return pA - pB;
    const rA = a.rect;
    const rB = b.rect;
    if (!rA || !rB) return 0;
    if (Math.abs(rA.y - rB.y) > 0.015) return rA.y - rB.y;
    return rA.x - rB.x;
  });

  result.forEach((f, i) => {
    f.tabOrder = i + 1;
  });

  return result;
}

/**
 * Helper to create a real ISO 32000 `/FT /Sig` signature AcroForm field + widget annotation
 * on the given page, registered into catalog `/AcroForm /Fields` and page `/Annots`.
 */
function addSignatureFieldToPage(
  pdfDoc: PDFDocument,
  page: PDFPage,
  field: PdfFormFieldInfo,
  pdfRect: [number, number, number, number],
): void {
  const context = pdfDoc.context;
  let ff = 0;
  if (field.readOnly) ff |= FLAG_READ_ONLY;
  if (field.required) ff |= FLAG_REQUIRED;

  const sigDict = context.obj({
    Type: PDFName.of('Annot'),
    Subtype: PDFName.of('Widget'),
    FT: PDFName.of('Sig'),
    T: PDFString.of(field.name),
    TU: PDFString.of(field.tooltip || 'Signature field'),
    Rect: pdfRect,
    P: page.ref,
    F: 4, // Print flag
    Ff: ff,
    BS: context.obj({W: 1, S: PDFName.of('S')}),
  });

  const sigRef = context.register(sigDict);

  // Add to page /Annots
  let annots = page.node.lookup(PDFName.of('Annots'));
  if (!(annots instanceof PDFArray)) {
    annots = context.obj([]);
    page.node.set(PDFName.of('Annots'), annots);
  }
  (annots as PDFArray).push(sigRef);

  // Ensure catalog /AcroForm exists and push to /Fields
  const form = pdfDoc.getForm();
  const fieldsArr = form.acroForm.dict.lookup(PDFName.of('Fields'));
  if (fieldsArr instanceof PDFArray) {
    fieldsArr.push(sigRef);
  } else {
    form.acroForm.dict.set(PDFName.of('Fields'), context.obj([sigRef]));
  }
}

function updateWidgetRect(
  field: PDFField,
  pdfRect: [number, number, number, number],
): void {
  const widgets = field.acroField.getWidgets();
  if (widgets.length === 1) {
    const [x1, y1, x2, y2] = pdfRect;
    widgets[0].setRectangle({
      x: x1,
      y: y1,
      width: Math.max(8, x2 - x1),
      height: Math.max(8, y2 - y1),
    });
  }
}

/**
 * Applies form field creations, edits, moves/resizes, deletions, visible signature stamps,
 * and optional flattening into valid ISO 32000 PDF bytes.
 */
export async function saveRichPdfFormFields(
  pdfBytes: Uint8Array,
  fields: PdfFormFieldInfo[],
  options?: {
    flatten?: boolean;
    deletedFieldNames?: string[];
  },
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(pdfBytes, {ignoreEncryption: true});
  const pages = pdfDoc.getPages();
  const form = pdfDoc.getForm();
  const helvFont = await pdfDoc.embedFont(StandardFonts.Helvetica);

  // 1. Remove deleted fields first
  if (options?.deletedFieldNames && options.deletedFieldNames.length > 0) {
    const deleteSet = new Set(options.deletedFieldNames);
    for (const existing of [...form.getFields()]) {
      if (deleteSet.has(existing.getName())) {
        try {
          form.removeField(existing);
        } catch {
          // Fallback: remove from AcroForm /Fields directly (e.g. /Sig fields)
          const fieldsArr = form.acroForm.dict.lookup(PDFName.of('Fields'));
          if (fieldsArr instanceof PDFArray) {
            for (let i = fieldsArr.size() - 1; i >= 0; i--) {
              const entry = fieldsArr.lookup(i);
              if (entry instanceof PDFDict) {
                const t = decodePdfStringValue(entry.lookup(PDFName.of('T')));
                if (t === existing.getName()) {
                  fieldsArr.remove(i);
                }
              }
            }
          }
        }
      }
    }
  }

  // Track existing field names
  const existingMap = new Map<string, PDFField>();
  for (const f of form.getFields()) {
    existingMap.set(f.getName(), f);
  }

  const usedNames = new Set<string>(existingMap.keys());
  const ensureUniqueName = (rawName: string): string => {
    const base = rawName.trim() || 'Field';
    if (!usedNames.has(base)) {
      usedNames.add(base);
      return base;
    }
    let n = 2;
    while (usedNames.has(`${base}_${n}`)) n++;
    const next = `${base}_${n}`;
    usedNames.add(next);
    return next;
  };

  // 2. Create new fields & update existing ones
  for (const item of fields) {
    const pageIdx = Math.max(0, Math.min(pages.length - 1, item.pageIndex ?? 0));
    const page = pages[pageIdx];
    if (!page) continue;

    const {width: pageW, height: pageH} = page.getSize();
    const rot = normalizeRotation(page.getRotation().angle);
    const box: PdfNormalizedBox = item.rect ?? {x: 0.1, y: 0.1, width: 0.25, height: 0.04};
    const pdfRect = displayRectToPdfRect(box, pageW, pageH, rot);
    const rectX = pdfRect[0];
    const rectY = pdfRect[1];
    const rectW = Math.max(12, pdfRect[2] - pdfRect[0]);
    const rectH = Math.max(12, pdfRect[3] - pdfRect[1]);

    const borderColor = hexToRgbColor(item.borderColor) ?? rgb(0.39, 0.45, 0.55);
    const bgColor = hexToRgbColor(item.fillColor);

    let pdfField = existingMap.get(item.name);

    // Create if new or missing from PDF
    if (!pdfField) {
      const uniqueName = ensureUniqueName(
        item.type === 'radio' ? item.radioGroupName || item.name : item.name,
      );
      if (item.type === 'text' || item.type === 'multiline' || item.type === 'date') {
        const tf = form.createTextField(uniqueName);
        if (item.type === 'multiline') tf.enableMultiline();
        if (item.maxLength && item.maxLength > 0) tf.setMaxLength(item.maxLength);
        tf.addToPage(page, {
          x: rectX,
          y: rectY,
          width: rectW,
          height: rectH,
          borderColor,
          backgroundColor: bgColor ?? rgb(0.98, 0.99, 1),
          borderWidth: 1,
        });
        pdfField = tf;
      } else if (item.type === 'checkbox') {
        const cb = form.createCheckBox(uniqueName);
        const side = Math.max(12, Math.min(rectW, rectH));
        cb.addToPage(page, {
          x: rectX,
          y: rectY,
          width: side,
          height: side,
          borderColor,
          backgroundColor: bgColor ?? rgb(1, 1, 1),
          borderWidth: 1,
        });
        pdfField = cb;
      } else if (item.type === 'radio') {
        const rg = form.createRadioGroup(uniqueName);
        const opts = item.options && item.options.length > 0 ? item.options : ['Option 1', 'Option 2'];
        const horizontal = rectW >= rectH * 1.6;
        const count = opts.length;
        opts.forEach((opt, i) => {
          const btnSize = Math.max(12, Math.min(18, horizontal ? rectH : rectH / count - 2));
          const ox = horizontal ? rectX + (i * rectW) / count : rectX;
          const oy = horizontal ? rectY + (rectH - btnSize) / 2 : rectY + rectH - (i + 1) * (rectH / count);
          rg.addOptionToPage(opt, page, {
            x: ox,
            y: Math.max(0, oy),
            width: btnSize,
            height: btnSize,
            borderColor,
            backgroundColor: bgColor ?? rgb(1, 1, 1),
            borderWidth: 1,
          });
        });
        pdfField = rg;
      } else if (item.type === 'dropdown') {
        const dd = form.createDropdown(uniqueName);
        const opts = item.options && item.options.length > 0 ? item.options : ['Option 1', 'Option 2'];
        dd.addOptions(opts);
        dd.addToPage(page, {
          x: rectX,
          y: rectY,
          width: rectW,
          height: rectH,
          borderColor,
          backgroundColor: bgColor ?? rgb(0.98, 0.99, 1),
          borderWidth: 1,
        });
        pdfField = dd;
      } else if (item.type === 'listbox') {
        const lb = form.createOptionList(uniqueName);
        const opts = item.options && item.options.length > 0 ? item.options : ['Item 1', 'Item 2', 'Item 3'];
        lb.addOptions(opts);
        lb.addToPage(page, {
          x: rectX,
          y: rectY,
          width: rectW,
          height: rectH,
          borderColor,
          backgroundColor: bgColor ?? rgb(0.98, 0.99, 1),
          borderWidth: 1,
        });
        pdfField = lb;
      } else if (item.type === 'button') {
        const btn = form.createButton(uniqueName);
        btn.addToPage(item.buttonLabel || item.name || 'Submit', page, {
          x: rectX,
          y: rectY,
          width: rectW,
          height: rectH,
          borderColor,
          backgroundColor: bgColor ?? rgb(0.91, 0.94, 0.99),
          borderWidth: 1,
          font: helvFont,
        });
        pdfField = btn;
      } else if (item.type === 'signature') {
        addSignatureFieldToPage(pdfDoc, page, {...item, name: uniqueName}, pdfRect);
      }
    } else if (item.rect) {
      // Update moved/resized widget geometry on existing single-widget field
      updateWidgetRect(pdfField, pdfRect);
    }

    // Apply flags, tooltip, defaultValue, and current value on PDFField
    if (pdfField) {
      try {
        if (item.required) pdfField.enableRequired();
        else pdfField.disableRequired();
      } catch {
        // Ignore unsupported flag mutations
      }
      try {
        if (item.readOnly) pdfField.enableReadOnly();
        else pdfField.disableReadOnly();
      } catch {
        // Ignore unsupported flag mutations
      }
      if (item.tooltip !== undefined) {
        if (item.tooltip.trim()) {
          pdfField.acroField.dict.set(PDFName.of('TU'), PDFString.of(item.tooltip.trim()));
        } else {
          pdfField.acroField.dict.delete(PDFName.of('TU'));
        }
      }
      if (item.defaultValue !== undefined && typeof item.defaultValue === 'string' && item.defaultValue) {
        pdfField.acroField.dict.set(PDFName.of('DV'), PDFString.of(item.defaultValue));
      }

      if (pdfField instanceof PDFTextField) {
        if (item.type === 'multiline') pdfField.enableMultiline();
        else pdfField.disableMultiline();
        if (item.maxLength && item.maxLength > 0) {
          pdfField.setMaxLength(item.maxLength);
        }
        if (item.fontSize && item.fontSize >= 6 && item.fontSize <= 48) {
          try {
            pdfField.setFontSize(item.fontSize);
          } catch {
            // Keep default auto size
          }
        }
        const textVal = String(item.value ?? '');
        pdfField.setText(textVal);
      } else if (pdfField instanceof PDFCheckBox) {
        if (item.value) pdfField.check();
        else pdfField.uncheck();
      } else if (pdfField instanceof PDFDropdown) {
        if (item.options && item.options.length > 0) {
          const existingOpts = new Set(pdfField.getOptions());
          const missing = item.options.filter((o) => !existingOpts.has(o));
          if (missing.length > 0) pdfField.addOptions(missing);
        }
        const sel = String(item.value ?? '');
        if (sel && pdfField.getOptions().includes(sel)) {
          pdfField.select(sel);
        } else {
          pdfField.clear();
        }
      } else if (pdfField instanceof PDFOptionList) {
        if (item.options && item.options.length > 0) {
          const existingOpts = new Set(pdfField.getOptions());
          const missing = item.options.filter((o) => !existingOpts.has(o));
          if (missing.length > 0) pdfField.addOptions(missing);
        }
        const sel = String(item.value ?? '');
        if (sel && pdfField.getOptions().includes(sel)) {
          pdfField.select(sel);
        } else {
          pdfField.clear();
        }
      } else if (pdfField instanceof PDFRadioGroup) {
        const sel = String(item.value ?? '');
        if (sel && pdfField.getOptions().includes(sel)) {
          pdfField.select(sel);
        } else {
          pdfField.clear();
        }
      }
    }

    // 3. Stamp visible signature image + companion date/text stamp if signed
    if (item.type === 'signature' && item.signedImageDataUrl) {
      const imgBytes = dataUrlToUint8Array(item.signedImageDataUrl);
      if (imgBytes) {
        try {
          const embedded = item.signedImageDataUrl.includes('image/jpeg')
            ? await pdfDoc.embedJpg(imgBytes)
            : await pdfDoc.embedPng(imgBytes);
          const hasFooter = Boolean(item.signedDateStamp || item.signedCaption);
          const footerH = hasFooter ? Math.min(12, rectH * 0.28) : 0;
          const availH = Math.max(8, rectH - footerH - 2);
          const scale = Math.min(rectW / Math.max(1, embedded.width), availH / Math.max(1, embedded.height));
          const drawW = embedded.width * scale;
          const drawH = embedded.height * scale;
          const drawX = rectX + (rectW - drawW) / 2;
          const drawY = rectY + footerH + (availH - drawH) / 2;

          page.drawImage(embedded, {
            x: drawX,
            y: drawY,
            width: drawW,
            height: drawH,
          });

          if (hasFooter) {
            const parts = [item.signedCaption?.trim(), item.signedDateStamp?.trim()].filter(Boolean);
            const caption = parts.join(' · ');
            if (caption) {
              page.drawText(caption, {
                x: rectX + 2,
                y: rectY + 2,
                size: Math.max(6.5, Math.min(8.5, footerH * 0.78)),
                font: helvFont,
                color: rgb(0.18, 0.24, 0.34),
              });
            }
          }
        } catch {
          // Ignore malformed signature image data
        }
      }
    }
  }

  // Update appearance streams with a standard font so filled values render accurately in all viewers
  try {
    const firstFont = inferStandardFont(fields[0]?.fontFamily);
    const appearanceFont =
      firstFont === StandardFonts.Helvetica ? helvFont : await pdfDoc.embedFont(firstFont);
    form.updateFieldAppearances(appearanceFont);
  } catch {
    // Non-fatal if some custom field dictionaries skip appearance regeneration
  }

  if (options?.flatten) {
    try {
      form.flatten();
    } catch {
      // Fallback: leave already-updated appearances intact
    }
  }

  return pdfDoc.save();
}

/**
 * Resets all interactive form field values in the PDF to blank/unchecked.
 */
export async function clearPdfFormFields(pdfBytes: Uint8Array): Promise<Uint8Array> {
  const fields = await extractRichPdfFormFields(pdfBytes);
  const cleared = fields.map((f) => ({
    ...f,
    value: f.type === 'checkbox' ? false : '',
    signedImageDataUrl: undefined,
    signedDateStamp: undefined,
    signedCaption: undefined,
  }));
  return saveRichPdfFormFields(pdfBytes, cleared, {flatten: false});
}

/**
 * Validates a form field's current value against required, maxLength, and format rules.
 * Returns null if valid, or a clear user-facing validation message.
 */
export function validateFormFieldValue(field: PdfFormFieldInfo): string | null {
  if (field.type === 'button') return null;

  if (field.type === 'signature') {
    if (field.required && !field.signedImageDataUrl) {
      return 'Signature is required.';
    }
    return null;
  }

  if (field.type === 'checkbox') {
    if (field.required && !field.value) {
      return 'This checkbox is required.';
    }
    return null;
  }

  const str = String(field.value ?? '').trim();
  if (field.required && !str) {
    return 'This field is required.';
  }
  if (!str) return null;

  if (field.maxLength && field.maxLength > 0 && str.length > field.maxLength) {
    return `Maximum ${field.maxLength} characters allowed.`;
  }

  const fmt = field.format ?? 'none';
  if (fmt === 'number') {
    if (!/^-?\d+(\.\d+)?$/.test(str.replace(/,/g, ''))) {
      return 'Enter a valid number.';
    }
  } else if (fmt === 'email') {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str)) {
      return 'Enter a valid email address.';
    }
  } else if (fmt === 'phone') {
    const digits = str.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15 || !/^[+\d()\s.-]+$/.test(str)) {
      return 'Enter a valid phone number.';
    }
  } else if (fmt === 'date') {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(str) &&
      !/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(str)
    ) {
      return 'Enter a valid date (YYYY-MM-DD or MM/DD/YYYY).';
    }
  } else if (fmt === 'regex' && field.validationPattern) {
    try {
      const re = new RegExp(field.validationPattern);
      if (!re.test(str)) {
        return 'Value does not match the required pattern.';
      }
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Auto-fills fillable text/date fields using the user's locally saved autofill profile.
 */
export function autoFillFieldsFromProfile(
  fields: PdfFormFieldInfo[],
  profile: PdfAutofillProfile,
): {fields: PdfFormFieldInfo[]; filledCount: number} {
  let filledCount = 0;
  const todayIso = new Date().toISOString().slice(0, 10);
  const nameParts = profile.fullName.trim().split(/\s+/).filter(Boolean);
  const firstName = nameParts[0] ?? '';
  const lastName = nameParts.length > 1 ? nameParts.slice(1).join(' ') : '';

  const nextFields = fields.map((f) => {
    if (f.readOnly || (f.type !== 'text' && f.type !== 'multiline' && f.type !== 'date')) {
      return f;
    }
    const key = `${f.name} ${f.tooltip ?? ''}`
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')
      .toLowerCase();
    let candidate = '';

    if (/\b(e ?mail)\b/.test(key) && profile.email) {
      candidate = profile.email;
    } else if (/\b(first\s+name|given\s+name)\b/.test(key) && firstName) {
      candidate = firstName;
    } else if (/\b(last\s+name|surname|family\s+name)\b/.test(key) && lastName) {
      candidate = lastName;
    } else if (/\b(company|organization|organisation|employer|org)\b/.test(key) && profile.company) {
      candidate = profile.company;
    } else if (/\b(full\s+name|name|applicant|signer|customer|employee)\b/.test(key) && !/\b(company|file|user)\b/.test(key) && profile.fullName) {
      candidate = profile.fullName;
    } else if (/\b(phone|tel|telephone|mobile|cell)\b/.test(key) && profile.phone) {
      candidate = profile.phone;
    } else if (/\b(street|address|addr)\b/.test(key) && profile.address) {
      candidate = profile.address;
    } else if (/\b(city|town)\b/.test(key) && profile.city) {
      candidate = profile.city;
    } else if (/\b(country|nation)\b/.test(key) && profile.country) {
      candidate = profile.country;
    } else if (/\b(title|position|role|job)\b/.test(key) && profile.title) {
      candidate = profile.title;
    } else if (f.type === 'date' || /\b(date|signed\s*on)\b/.test(key)) {
      candidate = todayIso;
    }

    if (candidate) {
      filledCount++;
      return {...f, value: candidate};
    }
    return f;
  });

  return {fields: nextFields, filledCount};
}

function boxesOverlap(a: PdfNormalizedBox, b: PdfNormalizedBox): boolean {
  const pad = 0.005;
  return !(
    a.x + a.width - pad <= b.x ||
    b.x + b.width - pad <= a.x ||
    a.y + a.height - pad <= b.y ||
    b.y + b.height - pad <= a.y
  );
}

function slugifyFieldName(label: string, fallback: string): string {
  const cleaned = label
    .replace(/[:_\[\]()☐□]+/g, ' ')
    .trim()
    .replace(/[^a-zA-Z0-9\s_-]/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 32);
  return cleaned || fallback;
}

/**
 * Pure page-level heuristic detector that converts flat/non-interactive PDF form lines,
 * colon-terminated field labels, and checkbox brackets (`[ ]` / `☐`) into editable form fields.
 */
export function autoDetectFormFieldsOnPage(
  runs: PdfRawTextRun[],
  pageWidthPt: number,
  pageHeightPt: number,
  rotationDeg: number,
  pageIndex: number,
  existingFields: PdfFormFieldInfo[] = [],
): PdfFormFieldInfo[] {
  if (runs.length === 0 || pageWidthPt <= 0 || pageHeightPt <= 0) return [];

  const rot = normalizeRotation(rotationDeg);
  const existingOnPage = existingFields.filter((f) => (f.pageIndex ?? 0) === pageIndex && f.rect);
  const existingBoxes = existingOnPage.map((f) => f.rect!);
  const usedNames = new Set(existingFields.map((f) => f.name));

  const nextUniqueName = (base: string): string => {
    if (!usedNames.has(base)) {
      usedNames.add(base);
      return base;
    }
    let idx = 2;
    while (usedNames.has(`${base}_${idx}`)) idx++;
    const name = `${base}_${idx}`;
    usedNames.add(name);
    return name;
  };

  interface NormRun {
    str: string;
    box: PdfNormalizedBox;
    fontSize: number;
  }

  const normRuns: NormRun[] = [];
  for (const r of runs) {
    if (!r.str || !r.str.trim()) continue;
    const tx = r.transform[4] ?? 0;
    const ty = r.transform[5] ?? 0;
    const fontSize = Math.max(
      7,
      Math.hypot(r.transform[0] ?? 10, r.transform[1] ?? 0) || r.height || 10,
    );
    const w = Math.max(fontSize * 0.5, r.width || r.str.length * fontSize * 0.52);
    const h = Math.max(fontSize * 1.15, r.height || fontSize * 1.15);
    const box = pdfRectToDisplayRect([tx, ty - fontSize * 0.2, tx + w, ty + h], pageWidthPt, pageHeightPt, rot);
    normRuns.push({str: r.str, box, fontSize});
  }

  const detected: PdfFormFieldInfo[] = [];

  const pushDetected = (
    nameHint: string,
    type: PdfFormFieldType,
    rect: PdfNormalizedBox,
    tooltip?: string,
  ) => {
    const clamped: PdfNormalizedBox = {
      x: Math.max(0.02, Math.min(0.95, rect.x)),
      y: Math.max(0.02, Math.min(0.95, rect.y)),
      width: Math.max(0.025, Math.min(0.96 - Math.max(0.02, rect.x), rect.width)),
      height: Math.max(0.022, Math.min(0.96 - Math.max(0.02, rect.y), rect.height)),
    };
    if (existingBoxes.some((b) => boxesOverlap(b, clamped))) return;
    if (detected.some((d) => d.rect && boxesOverlap(d.rect, clamped))) return;

    const name = nextUniqueName(slugifyFieldName(nameHint, `Field_${pageIndex + 1}`));
    detected.push({
      id: `ff_det_${pageIndex}_${Date.now()}_${detected.length}`,
      name,
      type,
      value: type === 'checkbox' ? false : '',
      pageIndex,
      rect: clamped,
      tooltip: tooltip || nameHint.replace(/[:_]+$/g, '').trim() || undefined,
      required: /\*/.test(nameHint),
      readOnly: false,
      fontFamily: 'Helvetica',
      fontSize: 11,
      borderColor: '#2563EB',
      fillColor: '#FFFFFF',
      format: type === 'text' ? inferFieldFormat(name, tooltip) : type === 'date' ? 'date' : 'none',
      isNew: true,
    });
  };

  for (let i = 0; i < normRuns.length; i++) {
    const curr = normRuns[i];
    const trimmed = curr.str.trim();

    // Pattern 1: Checkbox tokens `[ ]`, `☐`, `□`
    if (/^(\[\s*\]|\(\s*\)|☐|□)/.test(trimmed)) {
      const labelAfter = trimmed.replace(/^(\[\s*\]|\(\s*\)|☐|□)\s*/, '').trim();
      const side = Math.max(0.022, Math.min(0.036, curr.box.height * 1.15));
      pushDetected(
        labelAfter || `Checkbox_${i + 1}`,
        'checkbox',
        {x: curr.box.x, y: curr.box.y, width: side, height: side},
        labelAfter || 'Checkbox',
      );
      continue;
    }

    // Pattern 2: Underscore fill lines (e.g. "Name: ________" or standalone "________")
    const underscoreMatch = /^(.*?)(_{4,})\s*$/.exec(trimmed);
    if (underscoreMatch) {
      const prefix = underscoreMatch[1].trim();
      const lineStr = underscoreMatch[2];
      const prefixRatio = trimmed.length > 0 ? underscoreMatch[1].length / trimmed.length : 0;
      const lineX = curr.box.x + curr.box.width * prefixRatio;
      const lineW = Math.max(0.14, curr.box.width * (lineStr.length / Math.max(1, trimmed.length)));

      // Check left neighbor on same row if prefix is empty
      let labelHint = prefix;
      if (!labelHint) {
        const leftNeighbor = normRuns.find(
          (other) =>
            other !== curr &&
            Math.abs(other.box.y - curr.box.y) < 0.02 &&
            other.box.x + other.box.width <= curr.box.x + 0.02 &&
            curr.box.x - (other.box.x + other.box.width) < 0.14,
        );
        if (leftNeighbor) labelHint = leftNeighbor.str.trim();
      }

      const lower = labelHint.toLowerCase();
      const fieldType: PdfFormFieldType = /\b(sign|signature)\b/.test(lower)
        ? 'signature'
        : /\b(date|dob)\b/.test(lower)
          ? 'date'
          : 'text';
      const fieldH = fieldType === 'signature' ? Math.max(0.055, curr.box.height * 2.4) : Math.max(0.028, curr.box.height * 1.35);

      pushDetected(
        labelHint || `Field_${i + 1}`,
        fieldType,
        {
          x: lineX,
          y: Math.max(0.01, curr.box.y - (fieldH - curr.box.height) * 0.5),
          width: Math.min(0.48, lineW),
          height: fieldH,
        },
        labelHint || undefined,
      );
      continue;
    }

    // Pattern 3: Colon-terminated form labels ("Full Name:", "Email:", "Signature:", "Date:") with empty space to right
    if (/:$/.test(trimmed) && trimmed.length >= 2 && trimmed.length <= 36) {
      const rightStart = curr.box.x + curr.box.width + 0.012;
      if (rightStart < 0.78) {
        const rightBlocker = normRuns.find(
          (other) =>
            other !== curr &&
            Math.abs(other.box.y - curr.box.y) < 0.02 &&
            other.box.x >= curr.box.x + curr.box.width - 0.005 &&
            other.box.x < rightStart + 0.16,
        );
        if (!rightBlocker) {
          const lower = trimmed.toLowerCase();
          const fieldType: PdfFormFieldType = /\b(sign|signature)\b/.test(lower)
            ? 'signature'
            : /\b(date|dob)\b/.test(lower)
              ? 'date'
              : /\b(notes|comments|description|remarks)\b/.test(lower)
                ? 'multiline'
                : 'text';
          const defaultW = fieldType === 'date' ? 0.18 : 0.3;
          const defaultH =
            fieldType === 'signature'
              ? 0.06
              : fieldType === 'multiline'
                ? 0.08
                : Math.max(0.028, curr.box.height * 1.35);

          pushDetected(
            trimmed,
            fieldType,
            {
              x: rightStart,
              y: curr.box.y - 0.003,
              width: Math.min(0.92 - rightStart, defaultW),
              height: defaultH,
            },
            trimmed.replace(/:$/, ''),
          );
        }
      }
    }
  }

  return detected;
}

/**
 * Scans all pages of a pdf.js document to auto-detect flat form fields.
 */
export async function autoDetectFormFieldsInPdf(
  pdfDoc: PDFDocumentProxy,
  existingFields: PdfFormFieldInfo[] = [],
): Promise<PdfFormFieldInfo[]> {
  const allDetected: PdfFormFieldInfo[] = [];
  const runningExisting = [...existingFields];

  for (let p = 1; p <= pdfDoc.numPages; p++) {
    const page = await pdfDoc.getPage(p);
    const viewport = page.getViewport({scale: 1, rotation: 0});
    const textContent = await page.getTextContent();
    const runs = extractRawTextRuns(textContent.items);
    const found = autoDetectFormFieldsOnPage(
      runs,
      viewport.width,
      viewport.height,
      page.rotate || 0,
      p - 1,
      runningExisting,
    );
    allDetected.push(...found);
    runningExisting.push(...found);
  }

  return allDetected;
}

/**
 * Creates a clean default form field positioned near the center of the specified page for Form Designer.
 */
export function createDefaultFormField(
  type: PdfFormFieldType,
  pageIndex: number,
  existingFields: PdfFormFieldInfo[],
): PdfFormFieldInfo {
  const existingNames = new Set(existingFields.map((f) => f.name));
  const labelPrefixMap: Record<PdfFormFieldType, string> = {
    text: 'TextField',
    multiline: 'Notes',
    checkbox: 'CheckBox',
    radio: 'RadioGroup',
    dropdown: 'Dropdown',
    listbox: 'ListBox',
    button: 'Button',
    date: 'DateField',
    signature: 'Signature',
    unknown: 'Field',
  };
  const prefix = labelPrefixMap[type] ?? 'Field';
  let idx = 1;
  while (existingNames.has(`${prefix}_${idx}`)) idx++;
  const name = `${prefix}_${idx}`;

  const onSamePageCount = existingFields.filter((f) => (f.pageIndex ?? 0) === pageIndex).length;
  const offsetY = (onSamePageCount % 8) * 0.055;
  const baseRect: PdfNormalizedBox =
    type === 'checkbox'
      ? {x: 0.14, y: Math.min(0.84, 0.16 + offsetY), width: 0.032, height: 0.026}
      : type === 'multiline'
        ? {x: 0.14, y: Math.min(0.76, 0.16 + offsetY), width: 0.36, height: 0.1}
        : type === 'listbox'
          ? {x: 0.14, y: Math.min(0.76, 0.16 + offsetY), width: 0.28, height: 0.11}
          : type === 'signature'
            ? {x: 0.14, y: Math.min(0.8, 0.16 + offsetY), width: 0.32, height: 0.07}
            : type === 'radio'
              ? {x: 0.14, y: Math.min(0.8, 0.16 + offsetY), width: 0.26, height: 0.055}
              : type === 'button'
                ? {x: 0.14, y: Math.min(0.84, 0.16 + offsetY), width: 0.18, height: 0.042}
                : {x: 0.14, y: Math.min(0.84, 0.16 + offsetY), width: 0.28, height: 0.038};

  return {
    id: `ff_new_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    type,
    value: type === 'checkbox' ? false : '',
    options:
      type === 'dropdown' || type === 'listbox' || type === 'radio'
        ? ['Option 1', 'Option 2', 'Option 3']
        : undefined,
    pageIndex,
    rect: baseRect,
    tooltip: name,
    required: false,
    readOnly: false,
    fontFamily: 'Helvetica',
    fontSize: 11,
    borderColor: '#2563EB',
    fillColor: '#FFFFFF',
    tabOrder: existingFields.length + 1,
    format: type === 'date' ? 'date' : 'none',
    radioGroupName: type === 'radio' ? name : undefined,
    buttonLabel: type === 'button' ? 'Action' : undefined,
    isNew: true,
  };
}

/* -------------------------------------------------------------------------- */
/* Form Data Import / Export (JSON, CSV, XFDF, FDF)                           */
/* -------------------------------------------------------------------------- */

function applyImportedValues(
  fields: PdfFormFieldInfo[],
  valueMap: Map<string, string | boolean>,
): {fields: PdfFormFieldInfo[]; updatedCount: number} {
  let updatedCount = 0;
  const next = fields.map((f) => {
    if (!valueMap.has(f.name) || f.readOnly || f.type === 'button' || f.type === 'signature') {
      return f;
    }
    const incoming = valueMap.get(f.name)!;
    updatedCount++;
    if (f.type === 'checkbox') {
      const truthy =
        typeof incoming === 'boolean'
          ? incoming
          : /^(true|yes|on|1|checked)$/i.test(String(incoming).trim());
      return {...f, value: truthy};
    }
    return {...f, value: String(incoming)};
  });
  return {fields: next, updatedCount};
}

export function exportFormDataJson(fields: PdfFormFieldInfo[]): string {
  const payload: Record<string, string | boolean> = {};
  for (const f of fields) {
    if (f.type === 'button') continue;
    payload[f.name] = f.type === 'signature' ? (f.signedImageDataUrl ? '[Signed]' : '') : f.value;
  }
  return JSON.stringify(payload, null, 2);
}

export function importFormDataJson(
  jsonText: string,
  fields: PdfFormFieldInfo[],
): {fields: PdfFormFieldInfo[]; updatedCount: number} {
  const parsed = JSON.parse(jsonText);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('JSON form data must be an object mapping field names to values.');
  }
  const map = new Map<string, string | boolean>();
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof v === 'boolean' || typeof v === 'string' || typeof v === 'number') {
      map.set(k, typeof v === 'number' ? String(v) : v);
    }
  }
  return applyImportedValues(fields, map);
}

function escapeCsvCell(val: string): string {
  if (/[",\r\n]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export function exportFormDataCsv(fields: PdfFormFieldInfo[]): string {
  const exportable = fields.filter((f) => f.type !== 'button');
  const headers = exportable.map((f) => escapeCsvCell(f.name)).join(',');
  const values = exportable
    .map((f) => {
      if (f.type === 'checkbox') return f.value ? 'true' : 'false';
      if (f.type === 'signature') return f.signedImageDataUrl ? 'Signed' : '';
      return escapeCsvCell(String(f.value ?? ''));
    })
    .join(',');
  return `${headers}\n${values}\n`;
}

export function importFormDataCsv(
  csvText: string,
  fields: PdfFormFieldInfo[],
): {fields: PdfFormFieldInfo[]; updatedCount: number} {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    throw new Error('CSV must include a header row of field names and at least one values row.');
  }
  const headers = rows[0];
  const values = rows[1];
  const map = new Map<string, string | boolean>();
  // Also support 2-column vertical "Field,Value" CSV format
  if (
    headers.length === 2 &&
    /^field|name$/i.test(headers[0].trim()) &&
    /^value$/i.test(headers[1].trim())
  ) {
    for (let r = 1; r < rows.length; r++) {
      const k = rows[r][0]?.trim();
      if (k) map.set(k, rows[r][1] ?? '');
    }
  } else {
    headers.forEach((h, i) => {
      const k = h.trim();
      if (k) map.set(k, values[i] ?? '');
    });
  }
  return applyImportedValues(fields, map);
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(str: string): string {
  return str
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

export function exportFormDataXfdf(
  fields: PdfFormFieldInfo[],
  pdfFileName = 'document.pdf',
): string {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<xfdf xmlns="http://ns.adobe.com/xfdf/" xml:space="preserve">',
    `  <f href="${escapeXml(pdfFileName)}"/>`,
    '  <fields>',
  ];
  for (const f of fields) {
    if (f.type === 'button') continue;
    const valStr =
      f.type === 'checkbox'
        ? f.value
          ? 'Yes'
          : 'Off'
        : f.type === 'signature'
          ? f.signedImageDataUrl
            ? 'Signed'
            : ''
          : String(f.value ?? '');
    lines.push(
      `    <field name="${escapeXml(f.name)}"><value>${escapeXml(valStr)}</value></field>`,
    );
  }
  lines.push('  </fields>', '</xfdf>');
  return lines.join('\n');
}

export function importFormDataXfdf(
  xfdfText: string,
  fields: PdfFormFieldInfo[],
): {fields: PdfFormFieldInfo[]; updatedCount: number} {
  const map = new Map<string, string | boolean>();
  // Pure safe XML field extraction (no innerHTML / no script execution, works identically in Node & Browser)
  const fieldRe = /<field\s+[^>]*name="([^"]+)"[^>]*>([\s\S]*?)<\/field>/gi;
  let match: RegExpExecArray | null;
  while ((match = fieldRe.exec(xfdfText)) !== null) {
    const fieldName = unescapeXml(match[1]);
    const body = match[2];
    const valMatch = /<value>([\s\S]*?)<\/value>/i.exec(body);
    if (valMatch) {
      map.set(fieldName, unescapeXml(valMatch[1]));
    }
  }
  return applyImportedValues(fields, map);
}

function escapePdfLiteral(str: string): string {
  return str
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
}

function unescapePdfLiteral(str: string): string {
  return str
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\\)/g, ')')
    .replace(/\\\(/g, '(')
    .replace(/\\\\/g, '\\');
}

export function exportFormDataFdf(
  fields: PdfFormFieldInfo[],
  pdfFileName = 'document.pdf',
): string {
  const fieldEntries: string[] = [];
  for (const f of fields) {
    if (f.type === 'button') continue;
    const escapedName = escapePdfLiteral(f.name);
    if (f.type === 'checkbox') {
      fieldEntries.push(`<< /T (${escapedName}) /V ${f.value ? '/Yes' : '/Off'} >>`);
    } else {
      const val =
        f.type === 'signature'
          ? f.signedImageDataUrl
            ? 'Signed'
            : ''
          : String(f.value ?? '');
      fieldEntries.push(`<< /T (${escapedName}) /V (${escapePdfLiteral(val)}) >>`);
    }
  }

  return [
    '%FDF-1.2',
    '1 0 obj',
    '<<',
    '/FDF <<',
    `/F (${escapePdfLiteral(pdfFileName)})`,
    '/Fields [',
    ...fieldEntries,
    ']',
    '>>',
    '>>',
    'endobj',
    'trailer',
    '<< /Root 1 0 R >>',
    '%%EOF',
  ].join('\n');
}

export function importFormDataFdf(
  fdfText: string,
  fields: PdfFormFieldInfo[],
): {fields: PdfFormFieldInfo[]; updatedCount: number} {
  const map = new Map<string, string | boolean>();
  // Match `<< /T (...) /V (...) >>` or `/V /Yes` (also handles reversed `/V ... /T ...` order)
  const dictRe = /<<([\s\S]*?)>>/g;
  let m: RegExpExecArray | null;
  while ((m = dictRe.exec(fdfText)) !== null) {
    const inner = m[1];
    const tMatch = /\/T\s*\(((?:\\.|[^\\)])*)\)/.exec(inner);
    if (!tMatch) continue;
    const name = unescapePdfLiteral(tMatch[1]);
    const vStrMatch = /\/V\s*\(((?:\\.|[^\\)])*)\)/.exec(inner);
    const vNameMatch = /\/V\s*\/([A-Za-z0-9_.-]+)/.exec(inner);
    if (vStrMatch) {
      map.set(name, unescapePdfLiteral(vStrMatch[1]));
    } else if (vNameMatch) {
      const token = vNameMatch[1];
      map.set(name, token.toLowerCase() === 'off' ? false : token);
    }
  }
  return applyImportedValues(fields, map);
}
