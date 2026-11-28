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
import type {
  PdfFormFieldFormat,
  PdfFormFieldInfo,
  PdfFormFieldType,
  PdfNormalizedBox,
} from './pdfTypes';
import {displayRectToPdfRect, pdfRectToDisplayRect} from './pdfCoordUtils';
import {normalizeRotation} from './pdfViewerUtils';
import {inferFieldFormat} from './pdfFormDetectAndValidate';

export * from './pdfFormDetectAndValidate';
export * from './pdfFormDataFormats';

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
