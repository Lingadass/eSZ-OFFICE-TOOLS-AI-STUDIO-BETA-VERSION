import type {PDFDocumentProxy} from 'pdfjs-dist';
import type {
  PdfAutofillProfile,
  PdfFormFieldFormat,
  PdfFormFieldInfo,
  PdfFormFieldType,
  PdfNormalizedBox,
} from './pdfTypes';
import {pdfRectToDisplayRect} from './pdfCoordUtils';
import {normalizeRotation} from './pdfViewerUtils';
import {extractRawTextRuns, type PdfRawTextRun} from './pdfTextEdit';

export function inferFieldFormat(name: string, tooltip?: string): PdfFormFieldFormat {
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
    } else if (
      /\b(full\s+name|name|applicant|signer|customer|employee)\b/.test(key) &&
      !/\b(company|file|user)\b/.test(key) &&
      profile.fullName
    ) {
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
    const box = pdfRectToDisplayRect(
      [tx, ty - fontSize * 0.2, tx + w, ty + h],
      pageWidthPt,
      pageHeightPt,
      rot,
    );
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

    const underscoreMatch = /^(.*?)(_{4,})\s*$/.exec(trimmed);
    if (underscoreMatch) {
      const prefix = underscoreMatch[1].trim();
      const lineStr = underscoreMatch[2];
      const prefixRatio = trimmed.length > 0 ? underscoreMatch[1].length / trimmed.length : 0;
      const lineX = curr.box.x + curr.box.width * prefixRatio;
      const lineW = Math.max(
        0.14,
        curr.box.width * (lineStr.length / Math.max(1, trimmed.length)),
      );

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
      const fieldH =
        fieldType === 'signature'
          ? Math.max(0.055, curr.box.height * 2.4)
          : Math.max(0.028, curr.box.height * 1.35);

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
