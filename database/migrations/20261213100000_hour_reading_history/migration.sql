-- Engine-hour readings become a proper history: the previous reading and the difference, the owner, where the reading was
-- entered, whether it is still counted (ACTIVE / CORRECTED / VOIDED), who checked it, corrections that point at the reading
-- they replace, and a per-submission id that stops a double tap saving two readings. Additive; existing rows are filled in.

DO $$ BEGIN
  CREATE TYPE "hour_reading_origin" AS ENUM ('REGISTRATION', 'UPDATE', 'SERVICE', 'CORRECTION');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "hour_reading_status" AS ENUM ('ACTIVE', 'CORRECTED', 'VOIDED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "hour_reading_verification" AS ENUM ('UNVERIFIED', 'VERIFIED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "tractor_hour_readings"
  ADD COLUMN IF NOT EXISTS "client_ref" TEXT,
  ADD COLUMN IF NOT EXISTS "correction_reason" TEXT,
  ADD COLUMN IF NOT EXISTS "corrects_reading_id" UUID,
  ADD COLUMN IF NOT EXISTS "customer_id" UUID,
  ADD COLUMN IF NOT EXISTS "delta_hours" DECIMAL(9,1),
  ADD COLUMN IF NOT EXISTS "flag_reason" TEXT,
  ADD COLUMN IF NOT EXISTS "origin" "hour_reading_origin" NOT NULL DEFAULT 'UPDATE',
  ADD COLUMN IF NOT EXISTS "previous_hours" DECIMAL(9,1),
  ADD COLUMN IF NOT EXISTS "review_note" TEXT,
  ADD COLUMN IF NOT EXISTS "reviewed_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "reviewed_by_id" UUID,
  ADD COLUMN IF NOT EXISTS "status" "hour_reading_status" NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS "verification" "hour_reading_verification" NOT NULL DEFAULT 'UNVERIFIED';

CREATE INDEX IF NOT EXISTS "tractor_hour_readings_status_created_at_idx" ON "tractor_hour_readings"("status", "created_at");
CREATE INDEX IF NOT EXISTS "tractor_hour_readings_customer_id_idx" ON "tractor_hour_readings"("customer_id");
CREATE INDEX IF NOT EXISTS "tractor_hour_readings_reviewed_by_id_idx" ON "tractor_hour_readings"("reviewed_by_id");
CREATE INDEX IF NOT EXISTS "tractor_hour_readings_corrects_reading_id_idx" ON "tractor_hour_readings"("corrects_reading_id");
CREATE UNIQUE INDEX IF NOT EXISTS "tractor_hour_readings_tractor_id_client_ref_key" ON "tractor_hour_readings"("tractor_id", "client_ref");

DO $$ BEGIN
  ALTER TABLE "tractor_hour_readings" ADD CONSTRAINT "tractor_hour_readings_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "tractor_hour_readings" ADD CONSTRAINT "tractor_hour_readings_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "tractor_hour_readings" ADD CONSTRAINT "tractor_hour_readings_corrects_reading_id_fkey" FOREIGN KEY ("corrects_reading_id") REFERENCES "tractor_hour_readings"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Hours are never negative; a correction always says why; a withdrawn reading always says why.
DO $$ BEGIN
  ALTER TABLE "tractor_hour_readings" ADD CONSTRAINT "tractor_hour_readings_hours_check" CHECK ("hours" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "tractor_hour_readings" ADD CONSTRAINT "tractor_hour_readings_correction_check"
    CHECK ("origin" <> 'CORRECTION' OR ("corrects_reading_id" IS NOT NULL AND "correction_reason" IS NOT NULL));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "tractor_hour_readings" ADD CONSTRAINT "tractor_hour_readings_void_check"
    CHECK ("status" <> 'VOIDED' OR "review_note" IS NOT NULL);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ------------------------------------------------------------------------------------------------------------ backfill
-- The owner of each existing reading.
UPDATE "tractor_hour_readings" r SET "customer_id" = t."customer_id"
  FROM "tractors" t WHERE t."id" = r."tractor_id" AND r."customer_id" IS NULL;

-- A mechanic read it off the meter at a job: verified, and from the service when it came with a booking.
UPDATE "tractor_hour_readings" SET "verification" = 'VERIFIED' WHERE "source" = 'MECHANIC' AND "verification" = 'UNVERIFIED';
UPDATE "tractor_hour_readings" SET "origin" = 'SERVICE' WHERE "source" = 'MECHANIC' AND "booking_id" IS NOT NULL AND "origin" = 'UPDATE';

-- The first reading of a tractor saved within a minute of the tractor itself was typed in on the add-tractor form.
UPDATE "tractor_hour_readings" r SET "origin" = 'REGISTRATION'
  FROM "tractors" t
 WHERE t."id" = r."tractor_id" AND r."origin" = 'UPDATE' AND r."source" = 'CUSTOMER'
   AND r."created_at" <= t."created_at" + interval '1 minute'
   AND NOT EXISTS (SELECT 1 FROM "tractor_hour_readings" e WHERE e."tractor_id" = r."tractor_id" AND e."created_at" < r."created_at");

-- Previous reading and difference, in time order per tractor.
WITH ordered AS (
  SELECT "id", lag("hours") OVER (PARTITION BY "tractor_id" ORDER BY "created_at", "id") AS prev
    FROM "tractor_hour_readings" WHERE "status" = 'ACTIVE'
)
UPDATE "tractor_hour_readings" r SET "previous_hours" = o.prev, "delta_hours" = r."hours" - o.prev
  FROM ordered o WHERE o."id" = r."id" AND r."previous_hours" IS NULL AND o.prev IS NOT NULL;
