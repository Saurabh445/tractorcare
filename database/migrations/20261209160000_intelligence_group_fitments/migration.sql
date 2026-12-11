-- A GROUP match ("Novo", "All DI models") may now point at each model of the group it covers, one row per model, as well
-- as at a whole brand (model empty). Only UNMATCHED must have no model, and EXACT / FAMILY must have one. Hand-written:
-- Prisma cannot model CHECK constraints (see the rules appended to 20261209150000_tractor_intelligence).
ALTER TABLE "filter_fitments" DROP CONSTRAINT "filter_fitments_tier_check";
ALTER TABLE "filter_fitments" ADD CONSTRAINT "filter_fitments_tier_check"
  CHECK (("tier" IN ('EXACT', 'FAMILY') AND "tractor_model_id" IS NOT NULL) OR "tier" = 'GROUP' OR ("tier" = 'UNMATCHED' AND "tractor_model_id" IS NULL));

ALTER TABLE "fluid_group_models" DROP CONSTRAINT "fluid_group_models_tier_check";
ALTER TABLE "fluid_group_models" ADD CONSTRAINT "fluid_group_models_tier_check"
  CHECK (("tier" IN ('EXACT', 'FAMILY') AND "tractor_model_id" IS NOT NULL) OR "tier" = 'GROUP' OR ("tier" = 'UNMATCHED' AND "tractor_model_id" IS NULL));
