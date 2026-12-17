CREATE TABLE "job_dead_letters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"queue_name" varchar(64) NOT NULL,
	"idempotency_key" varchar(180) NOT NULL,
	"payload" jsonb NOT NULL,
	"error_message" text NOT NULL,
	"attempts_made" integer DEFAULT 1 NOT NULL,
	"retried_at" timestamp with time zone,
	"failed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_job_dlq_queue_name" CHECK ("job_dead_letters"."queue_name" IN ('extraction-jobs', 'media-processing', 'notifications-dispatch', 'analytics-recompute')),
	CONSTRAINT "chk_job_dlq_attempts_positive" CHECK ("job_dead_letters"."attempts_made" >= 1)
);
--> statement-breakpoint
CREATE TABLE "offline_pack_downloads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"pack_version" varchar(64) NOT NULL,
	"question_count" integer DEFAULT 0 NOT NULL,
	"downloaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "chk_offline_pack_q_count_non_negative" CHECK ("offline_pack_downloads"."question_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "study_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"note_key" varchar(128) NOT NULL,
	"subject_id" uuid,
	"topic_id" uuid,
	"title" varchar(200) DEFAULT '' NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"lock_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_study_notes_lock_version_positive" CHECK ("study_notes"."lock_version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "verification_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"purpose" varchar(32) NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "verification_tokens_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "chk_verification_tokens_purpose" CHECK ("verification_tokens"."purpose" IN ('email_verify', 'password_reset'))
);
--> statement-breakpoint
ALTER TABLE "domain_outbox_events" ADD COLUMN "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "extraction_jobs" ADD COLUMN "content_type" varchar(64) DEFAULT 'text/plain' NOT NULL;--> statement-breakpoint
ALTER TABLE "extraction_jobs" ADD COLUMN "source_byte_size" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "extraction_jobs" ADD COLUMN "page_count" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "extraction_jobs" ADD COLUMN "source_storage_key" varchar(255);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "email_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "offline_pack_downloads" ADD CONSTRAINT "offline_pack_downloads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offline_pack_downloads" ADD CONSTRAINT "offline_pack_downloads_subject_id_subjects_id_fk" FOREIGN KEY ("subject_id") REFERENCES "public"."subjects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "study_notes" ADD CONSTRAINT "study_notes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "study_notes" ADD CONSTRAINT "study_notes_subject_id_subjects_id_fk" FOREIGN KEY ("subject_id") REFERENCES "public"."subjects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "study_notes" ADD CONSTRAINT "study_notes_topic_id_syllabus_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."syllabus_topics"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_tokens" ADD CONSTRAINT "verification_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_job_dlq_queue_failed" ON "job_dead_letters" USING btree ("queue_name","retried_at","failed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_offline_pack_active_user_subject" ON "offline_pack_downloads" USING btree ("user_id","subject_id") WHERE "offline_pack_downloads"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX "idx_offline_pack_user_active" ON "offline_pack_downloads" USING btree ("user_id","revoked_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_study_notes_user_key" ON "study_notes" USING btree ("user_id","note_key");--> statement-breakpoint
CREATE INDEX "idx_verification_tokens_user_purpose" ON "verification_tokens" USING btree ("user_id","purpose");--> statement-breakpoint
CREATE INDEX "idx_outbox_status_next_attempt" ON "domain_outbox_events" USING btree ("status","next_attempt_at");--> statement-breakpoint
ALTER TABLE "extraction_jobs" ADD CONSTRAINT "chk_ext_jobs_content_type" CHECK ("extraction_jobs"."content_type" IN ('text/plain', 'text/markdown', 'application/pdf', 'image/png', 'image/jpeg'));--> statement-breakpoint
ALTER TABLE "extraction_jobs" ADD CONSTRAINT "chk_ext_jobs_source_byte_size" CHECK ("extraction_jobs"."source_byte_size" >= 0);--> statement-breakpoint
ALTER TABLE "extraction_jobs" ADD CONSTRAINT "chk_ext_jobs_page_count" CHECK ("extraction_jobs"."page_count" >= 1);