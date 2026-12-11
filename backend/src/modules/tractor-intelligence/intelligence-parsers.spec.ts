import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { brandsOfCell } from './brand-aliases.js';
import { detectDataset, parseBrandsModels, parseFilters, parseFluids } from './dataset-parsers.js';
import { ModelMatcher, type CatalogueModel } from './model-matcher.js';
import { filterCategoryOf, parseCoolant, parseHours, parseHpRange, parseModelCell, parseReferences, parseSteering, splitTop, takeBrackets } from './text-parsers.js';
import { readXlsx, XlsxError, type Sheet } from './xlsx-reader.js';

const dir = fileURLToPath(new URL('../../../../database/seeds/data/tractor-intelligence/', import.meta.url));
const load = (file: string): Sheet[] => readXlsx(new Uint8Array(readFileSync(dir + file)));
const BRANDS_FILE = 'Indian_Tractor_Brands_And_Models_List.xlsx';
const FILTERS_FILE = 'Indian_Tractor_Filter_Interchange_Price_List-v3.xlsx';
const FLUIDS_FILE = 'Indian_Tractor_Oil_Coolant_Capacity_Chart.xlsx';

const names = (cell: string, brands: string[]): string[] => parseModelCell(cell, brands).map((t) => t.name);

describe('xlsx reader', () => {
  it('reads every worksheet of the three supplied files', () => {
    expect(load(BRANDS_FILE).map((s) => s.name)).toEqual(['Indian Tractor Brands & Models', 'Brand Summary']);
    expect(load(FILTERS_FILE).map((s) => s.name)).toEqual(['Master Filter Interchange', 'Brand Summary', expect.any(String)]);
    expect(load(FLUIDS_FILE).map((s) => s.name)).toEqual(['Oil & Coolant Capacity List', 'Oil Grades & Schedule']);
  });

  it('refuses a file that is not a workbook', () => {
    expect(() => readXlsx(new TextEncoder().encode('this is not a zip file'))).toThrow(XlsxError);
  });

  it('refuses a file over the size limit before opening it', () => {
    expect(() => readXlsx(new Uint8Array(6 * 1024 * 1024))).toThrow(XlsxError);
  });
});

describe('text parsers', () => {
  it('splits only outside brackets', () => {
    expect(splitTop('A (x, y), B', ',')).toEqual(['A (x, y)', 'B']);
    expect(takeBrackets('575 DI (Dry Air Type)')).toEqual({ text: '575 DI', notes: ['Dry Air Type'] });
  });

  it('reads horsepower ranges and hours, including thousands separators', () => {
    expect(parseHpRange('20 - 36 HP')).toEqual({ min: 20, max: 36 });
    expect(parseHours('Every 250 – 300 Hours (500 Hrs for CI-4/CK-4)')).toEqual({ min: 250, max: 300 });
    expect(parseHours('Every 800 – 1,000 Hours')).toEqual({ min: 800, max: 1000 });
    expect(parseHours('Every 1,000 Hours or 1 Year')).toEqual({ min: 1000, max: 1000 });
    expect(parseHours('Annual check')).toBeNull();
  });

  it('completes a slash group from its first name, and says so', () => {
    const tokens = parseModelCell('Arjun Novo 605 DI-i / 655 DI / 755 DI', ['Mahindra']);
    expect(tokens.map((t) => [t.name, t.derived])).toEqual([['Arjun Novo 605 DI-i', false], ['Arjun Novo 655 DI', true], ['Arjun Novo 755 DI', true]]);
    expect(names('Tiger 50/55', ['Sonalika'])).toEqual(['Tiger 50', 'Tiger 55']);
  });

  it('does not guess what words after a slash mean', () => {
    const [t] = parseModelCell('Yuvo 275, 575 DI / Jivo', ['Mahindra']);
    expect(t!.name).toBe('Yuvo 275');
    const jivo = parseModelCell('575 DI / Jivo', ['Mahindra'])[0]!;
    expect(jivo.name).toBe('575 DI');
    expect(jivo.ambiguous).toBe('Jivo');
  });

  it('carries a prefix named once through a comma list, unless a later item repeats it', () => {
    expect(names('Yuvo 275, 415, 475, 575 DI', ['Mahindra'])).toEqual(['Yuvo 275', 'Yuvo 415', 'Yuvo 475', 'Yuvo 575 DI']);
    expect(names('MT 171 DI, MT 180D, 929 DI', ['VST Shakti'])).toEqual(['MT 171 DI', 'MT 180D', '929 DI']);
  });

  it('gives each model of a multi-brand cell to the brand it names, and leaves the rest open', () => {
    const tokens = parseModelCell('Preet 3549, 4549, 6049 / Indo Farm 3048', ['Preet', 'Indo Farm']);
    expect(tokens.map((t) => [t.name, t.brand])).toEqual([['3549', 'Preet'], ['4549', 'Preet'], ['6049', 'Preet'], ['3048', 'Indo Farm']]);
    const mixed = parseModelCell('FT 45, FT 60, Euro 42, Euro 50', ['Farmtrac', 'Powertrac']);
    expect(mixed.map((t) => [t.name, t.brand])).toEqual([['45', 'Farmtrac'], ['60', 'Farmtrac'], ['Euro 42', null], ['Euro 50', null]]);
  });

  it('keeps group words and bare brand names apart from models', () => {
    expect(parseModelCell('All DI / Sikander / Tiger Models', ['Sonalika']).map((t) => [t.name, t.kind])).toEqual([['DI', 'GROUP'], ['Sikander', 'GROUP'], ['Tiger', 'GROUP']]);
    expect(parseModelCell('Mahindra, Swaraj, Massey', []).map((t) => [t.brand, t.kind])).toEqual([['Mahindra', 'BRAND'], ['Swaraj', 'BRAND'], ['Massey Ferguson', 'BRAND']]);
  });

  it('parses part references: brands, set pieces, prices, and no invented brand', () => {
    const refs = parseReferences('Uno Minda DFK6005 + OF5011EL / Bosch F002H27404+407', true);
    expect(refs.map((r) => [r.brand, r.partNumber, r.inSet])).toEqual([['Uno Minda', 'DFK6005', false], ['Uno Minda', 'OF5011EL', true], ['Bosch', 'F002H27404+407', false]]);
    const dale = parseReferences('Dale D301514 (Paper ₹90) / D301524 (Spin ₹180)', true);
    expect(dale.map((r) => [r.brand, r.partNumber, r.priceHint, r.note])).toEqual([['Dale', 'D301514', 90, 'Paper'], ['Dale', 'D301524', 180, 'Spin']]);
    // "Standard" and "DTF-608" are not the previous brand's: the sheet does not say whose they are.
    expect(parseReferences('Elofic EF-501 / Standard CAV 296', true)[1]!.brand).toBeNull();
    expect(parseReferences('Dale D301808 / DTF-608', true)[1]).toMatchObject({ brand: null, partNumber: 'DTF-608' });
    // A size is not a part number.
    expect(parseReferences('Satyam 175mm (₹410)', true)[0]).toMatchObject({ partNumber: null, description: '175mm', priceHint: 410 });
    expect(parseReferences('Eicher Genuine 93111295 (₹108)', true)[0]).toMatchObject({ partNumber: '93111295', description: 'Genuine' });
    expect(parseReferences('-', true)).toEqual([]);
  });

  it('parses fluid cells', () => {
    expect(parseSteering('Manual: EP-90 (0.6 L) / Power: ATF (1.8 L)').map((s) => [s.label, s.gradeText, s.litresMin])).toEqual([['Manual', 'EP-90', 0.6], ['Power', 'ATF', 1.8]]);
    expect(parseSteering('Power Steering: ATF / UTTO (1.5 - 2.0 L)')[0]).toMatchObject({ litresMin: 1.5, litresMax: 2 });
    expect(parseSteering('Common / Integrated with Hy-Gard')[0]).toMatchObject({ litresMin: null });
    expect(parseCoolant('Air-Cooled (No Coolant)')).toMatchObject({ notApplicable: true, litresMin: null });
    expect(parseCoolant('Premix Coolant (11.5 L)')).toMatchObject({ litresMin: 11.5, notApplicable: false });
  });

  it('puts every filter row into one of the five kinds, and anything that names several things into a kit', () => {
    expect(filterCategoryOf('Engine Oil Filter')).toBe('ENGINE_OIL');
    expect(filterCategoryOf('Fuel / Diesel Filter')).toBe('FUEL');
    expect(filterCategoryOf('Hydraulic / Transmission Filter')).toBe('HYDRAULIC');
    expect(filterCategoryOf('Air Filter')).toBe('AIR');
    expect(filterCategoryOf('Oil + Fuel Filter Kit')).toBe('KIT');
    expect(filterCategoryOf('Major Service Kit')).toBe('KIT');
  });

  it('knows the brand cells of the workbooks and nothing else', () => {
    expect(brandsOfCell('Preet / Kartar')).toEqual(['Preet', 'Kartar']);
    expect(brandsOfCell('Universal (0.5L Diesel)')).toEqual([]);
    expect(brandsOfCell('Some New Brand')).toBeNull();
  });
});

describe('brands and models workbook', () => {
  const result = parseBrandsModels(load(BRANDS_FILE));

  it('reads all 30 series rows and the brand summary sheet', () => {
    expect(result.records).toHaveLength(30);
    expect(result.sheets.map((s) => [s.sheet, s.role])).toEqual([['Indian Tractor Brands & Models', 'DATA'], ['Brand Summary', 'CROSS_CHECK']]);
  });

  it('agrees with its own summary: no mismatch, no unknown brand, no skipped row', () => {
    const bad = result.issues.filter((i) => i.severity !== 'INFO');
    expect(bad).toEqual([]);
  });

  it('splits one two-brand row into two brands with their own models', () => {
    const row = result.records.find((r) => r.brandText === 'Preet / Kartar')!;
    expect(row.brands.map((b) => [b.brand, b.models.length])).toEqual([['Preet', 6], ['Kartar', 5]]);
  });

  it('keeps drive types and horsepower as the source gives them', () => {
    const jd = result.records.find((r) => r.seriesName === '3000 Series (Compact)')!;
    expect([jd.offers2wd, jd.offers4wd, jd.hpMin, jd.hpMax]).toEqual([false, true, 28, 36]);
  });

  it('reads 195 model names (the sheet\'s "140+" is only a rough figure)', () => {
    const count = result.records.reduce((n, r) => n + r.brands.reduce((m, b) => m + b.models.length, 0), 0);
    expect(count).toBe(195);
    expect(result.issues.some((i) => i.code === 'MODEL_TOTAL_DIFFERS')).toBe(true);
  });
});

describe('filter interchange workbook', () => {
  const result = parseFilters(load(FILTERS_FILE));

  it('reads the 45 filter and kit rows and the four maintenance tips', () => {
    expect(result.records).toHaveLength(45);
    expect(result.schedules.map((s) => [s.task, s.intervalMin, s.intervalMax])).toEqual([['OIL_FILTER', 250, 300], ['FUEL_FILTER', 250, 500], ['HYDRAULIC_FILTER', 500, 600], ['AIR_FILTER', 500, 600]]);
    expect(result.sheets.map((s) => s.role)).toEqual(['DATA', 'CROSS_CHECK', 'DATA']);
  });

  it('agrees with its brand summary and its own total (counts, price range, average)', () => {
    expect(result.issues.filter((i) => i.code === 'SUMMARY_MISMATCH' || i.code === 'TOTAL_MISMATCH')).toEqual([]);
  });

  it('keeps the original cells and the parsed part numbers side by side', () => {
    const first = result.records[0]!;
    expect(first.oemText).toBe('005557147R91 / 6008544B91');
    expect(first.references.filter((r) => r.kind === 'OEM').map((r) => r.partNumber)).toEqual(['005557147R91', '6008544B91']);
    expect(first.references.find((r) => r.brand === 'Uno Minda')!.partNumber).toBe('OF5025SP');
    expect(first.approxPrice).toBe(204);
    expect(first.category).toBe('ENGINE_OIL');
    expect([first.intervalMin, first.intervalMax]).toEqual([250, 300]);
  });

  it('flags the OEM number that looks like a label, and does not invent prices', () => {
    expect(result.issues.find((i) => i.code === 'PART_NUMBER_LOOKS_LIKE_LABEL')?.message).toContain('006000455F1-KIT');
    expect(result.records.every((r) => r.approxPrice !== null)).toBe(true);
  });

  it('has a part number or a description for every reference, so the database rule holds', () => {
    for (const r of result.records) for (const ref of r.references) expect(ref.partNumber !== null || ref.description !== null).toBe(true);
  });
});

describe('oil and coolant workbook', () => {
  const result = parseFluids(load(FLUIDS_FILE));

  it('reads the 20 model groups and the five schedule rows', () => {
    expect(result.records).toHaveLength(20);
    expect(result.schedules.map((s) => [s.task, s.intervalMin, s.intervalMax, s.intervalMonths])).toEqual([
      ['ENGINE_OIL_CHANGE', 250, 300, null],
      ['HYDRAULIC_OIL', 600, 800, 12],
      ['GEAR_OIL', 800, 1000, null],
      ['STEERING_OIL', 600, 800, null],
      ['COOLANT', 1000, 1000, 12],
    ]);
  });

  it('matches the workbook\'s own averages (7.9 L engine oil, 37.7 L transmission) and reads them', () => {
    expect(result.issues.filter((i) => i.code === 'TOTAL_MISMATCH' || i.code === 'SUMMARY_NOT_READ')).toEqual([]);
  });

  it('reads manual and power steering as two lines, an air-cooled engine as "no coolant", and a blank as blank', () => {
    const swaraj = result.records.find((r) => r.modelsText.startsWith('735 FE'))!;
    expect(swaraj.lines.filter((l) => l.kind === 'STEERING_OIL').map((l) => [l.label, l.litresMin])).toEqual([['Manual', 0.5], ['Power', 1.8]]);
    const eicher = result.records.find((r) => r.modelsText.startsWith('241, 242'))!;
    expect(eicher.lines.find((l) => l.kind === 'COOLANT')).toMatchObject({ notApplicable: true, litresMin: null });
    const deere = result.records.find((r) => r.brandText === 'John Deere')!;
    expect(deere.lines.find((l) => l.kind === 'STEERING_OIL')).toMatchObject({ litresMin: null, litresMax: null });
  });

  it('takes a per-fluid interval only where the notes state one for that fluid', () => {
    const mahindra = result.records[0]!;
    const engine = mahindra.lines.find((l) => l.kind === 'ENGINE_OIL')!;
    expect([engine.intervalMin, engine.intervalMax]).toEqual([250, 300]);
    expect(mahindra.lines.find((l) => l.kind === 'COOLANT')!.intervalMin).toBeNull();
  });
});

describe('layout checks', () => {
  it('recognises each workbook by its columns, not its file name', () => {
    expect(detectDataset(load(BRANDS_FILE))).toBe('BRANDS_MODELS');
    expect(detectDataset(load(FILTERS_FILE))).toBe('FILTERS');
    expect(detectDataset(load(FLUIDS_FILE))).toBe('FLUIDS');
    expect(detectDataset([{ name: 'Sheet1', rows: [{ row: 1, cells: ['a', 'b'] }] }])).toBeNull();
  });

  it('refuses a workbook whose columns moved, instead of misreading it', () => {
    const sheets = load(FILTERS_FILE);
    const broken = sheets.map((s, i) => (i === 0 ? { ...s, rows: s.rows.map((r) => ({ ...r, cells: r.cells.map((c) => (c === 'Filter Category' ? 'Kind' : c)) })) } : s));
    const result = parseFilters(broken);
    expect(result.records).toEqual([]);
    expect(result.issues[0]).toMatchObject({ severity: 'ERROR', code: 'UNEXPECTED_LAYOUT' });
  });

  it('notices when the brand summary no longer agrees with the data', () => {
    const sheets = load(FILTERS_FILE);
    const tampered = sheets.map((s) => (s.name === 'Brand Summary' ? { ...s, rows: s.rows.map((r) => ({ ...r, cells: r.cells.map((c) => (c === 'Mahindra' ? c : c === '10' ? '11' : c)) })) } : s));
    expect(parseFilters(tampered).issues.some((i) => i.code === 'SUMMARY_MISMATCH')).toBe(true);
  });

  it('skips a row with a brand it does not know and says so', () => {
    const sheets = load(FLUIDS_FILE);
    const changed = sheets.map((s, i) => (i === 0 ? { ...s, rows: s.rows.map((r) => ({ ...r, cells: r.cells.map((c) => (c === 'Kubota' ? 'Totally New Make' : c)) })) } : s));
    const result = parseFluids(changed);
    expect(result.records).toHaveLength(19);
    expect(result.issues.find((i) => i.code === 'UNKNOWN_BRAND')?.message).toContain('Totally New Make');
  });
});

describe('model matcher', () => {
  const brands = [{ id: 'b-mah', name: 'Mahindra' }, { id: 'b-son', name: 'Sonalika' }, { id: 'b-jd', name: 'John Deere' }, { id: 'b-fp', name: 'Farmtrac' }, { id: 'b-pt', name: 'Powertrac' }];
  const model = (id: string, brandId: string, name: string, seriesName: string | null = null): CatalogueModel => ({ id, brandId, brandName: brands.find((b) => b.id === brandId)!.name, name, seriesName });
  const models = [
    model('m575', 'b-mah', '575 DI'),
    model('m575xp', 'b-mah', '575 DI XP Plus', 'XP Plus / SP Plus'),
    model('myuvo', 'b-mah', 'Yuvo Tech+ 415', 'Yuvo Tech+ Series'),
    model('mnovo', 'b-mah', 'Arjun Novo 605 DI-i', 'Arjun / Novo / OJA'),
    model('s35', 'b-son', 'DI 35', 'DI / Mileage Master'),
    model('s750', 'b-son', 'DI 750 III', 'DI / Mileage Master'),
    model('stiger', 'b-son', 'Tiger DI 50', 'Sikander / Tiger Series'),
    model('jd', 'b-jd', '5036 D', '5000 D & E Series'),
    model('pt', 'b-pt', 'Euro 42 Plus', '400 / Euro / ALT Series'),
    model('fp', 'b-fp', '45 Smart', 'Classic / Executive / Ultramaxx'),
  ];
  const matcher = new ModelMatcher(brands, models);
  const run = (cell: string, row: string[]) => parseModelCell(cell, row).flatMap((t) => matcher.match(t, row));

  it('ties "575 DI" exactly to the model of that name and only as a family to the longer name', () => {
    const got = run('575 DI', ['Mahindra']);
    expect(got.map((m) => [m.modelId, m.tier])).toEqual([['m575', 'EXACT'], ['m575xp', 'FAMILY']]);
  });

  it('ignores spaces and case, so "5036D" is "5036 D"', () => {
    expect(run('5036D', ['John Deere']).map((m) => [m.modelId, m.tier])).toEqual([['jd', 'EXACT']]);
  });

  it('never gives a name completed from shorthand better than FAMILY', () => {
    const got = run('Yuvo 275, 415', ['Mahindra']);
    expect(got.find((m) => m.modelId === 'myuvo')?.tier).toBe('FAMILY');
    expect(got.find((m) => m.token === 'Yuvo 275')?.tier).toBe('UNMATCHED');
  });

  it('matches a group word to the models whose name or series contains it', () => {
    const got = run('Tiger', ['Sonalika']);
    expect(got.every((m) => m.tier === 'GROUP')).toBe(true);
    expect(got.map((m) => m.modelId)).toEqual(['stiger']);
    expect(run('DI', ['Sonalika']).map((m) => m.modelId).sort()).toEqual(['s35', 's750', 'stiger']);
  });

  it('looks a model with no brand of its own up under each brand of the row', () => {
    const got = run('FT 45, Euro 42', ['Farmtrac', 'Powertrac']);
    expect(got.map((m) => [m.token, m.modelId, m.tier])).toEqual([['45', 'fp', 'FAMILY'], ['Euro 42', 'pt', 'FAMILY']]);
  });

  it('keeps a model that is not in the catalogue as UNMATCHED, never matched by looks', () => {
    const got = run('B275', ['Mahindra']);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ tier: 'UNMATCHED', modelId: null, brandId: 'b-mah' });
    // 275 is not "575", and a bare number matches only the start of a name.
    expect(run('75', ['Mahindra'])[0]!.tier).toBe('UNMATCHED');
  });

  it('ties a brand name alone to the brand, not to any model', () => {
    const got = run('Mahindra, Sonalika', []);
    expect(got.map((m) => [m.brandId, m.modelId, m.tier])).toEqual([['b-mah', null, 'GROUP'], ['b-son', null, 'GROUP']]);
  });
});
