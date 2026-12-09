-- Phase 15: Transactional Outbox Events & Notification Deliveries
CREATE TABLE IF NOT EXISTS "domain_outbox_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "event_type" varchar(96) NOT NULL,
  "correlation_id" varchar(64),
  "idempotency_key" varchar(160) NOT NULL UNIQUE,
  "payload" jsonb NOT NULL,
  "status" varchar(24) NOT NULL DEFAULT 'PENDING',
  "attempts" integer NOT NULL DEFAULT 0,
  "last_error" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "dispatched_at" timestamptz
);

CREATE INDEX IF NOT EXISTS "idx_outbox_status_created"
  ON "domain_outbox_events" ("status", "created_at");

CREATE TABLE IF NOT EXISTS "notifications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "recipient_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "template_key" varchar(64) NOT NULL,
  "channel" varchar(24) NOT NULL,
  "title" varchar(200) NOT NULL,
  "body_text" text NOT NULL,
  "body_html" text,
  "idempotency_key" varchar(180) NOT NULL UNIQUE,
  "status" varchar(24) NOT NULL DEFAULT 'PENDING',
  "provider_message_id" varchar(160),
  "attempts" integer NOT NULL DEFAULT 0,
  "last_error" text,
  "read_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "sent_at" timestamptz
);

CREATE INDEX IF NOT EXISTS "idx_notifications_recipient_created"
  ON "notifications" ("recipient_user_id", "created_at");

CREATE INDEX IF NOT EXISTS "idx_notifications_status_created"
  ON "notifications" ("status", "created_at");
