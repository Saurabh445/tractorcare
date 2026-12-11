-- Smart recommendations and admin messaging (docs/RECOMMENDATIONS_AND_MESSAGING.md). Additive only: new enums and
-- tables, and new nullable or defaulted columns on notifications (existing rows become category BOOKING, priority NORMAL).
-- CreateEnum
CREATE TYPE "message_category" AS ENUM ('BOOKING', 'MAINTENANCE', 'ENGINE_OIL', 'SPARE_PARTS', 'SEASONAL', 'SERVICE', 'OFFER', 'ANNOUNCEMENT', 'SERVICE_CAMP', 'URGENT');

-- CreateEnum
CREATE TYPE "message_priority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "campaign_kind" AS ENUM ('CUSTOM', 'RECOMMENDATION');

-- CreateEnum
CREATE TYPE "campaign_status" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'SCHEDULED', 'SENT', 'CANCELLED');

-- CreateEnum
CREATE TYPE "recommendation_basis" AS ENUM ('VERIFIED_TECHNICAL', 'SUPPLIED_DATA', 'MANUAL');

-- CreateEnum
CREATE TYPE "message_action" AS ENUM ('NONE', 'BOOK_SERVICE', 'VIEW_PARTS', 'EXPLORE_OIL', 'VIEW_DETAILS', 'VIEW_TRACTOR');

-- CreateEnum
CREATE TYPE "suggestion_status" AS ENUM ('PENDING', 'SENT', 'DISMISSED', 'OUTDATED');

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "archived_at" TIMESTAMPTZ(6),
ADD COLUMN     "basis" "recommendation_basis",
ADD COLUMN     "campaign_id" UUID,
ADD COLUMN     "category" "message_category" NOT NULL DEFAULT 'BOOKING',
ADD COLUMN     "click_action" TEXT,
ADD COLUMN     "clicked_at" TIMESTAMPTZ(6),
ADD COLUMN     "dedupe_key" TEXT,
ADD COLUMN     "delivered_at" TIMESTAMPTZ(6),
ADD COLUMN     "priority" "message_priority" NOT NULL DEFAULT 'NORMAL',
ADD COLUMN     "push_state" TEXT,
ADD COLUMN     "suggestion_id" UUID,
ADD COLUMN     "tractor_id" UUID;

-- CreateTable
CREATE TABLE "notification_campaigns" (
    "id" UUID NOT NULL,
    "kind" "campaign_kind" NOT NULL,
    "category" "message_category" NOT NULL,
    "priority" "message_priority" NOT NULL DEFAULT 'NORMAL',
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "image_file_id" UUID,
    "action" "message_action" NOT NULL DEFAULT 'NONE',
    "action_label" TEXT,
    "action_data" JSONB,
    "basis" "recommendation_basis" NOT NULL DEFAULT 'MANUAL',
    "is_promotional" BOOLEAN NOT NULL DEFAULT false,
    "audience" JSONB NOT NULL,
    "spare_part_id" UUID,
    "maintenance_task" "maintenance_task",
    "only_when_due" BOOLEAN NOT NULL DEFAULT false,
    "status" "campaign_status" NOT NULL DEFAULT 'DRAFT',
    "scheduled_for" TIMESTAMPTZ(6),
    "repeat_every_days" INTEGER,
    "repeat_until" TIMESTAMPTZ(6),
    "next_run_at" TIMESTAMPTZ(6),
    "run_count" INTEGER NOT NULL DEFAULT 0,
    "last_sent_at" TIMESTAMPTZ(6),
    "created_by_id" UUID NOT NULL,
    "updated_by_id" UUID,
    "submitted_at" TIMESTAMPTZ(6),
    "approved_by_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "cancelled_by_id" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_suggestions" (
    "id" UUID NOT NULL,
    "tractor_id" UUID NOT NULL,
    "task" "maintenance_task" NOT NULL,
    "due_key" TEXT NOT NULL,
    "due_status" TEXT NOT NULL,
    "due_at_hours" DECIMAL(9,1),
    "due_on" DATE,
    "basis" "recommendation_basis" NOT NULL,
    "rule_source" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" "suggestion_status" NOT NULL DEFAULT 'PENDING',
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "outdated_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "maintenance_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preferences" (
    "user_id" UUID NOT NULL,
    "promotional" BOOLEAN NOT NULL DEFAULT true,
    "maintenance" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE INDEX "notification_campaigns_status_next_run_at_idx" ON "notification_campaigns"("status", "next_run_at");

-- CreateIndex
CREATE INDEX "notification_campaigns_image_file_id_idx" ON "notification_campaigns"("image_file_id");

-- CreateIndex
CREATE INDEX "notification_campaigns_spare_part_id_idx" ON "notification_campaigns"("spare_part_id");

-- CreateIndex
CREATE INDEX "notification_campaigns_created_by_id_idx" ON "notification_campaigns"("created_by_id");

-- CreateIndex
CREATE INDEX "notification_campaigns_updated_by_id_idx" ON "notification_campaigns"("updated_by_id");

-- CreateIndex
CREATE INDEX "notification_campaigns_approved_by_id_idx" ON "notification_campaigns"("approved_by_id");

-- CreateIndex
CREATE INDEX "notification_campaigns_cancelled_by_id_idx" ON "notification_campaigns"("cancelled_by_id");

-- CreateIndex
CREATE INDEX "maintenance_suggestions_status_created_at_idx" ON "maintenance_suggestions"("status", "created_at");

-- CreateIndex
CREATE INDEX "maintenance_suggestions_decided_by_id_idx" ON "maintenance_suggestions"("decided_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "maintenance_suggestions_tractor_id_task_due_key_key" ON "maintenance_suggestions"("tractor_id", "task", "due_key");

-- CreateIndex
CREATE INDEX "notifications_campaign_id_idx" ON "notifications"("campaign_id");

-- CreateIndex
CREATE INDEX "notifications_suggestion_id_idx" ON "notifications"("suggestion_id");

-- CreateIndex
CREATE INDEX "notifications_tractor_id_idx" ON "notifications"("tractor_id");

-- CreateIndex
CREATE INDEX "notifications_push_state_idx" ON "notifications"("push_state");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_user_id_dedupe_key_key" ON "notifications"("user_id", "dedupe_key");

-- AddForeignKey
ALTER TABLE "notification_campaigns" ADD CONSTRAINT "notification_campaigns_image_file_id_fkey" FOREIGN KEY ("image_file_id") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_campaigns" ADD CONSTRAINT "notification_campaigns_spare_part_id_fkey" FOREIGN KEY ("spare_part_id") REFERENCES "spare_parts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_campaigns" ADD CONSTRAINT "notification_campaigns_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_campaigns" ADD CONSTRAINT "notification_campaigns_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_campaigns" ADD CONSTRAINT "notification_campaigns_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_campaigns" ADD CONSTRAINT "notification_campaigns_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_suggestions" ADD CONSTRAINT "maintenance_suggestions_tractor_id_fkey" FOREIGN KEY ("tractor_id") REFERENCES "tractors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_suggestions" ADD CONSTRAINT "maintenance_suggestions_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "notification_campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_suggestion_id_fkey" FOREIGN KEY ("suggestion_id") REFERENCES "maintenance_suggestions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_tractor_id_fkey" FOREIGN KEY ("tractor_id") REFERENCES "tractors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

