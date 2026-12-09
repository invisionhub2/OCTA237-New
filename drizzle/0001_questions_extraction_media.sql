-- JAMB Examination Intelligence Platform
-- Phase 6, 7 & 8: Structured Question Bank, Extraction Pipeline & Cloudinary Media Management

DO $$ BEGIN
  CREATE TYPE question_difficulty AS ENUM ('easy', 'medium', 'hard');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE question_version_status AS ENUM ('draft', 'published', 'archived');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE extraction_job_status AS ENUM (
    'queued',
    'ingesting',
    'segmenting',
    'classifying',
    'awaiting_review',
    'completed',
    'failed_retryable',
    'dead_letter',
    'cancelled'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE extraction_review_status AS ENUM (
    'auto_recommended',
    'needs_human_review',
    'approved',
    'rejected',
    'promoted'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE media_asset_status AS ENUM ('pending_upload', 'ready', 'failed');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS media_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cloudinary_public_id VARCHAR(255) NOT NULL,
  content_hash VARCHAR(64) NOT NULL UNIQUE,
  original_filename VARCHAR(255) NOT NULL,
  mime_type VARCHAR(80) NOT NULL,
  format VARCHAR(24) NOT NULL,
  width INTEGER,
  height INTEGER,
  bytes INTEGER NOT NULL DEFAULT 0 CHECK (bytes >= 0),
  secure_url TEXT NOT NULL,
  original_url TEXT NOT NULL,
  status media_asset_status NOT NULL DEFAULT 'pending_upload',
  reference_count INTEGER NOT NULL DEFAULT 0 CHECK (reference_count >= 0),
  lock_version INTEGER NOT NULL DEFAULT 1,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_media_assets_status_created
  ON media_assets(status, created_at, id);
CREATE INDEX IF NOT EXISTS idx_media_assets_public_id
  ON media_assets(cloudinary_public_id);

CREATE TABLE IF NOT EXISTS questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_code VARCHAR(48) NOT NULL UNIQUE,
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
  syllabus_version_id UUID REFERENCES syllabus_versions(id) ON DELETE SET NULL,
  topic_id UUID REFERENCES syllabus_topics(id) ON DELETE SET NULL,
  exam_year INTEGER NOT NULL CHECK (exam_year >= 1978 AND exam_year <= 2100),
  paper_type VARCHAR(64) NOT NULL DEFAULT 'UTME',
  difficulty question_difficulty NOT NULL DEFAULT 'medium',
  source_provenance VARCHAR(255) NOT NULL DEFAULT 'Manual',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  lock_version INTEGER NOT NULL DEFAULT 1 CHECK (lock_version >= 1),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_questions_subject_topic_diff
  ON questions(subject_id, topic_id, difficulty, id);
CREATE INDEX IF NOT EXISTS idx_questions_code_asc
  ON questions(question_code, id);

CREATE TABLE IF NOT EXISTS question_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  version_label VARCHAR(32) NOT NULL,
  status question_version_status NOT NULL DEFAULT 'draft',
  source_blocks JSONB NOT NULL,
  stem_blocks JSONB NOT NULL,
  options JSONB NOT NULL,
  correct_option VARCHAR(1) NOT NULL CHECK (correct_option IN ('A', 'B', 'C', 'D')),
  explanation_blocks JSONB NOT NULL DEFAULT '[]'::jsonb,
  searchable_text TEXT NOT NULL DEFAULT '',
  checksum VARCHAR(64),
  published_at TIMESTAMPTZ,
  published_by UUID REFERENCES users(id) ON DELETE SET NULL,
  lock_version INTEGER NOT NULL DEFAULT 1 CHECK (lock_version >= 1),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_question_versions_num
  ON question_versions(question_id, version_number);
CREATE UNIQUE INDEX IF NOT EXISTS uq_question_versions_one_draft
  ON question_versions(question_id) WHERE status = 'draft';
CREATE UNIQUE INDEX IF NOT EXISTS uq_question_versions_one_published
  ON question_versions(question_id) WHERE status = 'published';
CREATE INDEX IF NOT EXISTS idx_question_versions_status_q
  ON question_versions(status, question_id);
CREATE INDEX IF NOT EXISTS idx_question_versions_fts
  ON question_versions USING GIN (to_tsvector('english', searchable_text));

CREATE TABLE IF NOT EXISTS question_media_links (
  question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  media_asset_id UUID NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (question_id, media_asset_id)
);

CREATE INDEX IF NOT EXISTS idx_question_media_links_asset
  ON question_media_links(media_asset_id);

CREATE TABLE IF NOT EXISTS extraction_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
  syllabus_version_id UUID REFERENCES syllabus_versions(id) ON DELETE SET NULL,
  idempotency_key VARCHAR(128) NOT NULL UNIQUE,
  content_hash VARCHAR(64) NOT NULL,
  source_filename VARCHAR(255) NOT NULL,
  exam_year INTEGER NOT NULL,
  status extraction_job_status NOT NULL DEFAULT 'queued',
  total_segments INTEGER NOT NULL DEFAULT 0,
  processed_segments INTEGER NOT NULL DEFAULT 0,
  last_checkpoint_index INTEGER NOT NULL DEFAULT -1,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  chunk_size INTEGER NOT NULL DEFAULT 4,
  concurrency_limit INTEGER NOT NULL DEFAULT 2,
  error_message TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_extraction_jobs_status_created
  ON extraction_jobs(status, created_at, id);
CREATE INDEX IF NOT EXISTS idx_extraction_jobs_subject_hash
  ON extraction_jobs(subject_id, content_hash);

CREATE TABLE IF NOT EXISTS extraction_segments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES extraction_jobs(id) ON DELETE CASCADE,
  segment_index INTEGER NOT NULL,
  page_number INTEGER NOT NULL DEFAULT 1,
  bounding_summary VARCHAR(160) NOT NULL,
  raw_text TEXT NOT NULL,
  source_blocks JSONB NOT NULL,
  reconstructed_blocks JSONB NOT NULL,
  proposed_options JSONB NOT NULL,
  proposed_correct_option VARCHAR(1) NOT NULL DEFAULT 'A',
  suggested_topic_code VARCHAR(32),
  matched_topic_id UUID REFERENCES syllabus_topics(id) ON DELETE SET NULL,
  confidence DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (confidence >= 0 AND confidence <= 1),
  difficulty question_difficulty NOT NULL DEFAULT 'medium',
  rationale TEXT NOT NULL DEFAULT '',
  review_status extraction_review_status NOT NULL DEFAULT 'needs_human_review',
  promoted_question_id UUID REFERENCES questions(id) ON DELETE SET NULL,
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_extraction_segments_job_idx
  ON extraction_segments(job_id, segment_index);
CREATE INDEX IF NOT EXISTS idx_extraction_segments_review
  ON extraction_segments(job_id, review_status);
