-- Database-level guarantees that Prisma's schema language cannot express.
-- Design rationale: docs/DATABASE_DESIGN.md §6. Every rule here is exercised by backend/test/db-constraints.e2e-spec.ts.
-- Prisma ignores CHECK constraints, partial/expression indexes, exclusion constraints, functions and triggers, so
-- `prisma migrate dev` must report "in sync" after this file (verified in Phase 2).

-- =====================================================================================================
-- 1. Partial unique indexes (uniqueness that only applies to live rows)
-- =====================================================================================================
CREATE UNIQUE INDEX users_phone_live_key ON users (phone) WHERE deleted_at IS NULL AND phone IS NOT NULL;
CREATE UNIQUE INDEX users_email_live_key ON users (lower(email)) WHERE deleted_at IS NULL AND email IS NOT NULL;
CREATE UNIQUE INDEX tractors_registration_live_key ON tractors (registration_number)
  WHERE deleted_at IS NULL AND registration_number IS NOT NULL;
-- At most one non-void invoice per booking.
CREATE UNIQUE INDEX invoices_one_issued_per_booking_key ON invoices (booking_id) WHERE status = 'ISSUED';
-- Dispatch: exactly one winning mechanic per booking; one live offer per (booking, mechanic).
CREATE UNIQUE INDEX booking_assignments_one_accepted_key ON booking_assignments (booking_id) WHERE status = 'ACCEPTED';
CREATE UNIQUE INDEX booking_assignments_one_live_offer_key ON booking_assignments (booking_id, mechanic_id)
  WHERE status IN ('OFFERED', 'ACCEPTED');
-- A NULL brand means "all brands"; NULLs are distinct in a normal unique index, so cover that case explicitly.
CREATE UNIQUE INDEX mechanic_skills_any_brand_key ON mechanic_skills (mechanic_id, service_category_id)
  WHERE tractor_brand_id IS NULL;

-- =====================================================================================================
-- 2. Query-support indexes Prisma cannot declare
-- =====================================================================================================
CREATE INDEX booking_assignments_offer_inbox_idx ON booking_assignments (mechanic_id, expires_at) WHERE status = 'OFFERED';
-- Bounding-box prefilter for dispatch (haversine runs on the few rows that survive).
CREATE INDEX mechanic_service_areas_center_idx ON mechanic_service_areas (center_lat, center_lng) WHERE is_active;
-- (Trigram GIN indexes for ILIKE '%text%' admin search are declared in the Prisma schema instead:
--  Prisma models GIN indexes and would drop them as drift if they were created only here.)

-- =====================================================================================================
-- 3. CHECK constraints
--    Money is never negative (ledger_entries.amount and settlements.net_amount are signed and excluded).
-- =====================================================================================================
ALTER TABLE service_pricing
  ADD CONSTRAINT service_pricing_amounts_check CHECK (base_price >= 0 AND labour_charge >= 0),
  ADD CONSTRAINT service_pricing_hp_check CHECK (hp_max IS NULL OR hp_min IS NULL OR hp_max >= hp_min),
  ADD CONSTRAINT service_pricing_validity_check CHECK (valid_to IS NULL OR valid_to >= valid_from);

ALTER TABLE tax_rates ADD CONSTRAINT tax_rates_rate_check CHECK (rate >= 0 AND rate <= 100);

ALTER TABLE quotations
  ADD CONSTRAINT quotations_amounts_check CHECK (subtotal >= 0 AND discount_total >= 0 AND tax_total >= 0 AND grand_total >= 0),
  ADD CONSTRAINT quotations_revision_check CHECK (revision_no >= 1),
  -- Every quotation that has left DRAFT is pinned to a content hash (what the customer saw / approved).
  ADD CONSTRAINT quotations_hash_when_sent_check CHECK (status = 'DRAFT' OR content_hash IS NOT NULL),
  ADD CONSTRAINT quotations_decision_check CHECK (status NOT IN ('APPROVED', 'REJECTED') OR decided_at IS NOT NULL);

ALTER TABLE quotation_items
  ADD CONSTRAINT quotation_items_amounts_check CHECK (unit_price >= 0 AND discount >= 0 AND tax_amount >= 0 AND line_total >= 0),
  ADD CONSTRAINT quotation_items_quantity_check CHECK (quantity > 0),
  ADD CONSTRAINT quotation_items_tax_rate_check CHECK (tax_rate >= 0 AND tax_rate <= 100);

ALTER TABLE spare_parts ADD CONSTRAINT spare_parts_reference_price_check CHECK (reference_price >= 0);
ALTER TABLE purchase_records ADD CONSTRAINT purchase_records_total_check CHECK (total >= 0);
ALTER TABLE purchase_record_items
  ADD CONSTRAINT purchase_record_items_check CHECK (quantity > 0 AND unit_cost >= 0);

ALTER TABLE parts_usage
  ADD CONSTRAINT parts_usage_amounts_check CHECK (quantity > 0 AND unit_price >= 0),
  -- A part can only be APPROVED/INSTALLED with a recorded reason it is billable.
  ADD CONSTRAINT parts_usage_approval_basis_check CHECK (status NOT IN ('APPROVED', 'INSTALLED') OR approval_basis IS NOT NULL);

ALTER TABLE invoices
  ADD CONSTRAINT invoices_amounts_check CHECK (subtotal >= 0 AND discount_total >= 0 AND tax_total >= 0 AND grand_total >= 0),
  ADD CONSTRAINT invoices_void_check CHECK (status <> 'VOID' OR (voided_at IS NOT NULL AND void_reason IS NOT NULL));

ALTER TABLE invoice_items
  ADD CONSTRAINT invoice_items_amounts_check CHECK (unit_price >= 0 AND discount >= 0 AND tax_amount >= 0 AND line_total >= 0),
  ADD CONSTRAINT invoice_items_quantity_check CHECK (quantity > 0),
  ADD CONSTRAINT invoice_items_tax_rate_check CHECK (tax_rate >= 0 AND tax_rate <= 100);

ALTER TABLE payments
  ADD CONSTRAINT payments_amounts_check CHECK (amount > 0 AND gateway_fee >= 0),
  -- is_simulated can never disagree with the provider, so reports can always separate simulated money.
  ADD CONSTRAINT payments_simulated_flag_check CHECK ((provider = 'SIMULATED') = is_simulated),
  ADD CONSTRAINT payments_method_provider_check CHECK ((method = 'CASH') = (provider = 'CASH'));

ALTER TABLE refunds ADD CONSTRAINT refunds_amount_check CHECK (amount > 0);

ALTER TABLE commission_rules
  ADD CONSTRAINT commission_rules_percent_check CHECK (percent >= 0 AND percent <= 100),
  ADD CONSTRAINT commission_rules_period_check CHECK (effective_to IS NULL OR effective_to > effective_from),
  ADD CONSTRAINT commission_rules_scope_check CHECK (
    (scope = 'GLOBAL'   AND service_category_id IS NULL     AND mechanic_id IS NULL) OR
    (scope = 'CATEGORY' AND service_category_id IS NOT NULL AND mechanic_id IS NULL) OR
    (scope = 'MECHANIC' AND mechanic_id IS NOT NULL         AND service_category_id IS NULL)
  );

ALTER TABLE commissions
  ADD CONSTRAINT commissions_amounts_check CHECK (base_amount >= 0 AND commission_amount >= 0 AND mechanic_payable >= 0),
  ADD CONSTRAINT commissions_rate_check CHECK (rate >= 0 AND rate <= 100);

-- Sign convention: + the platform owes the mechanic, - the mechanic owes the platform.
ALTER TABLE ledger_entries
  ADD CONSTRAINT ledger_entries_sign_check CHECK (
    (entry_type <> 'ONLINE_PAYABLE'  OR amount > 0) AND
    (entry_type <> 'CASH_RECEIVABLE' OR amount < 0)
  );

ALTER TABLE settlements
  ADD CONSTRAINT settlements_totals_check CHECK (payable_total >= 0 AND receivable_total >= 0),
  ADD CONSTRAINT settlements_period_check CHECK (period_end > period_start);

ALTER TABLE coupons
  ADD CONSTRAINT coupons_amounts_check CHECK (value > 0 AND (max_discount IS NULL OR max_discount >= 0) AND (min_order IS NULL OR min_order >= 0)),
  ADD CONSTRAINT coupons_percent_check CHECK (type <> 'PERCENT' OR value <= 100),
  ADD CONSTRAINT coupons_validity_check CHECK (valid_to >= valid_from),
  ADD CONSTRAINT coupons_limits_check CHECK ((usage_limit_total IS NULL OR usage_limit_total > 0) AND (usage_limit_per_customer IS NULL OR usage_limit_per_customer > 0));
ALTER TABLE coupon_redemptions ADD CONSTRAINT coupon_redemptions_amount_check CHECK (discount_amount >= 0);

ALTER TABLE reviews ADD CONSTRAINT reviews_rating_check CHECK (rating BETWEEN 1 AND 5);

ALTER TABLE mechanics
  ADD CONSTRAINT mechanics_rating_check CHECK (rating_avg >= 0 AND rating_avg <= 5 AND rating_count >= 0 AND jobs_completed >= 0),
  ADD CONSTRAINT mechanics_experience_check CHECK (experience_years IS NULL OR experience_years >= 0),
  -- Availability can only be ON for an approved mechanic (also enforced by the API; this is the backstop).
  ADD CONSTRAINT mechanics_available_requires_approval_check CHECK (NOT is_available OR approval_status = 'APPROVED');

ALTER TABLE mechanic_service_areas ADD CONSTRAINT mechanic_service_areas_radius_check CHECK (radius_km > 0);

ALTER TABLE tractors
  ADD CONSTRAINT tractors_engine_hours_check CHECK (engine_hours >= 0),
  ADD CONSTRAINT tractors_year_check CHECK (manufacturing_year IS NULL OR manufacturing_year BETWEEN 1900 AND 2100);

ALTER TABLE bookings
  ADD CONSTRAINT bookings_schedule_check CHECK (scheduled_start IS NULL OR scheduled_end IS NULL OR scheduled_end > scheduled_start),
  ADD CONSTRAINT bookings_version_check CHECK (version >= 1);

ALTER TABLE booking_assignments
  ADD CONSTRAINT booking_assignments_window_check CHECK (window_end > window_start),
  ADD CONSTRAINT booking_assignments_expiry_check CHECK (expires_at >= offered_at);

ALTER TABLE job_records
  ADD CONSTRAINT job_records_ack_check CHECK ((customer_ack_at IS NULL) = (customer_ack_method IS NULL));

ALTER TABLE attachments
  ADD CONSTRAINT attachments_single_owner_check CHECK (num_nonnulls(booking_id, job_record_id, parts_usage_id, quotation_id, complaint_id) = 1);

ALTER TABLE files ADD CONSTRAINT files_size_check CHECK (size_bytes >= 0);
ALTER TABLE number_sequences ADD CONSTRAINT number_sequences_value_check CHECK (last_value >= 0);
ALTER TABLE otp_challenges ADD CONSTRAINT otp_challenges_attempts_check CHECK (attempts >= 0);

-- =====================================================================================================
-- 4. Double-booking guard: a mechanic cannot hold two ACCEPTED jobs whose time windows overlap,
--    even when two requests race. Requires btree_gist (see the extensions migration).
-- =====================================================================================================
ALTER TABLE booking_assignments
  ADD CONSTRAINT booking_assignments_no_overlapping_accepted
  EXCLUDE USING gist (mechanic_id WITH =, tstzrange(window_start, window_end) WITH &&)
  WHERE (status = 'ACCEPTED');

-- =====================================================================================================
-- 5. Immutability triggers (audit trail and financial records)
-- =====================================================================================================

-- 5a. Append-only: no UPDATE / DELETE / TRUNCATE ever.
CREATE FUNCTION forbid_modification() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on "%" is not allowed: this table is append-only', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END
$$;

CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION forbid_modification();
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_modification();

CREATE TRIGGER job_status_history_append_only BEFORE UPDATE OR DELETE ON job_status_history
  FOR EACH ROW EXECUTE FUNCTION forbid_modification();
CREATE TRIGGER job_status_history_no_truncate BEFORE TRUNCATE ON job_status_history
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_modification();

CREATE TRIGGER commissions_append_only BEFORE UPDATE OR DELETE ON commissions
  FOR EACH ROW EXECUTE FUNCTION forbid_modification();
CREATE TRIGGER commissions_no_truncate BEFORE TRUNCATE ON commissions
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_modification();

CREATE TRIGGER invoice_items_append_only BEFORE UPDATE OR DELETE ON invoice_items
  FOR EACH ROW EXECUTE FUNCTION forbid_modification();

-- 5b. Never deleted: records that must outlive everything (soft-delete / status columns are used instead).
CREATE FUNCTION forbid_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'DELETE on "%" is not allowed: records are retained (use a status change)', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END
$$;

CREATE TRIGGER bookings_no_delete BEFORE DELETE ON bookings FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER job_records_no_delete BEFORE DELETE ON job_records FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER parts_usage_no_delete BEFORE DELETE ON parts_usage FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER invoices_no_delete BEFORE DELETE ON invoices FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER payments_no_delete BEFORE DELETE ON payments FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER refunds_no_delete BEFORE DELETE ON refunds FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER settlements_no_delete BEFORE DELETE ON settlements FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER reviews_no_delete BEFORE DELETE ON reviews FOR EACH ROW EXECUTE FUNCTION forbid_delete();

-- 5c. Ledger: append-only, except that settlement_id may be stamped exactly once (NULL -> value).
CREATE FUNCTION ledger_entries_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'DELETE on "ledger_entries" is not allowed: correct mistakes with a reversing entry'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.settlement_id IS NOT NULL THEN
    RAISE EXCEPTION 'Ledger entry % is already part of a settlement', OLD.id USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - 'settlement_id') IS DISTINCT FROM (to_jsonb(OLD) - 'settlement_id') THEN
    RAISE EXCEPTION 'ledger_entries is append-only: only settlement_id may be stamped' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER ledger_entries_guard BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_entries_guard();
CREATE TRIGGER ledger_entries_no_truncate BEFORE TRUNCATE ON ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_modification();

-- 5d. Invoices: immutable once issued. The only permitted change is ISSUED -> VOID with void details.
CREATE FUNCTION invoices_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'ISSUED' AND NEW.status = 'VOID' THEN
    IF (to_jsonb(NEW) - 'status' - 'voided_by_id' - 'voided_at' - 'void_reason' - 'updated_at')
       IS DISTINCT FROM
       (to_jsonb(OLD) - 'status' - 'voided_by_id' - 'voided_at' - 'void_reason' - 'updated_at') THEN
      RAISE EXCEPTION 'Voiding invoice % may not change its content', OLD.invoice_no USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Invoice % is immutable (status %): void it and issue a new one', OLD.invoice_no, OLD.status
    USING ERRCODE = 'restrict_violation';
END
$$;

CREATE TRIGGER invoices_guard BEFORE UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION invoices_guard();

-- 5e. Quotations: content is frozen once sent; an APPROVED quotation is never changed; only DRAFTs can be deleted.
CREATE FUNCTION quotations_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'Only DRAFT quotations can be deleted (quotation % is %)', OLD.id, OLD.status
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.status <> 'DRAFT' THEN
    IF (to_jsonb(NEW) - 'status' - 'decided_at' - 'decided_by_id' - 'decision_device' - 'decision_ip' - 'updated_at')
       IS DISTINCT FROM
       (to_jsonb(OLD) - 'status' - 'decided_at' - 'decided_by_id' - 'decision_device' - 'decision_ip' - 'updated_at') THEN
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

CREATE TRIGGER quotations_guard BEFORE UPDATE OR DELETE ON quotations FOR EACH ROW EXECUTE FUNCTION quotations_guard();

CREATE FUNCTION quotation_items_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  qid uuid;
  st  text;
BEGIN
  IF TG_OP = 'DELETE' THEN qid := OLD.quotation_id; ELSE qid := NEW.quotation_id; END IF;
  SELECT status::text INTO st FROM quotations WHERE id = qid;

  -- Parent already gone: this is the cascade from deleting a DRAFT quotation.
  IF st IS NULL AND TG_OP = 'DELETE' THEN RETURN OLD; END IF;

  IF st IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'Items of quotation % cannot change: it is % (create a new revision)', qid, st
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.quotation_id <> NEW.quotation_id THEN
    RAISE EXCEPTION 'Quotation items cannot move between quotations' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER quotation_items_guard BEFORE INSERT OR UPDATE OR DELETE ON quotation_items
  FOR EACH ROW EXECUTE FUNCTION quotation_items_guard();
