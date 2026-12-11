import { brandsOfCell, brandInfo } from './brand-aliases.js';
import {
  clean,
  filterCategoryOf,
  fluidIntervalFromNotes,
  normKey,
  parseCoolant,
  parseDriveTypes,
  parseHours,
  parseHpRange,
  parsePrice,
  parseModelCell,
  parseReferences,
  parseSteering,
  takeBrackets,
  type ModelToken,
  type ParsedReference,
} from './text-parsers.js';
import type { Sheet } from './xlsx-reader.js';

/**
 * Turns the three supplied workbooks into typed records. Pure: no database. Each parser finds its header row by the column
 * NAMES (a workbook laid out differently is refused, never misread), keeps every cell's original text, and compares the
 * workbook's own summary sheets and totals with what it actually parsed.
 */

export type Dataset = 'BRANDS_MODELS' | 'FILTERS' | 'FLUIDS';
export interface Issue {
  sheet: string;
  row: number | null;
  severity: 'INFO' | 'WARNING' | 'ERROR';
  code: string;
  message: string;
}
export interface SheetStat {
  sheet: string;
  rowsDeclared: number;
  rowsWithData: number;
  rowsImported: number;
  role: 'DATA' | 'CROSS_CHECK' | 'IGNORED';
}
export interface ParseResult<T> {
  dataset: Dataset;
  records: T[];
  schedules: ScheduleRecord[];
  sheets: SheetStat[];
  issues: Issue[];
}

export interface SeriesRecord {
  sheet: string;
  row: number;
  brandText: string;
  /** One series row can belong to two brands ("Preet / Kartar"): each gets its own series and models. */
  brands: { brand: string; manufacturer: string | null; models: ModelToken[] }[];
  seriesName: string;
  hpMin: number | null;
  hpMax: number | null;
  driveTypes: string;
  offers2wd: boolean;
  offers4wd: boolean;
  segment: string | null;
  manufacturerText: string | null;
}

export interface FilterRecord {
  sheet: string;
  row: number;
  brandText: string;
  brands: string[];
  modelsText: string;
  modelsQualifier: string | null;
  tokens: ModelToken[];
  categoryText: string;
  category: ReturnType<typeof filterCategoryOf>;
  typeText: string | null;
  oemText: string | null;
  aftermarketText: string | null;
  interchangeText: string | null;
  approxPrice: number | null;
  notesText: string | null;
  intervalMin: number | null;
  intervalMax: number | null;
  references: (ParsedReference & { kind: 'OEM' | 'AFTERMARKET' | 'INTERCHANGE'; sequence: number })[];
  naturalKey: string;
}

export interface FluidLine {
  kind: 'ENGINE_OIL' | 'TRANSMISSION_HYDRAULIC_OIL' | 'GEAR_OIL' | 'STEERING_OIL' | 'COOLANT';
  label: string | null;
  gradeText: string | null;
  litresMin: number | null;
  litresMax: number | null;
  notApplicable: boolean;
  intervalMin: number | null;
  intervalMax: number | null;
  rawText: string;
  sequence: number;
}
export interface FluidRecord {
  sheet: string;
  row: number;
  brandText: string;
  brands: string[];
  modelsText: string;
  modelsQualifier: string | null;
  tokens: ModelToken[];
  notesText: string | null;
  lines: FluidLine[];
  naturalKey: string;
}

export type ScheduleTask = 'ENGINE_OIL_CHANGE' | 'OIL_FILTER' | 'FUEL_FILTER' | 'HYDRAULIC_OIL' | 'HYDRAULIC_FILTER' | 'AIR_FILTER' | 'GEAR_OIL' | 'STEERING_OIL' | 'COOLANT';
export interface ScheduleRecord {
  sheet: string;
  row: number;
  task: ScheduleTask;
  label: string;
  gradeText: string | null;
  intervalMin: number | null;
  intervalMax: number | null;
  intervalMonths: number | null;
  intervalText: string | null;
  ruleText: string | null;
  fitmentCheck: string | null;
  crossReference: string | null;
}

// ------------------------------------------------------------------------------------------------------------ helpers

const label = (s: string): string => normKey(s).replace(/ /g, '');

interface Table {
  headerRow: number;
  cols: Record<string, number>;
  rows: { row: number; cells: string[] }[];
}

/** Finds the header row that holds all the `required` column names; the rows after it are the table. */
function findTable(sheet: Sheet, required: string[]): Table | null {
  const want = required.map(label);
  for (let i = 0; i < sheet.rows.length; i++) {
    const labels = sheet.rows[i]!.cells.map(label);
    if (want.every((w) => labels.includes(w))) {
      const cols: Record<string, number> = {};
      required.forEach((r, k) => (cols[r] = labels.indexOf(want[k]!)));
      return { headerRow: sheet.rows[i]!.row, cols, rows: sheet.rows.slice(i + 1) };
    }
  }
  return null;
}

const hasData = (cells: string[]): boolean => cells.some((c) => clean(c) !== '');
const cell = (t: Table, cells: string[], col: string): string => clean(cells[t.cols[col]!] ?? '');
const isNumber = (s: string): boolean => /^\d+$/.test(s);

function statOf(sheet: Sheet, role: SheetStat['role'], imported: number): SheetStat {
  return { sheet: sheet.name, rowsDeclared: sheet.rows.length, rowsWithData: sheet.rows.filter((r) => hasData(r.cells)).length, rowsImported: imported, role };
}

/** Which of the three workbooks this is, from its header rows (not its file name). */
export function detectDataset(sheets: Sheet[]): Dataset | null {
  for (const s of sheets) {
    if (findTable(s, ['Tractor Brand', 'Series Name', 'Popular & Current Model Names'])) return 'BRANDS_MODELS';
    if (findTable(s, ['Tractor Brand', 'Filter Category', 'OEM / Standard Part No.'])) return 'FILTERS';
    if (findTable(s, ['Tractor Brand', 'Engine Oil Grade', 'Engine Oil Cap. (L)'])) return 'FLUIDS';
  }
  return null;
}

/** Issues about how the models of one cell were read: shorthand completed, and slash text left unexplained. */
function tokenIssues(sheet: string, row: number, tokens: ModelToken[], into: Issue[]): void {
  for (const t of tokens) {
    if (t.derived) into.push({ sheet, row, severity: 'INFO', code: 'NAME_COMPLETED', message: `"${t.name}" was completed from shorthand in "${t.raw}"; the source wrote only part of the name.` });
    if (t.ambiguous) into.push({ sheet, row, severity: 'WARNING', code: 'AMBIGUOUS_SLASH', message: `In "${t.raw}" the words "${t.ambiguous}" follow a slash and the source does not say what they mean; they were not used.` });
  }
}

// -------------------------------------------------------------------------------------------------- brands and models

const BM_COLS = ['Sr. No.', 'Tractor Brand', 'Manufacturer / Parent Group', 'Series Name', 'Popular & Current Model Names', 'HP Range', 'Drive Type', 'Primary Segment / Application'];

export function parseBrandsModels(sheets: Sheet[]): ParseResult<SeriesRecord> {
  const issues: Issue[] = [];
  const stats: SheetStat[] = [];
  const records: SeriesRecord[] = [];
  let main: Sheet | undefined;
  let table: Table | null = null;
  for (const s of sheets) {
    table = findTable(s, BM_COLS);
    if (table) {
      main = s;
      break;
    }
  }
  if (!main || !table) {
    issues.push({ sheet: sheets[0]?.name ?? '', row: null, severity: 'ERROR', code: 'UNEXPECTED_LAYOUT', message: `No worksheet has the columns of the brands and models list (${BM_COLS.join(', ')}).` });
    return { dataset: 'BRANDS_MODELS', records, schedules: [], sheets: sheets.map((s) => statOf(s, 'IGNORED', 0)), issues };
  }
  const seen = new Set<string>();
  let totalLine = '';
  for (const r of table.rows) {
    if (!hasData(r.cells)) continue;
    const sr = cell(table, r.cells, 'Sr. No.');
    if (!isNumber(sr)) {
      if (/^total$/i.test(sr)) totalLine = `${cell(table, r.cells, 'Manufacturer / Parent Group')} ${cell(table, r.cells, 'Popular & Current Model Names')}`;
      continue;
    }
    const brandText = cell(table, r.cells, 'Tractor Brand');
    const seriesName = cell(table, r.cells, 'Series Name');
    const brands = brandsOfCell(brandText);
    if (!brands || brands.length === 0) {
      issues.push({ sheet: main.name, row: r.row, severity: 'ERROR', code: 'UNKNOWN_BRAND', message: `Brand "${brandText}" is not in the brand table (brand-aliases.ts); the row was skipped.` });
      continue;
    }
    if (!seriesName) {
      issues.push({ sheet: main.name, row: r.row, severity: 'ERROR', code: 'MISSING_SERIES_NAME', message: 'The row has no series name; it was skipped.' });
      continue;
    }
    const key = `${normKey(brandText)}|${normKey(seriesName)}`;
    if (seen.has(key)) {
      issues.push({ sheet: main.name, row: r.row, severity: 'WARNING', code: 'DUPLICATE_ROW', message: `Series "${seriesName}" of ${brandText} appears twice; the second was skipped.` });
      continue;
    }
    seen.add(key);
    const modelsCell = cell(table, r.cells, 'Popular & Current Model Names');
    const tokens = parseModelCell(modelsCell, brands);
    const hp = parseHpRange(cell(table, r.cells, 'HP Range'));
    if (hp.min === null) issues.push({ sheet: main.name, row: r.row, severity: 'WARNING', code: 'NO_HP_RANGE', message: `No horsepower range could be read from "${cell(table, r.cells, 'HP Range')}".` });
    const drive = cell(table, r.cells, 'Drive Type');
    const flags = parseDriveTypes(drive);
    if (!flags.offers2wd && !flags.offers4wd) issues.push({ sheet: main.name, row: r.row, severity: 'WARNING', code: 'NO_DRIVE_TYPE', message: `No 2WD or 4WD in "${drive}".` });
    const perBrand = brands.map((b) => ({ brand: b, manufacturer: brandInfo(b)?.manufacturer ?? null, models: tokens.filter((t) => (brands.length === 1 ? true : t.brand === b)) }));
    for (const t of tokens) if (brands.length > 1 && !t.brand) issues.push({ sheet: main.name, row: r.row, severity: 'WARNING', code: 'MODEL_WITHOUT_BRAND', message: `"${t.raw}" could not be given to one of ${brands.join(' / ')}; it was skipped.` });
    tokenIssues(main.name, r.row, tokens, issues);
    if (tokens.length === 0) issues.push({ sheet: main.name, row: r.row, severity: 'WARNING', code: 'NO_MODELS', message: `No model names in "${modelsCell}".` });
    records.push({
      sheet: main.name,
      row: r.row,
      brandText,
      brands: perBrand,
      seriesName,
      hpMin: hp.min,
      hpMax: hp.max,
      driveTypes: drive,
      offers2wd: flags.offers2wd,
      offers4wd: flags.offers4wd,
      segment: cell(table, r.cells, 'Primary Segment / Application') || null,
      manufacturerText: cell(table, r.cells, 'Manufacturer / Parent Group') || null,
    });
  }
  stats.push(statOf(main, 'DATA', records.length));

  // Cross-check: the workbook's own summary sheet and total line against what was parsed.
  const modelCount = records.reduce((n, r) => n + new Set(r.brands.flatMap((b) => b.models.map((m) => `${b.brand}|${normKey(m.name)}`))).size, 0);
  const declared = /(\d+)\s*Series Entries/i.exec(totalLine)?.[1];
  if (declared && Number(declared) !== records.length) issues.push({ sheet: main.name, row: null, severity: 'WARNING', code: 'TOTAL_MISMATCH', message: `The total line says ${declared} series entries; ${records.length} were read.` });
  const modelsDeclared = /(\d+)\+?\s*Models/i.exec(totalLine)?.[1];
  if (modelsDeclared && modelCount < Number(modelsDeclared)) issues.push({ sheet: main.name, row: null, severity: 'WARNING', code: 'MODEL_TOTAL_MISMATCH', message: `The total line says ${modelsDeclared}+ models; only ${modelCount} distinct model names were read.` });
  if (modelsDeclared && modelCount >= Number(modelsDeclared)) issues.push({ sheet: main.name, row: null, severity: 'INFO', code: 'MODEL_TOTAL_DIFFERS', message: `The total line says "${modelsDeclared}+ models"; ${modelCount} distinct model names were read from the series rows. The sheet's own figure is only a rough count.` });
  for (const s of sheets) {
    if (s === main) continue;
    const summary = findTable(s, ['Tractor Brand', 'Series Listed', 'HP Segment Covered']);
    if (!summary) {
      stats.push(statOf(s, 'IGNORED', 0));
      continue;
    }
    let compared = 0;
    for (const r of summary.rows) {
      if (!hasData(r.cells)) continue;
      const brandText = cell(summary, r.cells, 'Tractor Brand');
      const mine = records.filter((x) => normKey(x.brandText) === normKey(brandText));
      const listed = Number(cell(summary, r.cells, 'Series Listed'));
      const hp = parseHpRange(cell(summary, r.cells, 'HP Segment Covered'));
      compared++;
      if (mine.length !== listed) issues.push({ sheet: s.name, row: r.row, severity: 'WARNING', code: 'SUMMARY_MISMATCH', message: `${brandText}: the summary says ${listed} series, the data sheet lists ${mine.length}.` });
      const lo = Math.min(...mine.map((x) => x.hpMin ?? Infinity));
      const hi = Math.max(...mine.map((x) => x.hpMax ?? -Infinity));
      if (mine.length > 0 && (lo !== hp.min || hi !== hp.max)) issues.push({ sheet: s.name, row: r.row, severity: 'WARNING', code: 'SUMMARY_MISMATCH', message: `${brandText}: the summary says ${hp.min}-${hp.max} HP, the series add up to ${lo}-${hi} HP.` });
    }
    stats.push(statOf(s, 'CROSS_CHECK', compared));
  }
  return { dataset: 'BRANDS_MODELS', records, schedules: [], sheets: stats, issues };
}

// ------------------------------------------------------------------------------------------------------------ filters

const F_COLS = ['Sr. No.', 'Tractor Brand', 'Tractor Model(s)', 'Filter Category', 'Filter Type / Spec', 'OEM / Standard Part No.', 'Uno Minda / Bosch', 'Elofic / Fleetguard / Frolic / Dale Interchange', 'Approx. Retail Price (₹)', 'Service Interval & Fitment Notes'];

export function parseFilters(sheets: Sheet[]): ParseResult<FilterRecord> {
  const issues: Issue[] = [];
  const stats: SheetStat[] = [];
  const records: FilterRecord[] = [];
  const schedules: ScheduleRecord[] = [];
  let main: Sheet | undefined;
  let table: Table | null = null;
  for (const s of sheets) {
    table = findTable(s, F_COLS);
    if (table) {
      main = s;
      break;
    }
  }
  if (!main || !table) {
    issues.push({ sheet: sheets[0]?.name ?? '', row: null, severity: 'ERROR', code: 'UNEXPECTED_LAYOUT', message: `No worksheet has the columns of the filter interchange list (${F_COLS.join(', ')}).` });
    return { dataset: 'FILTERS', records, schedules, sheets: sheets.map((s) => statOf(s, 'IGNORED', 0)), issues };
  }
  const seen = new Set<string>();
  let totalLine = '';
  for (const r of table.rows) {
    if (!hasData(r.cells)) continue;
    const sr = cell(table, r.cells, 'Sr. No.');
    if (!isNumber(sr)) {
      if (/^total$/i.test(sr)) totalLine = r.cells.join(' ');
      continue;
    }
    const brandText = cell(table, r.cells, 'Tractor Brand');
    const brands = brandsOfCell(brandText);
    if (!brands) {
      issues.push({ sheet: main.name, row: r.row, severity: 'ERROR', code: 'UNKNOWN_BRAND', message: `Brand "${brandText}" is not in the brand table (brand-aliases.ts); the row was skipped.` });
      continue;
    }
    const modelsText = cell(table, r.cells, 'Tractor Model(s)');
    const categoryText = cell(table, r.cells, 'Filter Category');
    const typeText = cell(table, r.cells, 'Filter Type / Spec') || null;
    const naturalKey = [brandText, modelsText, categoryText, typeText ?? ''].map(normKey).join('|');
    if (seen.has(naturalKey)) {
      issues.push({ sheet: main.name, row: r.row, severity: 'WARNING', code: 'DUPLICATE_ROW', message: `"${categoryText}" for "${modelsText}" appears twice; the second was skipped.` });
      continue;
    }
    seen.add(naturalKey);
    const tokens = parseModelCell(modelsText, brands);
    tokenIssues(main.name, r.row, tokens, issues);
    const oem = cell(table, r.cells, 'OEM / Standard Part No.') || null;
    const aftermarket = cell(table, r.cells, 'Uno Minda / Bosch') || null;
    const interchange = cell(table, r.cells, 'Elofic / Fleetguard / Frolic / Dale Interchange') || null;
    const notes = cell(table, r.cells, 'Service Interval & Fitment Notes') || null;
    const priceText = cell(table, r.cells, 'Approx. Retail Price (₹)');
    const price = priceText ? parsePrice(priceText) : null;
    if (price === null) issues.push({ sheet: main.name, row: r.row, severity: 'WARNING', code: 'NO_PRICE', message: 'No price could be read.' });
    const hours = notes ? parseHours(notes) : null;
    const references: FilterRecord['references'] = [];
    for (const [kind, text, withBrands] of [['OEM', oem, false], ['AFTERMARKET', aftermarket, true], ['INTERCHANGE', interchange, true]] as const) {
      if (!text) continue;
      for (const ref of parseReferences(text, withBrands)) references.push({ ...ref, kind, sequence: references.length });
    }
    for (const ref of references.filter((x) => x.kind === 'OEM' && x.partNumber && /kit/i.test(x.partNumber))) {
      issues.push({ sheet: main.name, row: r.row, severity: 'WARNING', code: 'PART_NUMBER_LOOKS_LIKE_LABEL', message: `OEM number "${ref.partNumber}" contains the word KIT: it may be a label for the set and not a real part number. Check it.` });
    }
    if (references.length === 0) issues.push({ sheet: main.name, row: r.row, severity: 'WARNING', code: 'NO_PART_NUMBERS', message: 'The row has no part numbers at all.' });
    const { notes: brackets } = takeBrackets(modelsText);
    records.push({
      sheet: main.name,
      row: r.row,
      brandText,
      brands,
      modelsText,
      modelsQualifier: brackets.length ? [...new Set(brackets)].join('; ') : null,
      tokens,
      categoryText,
      category: filterCategoryOf(categoryText),
      typeText,
      oemText: oem,
      aftermarketText: aftermarket,
      interchangeText: interchange,
      approxPrice: price,
      notesText: notes,
      intervalMin: hours?.min ?? null,
      intervalMax: hours?.max ?? null,
      references,
      naturalKey,
    });
  }
  stats.push(statOf(main, 'DATA', records.length));

  const declared = /(\d+)\s*Models/i.exec(totalLine)?.[1];
  if (declared && Number(declared) !== records.length) issues.push({ sheet: main.name, row: null, severity: 'WARNING', code: 'TOTAL_MISMATCH', message: `The total line says ${declared} entries; ${records.length} were read.` });
  const priced = records.filter((x) => x.approxPrice !== null).map((x) => x.approxPrice!);
  const averageDeclared = /₹\s*([\d,]+)\s*$/.exec(totalLine.trim())?.[1];
  if (averageDeclared && priced.length) {
    const avg = priced.reduce((a, b) => a + b, 0) / priced.length;
    if (Math.abs(avg - Number(averageDeclared.replace(/,/g, ''))) >= 1) issues.push({ sheet: main.name, row: null, severity: 'WARNING', code: 'TOTAL_MISMATCH', message: `The total line gives an average of ₹${averageDeclared}; the rows average ₹${avg.toFixed(0)}.` });
  }

  for (const s of sheets) {
    if (s === main) continue;
    const summary = findTable(s, ['Tractor Brand', 'Total Filter Entries', 'Min Price (₹)', 'Max Price (₹)', 'Avg Price (₹)']);
    if (summary) {
      let compared = 0;
      for (const r of summary.rows) {
        if (!hasData(r.cells)) continue;
        const brandText = cell(summary, r.cells, 'Tractor Brand');
        const mine = records.filter((x) => normKey(x.brandText) === normKey(brandText));
        const prices = mine.map((x) => x.approxPrice).filter((p): p is number => p !== null);
        compared++;
        const n = Number(cell(summary, r.cells, 'Total Filter Entries'));
        if (mine.length !== n) issues.push({ sheet: s.name, row: r.row, severity: 'WARNING', code: 'SUMMARY_MISMATCH', message: `${brandText}: the summary says ${n} entries, the data sheet has ${mine.length}.` });
        if (prices.length) {
          const lo = parsePrice(cell(summary, r.cells, 'Min Price (₹)'));
          const hi = parsePrice(cell(summary, r.cells, 'Max Price (₹)'));
          const avg = parsePrice(cell(summary, r.cells, 'Avg Price (₹)'));
          const mineAvg = prices.reduce((a, b) => a + b, 0) / prices.length;
          if (lo !== Math.min(...prices) || hi !== Math.max(...prices) || (avg !== null && Math.abs(avg - mineAvg) >= 1)) {
            issues.push({ sheet: s.name, row: r.row, severity: 'WARNING', code: 'SUMMARY_MISMATCH', message: `${brandText}: the summary says ₹${lo}-₹${hi} (average ₹${avg}), the data rows say ₹${Math.min(...prices)}-₹${Math.max(...prices)} (average ₹${mineAvg.toFixed(0)}).` });
          }
        }
      }
      stats.push(statOf(s, 'CROSS_CHECK', compared));
      continue;
    }
    const tips = findTable(s, ['Filter Type', 'Recommended Service Interval', 'Critical Fitment Check Before Buying', 'Popular Cross-Reference Series']);
    if (tips) {
      for (const r of tips.rows) {
        if (!hasData(r.cells)) continue;
        const type = cell(tips, r.cells, 'Filter Type');
        const interval = cell(tips, r.cells, 'Recommended Service Interval');
        const task: ScheduleTask | null = /engine oil/i.test(type) ? 'OIL_FILTER' : /fuel|diesel/i.test(type) ? 'FUEL_FILTER' : /hydraulic|transmission/i.test(type) ? 'HYDRAULIC_FILTER' : /air filter/i.test(type) ? 'AIR_FILTER' : null;
        if (!task) {
          issues.push({ sheet: s.name, row: r.row, severity: 'WARNING', code: 'UNKNOWN_FILTER_TYPE', message: `"${type}" is not one of the filter types this importer knows; skipped.` });
          continue;
        }
        const hours = replaceHours(interval);
        schedules.push({
          sheet: s.name,
          row: r.row,
          task,
          label: type,
          gradeText: null,
          intervalMin: hours?.min ?? null,
          intervalMax: hours?.max ?? null,
          intervalMonths: null,
          intervalText: interval,
          ruleText: null,
          fitmentCheck: cell(tips, r.cells, 'Critical Fitment Check Before Buying') || null,
          crossReference: cell(tips, r.cells, 'Popular Cross-Reference Series') || null,
        });
      }
      stats.push(statOf(s, 'DATA', schedules.length));
      continue;
    }
    stats.push(statOf(s, 'IGNORED', 0));
  }
  return { dataset: 'FILTERS', records, schedules, sheets: stats, issues };
}

/** "Clean every 50-100 Hrs; Replace at 500-600 Hrs" → the REPLACE interval (500 to 600); otherwise the first hours figure. */
function replaceHours(text: string): { min: number; max: number } | null {
  const after = /replace[^\d]*(.*)$/i.exec(text)?.[1];
  return parseHours(after ?? text);
}

// ------------------------------------------------------------------------------------------------------------- fluids

const C_COLS = ['Sr. No.', 'Tractor Brand', 'Tractor Model(s)', 'Engine Oil Grade', 'Engine Oil Cap. (L)', 'Transmission / Hydraulic Oil Grade', 'Trans. + Hyd. Cap. (L)', 'Steering Oil Grade & Cap. (L)', 'Coolant Type & Cap. (L)', 'Service Interval & Technical Notes'];

export function parseFluids(sheets: Sheet[]): ParseResult<FluidRecord> {
  const issues: Issue[] = [];
  const stats: SheetStat[] = [];
  const records: FluidRecord[] = [];
  const schedules: ScheduleRecord[] = [];
  let main: Sheet | undefined;
  let table: Table | null = null;
  for (const s of sheets) {
    table = findTable(s, C_COLS);
    if (table) {
      main = s;
      break;
    }
  }
  if (!main || !table) {
    issues.push({ sheet: sheets[0]?.name ?? '', row: null, severity: 'ERROR', code: 'UNEXPECTED_LAYOUT', message: `No worksheet has the columns of the oil and coolant chart (${C_COLS.join(', ')}).` });
    return { dataset: 'FLUIDS', records, schedules, sheets: sheets.map((s) => statOf(s, 'IGNORED', 0)), issues };
  }
  const seen = new Set<string>();
  let summaryRow: string[] | null = null;
  for (const r of table.rows) {
    if (!hasData(r.cells)) continue;
    const sr = cell(table, r.cells, 'Sr. No.');
    if (!isNumber(sr)) {
      if (/^summary$/i.test(sr)) summaryRow = r.cells.map(clean);
      continue;
    }
    const brandText = cell(table, r.cells, 'Tractor Brand');
    const brands = brandsOfCell(brandText);
    if (!brands) {
      issues.push({ sheet: main.name, row: r.row, severity: 'ERROR', code: 'UNKNOWN_BRAND', message: `Brand "${brandText}" is not in the brand table (brand-aliases.ts); the row was skipped.` });
      continue;
    }
    const modelsText = cell(table, r.cells, 'Tractor Model(s)');
    const naturalKey = `${normKey(brandText)}|${normKey(modelsText)}`;
    if (seen.has(naturalKey)) {
      issues.push({ sheet: main.name, row: r.row, severity: 'WARNING', code: 'DUPLICATE_ROW', message: `"${modelsText}" of ${brandText} appears twice; the second was skipped.` });
      continue;
    }
    seen.add(naturalKey);
    const notes = cell(table, r.cells, 'Service Interval & Technical Notes') || null;
    const lines: FluidLine[] = [];
    const push = (l: Omit<FluidLine, 'sequence'>): void => void lines.push({ ...l, sequence: lines.length });

    const engineGrade = cell(table, r.cells, 'Engine Oil Grade');
    const engineLitres = parsePrice(cell(table, r.cells, 'Engine Oil Cap. (L)'));
    const engineInterval = notes ? fluidIntervalFromNotes(notes, 'engine') : null;
    if (engineGrade || engineLitres !== null) push({ kind: 'ENGINE_OIL', label: null, gradeText: engineGrade || null, litresMin: engineLitres, litresMax: engineLitres, notApplicable: false, intervalMin: engineInterval?.min ?? null, intervalMax: engineInterval?.max ?? null, rawText: `${engineGrade} | ${cell(table, r.cells, 'Engine Oil Cap. (L)')}` });
    const transGrade = cell(table, r.cells, 'Transmission / Hydraulic Oil Grade');
    const transLitres = parsePrice(cell(table, r.cells, 'Trans. + Hyd. Cap. (L)'));
    const transInterval = notes ? fluidIntervalFromNotes(notes, 'transmission') : null;
    if (transGrade || transLitres !== null) push({ kind: 'TRANSMISSION_HYDRAULIC_OIL', label: null, gradeText: transGrade || null, litresMin: transLitres, litresMax: transLitres, notApplicable: false, intervalMin: transInterval?.min ?? null, intervalMax: transInterval?.max ?? null, rawText: `${transGrade} | ${cell(table, r.cells, 'Trans. + Hyd. Cap. (L)')}` });
    for (const st of parseSteering(cell(table, r.cells, 'Steering Oil Grade & Cap. (L)'))) {
      push({ kind: 'STEERING_OIL', label: st.label, gradeText: st.gradeText || null, litresMin: st.litresMin, litresMax: st.litresMax, notApplicable: false, intervalMin: null, intervalMax: null, rawText: st.rawText });
    }
    const coolantCell = cell(table, r.cells, 'Coolant Type & Cap. (L)');
    if (coolantCell) {
      const c = parseCoolant(coolantCell);
      push({ kind: 'COOLANT', label: null, gradeText: c.gradeText || null, litresMin: c.litresMin, litresMax: c.litresMax, notApplicable: c.notApplicable, intervalMin: null, intervalMax: null, rawText: coolantCell });
    }
    if (lines.length === 0) issues.push({ sheet: main.name, row: r.row, severity: 'WARNING', code: 'NO_FLUIDS', message: 'The row gives no fluid information.' });
    for (const l of lines) {
      if (l.kind !== 'STEERING_OIL' && !l.notApplicable && l.litresMin === null) issues.push({ sheet: main.name, row: r.row, severity: 'WARNING', code: 'NO_CAPACITY', message: `No capacity could be read for ${l.kind.toLowerCase().replace(/_/g, ' ')} ("${l.rawText}").` });
    }
    const { notes: brackets } = takeBrackets(modelsText);
    const fluidTokens = parseModelCell(modelsText, brands);
    tokenIssues(main.name, r.row, fluidTokens, issues);
    records.push({
      sheet: main.name,
      row: r.row,
      brandText,
      brands,
      modelsText,
      modelsQualifier: brackets.length ? [...new Set(brackets)].join('; ') : null,
      tokens: fluidTokens,
      notesText: notes,
      lines,
      naturalKey,
    });
  }
  stats.push(statOf(main, 'DATA', records.length));

  if (summaryRow) {
    const text = summaryRow.join(' | ');
    const groups = /(\d+)\s*Model Groups/i.exec(text)?.[1];
    if (groups && Number(groups) !== records.length) issues.push({ sheet: main.name, row: null, severity: 'WARNING', code: 'TOTAL_MISMATCH', message: `The summary line says ${groups} model groups; ${records.length} were read.` });
    const avg = (kind: FluidLine['kind']): number | null => {
      const xs = records.map((x) => x.lines.find((l) => l.kind === kind)?.litresMin).filter((n): n is number => typeof n === 'number');
      return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
    };
    for (const [kind, name] of [['ENGINE_OIL', 'Avg Engine Oil'], ['TRANSMISSION_HYDRAULIC_OIL', 'Avg Trans./Hyd. Oil']] as const) {
      // The figure sits in the cell after its label ("Avg Engine Oil:" | "7.9 L").
      const at = summaryRow.findIndex((c) => normKey(c) === normKey(name));
      const given = at >= 0 ? /^(\d+(?:\.\d+)?)\s*L$/i.exec(summaryRow[at + 1] ?? '')?.[1] : undefined;
      const mine = avg(kind);
      if (!given) issues.push({ sheet: main.name, row: null, severity: 'WARNING', code: 'SUMMARY_NOT_READ', message: `The summary line has no readable "${name}" figure to check against.` });
      else if (mine !== null && Math.abs(Number(given) - mine) > 0.05) issues.push({ sheet: main.name, row: null, severity: 'WARNING', code: 'TOTAL_MISMATCH', message: `The summary line gives ${name} = ${given} L; the rows average ${mine.toFixed(2)} L.` });
    }
  }

  for (const s of sheets) {
    if (s === main) continue;
    const grades = findTable(s, ['Fluid / Lubricant Type', 'Recommended Grade / Specification', 'Standard Change Interval', 'Important Workshop & Maintenance Rules']);
    if (!grades) {
      stats.push(statOf(s, 'IGNORED', 0));
      continue;
    }
    for (const r of grades.rows) {
      if (!hasData(r.cells)) continue;
      const fluid = cell(grades, r.cells, 'Fluid / Lubricant Type');
      const interval = cell(grades, r.cells, 'Standard Change Interval');
      const task: ScheduleTask | null = /engine oil/i.test(fluid) ? 'ENGINE_OIL_CHANGE' : /utto/i.test(fluid) ? 'HYDRAULIC_OIL' : /gear oil/i.test(fluid) ? 'GEAR_OIL' : /steering/i.test(fluid) ? 'STEERING_OIL' : /coolant/i.test(fluid) ? 'COOLANT' : null;
      if (!task) {
        issues.push({ sheet: s.name, row: r.row, severity: 'WARNING', code: 'UNKNOWN_FLUID', message: `"${fluid}" is not one of the fluid types this importer knows; skipped.` });
        continue;
      }
      const hours = parseHours(interval);
      const years = /(\d+)\s*year/i.exec(interval)?.[1];
      schedules.push({
        sheet: s.name,
        row: r.row,
        task,
        label: fluid,
        gradeText: cell(grades, r.cells, 'Recommended Grade / Specification') || null,
        intervalMin: hours?.min ?? null,
        intervalMax: hours?.max ?? null,
        intervalMonths: years ? Number(years) * 12 : null,
        intervalText: interval || null,
        ruleText: cell(grades, r.cells, 'Important Workshop & Maintenance Rules') || null,
        fitmentCheck: null,
        crossReference: null,
      });
    }
    stats.push(statOf(s, 'DATA', schedules.length));
  }
  return { dataset: 'FLUIDS', records, schedules, sheets: stats, issues };
}

export function parseWorkbook(dataset: Dataset, sheets: Sheet[]): ParseResult<SeriesRecord | FilterRecord | FluidRecord> {
  return dataset === 'BRANDS_MODELS' ? parseBrandsModels(sheets) : dataset === 'FILTERS' ? parseFilters(sheets) : parseFluids(sheets);
}
