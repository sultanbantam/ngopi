ALTER TABLE "notification_preferences"
  ADD COLUMN IF NOT EXISTS "checkin_reminder_enabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "checkin_reminder_time" TEXT NOT NULL DEFAULT '09:00',
  ADD COLUMN IF NOT EXISTS "checkin_reminder_timezone" TEXT NOT NULL DEFAULT 'Asia/Jakarta',
  ADD COLUMN IF NOT EXISTS "last_checkin_reminder_date" TEXT;

CREATE TABLE IF NOT EXISTS "notification_items" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'system',
    "event_type" TEXT NOT NULL,
    "channel_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "route_path" TEXT NOT NULL DEFAULT '/warkop',
    "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "dedup_key" TEXT,
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_items_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "notification_items_user_id_is_read_created_at_idx" ON "notification_items"("user_id", "is_read", "created_at");
CREATE INDEX IF NOT EXISTS "notification_items_user_id_created_at_idx" ON "notification_items"("user_id", "created_at");
