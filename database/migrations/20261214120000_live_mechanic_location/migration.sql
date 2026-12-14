-- Live map of the mechanic while they are on the way (design deck "Later" item, 2026-12-14).
-- Only the LATEST point is kept, never a trail, and it is cleared when the mechanic reaches the tractor: the customer
-- sees where the mechanic is only while they are travelling to them.
ALTER TABLE "job_records"
  ADD COLUMN IF NOT EXISTS "live_lat" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "live_lng" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "live_accuracy_m" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "live_at" TIMESTAMPTZ(6);
