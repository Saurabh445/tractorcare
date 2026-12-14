-- Design deck "Next" features (2026-12-14): owner feedback, the inspection checklist and a photo of the hour meter.
-- All additive; existing rows are untouched.

-- 1. Owner feedback after a job: the existing `reviews` table (one per booking, rating 1-5) gains the quick tags the owner
--    taps ("On time", "Fair price", ...). Free text stays in `comment`.
ALTER TABLE "reviews" ADD COLUMN IF NOT EXISTS "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
DO $$ BEGIN
  ALTER TABLE "reviews" ADD CONSTRAINT "reviews_tags_check" CHECK (cardinality("tags") <= 10);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. The mechanic's inspection checklist: one entry per item looked at, each OK / FIX / REPLACE with an optional note.
ALTER TABLE "job_records" ADD COLUMN IF NOT EXISTS "inspection_checklist" JSONB;

-- 3. A photo of the hour meter, kept with the reading in case the figure is ever questioned.
ALTER TABLE "tractor_hour_readings" ADD COLUMN IF NOT EXISTS "photo_file_id" UUID;
DO $$ BEGIN
  ALTER TABLE "tractor_hour_readings" ADD CONSTRAINT "tractor_hour_readings_photo_file_id_fkey"
    FOREIGN KEY ("photo_file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS "tractor_hour_readings_photo_file_id_idx" ON "tractor_hour_readings"("photo_file_id");
