import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFString,
  StandardFonts,
  degrees,
  rgb,
} from 'pdf-lib';

// Valid 1x1 red PNG for lightweight deterministic image fixtures
export const TINY_PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

export const TINY_PNG_DATA_URL = `data:image/png;base64,${Buffer.from(TINY_PNG_BYTES).toString('base64')}`;

/** 1. Text-only PDF with multiple paragraphs, emails, URLs, and PII-shaped tokens */
export async function buildTextOnlyPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Text-Only Fixture');
  doc.setAuthor('Fixture Generator');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const p1 = doc.addPage([595.28, 841.89]);
  p1.drawText('Synthetic Specification Document', {x: 60, y: 770, size: 18, font: bold, color: rgb(0.1, 0.1, 0.15)});
  p1.drawText('Contact engineering@example.org or visit https://example.org/docs for details.', {
    x: 60,
    y: 730,
    size: 11,
    font,
  });
  p1.drawText('Phone: +1 555-234-5678  SSN: 123-45-6789  Ref: ABCDE1234F', {
    x: 60,
    y: 706,
    size: 11,
    font,
  });

  const p2 = doc.addPage([595.28, 841.89]);
  p2.drawText('Second Page Summary', {x: 60, y: 770, size: 15, font: bold});
  p2.drawText('Selectable body text on page two for search and text editing verification.', {
    x: 60,
    y: 740,
    size: 11,
    font,
  });
  return doc.save();
}

/** 2. Multi-column PDF with distinct left & right text columns */
export async function buildMultiColumnPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  const page = doc.addPage([612, 792]);

  const leftLines = [
    'Left Column Heading',
    'First paragraph line in the left column.',
    'Second paragraph line in the left column.',
  ];
  const rightLines = [
    'Right Column Heading',
    'First paragraph line in the right column.',
    'Second paragraph line in the right column.',
  ];

  leftLines.forEach((line, i) => {
    page.drawText(line, {x: 48, y: 720 - i * 18, size: 11, font});
  });
  rightLines.forEach((line, i) => {
    page.drawText(line, {x: 330, y: 720 - i * 18, size: 11, font});
  });
  return doc.save();
}

/** 3. Rotated pages PDF (0°, 90°, 180°, 270°) */
export async function buildRotatedPagesPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const angle of [0, 90, 180, 270]) {
    const page = doc.addPage([595, 842]);
    page.setRotation(degrees(angle));
    page.drawText(`Rotated ${angle} degrees`, {x: 72, y: 740, size: 14, font});
  }
  return doc.save();
}

/** 4. Mixed page sizes PDF (Letter, A4 Landscape, Legal, A5) */
export async function buildMixedPageSizesPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const specs: Array<[string, number, number]> = [
    ['US Letter Portrait', 612, 792],
    ['A4 Landscape', 841.89, 595.28],
    ['US Legal Portrait', 612, 1008],
    ['A5 Portrait', 419.53, 595.28],
  ];
  for (const [label, w, h] of specs) {
    const page = doc.addPage([w, h]);
    page.drawText(label, {x: 40, y: h - 60, size: 13, font});
  }
  return doc.save();
}

/** 5. PDF with pre-existing third-party ISO 32000 annotations (Highlight, Square, Text, Link) */
export async function buildWithExistingAnnotationsPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText('Document with native ISO 32000 third-party annotations.', {x: 60, y: 760, size: 12, font});

  const makeNumArr = (vals: number[]) => {
    const arr = PDFArray.withContext(doc.context);
    for (const v of vals) arr.push(PDFNumber.of(v));
    return arr;
  };

  const annots = PDFArray.withContext(doc.context);

  // Highlight
  const hl = PDFDict.withContext(doc.context);
  hl.set(PDFName.of('Type'), PDFName.of('Annot'));
  hl.set(PDFName.of('Subtype'), PDFName.of('Highlight'));
  hl.set(PDFName.of('Rect'), makeNumArr([60, 755, 220, 775]));
  hl.set(PDFName.of('QuadPoints'), makeNumArr([60, 775, 220, 775, 60, 755, 220, 755]));
  hl.set(PDFName.of('C'), makeNumArr([1, 0.9, 0.2]));
  hl.set(PDFName.of('CA'), PDFNumber.of(0.4));
  hl.set(PDFName.of('Contents'), PDFString.of('Third-party highlight note'));
  hl.set(PDFName.of('T'), PDFString.of('External Reviewer'));
  annots.push(doc.context.register(hl));

  // Square
  const sq = PDFDict.withContext(doc.context);
  sq.set(PDFName.of('Type'), PDFName.of('Annot'));
  sq.set(PDFName.of('Subtype'), PDFName.of('Square'));
  sq.set(PDFName.of('Rect'), makeNumArr([100, 600, 260, 690]));
  sq.set(PDFName.of('C'), makeNumArr([0.85, 0.15, 0.15]));
  sq.set(PDFName.of('IC'), makeNumArr([0.95, 0.95, 1]));
  annots.push(doc.context.register(sq));

  // Sticky note (/Text)
  const note = PDFDict.withContext(doc.context);
  note.set(PDFName.of('Type'), PDFName.of('Annot'));
  note.set(PDFName.of('Subtype'), PDFName.of('Text'));
  note.set(PDFName.of('Rect'), makeNumArr([320, 700, 340, 720]));
  note.set(PDFName.of('Contents'), PDFString.of('Review clause 4'));
  annots.push(doc.context.register(note));

  // Third-party external Link (must be preserved when writing eSZ annotations)
  const link = PDFDict.withContext(doc.context);
  link.set(PDFName.of('Type'), PDFName.of('Annot'));
  link.set(PDFName.of('Subtype'), PDFName.of('Link'));
  link.set(PDFName.of('Rect'), makeNumArr([60, 500, 200, 520]));
  const action = PDFDict.withContext(doc.context);
  action.set(PDFName.of('Type'), PDFName.of('Action'));
  action.set(PDFName.of('S'), PDFName.of('URI'));
  action.set(PDFName.of('URI'), PDFString.of('https://example.org'));
  link.set(PDFName.of('A'), action);
  annots.push(doc.context.register(link));

  page.node.set(PDFName.of('Annots'), annots);
  return doc.save();
}

/** 6. PDF with AcroForm (Text, CheckBox, Dropdown, RadioGroup, Signature field) */
export async function buildWithAcroFormPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText('Interactive AcroForm Fixture', {x: 60, y: 780, size: 16, font});

  const form = doc.getForm();
  const nameField = form.createTextField('applicant_name');
  nameField.setText('Jane Doe');
  nameField.addToPage(page, {x: 60, y: 710, width: 220, height: 24});

  const agreeBox = form.createCheckBox('terms_agreed');
  agreeBox.check();
  agreeBox.addToPage(page, {x: 60, y: 660, width: 18, height: 18});

  const roleDropdown = form.createDropdown('role_select');
  roleDropdown.addOptions(['Engineer', 'Reviewer', 'Manager']);
  roleDropdown.select('Engineer');
  roleDropdown.addToPage(page, {x: 60, y: 600, width: 180, height: 24});

  const priorityRadio = form.createRadioGroup('priority_level');
  priorityRadio.addOptionToPage('High', page, {x: 60, y: 540, width: 16, height: 16});
  priorityRadio.addOptionToPage('Normal', page, {x: 120, y: 540, width: 16, height: 16});
  priorityRadio.select('High');

  const sigField = form.createTextField('applicant_signature');
  sigField.setText('');
  sigField.addToPage(page, {x: 60, y: 460, width: 220, height: 32});

  return doc.save();
}

/** 7. PDF with embedded PNG image XObject + caption */
export async function buildWithEmbeddedImagePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const png = await doc.embedPng(TINY_PNG_BYTES);
  const page = doc.addPage([595, 842]);
  page.drawText('Embedded Image Fixture', {x: 60, y: 780, size: 14, font});
  page.drawImage(png, {x: 120, y: 500, width: 200, height: 150});
  return doc.save();
}

/** 8. Real AES-256 password-encrypted PDF via @mssio/qpdf-wasm */
export async function buildEncryptedPasswordPdf(
  userPassword = 'user-secret-123',
  ownerPassword = 'owner-secret-456',
): Promise<Uint8Array> {
  const plain = await buildTextOnlyPdf();
  const {createQpdf} = await import('@mssio/qpdf-wasm');
  const qpdf = await createQpdf();
  try {
    const res = await qpdf.encrypt(plain, {
      userPassword,
      ownerPassword,
      bits: 256,
      allow: {print: true, modify: false, extract: true, annotate: true},
    });
    return new Uint8Array(res.output);
  } finally {
    qpdf.terminate();
  }
}

/** 9. Scanned image-only PDF (zero text operators) */
export async function buildScannedImageOnlyPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const png = await doc.embedPng(TINY_PNG_BYTES);
  const page = doc.addPage([595, 842]);
  page.drawImage(png, {x: 0, y: 0, width: 595, height: 842});
  return doc.save();
}

/** 10. Large 300-page synthetic PDF (generated cleanly in-memory) */
export async function buildLarge300PagePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 300; i++) {
    // Alternate A4 and Letter slightly to verify per-page dimension probing
    const w = i % 10 === 0 ? 612 : 595;
    const h = i % 10 === 0 ? 792 : 842;
    const page = doc.addPage([w, h]);
    if (i === 0 || i === 149 || i === 299) {
      page.drawText(`Synthetic Page ${i + 1} of 300`, {x: 50, y: h - 60, size: 12, font});
    }
  }
  return doc.save();
}

/** Offset MediaBox/CropBox origin + /UserUnit PDF fixture */
export async function buildOffsetOriginAndUserUnitPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);

  // Page 1: Negative MediaBox origin [-50, -30, 545, 812] (width 595, height 842)
  const p1 = doc.addPage([595, 842]);
  p1.setMediaBox(-50, -30, 595, 842);
  p1.setCropBox(-50, -30, 595, 842);
  p1.drawText('Negative MediaBox Origin', {x: 0, y: 740, size: 12, font});

  // Page 2: Non-zero positive CropBox [36, 72, 540, 720]
  const p2 = doc.addPage([612, 864]);
  p2.setCropBox(36, 72, 540, 720);
  p2.drawText('Positive CropBox Origin', {x: 72, y: 740, size: 12, font});

  // Page 3: /UserUnit 2.5 scaling
  const p3 = doc.addPage([595, 842]);
  p3.node.set(PDFName.of('UserUnit'), PDFNumber.of(2.5));
  p3.drawText('UserUnit 2.5 Scaled Page', {x: 60, y: 760, size: 12, font});

  return doc.save();
}

/**
 * Runs real `qpdf --check` via @mssio/qpdf-wasm to structurally validate PDF bytes.
 * Exit code 0 = no errors/warnings; exit code 3 = warnings only (no structural errors).
 */
export async function runQpdfCheck(
  pdfBytes: Uint8Array,
  password?: string,
): Promise<{exitCode: number; stdout: string; stderr: string}> {
  const {createQpdf} = await import('@mssio/qpdf-wasm');
  const qpdf = await createQpdf();
  try {
    const args = password ? [`--password=${password}`, '--check', 'doc.pdf'] : ['--check', 'doc.pdf'];
    const res = await qpdf.run(args, {files: {'doc.pdf': pdfBytes}});
    return {exitCode: res.exitCode, stdout: res.stdout, stderr: res.stderr};
  } finally {
    qpdf.terminate();
  }
}
