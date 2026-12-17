import crypto from 'node:crypto';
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
import { INITIAL_JAMB_QUESTIONS } from '../../../db/seed-data.ts';
import { ConflictError, NotFoundError } from '../../../domain/errors/app-error.ts';
import type {
  ExtractionJob,
  ExtractionSegmentRecord,
} from '../../../domain/extraction/entities.ts';
import {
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
import { extractSearchableText } from '../../../domain/questions/content-blocks.ts';
import {
  QuestionDifficulty,
  QuestionVersionStatus,
  type OptionKey,
  type Question,
  type QuestionOption,
  type QuestionVersion,
  type QuestionWithActiveVersion,
} from '../../../domain/questions/entities.ts';
import { computeQuestionChecksum } from '../../../domain/questions/question-version.service.ts';
import type { InMemoryCurriculumStore } from './in-memory.repositories.ts';

export class InMemoryPhase68Store {
  public readonly questions = new Map<string, Question>();
  public readonly questionVersions = new Map<string, QuestionVersion>();
  public readonly mediaAssets = new Map<string, MediaAsset>();
  public readonly questionMediaLinks = new Map<string, Set<string>>();
  public readonly extractionJobs = new Map<string, ExtractionJob>();
  public readonly extractionSegments = new Map<string, ExtractionSegmentRecord>();
  public readonly curriculumStore: InMemoryCurriculumStore;

  constructor(curriculumStore: InMemoryCurriculumStore, seedDefaults = true) {
    this.curriculumStore = curriculumStore;
    if (seedDefaults) {
      this.seedQuestions();
    }
  }

  private seedQuestions(): void {
    const now = new Date().toISOString();
    const subjectByCode = new Map(
      Array.from(this.curriculumStore.subjects.values()).map((s) => [s.code, s]),
    );
    const topicByCode = new Map(
      Array.from(this.curriculumStore.topics.values()).map((t) => [t.topicCode, t]),
    );
    const publishedVersionBySubjectId = new Map(
      Array.from(this.curriculumStore.versions.values())
        .filter((v) => v.status === 'published')
        .map((v) => [v.subjectId, v]),
    );

    for (const qDef of INITIAL_JAMB_QUESTIONS) {
      const subject = subjectByCode.get(qDef.subjectCode);
      if (!subject) {
        continue;
      }
      const topic = topicByCode.get(qDef.topicCode);
      const syllabusVersion = publishedVersionBySubjectId.get(subject.id);

      const questionId = crypto.randomUUID();
      const question: Question = {
        id: questionId,
        questionCode: qDef.questionCode,
        subjectId: subject.id,
        syllabusVersionId: syllabusVersion?.id ?? null,
        topicId: topic?.id ?? null,
        examYear: qDef.examYear,
        paperType: qDef.paperType,
        difficulty: qDef.difficulty as QuestionDifficulty,
        sourceProvenance: qDef.sourceProvenance,
        isActive: true,
        lockVersion: 1,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
      };
      this.questions.set(questionId, question);

      const searchableText = extractSearchableText([
        ...qDef.stemBlocks,
        ...qDef.options.flatMap((o) => o.blocks),
        ...qDef.explanationBlocks,
      ]);
      const checksum = computeQuestionChecksum({
        sourceBlocks: qDef.sourceBlocks,
        stemBlocks: qDef.stemBlocks,
        options: qDef.options,
        correctOption: qDef.correctOption,
        explanationBlocks: qDef.explanationBlocks,
      });

      const version: QuestionVersion = {
        id: crypto.randomUUID(),
        questionId,
        versionNumber: 1,
        versionLabel: qDef.versionLabel,
        status: QuestionVersionStatus.PUBLISHED,
        sourceBlocks: qDef.sourceBlocks,
        stemBlocks: qDef.stemBlocks,
        options: qDef.options,
        correctOption: qDef.correctOption,
        explanationBlocks: qDef.explanationBlocks,
        searchableText,
        checksum,
        publishedAt: now,
        publishedBy: null,
        lockVersion: 1,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
      };
      this.questionVersions.set(version.id, version);
    }
  }
}

export class InMemoryQuestionRepository implements QuestionRepository {
  private readonly store: InMemoryPhase68Store;

  constructor(store: InMemoryPhase68Store) {
    this.store = store;
  }

  public async findById(id: string): Promise<Question | null> {
    return this.store.questions.get(id) ?? null;
  }

  public async findByCode(questionCode: string): Promise<Question | null> {
    const upper = questionCode.toUpperCase();
    for (const q of this.store.questions.values()) {
      if (q.questionCode === upper) {
        return q;
      }
    }
    return null;
  }

  public async findDetailById(
    id: string,
    includeDrafts: boolean,
  ): Promise<QuestionWithActiveVersion | null> {
    const question = this.store.questions.get(id);
    if (!question) {
      return null;
    }
    return this.hydrateOne(question, includeDrafts);
  }

  public async listPaginated(
    params: QuestionFilterParams,
  ): Promise<CursorPage<QuestionWithActiveVersion>> {
    const limit = clampPageLimit(params.limit);
    let rows = Array.from(this.store.questions.values()).filter((q) => q.isActive);

    if (params.subjectId) {
      rows = rows.filter((q) => q.subjectId === params.subjectId);
    }
    if (params.topicId) {
      rows = rows.filter((q) => q.topicId === params.topicId);
    }
    if (params.difficulty) {
      rows = rows.filter((q) => q.difficulty === params.difficulty);
    }

    rows.sort((a, b) => {
      const cmp = a.questionCode.localeCompare(b.questionCode);
      return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
    });

    if (params.cursor) {
      const decoded = decodeCursor(params.cursor);
      rows = rows.filter(
        (q) =>
          q.questionCode > decoded.sortValue ||
          (q.questionCode === decoded.sortValue && q.id > decoded.id),
      );
    }

    const searchLower = params.search?.trim().toLowerCase() ?? '';
    const hydrated: QuestionWithActiveVersion[] = [];

    for (const q of rows) {
      const detail = this.hydrateOne(q, params.includeDrafts);
      if (!detail) {
        continue;
      }
      if (params.status) {
        const versions = Array.from(this.store.questionVersions.values()).filter(
          (v) => v.questionId === q.id && v.status === params.status,
        );
        if (versions.length === 0) {
          continue;
        }
      }
      if (searchLower.length > 0) {
        const matchesCode = q.questionCode.toLowerCase().includes(searchLower);
        const matchesText = detail.activeVersion.searchableText.toLowerCase().includes(searchLower);
        if (!matchesCode && !matchesText) {
          continue;
        }
      }
      hydrated.push(detail);
    }

    const hasMore = hydrated.length > limit;
    const sliced = hasMore ? hydrated.slice(0, limit) : hydrated;
    const last = sliced[sliced.length - 1];

    return {
      items: sliced,
      hasMore,
      nextCursor:
        hasMore && last
          ? encodeCursor({ sortValue: last.question.questionCode, id: last.question.id })
          : null,
    };
  }

  public async listAllPublishedForSubject(
    subjectId: string,
    topicFilterIds?: readonly string[],
  ): Promise<readonly QuestionWithActiveVersion[]> {
    const topicSet = topicFilterIds && topicFilterIds.length > 0 ? new Set(topicFilterIds) : null;

    const rows = Array.from(this.store.questions.values())
      .filter((q) => {
        if (!q.isActive || q.subjectId !== subjectId) {
          return false;
        }
        if (topicSet && (!q.topicId || !topicSet.has(q.topicId))) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const cmp = a.questionCode.localeCompare(b.questionCode);
        return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
      });

    const results: QuestionWithActiveVersion[] = [];
    for (const q of rows) {
      const detail = this.hydrateOne(q, false);
      if (detail && detail.activeVersion.status === QuestionVersionStatus.PUBLISHED) {
        results.push(detail);
      }
    }
    return results;
  }

  public async listVersions(
    questionId: string,
    includeDrafts: boolean,
  ): Promise<readonly QuestionVersion[]> {
    return Array.from(this.store.questionVersions.values())
      .filter(
        (v) =>
          v.questionId === questionId &&
          (includeDrafts || v.status !== QuestionVersionStatus.DRAFT),
      )
      .sort((a, b) => b.versionNumber - a.versionNumber);
  }

  public async findVersionById(versionId: string): Promise<QuestionVersion | null> {
    return this.store.questionVersions.get(versionId) ?? null;
  }

  public async findDraftVersion(questionId: string): Promise<QuestionVersion | null> {
    for (const v of this.store.questionVersions.values()) {
      if (v.questionId === questionId && v.status === QuestionVersionStatus.DRAFT) {
        return v;
      }
    }
    return null;
  }

  public async createWithInitialVersion(
    input: CreateQuestionInput,
  ): Promise<QuestionWithActiveVersion> {
    const existing = await this.findByCode(input.questionCode);
    if (existing !== null) {
      throw new ConflictError(
        `Question code '${input.questionCode.toUpperCase()}' already exists.`,
      );
    }

    const now = new Date().toISOString();
    const questionId = crypto.randomUUID();
    const question: Question = {
      id: questionId,
      questionCode: input.questionCode.toUpperCase(),
      subjectId: input.subjectId,
      syllabusVersionId: input.syllabusVersionId,
      topicId: input.topicId,
      examYear: input.examYear,
      paperType: input.paperType,
      difficulty: input.difficulty,
      sourceProvenance: input.sourceProvenance,
      isActive: true,
      lockVersion: 1,
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
    };
    this.store.questions.set(questionId, question);

    const isPublished = Boolean(input.publishImmediately);
    const version: QuestionVersion = {
      id: crypto.randomUUID(),
      questionId,
      versionNumber: 1,
      versionLabel: input.versionLabel,
      status: isPublished ? QuestionVersionStatus.PUBLISHED : QuestionVersionStatus.DRAFT,
      sourceBlocks: [...input.sourceBlocks],
      stemBlocks: [...input.stemBlocks],
      options: [...input.options],
      correctOption: input.correctOption,
      explanationBlocks: [...input.explanationBlocks],
      searchableText: input.searchableText,
      checksum: isPublished
        ? (input.checksum ??
          computeQuestionChecksum({
            sourceBlocks: input.sourceBlocks,
            stemBlocks: input.stemBlocks,
            options: input.options,
            correctOption: input.correctOption,
            explanationBlocks: input.explanationBlocks,
          }))
        : null,
      publishedAt: isPublished ? now : null,
      publishedBy: isPublished ? input.createdBy : null,
      lockVersion: 1,
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
    };
    this.store.questionVersions.set(version.id, version);

    return this.hydrateOne(question, true)!;
  }

  public async createDraftVersion(params: {
    readonly questionId: string;
    readonly versionLabel: string;
    readonly cloneFromVersionId: string | null;
    readonly createdBy: string;
  }): Promise<QuestionVersion> {
    const existingDraft = await this.findDraftVersion(params.questionId);
    if (existingDraft !== null) {
      throw new ConflictError('A draft version already exists for this question.');
    }

    const versions = Array.from(this.store.questionVersions.values())
      .filter((v) => v.questionId === params.questionId)
      .sort((a, b) => b.versionNumber - a.versionNumber);
    const source = params.cloneFromVersionId
      ? this.store.questionVersions.get(params.cloneFromVersionId)
      : versions[0];

    if (!source) {
      throw new NotFoundError('QuestionVersion', params.questionId);
    }

    const now = new Date().toISOString();
    const draft: QuestionVersion = {
      ...source,
      id: crypto.randomUUID(),
      versionNumber: (versions[0]?.versionNumber ?? 0) + 1,
      versionLabel: params.versionLabel,
      status: QuestionVersionStatus.DRAFT,
      checksum: null,
      publishedAt: null,
      publishedBy: null,
      lockVersion: 1,
      createdBy: params.createdBy,
      createdAt: now,
      updatedAt: now,
    };
    this.store.questionVersions.set(draft.id, draft);
    return draft;
  }

  public async updateDraftVersionAtomically(
    versionId: string,
    input: UpdateDraftQuestionVersionInput,
  ): Promise<QuestionVersion> {
    const existing = this.store.questionVersions.get(versionId);
    if (
      !existing ||
      existing.status !== QuestionVersionStatus.DRAFT ||
      existing.lockVersion !== input.expectedLockVersion
    ) {
      throw new ConflictError(
        'Question version was modified concurrently or is immutable. Refresh and try again.',
      );
    }

    const now = new Date().toISOString();
    const updated: QuestionVersion = {
      ...existing,
      ...(input.versionLabel ? { versionLabel: input.versionLabel } : {}),
      sourceBlocks: [...input.sourceBlocks],
      stemBlocks: [...input.stemBlocks],
      options: [...input.options],
      correctOption: input.correctOption,
      explanationBlocks: [...input.explanationBlocks],
      searchableText: input.searchableText,
      lockVersion: existing.lockVersion + 1,
      updatedAt: now,
    };
    this.store.questionVersions.set(versionId, updated);

    if (input.topicId !== undefined || input.difficulty !== undefined) {
      const q = this.store.questions.get(existing.questionId);
      if (q) {
        this.store.questions.set(q.id, {
          ...q,
          ...(input.topicId !== undefined ? { topicId: input.topicId } : {}),
          ...(input.difficulty !== undefined ? { difficulty: input.difficulty } : {}),
          updatedAt: now,
        });
      }
    }

    return updated;
  }

  public async publishVersionAtomically(params: {
    readonly questionId: string;
    readonly versionId: string;
    readonly checksum: string;
    readonly publishedBy: string;
    readonly expectedLockVersion: number;
    readonly referencedAssetIds: readonly string[];
  }): Promise<QuestionVersion> {
    const draft = this.store.questionVersions.get(params.versionId);
    if (
      !draft ||
      draft.status !== QuestionVersionStatus.DRAFT ||
      draft.lockVersion !== params.expectedLockVersion
    ) {
      throw new ConflictError(
        'Question version was modified concurrently or is no longer a draft.',
      );
    }

    const now = new Date().toISOString();
    for (const [id, v] of this.store.questionVersions.entries()) {
      if (v.questionId === params.questionId && v.status === QuestionVersionStatus.PUBLISHED) {
        this.store.questionVersions.set(id, {
          ...v,
          status: QuestionVersionStatus.ARCHIVED,
          lockVersion: v.lockVersion + 1,
          updatedAt: now,
        });
      }
    }

    const published: QuestionVersion = {
      ...draft,
      status: QuestionVersionStatus.PUBLISHED,
      checksum: params.checksum,
      publishedAt: now,
      publishedBy: params.publishedBy,
      lockVersion: draft.lockVersion + 1,
      updatedAt: now,
    };
    this.store.questionVersions.set(published.id, published);
    return published;
  }

  public async countByStatus(): Promise<Readonly<Record<QuestionVersionStatus, number>>> {
    const counts: Record<QuestionVersionStatus, number> = {
      [QuestionVersionStatus.DRAFT]: 0,
      [QuestionVersionStatus.PUBLISHED]: 0,
      [QuestionVersionStatus.ARCHIVED]: 0,
    };
    for (const v of this.store.questionVersions.values()) {
      counts[v.status] += 1;
    }
    return counts;
  }

  private hydrateOne(question: Question, includeDrafts: boolean): QuestionWithActiveVersion | null {
    const versions = Array.from(this.store.questionVersions.values())
      .filter((v) => v.questionId === question.id)
      .sort((a, b) => b.versionNumber - a.versionNumber);
    const published = versions.find((v) => v.status === QuestionVersionStatus.PUBLISHED);
    const draft = versions.find((v) => v.status === QuestionVersionStatus.DRAFT);
    const active = includeDrafts ? (draft ?? published ?? versions[0]) : published;
    if (!active) {
      return null;
    }

    const subject = this.store.curriculumStore.subjects.get(question.subjectId);
    const topic = question.topicId
      ? this.store.curriculumStore.topics.get(question.topicId)
      : undefined;

    return {
      question,
      subjectCode: subject?.code ?? 'UNK',
      subjectName: subject?.name ?? 'Unknown Subject',
      topicCode: topic?.topicCode ?? null,
      topicTitle: topic?.title ?? null,
      activeVersion: active,
      versionCount: versions.length,
      hasDraft: draft !== undefined,
      draftVersionId: draft?.id ?? null,
      publishedVersionId: published?.id ?? null,
    };
  }
}

export class InMemoryExtractionRepository implements ExtractionRepository {
  private readonly store: InMemoryPhase68Store;

  constructor(store: InMemoryPhase68Store) {
    this.store = store;
  }

  public async findJobById(jobId: string): Promise<ExtractionJob | null> {
    return this.store.extractionJobs.get(jobId) ?? null;
  }

  public async findJobByIdempotencyKey(idempotencyKey: string): Promise<ExtractionJob | null> {
    for (const job of this.store.extractionJobs.values()) {
      if (job.idempotencyKey === idempotencyKey) {
        return job;
      }
    }
    return null;
  }

  public async findLatestJobByContentHash(
    subjectId: string,
    contentHash: string,
  ): Promise<ExtractionJob | null> {
    const matches = Array.from(this.store.extractionJobs.values())
      .filter((j) => j.subjectId === subjectId && j.contentHash === contentHash)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return matches[0] ?? null;
  }

  public async listJobsPaginated(params: {
    readonly cursor?: string;
    readonly limit: number;
    readonly subjectId?: string;
    readonly status?: ExtractionJobStatus;
  }): Promise<CursorPage<ExtractionJob>> {
    const limit = clampPageLimit(params.limit);
    let rows = Array.from(this.store.extractionJobs.values());
    if (params.subjectId) {
      rows = rows.filter((j) => j.subjectId === params.subjectId);
    }
    if (params.status) {
      rows = rows.filter((j) => j.status === params.status);
    }
    rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const last = sliced[sliced.length - 1];
    return {
      items: sliced,
      hasMore,
      nextCursor: hasMore && last ? encodeCursor({ sortValue: last.createdAt, id: last.id }) : null,
    };
  }

  public async createJob(input: CreateExtractionJobInput): Promise<ExtractionJob> {
    const now = new Date().toISOString();
    const job: ExtractionJob = {
      id: crypto.randomUUID(),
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
      status: ExtractionJobStatus.QUEUED,
      totalSegments: 0,
      processedSegments: 0,
      lastCheckpointIndex: -1,
      attemptCount: 0,
      maxAttempts: input.maxAttempts,
      chunkSize: input.chunkSize,
      concurrencyLimit: input.concurrencyLimit,
      errorMessage: null,
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
    };
    this.store.extractionJobs.set(job.id, job);
    return job;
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
    const existing = this.store.extractionJobs.get(params.jobId);
    if (!existing) {
      throw new NotFoundError('ExtractionJob', params.jobId);
    }
    const updated: ExtractionJob = {
      ...existing,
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
      updatedAt: new Date().toISOString(),
    };
    this.store.extractionJobs.set(updated.id, updated);
    return updated;
  }

  public async replaceJobSegments(
    jobId: string,
    segments: readonly Omit<CreateExtractionSegmentInput, 'jobId'>[],
  ): Promise<readonly ExtractionSegmentRecord[]> {
    for (const [id, seg] of this.store.extractionSegments.entries()) {
      if (seg.jobId === jobId) {
        this.store.extractionSegments.delete(id);
      }
    }
    const now = new Date().toISOString();
    const created: ExtractionSegmentRecord[] = [];
    for (const seg of segments) {
      const record: ExtractionSegmentRecord = {
        id: crypto.randomUUID(),
        jobId,
        segmentIndex: seg.segmentIndex,
        pageNumber: seg.pageNumber,
        boundingSummary: seg.boundingSummary,
        rawText: seg.rawText,
        sourceBlocks: seg.sourceBlocks,
        reconstructedBlocks: seg.reconstructedBlocks,
        proposedOptions: seg.proposedOptions,
        proposedCorrectOption: seg.proposedCorrectOption,
        suggestedTopicCode: seg.suggestedTopicCode,
        matchedTopicId: seg.matchedTopicId,
        confidence: seg.confidence,
        difficulty: seg.difficulty,
        rationale: seg.rationale,
        reviewStatus: seg.reviewStatus,
        promotedQuestionId: null,
        reviewedBy: null,
        reviewedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      this.store.extractionSegments.set(record.id, record);
      created.push(record);
    }
    return created.sort((a, b) => a.segmentIndex - b.segmentIndex);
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
    const existing = this.store.extractionSegments.get(params.segmentId);
    if (!existing) {
      throw new NotFoundError('ExtractionSegment', params.segmentId);
    }
    const updated: ExtractionSegmentRecord = {
      ...existing,
      reconstructedBlocks: params.reconstructedBlocks,
      proposedOptions: params.proposedOptions,
      proposedCorrectOption: params.proposedCorrectOption,
      suggestedTopicCode: params.suggestedTopicCode,
      matchedTopicId: params.matchedTopicId,
      confidence: params.confidence,
      difficulty: params.difficulty,
      rationale: params.rationale,
      reviewStatus: params.reviewStatus,
      updatedAt: new Date().toISOString(),
    };
    this.store.extractionSegments.set(updated.id, updated);
    return updated;
  }

  public async listSegmentsByJob(jobId: string): Promise<readonly ExtractionSegmentRecord[]> {
    return Array.from(this.store.extractionSegments.values())
      .filter((s) => s.jobId === jobId)
      .sort((a, b) => a.segmentIndex - b.segmentIndex);
  }

  public async findSegmentById(segmentId: string): Promise<ExtractionSegmentRecord | null> {
    return this.store.extractionSegments.get(segmentId) ?? null;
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
    const existing = this.store.extractionSegments.get(params.segmentId);
    if (!existing) {
      throw new NotFoundError('ExtractionSegment', params.segmentId);
    }
    const now = new Date().toISOString();
    const updated: ExtractionSegmentRecord = {
      ...existing,
      reviewStatus: params.reviewStatus,
      ...(params.reconstructedBlocks ? { reconstructedBlocks: params.reconstructedBlocks } : {}),
      ...(params.proposedOptions ? { proposedOptions: params.proposedOptions } : {}),
      ...(params.proposedCorrectOption
        ? { proposedCorrectOption: params.proposedCorrectOption }
        : {}),
      ...(params.matchedTopicId !== undefined ? { matchedTopicId: params.matchedTopicId } : {}),
      ...(params.difficulty !== undefined ? { difficulty: params.difficulty } : {}),
      ...(params.promotedQuestionId !== undefined
        ? { promotedQuestionId: params.promotedQuestionId }
        : {}),
      reviewedBy: params.reviewedBy,
      reviewedAt: now,
      updatedAt: now,
    };
    this.store.extractionSegments.set(updated.id, updated);
    return updated;
  }

  public async listReferencedStorageKeys(): Promise<readonly string[]> {
    const keys = new Set<string>();
    for (const job of this.store.extractionJobs.values()) {
      if (job.sourceStorageKey) {
        keys.add(job.sourceStorageKey);
      }
    }
    return Array.from(keys);
  }
}

export class InMemoryMediaRepository implements MediaRepository {
  private readonly store: InMemoryPhase68Store;

  constructor(store: InMemoryPhase68Store) {
    this.store = store;
  }

  public async findById(id: string): Promise<MediaAsset | null> {
    return this.store.mediaAssets.get(id) ?? null;
  }

  public async findByIds(ids: readonly string[]): Promise<readonly MediaAsset[]> {
    return ids
      .map((id) => this.store.mediaAssets.get(id))
      .filter((item): item is MediaAsset => item !== undefined);
  }

  public async findByContentHash(contentHash: string): Promise<MediaAsset | null> {
    for (const asset of this.store.mediaAssets.values()) {
      if (asset.contentHash === contentHash) {
        return asset;
      }
    }
    return null;
  }

  public async createPendingOrGetByHash(input: CreateMediaAssetInput): Promise<{
    readonly asset: MediaAsset;
    readonly reused: boolean;
  }> {
    const existing = await this.findByContentHash(input.contentHash);
    if (existing !== null) {
      return { asset: existing, reused: true };
    }
    const now = new Date().toISOString();
    const asset: MediaAsset = {
      id: crypto.randomUUID(),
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
      referenceCount: 0,
      lockVersion: 1,
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
    };
    this.store.mediaAssets.set(asset.id, asset);
    return { asset, reused: false };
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
    const existing = this.store.mediaAssets.get(params.assetId);
    if (!existing) {
      throw new NotFoundError('MediaAsset', params.assetId);
    }
    const updated: MediaAsset = {
      ...existing,
      cloudinaryPublicId: params.cloudinaryPublicId,
      format: params.format,
      width: params.width,
      height: params.height,
      bytes: params.bytes,
      secureUrl: params.secureUrl,
      originalUrl: params.originalUrl,
      status: MediaAssetStatus.READY,
      lockVersion: existing.lockVersion + 1,
      updatedAt: new Date().toISOString(),
    };
    this.store.mediaAssets.set(updated.id, updated);
    return updated;
  }

  public async markFailed(assetId: string): Promise<MediaAsset> {
    const existing = this.store.mediaAssets.get(assetId);
    if (!existing) {
      throw new NotFoundError('MediaAsset', assetId);
    }
    const updated: MediaAsset = {
      ...existing,
      status: MediaAssetStatus.FAILED,
      lockVersion: existing.lockVersion + 1,
      updatedAt: new Date().toISOString(),
    };
    this.store.mediaAssets.set(updated.id, updated);
    return updated;
  }

  public async listPaginated(params: {
    readonly cursor?: string;
    readonly limit: number;
    readonly status?: MediaAssetStatus;
    readonly search?: string;
  }): Promise<CursorPage<MediaAsset>> {
    const limit = clampPageLimit(params.limit);
    let rows = Array.from(this.store.mediaAssets.values());
    if (params.status) {
      rows = rows.filter((a) => a.status === params.status);
    }
    if (params.search && params.search.trim().length > 0) {
      const q = params.search.trim().toLowerCase();
      rows = rows.filter(
        (a) =>
          a.originalFilename.toLowerCase().includes(q) ||
          a.cloudinaryPublicId.toLowerCase().includes(q),
      );
    }
    rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const last = sliced[sliced.length - 1];
    return {
      items: sliced,
      hasMore,
      nextCursor: hasMore && last ? encodeCursor({ sortValue: last.createdAt, id: last.id }) : null,
    };
  }

  public async syncQuestionAssetLinksAtomically(
    questionId: string,
    assetIds: readonly string[],
  ): Promise<void> {
    const uniqueNew = new Set(assetIds);
    const affected = new Set<string>(uniqueNew);

    for (const [assetId, qSet] of this.store.questionMediaLinks.entries()) {
      if (qSet.has(questionId)) {
        affected.add(assetId);
        qSet.delete(questionId);
      }
    }

    for (const assetId of uniqueNew) {
      let qSet = this.store.questionMediaLinks.get(assetId);
      if (!qSet) {
        qSet = new Set<string>();
        this.store.questionMediaLinks.set(assetId, qSet);
      }
      qSet.add(questionId);
    }

    const now = new Date().toISOString();
    for (const assetId of affected) {
      const asset = this.store.mediaAssets.get(assetId);
      if (asset) {
        const refCount = this.store.questionMediaLinks.get(assetId)?.size ?? 0;
        this.store.mediaAssets.set(assetId, {
          ...asset,
          referenceCount: refCount,
          updatedAt: now,
        });
      }
    }
  }

  public async countActiveReferences(assetId: string): Promise<number> {
    return this.store.questionMediaLinks.get(assetId)?.size ?? 0;
  }

  public async deleteIfUnreferenced(assetId: string): Promise<MediaAsset> {
    const asset = this.store.mediaAssets.get(assetId);
    if (!asset) {
      throw new NotFoundError('MediaAsset', assetId);
    }
    const activeRefs = await this.countActiveReferences(assetId);
    assertAssetDeletable(asset, activeRefs);
    this.store.mediaAssets.delete(assetId);
    this.store.questionMediaLinks.delete(assetId);
    return asset;
  }
}
