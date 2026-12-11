-- Guarantees the Prisma schema cannot express, for the tractor catalogue and the request-handling columns.
-- Hand-written; applied after 20261208122540_tractor_catalogue_and_requests. Each one is exercised by
-- backend/test/db-constraints.e2e-spec.ts.

ALTER TABLE tractors
  ADD CONSTRAINT tractors_purchase_year_check CHECK (purchase_year IS NULL OR purchase_year BETWEEN 1950 AND 2100);

ALTER TABLE tractor_variants
  ADD CONSTRAINT tractor_variants_years_check CHECK (
    (year_from IS NULL OR year_from BETWEEN 1950 AND 2100)
    AND (year_to IS NULL OR year_to BETWEEN 1950 AND 2100)
    AND (year_from IS NULL OR year_to IS NULL OR year_to >= year_from)
  );

-- A spec is "verified" only when someone recorded when.
ALTER TABLE tractor_specs
  ADD CONSTRAINT tractor_specs_verified_check CHECK (is_verified = false OR verified_at IS NOT NULL),
  ADD CONSTRAINT tractor_specs_ranges_check CHECK (
    (cylinders IS NULL OR cylinders BETWEEN 1 AND 12)
    AND (displacement_cc IS NULL OR displacement_cc > 0)
    AND (engine_hp IS NULL OR engine_hp > 0)
    AND (pto_hp IS NULL OR pto_hp > 0)
    AND (lift_capacity_kg IS NULL OR lift_capacity_kg > 0)
    AND (battery_voltage IS NULL OR battery_voltage > 0)
    AND (battery_capacity_ah IS NULL OR battery_capacity_ah > 0)
    AND (weight_kg IS NULL OR weight_kg > 0)
  );

-- A fitment points at a whole model OR at one variant, never both and never neither; and the same part is not
-- linked twice to the same target.
ALTER TABLE spare_part_fitments
  ADD CONSTRAINT spare_part_fitments_target_check CHECK ((tractor_model_id IS NULL) <> (tractor_variant_id IS NULL));
CREATE UNIQUE INDEX spare_part_fitments_model_key ON spare_part_fitments (spare_part_id, tractor_model_id) WHERE tractor_model_id IS NOT NULL;
CREATE UNIQUE INDEX spare_part_fitments_variant_key ON spare_part_fitments (spare_part_id, tractor_variant_id) WHERE tractor_variant_id IS NOT NULL;
