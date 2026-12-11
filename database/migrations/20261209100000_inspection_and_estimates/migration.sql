-- Inspection stage and mechanic estimates (docs/AUDIT_AND_ROADMAP.md, milestone M1).
--
-- 1. A booking can now be INSPECTING (the mechanic has reached the tractor and is looking at it) before work starts.
-- 2. The job record keeps what the inspection found.
-- 3. A quotation (here: the mechanic's estimate) can carry the customer's reason for declining it. That note is NOT part
--    of the sealed content, so the guard trigger must let it change after the quotation has been sent.

ALTER TYPE "booking_status" ADD VALUE 'INSPECTING' AFTER 'ARRIVED';

ALTER TABLE "job_records"
  ADD COLUMN "inspection_started_at" TIMESTAMPTZ(6),
  ADD COLUMN "inspection_summary" TEXT,
  ADD COLUMN "faulty_components" JSONB;

ALTER TABLE "quotations" ADD COLUMN "decision_note" TEXT;

CREATE OR REPLACE FUNCTION quotations_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'Only DRAFT quotations can be deleted (quotation % is %)', OLD.id, OLD.status
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.status <> 'DRAFT' THEN
    IF (to_jsonb(NEW) - 'status' - 'decided_at' - 'decided_by_id' - 'decision_device' - 'decision_ip' - 'decision_note' - 'updated_at')
       IS DISTINCT FROM
       (to_jsonb(OLD) - 'status' - 'decided_at' - 'decided_by_id' - 'decision_device' - 'decision_ip' - 'decision_note' - 'updated_at') THEN
      RAISE EXCEPTION 'Quotation % content is immutable once sent: create a new revision', OLD.id
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.status <> OLD.status AND NOT (
         (OLD.status = 'SENT'     AND NEW.status IN ('APPROVED', 'REJECTED', 'EXPIRED', 'SUPERSEDED')) OR
         (OLD.status = 'REJECTED' AND NEW.status = 'SUPERSEDED')
       ) THEN
      RAISE EXCEPTION 'Illegal quotation status change % -> %', OLD.status, NEW.status USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
