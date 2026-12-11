import { commissionOf, fmt, lineAmounts, money, round2, totalsOf, ZERO } from './money.js';

describe('money', () => {
  it('does not suffer from binary floating point', () => {
    expect(fmt(money('0.1').plus('0.2'))).toBe('0.30');
    expect(fmt(lineAmounts({ unitPrice: '19.99', quantity: 3 }).gross)).toBe('59.97');
  });

  it('rounds half up to paise', () => {
    expect(fmt(round2(money('1.005')))).toBe('1.01');
    expect(fmt(round2(money('1.004')))).toBe('1.00');
    expect(fmt(round2(money('2.675')))).toBe('2.68');
  });

  it('computes a line with discount and tax', () => {
    const l = lineAmounts({ unitPrice: '1000', quantity: 2, discount: '100', taxRatePercent: '18' });
    expect(fmt(l.gross)).toBe('2000.00');
    expect(fmt(l.discount)).toBe('100.00');
    expect(fmt(l.taxAmount)).toBe('342.00'); // 18% of 1900
    expect(fmt(l.lineTotal)).toBe('2242.00');
  });

  it('supports fractional quantities', () => {
    expect(fmt(lineAmounts({ unitPrice: '450', quantity: '2.5' }).lineTotal)).toBe('1125.00');
  });

  it('has no tax when no rate is configured', () => {
    expect(fmt(lineAmounts({ unitPrice: '500', quantity: 1 }).taxAmount)).toBe('0.00');
  });

  it('refuses a discount larger than the line', () => {
    expect(() => lineAmounts({ unitPrice: 10, quantity: 1, discount: 11 })).toThrow(RangeError);
  });

  it('keeps the totals identity: subtotal - discount + tax = grand total = sum of line totals', () => {
    const lines = [
      lineAmounts({ unitPrice: '333.33', quantity: 3, taxRatePercent: '12' }),
      lineAmounts({ unitPrice: '99.99', quantity: '1.5', discount: '5', taxRatePercent: '18' }),
      lineAmounts({ unitPrice: '10', quantity: 1 }),
    ];
    const t = totalsOf(lines);
    expect(t.grandTotal.equals(t.subtotal.minus(t.discountTotal).plus(t.taxTotal))).toBe(true);
    expect(t.grandTotal.equals(lines.reduce((a, l) => a.plus(l.lineTotal), ZERO))).toBe(true);
  });

  it('computes commission to the paisa', () => {
    expect(fmt(commissionOf(money('1000'), '15'))).toBe('150.00');
    expect(fmt(commissionOf(money('333.33'), '15'))).toBe('50.00'); // 49.9995
    expect(fmt(commissionOf(money('0'), '15'))).toBe('0.00');
    expect(fmt(commissionOf(money('1000'), '0'))).toBe('0.00');
  });
});
