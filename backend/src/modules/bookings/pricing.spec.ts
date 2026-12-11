import { Prisma } from '../../generated/prisma/client.js';
import { isApplicable, pickPricing, type PricingRow } from './pricing.js';

const at = new Date('2026-12-10T00:00:00Z');
let n = 0;
const row = (o: Partial<PricingRow>): PricingRow => ({
  id: `p${++n}`,
  tractorModelId: null,
  hpMin: null,
  hpMax: null,
  basePrice: new Prisma.Decimal(100),
  labourCharge: new Prisma.Decimal(0),
  validFrom: new Date('2026-01-01T00:00:00Z'),
  validTo: null,
  isActive: true,
  ...o,
});
const tractor = { modelId: 'm1', horsepower: 45 };

describe('pickPricing', () => {
  it('prefers an exact model over a horsepower range over a general price', () => {
    const general = row({});
    const ranged = row({ hpMin: 40, hpMax: 50 });
    const exact = row({ tractorModelId: 'm1' });
    expect(pickPricing([general, ranged, exact], tractor, at)).toBe(exact);
    expect(pickPricing([general, ranged], tractor, at)).toBe(ranged);
    expect(pickPricing([general], tractor, at)).toBe(general);
  });

  it('ignores prices for another model, another horsepower, inactive, future and expired ones', () => {
    expect(pickPricing([row({ tractorModelId: 'other' })], tractor, at)).toBeNull();
    expect(pickPricing([row({ hpMin: 50, hpMax: 60 })], tractor, at)).toBeNull();
    expect(pickPricing([row({ hpMax: 44 })], tractor, at)).toBeNull();
    expect(pickPricing([row({ isActive: false })], tractor, at)).toBeNull();
    expect(pickPricing([row({ validFrom: new Date('2027-01-01T00:00:00Z') })], tractor, at)).toBeNull();
    expect(pickPricing([row({ validTo: new Date('2026-12-09T00:00:00Z') })], tractor, at)).toBeNull();
  });

  it('treats open-ended horsepower ranges as open', () => {
    expect(pickPricing([row({ hpMin: 40 })], tractor, at)).not.toBeNull();
    expect(pickPricing([row({ hpMax: 50 })], tractor, at)).not.toBeNull();
  });

  it('cannot apply a horsepower range to a tractor of unknown horsepower, but a general price still applies', () => {
    const unknown = { modelId: null, horsepower: null };
    const general = row({});
    expect(pickPricing([row({ hpMin: 1, hpMax: 999 }), general], unknown, at)).toBe(general);
  });

  it('lets a newer price of equal specificity supersede an older one', () => {
    const old = row({ validFrom: new Date('2026-01-01T00:00:00Z') });
    const newer = row({ validFrom: new Date('2026-11-01T00:00:00Z') });
    expect(pickPricing([old, newer], tractor, at)).toBe(newer);
    expect(pickPricing([newer, old], tractor, at)).toBe(newer);
  });

  it('returns null when there is nothing', () => {
    expect(pickPricing([], tractor, at)).toBeNull();
  });
});

describe('isApplicable', () => {
  const t = { modelId: 'm1', brandId: 'b1' };
  it('fits every tractor when nothing is listed', () => expect(isApplicable([], t)).toBe(true));
  it('matches by model or by brand', () => {
    expect(isApplicable([{ tractorBrandId: null, tractorModelId: 'm1' }], t)).toBe(true);
    expect(isApplicable([{ tractorBrandId: 'b1', tractorModelId: null }], t)).toBe(true);
    expect(isApplicable([{ tractorBrandId: 'b2', tractorModelId: null }], t)).toBe(false);
    expect(isApplicable([{ tractorBrandId: null, tractorModelId: 'm2' }], t)).toBe(false);
  });
  it('does not let a model-specific row match the whole brand', () => {
    expect(isApplicable([{ tractorBrandId: 'b1', tractorModelId: 'm2' }], t)).toBe(false);
  });
  it('never matches an unknown ("other") tractor to a listed row', () => {
    expect(isApplicable([{ tractorBrandId: 'b1', tractorModelId: null }], { modelId: null, brandId: null })).toBe(false);
  });
});
