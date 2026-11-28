import type {PdfFormFieldInfo} from './pdfTypes';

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
