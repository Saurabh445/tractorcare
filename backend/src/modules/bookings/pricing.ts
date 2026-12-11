import type { Prisma } from '../../generated/prisma/client.js';

export interface PricingRow {
  id: string;
  tractorModelId: string | null;
  hpMin: number | null;
  hpMax: number | null;
  basePrice: Prisma.Decimal;
  labourCharge: Prisma.Decimal;
  validFrom: Date;
  validTo: Date | null;
  isActive: boolean;
}

export interface TractorFacts {
  modelId: string | null;
  horsepower: number | null;
}

/**
 * Picks the price that applies to a tractor, most specific first:
 *   3  a row for exactly this tractor model
 *   2  a row for a horsepower range containing this tractor's horsepower
 *   1  a general row (no model, no horsepower limit)
 * Rows that are inactive, not yet valid, expired, or about a different model/horsepower never apply. Ties go to the
 * most recently started row, so a new price supersedes an old one without anyone having to delete the old one.
 */
export function pickPricing(rows: readonly PricingRow[], tractor: TractorFacts, at: Date): PricingRow | null {
  let best: { row: PricingRow; score: number } | null = null;
  for (const row of rows) {
    if (!row.isActive || row.validFrom > at || (row.validTo !== null && row.validTo < at)) continue;
    const hasRange = row.hpMin !== null || row.hpMax !== null;
    let score: number;
    if (row.tractorModelId !== null) {
      if (row.tractorModelId !== tractor.modelId) continue;
      score = 3;
    } else if (hasRange) {
      const hp = tractor.horsepower;
      if (hp === null) continue;
      if (row.hpMin !== null && hp < row.hpMin) continue;
      if (row.hpMax !== null && hp > row.hpMax) continue;
      score = 2;
    } else {
      score = 1;
    }
    if (!best || score > best.score || (score === best.score && row.validFrom > best.row.validFrom)) best = { row, score };
  }
  return best?.row ?? null;
}

export interface ApplicabilityRow {
  tractorBrandId: string | null;
  tractorModelId: string | null;
}

/** A service with no applicability rows fits every tractor; otherwise the tractor's model or brand must be listed. */
export function isApplicable(rows: readonly ApplicabilityRow[], tractor: { modelId: string | null; brandId: string | null }): boolean {
  if (rows.length === 0) return true;
  return rows.some(
    (r) =>
      (r.tractorModelId !== null && r.tractorModelId === tractor.modelId) ||
      (r.tractorModelId === null && r.tractorBrandId !== null && r.tractorBrandId === tractor.brandId),
  );
}
