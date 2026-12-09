-- Migration 0002: CBT Engine (Phase 9), Historical Analytics (Phase 10),
-- Prediction Engine (Phase 11), Student Mastery (Phase 12), Billing (Phase 13), Offline Sync (Phase 14)

CREATE TABLE IF NOT EXISTS "exam_configs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "slug" varchar(80) NOT NULL UNIQUE,
  "title" varchar(160) NOT NULL,
  "subject_id" uuid NOT NULL REFERENCES "subjects"("id") ON DELETE RESTRICT,
  "mode" varchar(32) DEFAULT 'timed_mock' NOT NULL,
  "duration_seconds" integer NOT NULL CHECK ("duration_seconds" >= 60),
  "question_count" integer NOT NULL CHECK ("question_count" >= 1),
  "pass_mark_percent" integer DEFAULT 50 NOT NULL,
  "topic_filter_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "is_deterministic_seeded" boolean DEFAULT true NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_exam_configs_subject_active" ON "exam_configs" ("subject_id", "is_active");

CREATE TABLE IF NOT EXISTS "exam_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "config_id" uuid NOT NULL REFERENCES "exam_configs"("id") ON DELETE RESTRICT,
  "student_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "subject_id" uuid NOT NULL REFERENCES "subjects"("id") ON DELETE RESTRICT,
  "status" varchar(24) DEFAULT 'CREATED' NOT NULL,
  "selection_seed" varchar(128) NOT NULL,
  "duration_seconds" integer NOT NULL,
  "started_at" timestamptz,
  "expires_at" timestamptz,
  "submitted_at" timestamptz,
  "graded_at" timestamptz,
  "total_questions" integer DEFAULT 0 NOT NULL,
  "answered_count" integer DEFAULT 0 NOT NULL,
  "correct_count" integer,
  "score_percent" double precision,
  "utme_scaled_score" integer,
  "lock_version" integer DEFAULT 1 NOT NULL,
  "client_mode" varchar(16) DEFAULT 'online' NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_exam_sessions_student_created" ON "exam_sessions" ("student_id", "created_at");
CREATE INDEX IF NOT EXISTS "idx_exam_sessions_status_expires" ON "exam_sessions" ("status", "expires_at");

CREATE TABLE IF NOT EXISTS "exam_session_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "session_id" uuid NOT NULL REFERENCES "exam_sessions"("id") ON DELETE CASCADE,
  "question_id" uuid NOT NULL REFERENCES "questions"("id") ON DELETE RESTRICT,
  "question_version_id" uuid NOT NULL REFERENCES "question_versions"("id") ON DELETE RESTRICT,
  "position" integer NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "uq_exam_session_item_pos" ON "exam_session_items" ("session_id", "position");
CREATE UNIQUE INDEX IF NOT EXISTS "uq_exam_session_item_q" ON "exam_session_items" ("session_id", "question_id");

CREATE TABLE IF NOT EXISTS "exam_answers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "session_id" uuid NOT NULL REFERENCES "exam_sessions"("id") ON DELETE CASCADE,
  "question_id" uuid NOT NULL REFERENCES "questions"("id") ON DELETE RESTRICT,
  "selected_option" varchar(1),
  "is_flagged" boolean DEFAULT false NOT NULL,
  "time_spent_seconds" integer DEFAULT 0 NOT NULL,
  "idempotency_key" varchar(128) NOT NULL,
  "is_correct" boolean,
  "answered_at" timestamptz DEFAULT now() NOT NULL,
  "lock_version" integer DEFAULT 1 NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "uq_exam_answers_session_q" ON "exam_answers" ("session_id", "question_id");
CREATE INDEX IF NOT EXISTS "idx_exam_answers_idempotency" ON "exam_answers" ("session_id", "idempotency_key");

CREATE TABLE IF NOT EXISTS "analytics_datasets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "dataset_version" varchar(64) NOT NULL,
  "calculation_version" varchar(32) NOT NULL,
  "subject_id" uuid NOT NULL REFERENCES "subjects"("id") ON DELETE CASCADE,
  "min_year" integer NOT NULL,
  "max_year" integer NOT NULL,
  "missing_years" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "total_observed_questions" integer DEFAULT 0 NOT NULL,
  "source_checksum" varchar(64) NOT NULL,
  "pipeline_engine" varchar(32) DEFAULT 'sql_ts_fallback' NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_analytics_datasets_subject_created" ON "analytics_datasets" ("subject_id", "created_at");

CREATE TABLE IF NOT EXISTS "historical_topic_metrics" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "dataset_id" uuid NOT NULL REFERENCES "analytics_datasets"("id") ON DELETE CASCADE,
  "subject_id" uuid NOT NULL REFERENCES "subjects"("id") ON DELETE CASCADE,
  "topic_id" uuid NOT NULL REFERENCES "syllabus_topics"("id") ON DELETE CASCADE,
  "observed_years_count" integer NOT NULL,
  "missing_years_count" integer NOT NULL,
  "total_question_count" integer NOT NULL,
  "mean_questions_per_observed_year" double precision NOT NULL,
  "std_dev_questions" double precision NOT NULL,
  "share_of_total_percent" double precision NOT NULL,
  "linear_trend_slope" double precision NOT NULL,
  "easy_share_percent" double precision NOT NULL,
  "medium_share_percent" double precision NOT NULL,
  "hard_share_percent" double precision NOT NULL,
  "last_appeared_year" integer,
  "yearly_series" jsonb NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "uq_hist_topic_metrics_dataset_topic" ON "historical_topic_metrics" ("dataset_id", "topic_id");
CREATE INDEX IF NOT EXISTS "idx_hist_topic_metrics_subject" ON "historical_topic_metrics" ("subject_id", "share_of_total_percent");

CREATE TABLE IF NOT EXISTS "prediction_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "subject_id" uuid NOT NULL REFERENCES "subjects"("id") ON DELETE CASCADE,
  "dataset_id" uuid NOT NULL REFERENCES "analytics_datasets"("id") ON DELETE CASCADE,
  "target_exam_year" integer NOT NULL,
  "strategy_key" varchar(64) NOT NULL,
  "model_version" varchar(64) NOT NULL,
  "random_seed" integer DEFAULT 42 NOT NULL,
  "backtest_metrics" jsonb NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_prediction_runs_subject_created" ON "prediction_runs" ("subject_id", "created_at");

CREATE TABLE IF NOT EXISTS "topic_predictions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "run_id" uuid NOT NULL REFERENCES "prediction_runs"("id") ON DELETE CASCADE,
  "topic_id" uuid NOT NULL REFERENCES "syllabus_topics"("id") ON DELETE CASCADE,
  "raw_score" double precision NOT NULL,
  "calibrated_probability" double precision NOT NULL CHECK ("calibrated_probability" >= 0 AND "calibrated_probability" <= 1),
  "expected_question_share_percent" double precision NOT NULL,
  "rank_position" integer NOT NULL,
  "evidence" jsonb NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "uq_topic_predictions_run_topic" ON "topic_predictions" ("run_id", "topic_id");
CREATE INDEX IF NOT EXISTS "idx_topic_predictions_rank" ON "topic_predictions" ("run_id", "rank_position");

CREATE TABLE IF NOT EXISTS "student_topic_mastery" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "student_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "subject_id" uuid NOT NULL REFERENCES "subjects"("id") ON DELETE CASCADE,
  "topic_id" uuid NOT NULL REFERENCES "syllabus_topics"("id") ON DELETE CASCADE,
  "attempts_count" integer DEFAULT 0 NOT NULL,
  "correct_count" integer DEFAULT 0 NOT NULL,
  "avg_time_seconds" double precision DEFAULT 0 NOT NULL,
  "raw_accuracy" double precision DEFAULT 0 NOT NULL,
  "mastery_score" double precision DEFAULT 0.5 NOT NULL,
  "confidence_lower" double precision DEFAULT 0.05 NOT NULL,
  "confidence_upper" double precision DEFAULT 0.95 NOT NULL,
  "uncertainty_width" double precision DEFAULT 0.9 NOT NULL,
  "confidence_level" varchar(32) DEFAULT 'INSUFFICIENT_DATA' NOT NULL,
  "scoring_strategy_key" varchar(32) DEFAULT 'confidence_weighted' NOT NULL,
  "last_practiced_at" timestamptz,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "uq_student_topic_mastery" ON "student_topic_mastery" ("student_id", "topic_id");
CREATE INDEX IF NOT EXISTS "idx_student_mastery_subject" ON "student_topic_mastery" ("student_id", "subject_id");

CREATE TABLE IF NOT EXISTS "subscription_plans" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "code" varchar(32) NOT NULL UNIQUE,
  "name" varchar(120) NOT NULL,
  "description" text NOT NULL,
  "price_ngn_kobo" integer NOT NULL,
  "billing_interval_days" integer DEFAULT 30 NOT NULL,
  "max_offline_packs" integer DEFAULT 1 NOT NULL,
  "daily_cbt_session_limit" integer DEFAULT 5 NOT NULL,
  "includes_predictions" boolean DEFAULT true NOT NULL,
  "includes_mastery_engine" boolean DEFAULT true NOT NULL,
  "offline_grace_days" integer DEFAULT 3 NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL
);

CREATE TABLE IF NOT EXISTS "subscriptions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "plan_id" uuid NOT NULL REFERENCES "subscription_plans"("id") ON DELETE RESTRICT,
  "plan_code" varchar(32) NOT NULL,
  "status" varchar(24) DEFAULT 'PENDING' NOT NULL,
  "provider" varchar(32) NOT NULL,
  "provider_subscription_code" varchar(128),
  "current_period_start" timestamptz NOT NULL,
  "current_period_end" timestamptz NOT NULL,
  "cancel_at_period_end" boolean DEFAULT false NOT NULL,
  "lock_version" integer DEFAULT 1 NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_subscriptions_user_status" ON "subscriptions" ("user_id", "status");

CREATE TABLE IF NOT EXISTS "payment_transactions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "subscription_id" uuid REFERENCES "subscriptions"("id") ON DELETE SET NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "provider" varchar(32) NOT NULL,
  "idempotency_key" varchar(128) NOT NULL UNIQUE,
  "provider_reference" varchar(128) NOT NULL UNIQUE,
  "amount_ngn_kobo" integer NOT NULL,
  "currency" varchar(8) DEFAULT 'NGN' NOT NULL,
  "status" varchar(24) DEFAULT 'INITIALIZED' NOT NULL,
  "authorization_url" text,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_payment_tx_user_created" ON "payment_transactions" ("user_id", "created_at");

CREATE TABLE IF NOT EXISTS "payment_webhook_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "provider" varchar(32) NOT NULL,
  "external_event_id" varchar(160) NOT NULL,
  "event_type" varchar(80) NOT NULL,
  "signature_verified" boolean DEFAULT false NOT NULL,
  "processing_status" varchar(32) DEFAULT 'RECEIVED' NOT NULL,
  "raw_payload" text NOT NULL,
  "error_message" text,
  "received_at" timestamptz DEFAULT now() NOT NULL,
  "processed_at" timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS "uq_webhook_provider_event" ON "payment_webhook_events" ("provider", "external_event_id");

CREATE TABLE IF NOT EXISTS "offline_sync_receipts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "operation_id" varchar(128) NOT NULL,
  "operation_type" varchar(48) NOT NULL,
  "entity_id" varchar(128) NOT NULL,
  "status" varchar(24) NOT NULL,
  "server_version" integer,
  "processed_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "uq_offline_sync_user_op" ON "offline_sync_receipts" ("user_id", "operation_id");
