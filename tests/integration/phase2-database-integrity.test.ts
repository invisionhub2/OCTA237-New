import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { Pool } from 'pg';
import { closeDatabasePool, createDrizzleDb, getDatabasePool } from '../../src/db/index.ts';
import { runSeed } from '../../src/db/seed.ts';

function isPgRequired(): boolean {
  return process.env.CI === 'true' || process.env.REQUIRE_PG_TESTS === 'true';
}

describe('Phase 2 & Remediation PostgreSQL Integrity, Constraints & Audit Immutability', () => {
  let pool: Pool | undefined;

  before(async () => {
    const databaseUrl = process.env.DATABASE_URL?.trim();
    if (!databaseUrl) {
      if (isPgRequired()) {
        throw new Error(
          'DATABASE_URL must be configured when CI=true or REQUIRE_PG_TESTS=true so PostgreSQL integrity tests cannot be silently skipped.',
        );
      }
      return;
    }

    // Honor configured TLS settings cleanly instead of hardcoding DATABASE_SSL=false
    pool = getDatabasePool({
      ...process.env,
      DATABASE_URL: databaseUrl,
      NODE_ENV: process.env.NODE_ENV ?? 'test',
    });
    await pool.query('SELECT 1');
  });

  after(async () => {
    await closeDatabasePool();
  });

  it('verifies database connection and applied schema tables', async () => {
    if (!pool) {
      return;
    }
    const res = await pool.query('SELECT current_database(), current_user');
    assert.ok(res.rows.length > 0);

    const tablesRes = await pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name IN ('users', 'verification_tokens', 'offline_pack_downloads', 'study_notes', 'job_dead_letters', 'domain_outbox_events', 'extraction_jobs')`,
    );
    const names = new Set(tablesRes.rows.map((r) => r.table_name));
    for (const expected of [
      'users',
      'verification_tokens',
      'offline_pack_downloads',
      'study_notes',
      'job_dead_letters',
      'domain_outbox_events',
      'extraction_jobs',
    ]) {
      assert.ok(
        names.has(expected),
        `Expected migrated table '${expected}' to exist in PostgreSQL`,
      );
    }
  });

  it('rejects invalid payment transaction amounts (amount_ngn_kobo <= 0)', async () => {
    if (!pool) {
      return;
    }
    await assert.rejects(async () => {
      await pool!.query(
        `INSERT INTO payment_transactions (user_id, provider, idempotency_key, provider_reference, amount_ngn_kobo, currency, status)
         VALUES (gen_random_uuid(), 'paystack', $1, $2, 0, 'NGN', 'INITIALIZED')`,
        [`idemp_${crypto.randomUUID()}`, `ref_${crypto.randomUUID()}`],
      );
    }, /chk_payment_tx_amount_positive/);
  });

  it('rejects audit_logs UPDATE and DELETE operations (immutability trigger)', async () => {
    if (!pool) {
      return;
    }
    const insertRes = await pool.query<{ id: string }>(
      `INSERT INTO audit_logs (actor_email, actor_role, action, resource_type, resource_id)
       VALUES ('pgtest@jamb.local', 'super_admin', 'TEST_ACTION', 'USER', $1)
       RETURNING id`,
      [crypto.randomUUID()],
    );
    const auditId = insertRes.rows[0]?.id;
    assert.ok(auditId);

    await assert.rejects(async () => {
      await pool!.query(`UPDATE audit_logs SET action = 'MODIFIED_ACTION' WHERE id = $1`, [
        auditId,
      ]);
    }, /immutable|prohibited/i);

    await assert.rejects(async () => {
      await pool!.query(`DELETE FROM audit_logs WHERE id = $1`, [auditId]);
    }, /immutable|prohibited/i);
  });

  it('rejects cross-subject historical topic metrics via constraint trigger', async () => {
    if (!pool) {
      return;
    }
    const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
    const code1 = `T1_${suffix}`;
    const code2 = `T2_${suffix}`;
    let sub1Id: string | undefined;
    let sub2Id: string | undefined;

    try {
      const sub1 = await pool.query<{ id: string }>(
        `INSERT INTO subjects (code, name, category) VALUES ($1, 'Test Subject One', 'core') RETURNING id`,
        [code1],
      );
      const sub2 = await pool.query<{ id: string }>(
        `INSERT INTO subjects (code, name, category) VALUES ($1, 'Test Subject Two', 'core') RETURNING id`,
        [code2],
      );
      sub1Id = sub1.rows[0]!.id;
      sub2Id = sub2.rows[0]!.id;

      const ver = await pool.query<{ id: string }>(
        `INSERT INTO syllabus_versions (subject_id, version_number, version_label, effective_year, status)
         VALUES ($1, 1, '2025', 2025, 'published') RETURNING id`,
        [sub1Id],
      );
      const verId = ver.rows[0]!.id;

      const top = await pool.query<{ id: string }>(
        `INSERT INTO syllabus_topics (syllabus_version_id, topic_code, title)
         VALUES ($1, $2, 'Algebra') RETURNING id`,
        [verId, `TOP_${suffix}`],
      );
      const topId = top.rows[0]!.id;

      const ds = await pool.query<{ id: string }>(
        `INSERT INTO analytics_datasets (dataset_version, calculation_version, subject_id, min_year, max_year, source_checksum)
         VALUES ('v1', '1.0', $1, 2020, 2024, 'abc') RETURNING id`,
        [sub1Id],
      );
      const dsId = ds.rows[0]!.id;

      await assert.rejects(async () => {
        await pool!.query(
          `INSERT INTO historical_topic_metrics (dataset_id, subject_id, topic_id, observed_years_count, missing_years_count, total_question_count, mean_questions_per_observed_year, std_dev_questions, share_of_total_percent, linear_trend_slope, easy_share_percent, medium_share_percent, hard_share_percent, yearly_series)
           VALUES ($1, $2, $3, 3, 0, 15, 5, 1, 10, 0, 33, 33, 34, '[]'::jsonb)`,
          [dsId, sub2Id, topId],
        );
      }, /Relational integrity violation|foreign key constraint/i);
    } finally {
      if (sub1Id) {
        await pool.query('DELETE FROM subjects WHERE id = $1', [sub1Id]);
      }
      if (sub2Id) {
        await pool.query('DELETE FROM subjects WHERE id = $1', [sub2Id]);
      }
    }
  });

  it('enforces 0005 constraints on verification_tokens, offline_pack_downloads, study_notes, job_dead_letters & extraction_jobs', async () => {
    if (!pool) {
      return;
    }
    const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 8);
    let userId: string | undefined;
    let subjectId: string | undefined;
    let dlqId: string | undefined;

    try {
      const userRes = await pool.query<{ id: string }>(
        `INSERT INTO users (email, full_name, password_hash, role)
         VALUES ($1, 'PG Integrity User', 'scrypt:16384:8:1:salt:hash', 'student') RETURNING id`,
        [`pg_${suffix}@jamb.local`],
      );
      userId = userRes.rows[0]!.id;

      const subRes = await pool.query<{ id: string }>(
        `INSERT INTO subjects (code, name, category)
         VALUES ($1, 'PG Integrity Subject', 'science') RETURNING id`,
        [`PG_${suffix.toUpperCase()}`],
      );
      subjectId = subRes.rows[0]!.id;

      // verification_tokens: invalid purpose rejected
      await assert.rejects(async () => {
        await pool!.query(
          `INSERT INTO verification_tokens (user_id, purpose, token_hash, expires_at)
           VALUES ($1, 'invalid_purpose', $2, now() + interval '1 hour')`,
          [userId, `hash_${suffix}`],
        );
      }, /chk_verification_tokens_purpose/);

      // offline_pack_downloads: partial unique constraint blocks two active packs, allows re-download after revocation
      const packInsert = await pool.query<{ id: string }>(
        `INSERT INTO offline_pack_downloads (user_id, subject_id, pack_version, question_count)
         VALUES ($1, $2, 'v1', 10) RETURNING id`,
        [userId, subjectId],
      );
      const packId = packInsert.rows[0]!.id;

      await assert.rejects(async () => {
        await pool!.query(
          `INSERT INTO offline_pack_downloads (user_id, subject_id, pack_version, question_count)
           VALUES ($1, $2, 'v2', 12)`,
          [userId, subjectId],
        );
      }, /uq_offline_pack_active_user_subject/);

      await pool.query(`UPDATE offline_pack_downloads SET revoked_at = now() WHERE id = $1`, [
        packId,
      ]);

      await pool.query(
        `INSERT INTO offline_pack_downloads (user_id, subject_id, pack_version, question_count)
         VALUES ($1, $2, 'v2', 12)`,
        [userId, subjectId],
      );

      // study_notes: lock_version check
      await assert.rejects(async () => {
        await pool!.query(
          `INSERT INTO study_notes (user_id, note_key, title, content, lock_version)
           VALUES ($1, 'note-1', 'Title', 'Body', 0)`,
          [userId],
        );
      }, /chk_study_notes_lock_version_positive/);

      // job_dead_letters: valid queue + non-zero attempts
      await assert.rejects(async () => {
        await pool!.query(
          `INSERT INTO job_dead_letters (queue_name, idempotency_key, payload, error_message, attempts_made)
           VALUES ('unknown-queue', 'k1', '{}'::jsonb, 'err', 1)`,
        );
      }, /chk_job_dlq_queue_name/);

      const dlqRes = await pool.query<{ id: string }>(
        `INSERT INTO job_dead_letters (queue_name, idempotency_key, payload, error_message, attempts_made)
         VALUES ('notifications-dispatch', $1, '{"ok":true}'::jsonb, 'smtp fail', 2) RETURNING id`,
        [`dlq_${suffix}`],
      );
      dlqId = dlqRes.rows[0]!.id;

      // extraction_jobs: content_type and page_count checks
      await assert.rejects(async () => {
        await pool!.query(
          `INSERT INTO extraction_jobs (subject_id, idempotency_key, content_hash, source_filename, content_type, source_byte_size, page_count, exam_year)
           VALUES ($1, $2, 'hash', 'bad.exe', 'application/octet-stream', 100, 1, 2025)`,
          [subjectId, `ext_${suffix}`],
        );
      }, /chk_ext_jobs_content_type/);

      await assert.rejects(async () => {
        await pool!.query(
          `INSERT INTO extraction_jobs (subject_id, idempotency_key, content_hash, source_filename, content_type, source_byte_size, page_count, exam_year)
           VALUES ($1, $2, 'hash', 'paper.pdf', 'application/pdf', 100, 0, 2025)`,
          [subjectId, `ext2_${suffix}`],
        );
      }, /chk_ext_jobs_page_count/);
    } finally {
      if (dlqId) {
        await pool.query('DELETE FROM job_dead_letters WHERE id = $1', [dlqId]);
      }
      if (userId) {
        await pool.query('DELETE FROM users WHERE id = $1', [userId]);
      }
      if (subjectId) {
        await pool.query('DELETE FROM subjects WHERE id = $1', [subjectId]);
      }
    }
  });

  it('verifies seed idempotency without duplicating subjects, topics, questions, plans, or exam configs', async () => {
    if (!pool) {
      return;
    }
    const db = createDrizzleDb();
    await runSeed(db);

    const countRows = async () => {
      const res = await pool!.query<{ tbl: string; cnt: string }>(
        `SELECT 'subjects' AS tbl, count(*)::text AS cnt FROM subjects
         UNION ALL SELECT 'syllabus_versions', count(*)::text FROM syllabus_versions
         UNION ALL SELECT 'syllabus_topics', count(*)::text FROM syllabus_topics
         UNION ALL SELECT 'questions', count(*)::text FROM questions
         UNION ALL SELECT 'question_versions', count(*)::text FROM question_versions
         UNION ALL SELECT 'subscription_plans', count(*)::text FROM subscription_plans
         UNION ALL SELECT 'exam_configs', count(*)::text FROM exam_configs`,
      );
      return Object.fromEntries(res.rows.map((r) => [r.tbl, Number(r.cnt)]));
    };

    const beforeCounts = await countRows();
    await runSeed(db);
    const afterCounts = await countRows();

    assert.deepEqual(afterCounts, beforeCounts);
    assert.ok((afterCounts.subjects ?? 0) >= 4);
    assert.ok((afterCounts.subscription_plans ?? 0) >= 3);
  });
});
