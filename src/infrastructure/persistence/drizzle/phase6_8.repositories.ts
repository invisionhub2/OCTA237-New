import { and, asc, desc, eq, gt, ilike, inArray, isNotNull, or, sql } from 'drizzle-orm';
import type {
  CreateExtractionJobInput,
  CreateExtractionSegmentInput,
  ExtractionRepository,
} from '../../../application/ports/extraction.ports.ts';
import type {
  CreateMediaAssetInput,
  MediaRepository,
} from '../../../application/ports/media.port.ts';
import type {
  CreateQuestionInput,
  QuestionFilterParams,
  QuestionRepository,
  UpdateDraftQuestionVersionInput,
} from '../../../application/ports/questions.repository.port.ts';
import type { AppDatabase } from '../../../db/index.ts';
import {
  extractionJobs,
  extractionSegments,
  mediaAssets,
  questionMediaLinks,
  questions,
  questionVersions,
  subjects,
  syllabusTopics,
} from '../../../db/schema.ts';
import { ConflictError, InternalError, NotFoundError } from '../../../domain/errors/app-error.ts';
import type {
  ExtractionContentType,
  ExtractionJob,
  ExtractionSegmentRecord,
} from '../../../domain/extraction/entities.ts';
import type {
  ExtractionJobStatus,
  ExtractionSegmentReviewStatus,
} from '../../../domain/extraction/state-machine.ts';
import {
  MediaAssetStatus,
  assertAssetDeletable,
  type MediaAsset,
} from '../../../domain/media/entities.ts';
import {
  clampPageLimit,
  decodeCursor,
  encodeCursor,
  type CursorPage,
} from '../../../domain/pagination/cursor.ts';
import type { ContentBlock } from '../../../domain/questions/content-blocks.ts';
import {
  QuestionDifficulty,
  QuestionVersionStatus,
  type OptionKey,
  type Question,
  type QuestionOption,
  type QuestionVersion,
  type QuestionWithActiveVersion,
} from '../../../domain/questions/entities.ts';

function getPgErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  const direct = (error as { code?: unknown }).code;
  if (typeof direct === 'string') {
    return direct;
  }
  const cause = (error as { cause?: unknown }).cause;
  if (
    typeof cause === 'object' &&
    cause !== null &&
    typeof (cause as { code?: unknown }).code === 'string'
  ) {
    return (cause as { code: string }).code;
  }
  return undefined;
}

function mapQuestionRow(row: typeof questions.$inferSelect): Question {
  return {
    id: row.id,
    questionCode: row.questionCode,
    subjectId: row.subjectId,
    syllabusVersionId: row.syllabusVersionId,
    topicId: row.topicId,
    examYear: row.examYear,
    paperType: row.paperType,
    difficulty: row.difficulty as QuestionDifficulty,
    sourceProvenance: row.sourceProvenance,
    isActive: row.isActive,
    lockVersion: row.lockVersion,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapQuestionVersionRow(row: typeof questionVersions.$inferSelect): QuestionVersion {
  return {
    id: row.id,
    questionId: row.questionId,
    versionNumber: row.versionNumber,
    versionLabel: row.versionLabel,
    status: row.status as QuestionVersionStatus,
    sourceBlocks: row.sourceBlocks,
    stemBlocks: row.stemBlocks,
    options: row.options,
    correctOption: row.correctOption,
    explanationBlocks: row.explanationBlocks,
    searchableText: row.searchableText,
    checksum: row.checksum,
    publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
    publishedBy: row.publishedBy,
    lockVersion: row.lockVersion,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapMediaAssetRow(row: typeof mediaAssets.$inferSelect): MediaAsset {
  return {
    id: row.id,
    cloudinaryPublicId: row.cloudinaryPublicId,
    contentHash: row.contentHash,
    originalFilename: row.originalFilename,
    mimeType: row.mimeType,
    format: row.format,
    width: row.width,
    height: row.height,
    bytes: row.bytes,
    secureUrl: row.secureUrl,
    originalUrl: row.originalUrl,
    status: row.status as MediaAssetStatus,
    referenceCount: row.referenceCount,
    lockVersion: row.lockVersion,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapExtractionJobRow(row: typeof extractionJobs.$inferSelect): ExtractionJob {
  return {
    id: row.id,
    subjectId: row.subjectId,
    syllabusVersionId: row.syllabusVersionId,
    idempotencyKey: row.idempotencyKey,
    contentHash: row.contentHash,
    sourceFilename: row.sourceFilename,
    contentType: row.contentType as ExtractionContentType,
    sourceByteSize: row.sourceByteSize,
    pageCount: row.pageCount,
    sourceStorageKey: row.sourceStorageKey,
    examYear: row.examYear,
    status: row.status as ExtractionJobStatus,
    totalSegments: row.totalSegments,
    processedSegments: row.processedSegments,
    lastCheckpointIndex: row.lastCheckpointIndex,
    attemptCount: row.attemptCount,
    maxAttempts: row.maxAttempts,
    chunkSize: row.chunkSize,
    concurrencyLimit: row.concurrencyLimit,
    errorMessage: row.errorMessage,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapExtractionSegmentRow(
  row: typeof extractionSegments.$inferSelect,
): ExtractionSegmentRecord {
  return {
    id: row.id,
    jobId: row.jobId,
    segmentIndex: row.segmentIndex,
    pageNumber: row.pageNumber,
    boundingSummary: row.boundingSummary,
    rawText: row.rawText,
    sourceBlocks: row.sourceBlocks,
    reconstructedBlocks: row.reconstructedBlocks,
    proposedOptions: row.proposedOptions,
    proposedCorrectOption: row.proposedCorrectOption,
    suggestedTopicCode: row.suggestedTopicCode,
    matchedTopicId: row.matchedTopicId,
    confidence: Number(row.confidence),
    difficulty: row.difficulty as QuestionDifficulty,
    rationale: row.rationale,
    reviewStatus: row.reviewStatus as ExtractionSegmentReviewStatus,
    promotedQuestionId: row.promotedQuestionId,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class DrizzleQuestionRepository implements QuestionRepository {
  private readonly db: AppDatabase;

  constructor(db: AppDatabase) {
    this.db = db;
  }

  public async findById(id: string): Promise<Question | null> {
    try {
      const [row] = await this.db.select().from(questions).where(eq(questions.id, id)).limit(1);
      return row ? mapQuestionRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to fetch question.', error);
    }
  }

  public async findByCode(questionCode: string): Promise<Question | null> {
    try {
      const [row] = await this.db
        .select()
        .from(questions)
        .where(eq(questions.questionCode, questionCode.toUpperCase()))
        .limit(1);
      return row ? mapQuestionRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to fetch question by code.', error);
    }
  }

  public async findDetailById(
    id: string,
    includeDrafts: boolean,
  ): Promise<QuestionWithActiveVersion | null> {
    try {
      const [qRow] = await this.db.select().from(questions).where(eq(questions.id, id)).limit(1);
      if (!qRow) {
        return null;
      }
      const hydrated = await this.hydrateDetails([qRow], includeDrafts);
      return hydrated[0] ?? null;
    } catch (error) {
      if (error instanceof ConflictError) {
        throw error;
      }
      throw new InternalError('Failed to fetch question details.', error);
    }
  }

  public async listPaginated(
    params: QuestionFilterParams,
  ): Promise<CursorPage<QuestionWithActiveVersion>> {
    const limit = clampPageLimit(params.limit);
    const conditions = [eq(questions.isActive, true)];

    if (params.subjectId) {
      conditions.push(eq(questions.subjectId, params.subjectId));
    }
    if (params.topicId) {
      conditions.push(eq(questions.topicId, params.topicId));
    }
    if (params.difficulty) {
      conditions.push(eq(questions.difficulty, params.difficulty));
    }
    if (params.cursor) {
      const decoded = decodeCursor(params.cursor);
      conditions.push(
        or(
          gt(questions.questionCode, decoded.sortValue),
          and(eq(questions.questionCode, decoded.sortValue), gt(questions.id, decoded.id)),
        )!,
      );
    }

    if (params.search && params.search.trim().length > 0) {
      const pattern = `%${params.search.trim()}%`;
      const matchingVersionRows = await this.db
        .select({ questionId: questionVersions.questionId })
        .from(questionVersions)
        .where(ilike(questionVersions.searchableText, pattern));
      const matchedIds = Array.from(new Set(matchingVersionRows.map((r) => r.questionId)));

      if (matchedIds.length > 0) {
        conditions.push(
          or(ilike(questions.questionCode, pattern), inArray(questions.id, matchedIds))!,
        );
      } else {
        conditions.push(ilike(questions.questionCode, pattern));
      }
    }

    if (!params.includeDrafts || params.status) {
      const targetStatus = params.includeDrafts
        ? (params.status ?? QuestionVersionStatus.PUBLISHED)
        : QuestionVersionStatus.PUBLISHED;
      const statusMatches = await this.db
        .select({ questionId: questionVersions.questionId })
        .from(questionVersions)
        .where(eq(questionVersions.status, targetStatus));
      const ids = Array.from(new Set(statusMatches.map((r) => r.questionId)));
      if (ids.length === 0) {
        return { items: [], nextCursor: null, hasMore: false };
      }
      conditions.push(inArray(questions.id, ids));
    }

    try {
      const rows = await this.db
        .select()
        .from(questions)
        .where(and(...conditions))
        .orderBy(asc(questions.questionCode), asc(questions.id))
        .limit(limit + 1);

      const hasMore = rows.length > limit;
      const sliced = hasMore ? rows.slice(0, limit) : rows;
      const items = await this.hydrateDetails(sliced, params.includeDrafts);
      const last = sliced[sliced.length - 1];

      return {
        items,
        hasMore,
        nextCursor:
          hasMore && last ? encodeCursor({ sortValue: last.questionCode, id: last.id }) : null,
      };
    } catch (error) {
      throw new InternalError('Failed to list questions.', error);
    }
  }

  public async listAllPublishedForSubject(
    subjectId: string,
    topicFilterIds?: readonly string[],
  ): Promise<readonly QuestionWithActiveVersion[]> {
    try {
      const publishedMatches = await this.db
        .select({ questionId: questionVersions.questionId })
        .from(questionVersions)
        .where(eq(questionVersions.status, QuestionVersionStatus.PUBLISHED));

      const publishedIds = Array.from(new Set(publishedMatches.map((r) => r.questionId)));
      if (publishedIds.length === 0) {
        return [];
      }

      const conditions = [
        eq(questions.isActive, true),
        eq(questions.subjectId, subjectId),
        inArray(questions.id, publishedIds),
      ];
      if (topicFilterIds && topicFilterIds.length > 0) {
        conditions.push(inArray(questions.topicId, [...topicFilterIds]));
      }

      const rows = await this.db
        .select()
        .from(questions)
        .where(and(...conditions))
        .orderBy(asc(questions.questionCode), asc(questions.id));

      return this.hydrateDetails(rows, false);
    } catch (error) {
      throw new InternalError('Failed to list published subject questions.', error);
    }
  }

  public async listVersions(
    questionId: string,
    includeDrafts: boolean,
  ): Promise<readonly QuestionVersion[]> {
    try {
      const condition = includeDrafts
        ? eq(questionVersions.questionId, questionId)
        : and(
            eq(questionVersions.questionId, questionId),
            or(eq(questionVersions.status, 'published'), eq(questionVersions.status, 'archived')),
          );
      const rows = await this.db
        .select()
        .from(questionVersions)
        .where(condition)
        .orderBy(desc(questionVersions.versionNumber));
      return rows.map(mapQuestionVersionRow);
    } catch (error) {
      throw new InternalError('Failed to list question versions.', error);
    }
  }

  public async findVersionById(versionId: string): Promise<QuestionVersion | null> {
    try {
      const [row] = await this.db
        .select()
        .from(questionVersions)
        .where(eq(questionVersions.id, versionId))
        .limit(1);
      return row ? mapQuestionVersionRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to fetch question version.', error);
    }
  }

  public async findDraftVersion(questionId: string): Promise<QuestionVersion | null> {
    try {
      const [row] = await this.db
        .select()
        .from(questionVersions)
        .where(
          and(eq(questionVersions.questionId, questionId), eq(questionVersions.status, 'draft')),
        )
        .limit(1);
      return row ? mapQuestionVersionRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to find draft question version.', error);
    }
  }

  public async createWithInitialVersion(
    input: CreateQuestionInput,
  ): Promise<QuestionWithActiveVersion> {
    try {
      const createdId = await this.db.transaction(async (tx) => {
        const [qRow] = await tx
          .insert(questions)
          .values({
            questionCode: input.questionCode.toUpperCase(),
            subjectId: input.subjectId,
            syllabusVersionId: input.syllabusVersionId,
            topicId: input.topicId,
            examYear: input.examYear,
            paperType: input.paperType,
            difficulty: input.difficulty,
            sourceProvenance: input.sourceProvenance,
            createdBy: input.createdBy,
          })
          .returning();
        if (!qRow) {
          throw new InternalError('Failed to insert question record.');
        }

        const isPublished = Boolean(input.publishImmediately);
        await tx.insert(questionVersions).values({
          questionId: qRow.id,
          versionNumber: 1,
          versionLabel: input.versionLabel,
          status: isPublished ? 'published' : 'draft',
          sourceBlocks: [...input.sourceBlocks],
          stemBlocks: [...input.stemBlocks],
          options: [...input.options],
          correctOption: input.correctOption,
          explanationBlocks: [...input.explanationBlocks],
          searchableText: input.searchableText,
          checksum: input.checksum ?? null,
          publishedAt: isPublished ? new Date() : null,
          publishedBy: isPublished ? input.createdBy : null,
          createdBy: input.createdBy,
        });

        return qRow.id;
      });

      const detail = await this.findDetailById(createdId, true);
      if (!detail) {
        throw new InternalError('Created question detail could not be loaded.');
      }
      return detail;
    } catch (error) {
      if (getPgErrorCode(error) === '23505') {
        throw new ConflictError(`Question code '${input.questionCode}' already exists.`);
      }
      throw new InternalError('Failed to create question.', error);
    }
  }

  public async createDraftVersion(params: {
    readonly questionId: string;
    readonly versionLabel: string;
    readonly cloneFromVersionId: string | null;
    readonly createdBy: string;
  }): Promise<QuestionVersion> {
    try {
      return await this.db.transaction(async (tx) => {
        const [latest] = await tx
          .select({
            maxNum: sql<number>`coalesce(max(${questionVersions.versionNumber}), 0)::int`,
          })
          .from(questionVersions)
          .where(eq(questionVersions.questionId, params.questionId));

        const sourceVersion = params.cloneFromVersionId
          ? (
              await tx
                .select()
                .from(questionVersions)
                .where(eq(questionVersions.id, params.cloneFromVersionId))
                .limit(1)
            )[0]
          : (
              await tx
                .select()
                .from(questionVersions)
                .where(eq(questionVersions.questionId, params.questionId))
                .orderBy(desc(questionVersions.versionNumber))
                .limit(1)
            )[0];

        if (!sourceVersion) {
          throw new NotFoundError('QuestionVersion', params.questionId);
        }

        const [inserted] = await tx
          .insert(questionVersions)
          .values({
            questionId: params.questionId,
            versionNumber: (latest?.maxNum ?? 0) + 1,
            versionLabel: params.versionLabel,
            status: 'draft',
            sourceBlocks: [...sourceVersion.sourceBlocks],
            stemBlocks: [...sourceVersion.stemBlocks],
            options: [...sourceVersion.options],
            correctOption: sourceVersion.correctOption,
            explanationBlocks: [...sourceVersion.explanationBlocks],
            searchableText: sourceVersion.searchableText,
            createdBy: params.createdBy,
          })
          .returning();

        if (!inserted) {
          throw new InternalError('Failed to insert question draft.');
        }
        return mapQuestionVersionRow(inserted);
      });
    } catch (error) {
      if (getPgErrorCode(error) === '23505') {
        throw new ConflictError('A draft version already exists for this question.');
      }
      if (error instanceof NotFoundError || error instanceof ConflictError) {
        throw error;
      }
      throw new InternalError('Failed to create question draft.', error);
    }
  }

  public async updateDraftVersionAtomically(
    versionId: string,
    input: UpdateDraftQuestionVersionInput,
  ): Promise<QuestionVersion> {
    try {
      return await this.db.transaction(async (tx) => {
        const [updatedVersion] = await tx
          .update(questionVersions)
          .set({
            ...(input.versionLabel ? { versionLabel: input.versionLabel } : {}),
            sourceBlocks: [...input.sourceBlocks],
            stemBlocks: [...input.stemBlocks],
            options: [...input.options],
            correctOption: input.correctOption,
            explanationBlocks: [...input.explanationBlocks],
            searchableText: input.searchableText,
            lockVersion: sql`${questionVersions.lockVersion} + 1`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(questionVersions.id, versionId),
              eq(questionVersions.status, 'draft'),
              eq(questionVersions.lockVersion, input.expectedLockVersion),
            ),
          )
          .returning();

        if (!updatedVersion) {
          throw new ConflictError(
            'Question version was modified concurrently or is immutable. Refresh and try again.',
          );
        }

        if (input.topicId !== undefined || input.difficulty !== undefined) {
          await tx
            .update(questions)
            .set({
              ...(input.topicId !== undefined ? { topicId: input.topicId } : {}),
              ...(input.difficulty !== undefined ? { difficulty: input.difficulty } : {}),
              updatedAt: new Date(),
            })
            .where(eq(questions.id, updatedVersion.questionId));
        }

        return mapQuestionVersionRow(updatedVersion);
      });
    } catch (error) {
      if (error instanceof ConflictError) {
        throw error;
      }
      throw new InternalError('Failed to update draft question version.', error);
    }
  }

  public async publishVersionAtomically(params: {
    readonly questionId: string;
    readonly versionId: string;
    readonly checksum: string;
    readonly publishedBy: string;
    readonly expectedLockVersion: number;
    readonly referencedAssetIds: readonly string[];
  }): Promise<QuestionVersion> {
    try {
      return await this.db.transaction(async (tx) => {
        await tx
          .update(questionVersions)
          .set({
            status: 'archived',
            lockVersion: sql`${questionVersions.lockVersion} + 1`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(questionVersions.questionId, params.questionId),
              eq(questionVersions.status, 'published'),
            ),
          );

        const [published] = await tx
          .update(questionVersions)
          .set({
            status: 'published',
            checksum: params.checksum,
            publishedAt: new Date(),
            publishedBy: params.publishedBy,
            lockVersion: sql`${questionVersions.lockVersion} + 1`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(questionVersions.id, params.versionId),
              eq(questionVersions.status, 'draft'),
              eq(questionVersions.lockVersion, params.expectedLockVersion),
            ),
          )
          .returning();

        if (!published) {
          throw new ConflictError(
            'Question version was modified concurrently or is no longer a draft.',
          );
        }

        return mapQuestionVersionRow(published);
      });
    } catch (error) {
      if (error instanceof ConflictError) {
        throw error;
      }
      throw new InternalError('Failed to publish question version.', error);
    }
  }

  public async countByStatus(): Promise<Readonly<Record<QuestionVersionStatus, number>>> {
    try {
      const rows = await this.db
        .select({
          status: questionVersions.status,
          count: sql<number>`count(*)::int`,
        })
        .from(questionVersions)
        .groupBy(questionVersions.status);

      const counts: Record<QuestionVersionStatus, number> = {
        [QuestionVersionStatus.DRAFT]: 0,
        [QuestionVersionStatus.PUBLISHED]: 0,
        [QuestionVersionStatus.ARCHIVED]: 0,
      };
      for (const row of rows) {
        counts[row.status as QuestionVersionStatus] = row.count;
      }
      return counts;
    } catch (error) {
      throw new InternalError('Failed to count question versions.', error);
    }
  }

  private async hydrateDetails(
    questionRows: readonly (typeof questions.$inferSelect)[],
    includeDrafts: boolean,
  ): Promise<QuestionWithActiveVersion[]> {
    if (questionRows.length === 0) {
      return [];
    }

    const qIds = questionRows.map((q) => q.id);
    const subjectIds = Array.from(new Set(questionRows.map((q) => q.subjectId)));
    const topicIds = Array.from(
      new Set(questionRows.map((q) => q.topicId).filter((id): id is string => id !== null)),
    );

    const [versionRows, subjectRows, topicRows] = await Promise.all([
      this.db
        .select()
        .from(questionVersions)
        .where(inArray(questionVersions.questionId, qIds))
        .orderBy(desc(questionVersions.versionNumber)),
      this.db.select().from(subjects).where(inArray(subjects.id, subjectIds)),
      topicIds.length > 0
        ? this.db.select().from(syllabusTopics).where(inArray(syllabusTopics.id, topicIds))
        : Promise.resolve([]),
    ]);

    const subjectById = new Map(subjectRows.map((s) => [s.id, s]));
    const topicById = new Map(topicRows.map((t) => [t.id, t]));

    const details: QuestionWithActiveVersion[] = [];
    for (const qRow of questionRows) {
      const versions = versionRows.filter((v) => v.questionId === qRow.id);
      const published = versions.find((v) => v.status === 'published');
      const draft = versions.find((v) => v.status === 'draft');
      const active = includeDrafts ? (draft ?? published ?? versions[0]) : published;
      if (!active) {
        continue;
      }

      const subject = subjectById.get(qRow.subjectId);
      const topic = qRow.topicId ? topicById.get(qRow.topicId) : undefined;

      details.push({
        question: mapQuestionRow(qRow),
        subjectCode: subject?.code ?? 'UNK',
        subjectName: subject?.name ?? 'Unknown Subject',
        topicCode: topic?.topicCode ?? null,
        topicTitle: topic?.title ?? null,
        activeVersion: mapQuestionVersionRow(active),
        versionCount: versions.length,
        hasDraft: draft !== undefined,
        draftVersionId: draft?.id ?? null,
        publishedVersionId: published?.id ?? null,
      });
    }

    return details;
  }
}

export class DrizzleExtractionRepository implements ExtractionRepository {
  private readonly db: AppDatabase;

  constructor(db: AppDatabase) {
    this.db = db;
  }

  public async findJobById(jobId: string): Promise<ExtractionJob | null> {
    try {
      const [row] = await this.db
        .select()
        .from(extractionJobs)
        .where(eq(extractionJobs.id, jobId))
        .limit(1);
      return row ? mapExtractionJobRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to fetch extraction job.', error);
    }
  }

  public async findJobByIdempotencyKey(idempotencyKey: string): Promise<ExtractionJob | null> {
    try {
      const [row] = await this.db
        .select()
        .from(extractionJobs)
        .where(eq(extractionJobs.idempotencyKey, idempotencyKey))
        .limit(1);
      return row ? mapExtractionJobRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to check extraction idempotency key.', error);
    }
  }

  public async findLatestJobByContentHash(
    subjectId: string,
    contentHash: string,
  ): Promise<ExtractionJob | null> {
    try {
      const [row] = await this.db
        .select()
        .from(extractionJobs)
        .where(
          and(eq(extractionJobs.subjectId, subjectId), eq(extractionJobs.contentHash, contentHash)),
        )
        .orderBy(desc(extractionJobs.createdAt))
        .limit(1);
      return row ? mapExtractionJobRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to look up extraction job by content hash.', error);
    }
  }

  public async listJobsPaginated(params: {
    readonly cursor?: string;
    readonly limit: number;
    readonly subjectId?: string;
    readonly status?: ExtractionJobStatus;
  }): Promise<CursorPage<ExtractionJob>> {
    const limit = clampPageLimit(params.limit);
    const conditions = [];
    if (params.subjectId) {
      conditions.push(eq(extractionJobs.subjectId, params.subjectId));
    }
    if (params.status) {
      conditions.push(eq(extractionJobs.status, params.status));
    }

    try {
      const rows = await this.db
        .select()
        .from(extractionJobs)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(extractionJobs.createdAt), desc(extractionJobs.id))
        .limit(limit + 1);

      const hasMore = rows.length > limit;
      const sliced = hasMore ? rows.slice(0, limit) : rows;
      const last = sliced[sliced.length - 1];

      return {
        items: sliced.map(mapExtractionJobRow),
        hasMore,
        nextCursor:
          hasMore && last
            ? encodeCursor({ sortValue: last.createdAt.toISOString(), id: last.id })
            : null,
      };
    } catch (error) {
      throw new InternalError('Failed to list extraction jobs.', error);
    }
  }

  public async createJob(input: CreateExtractionJobInput): Promise<ExtractionJob> {
    try {
      const [row] = await this.db
        .insert(extractionJobs)
        .values({
          subjectId: input.subjectId,
          syllabusVersionId: input.syllabusVersionId,
          idempotencyKey: input.idempotencyKey,
          contentHash: input.contentHash,
          sourceFilename: input.sourceFilename,
          contentType: input.contentType,
          sourceByteSize: input.sourceByteSize,
          pageCount: input.pageCount ?? 1,
          sourceStorageKey: input.sourceStorageKey ?? null,
          examYear: input.examYear,
          status: 'queued',
          chunkSize: input.chunkSize,
          concurrencyLimit: input.concurrencyLimit,
          maxAttempts: input.maxAttempts,
          createdBy: input.createdBy,
        })
        .returning();
      if (!row) {
        throw new InternalError('Failed to create extraction job.');
      }
      return mapExtractionJobRow(row);
    } catch (error) {
      throw new InternalError('Failed to create extraction job.', error);
    }
  }

  public async transitionJob(params: {
    readonly jobId: string;
    readonly nextStatus: ExtractionJobStatus;
    readonly totalSegments?: number;
    readonly processedSegments?: number;
    readonly lastCheckpointIndex?: number;
    readonly pageCount?: number;
    readonly attemptCount?: number;
    readonly errorMessage?: string | null;
  }): Promise<ExtractionJob> {
    try {
      const [row] = await this.db
        .update(extractionJobs)
        .set({
          status: params.nextStatus,
          ...(params.totalSegments !== undefined ? { totalSegments: params.totalSegments } : {}),
          ...(params.processedSegments !== undefined
            ? { processedSegments: params.processedSegments }
            : {}),
          ...(params.lastCheckpointIndex !== undefined
            ? { lastCheckpointIndex: params.lastCheckpointIndex }
            : {}),
          ...(params.pageCount !== undefined ? { pageCount: params.pageCount } : {}),
          ...(params.attemptCount !== undefined ? { attemptCount: params.attemptCount } : {}),
          ...(params.errorMessage !== undefined ? { errorMessage: params.errorMessage } : {}),
          updatedAt: new Date(),
        })
        .where(eq(extractionJobs.id, params.jobId))
        .returning();
      if (!row) {
        throw new NotFoundError('ExtractionJob', params.jobId);
      }
      return mapExtractionJobRow(row);
    } catch (error) {
      if (error instanceof NotFoundError) {
        throw error;
      }
      throw new InternalError('Failed to transition extraction job.', error);
    }
  }

  public async replaceJobSegments(
    jobId: string,
    segments: readonly Omit<CreateExtractionSegmentInput, 'jobId'>[],
  ): Promise<readonly ExtractionSegmentRecord[]> {
    try {
      return await this.db.transaction(async (tx) => {
        await tx.delete(extractionSegments).where(eq(extractionSegments.jobId, jobId));
        if (segments.length === 0) {
          return [];
        }
        const inserted = await tx
          .insert(extractionSegments)
          .values(
            segments.map((seg) => ({
              jobId,
              segmentIndex: seg.segmentIndex,
              pageNumber: seg.pageNumber,
              boundingSummary: seg.boundingSummary,
              rawText: seg.rawText,
              sourceBlocks: [...seg.sourceBlocks],
              reconstructedBlocks: [...seg.reconstructedBlocks],
              proposedOptions: [...seg.proposedOptions],
              proposedCorrectOption: seg.proposedCorrectOption,
              suggestedTopicCode: seg.suggestedTopicCode,
              matchedTopicId: seg.matchedTopicId,
              confidence: seg.confidence,
              difficulty: seg.difficulty,
              rationale: seg.rationale,
              reviewStatus: seg.reviewStatus,
            })),
          )
          .returning();

        return inserted
          .map(mapExtractionSegmentRow)
          .sort((a, b) => a.segmentIndex - b.segmentIndex);
      });
    } catch (error) {
      throw new InternalError('Failed to save extraction segments.', error);
    }
  }

  public async updateSegmentClassification(params: {
    readonly segmentId: string;
    readonly reconstructedBlocks: readonly ContentBlock[];
    readonly proposedOptions: readonly QuestionOption[];
    readonly proposedCorrectOption: OptionKey;
    readonly suggestedTopicCode: string | null;
    readonly matchedTopicId: string | null;
    readonly confidence: number;
    readonly difficulty: QuestionDifficulty;
    readonly rationale: string;
    readonly reviewStatus: ExtractionSegmentReviewStatus;
  }): Promise<ExtractionSegmentRecord> {
    try {
      const [row] = await this.db
        .update(extractionSegments)
        .set({
          reconstructedBlocks: [...params.reconstructedBlocks],
          proposedOptions: [...params.proposedOptions],
          proposedCorrectOption: params.proposedCorrectOption,
          suggestedTopicCode: params.suggestedTopicCode,
          matchedTopicId: params.matchedTopicId,
          confidence: params.confidence,
          difficulty: params.difficulty,
          rationale: params.rationale,
          reviewStatus: params.reviewStatus,
          updatedAt: new Date(),
        })
        .where(eq(extractionSegments.id, params.segmentId))
        .returning();
      if (!row) {
        throw new NotFoundError('ExtractionSegment', params.segmentId);
      }
      return mapExtractionSegmentRow(row);
    } catch (error) {
      if (error instanceof NotFoundError) {
        throw error;
      }
      throw new InternalError('Failed to update segment classification.', error);
    }
  }

  public async listSegmentsByJob(jobId: string): Promise<readonly ExtractionSegmentRecord[]> {
    try {
      const rows = await this.db
        .select()
        .from(extractionSegments)
        .where(eq(extractionSegments.jobId, jobId))
        .orderBy(asc(extractionSegments.segmentIndex));
      return rows.map(mapExtractionSegmentRow);
    } catch (error) {
      throw new InternalError('Failed to list extraction segments.', error);
    }
  }

  public async findSegmentById(segmentId: string): Promise<ExtractionSegmentRecord | null> {
    try {
      const [row] = await this.db
        .select()
        .from(extractionSegments)
        .where(eq(extractionSegments.id, segmentId))
        .limit(1);
      return row ? mapExtractionSegmentRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to fetch extraction segment.', error);
    }
  }

  public async updateSegmentReview(params: {
    readonly segmentId: string;
    readonly reviewStatus: ExtractionSegmentReviewStatus;
    readonly reconstructedBlocks?: readonly ContentBlock[];
    readonly proposedOptions?: readonly QuestionOption[];
    readonly proposedCorrectOption?: OptionKey;
    readonly matchedTopicId?: string | null;
    readonly difficulty?: QuestionDifficulty;
    readonly reviewedBy: string;
    readonly promotedQuestionId?: string | null;
  }): Promise<ExtractionSegmentRecord> {
    try {
      const [row] = await this.db
        .update(extractionSegments)
        .set({
          reviewStatus: params.reviewStatus,
          ...(params.reconstructedBlocks
            ? { reconstructedBlocks: [...params.reconstructedBlocks] }
            : {}),
          ...(params.proposedOptions ? { proposedOptions: [...params.proposedOptions] } : {}),
          ...(params.proposedCorrectOption
            ? { proposedCorrectOption: params.proposedCorrectOption }
            : {}),
          ...(params.matchedTopicId !== undefined ? { matchedTopicId: params.matchedTopicId } : {}),
          ...(params.difficulty !== undefined ? { difficulty: params.difficulty } : {}),
          ...(params.promotedQuestionId !== undefined
            ? { promotedQuestionId: params.promotedQuestionId }
            : {}),
          reviewedBy: params.reviewedBy,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(extractionSegments.id, params.segmentId))
        .returning();
      if (!row) {
        throw new NotFoundError('ExtractionSegment', params.segmentId);
      }
      return mapExtractionSegmentRow(row);
    } catch (error) {
      if (error instanceof NotFoundError) {
        throw error;
      }
      throw new InternalError('Failed to update segment review.', error);
    }
  }

  public async listReferencedStorageKeys(): Promise<readonly string[]> {
    try {
      const rows = await this.db
        .selectDistinct({ sourceStorageKey: extractionJobs.sourceStorageKey })
        .from(extractionJobs)
        .where(isNotNull(extractionJobs.sourceStorageKey));
      return rows
        .map((r) => r.sourceStorageKey)
        .filter((k): k is string => typeof k === 'string' && k.length > 0);
    } catch (error) {
      throw new InternalError('Failed to list extraction storage keys.', error);
    }
  }
}

export class DrizzleMediaRepository implements MediaRepository {
  private readonly db: AppDatabase;

  constructor(db: AppDatabase) {
    this.db = db;
  }

  public async findById(id: string): Promise<MediaAsset | null> {
    try {
      const [row] = await this.db.select().from(mediaAssets).where(eq(mediaAssets.id, id)).limit(1);
      return row ? mapMediaAssetRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to fetch media asset.', error);
    }
  }

  public async findByIds(ids: readonly string[]): Promise<readonly MediaAsset[]> {
    if (ids.length === 0) {
      return [];
    }
    try {
      const rows = await this.db
        .select()
        .from(mediaAssets)
        .where(inArray(mediaAssets.id, [...ids]));
      return rows.map(mapMediaAssetRow);
    } catch (error) {
      throw new InternalError('Failed to fetch media assets.', error);
    }
  }

  public async findByContentHash(contentHash: string): Promise<MediaAsset | null> {
    try {
      const [row] = await this.db
        .select()
        .from(mediaAssets)
        .where(eq(mediaAssets.contentHash, contentHash))
        .limit(1);
      return row ? mapMediaAssetRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to check media content hash.', error);
    }
  }

  public async createPendingOrGetByHash(input: CreateMediaAssetInput): Promise<{
    readonly asset: MediaAsset;
    readonly reused: boolean;
  }> {
    try {
      const existing = await this.findByContentHash(input.contentHash);
      if (existing !== null) {
        return { asset: existing, reused: true };
      }

      const [row] = await this.db
        .insert(mediaAssets)
        .values({
          cloudinaryPublicId: input.cloudinaryPublicId,
          contentHash: input.contentHash,
          originalFilename: input.originalFilename,
          mimeType: input.mimeType,
          format: input.format,
          width: input.width,
          height: input.height,
          bytes: input.bytes,
          secureUrl: input.secureUrl,
          originalUrl: input.originalUrl,
          status: input.status,
          createdBy: input.createdBy,
        })
        .returning();

      if (!row) {
        throw new InternalError('Failed to create media asset record.');
      }
      return { asset: mapMediaAssetRow(row), reused: false };
    } catch (error) {
      if (getPgErrorCode(error) === '23505') {
        const raced = await this.findByContentHash(input.contentHash);
        if (raced) {
          return { asset: raced, reused: true };
        }
      }
      throw new InternalError('Failed to register media asset.', error);
    }
  }

  public async markReady(params: {
    readonly assetId: string;
    readonly cloudinaryPublicId: string;
    readonly format: string;
    readonly width: number | null;
    readonly height: number | null;
    readonly bytes: number;
    readonly secureUrl: string;
    readonly originalUrl: string;
  }): Promise<MediaAsset> {
    try {
      const [row] = await this.db
        .update(mediaAssets)
        .set({
          cloudinaryPublicId: params.cloudinaryPublicId,
          format: params.format,
          width: params.width,
          height: params.height,
          bytes: params.bytes,
          secureUrl: params.secureUrl,
          originalUrl: params.originalUrl,
          status: 'ready',
          lockVersion: sql`${mediaAssets.lockVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(mediaAssets.id, params.assetId))
        .returning();
      if (!row) {
        throw new NotFoundError('MediaAsset', params.assetId);
      }
      return mapMediaAssetRow(row);
    } catch (error) {
      if (error instanceof NotFoundError) {
        throw error;
      }
      throw new InternalError('Failed to finalize media asset.', error);
    }
  }

  public async markFailed(assetId: string): Promise<MediaAsset> {
    try {
      const [row] = await this.db
        .update(mediaAssets)
        .set({
          status: 'failed',
          lockVersion: sql`${mediaAssets.lockVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(mediaAssets.id, assetId))
        .returning();
      if (!row) {
        throw new NotFoundError('MediaAsset', assetId);
      }
      return mapMediaAssetRow(row);
    } catch (error) {
      if (error instanceof NotFoundError) {
        throw error;
      }
      throw new InternalError('Failed to mark media asset failed.', error);
    }
  }

  public async listPaginated(params: {
    readonly cursor?: string;
    readonly limit: number;
    readonly status?: MediaAssetStatus;
    readonly search?: string;
  }): Promise<CursorPage<MediaAsset>> {
    const limit = clampPageLimit(params.limit);
    const conditions = [];
    if (params.status) {
      conditions.push(eq(mediaAssets.status, params.status));
    }
    if (params.search && params.search.trim().length > 0) {
      const pattern = `%${params.search.trim()}%`;
      conditions.push(
        or(
          ilike(mediaAssets.originalFilename, pattern),
          ilike(mediaAssets.cloudinaryPublicId, pattern),
        )!,
      );
    }

    try {
      const rows = await this.db
        .select()
        .from(mediaAssets)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(mediaAssets.createdAt), desc(mediaAssets.id))
        .limit(limit + 1);

      const hasMore = rows.length > limit;
      const sliced = hasMore ? rows.slice(0, limit) : rows;
      const last = sliced[sliced.length - 1];

      return {
        items: sliced.map(mapMediaAssetRow),
        hasMore,
        nextCursor:
          hasMore && last
            ? encodeCursor({ sortValue: last.createdAt.toISOString(), id: last.id })
            : null,
      };
    } catch (error) {
      throw new InternalError('Failed to list media assets.', error);
    }
  }

  public async syncQuestionAssetLinksAtomically(
    questionId: string,
    assetIds: readonly string[],
  ): Promise<void> {
    try {
      await this.db.transaction(async (tx) => {
        const previousLinks = await tx
          .select({ mediaAssetId: questionMediaLinks.mediaAssetId })
          .from(questionMediaLinks)
          .where(eq(questionMediaLinks.questionId, questionId));

        await tx.delete(questionMediaLinks).where(eq(questionMediaLinks.questionId, questionId));

        const uniqueAssetIds = Array.from(new Set(assetIds));
        if (uniqueAssetIds.length > 0) {
          await tx
            .insert(questionMediaLinks)
            .values(uniqueAssetIds.map((mediaAssetId) => ({ questionId, mediaAssetId })))
            .onConflictDoNothing();
        }

        const affectedAssetIds = Array.from(
          new Set([...previousLinks.map((l) => l.mediaAssetId), ...uniqueAssetIds]),
        );
        for (const assetId of affectedAssetIds) {
          const [cnt] = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(questionMediaLinks)
            .where(eq(questionMediaLinks.mediaAssetId, assetId));
          await tx
            .update(mediaAssets)
            .set({ referenceCount: cnt?.count ?? 0, updatedAt: new Date() })
            .where(eq(mediaAssets.id, assetId));
        }
      });
    } catch (error) {
      throw new InternalError('Failed to synchronize question media asset links.', error);
    }
  }

  public async countActiveReferences(assetId: string): Promise<number> {
    try {
      const [row] = await this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(questionMediaLinks)
        .where(eq(questionMediaLinks.mediaAssetId, assetId));
      return row?.count ?? 0;
    } catch (error) {
      throw new InternalError('Failed to count active media asset references.', error);
    }
  }

  public async deleteIfUnreferenced(assetId: string): Promise<MediaAsset> {
    try {
      return await this.db.transaction(async (tx) => {
        const [asset] = await tx
          .select()
          .from(mediaAssets)
          .where(eq(mediaAssets.id, assetId))
          .limit(1);
        if (!asset) {
          throw new NotFoundError('MediaAsset', assetId);
        }

        const [cnt] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(questionMediaLinks)
          .where(eq(questionMediaLinks.mediaAssetId, assetId));

        const mapped = mapMediaAssetRow(asset);
        assertAssetDeletable(mapped, cnt?.count ?? 0);

        await tx.delete(mediaAssets).where(eq(mediaAssets.id, assetId));
        return mapped;
      });
    } catch (error) {
      if (error instanceof NotFoundError || error instanceof ConflictError) {
        throw error;
      }
      throw new InternalError('Failed to delete media asset.', error);
    }
  }
}
