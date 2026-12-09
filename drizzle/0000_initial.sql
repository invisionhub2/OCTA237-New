-- =============================================================================
-- Migration 0000_initial: JAMB Examination Intelligence Platform (PostgreSQL)
-- Compatible with Supabase PostgreSQL 15+ and Drizzle ORM (`src/db/schema.ts`).
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Enums
DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('student', 'analyst', 'reviewer', 'curriculum_admin', 'super_admin');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE subject_category AS ENUM ('core', 'science', 'arts', 'commercial');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE syllabus_version_status AS ENUM ('draft', 'published', 'archived');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Users (with optimistic locking & login lockout columns)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) NOT NULL UNIQUE,
  full_name VARCHAR(160) NOT NULL,
  password_hash TEXT NOT NULL,
  role user_role NOT NULL DEFAULT 'student',
  is_active BOOLEAN NOT NULL DEFAULT true,
  failed_login_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_login_attempts >= 0),
  locked_until TIMESTAMPTZ,
  lock_version INTEGER NOT NULL DEFAULT 1 CHECK (lock_version >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_users_role_created_at ON users (role, created_at, id);
CREATE INDEX IF NOT EXISTS idx_users_active_email ON users (email) WHERE is_active = true;

-- Sessions (stores SHA-256 hash of opaque bearer token, never raw tokens)
CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(64) NOT NULL UNIQUE,
  ip_address VARCHAR(64),
  user_agent VARCHAR(512),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sessions_active_token
  ON sessions (token_hash, expires_at)
  WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id);

-- Append-only Audit Log
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_email VARCHAR(255) NOT NULL,
  actor_role user_role NOT NULL,
  action VARCHAR(100) NOT NULL,
  resource_type VARCHAR(64) NOT NULL,
  resource_id VARCHAR(128),
  correlation_id VARCHAR(128),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at_id ON audit_logs (created_at, id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_resource_composite
  ON audit_logs (resource_type, resource_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created ON audit_logs (actor_id, created_at);

-- Subjects
CREATE TABLE IF NOT EXISTS subjects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(16) NOT NULL UNIQUE CHECK (code = upper(code)),
  name VARCHAR(120) NOT NULL,
  category subject_category NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT true,
  lock_version INTEGER NOT NULL DEFAULT 1 CHECK (lock_version >= 1),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_subjects_category_code ON subjects (category, code, id);
CREATE INDEX IF NOT EXISTS idx_subjects_active_code ON subjects (code) WHERE is_active = true;

-- Immutable Published Syllabus Versions
CREATE TABLE IF NOT EXISTS syllabus_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  version_label VARCHAR(32) NOT NULL,
  effective_year INTEGER NOT NULL CHECK (effective_year >= 1978 AND effective_year <= 2100),
  status syllabus_version_status NOT NULL DEFAULT 'draft',
  change_summary TEXT NOT NULL DEFAULT '',
  checksum VARCHAR(64),
  published_at TIMESTAMPTZ,
  published_by UUID REFERENCES users(id) ON DELETE SET NULL,
  lock_version INTEGER NOT NULL DEFAULT 1 CHECK (lock_version >= 1),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_syllabus_versions_subject_number
  ON syllabus_versions (subject_id, version_number);
CREATE UNIQUE INDEX IF NOT EXISTS uq_syllabus_versions_one_draft_per_subject
  ON syllabus_versions (subject_id)
  WHERE status = 'draft';
CREATE UNIQUE INDEX IF NOT EXISTS uq_syllabus_versions_one_published_per_subject
  ON syllabus_versions (subject_id)
  WHERE status = 'published';
CREATE INDEX IF NOT EXISTS idx_syllabus_versions_subject_status
  ON syllabus_versions (subject_id, status, version_number);

-- Hierarchical Syllabus Topics (Adjacency List)
-- Verify recursive traversal plan in production with:
--   EXPLAIN (ANALYZE, BUFFERS)
--   WITH RECURSIVE topic_tree AS (
--     SELECT *, 0 AS computed_depth FROM syllabus_topics
--     WHERE syllabus_version_id = '<version-uuid>' AND parent_topic_id IS NULL
--     UNION ALL
--     SELECT child.*, tt.computed_depth + 1
--     FROM syllabus_topics child
--     INNER JOIN topic_tree tt ON child.parent_topic_id = tt.id
--     WHERE tt.computed_depth < 5
--   )
--   SELECT * FROM topic_tree ORDER BY computed_depth, sort_order, topic_code;
CREATE TABLE IF NOT EXISTS syllabus_topics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  syllabus_version_id UUID NOT NULL REFERENCES syllabus_versions(id) ON DELETE CASCADE,
  parent_topic_id UUID REFERENCES syllabus_topics(id) ON DELETE CASCADE,
  topic_code VARCHAR(32) NOT NULL,
  title VARCHAR(200) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  objectives JSONB NOT NULL DEFAULT '[]'::jsonb,
  recommended_texts JSONB NOT NULL DEFAULT '[]'::jsonb,
  exam_weight_percent INTEGER NOT NULL DEFAULT 0 CHECK (exam_weight_percent >= 0 AND exam_weight_percent <= 100),
  sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  depth INTEGER NOT NULL DEFAULT 0 CHECK (depth >= 0 AND depth <= 5),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_syllabus_topics_version_code
  ON syllabus_topics (syllabus_version_id, topic_code);
CREATE INDEX IF NOT EXISTS idx_syllabus_topics_tree_traversal
  ON syllabus_topics (syllabus_version_id, parent_topic_id, sort_order);

-- Decoupled Analytics Snapshots (written asynchronously by Python analytics service)
CREATE TABLE IF NOT EXISTS analytics_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot_type VARCHAR(64) NOT NULL,
  subject_code VARCHAR(16) NOT NULL,
  syllabus_version_id UUID,
  model_version VARCHAR(48) NOT NULL,
  payload JSONB NOT NULL,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_analytics_snapshots_lookup
  ON analytics_snapshots (snapshot_type, subject_code, computed_at);
