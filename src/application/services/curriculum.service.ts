import {
  Permission,
  assertCan,
  hasPermission,
  type AuthenticatedActor,
} from '../../domain/auth/rbac.ts';
import {
  SyllabusVersionStatus,
  type Subject,
  type SubjectCategory,
  type SubjectWithVersionSummary,
  type SyllabusTopic,
  type SyllabusTopicNode,
  type SyllabusVersion,
} from '../../domain/curriculum/entities.ts';
import {
  getSyllabusImportStrategy,
  type ImportFormat,
} from '../../domain/curriculum/import-strategies.ts';
import {
  MAX_TOPIC_DEPTH,
  buildTopicTree,
  computeDepthForParent,
  computeTotalExamWeight,
  wouldCreateCycle,
} from '../../domain/curriculum/syllabus-tree.ts';
import {
  assertVersionEditable,
  validateVersionForPublish,
} from '../../domain/curriculum/syllabus-version.service.ts';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../domain/errors/app-error.ts';
import type { CursorPage } from '../../domain/pagination/cursor.ts';
import type { AuditLogRepository } from '../ports/auth.repository.port.ts';
import type { CachePort } from '../ports/cache.port.ts';
import type { SubjectRepository, SyllabusRepository } from '../ports/curriculum.repository.port.ts';
import type { EventBus } from '../ports/event-bus.port.ts';
import type { SecurityCryptoPort } from '../ports/security.port.ts';

const PUBLISHED_TREE_CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_NS_SYLLABUS = 'published_syllabus';

export interface SyllabusTreeResponse {
  readonly subject: Subject;
  readonly version: SyllabusVersion;
  readonly tree: readonly SyllabusTopicNode[];
  readonly flatTopics: readonly SyllabusTopic[];
  readonly totalTopics: number;
  readonly totalWeightPercent: number;
  readonly cacheVersion: number;
}

export class CurriculumService {
  private readonly subjects: SubjectRepository;
  private readonly syllabuses: SyllabusRepository;
  private readonly auditLogs: AuditLogRepository;
  private readonly cache: CachePort;
  private readonly eventBus: EventBus;
  private readonly crypto: SecurityCryptoPort;

  constructor(deps: {
    readonly subjects: SubjectRepository;
    readonly syllabuses: SyllabusRepository;
    readonly auditLogs: AuditLogRepository;
    readonly cache: CachePort;
    readonly eventBus: EventBus;
    readonly crypto: SecurityCryptoPort;
  }) {
    this.subjects = deps.subjects;
    this.syllabuses = deps.syllabuses;
    this.auditLogs = deps.auditLogs;
    this.cache = deps.cache;
    this.eventBus = deps.eventBus;
    this.crypto = deps.crypto;
  }

  public async listSubjects(params: {
    readonly cursor?: string;
    readonly limit?: number;
    readonly category?: SubjectCategory;
    readonly search?: string;
    readonly includeInactive?: boolean;
    readonly actor?: AuthenticatedActor | null;
  }): Promise<CursorPage<SubjectWithVersionSummary>> {
    const canSeeInactive =
      Boolean(params.actor) && hasPermission(params.actor!.role, Permission.SUBJECT_WRITE);
    return await this.subjects.listPaginated({
      cursor: params.cursor,
      limit: params.limit ?? 20,
      category: params.category,
      search: params.search,
      includeInactive: Boolean(params.includeInactive && canSeeInactive),
    });
  }

  public async getOverviewMetrics(): Promise<{
    readonly versionCounts: Readonly<Record<SyllabusVersionStatus, number>>;
  }> {
    const versionCounts = await this.syllabuses.countVersionsByStatus();
    return { versionCounts };
  }

  public async createSubject(
    actor: AuthenticatedActor,
    input: {
      readonly code: string;
      readonly name: string;
      readonly category: SubjectCategory;
      readonly description: string;
    },
    correlationId: string,
  ): Promise<Subject> {
    assertCan(actor, Permission.SUBJECT_WRITE, correlationId);

    const created = await this.subjects.create({
      code: input.code.trim().toUpperCase(),
      name: input.name.trim(),
      category: input.category,
      description: input.description.trim(),
      createdBy: actor.id,
    });

    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'curriculum.subject_created',
      resourceType: 'subject',
      resourceId: created.id,
      correlationId,
      metadata: { code: created.code, name: created.name, category: created.category },
    });

    await this.eventBus.publish({
      eventId: this.crypto.generateId(),
      eventType: 'curriculum.subject_created',
      occurredAt: new Date().toISOString(),
      correlationId,
      payload: {
        subjectId: created.id,
        code: created.code,
        name: created.name,
        actorId: actor.id,
      },
    });

    return created;
  }

  public async updateSubject(
    actor: AuthenticatedActor,
    subjectId: string,
    input: {
      readonly name?: string;
      readonly category?: SubjectCategory;
      readonly description?: string;
      readonly isActive?: boolean;
      readonly expectedLockVersion: number;
    },
    correlationId: string,
  ): Promise<Subject> {
    if (input.isActive !== undefined) {
      assertCan(actor, Permission.SUBJECT_ARCHIVE, correlationId);
    } else {
      assertCan(actor, Permission.SUBJECT_WRITE, correlationId);
    }

    const updated = await this.subjects.update(subjectId, {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.category !== undefined ? { category: input.category } : {}),
      ...(input.description !== undefined ? { description: input.description.trim() } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      expectedLockVersion: input.expectedLockVersion,
    });

    if (updated === null) {
      throw new ConflictError(
        'Subject was not found or modified concurrently. Refresh and try again.',
        undefined,
        correlationId,
      );
    }

    await this.invalidateSubjectCache(subjectId);

    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action:
        input.isActive === false ? 'curriculum.subject_archived' : 'curriculum.subject_updated',
      resourceType: 'subject',
      resourceId: updated.id,
      correlationId,
      metadata: { code: updated.code, isActive: updated.isActive },
    });

    return updated;
  }

  public async listSubjectVersions(
    subjectId: string,
    actor: AuthenticatedActor | null,
    correlationId: string,
  ): Promise<{ readonly subject: Subject; readonly versions: readonly SyllabusVersion[] }> {
    const subject = await this.subjects.findById(subjectId);
    if (subject === null) {
      throw new NotFoundError('Subject', subjectId, correlationId);
    }
    const includeDrafts =
      actor !== null && hasPermission(actor.role, Permission.SYLLABUS_READ_DRAFT);
    const versions = await this.syllabuses.listVersionsBySubject(subjectId, includeDrafts);
    return { subject, versions };
  }

  public async getVersionTree(
    versionId: string,
    actor: AuthenticatedActor | null,
    correlationId: string,
  ): Promise<SyllabusTreeResponse> {
    const version = await this.syllabuses.findVersionById(versionId);
    if (version === null) {
      throw new NotFoundError('SyllabusVersion', versionId, correlationId);
    }

    if (version.status === SyllabusVersionStatus.DRAFT) {
      if (actor === null || !hasPermission(actor.role, Permission.SYLLABUS_READ_DRAFT)) {
        throw new AuthorizationError(
          'Draft syllabus versions require reviewer or administrator access.',
          correlationId,
        );
      }
    }

    const nsVersion = await this.cache.getNamespaceVersion(
      `${CACHE_NS_SYLLABUS}:${version.subjectId}`,
    );
    const cacheKey = `${CACHE_NS_SYLLABUS}:${version.subjectId}:v${nsVersion}:${version.id}`;

    if (version.status !== SyllabusVersionStatus.DRAFT) {
      const cached = await this.cache.get<SyllabusTreeResponse>(cacheKey);
      if (cached !== undefined) {
        return cached;
      }
    }

    const subject = await this.subjects.findById(version.subjectId);
    if (subject === null) {
      throw new NotFoundError('Subject', version.subjectId, correlationId);
    }

    const flatTopics = await this.syllabuses.listTopicsByVersion(version.id);
    const tree = buildTopicTree(flatTopics);
    const payload: SyllabusTreeResponse = {
      subject,
      version,
      tree,
      flatTopics,
      totalTopics: flatTopics.length,
      totalWeightPercent: computeTotalExamWeight(flatTopics),
      cacheVersion: nsVersion,
    };

    if (version.status !== SyllabusVersionStatus.DRAFT) {
      await this.cache.set(cacheKey, payload, PUBLISHED_TREE_CACHE_TTL_MS);
    }

    return payload;
  }

  public async createDraftVersion(
    actor: AuthenticatedActor,
    subjectId: string,
    input: {
      readonly versionLabel: string;
      readonly effectiveYear: number;
      readonly changeSummary: string;
      readonly cloneFromPublished: boolean;
    },
    correlationId: string,
  ): Promise<SyllabusVersion> {
    assertCan(actor, Permission.SYLLABUS_WRITE_DRAFT, correlationId);

    const subject = await this.subjects.findById(subjectId);
    if (subject === null) {
      throw new NotFoundError('Subject', subjectId, correlationId);
    }

    const existingDraft = await this.syllabuses.findDraftVersion(subjectId);
    if (existingDraft !== null) {
      throw new ConflictError(
        `Draft version '${existingDraft.versionLabel}' already exists for ${subject.code}.`,
        { existingDraftId: existingDraft.id },
        correlationId,
      );
    }

    const published = input.cloneFromPublished
      ? await this.syllabuses.findPublishedVersion(subjectId)
      : null;

    const draft = await this.syllabuses.createDraftVersion({
      subjectId,
      versionLabel: input.versionLabel.trim(),
      effectiveYear: input.effectiveYear,
      changeSummary: input.changeSummary.trim(),
      cloneFromVersionId: published?.id ?? null,
      createdBy: actor.id,
    });

    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'curriculum.draft_created',
      resourceType: 'syllabus_version',
      resourceId: draft.id,
      correlationId,
      metadata: {
        subjectCode: subject.code,
        versionLabel: draft.versionLabel,
        clonedFromVersionId: published?.id ?? null,
      },
    });

    return draft;
  }

  public async addTopicToDraft(
    actor: AuthenticatedActor,
    versionId: string,
    input: {
      readonly parentTopicId: string | null;
      readonly topicCode: string;
      readonly title: string;
      readonly description: string;
      readonly objectives: readonly string[];
      readonly recommendedTexts: readonly string[];
      readonly examWeightPercent: number;
      readonly sortOrder: number;
    },
    correlationId: string,
  ): Promise<SyllabusTopic> {
    assertCan(actor, Permission.SYLLABUS_WRITE_DRAFT, correlationId);

    const version = await this.syllabuses.findVersionById(versionId);
    if (version === null) {
      throw new NotFoundError('SyllabusVersion', versionId, correlationId);
    }
    assertVersionEditable(version);

    const existingTopics = await this.syllabuses.listTopicsByVersion(versionId);
    if (input.parentTopicId !== null && !existingTopics.some((t) => t.id === input.parentTopicId)) {
      throw new ValidationError(
        'Selected parent topic does not belong to this draft version.',
        { field: 'parentTopicId' },
        correlationId,
      );
    }

    const depth = computeDepthForParent(existingTopics, input.parentTopicId);
    if (depth > MAX_TOPIC_DEPTH) {
      throw new ValidationError(
        `Maximum syllabus topic hierarchy depth is ${MAX_TOPIC_DEPTH}.`,
        { depth },
        correlationId,
      );
    }

    const created = await this.syllabuses.createTopic({
      syllabusVersionId: versionId,
      parentTopicId: input.parentTopicId,
      topicCode: input.topicCode.trim().toUpperCase(),
      title: input.title.trim(),
      description: input.description.trim(),
      objectives: input.objectives.map((s) => s.trim()).filter(Boolean),
      recommendedTexts: input.recommendedTexts.map((s) => s.trim()).filter(Boolean),
      examWeightPercent: input.examWeightPercent,
      sortOrder: input.sortOrder,
      depth,
    });

    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'curriculum.topic_created',
      resourceType: 'syllabus_topic',
      resourceId: created.id,
      correlationId,
      metadata: { syllabusVersionId: versionId, topicCode: created.topicCode },
    });

    return created;
  }

  public async updateDraftTopic(
    actor: AuthenticatedActor,
    topicId: string,
    input: {
      readonly parentTopicId?: string | null;
      readonly title?: string;
      readonly description?: string;
      readonly objectives?: readonly string[];
      readonly recommendedTexts?: readonly string[];
      readonly examWeightPercent?: number;
      readonly sortOrder?: number;
    },
    correlationId: string,
  ): Promise<SyllabusTopic> {
    assertCan(actor, Permission.SYLLABUS_WRITE_DRAFT, correlationId);

    const existing = await this.syllabuses.findTopicById(topicId);
    if (existing === null) {
      throw new NotFoundError('SyllabusTopic', topicId, correlationId);
    }

    const version = await this.syllabuses.findVersionById(existing.syllabusVersionId);
    if (version === null) {
      throw new NotFoundError('SyllabusVersion', existing.syllabusVersionId, correlationId);
    }
    assertVersionEditable(version);

    let nextDepth = existing.depth;
    if (input.parentTopicId !== undefined) {
      const versionTopics = await this.syllabuses.listTopicsByVersion(version.id);
      if (wouldCreateCycle(versionTopics, topicId, input.parentTopicId)) {
        throw new ValidationError(
          'Cannot move a topic under itself or one of its own descendants.',
          { field: 'parentTopicId' },
          correlationId,
        );
      }
      nextDepth = computeDepthForParent(versionTopics, input.parentTopicId);
      if (nextDepth > MAX_TOPIC_DEPTH) {
        throw new ValidationError(
          `Maximum syllabus topic hierarchy depth is ${MAX_TOPIC_DEPTH}.`,
          undefined,
          correlationId,
        );
      }
    }

    const updated = await this.syllabuses.updateTopic(topicId, {
      ...(input.parentTopicId !== undefined
        ? { parentTopicId: input.parentTopicId, depth: nextDepth }
        : {}),
      ...(input.title !== undefined ? { title: input.title.trim() } : {}),
      ...(input.description !== undefined ? { description: input.description.trim() } : {}),
      ...(input.objectives !== undefined
        ? { objectives: input.objectives.map((s) => s.trim()).filter(Boolean) }
        : {}),
      ...(input.recommendedTexts !== undefined
        ? { recommendedTexts: input.recommendedTexts.map((s) => s.trim()).filter(Boolean) }
        : {}),
      ...(input.examWeightPercent !== undefined
        ? { examWeightPercent: input.examWeightPercent }
        : {}),
      ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
    });

    if (updated === null) {
      throw new NotFoundError('SyllabusTopic', topicId, correlationId);
    }

    return updated;
  }

  public async deleteDraftTopic(
    actor: AuthenticatedActor,
    topicId: string,
    correlationId: string,
  ): Promise<void> {
    assertCan(actor, Permission.SYLLABUS_WRITE_DRAFT, correlationId);

    const existing = await this.syllabuses.findTopicById(topicId);
    if (existing === null) {
      throw new NotFoundError('SyllabusTopic', topicId, correlationId);
    }

    const version = await this.syllabuses.findVersionById(existing.syllabusVersionId);
    if (version === null) {
      throw new NotFoundError('SyllabusVersion', existing.syllabusVersionId, correlationId);
    }
    assertVersionEditable(version);

    await this.syllabuses.deleteTopic(topicId);

    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'curriculum.topic_deleted',
      resourceType: 'syllabus_topic',
      resourceId: topicId,
      correlationId,
      metadata: { syllabusVersionId: version.id, topicCode: existing.topicCode },
    });
  }

  public async bulkImportTopics(
    actor: AuthenticatedActor,
    versionId: string,
    input: {
      readonly format: ImportFormat;
      readonly content: string;
      readonly mode: 'replace' | 'append';
    },
    correlationId: string,
  ): Promise<{ readonly importedCount: number; readonly totalWeightPercent: number }> {
    assertCan(actor, Permission.SYLLABUS_IMPORT_BULK, correlationId);

    const version = await this.syllabuses.findVersionById(versionId);
    if (version === null) {
      throw new NotFoundError('SyllabusVersion', versionId, correlationId);
    }
    assertVersionEditable(version);

    const strategy = getSyllabusImportStrategy(input.format);
    const parsed = strategy.parse(input.content);
    if (!parsed.ok) {
      throw parsed.error;
    }

    const inserted = await this.syllabuses.replaceTopicsBulkAtomically({
      versionId,
      rows: parsed.value,
      mode: input.mode,
    });

    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'curriculum.topics_bulk_imported',
      resourceType: 'syllabus_version',
      resourceId: versionId,
      correlationId,
      metadata: {
        format: input.format,
        mode: input.mode,
        importedCount: inserted.length,
      },
    });

    await this.eventBus.publish({
      eventId: this.crypto.generateId(),
      eventType: 'curriculum.bulk_topics_imported',
      occurredAt: new Date().toISOString(),
      correlationId,
      payload: {
        syllabusVersionId: versionId,
        format: input.format,
        importedCount: inserted.length,
        actorId: actor.id,
      },
    });

    return {
      importedCount: inserted.length,
      totalWeightPercent: computeTotalExamWeight(inserted),
    };
  }

  public async publishVersion(
    actor: AuthenticatedActor,
    versionId: string,
    expectedLockVersion: number,
    correlationId: string,
  ): Promise<SyllabusVersion> {
    assertCan(actor, Permission.SYLLABUS_PUBLISH, correlationId);

    const version = await this.syllabuses.findVersionById(versionId);
    if (version === null) {
      throw new NotFoundError('SyllabusVersion', versionId, correlationId);
    }

    const subject = await this.subjects.findById(version.subjectId);
    if (subject === null) {
      throw new NotFoundError('Subject', version.subjectId, correlationId);
    }

    const topics = await this.syllabuses.listTopicsByVersion(version.id);
    const validation = validateVersionForPublish(version, topics);

    const published = await this.syllabuses.publishVersionAtomically({
      versionId: version.id,
      subjectId: version.subjectId,
      checksum: validation.checksum,
      publishedBy: actor.id,
      expectedLockVersion,
    });

    await this.invalidateSubjectCache(version.subjectId);

    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'curriculum.syllabus_published',
      resourceType: 'syllabus_version',
      resourceId: published.id,
      correlationId,
      metadata: {
        subjectCode: subject.code,
        versionNumber: published.versionNumber,
        versionLabel: published.versionLabel,
        checksum: validation.checksum,
        topicCount: validation.topicCount,
        totalWeightPercent: validation.totalWeightPercent,
      },
    });

    await this.eventBus.publish({
      eventId: this.crypto.generateId(),
      eventType: 'curriculum.syllabus_version_published',
      occurredAt: new Date().toISOString(),
      correlationId,
      payload: {
        subjectId: subject.id,
        subjectCode: subject.code,
        syllabusVersionId: published.id,
        versionNumber: published.versionNumber,
        versionLabel: published.versionLabel,
        checksum: validation.checksum,
        topicCount: validation.topicCount,
        actorId: actor.id,
      },
    });

    return published;
  }

  private async invalidateSubjectCache(subjectId: string): Promise<void> {
    await this.cache.bumpNamespaceVersion(`${CACHE_NS_SYLLABUS}:${subjectId}`);
    await this.cache.deleteByPrefix(`${CACHE_NS_SYLLABUS}:${subjectId}:`);
  }
}
