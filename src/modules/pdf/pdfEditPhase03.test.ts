import {describe, expect, it} from 'vitest';
import {PDFDocument, degrees} from 'pdf-lib';
import {
  autoDetectFormFieldsOnPage,
  autoFillFieldsFromProfile,
  clearPdfFormFields,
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
import {stripLightBackgroundRgba} from './pdfSignatureUtils';
import type {PdfAutofillProfile, PdfFormFieldInfo} from './pdfTypes';
import type {PdfRawTextRun} from './pdfTextEdit';

async function createBlankPdf(pageCount = 1, rotateFirst = 0): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) {
    const p = doc.addPage([600, 800]);
    if (i === 0 && rotateFirst !== 0) {
      p.setRotation(degrees(rotateFirst));
    }
  }
  return doc.save();
}

// 1x1 dark-blue valid PNG data URL for signature embedding tests
const SAMPLE_SIGNATURE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkWPjfDwAEfQHzbpFsPDAAAAAElFTkSuQmCC';

describe('Phase 3: PDF AcroForm Engine (Create, Extract, Fill, Clear, Flatten)', () => {
  it('creates all supported AcroForm field types and round-trips metadata & values', async () => {
    const baseBytes = await createBlankPdf(2);

    const fieldsToCreate: PdfFormFieldInfo[] = [
      {
        id: 'f1',
        name: 'FullName',
        type: 'text',
        value: 'Ada Lovelace',
        pageIndex: 0,
        rect: {x: 0.1, y: 0.1, width: 0.3, height: 0.04},
        tooltip: 'Applicant full name',
        required: true,
        maxLength: 60,
        isNew: true,
      },
      {
        id: 'f2',
        name: 'Comments',
        type: 'multiline',
        value: 'Line 1\nLine 2',
        pageIndex: 0,
        rect: {x: 0.1, y: 0.18, width: 0.4, height: 0.1},
        isNew: true,
      },
      {
        id: 'f3',
        name: 'AgreeTerms',
        type: 'checkbox',
        value: true,
        pageIndex: 0,
        rect: {x: 0.1, y: 0.32, width: 0.03, height: 0.03},
        required: true,
        isNew: true,
      },
      {
        id: 'f4',
        name: 'PlanTier',
        type: 'radio',
        radioGroupName: 'PlanTier',
        options: ['Free', 'Pro'],
        value: 'Pro',
        pageIndex: 0,
        rect: {x: 0.1, y: 0.4, width: 0.28, height: 0.05},
        isNew: true,
      },
      {
        id: 'f5',
        name: 'Country',
        type: 'dropdown',
        options: ['India', 'UK', 'USA'],
        value: 'UK',
        pageIndex: 0,
        rect: {x: 0.1, y: 0.48, width: 0.28, height: 0.04},
        isNew: true,
      },
      {
        id: 'f6',
        name: 'Department',
        type: 'listbox',
        options: ['Engineering', 'Design', 'Legal'],
        value: 'Engineering',
        pageIndex: 1,
        rect: {x: 0.15, y: 0.15, width: 0.3, height: 0.1},
        isNew: true,
      },
      {
        id: 'f7',
        name: 'SubmitBtn',
        type: 'button',
        buttonLabel: 'Submit Form',
        value: '',
        pageIndex: 1,
        rect: {x: 0.15, y: 0.32, width: 0.2, height: 0.045},
        isNew: true,
      },
      {
        id: 'f8',
        name: 'SignedDate',
        type: 'date',
        value: '2026-11-28',
        pageIndex: 1,
        rect: {x: 0.15, y: 0.4, width: 0.2, height: 0.04},
        isNew: true,
      },
      {
        id: 'f9',
        name: 'ApplicantSignature',
        type: 'signature',
        value: '',
        pageIndex: 1,
        rect: {x: 0.15, y: 0.5, width: 0.35, height: 0.08},
        required: true,
        signedImageDataUrl: SAMPLE_SIGNATURE_PNG,
        signedDateStamp: '2026-11-28',
        signedCaption: 'Ada Lovelace',
        isNew: true,
      },
    ];

    const savedBytes = await saveRichPdfFormFields(baseBytes, fieldsToCreate);
    const extracted = await extractRichPdfFormFields(savedBytes);

    const byName = new Map(extracted.map((f) => [f.name, f]));
    expect(byName.get('FullName')?.type).toBe('text');
    expect(byName.get('FullName')?.value).toBe('Ada Lovelace');
    expect(byName.get('FullName')?.required).toBe(true);
    expect(byName.get('FullName')?.tooltip).toBe('Applicant full name');
    expect(byName.get('FullName')?.maxLength).toBe(60);
    expect(byName.get('FullName')?.pageIndex).toBe(0);

    expect(byName.get('Comments')?.type).toBe('multiline');
    expect(byName.get('Comments')?.value).toBe('Line 1\nLine 2');

    expect(byName.get('AgreeTerms')?.type).toBe('checkbox');
    expect(byName.get('AgreeTerms')?.value).toBe(true);

    expect(byName.get('PlanTier')?.type).toBe('radio');
    expect(byName.get('PlanTier')?.value).toBe('Pro');

    expect(byName.get('Country')?.type).toBe('dropdown');
    expect(byName.get('Country')?.value).toBe('UK');

    expect(byName.get('Department')?.type).toBe('listbox');
    expect(byName.get('Department')?.value).toBe('Engineering');
    expect(byName.get('Department')?.pageIndex).toBe(1);

    expect(byName.get('SubmitBtn')?.type).toBe('button');
    expect(byName.get('SignedDate')?.type).toBe('date');
    expect(byName.get('SignedDate')?.value).toBe('2026-11-28');

    expect(byName.get('ApplicantSignature')?.type).toBe('signature');
    expect(byName.get('ApplicantSignature')?.pageIndex).toBe(1);
    expect(byName.get('ApplicantSignature')?.rect).toBeTruthy();
  });

  it('preserves accurate display coordinates on a 90-degree rotated page', async () => {
    const baseBytes = await createBlankPdf(1, 90);
    const field: PdfFormFieldInfo = {
      id: 'rot1',
      name: 'RotatedInput',
      type: 'text',
      value: 'Hello Rotated',
      pageIndex: 0,
      rect: {x: 0.2, y: 0.25, width: 0.3, height: 0.05},
      isNew: true,
    };
    const saved = await saveRichPdfFormFields(baseBytes, [field]);
    const extracted = await extractRichPdfFormFields(saved);
    expect(extracted).toHaveLength(1);
    expect(extracted[0].rect?.x).toBeCloseTo(0.2, 2);
    expect(extracted[0].rect?.y).toBeCloseTo(0.25, 2);
    expect(extracted[0].rect?.width).toBeCloseTo(0.3, 2);
    expect(extracted[0].rect?.height).toBeCloseTo(0.05, 2);
  });

  it('clears form values cleanly and supports permanent form flattening', async () => {
    const baseBytes = await createBlankPdf(1);
    const created = await saveRichPdfFormFields(baseBytes, [
      {
        id: 'c1',
        name: 'Email',
        type: 'text',
        value: 'user@example.com',
        pageIndex: 0,
        rect: {x: 0.1, y: 0.1, width: 0.3, height: 0.04},
        isNew: true,
      },
      {
        id: 'c2',
        name: 'OptIn',
        type: 'checkbox',
        value: true,
        pageIndex: 0,
        rect: {x: 0.1, y: 0.2, width: 0.03, height: 0.03},
        isNew: true,
      },
    ]);

    const clearedBytes = await clearPdfFormFields(created);
    const afterClear = await extractRichPdfFormFields(clearedBytes);
    expect(afterClear.find((f) => f.name === 'Email')?.value).toBe('');
    expect(afterClear.find((f) => f.name === 'OptIn')?.value).toBe(false);

    // Flatten removes interactive AcroForm fields permanently
    const flattenedBytes = await saveRichPdfFormFields(created, await extractRichPdfFormFields(created), {
      flatten: true,
    });
    const afterFlatten = await extractRichPdfFormFields(flattenedBytes);
    expect(afterFlatten).toHaveLength(0);
  });

  it('deletes removed form fields when deletedFieldNames is provided', async () => {
    const baseBytes = await createBlankPdf(1);
    const created = await saveRichPdfFormFields(baseBytes, [
      createDefaultFormField('text', 0, []),
      {
        id: 'del2',
        name: 'ToRemove',
        type: 'text',
        value: 'bye',
        pageIndex: 0,
        rect: {x: 0.1, y: 0.3, width: 0.25, height: 0.04},
        isNew: true,
      },
    ]);
    const extracted = await extractRichPdfFormFields(created);
    expect(extracted).toHaveLength(2);

    const remaining = extracted.filter((f) => f.name !== 'ToRemove');
    const updatedBytes = await saveRichPdfFormFields(created, remaining, {
      deletedFieldNames: ['ToRemove'],
    });
    const finalFields = await extractRichPdfFormFields(updatedBytes);
    expect(finalFields).toHaveLength(1);
    expect(finalFields[0].name).not.toBe('ToRemove');
  });
});

describe('Phase 3: Validation, Autofill Profile & Auto-Detect Flat Forms', () => {
  it('validates required, maxLength, number, date, email, phone, and regex rules', () => {
    expect(
      validateFormFieldValue({name: 'Req', type: 'text', value: '', required: true}),
    ).toMatch(/required/i);
    expect(
      validateFormFieldValue({name: 'Age', type: 'text', value: 'abc', format: 'number'}),
    ).toMatch(/number/i);
    expect(
      validateFormFieldValue({name: 'Age', type: 'text', value: '42.5', format: 'number'}),
    ).toBeNull();
    expect(
      validateFormFieldValue({name: 'Mail', type: 'text', value: 'bad-email', format: 'email'}),
    ).toMatch(/email/i);
    expect(
      validateFormFieldValue({name: 'Mail', type: 'text', value: 'ada@esz.local', format: 'email'}),
    ).toBeNull();
    expect(
      validateFormFieldValue({name: 'Phone', type: 'text', value: '123', format: 'phone'}),
    ).toMatch(/phone/i);
    expect(
      validateFormFieldValue({name: 'Phone', type: 'text', value: '+1 (555) 234-5678', format: 'phone'}),
    ).toBeNull();
    expect(
      validateFormFieldValue({name: 'DOB', type: 'date', value: 'not-a-date', format: 'date'}),
    ).toMatch(/date/i);
    expect(
      validateFormFieldValue({
        name: 'Code',
        type: 'text',
        value: 'AB-12',
        format: 'regex',
        validationPattern: '^[A-Z]{2}-\\d{4}$',
      }),
    ).toMatch(/pattern/i);
    expect(
      validateFormFieldValue({
        name: 'Code',
        type: 'text',
        value: 'AB-1234',
        format: 'regex',
        validationPattern: '^[A-Z]{2}-\\d{4}$',
      }),
    ).toBeNull();
    expect(
      validateFormFieldValue({name: 'Short', type: 'text', value: 'toolong', maxLength: 4}),
    ).toMatch(/maximum 4/i);
  });

  it('auto-fills matching fields from saved profile while skipping readOnly fields', () => {
    const profile: PdfAutofillProfile = {
      fullName: 'Lingadass K',
      email: 'lingadass@example.com',
      phone: '+91 98765 43210',
      address: '42 Main St',
      city: 'Chennai',
      country: 'India',
      company: 'eSportZignal',
      title: 'Founder',
    };

    const fields: PdfFormFieldInfo[] = [
      {name: 'Applicant_Name', type: 'text', value: ''},
      {name: 'Email_Address', type: 'text', value: ''},
      {name: 'Phone_Number', type: 'text', value: ''},
      {name: 'Company_Name', type: 'text', value: ''},
      {name: 'Locked_City', type: 'text', value: 'KeepMe', readOnly: true},
      {name: 'Date_Signed', type: 'date', value: ''},
    ];

    const {fields: filled, filledCount} = autoFillFieldsFromProfile(fields, profile);
    expect(filledCount).toBe(5);
    expect(filled[0].value).toBe('Lingadass K');
    expect(filled[1].value).toBe('lingadass@example.com');
    expect(filled[2].value).toBe('+91 98765 43210');
    expect(filled[3].value).toBe('eSportZignal');
    expect(filled[4].value).toBe('KeepMe');
    expect(String(filled[5].value)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('auto-detects flat form underlines, colon labels, and checkbox brackets on a page', () => {
    const runs: PdfRawTextRun[] = [
      {str: 'Full Name: ______________', transform: [12, 0, 0, 12, 60, 720], width: 220, height: 14},
      {str: 'Email:', transform: [12, 0, 0, 12, 60, 670], width: 42, height: 14},
      {str: '[ ] Accept privacy terms', transform: [12, 0, 0, 12, 60, 620], width: 160, height: 14},
      {str: 'Signature:', transform: [12, 0, 0, 12, 60, 560], width: 62, height: 14},
    ];

    const detected = autoDetectFormFieldsOnPage(runs, 600, 800, 0, 0, []);
    expect(detected.length).toBe(4);
    expect(detected.some((f) => f.type === 'text' && /full_name/i.test(f.name))).toBe(true);
    expect(detected.some((f) => f.type === 'text' && /email/i.test(f.name))).toBe(true);
    expect(detected.some((f) => f.type === 'checkbox')).toBe(true);
    expect(detected.some((f) => f.type === 'signature')).toBe(true);

    // Re-running with detected fields already present creates zero overlapping duplicates
    const secondPass = autoDetectFormFieldsOnPage(runs, 600, 800, 0, 0, detected);
    expect(secondPass).toHaveLength(0);
  });
});

describe('Phase 3: Form Data Import / Export (JSON, CSV, XFDF, FDF) & Background Removal', () => {
  const sampleFields: PdfFormFieldInfo[] = [
    {name: 'FullName', type: 'text', value: 'Jane "Ace" Doe & Co.'},
    {name: 'Notes', type: 'multiline', value: 'Line 1 (ok), with comma'},
    {name: 'Subscribe', type: 'checkbox', value: true},
    {name: 'Country', type: 'dropdown', value: 'India', options: ['India', 'UK']},
  ];

  const blankFields: PdfFormFieldInfo[] = sampleFields.map((f) => ({
    ...f,
    value: f.type === 'checkbox' ? false : '',
  }));

  it('round-trips JSON form data cleanly', () => {
    const exported = exportFormDataJson(sampleFields);
    const {fields, updatedCount} = importFormDataJson(exported, blankFields);
    expect(updatedCount).toBe(4);
    expect(fields[0].value).toBe('Jane "Ace" Doe & Co.');
    expect(fields[2].value).toBe(true);
  });

  it('round-trips CSV form data with quotes and commas cleanly', () => {
    const exported = exportFormDataCsv(sampleFields);
    const {fields, updatedCount} = importFormDataCsv(exported, blankFields);
    expect(updatedCount).toBe(4);
    expect(fields[0].value).toBe('Jane "Ace" Doe & Co.');
    expect(fields[1].value).toBe('Line 1 (ok), with comma');
    expect(fields[2].value).toBe(true);
  });

  it('round-trips XFDF XML with escaped special characters safely', () => {
    const exported = exportFormDataXfdf(sampleFields, 'contract & agreement.pdf');
    expect(exported).toContain('&amp;');
    expect(exported).toContain('&quot;');
    const {fields, updatedCount} = importFormDataXfdf(exported, blankFields);
    expect(updatedCount).toBe(4);
    expect(fields[0].value).toBe('Jane "Ace" Doe & Co.');
    expect(fields[2].value).toBe(true);
  });

  it('round-trips ISO 32000 FDF format with escaped parentheses cleanly', () => {
    const exported = exportFormDataFdf(sampleFields, 'form.pdf');
    expect(exported).toContain('%FDF-1.2');
    const {fields, updatedCount} = importFormDataFdf(exported, blankFields);
    expect(updatedCount).toBe(4);
    expect(fields[1].value).toBe('Line 1 (ok), with comma');
    expect(fields[2].value).toBe(true);
    expect(fields[3].value).toBe('India');
  });

  it('strips white paper background pixels while keeping dark and blue signature ink opaque', () => {
    // 3 pixels: white paper (250,248,245), dark ink (20,24,30), blue ink (29,78,216)
    const rgba = new Uint8ClampedArray([
      250, 248, 245, 255,
      20, 24, 30, 255,
      29, 78, 216, 255,
    ]);
    stripLightBackgroundRgba(rgba, 215);
    expect(rgba[3]).toBe(0); // white paper removed
    expect(rgba[7]).toBe(255); // dark ink kept
    expect(rgba[11]).toBe(255); // blue ink kept
  });
});
