import { Prisma } from '../generated/prisma/client.js';

/** Decimal arithmetic for money. Never use JS numbers for amounts: 0.1 + 0.2 is not 0.3. */
export type Money = Prisma.Decimal;
/** Anything that can safely become a Decimal. */
export type DecimalInput = string | number | Prisma.Decimal;
export const money = (value: DecimalInput): Money => new Prisma.Decimal(value);
export const ZERO = money(0);

/** Round half up to 2 decimals (paise). */
export const round2 = (value: Money): Money => value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
/** Fixed 2-decimal string, the format money has in every API response. */
export const fmt = (value: Money | DecimalInput): string => money(value).toFixed(2);

export interface LineInput {
  unitPrice: DecimalInput;
  quantity: DecimalInput;
  /** An amount (not a percentage) taken off the line before tax. */
  discount?: DecimalInput;
  /** Percent, e.g. 18 for 18%. */
  taxRatePercent?: DecimalInput;
}

export interface LineAmounts {
  /** unitPrice x quantity, rounded. */
  gross: Money;
  discount: Money;
  taxAmount: Money;
  /** gross - discount + tax. This is what the customer pays for the line. */
  lineTotal: Money;
}

export function lineAmounts(input: LineInput): LineAmounts {
  const gross = round2(money(input.unitPrice).mul(input.quantity));
  const discount = round2(money(input.discount ?? 0));
  if (discount.gt(gross)) throw new RangeError('A discount cannot exceed the line amount');
  const taxable = gross.minus(discount);
  const taxAmount = round2(taxable.mul(input.taxRatePercent ?? 0).div(100));
  return { gross, discount, taxAmount, lineTotal: taxable.plus(taxAmount) };
}

export interface Totals {
  subtotal: Money;
  discountTotal: Money;
  taxTotal: Money;
  grandTotal: Money;
}

/** subtotal - discountTotal + taxTotal === grandTotal === the sum of the line totals, always. */
export function totalsOf(lines: LineAmounts[]): Totals {
  const sum = (pick: (l: LineAmounts) => Money) => lines.reduce((acc, l) => acc.plus(pick(l)), ZERO);
  const subtotal = sum((l) => l.gross);
  const discountTotal = sum((l) => l.discount);
  const taxTotal = sum((l) => l.taxAmount);
  return { subtotal, discountTotal, taxTotal, grandTotal: subtotal.minus(discountTotal).plus(taxTotal) };
}

export function commissionOf(base: Money, percent: DecimalInput): Money {
  return round2(base.mul(percent).div(100));
}
