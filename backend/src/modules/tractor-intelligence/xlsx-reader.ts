import { unzipSync } from 'fflate';

/**
 * A small, strict reader for `.xlsx` workbooks (the Open XML zip format): worksheet names, and every cell's text, row by
 * row. It exists so the Tractor Intelligence importer needs no spreadsheet library with a long dependency chain or known
 * vulnerabilities, and so the same code reads a file from disk (the seed command) and an upload (the admin dashboard).
 *
 * It reads VALUES only: formulas are not evaluated (the cached value is used), styles and merged cells are ignored.
 * Workbook files are untrusted input, so there are hard limits (file size, expanded size, rows, columns) and nothing in
 * the file is ever executed or fetched.
 */

export interface Sheet {
  name: string;
  /** Row numbers as in the sheet (1-based), each with its cells as text; an empty cell is an empty string. */
  rows: { row: number; cells: string[] }[];
}

export class XlsxError extends Error {}

export const XLSX_LIMITS = {
  /** The file as uploaded. */
  fileBytes: 5 * 1024 * 1024,
  /** All parts of the workbook once unzipped: protects against a zip bomb. */
  expandedBytes: 40 * 1024 * 1024,
  rowsPerSheet: 20_000,
  columnsPerSheet: 100,
  sheets: 30,
} as const;

const decoder = new TextDecoder('utf-8');

function entities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, e: string) => {
    switch (e) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default: {
        const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
      }
    }
  });
}

/** `<t>` runs inside a shared string or an inline string, joined (rich text is several runs). Phonetic runs are skipped. */
function textOf(xml: string): string {
  const withoutPhonetic = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let out = '';
  for (const m of withoutPhonetic.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t\s*\/>/g)) out += m[1] ?? '';
  return entities(out);
}

/** "AB12" → column index 27 (0-based). */
function columnIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.match(/^[A-Z]+/)?.[0] ?? '') n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? entities(m[1]!) : undefined;
}

/** A number stored in a cell, written the way a person would read it ("1500", "0.5"), not as floating-point noise. */
function numberText(raw: string): string {
  const n = Number(raw);
  if (!Number.isFinite(n)) return raw;
  return String(Number(n.toPrecision(12)));
}

export function readXlsx(bytes: Uint8Array): Sheet[] {
  if (bytes.byteLength > XLSX_LIMITS.fileBytes) throw new XlsxError(`The workbook is larger than ${XLSX_LIMITS.fileBytes / 1024 / 1024} MB.`);
  let total = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      // Only the parts we read are inflated; the rest of the archive is skipped.
      filter: (f) => {
        total += f.originalSize;
        if (total > XLSX_LIMITS.expandedBytes) throw new XlsxError('The workbook expands to an unreasonable size.');
        return f.name === 'xl/workbook.xml' || f.name === 'xl/_rels/workbook.xml.rels' || f.name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/[^/]+\.xml$/.test(f.name);
      },
    });
  } catch (e) {
    if (e instanceof XlsxError) throw e;
    throw new XlsxError('That file is not a readable .xlsx workbook.');
  }
  const text = (name: string): string | undefined => (files[name] ? decoder.decode(files[name]) : undefined);

  const workbook = text('xl/workbook.xml');
  const rels = text('xl/_rels/workbook.xml.rels');
  if (!workbook || !rels) throw new XlsxError('That file is not a readable .xlsx workbook.');

  const targets = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], 'Id');
    const target = attr(m[0], 'Target');
    if (id && target) targets.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  }

  const shared: string[] = [];
  const sst = text('xl/sharedStrings.xml');
  if (sst) for (const m of sst.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\s*\/>/g)) shared.push(textOf(m[1] ?? ''));

  const sheets: Sheet[] = [];
  const declared = [...workbook.matchAll(/<sheet\b[^>]*>/g)].map((m) => m[0]);
  if (declared.length > XLSX_LIMITS.sheets) throw new XlsxError('The workbook has too many worksheets.');
  for (const tag of declared) {
    const name = attr(tag, 'name') ?? 'Sheet';
    const rid = /\sr:id="([^"]*)"/.exec(tag)?.[1];
    const xml = rid && targets.get(rid) ? text(targets.get(rid)!) : undefined;
    if (xml === undefined) throw new XlsxError(`Worksheet "${name}" could not be found inside the file.`);
    sheets.push({ name, rows: readSheet(xml, shared, name) });
  }
  return sheets;
}

function readSheet(xml: string, shared: string[], sheetName: string): Sheet['rows'] {
  const rows: Sheet['rows'] = [];
  let autoRow = 0;
  for (const rowMatch of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    autoRow += 1;
    const rowNumber = Number(attr(rowMatch[1] ?? '', 'r') ?? autoRow);
    if (rows.length >= XLSX_LIMITS.rowsPerSheet) throw new XlsxError(`Worksheet "${sheetName}" has too many rows.`);
    const cells: string[] = [];
    let autoCol = -1;
    for (const c of (rowMatch[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1] ?? '';
      const ref = attr(attrs, 'r');
      const col = ref ? columnIndex(ref) : autoCol + 1;
      autoCol = col;
      if (col >= XLSX_LIMITS.columnsPerSheet) throw new XlsxError(`Worksheet "${sheetName}" has too many columns.`);
      const type = attr(attrs, 't');
      const inner = c[2] ?? '';
      let value = '';
      if (type === 'inlineStr') value = textOf(inner);
      else {
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        if (v !== undefined) {
          if (type === 's') value = shared[Number(v)] ?? '';
          else if (type === 'str' || type === 'e') value = entities(v);
          else if (type === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
          else value = numberText(v);
        }
      }
      while (cells.length < col) cells.push('');
      cells[col] = value;
    }
    rows.push({ row: rowNumber, cells });
  }
  return rows;
}
