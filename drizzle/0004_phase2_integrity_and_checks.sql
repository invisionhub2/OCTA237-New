-- Migration 0004: Phase 2 Relational Integrity, Check Constraints, Audit Log Immutability & Drift Alignment

-- 1. Promote uq_exam_session_item_q from standalone unique index to a UNIQUE constraint (required for composite FK target)
DROP INDEX IF EXISTS "uq_exam_session_item_q";--> statement-breakpoint

-- 2. Create parent composite UNIQUE constraints BEFORE child composite FOREIGN KEYs
ALTER TABLE "question_versions" ADD CONSTRAINT "uq_question_versions_q_id_id" UNIQUE("question_id","id");--> statement-breakpoint
ALTER TABLE "exam_configs" ADD CONSTRAINT "uq_exam_configs_id_subject" UNIQUE("id","subject_id");--> statement-breakpoint
ALTER TABLE "exam_session_items" ADD CONSTRAINT "uq_exam_session_item_q" UNIQUE("session_id","question_id");--> statement-breakpoint
ALTER TABLE "analytics_datasets" ADD CONSTRAINT "uq_analytics_datasets_id_subject" UNIQUE("id","subject_id");--> statement-breakpoint

-- 3. Composite FOREIGN KEYs enforcing relational integrity without denormalization
ALTER TABLE "exam_sessions" ADD CONSTRAINT "fk_exam_sessions_config_subject" FOREIGN KEY ("config_id","subject_id") REFERENCES "public"."exam_configs"("id","subject_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_session_items" ADD CONSTRAINT "fk_exam_session_items_question_version" FOREIGN KEY ("question_id","question_version_id") REFERENCES "public"."question_versions"("question_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_answers" ADD CONSTRAINT "fk_exam_answers_session_item" FOREIGN KEY ("session_id","question_id") REFERENCES "public"."exam_session_items"("session_id","question_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "historical_topic_metrics" ADD CONSTRAINT "fk_hist_metrics_dataset_subject" FOREIGN KEY ("dataset_id","subject_id") REFERENCES "public"."analytics_datasets"("id","subject_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prediction_runs" ADD CONSTRAINT "fk_prediction_runs_dataset_subject" FOREIGN KEY ("dataset_id","subject_id") REFERENCES "public"."analytics_datasets"("id","subject_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

-- 4. Domain-aligned CHECK constraints across Phase 6-15 tables
ALTER TABLE "media_assets" ADD CONSTRAINT "chk_media_assets_lock_version" CHECK ("media_assets"."lock_version" >= 1);--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "chk_media_assets_dimensions_positive" CHECK (("media_assets"."width" IS NULL OR "media_assets"."width" > 0) AND ("media_assets"."height" IS NULL OR "media_assets"."height" > 0));--> statement-breakpoint
ALTER TABLE "question_versions" ADD CONSTRAINT "chk_qv_version_number_positive" CHECK ("question_versions"."version_number" >= 1);--> statement-breakpoint
ALTER TABLE "extraction_jobs" ADD CONSTRAINT "chk_ext_jobs_exam_year" CHECK ("extraction_jobs"."exam_year" >= 1978 AND "extraction_jobs"."exam_year" <= 2100);--> statement-breakpoint
ALTER TABLE "extraction_jobs" ADD CONSTRAINT "chk_ext_jobs_segments_bounds" CHECK ("extraction_jobs"."total_segments" >= 0 AND "extraction_jobs"."processed_segments" >= 0 AND "extraction_jobs"."processed_segments" <= "extraction_jobs"."total_segments");--> statement-breakpoint
ALTER TABLE "extraction_jobs" ADD CONSTRAINT "chk_ext_jobs_checkpoint_range" CHECK ("extraction_jobs"."last_checkpoint_index" >= -1);--> statement-breakpoint
ALTER TABLE "extraction_jobs" ADD CONSTRAINT "chk_ext_jobs_retry_bounds" CHECK ("extraction_jobs"."attempt_count" >= 0 AND "extraction_jobs"."max_attempts" >= 1 AND "extraction_jobs"."chunk_size" >= 1 AND "extraction_jobs"."concurrency_limit" >= 1);--> statement-breakpoint
ALTER TABLE "extraction_segments" ADD CONSTRAINT "chk_ext_seg_index_non_negative" CHECK ("extraction_segments"."segment_index" >= 0);--> statement-breakpoint
ALTER TABLE "extraction_segments" ADD CONSTRAINT "chk_ext_seg_page_positive" CHECK ("extraction_segments"."page_number" >= 1);--> statement-breakpoint
ALTER TABLE "extraction_segments" ADD CONSTRAINT "chk_ext_seg_correct_option" CHECK ("extraction_segments"."proposed_correct_option" IN ('A', 'B', 'C', 'D'));--> statement-breakpoint
ALTER TABLE "exam_configs" ADD CONSTRAINT "chk_exam_cfg_mode" CHECK ("exam_configs"."mode" IN ('timed_mock', 'topic_drill', 'diagnostic'));--> statement-breakpoint
ALTER TABLE "exam_configs" ADD CONSTRAINT "chk_exam_cfg_pass_mark" CHECK ("exam_configs"."pass_mark_percent" >= 0 AND "exam_configs"."pass_mark_percent" <= 100);--> statement-breakpoint
ALTER TABLE "exam_sessions" ADD CONSTRAINT "chk_exam_sess_status" CHECK ("exam_sessions"."status" IN ('CREATED', 'IN_PROGRESS', 'SUBMITTED', 'EXPIRED', 'GRADED'));--> statement-breakpoint
ALTER TABLE "exam_sessions" ADD CONSTRAINT "chk_exam_sess_client_mode" CHECK ("exam_sessions"."client_mode" IN ('online', 'offline'));--> statement-breakpoint
ALTER TABLE "exam_sessions" ADD CONSTRAINT "chk_exam_sess_duration_positive" CHECK ("exam_sessions"."duration_seconds" >= 60);--> statement-breakpoint
ALTER TABLE "exam_sessions" ADD CONSTRAINT "chk_exam_sess_counts_valid" CHECK ("exam_sessions"."total_questions" >= 0 AND "exam_sessions"."answered_count" >= 0 AND "exam_sessions"."answered_count" <= "exam_sessions"."total_questions" AND ("exam_sessions"."correct_count" IS NULL OR ("exam_sessions"."correct_count" >= 0 AND "exam_sessions"."correct_count" <= "exam_sessions"."total_questions")));--> statement-breakpoint
ALTER TABLE "exam_sessions" ADD CONSTRAINT "chk_exam_sess_scores_range" CHECK (("exam_sessions"."score_percent" IS NULL OR ("exam_sessions"."score_percent" >= 0 AND "exam_sessions"."score_percent" <= 100)) AND ("exam_sessions"."utme_scaled_score" IS NULL OR ("exam_sessions"."utme_scaled_score" >= 0 AND "exam_sessions"."utme_scaled_score" <= 400)));--> statement-breakpoint
ALTER TABLE "exam_sessions" ADD CONSTRAINT "chk_exam_sess_lock_version" CHECK ("exam_sessions"."lock_version" >= 1);--> statement-breakpoint
ALTER TABLE "exam_sessions" ADD CONSTRAINT "chk_exam_sess_time_order" CHECK ("exam_sessions"."started_at" IS NULL OR "exam_sessions"."expires_at" IS NULL OR "exam_sessions"."expires_at" >= "exam_sessions"."started_at");--> statement-breakpoint
ALTER TABLE "exam_session_items" ADD CONSTRAINT "chk_exam_session_items_position_positive" CHECK ("exam_session_items"."position" >= 1);--> statement-breakpoint
ALTER TABLE "exam_answers" ADD CONSTRAINT "chk_exam_answers_selected_option" CHECK ("exam_answers"."selected_option" IS NULL OR "exam_answers"."selected_option" IN ('A', 'B', 'C', 'D'));--> statement-breakpoint
ALTER TABLE "exam_answers" ADD CONSTRAINT "chk_exam_answers_time_non_negative" CHECK ("exam_answers"."time_spent_seconds" >= 0);--> statement-breakpoint
ALTER TABLE "exam_answers" ADD CONSTRAINT "chk_exam_answers_lock_version" CHECK ("exam_answers"."lock_version" >= 1);--> statement-breakpoint
ALTER TABLE "analytics_datasets" ADD CONSTRAINT "chk_analytics_datasets_year_range" CHECK ("analytics_datasets"."min_year" >= 1978 AND "analytics_datasets"."max_year" <= 2100 AND "analytics_datasets"."min_year" <= "analytics_datasets"."max_year");--> statement-breakpoint
ALTER TABLE "analytics_datasets" ADD CONSTRAINT "chk_analytics_datasets_obs_non_negative" CHECK ("analytics_datasets"."total_observed_questions" >= 0);--> statement-breakpoint
ALTER TABLE "analytics_datasets" ADD CONSTRAINT "chk_analytics_datasets_engine" CHECK ("analytics_datasets"."pipeline_engine" IN ('python_pandas', 'sql_ts_fallback'));--> statement-breakpoint
ALTER TABLE "historical_topic_metrics" ADD CONSTRAINT "chk_hist_metrics_counts_non_negative" CHECK ("historical_topic_metrics"."observed_years_count" >= 0 AND "historical_topic_metrics"."missing_years_count" >= 0 AND "historical_topic_metrics"."total_question_count" >= 0);--> statement-breakpoint
ALTER TABLE "historical_topic_metrics" ADD CONSTRAINT "chk_hist_metrics_rates_valid" CHECK ("historical_topic_metrics"."mean_questions_per_observed_year" >= 0 AND "historical_topic_metrics"."std_dev_questions" >= 0 AND "historical_topic_metrics"."share_of_total_percent" >= 0 AND "historical_topic_metrics"."share_of_total_percent" <= 100 AND "historical_topic_metrics"."easy_share_percent" >= 0 AND "historical_topic_metrics"."easy_share_percent" <= 100 AND "historical_topic_metrics"."medium_share_percent" >= 0 AND "historical_topic_metrics"."medium_share_percent" <= 100 AND "historical_topic_metrics"."hard_share_percent" >= 0 AND "historical_topic_metrics"."hard_share_percent" <= 100);--> statement-breakpoint
ALTER TABLE "historical_topic_metrics" ADD CONSTRAINT "chk_hist_metrics_last_year_range" CHECK ("historical_topic_metrics"."last_appeared_year" IS NULL OR ("historical_topic_metrics"."last_appeared_year" >= 1978 AND "historical_topic_metrics"."last_appeared_year" <= 2100));--> statement-breakpoint
ALTER TABLE "prediction_runs" ADD CONSTRAINT "chk_prediction_runs_year_range" CHECK ("prediction_runs"."target_exam_year" >= 1978 AND "prediction_runs"."target_exam_year" <= 2100);--> statement-breakpoint
ALTER TABLE "prediction_runs" ADD CONSTRAINT "chk_prediction_runs_strategy" CHECK ("prediction_runs"."strategy_key" IN ('baseline_frequency', 'recency_weighted_trend', 'calibrated_logistic_ensemble'));--> statement-breakpoint
ALTER TABLE "topic_predictions" ADD CONSTRAINT "chk_topic_pred_share_range" CHECK ("topic_predictions"."expected_question_share_percent" >= 0 AND "topic_predictions"."expected_question_share_percent" <= 100);--> statement-breakpoint
ALTER TABLE "topic_predictions" ADD CONSTRAINT "chk_topic_pred_rank_positive" CHECK ("topic_predictions"."rank_position" >= 1);--> statement-breakpoint
ALTER TABLE "student_topic_mastery" ADD CONSTRAINT "chk_mastery_attempts_valid" CHECK ("student_topic_mastery"."attempts_count" >= 0 AND "student_topic_mastery"."correct_count" >= 0 AND "student_topic_mastery"."correct_count" <= "student_topic_mastery"."attempts_count");--> statement-breakpoint
ALTER TABLE "student_topic_mastery" ADD CONSTRAINT "chk_mastery_avg_time_non_negative" CHECK ("student_topic_mastery"."avg_time_seconds" >= 0);--> statement-breakpoint
ALTER TABLE "student_topic_mastery" ADD CONSTRAINT "chk_mastery_scores_unit_interval" CHECK ("student_topic_mastery"."raw_accuracy" >= 0 AND "student_topic_mastery"."raw_accuracy" <= 1 AND "student_topic_mastery"."mastery_score" >= 0 AND "student_topic_mastery"."mastery_score" <= 1 AND "student_topic_mastery"."confidence_lower" >= 0 AND "student_topic_mastery"."confidence_lower" <= 1 AND "student_topic_mastery"."confidence_upper" >= 0 AND "student_topic_mastery"."confidence_upper" <= 1 AND "student_topic_mastery"."confidence_lower" <= "student_topic_mastery"."confidence_upper" AND "student_topic_mastery"."uncertainty_width" >= 0 AND "student_topic_mastery"."uncertainty_width" <= 1);--> statement-breakpoint
ALTER TABLE "student_topic_mastery" ADD CONSTRAINT "chk_mastery_confidence_level" CHECK ("student_topic_mastery"."confidence_level" IN ('INSUFFICIENT_DATA', 'LOW', 'MODERATE', 'ESTABLISHED'));--> statement-breakpoint
ALTER TABLE "student_topic_mastery" ADD CONSTRAINT "chk_mastery_strategy_key" CHECK ("student_topic_mastery"."scoring_strategy_key" IN ('confidence_weighted', 'bayesian_bkt'));--> statement-breakpoint
ALTER TABLE "subscription_plans" ADD CONSTRAINT "chk_sub_plans_price_non_negative" CHECK ("subscription_plans"."price_ngn_kobo" >= 0);--> statement-breakpoint
ALTER TABLE "subscription_plans" ADD CONSTRAINT "chk_sub_plans_quotas_positive" CHECK ("subscription_plans"."billing_interval_days" >= 1 AND "subscription_plans"."max_offline_packs" >= 0 AND "subscription_plans"."daily_cbt_session_limit" >= 1 AND "subscription_plans"."offline_grace_days" >= 0);--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "chk_subscriptions_status" CHECK ("subscriptions"."status" IN ('PENDING', 'TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELLED', 'EXPIRED'));--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "chk_subscriptions_period_order" CHECK ("subscriptions"."current_period_end" > "subscriptions"."current_period_start");--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "chk_subscriptions_lock_version" CHECK ("subscriptions"."lock_version" >= 1);--> statement-breakpoint
ALTER TABLE "payment_transactions" ADD CONSTRAINT "chk_payment_tx_amount_positive" CHECK ("payment_transactions"."amount_ngn_kobo" > 0);--> statement-breakpoint
ALTER TABLE "payment_transactions" ADD CONSTRAINT "chk_payment_tx_status" CHECK ("payment_transactions"."status" IN ('INITIALIZED', 'SUCCEEDED', 'FAILED'));--> statement-breakpoint
ALTER TABLE "payment_webhook_events" ADD CONSTRAINT "chk_webhook_processing_status" CHECK ("payment_webhook_events"."processing_status" IN ('RECEIVED', 'PROCESSED', 'IGNORED_DUPLICATE', 'FAILED'));--> statement-breakpoint
ALTER TABLE "offline_sync_receipts" ADD CONSTRAINT "chk_offline_sync_status" CHECK ("offline_sync_receipts"."status" IN ('ACCEPTED', 'DUPLICATE', 'CONFLICT', 'REJECTED'));--> statement-breakpoint
ALTER TABLE "offline_sync_receipts" ADD CONSTRAINT "chk_offline_sync_server_version" CHECK ("offline_sync_receipts"."server_version" IS NULL OR "offline_sync_receipts"."server_version" >= 1);--> statement-breakpoint
ALTER TABLE "domain_outbox_events" ADD CONSTRAINT "chk_outbox_status" CHECK ("domain_outbox_events"."status" IN ('PENDING', 'DISPATCHED', 'FAILED'));--> statement-breakpoint
ALTER TABLE "domain_outbox_events" ADD CONSTRAINT "chk_outbox_attempts_non_negative" CHECK ("domain_outbox_events"."attempts" >= 0);--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "chk_notifications_channel" CHECK ("notifications"."channel" IN ('in_app', 'email'));--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "chk_notifications_status" CHECK ("notifications"."status" IN ('PENDING', 'SENT', 'FAILED', 'DEAD_LETTERED'));--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "chk_notifications_attempts_non_negative" CHECK ("notifications"."attempts" >= 0);--> statement-breakpoint

-- 5. Align pre-Phase-2 named CHECK constraints with src/db/schema.ts for exact catalog drift parity
DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT * FROM (VALUES
      ('users', 'chk_users_failed_attempts_non_negative', 'failed_login_attempts >= 0'),
      ('users', 'chk_users_lock_version_positive', 'lock_version >= 1'),
      ('subjects', 'chk_subjects_code_uppercase', 'code = upper(code)'),
      ('subjects', 'chk_subjects_lock_version_positive', 'lock_version >= 1'),
      ('syllabus_versions', 'chk_syllabus_version_number_positive', 'version_number >= 1'),
      ('syllabus_versions', 'chk_syllabus_effective_year_range', 'effective_year >= 1978 AND effective_year <= 2100'),
      ('syllabus_versions', 'chk_syllabus_lock_version_positive', 'lock_version >= 1'),
      ('syllabus_topics', 'chk_syllabus_topics_weight_range', 'exam_weight_percent >= 0 AND exam_weight_percent <= 100'),
      ('syllabus_topics', 'chk_syllabus_topics_depth_range', 'depth >= 0 AND depth <= 5'),
      ('syllabus_topics', 'chk_syllabus_topics_sort_non_negative', 'sort_order >= 0'),
      ('media_assets', 'chk_media_assets_ref_non_negative', 'reference_count >= 0'),
      ('media_assets', 'chk_media_assets_bytes_non_negative', 'bytes >= 0'),
      ('questions', 'chk_questions_exam_year', 'exam_year >= 1978 AND exam_year <= 2100'),
      ('questions', 'chk_questions_lock_version', 'lock_version >= 1'),
      ('question_versions', 'chk_qv_correct_option', 'correct_option IN (''A'', ''B'', ''C'', ''D'')'),
      ('question_versions', 'chk_qv_lock_version', 'lock_version >= 1'),
      ('extraction_segments', 'chk_ext_seg_confidence', 'confidence >= 0 AND confidence <= 1'),
      ('exam_configs', 'chk_exam_cfg_duration', 'duration_seconds >= 60'),
      ('exam_configs', 'chk_exam_cfg_qcount', 'question_count >= 1'),
      ('topic_predictions', 'chk_topic_pred_prob', 'calibrated_probability >= 0 AND calibrated_probability <= 1')
    ) AS t(tbl, cname, expr)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint c
      INNER JOIN pg_class r ON r.oid = c.conrelid
      INNER JOIN pg_namespace n ON n.oid = r.relnamespace
      WHERE n.nspname = 'public' AND r.relname = rec.tbl AND c.conname = rec.cname
    ) THEN
      EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I CHECK (%s)', 'public', rec.tbl, rec.cname, rec.expr);
    END IF;
  END LOOP;
END $$;--> statement-breakpoint

-- 6. Cross-table relational integrity triggers (no redundant denormalized columns)
-- (a) historical_topic_metrics & student_topic_mastery: topic_id must belong to subject_id via syllabus_topics -> syllabus_versions
CREATE OR REPLACE FUNCTION enforce_topic_belongs_to_subject()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  topic_subject_id UUID;
BEGIN
  SELECT sv.subject_id
  INTO topic_subject_id
  FROM syllabus_topics st
  INNER JOIN syllabus_versions sv ON sv.id = st.syllabus_version_id
  WHERE st.id = NEW.topic_id;

  IF topic_subject_id IS NULL OR topic_subject_id IS DISTINCT FROM NEW.subject_id THEN
    RAISE EXCEPTION 'Relational integrity violation on %: topic_id % belongs to subject %, not subject_id %.',
      TG_TABLE_NAME, NEW.topic_id, topic_subject_id, NEW.subject_id
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_hist_metrics_topic_subject ON historical_topic_metrics;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trg_hist_metrics_topic_subject
  AFTER INSERT OR UPDATE OF subject_id, topic_id ON historical_topic_metrics
  NOT DEFERRABLE
  FOR EACH ROW
  EXECUTE FUNCTION enforce_topic_belongs_to_subject();--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_student_mastery_topic_subject ON student_topic_mastery;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trg_student_mastery_topic_subject
  AFTER INSERT OR UPDATE OF subject_id, topic_id ON student_topic_mastery
  NOT DEFERRABLE
  FOR EACH ROW
  EXECUTE FUNCTION enforce_topic_belongs_to_subject();--> statement-breakpoint

-- (b) topic_predictions: topic_id must belong to the subject_id of its prediction_runs row
CREATE OR REPLACE FUNCTION enforce_topic_prediction_subject_match()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  run_subject_id UUID;
  topic_subject_id UUID;
BEGIN
  SELECT pr.subject_id INTO run_subject_id
  FROM prediction_runs pr
  WHERE pr.id = NEW.run_id;

  SELECT sv.subject_id INTO topic_subject_id
  FROM syllabus_topics st
  INNER JOIN syllabus_versions sv ON sv.id = st.syllabus_version_id
  WHERE st.id = NEW.topic_id;

  IF run_subject_id IS NULL OR topic_subject_id IS NULL OR topic_subject_id IS DISTINCT FROM run_subject_id THEN
    RAISE EXCEPTION 'Relational integrity violation on topic_predictions: topic_id % (subject %) does not match prediction_runs % (subject %).',
      NEW.topic_id, topic_subject_id, NEW.run_id, run_subject_id
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_topic_predictions_subject_match ON topic_predictions;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trg_topic_predictions_subject_match
  AFTER INSERT OR UPDATE OF run_id, topic_id ON topic_predictions
  NOT DEFERRABLE
  FOR EACH ROW
  EXECUTE FUNCTION enforce_topic_prediction_subject_match();--> statement-breakpoint

-- (c) exam_session_items: question_id must belong to the exam_sessions subject_id
CREATE OR REPLACE FUNCTION enforce_session_item_question_subject()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  session_subject_id UUID;
  question_subject_id UUID;
BEGIN
  SELECT es.subject_id INTO session_subject_id
  FROM exam_sessions es
  WHERE es.id = NEW.session_id;

  SELECT q.subject_id INTO question_subject_id
  FROM questions q
  WHERE q.id = NEW.question_id;

  IF session_subject_id IS NULL OR question_subject_id IS NULL OR question_subject_id IS DISTINCT FROM session_subject_id THEN
    RAISE EXCEPTION 'Relational integrity violation on exam_session_items: question_id % (subject %) does not match exam_session % (subject %).',
      NEW.question_id, question_subject_id, NEW.session_id, session_subject_id
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_exam_session_item_subject ON exam_session_items;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trg_exam_session_item_subject
  AFTER INSERT OR UPDATE OF session_id, question_id ON exam_session_items
  NOT DEFERRABLE
  FOR EACH ROW
  EXECUTE FUNCTION enforce_session_item_question_subject();--> statement-breakpoint

-- (d) questions: optional syllabus_version_id and topic_id must align with question.subject_id (and each other)
CREATE OR REPLACE FUNCTION enforce_question_taxonomy_match()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  ver_subject_id UUID;
  topic_version_id UUID;
  topic_subject_id UUID;
BEGIN
  IF NEW.syllabus_version_id IS NOT NULL THEN
    SELECT sv.subject_id INTO ver_subject_id
    FROM syllabus_versions sv
    WHERE sv.id = NEW.syllabus_version_id;

    IF ver_subject_id IS NULL OR ver_subject_id IS DISTINCT FROM NEW.subject_id THEN
      RAISE EXCEPTION 'Question % syllabus_version_id % does not belong to subject_id %.',
        NEW.id, NEW.syllabus_version_id, NEW.subject_id
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.topic_id IS NOT NULL THEN
    SELECT st.syllabus_version_id, sv.subject_id
    INTO topic_version_id, topic_subject_id
    FROM syllabus_topics st
    INNER JOIN syllabus_versions sv ON sv.id = st.syllabus_version_id
    WHERE st.id = NEW.topic_id;

    IF topic_subject_id IS NULL OR topic_subject_id IS DISTINCT FROM NEW.subject_id THEN
      RAISE EXCEPTION 'Question % topic_id % does not belong to subject_id %.',
        NEW.id, NEW.topic_id, NEW.subject_id
        USING ERRCODE = '23514';
    END IF;

    IF NEW.syllabus_version_id IS NOT NULL AND topic_version_id IS DISTINCT FROM NEW.syllabus_version_id THEN
      RAISE EXCEPTION 'Question % topic_id % belongs to syllabus_version_id %, not %.',
        NEW.id, NEW.topic_id, topic_version_id, NEW.syllabus_version_id
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_questions_taxonomy_match ON questions;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trg_questions_taxonomy_match
  AFTER INSERT OR UPDATE OF subject_id, syllabus_version_id, topic_id ON questions
  NOT DEFERRABLE
  FOR EACH ROW
  EXECUTE FUNCTION enforce_question_taxonomy_match();--> statement-breakpoint

-- (e) syllabus_topics: parent_topic_id must not self-reference and must share syllabus_version_id
CREATE OR REPLACE FUNCTION enforce_syllabus_topic_hierarchy()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  parent_version_id UUID;
BEGIN
  IF NEW.parent_topic_id IS NOT NULL THEN
    IF NEW.parent_topic_id = NEW.id THEN
      RAISE EXCEPTION 'syllabus_topics row % cannot reference itself as parent_topic_id.', NEW.id
        USING ERRCODE = '23514';
    END IF;

    SELECT st.syllabus_version_id INTO parent_version_id
    FROM syllabus_topics st
    WHERE st.id = NEW.parent_topic_id;

    IF parent_version_id IS NULL OR parent_version_id IS DISTINCT FROM NEW.syllabus_version_id THEN
      RAISE EXCEPTION 'syllabus_topics row % parent_topic_id % belongs to syllabus_version_id %, not %.',
        NEW.id, NEW.parent_topic_id, parent_version_id, NEW.syllabus_version_id
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_syllabus_topics_hierarchy ON syllabus_topics;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER trg_syllabus_topics_hierarchy
  AFTER INSERT OR UPDATE OF syllabus_version_id, parent_topic_id ON syllabus_topics
  NOT DEFERRABLE
  FOR EACH ROW
  EXECUTE FUNCTION enforce_syllabus_topic_hierarchy();--> statement-breakpoint

-- (f) Parent-side update guards so mutating parent subject/version cannot silently orphan cross-table invariants
CREATE OR REPLACE FUNCTION guard_parent_subject_mutations()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'syllabus_versions' AND NEW.subject_id IS DISTINCT FROM OLD.subject_id THEN
    IF EXISTS (
      SELECT 1 FROM syllabus_topics st
      WHERE st.syllabus_version_id = OLD.id
        AND (
          EXISTS (SELECT 1 FROM historical_topic_metrics h WHERE h.topic_id = st.id)
          OR EXISTS (SELECT 1 FROM student_topic_mastery m WHERE m.topic_id = st.id)
          OR EXISTS (SELECT 1 FROM topic_predictions tp WHERE tp.topic_id = st.id)
          OR EXISTS (SELECT 1 FROM questions q WHERE q.topic_id = st.id)
        )
    ) OR EXISTS (SELECT 1 FROM questions q WHERE q.syllabus_version_id = OLD.id) THEN
      RAISE EXCEPTION 'Cannot reassign syllabus_versions.subject_id while referenced by child topics, questions, metrics, predictions, or mastery records.'
        USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'syllabus_topics' AND NEW.syllabus_version_id IS DISTINCT FROM OLD.syllabus_version_id THEN
    IF EXISTS (SELECT 1 FROM syllabus_topics child WHERE child.parent_topic_id = OLD.id)
       OR EXISTS (SELECT 1 FROM historical_topic_metrics h WHERE h.topic_id = OLD.id)
       OR EXISTS (SELECT 1 FROM student_topic_mastery m WHERE m.topic_id = OLD.id)
       OR EXISTS (SELECT 1 FROM topic_predictions tp WHERE tp.topic_id = OLD.id)
       OR EXISTS (SELECT 1 FROM questions q WHERE q.topic_id = OLD.id) THEN
      RAISE EXCEPTION 'Cannot move syllabus_topics % across syllabus_version_id while child references exist.', OLD.id
        USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'prediction_runs' AND NEW.subject_id IS DISTINCT FROM OLD.subject_id THEN
    IF EXISTS (SELECT 1 FROM topic_predictions tp WHERE tp.run_id = OLD.id) THEN
      RAISE EXCEPTION 'Cannot reassign prediction_runs.subject_id while topic_predictions rows exist.'
        USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'exam_sessions' AND NEW.subject_id IS DISTINCT FROM OLD.subject_id THEN
    IF EXISTS (SELECT 1 FROM exam_session_items esi WHERE esi.session_id = OLD.id) THEN
      RAISE EXCEPTION 'Cannot reassign exam_sessions.subject_id while exam_session_items exist.'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_guard_syllabus_versions_subject ON syllabus_versions;--> statement-breakpoint
CREATE TRIGGER trg_guard_syllabus_versions_subject
  BEFORE UPDATE OF subject_id ON syllabus_versions
  FOR EACH ROW
  EXECUTE FUNCTION guard_parent_subject_mutations();--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_guard_syllabus_topics_version ON syllabus_topics;--> statement-breakpoint
CREATE TRIGGER trg_guard_syllabus_topics_version
  BEFORE UPDATE OF syllabus_version_id ON syllabus_topics
  FOR EACH ROW
  EXECUTE FUNCTION guard_parent_subject_mutations();--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_guard_prediction_runs_subject ON prediction_runs;--> statement-breakpoint
CREATE TRIGGER trg_guard_prediction_runs_subject
  BEFORE UPDATE OF subject_id ON prediction_runs
  FOR EACH ROW
  EXECUTE FUNCTION guard_parent_subject_mutations();--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_guard_exam_sessions_subject ON exam_sessions;--> statement-breakpoint
CREATE TRIGGER trg_guard_exam_sessions_subject
  BEFORE UPDATE OF subject_id ON exam_sessions
  FOR EACH ROW
  EXECUTE FUNCTION guard_parent_subject_mutations();--> statement-breakpoint

-- 7. Enforce Append-Only Audit Log Immutability (INSERT allowed; UPDATE/DELETE/TRUNCATE rejected)
CREATE OR REPLACE FUNCTION enforce_audit_logs_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is strictly append-only and immutable; % is prohibited.', TG_OP
    USING ERRCODE = '42501';
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;--> statement-breakpoint
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION enforce_audit_logs_immutable();--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_audit_logs_no_truncate ON audit_logs;--> statement-breakpoint
CREATE TRIGGER trg_audit_logs_no_truncate
  BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT
  EXECUTE FUNCTION enforce_audit_logs_immutable();--> statement-breakpoint

REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_logs FROM PUBLIC;
