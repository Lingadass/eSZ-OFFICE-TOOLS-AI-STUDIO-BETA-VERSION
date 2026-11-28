/**
 * Isolated SheetJS (`xlsx@0.18.5`) adapter.
 *
 * `xlsx@0.18.5` on npm is unmaintained and carries known advisories (prototype
 * pollution / ReDoS on untrusted inputs). All direct imports of `xlsx` MUST live
 * exclusively in this file so the underlying spreadsheet parser/serializer can
 * be swapped cleanly (e.g., to ExcelJS or a custom OOXML/ZIP reader) without
 * touching the rest of the codebase.
 */
import * as XLSX from 'xlsx';

export type SpreadsheetWorkBook = XLSX.WorkBook;
export type SpreadsheetWorkSheet = XLSX.WorkSheet;
export type SpreadsheetCellObject = XLSX.CellObject;
export type SpreadsheetColInfo = XLSX.ColInfo;
export type SpreadsheetRange = XLSX.Range;
export type SpreadsheetCellAddress = XLSX.CellAddress;

export function readSpreadsheetFromBytes(bytes: Uint8Array): SpreadsheetWorkBook {
  return XLSX.read(bytes, {
    type: 'array',
    cellFormula: true,
    cellNF: true,
    cellStyles: true,
  });
}

export function readSpreadsheetFromText(text: string): SpreadsheetWorkBook {
  return XLSX.read(text, {
    type: 'string',
    cellFormula: true,
  });
}

export function createSpreadsheetBook(): SpreadsheetWorkBook {
  return XLSX.utils.book_new();
}

export function appendSpreadsheetSheet(
  book: SpreadsheetWorkBook,
  sheet: SpreadsheetWorkSheet,
  name: string,
): void {
  XLSX.utils.book_append_sheet(book, sheet, name);
}

export function writeSpreadsheetBytes(
  book: SpreadsheetWorkBook,
  bookType: 'xlsx' | 'xls' = 'xlsx',
): Uint8Array {
  const out = XLSX.write(book, {type: 'array', bookType}) as ArrayBuffer | Uint8Array;
  return out instanceof Uint8Array ? out : new Uint8Array(out);
}

export function decodeSpreadsheetRange(ref: string): SpreadsheetRange {
  return XLSX.utils.decode_range(ref);
}

export function encodeSpreadsheetRange(range: SpreadsheetRange): string {
  return XLSX.utils.encode_range(range);
}

export function encodeSpreadsheetCell(addr: SpreadsheetCellAddress): string {
  return XLSX.utils.encode_cell(addr);
}
