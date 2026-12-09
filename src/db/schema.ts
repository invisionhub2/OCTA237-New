import { relations, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import type { ContentBlock } from '../domain/questions/content-blocks.ts';
import type { OptionKey, QuestionOption } from '../domain/questions/entities.ts';

// ============================================================================
// PostgreSQL Enums
// ============================================================================

export const userRoleEnum = pgEnum('user_role', [
  'student',
  'analyst',
  'reviewer',
  'curriculum_admin',
  'super_admin',
]);

export const subjectCategoryEnum = pgEnum('subject_category', [
  'core',
  'science',
  'arts',
  'commercial',
]);

export const syllabusVersionStatusEnum = pgEnum('syllabus_version_status', [
  'draft',
  'published',
  'archived',
]);

export const questionDifficultyEnum = pgEnum('question_difficulty', ['easy', 'medium', 'hard']);

export const questionVersionStatusEnum = pgEnum('question_version_status', [
  'draft',
  'published',
  'archived',
]);

export const extractionJobStatusEnum = pgEnum('extraction_job_status', [
  'queued',
  'ingesting',
  'segmenting',
  'classifying',
  'awaiting_review',
  'completed',
  'failed_retryable',
  'dead_letter',
  'cancelled',
]);

export const extractionReviewStatusEnum = pgEnum('extraction_review_status', [
  'auto_recommended',
  'needs_human_review',
  'approved',
  'rejected',
  'promoted',
]);

export const mediaAssetStatusEnum = pgEnum('media_asset_status', [
  'pending_upload',
  'ready',
  'failed',
]);

// ============================================================================
// Identity, Sessions & Audit Tables (Phase 3)
// ============================================================================

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: varchar('email', { length: 255 }).notNull().unique(),
    fullName: varchar('full_name', { length: 160 }).notNull(),
    passwordHash: text('password_hash').notNull(),
    role: userRoleEnum('role').notNull().default('student'),
    isActive: boolean('is_active').notNull().default(true),
    failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lockVersion: integer('lock_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_users_role_created_at').on(table.role, table.createdAt, table.id),
    index('idx_users_active_email')
      .on(table.email)
      .where(sql`${table.isActive} = true`),
    check('chk_users_failed_attempts_non_negative', sql`${table.failedLoginAttempts} >= 0`),
    check('chk_users_lock_version_positive', sql`${table.lockVersion} >= 1`),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
    ipAddress: varchar('ip_address', { length: 64 }),
    userAgent: varchar('user_agent', { length: 512 }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_sessions_active_token')
      .on(table.tokenHash, table.expiresAt)
      .where(sql`${table.revokedAt} IS NULL`),
    index('idx_sessions_user_id').on(table.userId),
  ],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    actorEmail: varchar('actor_email', { length: 255 }).notNull(),
    actorRole: userRoleEnum('actor_role').notNull(),
    action: varchar('action', { length: 100 }).notNull(),
    resourceType: varchar('resource_type', { length: 64 }).notNull(),
    resourceId: varchar('resource_id', { length: 128 }),
    correlationId: varchar('correlation_id', { length: 128 }),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_audit_logs_created_at_id').on(table.createdAt, table.id),
    index('idx_audit_logs_resource_composite').on(
      table.resourceType,
      table.resourceId,
      table.createdAt,
    ),
    index('idx_audit_logs_actor_created').on(table.actorId, table.createdAt),
  ],
);

// ============================================================================
// Curriculum & Hierarchical Syllabus Tables (Phase 5)
// ============================================================================

export const subjects = pgTable(
  'subjects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: varchar('code', { length: 16 }).notNull().unique(),
    name: varchar('name', { length: 120 }).notNull(),
    category: subjectCategoryEnum('category').notNull(),
    description: text('description').notNull().default(''),
    isActive: boolean('is_active').notNull().default(true),
    lockVersion: integer('lock_version').notNull().default(1),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_subjects_category_code').on(table.category, table.code, table.id),
    index('idx_subjects_active_code')
      .on(table.code)
      .where(sql`${table.isActive} = true`),
    check('chk_subjects_code_uppercase', sql`${table.code} = upper(${table.code})`),
    check('chk_subjects_lock_version_positive', sql`${table.lockVersion} >= 1`),
  ],
);

export const syllabusVersions = pgTable(
  'syllabus_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    subjectId: uuid('subject_id')
      .notNull()
      .references(() => subjects.id, { onDelete: 'cascade' }),
    versionNumber: integer('version_number').notNull(),
    versionLabel: varchar('version_label', { length: 32 }).notNull(),
    effectiveYear: integer('effective_year').notNull(),
    status: syllabusVersionStatusEnum('status').notNull().default('draft'),
    changeSummary: text('change_summary').notNull().default(''),
    checksum: varchar('checksum', { length: 64 }),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    publishedBy: uuid('published_by').references(() => users.id, { onDelete: 'set null' }),
    lockVersion: integer('lock_version').notNull().default(1),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_syllabus_versions_subject_number').on(table.subjectId, table.versionNumber),
    // At most ONE active draft version per subject at any time
    uniqueIndex('uq_syllabus_versions_one_draft_per_subject')
      .on(table.subjectId)
      .where(sql`${table.status} = 'draft'`),
    // At most ONE active published version per subject at any time
    uniqueIndex('uq_syllabus_versions_one_published_per_subject')
      .on(table.subjectId)
      .where(sql`${table.status} = 'published'`),
    index('idx_syllabus_versions_subject_status').on(
      table.subjectId,
      table.status,
      table.versionNumber,
    ),
    check('chk_syllabus_version_number_positive', sql`${table.versionNumber} >= 1`),
    check(
      'chk_syllabus_effective_year_range',
      sql`${table.effectiveYear} >= 1978 AND ${table.effectiveYear} <= 2100`,
    ),
    check('chk_syllabus_lock_version_positive', sql`${table.lockVersion} >= 1`),
  ],
);

/**
 * Adjacency-list representation for hierarchical JAMB syllabus topics.
 * Queried via PostgreSQL recursive CTE (`WITH RECURSIVE topic_tree AS ...`).
 */
export const syllabusTopics = pgTable(
  'syllabus_topics',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    syllabusVersionId: uuid('syllabus_version_id')
      .notNull()
      .references(() => syllabusVersions.id, { onDelete: 'cascade' }),
    parentTopicId: uuid('parent_topic_id').references((): AnyPgColumn => syllabusTopics.id, {
      onDelete: 'cascade',
    }),
    topicCode: varchar('topic_code', { length: 32 }).notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    description: text('description').notNull().default(''),
    objectives: jsonb('objectives').$type<string[]>().notNull().default([]),
    recommendedTexts: jsonb('recommended_texts').$type<string[]>().notNull().default([]),
    examWeightPercent: integer('exam_weight_percent').notNull().default(0),
    sortOrder: integer('sort_order').notNull().default(0),
    depth: integer('depth').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_syllabus_topics_version_code').on(table.syllabusVersionId, table.topicCode),
    index('idx_syllabus_topics_tree_traversal').on(
      table.syllabusVersionId,
      table.parentTopicId,
      table.sortOrder,
    ),
    check(
      'chk_syllabus_topics_weight_range',
      sql`${table.examWeightPercent} >= 0 AND ${table.examWeightPercent} <= 100`,
    ),
    check('chk_syllabus_topics_depth_range', sql`${table.depth} >= 0 AND ${table.depth} <= 5`),
    check('chk_syllabus_topics_sort_non_negative', sql`${table.sortOrder} >= 0`),
  ],
);

// ============================================================================
// Decoupled Read-Only Analytics Snapshot Store
// Kept intentionally separate from transactional foreign-key lock paths so the
// independent Python analytics service can write recomputed snapshots safely.
// ============================================================================

export const analyticsSnapshots = pgTable(
  'analytics_snapshots',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    snapshotType: varchar('snapshot_type', { length: 64 }).notNull(),
    subjectCode: varchar('subject_code', { length: 16 }).notNull(),
    syllabusVersionId: uuid('syllabus_version_id'),
    modelVersion: varchar('model_version', { length: 48 }).notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_analytics_snapshots_lookup').on(
      table.snapshotType,
      table.subjectCode,
      table.computedAt,
    ),
  ],
);

// ============================================================================
// Drizzle Relations
// ============================================================================

export const usersRelations = relations(users, ({ many }) => ({
  sessions: many(sessions),
  auditLogs: many(auditLogs),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, {
    fields: [sessions.userId],
    references: [users.id],
  }),
}));

export const subjectsRelations = relations(subjects, ({ many }) => ({
  syllabusVersions: many(syllabusVersions),
}));

export const syllabusVersionsRelations = relations(syllabusVersions, ({ one, many }) => ({
  subject: one(subjects, {
    fields: [syllabusVersions.subjectId],
    references: [subjects.id],
  }),
  topics: many(syllabusTopics),
}));

export const syllabusTopicsRelations = relations(syllabusTopics, ({ one, many }) => ({
  syllabusVersion: one(syllabusVersions, {
    fields: [syllabusTopics.syllabusVersionId],
    references: [syllabusVersions.id],
  }),
  parent: one(syllabusTopics, {
    fields: [syllabusTopics.parentTopicId],
    references: [syllabusTopics.id],
    relationName: 'topic_hierarchy',
  }),
  children: many(syllabusTopics, {
    relationName: 'topic_hierarchy',
  }),
}));

// ============================================================================
// Cloudinary Media Management Tables (Phase 8)
// ============================================================================

export const mediaAssets = pgTable(
  'media_assets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    cloudinaryPublicId: varchar('cloudinary_public_id', { length: 255 }).notNull(),
    contentHash: varchar('content_hash', { length: 64 }).notNull().unique(),
    originalFilename: varchar('original_filename', { length: 255 }).notNull(),
    mimeType: varchar('mime_type', { length: 80 }).notNull(),
    format: varchar('format', { length: 24 }).notNull(),
    width: integer('width'),
    height: integer('height'),
    bytes: integer('bytes').notNull().default(0),
    secureUrl: text('secure_url').notNull(),
    originalUrl: text('original_url').notNull(),
    status: mediaAssetStatusEnum('status').notNull().default('pending_upload'),
    referenceCount: integer('reference_count').notNull().default(0),
    lockVersion: integer('lock_version').notNull().default(1),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_media_assets_status_created').on(table.status, table.createdAt, table.id),
    index('idx_media_assets_public_id').on(table.cloudinaryPublicId),
    check('chk_media_assets_ref_non_negative', sql`${table.referenceCount} >= 0`),
    check('chk_media_assets_bytes_non_negative', sql`${table.bytes} >= 0`),
  ],
);

// ============================================================================
// Structured Question Bank & Immutable Versions (Phase 6)
// ============================================================================

export const questions = pgTable(
  'questions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    questionCode: varchar('question_code', { length: 48 }).notNull().unique(),
    subjectId: uuid('subject_id')
      .notNull()
      .references(() => subjects.id, { onDelete: 'restrict' }),
    syllabusVersionId: uuid('syllabus_version_id').references(() => syllabusVersions.id, {
      onDelete: 'set null',
    }),
    topicId: uuid('topic_id').references(() => syllabusTopics.id, { onDelete: 'set null' }),
    examYear: integer('exam_year').notNull(),
    paperType: varchar('paper_type', { length: 64 }).notNull().default('UTME'),
    difficulty: questionDifficultyEnum('difficulty').notNull().default('medium'),
    sourceProvenance: varchar('source_provenance', { length: 255 }).notNull().default('Manual'),
    isActive: boolean('is_active').notNull().default(true),
    lockVersion: integer('lock_version').notNull().default(1),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_questions_subject_topic_diff').on(
      table.subjectId,
      table.topicId,
      table.difficulty,
      table.id,
    ),
    index('idx_questions_code_asc').on(table.questionCode, table.id),
    check('chk_questions_exam_year', sql`${table.examYear} >= 1978 AND ${table.examYear} <= 2100`),
    check('chk_questions_lock_version', sql`${table.lockVersion} >= 1`),
  ],
);

export const questionVersions = pgTable(
  'question_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    questionId: uuid('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'cascade' }),
    versionNumber: integer('version_number').notNull(),
    versionLabel: varchar('version_label', { length: 32 }).notNull(),
    status: questionVersionStatusEnum('status').notNull().default('draft'),
    sourceBlocks: jsonb('source_blocks').$type<readonly ContentBlock[]>().notNull(),
    stemBlocks: jsonb('stem_blocks').$type<readonly ContentBlock[]>().notNull(),
    options: jsonb('options').$type<readonly QuestionOption[]>().notNull(),
    correctOption: varchar('correct_option', { length: 1 }).$type<OptionKey>().notNull(),
    explanationBlocks: jsonb('explanation_blocks')
      .$type<readonly ContentBlock[]>()
      .notNull()
      .default([]),
    searchableText: text('searchable_text').notNull().default(''),
    checksum: varchar('checksum', { length: 64 }),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    publishedBy: uuid('published_by').references(() => users.id, { onDelete: 'set null' }),
    lockVersion: integer('lock_version').notNull().default(1),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_question_versions_num').on(table.questionId, table.versionNumber),
    uniqueIndex('uq_question_versions_one_draft')
      .on(table.questionId)
      .where(sql`${table.status} = 'draft'`),
    uniqueIndex('uq_question_versions_one_published')
      .on(table.questionId)
      .where(sql`${table.status} = 'published'`),
    index('idx_question_versions_status_q').on(table.status, table.questionId),
    check('chk_qv_correct_option', sql`${table.correctOption} IN ('A', 'B', 'C', 'D')`),
    check('chk_qv_lock_version', sql`${table.lockVersion} >= 1`),
  ],
);

export const questionMediaLinks = pgTable(
  'question_media_links',
  {
    questionId: uuid('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'cascade' }),
    mediaAssetId: uuid('media_asset_id')
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.questionId, table.mediaAssetId] }),
    index('idx_question_media_links_asset').on(table.mediaAssetId),
  ],
);

// ============================================================================
// Document Extraction & AI Classification Pipeline (Phase 7)
// ============================================================================

export const extractionJobs = pgTable(
  'extraction_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    subjectId: uuid('subject_id')
      .notNull()
      .references(() => subjects.id, { onDelete: 'restrict' }),
    syllabusVersionId: uuid('syllabus_version_id').references(() => syllabusVersions.id, {
      onDelete: 'set null',
    }),
    idempotencyKey: varchar('idempotency_key', { length: 128 }).notNull().unique(),
    contentHash: varchar('content_hash', { length: 64 }).notNull(),
    sourceFilename: varchar('source_filename', { length: 255 }).notNull(),
    examYear: integer('exam_year').notNull(),
    status: extractionJobStatusEnum('status').notNull().default('queued'),
    totalSegments: integer('total_segments').notNull().default(0),
    processedSegments: integer('processed_segments').notNull().default(0),
    lastCheckpointIndex: integer('last_checkpoint_index').notNull().default(-1),
    attemptCount: integer('attempt_count').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    chunkSize: integer('chunk_size').notNull().default(4),
    concurrencyLimit: integer('concurrency_limit').notNull().default(2),
    errorMessage: text('error_message'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_extraction_jobs_status_created').on(table.status, table.createdAt, table.id),
    index('idx_extraction_jobs_subject_hash').on(table.subjectId, table.contentHash),
  ],
);

export const extractionSegments = pgTable(
  'extraction_segments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => extractionJobs.id, { onDelete: 'cascade' }),
    segmentIndex: integer('segment_index').notNull(),
    pageNumber: integer('page_number').notNull().default(1),
    boundingSummary: varchar('bounding_summary', { length: 160 }).notNull(),
    rawText: text('raw_text').notNull(),
    sourceBlocks: jsonb('source_blocks').$type<readonly ContentBlock[]>().notNull(),
    reconstructedBlocks: jsonb('reconstructed_blocks').$type<readonly ContentBlock[]>().notNull(),
    proposedOptions: jsonb('proposed_options').$type<readonly QuestionOption[]>().notNull(),
    proposedCorrectOption: varchar('proposed_correct_option', { length: 1 })
      .$type<OptionKey>()
      .notNull()
      .default('A'),
    suggestedTopicCode: varchar('suggested_topic_code', { length: 32 }),
    matchedTopicId: uuid('matched_topic_id').references(() => syllabusTopics.id, {
      onDelete: 'set null',
    }),
    confidence: doublePrecision('confidence').notNull().default(0),
    difficulty: questionDifficultyEnum('difficulty').notNull().default('medium'),
    rationale: text('rationale').notNull().default(''),
    reviewStatus: extractionReviewStatusEnum('review_status')
      .notNull()
      .default('needs_human_review'),
    promotedQuestionId: uuid('promoted_question_id').references(() => questions.id, {
      onDelete: 'set null',
    }),
    reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_extraction_segments_job_idx').on(table.jobId, table.segmentIndex),
    index('idx_extraction_segments_review').on(table.jobId, table.reviewStatus),
    check('chk_ext_seg_confidence', sql`${table.confidence} >= 0 AND ${table.confidence} <= 1`),
  ],
);

// ============================================================================
// Phase 9 — Practice and CBT Engine
// ============================================================================

export const examConfigs = pgTable(
  'exam_configs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    slug: varchar('slug', { length: 80 }).notNull().unique(),
    title: varchar('title', { length: 160 }).notNull(),
    subjectId: uuid('subject_id')
      .notNull()
      .references(() => subjects.id, { onDelete: 'restrict' }),
    mode: varchar('mode', { length: 32 }).notNull().default('timed_mock'),
    durationSeconds: integer('duration_seconds').notNull(),
    questionCount: integer('question_count').notNull(),
    passMarkPercent: integer('pass_mark_percent').notNull().default(50),
    topicFilterIds: jsonb('topic_filter_ids').$type<string[]>().notNull().default([]),
    isDeterministicSeeded: boolean('is_deterministic_seeded').notNull().default(true),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_exam_configs_subject_active').on(table.subjectId, table.isActive),
    check('chk_exam_cfg_duration', sql`${table.durationSeconds} >= 60`),
    check('chk_exam_cfg_qcount', sql`${table.questionCount} >= 1`),
  ],
);

export const examSessions = pgTable(
  'exam_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    configId: uuid('config_id')
      .notNull()
      .references(() => examConfigs.id, { onDelete: 'restrict' }),
    studentId: uuid('student_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    subjectId: uuid('subject_id')
      .notNull()
      .references(() => subjects.id, { onDelete: 'restrict' }),
    status: varchar('status', { length: 24 }).notNull().default('CREATED'),
    selectionSeed: varchar('selection_seed', { length: 128 }).notNull(),
    durationSeconds: integer('duration_seconds').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    gradedAt: timestamp('graded_at', { withTimezone: true }),
    totalQuestions: integer('total_questions').notNull().default(0),
    answeredCount: integer('answered_count').notNull().default(0),
    correctCount: integer('correct_count'),
    scorePercent: doublePrecision('score_percent'),
    utmeScaledScore: integer('utme_scaled_score'),
    lockVersion: integer('lock_version').notNull().default(1),
    clientMode: varchar('client_mode', { length: 16 }).notNull().default('online'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_exam_sessions_student_created').on(table.studentId, table.createdAt),
    index('idx_exam_sessions_status_expires').on(table.status, table.expiresAt),
  ],
);

export const examSessionItems = pgTable(
  'exam_session_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => examSessions.id, { onDelete: 'cascade' }),
    questionId: uuid('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'restrict' }),
    questionVersionId: uuid('question_version_id')
      .notNull()
      .references(() => questionVersions.id, { onDelete: 'restrict' }),
    position: integer('position').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_exam_session_item_pos').on(table.sessionId, table.position),
    uniqueIndex('uq_exam_session_item_q').on(table.sessionId, table.questionId),
  ],
);

export const examAnswers = pgTable(
  'exam_answers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => examSessions.id, { onDelete: 'cascade' }),
    questionId: uuid('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'restrict' }),
    selectedOption: varchar('selected_option', { length: 1 }).$type<OptionKey>(),
    isFlagged: boolean('is_flagged').notNull().default(false),
    timeSpentSeconds: integer('time_spent_seconds').notNull().default(0),
    idempotencyKey: varchar('idempotency_key', { length: 128 }).notNull(),
    isCorrect: boolean('is_correct'),
    answeredAt: timestamp('answered_at', { withTimezone: true }).notNull().defaultNow(),
    lockVersion: integer('lock_version').notNull().default(1),
  },
  (table) => [
    uniqueIndex('uq_exam_answers_session_q').on(table.sessionId, table.questionId),
    index('idx_exam_answers_idempotency').on(table.sessionId, table.idempotencyKey),
  ],
);

// ============================================================================
// Phase 10 & 11 — Historical Analytics & Prediction Engine
// ============================================================================

export const analyticsDatasets = pgTable(
  'analytics_datasets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    datasetVersion: varchar('dataset_version', { length: 64 }).notNull(),
    calculationVersion: varchar('calculation_version', { length: 32 }).notNull(),
    subjectId: uuid('subject_id')
      .notNull()
      .references(() => subjects.id, { onDelete: 'cascade' }),
    minYear: integer('min_year').notNull(),
    maxYear: integer('max_year').notNull(),
    missingYears: jsonb('missing_years').$type<number[]>().notNull().default([]),
    totalObservedQuestions: integer('total_observed_questions').notNull().default(0),
    sourceChecksum: varchar('source_checksum', { length: 64 }).notNull(),
    pipelineEngine: varchar('pipeline_engine', { length: 32 }).notNull().default('sql_ts_fallback'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_analytics_datasets_subject_created').on(table.subjectId, table.createdAt)],
);

export const historicalTopicMetrics = pgTable(
  'historical_topic_metrics',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    datasetId: uuid('dataset_id')
      .notNull()
      .references(() => analyticsDatasets.id, { onDelete: 'cascade' }),
    subjectId: uuid('subject_id')
      .notNull()
      .references(() => subjects.id, { onDelete: 'cascade' }),
    topicId: uuid('topic_id')
      .notNull()
      .references(() => syllabusTopics.id, { onDelete: 'cascade' }),
    observedYearsCount: integer('observed_years_count').notNull(),
    missingYearsCount: integer('missing_years_count').notNull(),
    totalQuestionCount: integer('total_question_count').notNull(),
    meanQuestionsPerObservedYear: doublePrecision('mean_questions_per_observed_year').notNull(),
    stdDevQuestions: doublePrecision('std_dev_questions').notNull(),
    shareOfTotalPercent: doublePrecision('share_of_total_percent').notNull(),
    linearTrendSlope: doublePrecision('linear_trend_slope').notNull(),
    easySharePercent: doublePrecision('easy_share_percent').notNull(),
    mediumSharePercent: doublePrecision('medium_share_percent').notNull(),
    hardSharePercent: doublePrecision('hard_share_percent').notNull(),
    lastAppearedYear: integer('last_appeared_year'),
    yearlySeries: jsonb('yearly_series').$type<unknown[]>().notNull(),
  },
  (table) => [
    uniqueIndex('uq_hist_topic_metrics_dataset_topic').on(table.datasetId, table.topicId),
    index('idx_hist_topic_metrics_subject').on(table.subjectId, table.shareOfTotalPercent),
  ],
);

export const predictionRuns = pgTable(
  'prediction_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    subjectId: uuid('subject_id')
      .notNull()
      .references(() => subjects.id, { onDelete: 'cascade' }),
    datasetId: uuid('dataset_id')
      .notNull()
      .references(() => analyticsDatasets.id, { onDelete: 'cascade' }),
    targetExamYear: integer('target_exam_year').notNull(),
    strategyKey: varchar('strategy_key', { length: 64 }).notNull(),
    modelVersion: varchar('model_version', { length: 64 }).notNull(),
    randomSeed: integer('random_seed').notNull().default(42),
    backtestMetrics: jsonb('backtest_metrics').$type<Record<string, unknown>>().notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_prediction_runs_subject_created').on(table.subjectId, table.createdAt)],
);

export const topicPredictions = pgTable(
  'topic_predictions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => predictionRuns.id, { onDelete: 'cascade' }),
    topicId: uuid('topic_id')
      .notNull()
      .references(() => syllabusTopics.id, { onDelete: 'cascade' }),
    rawScore: doublePrecision('raw_score').notNull(),
    calibratedProbability: doublePrecision('calibrated_probability').notNull(),
    expectedQuestionSharePercent: doublePrecision('expected_question_share_percent').notNull(),
    rankPosition: integer('rank_position').notNull(),
    evidence: jsonb('evidence').$type<Record<string, unknown>>().notNull(),
  },
  (table) => [
    uniqueIndex('uq_topic_predictions_run_topic').on(table.runId, table.topicId),
    index('idx_topic_predictions_rank').on(table.runId, table.rankPosition),
    check(
      'chk_topic_pred_prob',
      sql`${table.calibratedProbability} >= 0 AND ${table.calibratedProbability} <= 1`,
    ),
  ],
);

// ============================================================================
// Phase 12 — Student Mastery & Personalisation
// ============================================================================

export const studentTopicMastery = pgTable(
  'student_topic_mastery',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    studentId: uuid('student_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    subjectId: uuid('subject_id')
      .notNull()
      .references(() => subjects.id, { onDelete: 'cascade' }),
    topicId: uuid('topic_id')
      .notNull()
      .references(() => syllabusTopics.id, { onDelete: 'cascade' }),
    attemptsCount: integer('attempts_count').notNull().default(0),
    correctCount: integer('correct_count').notNull().default(0),
    avgTimeSeconds: doublePrecision('avg_time_seconds').notNull().default(0),
    rawAccuracy: doublePrecision('raw_accuracy').notNull().default(0),
    masteryScore: doublePrecision('mastery_score').notNull().default(0.5),
    confidenceLower: doublePrecision('confidence_lower').notNull().default(0.05),
    confidenceUpper: doublePrecision('confidence_upper').notNull().default(0.95),
    uncertaintyWidth: doublePrecision('uncertainty_width').notNull().default(0.9),
    confidenceLevel: varchar('confidence_level', { length: 32 })
      .notNull()
      .default('INSUFFICIENT_DATA'),
    scoringStrategyKey: varchar('scoring_strategy_key', { length: 32 })
      .notNull()
      .default('confidence_weighted'),
    lastPracticedAt: timestamp('last_practiced_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_student_topic_mastery').on(table.studentId, table.topicId),
    index('idx_student_mastery_subject').on(table.studentId, table.subjectId),
  ],
);

// ============================================================================
// Phase 13 — Subscriptions and Payments
// ============================================================================

export const subscriptionPlans = pgTable('subscription_plans', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: varchar('code', { length: 32 }).notNull().unique(),
  name: varchar('name', { length: 120 }).notNull(),
  description: text('description').notNull(),
  priceNgnKobo: integer('price_ngn_kobo').notNull(),
  billingIntervalDays: integer('billing_interval_days').notNull().default(30),
  maxOfflinePacks: integer('max_offline_packs').notNull().default(1),
  dailyCbtSessionLimit: integer('daily_cbt_session_limit').notNull().default(5),
  includesPredictions: boolean('includes_predictions').notNull().default(true),
  includesMasteryEngine: boolean('includes_mastery_engine').notNull().default(true),
  offlineGraceDays: integer('offline_grace_days').notNull().default(3),
  isActive: boolean('is_active').notNull().default(true),
});

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    planId: uuid('plan_id')
      .notNull()
      .references(() => subscriptionPlans.id, { onDelete: 'restrict' }),
    planCode: varchar('plan_code', { length: 32 }).notNull(),
    status: varchar('status', { length: 24 }).notNull().default('PENDING'),
    provider: varchar('provider', { length: 32 }).notNull(),
    providerSubscriptionCode: varchar('provider_subscription_code', { length: 128 }),
    currentPeriodStart: timestamp('current_period_start', { withTimezone: true }).notNull(),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }).notNull(),
    cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
    lockVersion: integer('lock_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_subscriptions_user_status').on(table.userId, table.status)],
);

export const paymentTransactions = pgTable(
  'payment_transactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    subscriptionId: uuid('subscription_id').references(() => subscriptions.id, {
      onDelete: 'set null',
    }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: varchar('provider', { length: 32 }).notNull(),
    idempotencyKey: varchar('idempotency_key', { length: 128 }).notNull().unique(),
    providerReference: varchar('provider_reference', { length: 128 }).notNull().unique(),
    amountNgnKobo: integer('amount_ngn_kobo').notNull(),
    currency: varchar('currency', { length: 8 }).notNull().default('NGN'),
    status: varchar('status', { length: 24 }).notNull().default('INITIALIZED'),
    authorizationUrl: text('authorization_url'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_payment_tx_user_created').on(table.userId, table.createdAt)],
);

export const paymentWebhookEvents = pgTable(
  'payment_webhook_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    provider: varchar('provider', { length: 32 }).notNull(),
    externalEventId: varchar('external_event_id', { length: 160 }).notNull(),
    eventType: varchar('event_type', { length: 80 }).notNull(),
    signatureVerified: boolean('signature_verified').notNull().default(false),
    processingStatus: varchar('processing_status', { length: 32 }).notNull().default('RECEIVED'),
    rawPayload: text('raw_payload').notNull(),
    errorMessage: text('error_message'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (table) => [uniqueIndex('uq_webhook_provider_event').on(table.provider, table.externalEventId)],
);

// ============================================================================
// Phase 14 — Offline Outbox Deduplication Receipts
// ============================================================================

export const offlineSyncReceipts = pgTable(
  'offline_sync_receipts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    operationId: varchar('operation_id', { length: 128 }).notNull(),
    operationType: varchar('operation_type', { length: 48 }).notNull(),
    entityId: varchar('entity_id', { length: 128 }).notNull(),
    status: varchar('status', { length: 24 }).notNull(),
    serverVersion: integer('server_version'),
    processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('uq_offline_sync_user_op').on(table.userId, table.operationId)],
);

// ============================================================================
// Phase 15 — Transactional Outbox & Notifications
// ============================================================================

export const domainOutboxEvents = pgTable(
  'domain_outbox_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventType: varchar('event_type', { length: 96 }).notNull(),
    correlationId: varchar('correlation_id', { length: 64 }),
    idempotencyKey: varchar('idempotency_key', { length: 160 }).notNull().unique(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    status: varchar('status', { length: 24 }).notNull().default('PENDING'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
  },
  (table) => [index('idx_outbox_status_created').on(table.status, table.createdAt)],
);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    recipientUserId: uuid('recipient_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    templateKey: varchar('template_key', { length: 64 }).notNull(),
    channel: varchar('channel', { length: 24 }).notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    bodyText: text('body_text').notNull(),
    bodyHtml: text('body_html'),
    idempotencyKey: varchar('idempotency_key', { length: 180 }).notNull().unique(),
    status: varchar('status', { length: 24 }).notNull().default('PENDING'),
    providerMessageId: varchar('provider_message_id', { length: 160 }),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_notifications_recipient_created').on(table.recipientUserId, table.createdAt),
    index('idx_notifications_status_created').on(table.status, table.createdAt),
  ],
);
