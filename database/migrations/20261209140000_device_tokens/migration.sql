-- Device tokens: where a push message for a person's phone would be sent.
--
-- Notifications are stored in `notifications` and read by the apps (they ask the server every few seconds). A push
-- provider (Firebase Cloud Messaging for Android and web, APNs for iOS) needs to know which devices belong to whom;
-- this table is that list. It is written by `PUT /me/devices` when an app learns its push token, and revoked by
-- `POST /me/devices/revoke` on sign-out. Nothing SENDS pushes yet: that needs the owner's Firebase project and
-- credentials (docs/NOTIFICATIONS.md says exactly what is needed). A token belongs to one phone, so it is unique:
-- when a different person signs in on the same phone, the token moves to them.

CREATE TABLE IF NOT EXISTS "device_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "platform" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "app_version" TEXT,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_tokens_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "device_tokens_platform_check" CHECK ("platform" IN ('ANDROID', 'IOS', 'WEB')),
    CONSTRAINT "device_tokens_token_length_check" CHECK (char_length("token") BETWEEN 20 AND 4096)
);

CREATE UNIQUE INDEX IF NOT EXISTS "device_tokens_token_key" ON "device_tokens"("token");

CREATE INDEX IF NOT EXISTS "device_tokens_user_id_revoked_at_idx" ON "device_tokens"("user_id", "revoked_at");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'device_tokens_user_id_fkey') THEN
    ALTER TABLE "device_tokens" ADD CONSTRAINT "device_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
