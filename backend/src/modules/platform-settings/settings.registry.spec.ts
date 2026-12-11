import { checkSettingValue, settingDefinition, SETTING_DEFINITIONS } from './settings.registry.js';

const def = (key: string) => {
  const d = settingDefinition(key);
  if (!d) throw new Error(`no definition for ${key}`);
  return d;
};

describe('setting registry', () => {
  it('has unique, dotted keys', () => {
    const keys = SETTING_DEFINITIONS.map((d) => d.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) expect(key).toMatch(/^[a-z]+(\.[a-z_]+)+$/);
  });

  it('trims text and enforces its length limits', () => {
    expect(checkSettingValue(def('brand.name'), '  Acme Tractors  ')).toEqual({ ok: true, value: 'Acme Tractors' });
    expect(checkSettingValue(def('brand.name'), '   ')).toMatchObject({ ok: false });
    expect(checkSettingValue(def('brand.name'), 'x'.repeat(61))).toMatchObject({ ok: false });
    expect(checkSettingValue(def('brand.name'), 42)).toMatchObject({ ok: false });
    expect(checkSettingValue(def('brand.name'), null)).toMatchObject({ ok: false });
  });

  it('accepts whole numbers within range only', () => {
    const ttl = def('dispatch.offer_ttl_seconds');
    expect(checkSettingValue(ttl, 120)).toEqual({ ok: true, value: 120 });
    expect(checkSettingValue(ttl, 10)).toMatchObject({ ok: true });
    expect(checkSettingValue(ttl, 9)).toMatchObject({ ok: false });
    expect(checkSettingValue(ttl, 3601)).toMatchObject({ ok: false });
    expect(checkSettingValue(ttl, 90.5)).toMatchObject({ ok: false });
    expect(checkSettingValue(ttl, '120')).toMatchObject({ ok: false });
    expect(checkSettingValue(ttl, Number.NaN)).toMatchObject({ ok: false });
  });

  it('says why a value was refused', () => {
    expect(checkSettingValue(def('dispatch.offer_ttl_seconds'), 5)).toEqual({ ok: false, reason: 'must be at least 10' });
  });

  it('returns undefined for a key nobody defined', () => {
    expect(settingDefinition('made.up_key')).toBeUndefined();
  });
});
