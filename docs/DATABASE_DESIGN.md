# Database Engineering Specification & Architecture

This document defines the complete database architecture, schema catalog, relational integrity constraints, connection security, migration management, and operational maintenance procedures for the **JAMB Examination Intelligence Platform**.

---

## 1. Overview & Core Architecture

- **Engine:** PostgreSQL 15+ (Production/Staging hosted via Supabase PostgreSQL connection pooler; containerized local testing via `postgres:16-alpine`).
- **ORM & Migrations:** Drizzle ORM (`@drizzle-orm/node-postgres`, `drizzle-kit`) with strictly versioned, idempotent SQL migrations under `drizzle/` (`0000_initial.sql` to `0005_remediation_integrity.sql`).
- **Clean Architecture Boundaries:** Database schemas (`src/db/schema.ts`) and repository adapters (`src/infrastructure/persistence/drizzle/`) implement application port contracts (`src/application/ports/`) while keeping core domain logic (`src/domain/`) completely pure.

---

## 2. Entity Relationship Summary & Architectural Invariants

The database enforces five key cross-table and transactional invariants at the PostgreSQL database level without unnecessary column denormalization:

1. **Exam Session Items (`exam_session_items`):** References a valid `question_version_id` belonging to its specified `question_id` via composite foreign key `(question_id, question_version_id) REFERENCES question_versions (question_id, id)`.
2. **Exam Answers (`exam_answers`):** References a `question_id` actually assigned to that `session_id` in `exam_session_items` via composite foreign key `(session_id, question_id) REFERENCES exam_session_items (session_id, question_id) ON DELETE CASCADE`.
3. **Historical Topic Metrics (`historical_topic_metrics`):** Enforces via a `CONSTRAINT TRIGGER` that `topic_id` belongs to the `subject_id` of the metric row (and parent dataset).
4. **Topic Predictions (`topic_predictions`):** Enforces via a `CONSTRAINT TRIGGER` that `topic_id` belongs to the `subject_id` of its parent `prediction_runs` row.
5. **Student Topic Mastery (`student_topic_mastery`):** Enforces via a `CONSTRAINT TRIGGER` that `topic_id` belongs to the specified `subject_id`.

---

## 3. Table Catalog & Data Dictionary

### Identity, Sessions & Governance

- **`users`**: System user accounts (students, analysts, reviewers, curriculum admins, super admins) with optimistic locking (`lock_version >= 1`), lockout counters (`failed_login_attempts >= 0`), email verification flag (`email_verified`), and unique email index.
- **`sessions`**: Active authentication sessions storing SHA-256 hashes of bearer tokens (`token_hash`) with expiration and revocation timestamps.
- **`verification_tokens`**: Single-use hashed verification and password-recovery tokens (`token_hash` unique, `purpose`, `expires_at`, `consumed_at`) referencing `users(id) ON DELETE CASCADE`.
- **`audit_logs`**: Append-only administrative and security event log. Protected by a `BEFORE UPDATE OR DELETE OR TRUNCATE` trigger that raises `ERRCODE = '42501'` (`insufficient_privilege`), ensuring strict immutability.

### Curriculum & Syllabus

- **`subjects`**: Core JAMB subjects (`code` uppercase unique, category enum).
- **`syllabusVersions`**: Immutable published or draft syllabus version snapshots per subject (`version_number >= 1`, effective year 1978–2100).
- **`syllabusTopics`**: Hierarchical adjacency-list syllabus topics with depth bounds (`0 <= depth <= 5`), weight percentage (`0..100`), and sort order.

### Question Bank & Media Management

- **`mediaAssets`**: Cloudinary asset registry storing public IDs, content hashes (`UNIQUE`), secure/original URLs, dimensions, byte counts (`>= 0`), and reference counts (`>= 0`).
- **`questions`**: Structured question metadata linking subject, syllabus version, topic, exam year (1978–2100), paper type, and difficulty.
- **`questionVersions`**: Immutable question content versions (`version_number >= 1`, source blocks, stem blocks, options, correct option `A|B|C|D`, explanation blocks) with a GIN expression full-text search index (`idx_question_versions_fts` on `to_tsvector('english', searchable_text)`).
- **`questionMediaLinks`**: Many-to-many junction between questions and media assets.

### Extraction & AI Classification Pipeline

- **`extractionJobs`**: Asynchronous document ingestion and extraction jobs (idempotency key, status enum, source byte size/content hash/storage key, segment counters, chunk size, attempt bounds).
- **`extractionSegments`**: Page-level extraction segments with AI classification confidence (`0..1`), review status, and suggested topic codes.

### CBT Practice & Examination Engine

- **`examConfigs`**: Exam configuration definitions (timed mock, topic drill, diagnostic, duration >= 60s, question count >= 1, pass mark 0–100%).
- **`examSessions`**: Student examination sessions tracking state (`CREATED`, `IN_PROGRESS`, `SUBMITTED`, `EXPIRED`, `GRADED`), duration, timer boundaries, total/answered/correct counts, score percentage (0–100%), UTME scaled score (0–400), lock version, and client mode (`online|offline`).
- **`examSessionItems`**: Ordered session question assignment (position >= 1, composite FK to `question_versions`).
- **`examAnswers`**: Student answer submissions per session question (selected option `A|B|C|D`, time spent >= 0, idempotency key, correctness flag).

### Historical Analytics & Prediction Engine

- **`analyticsDatasets`**: Computed historical analytics dataset metadata (version, calculation version, min/max year 1978–2100, source checksum).
- **`historicalTopicMetrics`**: Aggregated topic-level historical metrics (observed years count, question totals, mean/stddev per observed year, share of total 0–100%, easy/medium/hard shares, yearly series JSONB).
- **`predictionRuns`**: ML prediction run execution metadata (target exam year, strategy key, random seed, model version, backtest metrics JSONB).
- **`topicPredictions`**: Calibrated topic predictions (`calibrated_probability` in `[0,1]`, `expected_question_share_percent` in `[0,100]`, rank position >= 1, evidence JSONB).

### Student Mastery & Personalisation

- **`studentTopicMastery`**: Student topic mastery metrics (attempts count >= 0, correct count >= 0 with `correct_count <= attempts_count`, avg time >= 0, raw accuracy `[0,1]`, mastery score `[0,1]`, Wilson score interval confidence bounds `[0,1]` with `confidence_lower <= confidence_upper`, uncertainty width `[0,1]`, confidence level enum, strategy key).

### Subscriptions & Payments

- **`subscriptionPlans`**: Tiered subscription plan definitions (`price_ngn_kobo >= 0`, billing interval days >= 1, max offline packs >= 0, daily CBT limit >= 1).
- **`subscriptions`**: User active subscription assignments (status enum, period start/end with `current_period_end > current_period_start`, cancel at period end, lock version >= 1).
- **`paymentTransactions`**: Payment transaction ledger (`amount_ngn_kobo > 0`, status enum, unique idempotency key and provider reference).
- **`paymentWebhookEvents`**: Payment gateway webhook event log (unique provider + external event ID, processing status enum).

### Offline Sync, Persistent DLQ & Notifications

- **`offlinePackDownloads`**: Server-authoritative offline pack tracking per `(user_id, subject_id)` enforcing subscription pack limits (`maxOfflinePacks`) independent of client state.
- **`studyNotes`**: Persisted offline-capable student study notes with optimistic `version` and soft deletion (`is_deleted`) updated through `OfflineSyncService`.
- **`offlineSyncReceipts`**: Offline operation deduplication and conflict resolution receipts (`server_version >= 1`, status enum).
- **`domainOutboxEvents`**: Transactional outbox events for asynchronous dispatch (`attempts >= 0`, `next_attempt_at` backoff schedule, status enum).
- **`notifications`**: User notifications and email/in-app delivery records (`attempts >= 0`, channel enum, status enum).
- **`jobDeadLetters`**: Durable PostgreSQL Dead-Letter Queue storing exhausted async queue & outbox jobs (`queue_name`, `idempotency_key` unique, payload, error message, attempt count) for audited admin replay.

---

## 4. Constraint & Indexing Strategy

- **Primary Keys:** UUID v4 with `gen_random_uuid()` default across all tables.
- **Foreign Keys:** Explicit referential integrity rules (`ON DELETE CASCADE` for dependent child records, `ON DELETE RESTRICT` for parent reference lookups, `ON DELETE SET NULL` for audit/creator stamps).
- **Unique Constraints & Indexes:** Composite unique constraints supporting cross-table foreign key targets; GIN expression index on `question_versions.searchable_text`; high-cardinality foreign keys and status/date composite indexes for optimal query access patterns.
- **`CHECK` Constraints:** Rigorous domain-aligned invariants ensuring non-negative counters/durations, bounded percentages/probabilities/scores, valid option keys (`A|B|C|D`), and temporal ordering.

---

## 5. Connection Security & TLS Verification

- **Strict Production/Staging TLS:** `parseDatabaseRuntimeConfig()` and `buildPgPoolConfig()` enforce `DATABASE_SSL=true` and `rejectUnauthorized: true` in `production` and `staging` environments.
- **Insecure SSL Rejection:** Bypasses (`DATABASE_SSL=false`, `sslmode=disable|allow|prefer|no-verify`, or `uselibpqcompat=true` with `require`) throw a fail-fast `ConfigurationError` at startup. Disabled TLS is permitted _only_ for local/private development or test hosts (`localhost`, `127.0.0.1`, Docker container names, RFC1918 private subnets).
- **Custom CA Certificate Support:** Supports loading trusted server CA certificates via `DATABASE_SSL_CA` (inline PEM) or `DATABASE_SSL_CA_PATH` (filesystem path).
- **Configurable Pool Sizing & Timeouts:** Pool parameters (`DATABASE_POOL_MAX`, `DATABASE_POOL_MIN`, `DATABASE_POOL_IDLE_TIMEOUT_MS`, `DATABASE_POOL_CONNECTION_TIMEOUT_MS`, `DATABASE_STATEMENT_TIMEOUT_MS`) are fully configurable with safe bounds.

---

## 6. Migration & Rollback Workflow

1. **New Migration Generation:** Add schema changes to `src/db/schema.ts`, then run `npm run db:generate` to produce the next SQL migration file under `drizzle/` and its corresponding snapshot under `drizzle/meta/`.
2. **Execution:** Run `npm run db:migrate` to apply pending SQL migrations idempotently via Drizzle's migration journal (`drizzle/meta/_journal.json`).
3. **Drift Verification:** Run schema validation checks against the target database to ensure zero schema drift between Drizzle metadata and PostgreSQL catalog state.
4. **Backup & Restore Drills:** Run `scripts/backup-restore-check.sh` to produce custom-format logical backups (`pg_dump`), generate SHA-256 checksum manifests, and verify successful restoration into an isolated scratch database.
