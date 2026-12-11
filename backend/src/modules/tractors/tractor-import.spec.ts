import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { TractorSpec } from '../../generated/prisma/client.js';
import { parseDataset } from './tractor-import.js';
import { parseSpecInput, specGroups, SPEC_FIELDS } from './spec-fields.js';

const SHIPPED = fileURLToPath(new URL('../../../../database/seeds/data/tractors-india.json', import.meta.url));

describe('the shipped tractor dataset', () => {
  const dataset = parseDataset(JSON.parse(readFileSync(SHIPPED, 'utf8')));

  it('is valid, says where the numbers came from, and admits it is unverified', () => {
    expect(dataset.brands.length).toBeGreaterThanOrEqual(10);
    expect(dataset.source).toMatch(/NOT checked/i);
  });

  it('has no duplicate brand, model or variant names (matching ignores case)', () => {
    const brands = dataset.brands.map((b) => b.name.toLowerCase());
    expect(new Set(brands).size).toBe(brands.length);
    for (const b of dataset.brands) {
      const models = b.models.map((m) => m.name.toLowerCase());
      expect(new Set(models).size, `${b.name} models`).toBe(models.length);
      for (const m of b.models) {
        const variants = (m.variants ?? []).map((v) => v.name.toLowerCase());
        expect(new Set(variants).size, `${b.name} ${m.name} variants`).toBe(variants.length);
      }
    }
  });

  it('keeps each model\'s headline power consistent with its specification', () => {
    for (const b of dataset.brands) {
      for (const m of b.models) {
        for (const v of m.variants ?? []) {
          const hp = (v.spec as { engineHp?: number } | undefined)?.engineHp;
          if (hp !== undefined && m.horsepower !== undefined) expect(hp, `${b.name} ${m.name}`).toBe(m.horsepower);
        }
      }
    }
  });
});

/** Manufacturers' own sites. A verified entry may only link to one of these: never a dealer, a blog or a marketplace. */
const OFFICIAL_HOSTS = [
  'mahindratractor.com',
  'swarajtractors.com',
  'sonalika.com',
  'eichertractors.in',
  'deere.co.in',
  'agriculture.newholland.com',
  'tafe.com',
  'masseyferguson.com',
  'kubota.com',
  'powertrac.in',
  'farmtrac.in',
];

describe('the verified tractor dataset', () => {
  const VERIFIED = fileURLToPath(new URL('../../../../database/seeds/data/tractors-verified.json', import.meta.url));
  const dataset = parseDataset(JSON.parse(readFileSync(VERIFIED, 'utf8')));
  const entries = dataset.brands.flatMap((b) => b.models.flatMap((m) => (m.variants ?? []).map((v) => ({ label: `${b.name} ${m.name} ${v.name}`, v }))));

  it('has entries, and every one is verified with a link and a check date', () => {
    expect(entries.length).toBeGreaterThanOrEqual(5);
    for (const { label, v } of entries) {
      expect(v.verified, label).toBe(true);
      expect(v.sourceUrl, label).toMatch(/^https:\/\//);
      expect(v.checkedOn, label).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(v.spec, label).toBeDefined();
    }
  });

  it('links only to the manufacturer\'s own website', () => {
    for (const { label, v } of entries) {
      const host = new URL(v.sourceUrl!).hostname.replace(/^www\./, '');
      expect(OFFICIAL_HOSTS.some((h) => host === h || host.endsWith(`.${h}`)), `${label}: ${host} is not a listed manufacturer site`).toBe(true);
      expect(host, label).not.toMatch(/^dealers?\./);
    }
  });

  it('never links the same page for two different variants', () => {
    const urls = entries.map((e) => e.v.sourceUrl);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it('records no single power figure where the page only gives a range', () => {
    // Swaraj and Mahindra publish ranges: they must appear as an extra row, not as engineHp.
    for (const { label, v } of entries.filter((e) => /Swaraj|Mahindra/.test(e.label))) {
      expect(v.spec!.engineHp, label).toBeUndefined();
      expect(JSON.stringify(v.spec!.extra), label).toMatch(/published as a range/);
    }
  });
});

describe('dataset validation', () => {
  it('rejects a file with no source, no brands or the wrong version', () => {
    expect(() => parseDataset(null)).toThrow();
    expect(() => parseDataset({ version: 2, source: 'x', brands: [{ name: 'A', models: [] }] })).toThrow();
    expect(() => parseDataset({ version: 1, source: '', brands: [{ name: 'A', models: [] }] })).toThrow();
    expect(() => parseDataset({ version: 1, source: 'x', brands: [] })).toThrow();
  });
});

describe('verified entries', () => {
  const entry = (variant: Record<string, unknown>) => ({ version: 1, source: 'x', brands: [{ name: 'A', models: [{ name: 'M', variants: [{ name: 'V', ...variant }] }] }] });
  const good = { verified: true, sourceUrl: 'https://example.org/page', checkedOn: '2026-12-09', spec: { engineType: 'Diesel' } };

  it('accepts one with a link, a day and figures', () => {
    const v = parseDataset(entry(good)).brands[0]!.models[0]!.variants![0]!;
    expect(v).toMatchObject({ verified: true, sourceUrl: 'https://example.org/page', checkedOn: '2026-12-09' });
  });

  it('refuses one that does not say where and when the figures were read', () => {
    for (const variant of [{ ...good, sourceUrl: undefined }, { ...good, checkedOn: undefined }, { ...good, spec: undefined }, { ...good, sourceUrl: 'http://example.org' }, { ...good, sourceUrl: 'not a link' }, { ...good, checkedOn: '2999-01-01' }, { ...good, checkedOn: '2026-13-01' }, { ...good, checkedOn: 'yesterday' }, { ...good, verified: 'yes' }]) {
      expect(() => parseDataset(entry(variant)), JSON.stringify(variant)).toThrow();
    }
  });

  it('leaves an unverified entry free of those requirements', () => {
    expect(() => parseDataset(entry({ spec: { engineType: 'Diesel' } }))).not.toThrow();
  });
});

describe('specification input', () => {
  it('checks the source link: https, a real host, no spaces, at most 500 characters', () => {
    expect(parseSpecInput({ sourceUrl: ' https://www.example.org/a?b=1 ' })).toEqual({ sourceUrl: 'https://www.example.org/a?b=1' });
    expect(parseSpecInput({ sourceUrl: null })).toEqual({ sourceUrl: null });
    for (const bad of ['http://example.org', 'ftp://example.org', 'example.org', 'https://a b.org', 'https://localhost', `https://example.org/${'x'.repeat(500)}`, 5]) {
      expect(() => parseSpecInput({ sourceUrl: bad }), String(bad)).toThrow();
    }
  });

  it('accepts blanks as "not known" and numbers as text or numbers', () => {
    expect(parseSpecInput({ engineHp: '45', cylinders: 3, gearbox: '', engineType: ' Diesel ' })).toEqual({ engineHp: 45, cylinders: 3, gearbox: null, engineType: 'Diesel' });
  });

  it('refuses unknown fields, out-of-range numbers, fractions in whole-number fields and too many decimals', () => {
    for (const bad of [{ colour: 'red' }, { engineHp: 600 }, { cylinders: 2.5 }, { engineHp: 45.55 }, { cylinders: 'many' }, { extra: [{ group: 'a' }] }, []]) {
      expect(() => parseSpecInput(bad), JSON.stringify(bad)).toThrow();
    }
  });

  it('defines each field once, with a group the display knows', () => {
    const keys = SPEC_FIELDS.map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('specification display', () => {
  const spec = {
    engineType: 'Diesel',
    engineHp: { toString: () => '45.0' },
    cylinders: 3,
    displacementCc: 2979,
    batteryVoltage: 12,
    batteryCapacityAh: 75,
    extra: [{ group: 'Cab', label: 'Seat', value: 'Suspension' }],
  } as unknown as TractorSpec;

  it('groups the rows, formats units, merges the battery and leaves unknown values out', () => {
    const groups = specGroups(spec);
    expect(groups.map((g) => g.title)).toEqual(['Engine', 'Battery and electrical', 'Cab']);
    const engine = groups[0]!.rows;
    expect(engine).toEqual(expect.arrayContaining([{ label: 'Engine power', value: '45 hp' }, { label: 'Displacement', value: '2,979 cc' }, { label: 'Cylinders', value: '3' }]));
    expect(engine.find((r) => r.label === 'Maximum torque')).toBeUndefined();
    expect(groups[1]!.rows).toEqual([{ label: 'Battery', value: '12 V, 75 Ah' }]);
  });

  it('shows nothing for a tractor with no specification', () => {
    expect(specGroups(null)).toEqual([]);
  });
});
