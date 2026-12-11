import { BRANDS, brandInfo, type BrandInfo } from './brand-aliases.js';

/**
 * Pure text parsers for the spreadsheet cells. The rule for all of them: split only where the cell's own punctuation says
 * so, never guess a meaning, and keep the original text next to whatever is parsed so nothing is lost.
 */

export const clean = (s: string | undefined | null): string => (s ?? '').replace(/\s+/g, ' ').trim();

/** A comparison key: lower case words, punctuation ignored ("DI-i" and "DI i" are the same word). */
export const normKey = (s: string): string => clean(s).toLowerCase().replace(/[^a-z0-9+]+/g, ' ').trim();

/** Splits on `sep` only where it is not inside brackets. */
export function splitTop(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && text.startsWith(sep, i)) {
      out.push(text.slice(start, i));
      i += sep.length - 1;
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out.map(clean).filter((s) => s !== '');
}

/** Text without its bracketed parts, and those parts (without the brackets). */
export function takeBrackets(text: string): { text: string; notes: string[] } {
  const notes: string[] = [];
  const bare = text.replace(/\(([^()]*)\)/g, (_m, inner: string) => {
    const n = clean(inner);
    if (n) notes.push(n);
    return ' ';
  });
  return { text: clean(bare), notes };
}

const hasDigit = (s: string): boolean => /\d/.test(s);

// ---------------------------------------------------------------------------------------------------------- series cells

export function parseHpRange(cell: string): { min: number | null; max: number | null } {
  const m = /(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*HP/i.exec(cell);
  if (m) return { min: Number(m[1]), max: Number(m[2]) };
  const one = /(\d+(?:\.\d+)?)\s*HP/i.exec(cell);
  return one ? { min: Number(one[1]), max: Number(one[1]) } : { min: null, max: null };
}

export function parseDriveTypes(cell: string): { offers2wd: boolean; offers4wd: boolean } {
  return { offers2wd: /\b2\s*WD\b/i.test(cell), offers4wd: /\b4\s*WD\b/i.test(cell) };
}

// ---------------------------------------------------------------------------------------------------------- model cells

export interface ModelToken {
  /** The piece of the cell this came from, as written. */
  raw: string;
  /** The model (or group) name we would store: brand prefix removed, shorthand completed. */
  name: string;
  /** Text in brackets beside it ("Mini", "Trem-IV CRDI"). */
  note: string | null;
  /** The brand it belongs to (canonical), when the cell settles that; null means "any of the row's brands". */
  brand: string | null;
  /** True when `name` was completed from shorthand ("655 DI" after "Arjun Novo 605 DI-i", "415" after "Yuvo 275"). */
  derived: boolean;
  /** MODEL: one model. GROUP: a family or series word ("Novo", "5000 Series"). BRAND: a brand name alone ("Mahindra"). */
  kind: 'MODEL' | 'GROUP' | 'BRAND';
  /** Words after a slash that the source does not explain ("575 DI / Jivo"): left out of the name, kept here, reported. */
  ambiguous: string | null;
}

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const startsWithWord = (text: string, word: string): boolean => new RegExp(`^${esc(word)}(?![A-Za-z0-9])`, 'i').test(text);
const GROUP_STOP_WORDS = new Set(['all', 'model', 'models', 'series', 'tractor', 'tractors', 'range']);

/** The brand a lone word names ("Massey" → Massey Ferguson), or undefined. */
export function brandOfWord(word: string): BrandInfo | undefined {
  const w = normKey(word);
  return BRANDS.find((b) => [b.canonical, ...b.shortNames].some((n) => normKey(n) === w));
}

/** Drops a leading brand word ("Captain 120 DI" → "120 DI") but only when what is left is still a model (it has a digit). */
export function stripBrandPrefix(name: string, brands: BrandInfo[]): string {
  const candidates = brands.flatMap((b) => [b.canonical, ...b.shortNames]).sort((a, b) => b.length - a.length);
  for (const c of candidates) {
    const m = new RegExp(`^${esc(c)}\\s+(.+)$`, 'i').exec(name);
    if (m && hasDigit(m[1]!)) return clean(m[1]);
  }
  return clean(name);
}

/** Splits at " / " only where a brand's name follows ("Preet 3549 / Indo Farm 3048") and never inside brackets. */
function splitBeforeBrand(text: string, infos: BrandInfo[]): string[] {
  const names = infos.flatMap((b) => b.shortNames);
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && text.startsWith(' / ', i) && names.some((n) => startsWithWord(text.slice(i + 3), n))) {
      out.push(text.slice(start, i));
      start = i + 3;
      i += 2;
    }
  }
  out.push(text.slice(start));
  return out.map(clean).filter(Boolean);
}

/**
 * "Arjun Novo 605 DI-i / 655 DI / 755 DI" → three names sharing "Arjun Novo"; "Tiger 50/55" → "Tiger 50", "Tiger 55".
 * A part after a slash that does not start with a digit and follows a model ("575 DI / Jivo") is NOT guessed at: it is
 * returned as `extra`. When the first part has no model number ("DI / Sikander / Tiger") every part stands alone.
 */
function expandSlash(text: string): { names: { name: string; derived: boolean }[]; extra: string | null } {
  const parts = text.split(/\s+\/\s+|(?<=\d)\/(?=\d)/).map(clean).filter(Boolean);
  if (parts.length < 2) return { names: [{ name: text, derived: false }], extra: null };
  const words = parts[0]!.split(' ');
  const firstDigit = words.findIndex((w) => /^\d/.test(w));
  if (firstDigit < 0) return { names: parts.map((name) => ({ name, derived: false })), extra: null };
  const prefix = words.slice(0, firstDigit).join(' ');
  const names = [{ name: parts[0]!, derived: false }];
  const extras: string[] = [];
  for (const part of parts.slice(1)) {
    if (/^\d/.test(part)) names.push({ name: prefix ? `${prefix} ${part}` : part, derived: prefix !== '' });
    else extras.push(part);
  }
  return { names, extra: extras.length ? extras.join(' / ') : null };
}

/** The words in front of the first word that starts with a digit ("Yuvo 275" → "Yuvo"), or ''. */
function alphaPrefix(name: string): string {
  const words = name.split(' ');
  const i = words.findIndex((w) => /^\d/.test(w));
  return i > 0 ? words.slice(0, i).join(' ') : '';
}

function kindOf(name: string): { kind: ModelToken['kind']; name: string } {
  if (brandOfWord(name)) return { kind: 'BRAND', name };
  if (/\d/.test(name) && !/\bseries\b/i.test(name)) return { kind: 'MODEL', name };
  return { kind: 'GROUP', name: name.split(' ').filter((w) => !GROUP_STOP_WORDS.has(w.toLowerCase())).join(' ') };
}

/**
 * The models named in a cell. `candidates` are the brands the row's brand cell means. With one, every model is that brand's.
 * With several, a model belongs to the brand whose name it starts with, or (when the cell switches brands with " / <brand>" and
 * exactly one model of a segment names a brand) to that segment's brand; any other model gets brand null and is looked up
 * under each candidate brand.
 * Shorthand is completed only by the two rules below and every completed name is marked `derived`:
 *   - slash groups ("605 DI-i / 655 DI"), see expandSlash;
 *   - a comma list that names a prefix once ("Yuvo 275, 415, 475") when no later item repeats that prefix.
 */
export function parseModelCell(cell: string, candidates: string[]): ModelToken[] {
  const infos = candidates.map((c) => brandInfo(c)).filter((b): b is BrandInfo => Boolean(b));
  const segments = infos.length > 1 ? splitBeforeBrand(clean(cell), infos) : [clean(cell)];
  const out: ModelToken[] = [];
  for (const segment of segments) {
    const pieces = splitTop(segment, ',')
      .map((piece) => {
        const { text, notes } = takeBrackets(piece);
        const own = infos.length > 1 ? infos.find((b) => b.shortNames.some((s) => startsWithWord(text, s))) : undefined;
        return { piece, notes, own, bare: stripBrandPrefix(text, own ? [own] : infos.length ? infos : BRANDS) };
      })
      .filter((p) => p.bare !== '');
    const ownCount = pieces.filter((p) => p.own).length;
    // A brand written once at the start of a segment covers the whole segment only when the cell visibly switches brands
    // ("Preet 3549, 4549 / Indo Farm 3048"); in a single segment ("FT 45, Euro 42") a model without a brand stays open.
    const segmentBrand = segments.length > 1 && ownCount === 1 ? (pieces[0]?.own ?? null) : null;
    const prefix = pieces[0] ? alphaPrefix(pieces[0].bare) : '';
    const repeated = prefix !== '' && pieces.slice(1).some((p) => startsWithWord(p.bare, prefix));
    pieces.forEach((p, index) => {
      const carried = prefix !== '' && !repeated && index > 0 && /^\d/.test(p.bare);
      const { names, extra } = expandSlash(carried ? `${prefix} ${p.bare}` : p.bare);
      for (const n of names) {
        const k = kindOf(n.name);
        if (k.name === '') continue;
        const brand = k.kind === 'BRAND' ? brandOfWord(k.name)!.canonical : infos.length === 1 ? infos[0]!.canonical : (p.own?.canonical ?? segmentBrand?.canonical ?? null);
        out.push({ raw: p.piece, name: k.name, note: p.notes.length ? p.notes.join('; ') : null, brand, derived: carried || n.derived, kind: k.kind, ambiguous: extra });
      }
    });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------------ part references

/** Aftermarket and maker names that may start a reference, longest first. */
const REFERENCE_BRANDS = ['Allied Filtration', 'Millard VST', 'Uno Minda', 'Fleetguard', 'Akimoto', 'Autolek', 'Autocool', 'Elofic', 'Frolic', 'Satyam', 'Bhalla', 'Globel', 'Bosch', 'Dale', 'Mahindra', 'Eicher', 'Kubota', 'Escorts', 'TAFE'];

export interface ParsedReference {
  brand: string | null;
  partNumber: string | null;
  description: string | null;
  priceHint: number | null;
  note: string | null;
  inSet: boolean;
  rawText: string;
}

const digitsIn = (s: string): number => (s.match(/\d/g) ?? []).length;
const isMeasure = (w: string): boolean => /^\d+(?:\.\d+)?\s?(?:mm|cm|l|ltr|pc|pcs)$/i.test(w);
const isCode = (w: string): boolean => !isMeasure(w) && /^[A-Za-z0-9][A-Za-z0-9.\-+/]*$/.test(w) && (digitsIn(w) >= 3 || (digitsIn(w) >= 1 && w.length >= 6));

/** "FR-50157 N" → part "FR-50157 N"; "F002H249314AR Kit" → part + description; "3-Pc Kit" → description only. */
export function splitCode(rest: string): { part: string | null; desc: string | null } {
  const words = rest.split(' ').filter(Boolean);
  if (words.length === 0) return { part: null, desc: null };
  if (/^genuine$/i.test(words[0]!) && words[1] && isCode(words[1])) return { part: words[1], desc: words.length > 2 ? `Genuine ${words.slice(2).join(' ')}` : 'Genuine' };
  if (isCode(words[0]!)) {
    let part = words[0]!;
    let tail = words.slice(1).join(' ');
    if (tail && tail.length <= 2 && /^[A-Za-z0-9]+$/.test(tail)) {
      part += ` ${tail}`;
      tail = '';
    }
    return { part, desc: tail || null };
  }
  if (words.length === 2 && /^[A-Za-z]{2,5}$/.test(words[0]!) && /^\d{2,}[\w-]*$/.test(words[1]!)) return { part: rest, desc: null };
  return { part: null, desc: rest };
}

/**
 * The part numbers in one price-list cell. Pieces are separated by " / " (alternatives) or " + " (used together); a "+"
 * inside a code ("F002H27404+407") is part of the code. `withBrands` is false for the OEM column, whose numbers have no brand.
 * A piece that names no brand takes the previous piece's brand only when it is plainly the same kind of thing: a bare part
 * code ("Dale D301514 / D301524") or a count ("Satyam 3-Pc Kit / 4-Pc Major Kit"), or it follows a " + ". Anything else
 * ("Standard CAV 296", "DTF-608") keeps no brand: the sheet does not say whose it is.
 */
export function parseReferences(cell: string, withBrands: boolean): ParsedReference[] {
  const text = clean(cell);
  if (text === '' || /^[-–—]$/.test(text)) return [];
  const out: ParsedReference[] = [];
  let lastBrand: string | null = null;
  for (const alt of splitTop(text, ' / ')) {
    splitTop(alt, ' + ').forEach((piece, i) => {
      const { text: body, notes } = takeBrackets(piece);
      const price = /₹\s*([\d,]+(?:\.\d+)?)/.exec(piece)?.[1];
      const note = notes.map((n) => clean(n.replace(/₹\s*[\d,]+(?:\.\d+)?/g, ''))).filter(Boolean).join('; ') || null;
      let rest = body;
      let brand: string | null = null;
      if (withBrands) {
        const known = REFERENCE_BRANDS.find((b) => new RegExp(`^${b}(?:\\s|$)`, 'i').test(rest));
        if (known) {
          brand = known;
          lastBrand = known;
          rest = clean(rest.slice(known.length));
        } else if (!/^DTF\b/i.test(rest) && (i > 0 || /^\d/.test(rest) || isCode(rest.split(' ')[0]!))) {
          brand = lastBrand;
        }
      }
      const { part, desc } = splitCode(rest);
      out.push({
        brand,
        partNumber: part,
        description: desc ?? (part ? null : rest || 'Brand listed without a part number'),
        priceHint: price ? Number(price.replace(/,/g, '')) : null,
        note,
        inSet: i > 0,
        rawText: piece,
      });
    });
  }
  return out;
}

export function parsePrice(cell: string): number | null {
  const m = /(\d[\d,]*(?:\.\d+)?)/.exec(cell);
  return m ? Number(m[1]!.replace(/,/g, '')) : null;
}

/** "Change every 250-300 hrs" → 250 to 300; "600 hrs replacement interval" → 600 to 600. The first hours figure in the text. */
export function parseHours(text: string): { min: number; max: number } | null {
  // "1,000" is one thousand: drop the separator first, or "800 – 1,000 Hours" would read as 800 to 0.
  const m = /(\d{2,5})(?:\s*[-–]\s*(\d{2,5}))?\s*-?\s*(?:hrs?|hours?)\b/i.exec(text.replace(/(\d),(?=\d{3}\b)/g, '$1'));
  if (!m) return null;
  const a = Number(m[1]);
  const b = m[2] ? Number(m[2]) : a;
  return { min: Math.min(a, b), max: Math.max(a, b) };
}

/** The kind of filter a row is about; any row that names several things ("Oil + Fuel", "Engine Oil & Hydraulic", "Major Service") is a kit. */
export function filterCategoryOf(category: string): 'ENGINE_OIL' | 'FUEL' | 'HYDRAULIC' | 'AIR' | 'KIT' {
  const c = category.toLowerCase();
  if (/[+&]/.test(c) || c.includes('major service')) return 'KIT';
  if (c.includes('engine oil')) return 'ENGINE_OIL';
  if (c.includes('fuel')) return 'FUEL';
  if (c.includes('hydraulic') || c.includes('transmission')) return 'HYDRAULIC';
  if (c.includes('air')) return 'AIR';
  return 'KIT';
}

// ------------------------------------------------------------------------------------------------------------- fluids

const LITRES_RE = /\((\d+(?:\.\d+)?)(?:\s*[-–]\s*(\d+(?:\.\d+)?))?\s*L\)/i;

export function parseLitres(text: string): { min: number | null; max: number | null; rest: string } {
  const m = LITRES_RE.exec(text);
  if (!m) return { min: null, max: null, rest: clean(text) };
  const a = Number(m[1]);
  const b = m[2] ? Number(m[2]) : a;
  return { min: Math.min(a, b), max: Math.max(a, b), rest: clean(text.replace(LITRES_RE, ' ')) };
}

export interface ParsedSteering {
  label: string | null;
  gradeText: string;
  litresMin: number | null;
  litresMax: number | null;
  rawText: string;
}

/** "Manual: EP-90 (0.6 L) / Power: ATF (1.8 L)" → two lines; "Power Steering: ATF / UTTO (1.5 - 2.0 L)" → one. */
export function parseSteering(cell: string): ParsedSteering[] {
  const text = clean(cell);
  if (!text) return [];
  const pieces = text.split(/\s\/\s(?=(?:Manual|Power)\b[^/:]*:)/i).map(clean);
  return pieces.map((piece) => {
    const lab = /^(Manual|Power)(?:\s+Steering)?\s*:\s*(.*)$/i.exec(piece);
    const { min, max, rest } = parseLitres(lab ? lab[2]! : piece);
    return { label: lab ? lab[1]!.charAt(0).toUpperCase() + lab[1]!.slice(1).toLowerCase() : null, gradeText: rest, litresMin: min, litresMax: max, rawText: piece };
  });
}

export function parseCoolant(cell: string): { gradeText: string; litresMin: number | null; litresMax: number | null; notApplicable: boolean } {
  const { min, max, rest } = parseLitres(cell);
  const none = min === null && /air[- ]cooled|no coolant/i.test(cell);
  return { gradeText: rest, litresMin: min, litresMax: max, notApplicable: none };
}

/** An interval the notes state for a fluid by name ("Engine oil 250-300 hrs", "Transmission/Hyd 600-800 hrs"). Anything vaguer is left in the notes. */
export function fluidIntervalFromNotes(notes: string, fluid: 'engine' | 'transmission'): { min: number; max: number } | null {
  const re = fluid === 'engine' ? /engine oil(?:\s+change)?\s+(\d{2,4})(?:\s*[-–]\s*(\d{2,4}))?\s*hrs?\b/i : /\btrans(?:mission)?(?:\s*\/\s*hyd)?\.?\s+(\d{2,4})(?:\s*[-–]\s*(\d{2,4}))?\s*hrs?\b/i;
  const m = re.exec(notes);
  if (!m) return null;
  const a = Number(m[1]);
  const b = m[2] ? Number(m[2]) : a;
  return { min: Math.min(a, b), max: Math.max(a, b) };
}
