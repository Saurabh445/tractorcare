-- When the meter showed the hours (a correction takes the time of the reading it replaces). Existing rows: their save time.
ALTER TABLE "tractor_hour_readings" ADD COLUMN IF NOT EXISTS "reading_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "tractor_hour_readings" SET "reading_at" = "created_at" WHERE "reading_at" <> "created_at" AND "origin" <> 'CORRECTION';
CREATE INDEX IF NOT EXISTS "tractor_hour_readings_tractor_id_status_reading_at_idx" ON "tractor_hour_readings"("tractor_id", "status", "reading_at");
