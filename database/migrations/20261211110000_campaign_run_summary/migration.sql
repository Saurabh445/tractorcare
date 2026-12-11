-- What a campaign's last run did (targeted, sent, duplicates skipped, opted out, incompatible, not due). Additive.
ALTER TABLE "notification_campaigns" ADD COLUMN IF NOT EXISTS "last_run_summary" JSONB;
