import {
  Permission,
  assertCan,
  hasPermission,
  type AuthenticatedActor,
} from '../../domain/auth/rbac.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../domain/errors/app-error.ts';
import type { CursorPage } from '../../domain/pagination/cursor.ts';
import type { ContentBlock } from '../../domain/questions/content-blocks.ts';
import {
  QuestionDifficulty,
  QuestionVersionStatus,
  type OptionKey,
  type QuestionOption,
  type QuestionVersion,
  type QuestionWithActiveVersion,
} from '../../domain/questions/entities.ts';
import {
  assertQuestionVersionEditable,
  computeQuestionChecksum,
  sanitizeQuestionContent,
  validateQuestionForPublish,
} from '../../domain/questions/question-version.service.ts';
import type { AuditLogRepository } from '../ports/auth.repository.port.ts';
import type { SubjectRepository, SyllabusRepository } from '../ports/curriculum.repository.port.ts';
import type { EventBus } from '../ports/event-bus.port.ts';
import type { MediaRepository } from '../ports/media.port.ts';
import type { QuestionRepository } from '../ports/questions.repository.port.ts';
import type { SecurityCryptoPort } from '../ports/security.port.ts';

export interface QuestionCreateInput {
  readonly questionCode: string;
  readonly subjectId: string;
  readonly syllabusVersionId: string | null;
  readonly topicId: string | null;
  readonly examYear: number;
  readonly paperType: string;
  readonly difficulty: QuestionDifficulty;
  readonly sourceProvenance: string;
  readonly versionLabel: string;
  readonly sourceBlocks: readonly ContentBlock[];
  readonly stemBlocks: readonly ContentBlock[];
  readonly options: readonly QuestionOption[];
  readonly correctOption: OptionKey;
  readonly explanationBlocks: readonly ContentBlock[];
}

export interface QuestionDraftUpdateInput {
  readonly topicId?: string | null;
  readonly difficulty?: QuestionDifficulty;
  readonly versionLabel?: string;
  readonly sourceBlocks: readonly ContentBlock[];
  readonly stemBlocks: readonly ContentBlock[];
  readonly options: readonly QuestionOption[];
  readonly correctOption: OptionKey;
  readonly explanationBlocks: readonly ContentBlock[];
  readonly expectedLockVersion: number;
}

export class QuestionService {
  private readonly questions: QuestionRepository;
  private readonly subjects: SubjectRepository;
  private readonly syllabuses: SyllabusRepository;
  private readonly media: MediaRepository;
  private readonly auditLogs: AuditLogRepository;
  private readonly eventBus: EventBus;
  private readonly crypto: SecurityCryptoPort;

  constructor(deps: {
    readonly questions: QuestionRepository;
    readonly subjects: SubjectRepository;
    readonly syllabuses: SyllabusRepository;
    readonly media: MediaRepository;
    readonly auditLogs: AuditLogRepository;
    readonly eventBus: EventBus;
    readonly crypto: SecurityCryptoPort;
  }) {
    this.questions = deps.questions;
    this.subjects = deps.subjects;
    this.syllabuses = deps.syllabuses;
    this.media = deps.media;
    this.auditLogs = deps.auditLogs;
    this.eventBus = deps.eventBus;
    this.crypto = deps.crypto;
  }

  public async listQuestions(params: {
    readonly cursor?: string;
    readonly limit?: number;
    readonly subjectId?: string;
    readonly topicId?: string;
    readonly difficulty?: QuestionDifficulty;
    readonly status?: QuestionVersionStatus;
    readonly search?: string;
    readonly actor: AuthenticatedActor | null;
  }): Promise<CursorPage<QuestionWithActiveVersion>> {
    const includeDrafts =
      params.actor !== null && hasPermission(params.actor.role, Permission.QUESTION_READ_DRAFT);

    return await this.questions.listPaginated({
      cursor: params.cursor,
      limit: params.limit ?? 20,
      subjectId: params.subjectId,
      topicId: params.topicId,
      difficulty: params.difficulty,
      status: includeDrafts ? params.status : QuestionVersionStatus.PUBLISHED,
      search: params.search,
      includeDrafts,
    });
  }

  public async getQuestionDetail(
    questionId: string,
    actor: AuthenticatedActor | null,
    correlationId: string,
  ): Promise<{
    readonly detail: QuestionWithActiveVersion;
    readonly versions: readonly QuestionVersion[];
    readonly assets: readonly import('../../domain/media/entities.ts').MediaAsset[];
  }> {
    const includeDrafts =
      actor !== null && hasPermission(actor.role, Permission.QUESTION_READ_DRAFT);

    const detail = await this.questions.findDetailById(questionId, includeDrafts);
    if (detail === null) {
      throw new NotFoundError('Question', questionId, correlationId);
    }

    const versions = await this.questions.listVersions(questionId, includeDrafts);
    const assetIds = new Set<string>();
    for (const version of versions) {
      for (const blk of [
        ...version.sourceBlocks,
        ...version.stemBlocks,
        ...version.options.flatMap((o) => o.blocks),
        ...version.explanationBlocks,
      ]) {
        if (blk.type === 'image') {
          assetIds.add(blk.assetId);
        }
      }
    }

    const assets = assetIds.size > 0 ? await this.media.findByIds(Array.from(assetIds)) : [];
    return { detail, versions, assets };
  }

  public async getStatusCounts(): Promise<Readonly<Record<QuestionVersionStatus, number>>> {
    return await this.questions.countByStatus();
  }

  public async createQuestion(
    actor: AuthenticatedActor,
    input: QuestionCreateInput,
    correlationId: string,
  ): Promise<QuestionWithActiveVersion> {
    assertCan(actor, Permission.QUESTION_WRITE_DRAFT, correlationId);

    const subject = await this.subjects.findById(input.subjectId);
    if (subject === null) {
      throw new NotFoundError('Subject', input.subjectId, correlationId);
    }

    let resolvedSyllabusVersionId = input.syllabusVersionId;
    if (input.topicId !== null) {
      const topic = await this.syllabuses.findTopicById(input.topicId);
      if (topic === null) {
        throw new NotFoundError('SyllabusTopic', input.topicId, correlationId);
      }
      if (resolvedSyllabusVersionId === null) {
        resolvedSyllabusVersionId = topic.syllabusVersionId;
      }
    }

    const sanitized = sanitizeQuestionContent({
      sourceBlocks: input.sourceBlocks,
      stemBlocks: input.stemBlocks,
      options: input.options,
      correctOption: input.correctOption,
      explanationBlocks: input.explanationBlocks,
    });

    await this.assertAssetsExist(sanitized.referencedAssetIds, correlationId);

    const created = await this.questions.createWithInitialVersion({
      questionCode: input.questionCode.trim().toUpperCase(),
      subjectId: input.subjectId,
      syllabusVersionId: resolvedSyllabusVersionId,
      topicId: input.topicId,
      examYear: input.examYear,
      paperType: input.paperType.trim() || 'UTME',
      difficulty: input.difficulty,
      sourceProvenance: input.sourceProvenance.trim() || 'Manual authoring',
      createdBy: actor.id,
      versionLabel: input.versionLabel.trim() || 'v1.0',
      sourceBlocks: sanitized.sourceBlocks,
      stemBlocks: sanitized.stemBlocks,
      options: sanitized.options,
      correctOption: sanitized.correctOption,
      explanationBlocks: sanitized.explanationBlocks,
      searchableText: sanitized.searchableText,
      referencedAssetIds: sanitized.referencedAssetIds,
      publishImmediately: false,
      checksum: null,
    });

    await this.media.syncQuestionAssetLinksAtomically(
      created.question.id,
      sanitized.referencedAssetIds,
    );

    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'questions.question_created',
      resourceType: 'question',
      resourceId: created.question.id,
      correlationId,
      metadata: {
        questionCode: created.question.questionCode,
        subjectCode: subject.code,
        topicId: created.question.topicId,
        assetCount: sanitized.referencedAssetIds.length,
      },
    });

    return created;
  }

  public async createDraftVersion(
    actor: AuthenticatedActor,
    questionId: string,
    input: {
      readonly versionLabel: string;
      readonly cloneFromVersionId: string | null;
    },
    correlationId: string,
  ): Promise<QuestionVersion> {
    assertCan(actor, Permission.QUESTION_WRITE_DRAFT, correlationId);

    const question = await this.questions.findById(questionId);
    if (question === null) {
      throw new NotFoundError('Question', questionId, correlationId);
    }

    const existingDraft = await this.questions.findDraftVersion(questionId);
    if (existingDraft !== null) {
      throw new ConflictError(
        `Draft version '${existingDraft.versionLabel}' already exists for ${question.questionCode}.`,
        { existingDraftId: existingDraft.id },
        correlationId,
      );
    }

    const draft = await this.questions.createDraftVersion({
      questionId,
      versionLabel: input.versionLabel.trim(),
      cloneFromVersionId: input.cloneFromVersionId,
      createdBy: actor.id,
    });

    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'questions.draft_created',
      resourceType: 'question_version',
      resourceId: draft.id,
      correlationId,
      metadata: {
        questionId,
        questionCode: question.questionCode,
        versionLabel: draft.versionLabel,
      },
    });

    return draft;
  }

  public async updateDraftVersion(
    actor: AuthenticatedActor,
    versionId: string,
    input: QuestionDraftUpdateInput,
    correlationId: string,
  ): Promise<QuestionVersion> {
    assertCan(actor, Permission.QUESTION_WRITE_DRAFT, correlationId);

    const existing = await this.questions.findVersionById(versionId);
    if (existing === null) {
      throw new NotFoundError('QuestionVersion', versionId, correlationId);
    }
    assertQuestionVersionEditable(existing);

    if (input.topicId !== undefined && input.topicId !== null) {
      const topic = await this.syllabuses.findTopicById(input.topicId);
      if (topic === null) {
        throw new NotFoundError('SyllabusTopic', input.topicId, correlationId);
      }
    }

    const sanitized = sanitizeQuestionContent({
      sourceBlocks: input.sourceBlocks,
      stemBlocks: input.stemBlocks,
      options: input.options,
      correctOption: input.correctOption,
      explanationBlocks: input.explanationBlocks,
    });

    await this.assertAssetsExist(sanitized.referencedAssetIds, correlationId);

    const updated = await this.questions.updateDraftVersionAtomically(versionId, {
      topicId: input.topicId,
      difficulty: input.difficulty,
      versionLabel: input.versionLabel?.trim(),
      sourceBlocks: sanitized.sourceBlocks,
      stemBlocks: sanitized.stemBlocks,
      options: sanitized.options,
      correctOption: sanitized.correctOption,
      explanationBlocks: sanitized.explanationBlocks,
      searchableText: sanitized.searchableText,
      referencedAssetIds: sanitized.referencedAssetIds,
      expectedLockVersion: input.expectedLockVersion,
    });

    await this.media.syncQuestionAssetLinksAtomically(
      existing.questionId,
      sanitized.referencedAssetIds,
    );

    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'questions.draft_updated',
      resourceType: 'question_version',
      resourceId: updated.id,
      correlationId,
      metadata: {
        questionId: existing.questionId,
        versionLabel: updated.versionLabel,
        assetCount: sanitized.referencedAssetIds.length,
      },
    });

    return updated;
  }

  public async publishVersion(
    actor: AuthenticatedActor,
    versionId: string,
    expectedLockVersion: number,
    correlationId: string,
  ): Promise<QuestionVersion> {
    assertCan(actor, Permission.QUESTION_PUBLISH, correlationId);

    const version = await this.questions.findVersionById(versionId);
    if (version === null) {
      throw new NotFoundError('QuestionVersion', versionId, correlationId);
    }

    const question = await this.questions.findById(version.questionId);
    if (question === null) {
      throw new NotFoundError('Question', version.questionId, correlationId);
    }

    const checksum = validateQuestionForPublish(version);
    const sanitized = sanitizeQuestionContent({
      sourceBlocks: version.sourceBlocks,
      stemBlocks: version.stemBlocks,
      options: version.options,
      correctOption: version.correctOption,
      explanationBlocks: version.explanationBlocks,
    });

    await this.assertAssetsExist(sanitized.referencedAssetIds, correlationId);

    const published = await this.questions.publishVersionAtomically({
      questionId: question.id,
      versionId: version.id,
      checksum: checksum || computeQuestionChecksum(version),
      publishedBy: actor.id,
      expectedLockVersion,
      referencedAssetIds: sanitized.referencedAssetIds,
    });

    await this.media.syncQuestionAssetLinksAtomically(question.id, sanitized.referencedAssetIds);

    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'questions.version_published',
      resourceType: 'question_version',
      resourceId: published.id,
      correlationId,
      metadata: {
        questionId: question.id,
        questionCode: question.questionCode,
        versionLabel: published.versionLabel,
        checksum: published.checksum,
      },
    });

    await this.eventBus.publish({
      eventId: this.crypto.generateId(),
      eventType: 'questions.question_version_published',
      occurredAt: new Date().toISOString(),
      correlationId,
      payload: {
        questionId: question.id,
        questionCode: question.questionCode,
        questionVersionId: published.id,
        subjectId: question.subjectId,
        topicId: question.topicId,
        checksum: published.checksum ?? checksum,
        actorId: actor.id,
      },
    });

    return published;
  }

  private async assertAssetsExist(
    assetIds: readonly string[],
    correlationId: string,
  ): Promise<void> {
    if (assetIds.length === 0) {
      return;
    }
    const found = await this.media.findByIds(assetIds);
    const foundIds = new Set(found.map((a) => a.id));
    for (const id of assetIds) {
      if (!foundIds.has(id)) {
        throw new ValidationError(
          `Referenced media asset '${id}' does not exist in Media Library.`,
          { field: 'assetId', assetId: id },
          correlationId,
        );
      }
    }
  }
}
