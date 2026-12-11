-- CreateEnum
CREATE TYPE "request_kind" AS ENUM ('SERVICING', 'REPAIR', 'SPARE_PARTS', 'LUBRICANTS', 'OTHER');

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "customer_notes" TEXT,
ADD COLUMN     "request_kind" "request_kind" NOT NULL DEFAULT 'SERVICING';

-- AlterTable
ALTER TABLE "job_records" ADD COLUMN     "mechanic_confirm_note" TEXT,
ADD COLUMN     "mechanic_confirmed_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "tractor_models" ADD COLUMN     "image_file_id" UUID;

-- AlterTable
ALTER TABLE "tractors" ADD COLUMN     "purchase_year" INTEGER,
ADD COLUMN     "tractor_variant_id" UUID;

-- CreateTable
CREATE TABLE "spare_part_fitments" (
    "id" UUID NOT NULL,
    "spare_part_id" UUID NOT NULL,
    "tractor_model_id" UUID,
    "tractor_variant_id" UUID,
    "position" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "spare_part_fitments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tractor_variants" (
    "id" UUID NOT NULL,
    "model_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "drive_type" TEXT,
    "year_from" INTEGER,
    "year_to" INTEGER,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tractor_variants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tractor_specs" (
    "id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "engine_type" TEXT,
    "cylinders" INTEGER,
    "displacement_cc" INTEGER,
    "aspiration" TEXT,
    "cooling_system" TEXT,
    "engine_hp" DECIMAL(5,1),
    "pto_hp" DECIMAL(5,1),
    "rated_rpm" INTEGER,
    "max_torque_nm" INTEGER,
    "fuel_tank_litres" INTEGER,
    "air_filter" TEXT,
    "transmission_type" TEXT,
    "gearbox" TEXT,
    "forward_gears" INTEGER,
    "reverse_gears" INTEGER,
    "clutch" TEXT,
    "brakes" TEXT,
    "steering" TEXT,
    "lift_capacity_kg" INTEGER,
    "hydraulics" TEXT,
    "pto_type" TEXT,
    "front_tyre" TEXT,
    "rear_tyre" TEXT,
    "battery_voltage" INTEGER,
    "battery_capacity_ah" INTEGER,
    "electrical" TEXT,
    "weight_kg" INTEGER,
    "wheelbase_mm" INTEGER,
    "ground_clearance_mm" INTEGER,
    "extra" JSONB,
    "is_verified" BOOLEAN NOT NULL DEFAULT false,
    "source" TEXT,
    "notes" TEXT,
    "verified_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tractor_specs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "spare_part_fitments_spare_part_id_idx" ON "spare_part_fitments"("spare_part_id");

-- CreateIndex
CREATE INDEX "spare_part_fitments_tractor_model_id_idx" ON "spare_part_fitments"("tractor_model_id");

-- CreateIndex
CREATE INDEX "spare_part_fitments_tractor_variant_id_idx" ON "spare_part_fitments"("tractor_variant_id");

-- CreateIndex
CREATE INDEX "tractor_variants_model_id_idx" ON "tractor_variants"("model_id");

-- CreateIndex
CREATE UNIQUE INDEX "tractor_variants_model_id_name_key" ON "tractor_variants"("model_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "tractor_specs_variant_id_key" ON "tractor_specs"("variant_id");

-- CreateIndex
CREATE INDEX "tractor_models_image_file_id_idx" ON "tractor_models"("image_file_id");

-- CreateIndex
CREATE INDEX "tractors_tractor_variant_id_idx" ON "tractors"("tractor_variant_id");

-- AddForeignKey
ALTER TABLE "spare_part_fitments" ADD CONSTRAINT "spare_part_fitments_spare_part_id_fkey" FOREIGN KEY ("spare_part_id") REFERENCES "spare_parts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spare_part_fitments" ADD CONSTRAINT "spare_part_fitments_tractor_model_id_fkey" FOREIGN KEY ("tractor_model_id") REFERENCES "tractor_models"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spare_part_fitments" ADD CONSTRAINT "spare_part_fitments_tractor_variant_id_fkey" FOREIGN KEY ("tractor_variant_id") REFERENCES "tractor_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tractor_models" ADD CONSTRAINT "tractor_models_image_file_id_fkey" FOREIGN KEY ("image_file_id") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tractors" ADD CONSTRAINT "tractors_tractor_variant_id_fkey" FOREIGN KEY ("tractor_variant_id") REFERENCES "tractor_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tractor_variants" ADD CONSTRAINT "tractor_variants_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "tractor_models"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tractor_specs" ADD CONSTRAINT "tractor_specs_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "tractor_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
