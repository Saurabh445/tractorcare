-- CreateEnum
CREATE TYPE "verification_status" AS ENUM ('UNVERIFIED', 'NEEDS_REVIEW', 'VERIFIED');

-- CreateEnum
CREATE TYPE "import_run_status" AS ENUM ('COMPLETED', 'COMPLETED_WITH_ISSUES', 'FAILED');

-- CreateEnum
CREATE TYPE "import_issue_severity" AS ENUM ('INFO', 'WARNING', 'ERROR');

-- CreateEnum
CREATE TYPE "model_match_tier" AS ENUM ('EXACT', 'FAMILY', 'GROUP', 'UNMATCHED');

-- CreateEnum
CREATE TYPE "part_reference_kind" AS ENUM ('OEM', 'AFTERMARKET', 'INTERCHANGE');

-- CreateEnum
CREATE TYPE "filter_category" AS ENUM ('ENGINE_OIL', 'FUEL', 'HYDRAULIC', 'AIR', 'KIT');

-- CreateEnum
CREATE TYPE "fluid_kind" AS ENUM ('ENGINE_OIL', 'TRANSMISSION_HYDRAULIC_OIL', 'GEAR_OIL', 'STEERING_OIL', 'COOLANT');

-- CreateEnum
CREATE TYPE "maintenance_task" AS ENUM ('ENGINE_OIL_CHANGE', 'OIL_FILTER', 'FUEL_FILTER', 'HYDRAULIC_OIL', 'HYDRAULIC_FILTER', 'AIR_FILTER', 'GEAR_OIL', 'STEERING_OIL', 'COOLANT', 'INSPECTION');

-- CreateEnum
CREATE TYPE "hour_source" AS ENUM ('CUSTOMER', 'MECHANIC', 'ADMIN');

-- AlterTable
ALTER TABLE "tractor_brands" ADD COLUMN     "manufacturer" TEXT;

-- AlterTable
ALTER TABLE "tractor_models" ADD COLUMN     "import_run_id" UUID,
ADD COLUMN     "name_derived" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "name_note" TEXT,
ADD COLUMN     "series_id" UUID,
ADD COLUMN     "source_file" TEXT,
ADD COLUMN     "source_row" INTEGER,
ADD COLUMN     "source_sheet" TEXT,
ADD COLUMN     "source_text" TEXT,
ADD COLUMN     "verification_status" "verification_status" NOT NULL DEFAULT 'UNVERIFIED';

-- AlterTable
ALTER TABLE "tractors" ADD COLUMN     "drive_type" TEXT,
ADD COLUMN     "engine_hours_updated_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "import_runs" (
    "id" UUID NOT NULL,
    "dataset" TEXT NOT NULL,
    "source_file" TEXT NOT NULL,
    "source_sha256" TEXT NOT NULL,
    "status" "import_run_status" NOT NULL,
    "dry_run" BOOLEAN NOT NULL DEFAULT false,
    "actor_user_id" UUID,
    "rows_read" INTEGER NOT NULL DEFAULT 0,
    "created" INTEGER NOT NULL DEFAULT 0,
    "updated" INTEGER NOT NULL DEFAULT 0,
    "unchanged" INTEGER NOT NULL DEFAULT 0,
    "skipped_verified" INTEGER NOT NULL DEFAULT 0,
    "issue_count" INTEGER NOT NULL DEFAULT 0,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),

    CONSTRAINT "import_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_run_sheets" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "sheet" TEXT NOT NULL,
    "rows_declared" INTEGER NOT NULL,
    "rows_with_data" INTEGER NOT NULL,
    "rows_imported" INTEGER NOT NULL,
    "role" TEXT NOT NULL,

    CONSTRAINT "import_run_sheets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_issues" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "sheet" TEXT NOT NULL,
    "row_number" INTEGER,
    "severity" "import_issue_severity" NOT NULL,
    "code" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import_issues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tractor_series" (
    "id" UUID NOT NULL,
    "brand_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "hp_min" DECIMAL(5,1),
    "hp_max" DECIMAL(5,1),
    "drive_types" TEXT,
    "offers_2wd" BOOLEAN NOT NULL DEFAULT false,
    "offers_4wd" BOOLEAN NOT NULL DEFAULT false,
    "segment" TEXT,
    "verification_status" "verification_status" NOT NULL DEFAULT 'UNVERIFIED',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "source_file" TEXT,
    "source_sheet" TEXT,
    "source_row" INTEGER,
    "import_run_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tractor_series_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "filter_entries" (
    "id" UUID NOT NULL,
    "brand_id" UUID,
    "brand_text" TEXT NOT NULL,
    "models_text" TEXT NOT NULL,
    "models_qualifier" TEXT,
    "category" "filter_category" NOT NULL,
    "category_text" TEXT NOT NULL,
    "type_text" TEXT,
    "oem_text" TEXT,
    "aftermarket_text" TEXT,
    "interchange_text" TEXT,
    "approx_price" DECIMAL(12,2),
    "notes_text" TEXT,
    "interval_hours_min" INTEGER,
    "interval_hours_max" INTEGER,
    "spare_part_id" UUID,
    "verification_status" "verification_status" NOT NULL DEFAULT 'UNVERIFIED',
    "verification_note" TEXT,
    "verified_at" TIMESTAMPTZ(6),
    "verified_by_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "source_file" TEXT,
    "source_sheet" TEXT,
    "source_row" INTEGER,
    "import_run_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "filter_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "filter_part_references" (
    "id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "kind" "part_reference_kind" NOT NULL,
    "brand" TEXT,
    "part_number" TEXT,
    "description" TEXT,
    "price_hint" DECIMAL(12,2),
    "note" TEXT,
    "in_set" BOOLEAN NOT NULL DEFAULT false,
    "sequence" INTEGER NOT NULL,
    "raw_text" TEXT NOT NULL,

    CONSTRAINT "filter_part_references_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "filter_fitments" (
    "id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "tractor_brand_id" UUID,
    "tractor_model_id" UUID,
    "tier" "model_match_tier" NOT NULL,
    "is_manual" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,

    CONSTRAINT "filter_fitments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fluid_groups" (
    "id" UUID NOT NULL,
    "brand_text" TEXT NOT NULL,
    "models_text" TEXT NOT NULL,
    "models_qualifier" TEXT,
    "notes_text" TEXT,
    "verification_status" "verification_status" NOT NULL DEFAULT 'UNVERIFIED',
    "verification_note" TEXT,
    "verified_at" TIMESTAMPTZ(6),
    "verified_by_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "source_file" TEXT,
    "source_sheet" TEXT,
    "source_row" INTEGER,
    "import_run_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fluid_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fluid_group_models" (
    "id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "tractor_brand_id" UUID,
    "tractor_model_id" UUID,
    "tier" "model_match_tier" NOT NULL,
    "is_manual" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,

    CONSTRAINT "fluid_group_models_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fluid_capacities" (
    "id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "kind" "fluid_kind" NOT NULL,
    "label" TEXT,
    "grade_text" TEXT,
    "litres_min" DECIMAL(6,2),
    "litres_max" DECIMAL(6,2),
    "not_applicable" BOOLEAN NOT NULL DEFAULT false,
    "interval_hours_min" INTEGER,
    "interval_hours_max" INTEGER,
    "raw_text" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,

    CONSTRAINT "fluid_capacities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_schedules" (
    "id" UUID NOT NULL,
    "task" "maintenance_task" NOT NULL,
    "label" TEXT NOT NULL,
    "grade_text" TEXT,
    "interval_hours_min" INTEGER,
    "interval_hours_max" INTEGER,
    "interval_months" INTEGER,
    "interval_text" TEXT,
    "rule_text" TEXT,
    "fitment_check" TEXT,
    "cross_reference" TEXT,
    "verification_status" "verification_status" NOT NULL DEFAULT 'UNVERIFIED',
    "verification_note" TEXT,
    "verified_at" TIMESTAMPTZ(6),
    "verified_by_id" UUID,
    "source_file" TEXT,
    "source_sheet" TEXT,
    "source_row" INTEGER,
    "import_run_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "maintenance_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tractor_hour_readings" (
    "id" UUID NOT NULL,
    "tractor_id" UUID NOT NULL,
    "hours" DECIMAL(9,1) NOT NULL,
    "source" "hour_source" NOT NULL,
    "recorded_by_id" UUID,
    "booking_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tractor_hour_readings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tractor_service_records" (
    "id" UUID NOT NULL,
    "tractor_id" UUID NOT NULL,
    "booking_id" UUID,
    "task" "maintenance_task",
    "description" TEXT NOT NULL,
    "part_number" TEXT,
    "spare_part_id" UUID,
    "performed_on" DATE NOT NULL,
    "engine_hours" DECIMAL(9,1),
    "recorded_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tractor_service_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "import_runs_started_at_idx" ON "import_runs"("started_at");

-- CreateIndex
CREATE INDEX "import_runs_actor_user_id_idx" ON "import_runs"("actor_user_id");

-- CreateIndex
CREATE INDEX "import_run_sheets_run_id_idx" ON "import_run_sheets"("run_id");

-- CreateIndex
CREATE INDEX "import_issues_run_id_severity_idx" ON "import_issues"("run_id", "severity");

-- CreateIndex
CREATE INDEX "tractor_series_import_run_id_idx" ON "tractor_series"("import_run_id");

-- CreateIndex
CREATE UNIQUE INDEX "tractor_series_brand_id_name_key" ON "tractor_series"("brand_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "filter_entries_spare_part_id_key" ON "filter_entries"("spare_part_id");

-- CreateIndex
CREATE INDEX "filter_entries_brand_id_category_idx" ON "filter_entries"("brand_id", "category");

-- CreateIndex
CREATE INDEX "filter_entries_import_run_id_idx" ON "filter_entries"("import_run_id");

-- CreateIndex
CREATE INDEX "filter_entries_verified_by_id_idx" ON "filter_entries"("verified_by_id");

-- CreateIndex
CREATE INDEX "filter_part_references_entry_id_kind_idx" ON "filter_part_references"("entry_id", "kind");

-- CreateIndex
CREATE INDEX "filter_part_references_part_number_idx" ON "filter_part_references"("part_number");

-- CreateIndex
CREATE INDEX "filter_fitments_entry_id_idx" ON "filter_fitments"("entry_id");

-- CreateIndex
CREATE INDEX "filter_fitments_tractor_model_id_tier_idx" ON "filter_fitments"("tractor_model_id", "tier");

-- CreateIndex
CREATE INDEX "filter_fitments_tractor_brand_id_idx" ON "filter_fitments"("tractor_brand_id");

-- CreateIndex
CREATE INDEX "fluid_groups_import_run_id_idx" ON "fluid_groups"("import_run_id");

-- CreateIndex
CREATE INDEX "fluid_groups_verified_by_id_idx" ON "fluid_groups"("verified_by_id");

-- CreateIndex
CREATE INDEX "fluid_group_models_group_id_idx" ON "fluid_group_models"("group_id");

-- CreateIndex
CREATE INDEX "fluid_group_models_tractor_model_id_tier_idx" ON "fluid_group_models"("tractor_model_id", "tier");

-- CreateIndex
CREATE INDEX "fluid_group_models_tractor_brand_id_idx" ON "fluid_group_models"("tractor_brand_id");

-- CreateIndex
CREATE INDEX "fluid_capacities_group_id_kind_idx" ON "fluid_capacities"("group_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "maintenance_schedules_task_key" ON "maintenance_schedules"("task");

-- CreateIndex
CREATE INDEX "maintenance_schedules_import_run_id_idx" ON "maintenance_schedules"("import_run_id");

-- CreateIndex
CREATE INDEX "maintenance_schedules_verified_by_id_idx" ON "maintenance_schedules"("verified_by_id");

-- CreateIndex
CREATE INDEX "tractor_hour_readings_tractor_id_created_at_idx" ON "tractor_hour_readings"("tractor_id", "created_at");

-- CreateIndex
CREATE INDEX "tractor_hour_readings_recorded_by_id_idx" ON "tractor_hour_readings"("recorded_by_id");

-- CreateIndex
CREATE INDEX "tractor_hour_readings_booking_id_idx" ON "tractor_hour_readings"("booking_id");

-- CreateIndex
CREATE INDEX "tractor_service_records_tractor_id_performed_on_idx" ON "tractor_service_records"("tractor_id", "performed_on");

-- CreateIndex
CREATE INDEX "tractor_service_records_booking_id_idx" ON "tractor_service_records"("booking_id");

-- CreateIndex
CREATE INDEX "tractor_service_records_spare_part_id_idx" ON "tractor_service_records"("spare_part_id");

-- CreateIndex
CREATE INDEX "tractor_service_records_recorded_by_id_idx" ON "tractor_service_records"("recorded_by_id");

-- CreateIndex
CREATE INDEX "tractor_models_series_id_idx" ON "tractor_models"("series_id");

-- CreateIndex
CREATE INDEX "tractor_models_import_run_id_idx" ON "tractor_models"("import_run_id");

-- AddForeignKey
ALTER TABLE "import_runs" ADD CONSTRAINT "import_runs_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_run_sheets" ADD CONSTRAINT "import_run_sheets_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "import_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_issues" ADD CONSTRAINT "import_issues_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "import_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tractor_series" ADD CONSTRAINT "tractor_series_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "tractor_brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tractor_series" ADD CONSTRAINT "tractor_series_import_run_id_fkey" FOREIGN KEY ("import_run_id") REFERENCES "import_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "filter_entries" ADD CONSTRAINT "filter_entries_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "tractor_brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "filter_entries" ADD CONSTRAINT "filter_entries_spare_part_id_fkey" FOREIGN KEY ("spare_part_id") REFERENCES "spare_parts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "filter_entries" ADD CONSTRAINT "filter_entries_verified_by_id_fkey" FOREIGN KEY ("verified_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "filter_entries" ADD CONSTRAINT "filter_entries_import_run_id_fkey" FOREIGN KEY ("import_run_id") REFERENCES "import_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "filter_part_references" ADD CONSTRAINT "filter_part_references_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "filter_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "filter_fitments" ADD CONSTRAINT "filter_fitments_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "filter_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "filter_fitments" ADD CONSTRAINT "filter_fitments_tractor_brand_id_fkey" FOREIGN KEY ("tractor_brand_id") REFERENCES "tractor_brands"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "filter_fitments" ADD CONSTRAINT "filter_fitments_tractor_model_id_fkey" FOREIGN KEY ("tractor_model_id") REFERENCES "tractor_models"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fluid_groups" ADD CONSTRAINT "fluid_groups_verified_by_id_fkey" FOREIGN KEY ("verified_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fluid_groups" ADD CONSTRAINT "fluid_groups_import_run_id_fkey" FOREIGN KEY ("import_run_id") REFERENCES "import_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fluid_group_models" ADD CONSTRAINT "fluid_group_models_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "fluid_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fluid_group_models" ADD CONSTRAINT "fluid_group_models_tractor_brand_id_fkey" FOREIGN KEY ("tractor_brand_id") REFERENCES "tractor_brands"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fluid_group_models" ADD CONSTRAINT "fluid_group_models_tractor_model_id_fkey" FOREIGN KEY ("tractor_model_id") REFERENCES "tractor_models"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fluid_capacities" ADD CONSTRAINT "fluid_capacities_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "fluid_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_schedules" ADD CONSTRAINT "maintenance_schedules_verified_by_id_fkey" FOREIGN KEY ("verified_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_schedules" ADD CONSTRAINT "maintenance_schedules_import_run_id_fkey" FOREIGN KEY ("import_run_id") REFERENCES "import_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tractor_hour_readings" ADD CONSTRAINT "tractor_hour_readings_tractor_id_fkey" FOREIGN KEY ("tractor_id") REFERENCES "tractors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tractor_hour_readings" ADD CONSTRAINT "tractor_hour_readings_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tractor_hour_readings" ADD CONSTRAINT "tractor_hour_readings_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tractor_service_records" ADD CONSTRAINT "tractor_service_records_tractor_id_fkey" FOREIGN KEY ("tractor_id") REFERENCES "tractors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tractor_service_records" ADD CONSTRAINT "tractor_service_records_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tractor_service_records" ADD CONSTRAINT "tractor_service_records_spare_part_id_fkey" FOREIGN KEY ("spare_part_id") REFERENCES "spare_parts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tractor_service_records" ADD CONSTRAINT "tractor_service_records_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tractor_models" ADD CONSTRAINT "tractor_models_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "tractor_series"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tractor_models" ADD CONSTRAINT "tractor_models_import_run_id_fkey" FOREIGN KEY ("import_run_id") REFERENCES "import_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------------------------------------------------
-- Hand-written rules Prisma cannot model (docs/TRACTOR_INTELLIGENCE.md).
-- ---------------------------------------------------------------------------------------------------------------------

-- A record may only be called VERIFIED when someone said when, and what it was checked against (a note or link).
ALTER TABLE "filter_entries" ADD CONSTRAINT "filter_entries_verified_needs_note_check"
  CHECK ("verification_status" <> 'VERIFIED' OR ("verified_at" IS NOT NULL AND char_length(btrim(coalesce("verification_note", ''))) > 0));
ALTER TABLE "fluid_groups" ADD CONSTRAINT "fluid_groups_verified_needs_note_check"
  CHECK ("verification_status" <> 'VERIFIED' OR ("verified_at" IS NOT NULL AND char_length(btrim(coalesce("verification_note", ''))) > 0));
ALTER TABLE "maintenance_schedules" ADD CONSTRAINT "maintenance_schedules_verified_needs_note_check"
  CHECK ("verification_status" <> 'VERIFIED' OR ("verified_at" IS NOT NULL AND char_length(btrim(coalesce("verification_note", ''))) > 0));

-- A fitment is either tied to a model (EXACT, FAMILY) or it is not (GROUP, UNMATCHED). Nothing in between.
ALTER TABLE "filter_fitments" ADD CONSTRAINT "filter_fitments_tier_check"
  CHECK (("tier" IN ('EXACT', 'FAMILY') AND "tractor_model_id" IS NOT NULL) OR ("tier" IN ('GROUP', 'UNMATCHED') AND "tractor_model_id" IS NULL));
ALTER TABLE "fluid_group_models" ADD CONSTRAINT "fluid_group_models_tier_check"
  CHECK (("tier" IN ('EXACT', 'FAMILY') AND "tractor_model_id" IS NOT NULL) OR ("tier" IN ('GROUP', 'UNMATCHED') AND "tractor_model_id" IS NULL));

-- A reference is a code, a description, or both: never nothing.
ALTER TABLE "filter_part_references" ADD CONSTRAINT "filter_part_references_content_check"
  CHECK ("part_number" IS NOT NULL OR "description" IS NOT NULL);

-- Numbers that make sense. Blank means "not given", so these only constrain what is present.
ALTER TABLE "tractor_series" ADD CONSTRAINT "tractor_series_hp_range_check"
  CHECK (("hp_min" IS NULL OR "hp_min" > 0) AND ("hp_max" IS NULL OR "hp_max" > 0) AND ("hp_min" IS NULL OR "hp_max" IS NULL OR "hp_min" <= "hp_max"));
ALTER TABLE "filter_entries" ADD CONSTRAINT "filter_entries_numbers_check"
  CHECK (("approx_price" IS NULL OR "approx_price" >= 0) AND ("interval_hours_min" IS NULL OR "interval_hours_min" > 0)
    AND ("interval_hours_max" IS NULL OR "interval_hours_max" > 0) AND ("interval_hours_min" IS NULL OR "interval_hours_max" IS NULL OR "interval_hours_min" <= "interval_hours_max"));
ALTER TABLE "filter_part_references" ADD CONSTRAINT "filter_part_references_price_check" CHECK ("price_hint" IS NULL OR "price_hint" >= 0);
ALTER TABLE "fluid_capacities" ADD CONSTRAINT "fluid_capacities_numbers_check"
  CHECK (("litres_min" IS NULL OR "litres_min" > 0) AND ("litres_max" IS NULL OR "litres_max" > 0) AND ("litres_min" IS NULL OR "litres_max" IS NULL OR "litres_min" <= "litres_max")
    AND ("interval_hours_min" IS NULL OR "interval_hours_min" > 0) AND ("interval_hours_max" IS NULL OR "interval_hours_max" > 0)
    AND ("interval_hours_min" IS NULL OR "interval_hours_max" IS NULL OR "interval_hours_min" <= "interval_hours_max"));
ALTER TABLE "maintenance_schedules" ADD CONSTRAINT "maintenance_schedules_numbers_check"
  CHECK (("interval_hours_min" IS NULL OR "interval_hours_min" > 0) AND ("interval_hours_max" IS NULL OR "interval_hours_max" > 0)
    AND ("interval_hours_min" IS NULL OR "interval_hours_max" IS NULL OR "interval_hours_min" <= "interval_hours_max") AND ("interval_months" IS NULL OR "interval_months" > 0));
ALTER TABLE "tractor_hour_readings" ADD CONSTRAINT "tractor_hour_readings_hours_check" CHECK ("hours" >= 0);
ALTER TABLE "tractor_service_records" ADD CONSTRAINT "tractor_service_records_hours_check" CHECK ("engine_hours" IS NULL OR "engine_hours" >= 0);
ALTER TABLE "tractors" ADD CONSTRAINT "tractors_drive_type_check" CHECK ("drive_type" IS NULL OR "drive_type" IN ('2WD', '4WD'));
ALTER TABLE "import_runs" ADD CONSTRAINT "import_runs_dataset_check" CHECK ("dataset" IN ('BRANDS_MODELS', 'FILTERS', 'FLUIDS'));
ALTER TABLE "import_run_sheets" ADD CONSTRAINT "import_run_sheets_role_check" CHECK ("role" IN ('DATA', 'CROSS_CHECK', 'IGNORED'));
