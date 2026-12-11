-- Photos on a booking: why each one was taken.
--
-- The `attachments` table already existed (a file owned by exactly one booking, job record, part, quotation or
-- complaint); nothing used it yet. Booking photos are all owned by the booking and tell apart by `purpose`:
--   REQUEST    the customer's pictures of the problem, sent with or after the request
--   INSPECTION what the mechanic found while inspecting
--   PROGRESS   pictures during the work
--   BEFORE     the tractor before work starts
--   AFTER      the finished work
-- `purpose` is nullable so any attachment made before this migration stays valid.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'attachment_purpose') THEN
    CREATE TYPE "attachment_purpose" AS ENUM ('REQUEST', 'INSPECTION', 'PROGRESS', 'BEFORE', 'AFTER');
  END IF;
END $$;

ALTER TABLE "attachments" ADD COLUMN IF NOT EXISTS "purpose" "attachment_purpose";

CREATE INDEX IF NOT EXISTS "attachments_booking_id_purpose_idx" ON "attachments"("booking_id", "purpose");
