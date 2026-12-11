-- A verified tractor specification must say where it was verified.
--
-- `source` stays as the short human label ("Mahindra official product page"); `source_url` is the link itself.
--
-- Written to be safe on any database and safe to re-run:
--  * the https/length rule holds for every row (the column starts empty);
--  * "verified needs a link" is added NOT VALID: Postgres enforces it for every new or edited row, but does not reject
--    rows that were marked verified before this column existed. Those stay as they are (nothing is silently
--    un-verified) and the apps flag them as "verified, no source link"; the next edit must supply the link or clear
--    the verified flag. Run `ALTER TABLE tractor_specs VALIDATE CONSTRAINT tractor_specs_verified_needs_source` once
--    no legacy rows remain.

ALTER TABLE "tractor_specs" ADD COLUMN IF NOT EXISTS "source_url" TEXT;

ALTER TABLE "tractor_specs" DROP CONSTRAINT IF EXISTS "tractor_specs_source_url_shape";
ALTER TABLE "tractor_specs"
  ADD CONSTRAINT "tractor_specs_source_url_shape"
  CHECK ("source_url" IS NULL OR ("source_url" ~ '^https://[^[:space:]]+$' AND char_length("source_url") <= 500));

ALTER TABLE "tractor_specs" DROP CONSTRAINT IF EXISTS "tractor_specs_verified_needs_source";
ALTER TABLE "tractor_specs"
  ADD CONSTRAINT "tractor_specs_verified_needs_source"
  CHECK (NOT "is_verified" OR "source_url" IS NOT NULL) NOT VALID;
