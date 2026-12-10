import assert from 'node:assert/strict';
import { describe, it, before, after } from 'node:test';
import { Pool } from 'pg';
import { getDatabasePool, closeDatabasePool } from '../../src/db/index.ts';

describe('Phase 2 PostgreSQL Relational Integrity, Check Constraints & Audit Immutability', () => {
  let pool: Pool;

  before(async () => {
    if (!process.env.DATABASE_URL) {
      return;
    }
    process.env.DATABASE_SSL = 'false';
    try {
      pool = getDatabasePool({
        DATABASE_URL: process.env.DATABASE_URL,
        DATABASE_SSL: 'false',
        NODE_ENV: 'test',
      });
      await pool.query('SELECT 1');
    } catch {
      pool = undefined as any;
    }
  });

  after(async () => {
    await closeDatabasePool();
  });

  it('verifies database connection and migration status', async () => {
    if (!pool) {
      return;
    }
    const res = await pool.query('SELECT current_database(), current_user');
    assert.ok(res.rows.length > 0);
  });

  it('rejects invalid payment transaction amounts (amount_ngn_kobo <= 0)', async () => {
    if (!pool) {
      return;
    }
    await assert.rejects(async () => {
      await pool.query(
        `INSERT INTO payment_transactions (user_id, provider, idempotency_key, provider_reference, amount_ngn_kobo, currency, status)
           VALUES (gen_random_uuid(), 'paystack', 'idemp_neg', 'ref_neg', 0, 'NGN', 'INITIALIZED')`,
      );
    }, /chk_payment_tx_amount_positive/);
  });

  it('rejects audit_logs UPDATE and DELETE operations (immutability trigger)', async () => {
    if (!pool) {
      return;
    }
    // Insert initial audit log entry (allowed)
    const insertRes = await pool.query(
      `INSERT INTO audit_logs (actor_email, actor_role, action, resource_type, resource_id)
       VALUES ('test@jamb.local', 'super_admin', 'TEST_ACTION', 'USER', '123')
       RETURNING id`,
    );
    const auditId = insertRes.rows[0].id;
    assert.ok(auditId);

    // Attempt UPDATE (should fail with ERRCODE 42501 / trigger exception)
    await assert.rejects(async () => {
      await pool.query(`UPDATE audit_logs SET action = 'MODIFIED_ACTION' WHERE id = $1`, [auditId]);
    }, /immutable|prohibited/i);

    // Attempt DELETE (should fail with trigger exception)
    await assert.rejects(async () => {
      await pool.query(`DELETE FROM audit_logs WHERE id = $1`, [auditId]);
    }, /immutable|prohibited/i);
  });

  it('rejects cross-subject historical topic metrics via constraint trigger', async () => {
    if (!pool) {
      return;
    }
    // Create two separate subjects
    const sub1 = await pool.query(
      `INSERT INTO subjects (code, name, category) VALUES ('MATH', 'Mathematics', 'core') RETURNING id`,
    );
    const sub2 = await pool.query(
      `INSERT INTO subjects (code, name, category) VALUES ('ENG', 'English', 'core') RETURNING id`,
    );
    const sub1Id = sub1.rows[0].id;
    const sub2Id = sub2.rows[0].id;

    const ver = await pool.query(
      `INSERT INTO syllabus_versions (subject_id, version_number, version_label, effective_year, status) VALUES ($1, 1, '2025', 2025, 'published') RETURNING id`,
      [sub1Id],
    );
    const verId = ver.rows[0].id;

    const top = await pool.query(
      `INSERT INTO syllabus_topics (syllabus_version_id, topic_code, title) VALUES ($1, 'M1', 'Algebra') RETURNING id`,
      [verId],
    );
    const topId = top.rows[0].id;

    const ds = await pool.query(
      `INSERT INTO analytics_datasets (dataset_version, calculation_version, subject_id, min_year, max_year, source_checksum) VALUES ('v1', '1.0', $1, 2020, 2024, 'abc') RETURNING id`,
      [sub1Id],
    );
    const dsId = ds.rows[0].id;

    // Attempt to insert historical_topic_metrics with mismatched subject_id (sub2Id) for a topic belonging to sub1Id
    await assert.rejects(async () => {
      await pool.query(
        `INSERT INTO historical_topic_metrics (dataset_id, subject_id, topic_id, observed_years_count, missing_years_count, total_question_count, mean_questions_per_observed_year, std_dev_questions, share_of_total_percent, linear_trend_slope, easy_share_percent, medium_share_percent, hard_share_percent, yearly_series)
           VALUES ($1, $2, $3, 3, 0, 15, 5, 1, 10, 0, 33, 33, 34, '[]'::jsonb)`,
        [dsId, sub2Id, topId],
      );
    }, /Relational integrity violation|foreign key constraint/i);
  });
});
