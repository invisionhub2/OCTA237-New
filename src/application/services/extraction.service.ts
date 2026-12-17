import { Permission, assertCan, type AuthenticatedActor } from '../../domain/auth/rbac.ts';
import {
  ConflictError,
  InternalError,
  NotFoundError,
  ValidationError,
} from '../../domain/errors/app-error.ts';
import {
  AUTO_RECOMMEND_CONFIDENCE_THRESHOLD,
  type ExtractionJob,
  type ExtractionSegmentRecord,
} from '../../domain/extraction/entities.ts';
import { computeContentFingerprint } from '../../domain/extraction/layout-segmenter.ts';
import {
  ExtractionJobStatus,
  ExtractionSegmentReviewStatus,
  assertExtractionTransition,
} from '../../domain/extraction/state-machine.ts';
import type { CursorPage } from '../../domain/pagination/cursor.ts';
import type { ContentBlock } from '../../domain/questions/content-blocks.ts';
import {
  OPTION_KEYS,
  QuestionDifficulty,
  type OptionKey,
  type QuestionOption,
  type QuestionWithActiveVersion,
} from '../../domain/questions/entities.ts';
import { sanitizeQuestionContent } from '../../domain/questions/question-version.service.ts';
import type { AuditLogRepository } from '../ports/auth.repository.port.ts';
import type { SubjectRepository, SyllabusRepository } from '../ports/curriculum.repository.port.ts';
import type { EventBus } from '../ports/event-bus.port.ts';
import type {
  AiClassificationTopicContext,
  AiClassifierPort,
  DocumentStoragePort,
  ExtractionRepository,
  OcrExtractionInput,
  OcrProviderPort,
} from '../ports/extraction.ports.ts';
import type {
  DeadLetterJobRecord,
  JobQueuePort,
  QueuedJobContext,
} from '../ports/job-queue.port.ts';
import type { Logger } from '../ports/logger.port.ts';
import type { QuestionRepository } from '../ports/questions.repository.port.ts';
import type { SecurityCryptoPort } from '../ports/security.port.ts';

export interface ExtractionQueuePayload {
  readonly jobId: string;
  readonly subjectId: string;
  readonly syllabusVersionId: string | null;
  readonly sourceFilename: string;
  readonly contentType: OcrExtractionInput['contentType'];
  readonly sourceStorageKey: string | null;
  readonly rawTextContent?: string;
  readonly base64ImagePayload?: string;
  readonly chunkSize: number;
  readonly concurrencyLimit: number;
  readonly correlationId: string;
}

export interface SubmitExtractionDocumentInput {
  readonly subjectId: string;
  readonly syllabusVersionId?: string | null;
  readonly sourceFilename: string;
  readonly contentType: OcrExtractionInput['contentType'];
  readonly rawTextContent?: string;
  readonly base64ImagePayload?: string;
  readonly examYear: number;
  readonly idempotencyKey?: string;
  readonly chunkSize?: number;
  readonly concurrencyLimit?: number;
}

export class ExtractionService {
  private readonly extractionRepo: ExtractionRepository;
  private readonly subjects: SubjectRepository;
  private readonly syllabuses: SyllabusRepository;
  private readonly questions: QuestionRepository;
  private readonly ocrProvider: OcrProviderPort;
  private readonly aiClassifier: AiClassifierPort;
  private readonly documentStorage: DocumentStoragePort | null;
  private readonly jobQueue: JobQueuePort;
  private readonly auditLogs: AuditLogRepository;
  private readonly eventBus: EventBus;
  private readonly crypto: SecurityCryptoPort;
  private readonly logger: Logger;

  constructor(deps: {
    readonly extractionRepo: ExtractionRepository;
    readonly subjects: SubjectRepository;
    readonly syllabuses: SyllabusRepository;
    readonly questions: QuestionRepository;
    readonly ocrProvider: OcrProviderPort;
    readonly aiClassifier: AiClassifierPort;
    readonly documentStorage?: DocumentStoragePort;
    readonly jobQueue: JobQueuePort;
    readonly auditLogs: AuditLogRepository;
    readonly eventBus: EventBus;
    readonly crypto: SecurityCryptoPort;
    readonly logger: Logger;
  }) {
    this.extractionRepo = deps.extractionRepo;
    this.subjects = deps.subjects;
    this.syllabuses = deps.syllabuses;
    this.questions = deps.questions;
    this.ocrProvider = deps.ocrProvider;
    this.aiClassifier = deps.aiClassifier;
    this.documentStorage = deps.documentStorage ?? null;
    this.jobQueue = deps.jobQueue;
    this.auditLogs = deps.auditLogs;
    this.eventBus = deps.eventBus;
    this.crypto = deps.crypto;
    this.logger = deps.logger;
  }

  public registerWorker(): void {
    this.jobQueue.registerWorker<ExtractionQueuePayload>('extraction-jobs', 2, async (ctx) => {
      await this.processExtractionJob(ctx);
    });
  }

  public async listJobs(
    actor: AuthenticatedActor,
    params: {
      readonly cursor?: string;
      readonly limit?: number;
      readonly subjectId?: string;
      readonly status?: ExtractionJobStatus;
    },
    correlationId: string,
  ): Promise<CursorPage<ExtractionJob>> {
    assertCan(actor, Permission.EXTRACTION_READ, correlationId);
    return await this.extractionRepo.listJobsPaginated({
      cursor: params.cursor,
      limit: params.limit ?? 20,
      subjectId: params.subjectId,
      status: params.status,
    });
  }

  public async getJobDetail(
    actor: AuthenticatedActor,
    jobId: string,
    correlationId: string,
  ): Promise<{
    readonly job: ExtractionJob;
    readonly segments: readonly ExtractionSegmentRecord[];
  }> {
    assertCan(actor, Permission.EXTRACTION_READ, correlationId);
    const job = await this.extractionRepo.findJobById(jobId);
    if (job === null) {
      throw new NotFoundError('ExtractionJob', jobId, correlationId);
    }
    const segments = await this.extractionRepo.listSegmentsByJob(jobId);
    return { job, segments };
  }

  public async listDeadLetters(
    actor: AuthenticatedActor,
    correlationId: string,
  ): Promise<readonly DeadLetterJobRecord[]> {
    assertCan(actor, Permission.EXTRACTION_READ, correlationId);
    return await this.jobQueue.listDeadLetters('extraction-jobs');
  }

  public async submitDocument(
    actor: AuthenticatedActor,
    input: SubmitExtractionDocumentInput,
    correlationId: string,
  ): Promise<{ readonly job: ExtractionJob; readonly deduplicated: boolean }> {
    assertCan(actor, Permission.EXTRACTION_SUBMIT, correlationId);

    const subject = await this.subjects.findById(input.subjectId);
    if (subject === null) {
      throw new NotFoundError('Subject', input.subjectId, correlationId);
    }

    const rawSource = input.rawTextContent ?? input.base64ImagePayload ?? '';
    if (rawSource.trim().length < 5) {
      throw new ValidationError(
        'Document content or scanned image/PDF payload is required for extraction.',
        undefined,
        correlationId,
      );
    }

    const inspection = this.ocrProvider.inspectSource({
      sourceFilename: input.sourceFilename.trim(),
      contentType: input.contentType,
      rawTextContent: input.rawTextContent,
      base64ImagePayload: input.base64ImagePayload,
    });

    const contentHash = inspection.sha256 || computeContentFingerprint(rawSource);
    const idempotencyKey =
      input.idempotencyKey?.trim() || `${subject.code}:${input.examYear}:${contentHash}`;

    // Idempotency key check prevents duplicate retry submissions
    const existingByIdempotency = await this.extractionRepo.findJobByIdempotencyKey(idempotencyKey);
    if (existingByIdempotency !== null) {
      return { job: existingByIdempotency, deduplicated: true };
    }

    // Content hash duplicate detection across recent jobs for the same subject
    const existingByHash = await this.extractionRepo.findLatestJobByContentHash(
      subject.id,
      contentHash,
    );
    if (
      existingByHash !== null &&
      existingByHash.status !== ExtractionJobStatus.CANCELLED &&
      existingByHash.status !== ExtractionJobStatus.DEAD_LETTER
    ) {
      return { job: existingByHash, deduplicated: true };
    }

    const publishedVersion = input.syllabusVersionId
      ? await this.syllabuses.findVersionById(input.syllabusVersionId)
      : await this.syllabuses.findPublishedVersion(subject.id);

    const chunkSize = Math.min(20, Math.max(1, Math.trunc(input.chunkSize ?? 4)));
    const concurrencyLimit = Math.min(4, Math.max(1, Math.trunc(input.concurrencyLimit ?? 2)));
    const maxAttempts = 3;

    let sourceStorageKey: string | null = null;
    let newlySavedStorageKey: string | null = null;
    if (this.documentStorage && inspection.binaryBytes) {
      const safeName = input.sourceFilename.trim().replace(/[^a-zA-Z0-9._-]/g, '_');
      const targetKey = `${subject.code}/${input.examYear}/${contentHash.slice(0, 24)}-${safeName}`;
      const existingRefs = await this.extractionRepo.listReferencedStorageKeys();
      const alreadyReferenced = existingRefs.includes(targetKey);
      const stored = await this.documentStorage.saveSourceDocument({
        storageKey: targetKey,
        contentType: input.contentType,
        data: inspection.binaryBytes,
      });
      sourceStorageKey = stored.storageKey;
      if (!alreadyReferenced) {
        newlySavedStorageKey = stored.storageKey;
      }
    }

    let job: ExtractionJob;
    try {
      job = await this.extractionRepo.createJob({
        subjectId: subject.id,
        syllabusVersionId: publishedVersion?.id ?? null,
        idempotencyKey,
        contentHash,
        sourceFilename: input.sourceFilename.trim(),
        contentType: input.contentType,
        sourceByteSize: inspection.byteSize,
        pageCount: inspection.pageCount,
        sourceStorageKey,
        examYear: input.examYear,
        chunkSize,
        concurrencyLimit,
        maxAttempts,
        createdBy: actor.id,
      });
    } catch (error) {
      if (newlySavedStorageKey && this.documentStorage) {
        await this.documentStorage
          .deleteSourceDocument(newlySavedStorageKey)
          .catch(() => undefined);
      }
      throw error;
    }

    try {
      await this.jobQueue.enqueue<ExtractionQueuePayload>(
        'extraction-jobs',
        {
          jobId: job.id,
          subjectId: subject.id,
          syllabusVersionId: publishedVersion?.id ?? null,
          sourceFilename: job.sourceFilename,
          contentType: input.contentType,
          sourceStorageKey,
          rawTextContent: input.rawTextContent,
          base64ImagePayload: sourceStorageKey ? undefined : input.base64ImagePayload,
          chunkSize,
          concurrencyLimit,
          correlationId,
        },
        {
          idempotencyKey,
          attempts: maxAttempts,
          baseBackoffMs: 500,
          maxBackoffMs: 12_000,
        },
      );
    } catch (error) {
      await this.extractionRepo
        .transitionJob({
          jobId: job.id,
          nextStatus: ExtractionJobStatus.FAILED_RETRYABLE,
          errorMessage: error instanceof Error ? error.message : 'Queue enqueue failed.',
        })
        .catch(() => undefined);
      throw error;
    }

    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'extraction.job_submitted',
      resourceType: 'extraction_job',
      resourceId: job.id,
      correlationId,
      metadata: {
        subjectCode: subject.code,
        sourceFilename: job.sourceFilename,
        contentType: input.contentType,
        sourceByteSize: inspection.byteSize,
        pageCount: inspection.pageCount,
        sourceStorageKey,
        contentHash,
        idempotencyKey,
      },
    });

    return { job, deduplicated: false };
  }

  /**
   * Removes orphaned source files in durable storage that are no longer referenced
   * by any extraction job record.
   */
  public async reconcileOrphanedDocuments(): Promise<{
    readonly scannedKeys: number;
    readonly deletedKeys: readonly string[];
  }> {
    if (!this.documentStorage?.listStorageKeys) {
      return { scannedKeys: 0, deletedKeys: [] };
    }
    const [storedKeys, referencedKeys] = await Promise.all([
      this.documentStorage.listStorageKeys(),
      this.extractionRepo.listReferencedStorageKeys(),
    ]);
    const referencedSet = new Set(referencedKeys);
    const deletedKeys: string[] = [];
    for (const key of storedKeys) {
      if (!referencedSet.has(key)) {
        const deleted = await this.documentStorage.deleteSourceDocument(key);
        if (deleted) {
          deletedKeys.push(key);
        }
      }
    }
    if (deletedKeys.length > 0) {
      this.logger.info('Reconciled orphaned extraction source documents', {
        scannedKeys: storedKeys.length,
        deletedCount: deletedKeys.length,
      });
    }
    return {
      scannedKeys: storedKeys.length,
      deletedKeys,
    };
  }

  public async retryDeadLetter(
    actor: AuthenticatedActor,
    jobId: string,
    correlationId: string,
  ): Promise<ExtractionJob> {
    assertCan(actor, Permission.EXTRACTION_SUBMIT, correlationId);
    const job = await this.extractionRepo.findJobById(jobId);
    if (job === null) {
      throw new NotFoundError('ExtractionJob', jobId, correlationId);
    }

    assertExtractionTransition(job.id, job.status, ExtractionJobStatus.QUEUED);
    const requeued = await this.extractionRepo.transitionJob({
      jobId: job.id,
      nextStatus: ExtractionJobStatus.QUEUED,
      errorMessage: null,
    });

    const deadLetters = await this.jobQueue.listDeadLetters('extraction-jobs');
    const matchingDlq = deadLetters.find((d) => d.idempotencyKey === job.idempotencyKey);
    if (matchingDlq) {
      await this.jobQueue.retryDeadLetter(matchingDlq.id);
    }

    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'extraction.job_retried_from_dlq',
      resourceType: 'extraction_job',
      resourceId: job.id,
      correlationId,
      metadata: { previousStatus: job.status },
    });

    return requeued;
  }

  public async reviewSegment(
    actor: AuthenticatedActor,
    segmentId: string,
    input: {
      readonly decision: 'approve' | 'reject';
      readonly reconstructedBlocks?: readonly ContentBlock[];
      readonly proposedOptions?: readonly QuestionOption[];
      readonly proposedCorrectOption?: OptionKey;
      readonly matchedTopicId?: string | null;
      readonly difficulty?: QuestionDifficulty;
    },
    correlationId: string,
  ): Promise<ExtractionSegmentRecord> {
    assertCan(actor, Permission.EXTRACTION_REVIEW, correlationId);

    const segment = await this.extractionRepo.findSegmentById(segmentId);
    if (segment === null) {
      throw new NotFoundError('ExtractionSegment', segmentId, correlationId);
    }
    if (segment.reviewStatus === ExtractionSegmentReviewStatus.PROMOTED) {
      throw new ConflictError(
        'This extracted segment has already been promoted to the Question Bank.',
        { segmentId, promotedQuestionId: segment.promotedQuestionId },
        correlationId,
      );
    }

    if (input.matchedTopicId !== undefined && input.matchedTopicId !== null) {
      const topic = await this.syllabuses.findTopicById(input.matchedTopicId);
      if (topic === null) {
        throw new NotFoundError('SyllabusTopic', input.matchedTopicId, correlationId);
      }
    }

    let cleanedBlocks = input.reconstructedBlocks;
    let cleanedOptions = input.proposedOptions;
    if (input.reconstructedBlocks || input.proposedOptions) {
      const sanitized = sanitizeQuestionContent({
        sourceBlocks: segment.sourceBlocks,
        stemBlocks: input.reconstructedBlocks ?? segment.reconstructedBlocks,
        options: input.proposedOptions ?? segment.proposedOptions,
        correctOption: input.proposedCorrectOption ?? segment.proposedCorrectOption,
        explanationBlocks: [],
      });
      cleanedBlocks = sanitized.stemBlocks;
      cleanedOptions = sanitized.options;
    }

    const nextStatus =
      input.decision === 'approve'
        ? ExtractionSegmentReviewStatus.APPROVED
        : ExtractionSegmentReviewStatus.REJECTED;

    const updated = await this.extractionRepo.updateSegmentReview({
      segmentId,
      reviewStatus: nextStatus,
      reconstructedBlocks: cleanedBlocks,
      proposedOptions: cleanedOptions,
      proposedCorrectOption: input.proposedCorrectOption,
      matchedTopicId: input.matchedTopicId,
      difficulty: input.difficulty,
      reviewedBy: actor.id,
    });

    await this.syncJobCompletionIfReviewed(segment.jobId, correlationId);

    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action:
        input.decision === 'approve'
          ? 'extraction.segment_approved'
          : 'extraction.segment_rejected',
      resourceType: 'extraction_segment',
      resourceId: segmentId,
      correlationId,
      metadata: { jobId: segment.jobId, reviewStatus: nextStatus },
    });

    return updated;
  }

  public async promoteSegmentToQuestion(
    actor: AuthenticatedActor,
    segmentId: string,
    input: {
      readonly questionCode?: string;
      readonly topicId?: string | null;
      readonly difficulty?: QuestionDifficulty;
      readonly publishImmediately?: boolean;
    },
    correlationId: string,
  ): Promise<{
    readonly segment: ExtractionSegmentRecord;
    readonly question: QuestionWithActiveVersion;
  }> {
    assertCan(actor, Permission.EXTRACTION_REVIEW, correlationId);
    assertCan(actor, Permission.QUESTION_WRITE_DRAFT, correlationId);
    if (input.publishImmediately) {
      assertCan(actor, Permission.QUESTION_PUBLISH, correlationId);
    }

    const segment = await this.extractionRepo.findSegmentById(segmentId);
    if (segment === null) {
      throw new NotFoundError('ExtractionSegment', segmentId, correlationId);
    }
    if (segment.reviewStatus === ExtractionSegmentReviewStatus.PROMOTED) {
      throw new ConflictError('Segment has already been promoted.', undefined, correlationId);
    }
    if (segment.reviewStatus === ExtractionSegmentReviewStatus.REJECTED) {
      throw new ConflictError(
        'Rejected segments cannot be promoted without reviewer approval.',
        undefined,
        correlationId,
      );
    }

    const job = await this.extractionRepo.findJobById(segment.jobId);
    if (job === null) {
      throw new NotFoundError('ExtractionJob', segment.jobId, correlationId);
    }
    const subject = await this.subjects.findById(job.subjectId);
    if (subject === null) {
      throw new NotFoundError('Subject', job.subjectId, correlationId);
    }

    const resolvedTopicId = input.topicId !== undefined ? input.topicId : segment.matchedTopicId;
    if (resolvedTopicId !== null) {
      const topic = await this.syllabuses.findTopicById(resolvedTopicId);
      if (topic === null) {
        throw new NotFoundError('SyllabusTopic', resolvedTopicId, correlationId);
      }
    }

    const sanitized = sanitizeQuestionContent({
      sourceBlocks: segment.sourceBlocks,
      stemBlocks: segment.reconstructedBlocks,
      options: segment.proposedOptions,
      correctOption: segment.proposedCorrectOption,
      explanationBlocks: segment.rationale
        ? [
            {
              id: `exp-${segment.segmentIndex + 1}`,
              type: 'callout',
              label: 'Classification & Solution Note',
              body: segment.rationale,
            },
          ]
        : [],
    });

    const generatedCode =
      input.questionCode?.trim().toUpperCase() ||
      `${subject.code}-${job.examYear}-EXT-${String(segment.segmentIndex + 1).padStart(3, '0')}-${job.id.slice(0, 4).toUpperCase()}`;

    const provenanceString =
      `${job.sourceFilename} · Page ${segment.pageNumber} (${segment.boundingSummary}) · sha256:${job.contentHash.slice(0, 12)}`.slice(
        0,
        255,
      );

    const createdQuestion = await this.questions.createWithInitialVersion({
      questionCode: generatedCode,
      subjectId: job.subjectId,
      syllabusVersionId: job.syllabusVersionId,
      topicId: resolvedTopicId,
      examYear: job.examYear,
      paperType: 'UTME Extracted',
      difficulty: input.difficulty ?? segment.difficulty,
      sourceProvenance: provenanceString,
      createdBy: actor.id,
      versionLabel: 'v1.0',
      sourceBlocks: sanitized.sourceBlocks,
      stemBlocks: sanitized.stemBlocks,
      options: sanitized.options,
      correctOption: sanitized.correctOption,
      explanationBlocks: sanitized.explanationBlocks,
      searchableText: sanitized.searchableText,
      referencedAssetIds: sanitized.referencedAssetIds,
      publishImmediately: Boolean(input.publishImmediately),
      checksum: null,
    });

    const updatedSegment = await this.extractionRepo.updateSegmentReview({
      segmentId: segment.id,
      reviewStatus: ExtractionSegmentReviewStatus.PROMOTED,
      matchedTopicId: resolvedTopicId,
      difficulty: input.difficulty ?? segment.difficulty,
      reviewedBy: actor.id,
      promotedQuestionId: createdQuestion.question.id,
    });

    await this.syncJobCompletionIfReviewed(job.id, correlationId);

    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'extraction.segment_promoted',
      resourceType: 'extraction_segment',
      resourceId: segment.id,
      correlationId,
      metadata: {
        questionId: createdQuestion.question.id,
        questionCode: createdQuestion.question.questionCode,
      },
    });

    return { segment: updatedSegment, question: createdQuestion };
  }

  /**
   * Executes the BullMQ/queue worker state machine with checkpointed chunking,
   * bounded concurrency, schema-validated AI proposals, and confidence thresholds.
   */
  public async processExtractionJob(ctx: QueuedJobContext<ExtractionQueuePayload>): Promise<void> {
    const { payload } = ctx;
    const job = await this.extractionRepo.findJobById(payload.jobId);
    if (!job) {
      return;
    }

    try {
      const subject = await this.subjects.findById(payload.subjectId);
      if (!subject) {
        throw new NotFoundError('Subject', payload.subjectId, payload.correlationId);
      }

      // Transition to INGESTING
      assertExtractionTransition(job.id, job.status, ExtractionJobStatus.INGESTING);
      await this.transitionAndEmit(job.id, job.status, ExtractionJobStatus.INGESTING, {
        attemptCount: ctx.attemptNumber,
        errorMessage: null,
        processedSegments: job.processedSegments,
        totalSegments: job.totalSegments,
      });

      // Load persisted source artifact if available so retries/DLQ recovery work cleanly
      const storageKey = payload.sourceStorageKey ?? job.sourceStorageKey;
      const persistedBytes =
        storageKey && this.documentStorage
          ? await this.documentStorage.readSourceDocument(storageKey, job.contentHash)
          : null;
      if (
        storageKey &&
        this.documentStorage &&
        persistedBytes === null &&
        !payload.rawTextContent &&
        !payload.base64ImagePayload
      ) {
        throw new InternalError(
          `Persisted extraction source document '${storageKey}' is missing from durable storage.`,
          undefined,
          payload.correlationId,
        );
      }

      const ocrInput: OcrExtractionInput = {
        sourceFilename: payload.sourceFilename,
        contentType: payload.contentType,
        rawTextContent: payload.rawTextContent,
        base64ImagePayload: payload.base64ImagePayload,
        sourceBytes: persistedBytes ?? undefined,
        chunkSize: 120,
      };

      // Check existing segments for resumable checkpointing on retry
      let existingSegments = await this.extractionRepo.listSegmentsByJob(job.id);
      const extractionResult = this.ocrProvider.extractDocument
        ? await this.ocrProvider.extractDocument(ocrInput)
        : {
            pageCount: job.pageCount,
            segments: await this.ocrProvider.extractAndSegment(ocrInput),
          };
      const layoutSegments = extractionResult.segments;

      assertExtractionTransition(
        job.id,
        ExtractionJobStatus.INGESTING,
        ExtractionJobStatus.SEGMENTING,
      );
      await this.transitionAndEmit(
        job.id,
        ExtractionJobStatus.INGESTING,
        ExtractionJobStatus.SEGMENTING,
        {
          totalSegments: layoutSegments.length,
          processedSegments: job.processedSegments,
          pageCount: extractionResult.pageCount,
        },
      );

      if (existingSegments.length === 0) {
        if (layoutSegments.length === 0) {
          throw new ValidationError(
            'Document contained no identifiable examination question boundaries.',
          );
        }

        existingSegments = await this.extractionRepo.replaceJobSegments(
          job.id,
          layoutSegments.map((seg) => ({
            segmentIndex: seg.segmentIndex,
            pageNumber: seg.pageNumber,
            boundingSummary: seg.boundingSummary,
            rawText: seg.rawText,
            sourceBlocks: seg.sourceBlocks,
            reconstructedBlocks: seg.sourceBlocks,
            proposedOptions: OPTION_KEYS.map((key) => ({
              key,
              blocks: [
                {
                  id: `opt-${seg.segmentIndex}-${key}`,
                  type: 'text' as const,
                  text: seg.detectedOptions[key] || `Option ${key}`,
                },
              ],
            })),
            proposedCorrectOption: 'A' as OptionKey,
            suggestedTopicCode: null,
            matchedTopicId: null,
            confidence: 0,
            difficulty: QuestionDifficulty.MEDIUM,
            rationale: 'Awaiting AI classification',
            reviewStatus: ExtractionSegmentReviewStatus.NEEDS_HUMAN_REVIEW,
          })),
        );
      }

      // Load syllabus topics for verified topic matching (never trust raw AI topic strings)
      const syllabusTopics = payload.syllabusVersionId
        ? await this.syllabuses.listTopicsByVersion(payload.syllabusVersionId)
        : [];
      const topicContexts: AiClassificationTopicContext[] = syllabusTopics.map((t) => ({
        topicCode: t.topicCode,
        title: t.title,
        objectives: t.objectives,
      }));
      const topicIdByCode = new Map(syllabusTopics.map((t) => [t.topicCode.toUpperCase(), t.id]));

      assertExtractionTransition(
        job.id,
        ExtractionJobStatus.SEGMENTING,
        ExtractionJobStatus.CLASSIFYING,
      );
      await this.transitionAndEmit(
        job.id,
        ExtractionJobStatus.SEGMENTING,
        ExtractionJobStatus.CLASSIFYING,
        {
          totalSegments: existingSegments.length,
          processedSegments: Math.max(0, job.lastCheckpointIndex + 1),
        },
      );

      // Resume from checkpoint index in configurable chunks with bounded concurrency
      const startIndex = Math.max(0, job.lastCheckpointIndex + 1);
      const pendingSegments = existingSegments.filter((s) => s.segmentIndex >= startIndex);

      for (let offset = 0; offset < pendingSegments.length; offset += payload.chunkSize) {
        const chunk = pendingSegments.slice(offset, offset + payload.chunkSize);

        await this.runWithConcurrency(chunk, payload.concurrencyLimit, async (segRecord) => {
          const layoutSeg = layoutSegments[segRecord.segmentIndex];
          if (!layoutSeg) {
            return;
          }

          const proposal = await this.aiClassifier.classifySegment({
            subjectCode: subject.code,
            subjectName: subject.name,
            segment: layoutSeg,
            topics: topicContexts,
          });

          const normalizedCode = proposal.suggestedTopicCode.trim().toUpperCase();
          const matchedTopicId = topicIdByCode.get(normalizedCode) ?? null;

          // Confidence threshold & verified topic guard determine auto-recommend vs HITL review
          const isHighConfidence =
            proposal.confidence >= AUTO_RECOMMEND_CONFIDENCE_THRESHOLD && matchedTopicId !== null;
          const reviewStatus = isHighConfidence
            ? ExtractionSegmentReviewStatus.AUTO_RECOMMENDED
            : ExtractionSegmentReviewStatus.NEEDS_HUMAN_REVIEW;

          const reconstructedBlocks: ContentBlock[] = [
            {
              id: `rec-txt-${segRecord.segmentIndex + 1}`,
              type: 'text',
              text: proposal.reconstructedStem,
            },
            ...proposal.extractedLatex.map((latex, idx) => ({
              id: `rec-eq-${segRecord.segmentIndex + 1}-${idx + 1}`,
              type: 'formula' as const,
              latex,
              displayMode: true,
              fallbackText: latex,
            })),
          ];

          const proposedOptions: QuestionOption[] = OPTION_KEYS.map((key) => ({
            key,
            blocks: [
              {
                id: `rec-opt-${segRecord.segmentIndex + 1}-${key}`,
                type: 'text',
                text: proposal.options[key] || `Option ${key}`,
              },
            ],
          }));

          await this.extractionRepo.updateSegmentClassification({
            segmentId: segRecord.id,
            reconstructedBlocks,
            proposedOptions,
            proposedCorrectOption: proposal.suggestedCorrectOption,
            suggestedTopicCode: normalizedCode || null,
            matchedTopicId,
            confidence: proposal.confidence,
            difficulty: proposal.difficulty,
            rationale: proposal.rationale,
            reviewStatus,
          });
        });

        const highestCheckpoint = chunk[chunk.length - 1]?.segmentIndex ?? startIndex;
        await this.extractionRepo.transitionJob({
          jobId: job.id,
          nextStatus: ExtractionJobStatus.CLASSIFYING,
          lastCheckpointIndex: highestCheckpoint,
          processedSegments: highestCheckpoint + 1,
          totalSegments: existingSegments.length,
        });
      }

      const finalSegments = await this.extractionRepo.listSegmentsByJob(job.id);
      const needsReview = finalSegments.some(
        (s) => s.reviewStatus === ExtractionSegmentReviewStatus.NEEDS_HUMAN_REVIEW,
      );
      const terminalOrReviewStatus = needsReview
        ? ExtractionJobStatus.AWAITING_REVIEW
        : ExtractionJobStatus.AWAITING_REVIEW;

      assertExtractionTransition(job.id, ExtractionJobStatus.CLASSIFYING, terminalOrReviewStatus);
      await this.transitionAndEmit(
        job.id,
        ExtractionJobStatus.CLASSIFYING,
        terminalOrReviewStatus,
        {
          processedSegments: finalSegments.length,
          totalSegments: finalSegments.length,
          lastCheckpointIndex: finalSegments.length - 1,
        },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Extraction pipeline error.';
      const latest = await this.extractionRepo.findJobById(job.id);
      const currentStatus = latest?.status ?? job.status;
      const isFinalAttempt = ctx.attemptNumber >= ctx.maxAttempts;
      const targetStatus = isFinalAttempt
        ? ExtractionJobStatus.DEAD_LETTER
        : ExtractionJobStatus.FAILED_RETRYABLE;

      if (
        currentStatus !== ExtractionJobStatus.COMPLETED &&
        currentStatus !== ExtractionJobStatus.CANCELLED
      ) {
        await this.transitionAndEmit(job.id, currentStatus, targetStatus, {
          attemptCount: ctx.attemptNumber,
          errorMessage: message,
          processedSegments: latest?.processedSegments ?? 0,
          totalSegments: latest?.totalSegments ?? 0,
        });
      }

      this.logger.warn('Extraction worker failed attempt', {
        jobId: job.id,
        attempt: ctx.attemptNumber,
        maxAttempts: ctx.maxAttempts,
        nextStatus: targetStatus,
        error: message,
      });

      throw error;
    }
  }

  private async syncJobCompletionIfReviewed(jobId: string, correlationId: string): Promise<void> {
    const job = await this.extractionRepo.findJobById(jobId);
    if (!job || job.status !== ExtractionJobStatus.AWAITING_REVIEW) {
      return;
    }
    const segments = await this.extractionRepo.listSegmentsByJob(jobId);
    const hasPending = segments.some(
      (s) =>
        s.reviewStatus === ExtractionSegmentReviewStatus.NEEDS_HUMAN_REVIEW ||
        s.reviewStatus === ExtractionSegmentReviewStatus.AUTO_RECOMMENDED,
    );
    if (!hasPending && segments.length > 0) {
      await this.transitionAndEmit(
        job.id,
        job.status,
        ExtractionJobStatus.COMPLETED,
        {
          processedSegments: segments.length,
          totalSegments: segments.length,
        },
        correlationId,
      );
    }
  }

  private async transitionAndEmit(
    jobId: string,
    previousStatus: ExtractionJobStatus,
    nextStatus: ExtractionJobStatus,
    updates: {
      readonly totalSegments?: number;
      readonly processedSegments?: number;
      readonly lastCheckpointIndex?: number;
      readonly pageCount?: number;
      readonly attemptCount?: number;
      readonly errorMessage?: string | null;
    },
    correlationId?: string,
  ): Promise<ExtractionJob> {
    const updated = await this.extractionRepo.transitionJob({
      jobId,
      nextStatus,
      ...updates,
    });
    await this.eventBus.publish({
      eventId: this.crypto.generateId(),
      eventType: 'extraction.job_transitioned',
      occurredAt: new Date().toISOString(),
      correlationId,
      payload: {
        jobId: updated.id,
        previousStatus,
        nextStatus,
        processedSegments: updated.processedSegments,
        totalSegments: updated.totalSegments,
      },
    });
    return updated;
  }

  private async runWithConcurrency<T>(
    items: readonly T[],
    concurrency: number,
    worker: (item: T) => Promise<void>,
  ): Promise<void> {
    const queue = [...items];
    const runners = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (queue.length > 0) {
        const next = queue.shift();
        if (next !== undefined) {
          await worker(next);
        }
      }
    });
    await Promise.all(runners);
  }
}
