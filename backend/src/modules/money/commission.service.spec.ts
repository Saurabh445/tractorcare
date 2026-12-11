import { CommissionAppliesTo, CommissionScope, Prisma, type CommissionRule } from '../../generated/prisma/client.js';
import { fmt, money } from '../../common/money.js';
import { baseFor, pickRule } from './commission.service.js';

const at = new Date('2026-12-10T00:00:00Z');
let n = 0;
const rule = (o: Partial<CommissionRule>): CommissionRule => ({
  id: `r${++n}`,
  scope: CommissionScope.GLOBAL,
  serviceCategoryId: null,
  mechanicId: null,
  percent: new Prisma.Decimal(15),
  appliesTo: CommissionAppliesTo.LABOUR_AND_SERVICE,
  effectiveFrom: new Date('2026-01-01T00:00:00Z'),
  effectiveTo: null,
  isProvisional: false,
  notes: null,
  createdById: null,
  createdAt: at,
  updatedAt: at,
  ...o,
});

describe('pickRule', () => {
  const global = rule({});
  const category = rule({ scope: CommissionScope.CATEGORY, serviceCategoryId: 'c1' });
  const mine = rule({ scope: CommissionScope.MECHANIC, mechanicId: 'm1' });

  it('prefers the mechanic rule, then the category rule, then the global one', () => {
    expect(pickRule([global, category, mine], 'm1', 'c1', at)).toBe(mine);
    expect(pickRule([global, category, mine], 'm2', 'c1', at)).toBe(category);
    expect(pickRule([global, category, mine], 'm2', 'c2', at)).toBe(global);
    expect(pickRule([global, category], 'm1', null, at)).toBe(global);
  });

  it('ignores rules that have not started or have ended', () => {
    expect(pickRule([rule({ effectiveFrom: new Date('2027-01-01T00:00:00Z') })], 'm1', null, at)).toBeNull();
    expect(pickRule([rule({ effectiveTo: new Date('2026-12-09T00:00:00Z') })], 'm1', null, at)).toBeNull();
  });

  it('lets the newest of equally specific rules win', () => {
    const old = rule({ effectiveFrom: new Date('2026-01-01T00:00:00Z') });
    const fresh = rule({ effectiveFrom: new Date('2026-11-01T00:00:00Z') });
    expect(pickRule([old, fresh], 'm1', null, at)).toBe(fresh);
  });

  it('returns null when nothing applies', () => expect(pickRule([], 'm1', null, at)).toBeNull());
});

describe('baseFor', () => {
  const base = { serviceAndLabourBase: money('1000'), partsBase: money('400') };
  it('charges commission on what the rule says', () => {
    expect(fmt(baseFor(CommissionAppliesTo.LABOUR_AND_SERVICE, base))).toBe('1000.00');
    expect(fmt(baseFor(CommissionAppliesTo.PARTS, base))).toBe('400.00');
    expect(fmt(baseFor(CommissionAppliesTo.ALL, base))).toBe('1400.00');
  });
});
