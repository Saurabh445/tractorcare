-- Profile photos for customers, and the places people save in the location picker (Home, Farm...). Additive.
-- CreateEnum
CREATE TYPE "address_label" AS ENUM ('HOME', 'FARM', 'WORK', 'OTHER');

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "photo_file_id" UUID;

-- CreateTable
CREATE TABLE "saved_addresses" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "label" "address_label" NOT NULL,
    "name" TEXT,
    "address_line" TEXT NOT NULL,
    "village_town" TEXT,
    "district" TEXT,
    "state" TEXT,
    "pincode" TEXT,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "is_selected" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saved_addresses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "saved_addresses_user_id_idx" ON "saved_addresses"("user_id");

-- CreateIndex
CREATE INDEX "customers_photo_file_id_idx" ON "customers"("photo_file_id");

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_photo_file_id_fkey" FOREIGN KEY ("photo_file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_addresses" ADD CONSTRAINT "saved_addresses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- At most one selected place per person.
CREATE UNIQUE INDEX "saved_addresses_one_selected_key" ON "saved_addresses" ("user_id") WHERE "is_selected";
