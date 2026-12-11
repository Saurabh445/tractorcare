import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { commissionOf, type Money } from '../../common/money.js';
import { CommissionAppliesTo, CommissionScope, type Commission, type CommissionRule } from '../../generated/prisma/client.js';
import type { DbClient } from '../../prisma/prisma.service.js';

export interface CommissionBase {
  serviceAndLabourBase: Money;
  partsBase: Money;
}

/** What the rule is charged on, from the invoice's pre-tax amounts. */
export function baseFor(appliesTo: CommissionAppliesTo, base: CommissionBase): Money {
  switch (appliesTo) {
    case CommissionAppliesTo.LABOUR_AND_SERVICE:
      return base.serviceAndLabourBase;
    case CommissionAppliesTo.PARTS:
      return base.partsBase;
    case CommissionAppliesTo.ALL:
      return base.serviceAndLabourBase.plus(base.partsBase);
  }
}

/** Most specific rule wins: this mechanic's own, then the booking's service category, then the global one. */
export function pickRule(rules: readonly CommissionRule[], mechanicId: string, categoryId: string | null, at: Date): CommissionRule | null {
  const live = rules.filter((r) => r.effectiveFrom <= at && (r.effectiveTo === null || r.effectiveTo > at));
  const newest = (list: CommissionRule[]) => list.sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime())[0] ?? null;
  return (
    newest(live.filter((r) => r.scope === CommissionScope.MECHANIC && r.mechanicId === mechanicId)) ??
    newest(live.filter((r) => r.scope === CommissionScope.CATEGORY && categoryId !== null && r.serviceCategoryId === categoryId)) ??
    newest(live.filter((r) => r.scope === CommissionScope.GLOBAL))
  );
}

@Injectable()
export class CommissionService {
  /**
   * Fixes the platform's cut for a completed booking and stores it. The row is immutable (a database trigger), so
   * later changes to commission rules never rewrite what was already earned.
   */
  async calculate(tx: DbClient, args: { bookingId: string; mechanicId: string; categoryId: string | null; base: CommissionBase; invoiceTotal: Money; at: Date }): Promise<Commission> {
    const rules = await tx.commissionRule.findMany({ where: { effectiveFrom: { lte: args.at } } });
    const rule = pickRule(rules, args.mechanicId, args.categoryId, args.at);
    if (!rule) {
      throw new ServiceUnavailableException({
        code: 'COMMISSION_NOT_CONFIGURED',
        message: 'No commission rule is configured, so this job cannot be completed yet. An admin needs to set one.',
      });
    }
    const base = baseFor(rule.appliesTo, args.base);
    const commissionAmount = commissionOf(base, rule.percent);
    return tx.commission.create({
      data: {
        bookingId: args.bookingId,
        mechanicId: args.mechanicId,
        ruleId: rule.id,
        baseAmount: base,
        rate: rule.percent,
        commissionAmount,
        mechanicPayable: args.invoiceTotal.minus(commissionAmount),
      },
    });
  }
}
