import { assertCan, Permission, type AuthenticatedActor } from '../../domain/auth/rbac.ts';
import type { AnalyticsDatasetDetail } from '../../domain/analytics/entities.ts';
import { ConflictError, NotFoundError } from '../../domain/errors/app-error.ts';
import type { AnalyticsPipelinePort, AnalyticsRepository } from '../ports/analytics.port.ts';
import type { CachePort } from '../ports/cache.port.ts';
import type { SubjectRepository, SyllabusRepository } from '../ports/curriculum.repository.port.ts';
import type { EventBus } from '../ports/event-bus.port.ts';
import type { JobQueuePort } from '../ports/job-queue.port.ts';
import type { Logger } from '../ports/logger.port.ts';
import type { NotificationRepository } from '../ports/notifications.port.ts';
import type { SecurityCryptoPort } from '../ports/security.port.ts';
import type { DomainOutboxRecord } from '../../domain/notifications/entities.ts';

const ANALYTICS_CACHE_NAMESPACE = 'historical_analytics';
const ANALYTICS_CALCULATION_VERSION = 'calc-v2.0';
export const QUEUE_ANALYTICS_RECOMPUTE = 'analytics-recompute';

export interface AnalyticsRecomputeJobPayload {
  readonly subjectId: string;
  readonly actorId: string;
  readonly correlationId?: string;
}

export class AnalyticsService {
  private readonly analyticsRepo: AnalyticsRepository;
  private readonly pipeline: AnalyticsPipelinePort;
  private readonly subjectRepo: SubjectRepository;
  private readonly syllabusRepo: SyllabusRepository;
  private readonly cache: CachePort;
  private readonly eventBus: EventBus;
  private readonly crypto: SecurityCryptoPort;
  private readonly jobQueue?: JobQueuePort;
  private readonly logger?: Logger;
  private readonly notificationRepo?: NotificationRepository;

  constructor(deps: {
    readonly analyticsRepo: AnalyticsRepository;
    readonly pipeline: AnalyticsPipelinePort;
    readonly subjectRepo: SubjectRepository;
    readonly syllabusRepo: SyllabusRepository;
    readonly cache: CachePort;
    readonly eventBus: EventBus;
    readonly crypto: SecurityCryptoPort;
    readonly jobQueue?: JobQueuePort;
    readonly logger?: Logger;
    readonly notificationRepo?: NotificationRepository;
  }) {
    this.analyticsRepo = deps.analyticsRepo;
    this.pipeline = deps.pipeline;
    this.subjectRepo = deps.subjectRepo;
    this.syllabusRepo = deps.syllabusRepo;
    this.cache = deps.cache;
    this.eventBus = deps.eventBus;
    this.crypto = deps.crypto;
    this.jobQueue = deps.jobQueue;
    this.logger = deps.logger;
    this.notificationRepo = deps.notificationRepo;
  }

  public registerWorker(): void {
    if (!this.jobQueue) {
      return;
    }
    this.jobQueue.registerWorker<AnalyticsRecomputeJobPayload>(
      QUEUE_ANALYTICS_RECOMPUTE,
      2,
      async (ctx) => {
        await this.computeDatasetInternal(
          ctx.payload.subjectId,
          ctx.payload.actorId,
          ctx.payload.correlationId,
        );
      },
    );
  }

  public async handleOutboxRecompute(record: DomainOutboxRecord): Promise<void> {
    if (!this.jobQueue) {
      return;
    }
    const subjectId = String(record.payload.subjectId ?? '');
    const actorId = String(record.payload.actorId ?? 'system');
    if (!subjectId) {
      return;
    }
    await this.jobQueue.enqueue<AnalyticsRecomputeJobPayload>(
      QUEUE_ANALYTICS_RECOMPUTE,
      {
        subjectId,
        actorId,
        correlationId: record.correlationId ?? undefined,
      },
      {
        idempotencyKey: record.idempotencyKey,
        attempts: 3,
        baseBackoffMs: 500,
        maxBackoffMs: 10000,
      },
    );
  }

  public registerEventListeners(): void {
    if (!this.jobQueue) {
      return;
    }
    this.eventBus.subscribe('questions.question_version_published', async (event) => {
      const payload = event.payload as {
        readonly subjectId?: string;
        readonly actorId?: string;
      };
      if (!payload.subjectId || !this.jobQueue) {
        return;
      }
      const idempotencyKey = `analytics-recompute:${payload.subjectId}:${event.eventId}`;
      const outboxEntry = this.notificationRepo
        ? await this.notificationRepo.createOutboxEvent({
            eventType: 'analytics.recompute_requested',
            correlationId: event.correlationId ?? null,
            idempotencyKey,
            payload: {
              subjectId: payload.subjectId,
              actorId: payload.actorId ?? 'system',
            },
          })
        : null;

      if (outboxEntry?.isDuplicate && outboxEntry.record.status === 'DISPATCHED') {
        return;
      }

      try {
        await this.jobQueue.enqueue<AnalyticsRecomputeJobPayload>(
          QUEUE_ANALYTICS_RECOMPUTE,
          {
            subjectId: payload.subjectId,
            actorId: payload.actorId ?? 'system',
            correlationId: event.correlationId,
          },
          {
            idempotencyKey,
            attempts: 3,
            baseBackoffMs: 500,
            maxBackoffMs: 10000,
          },
        );
        if (outboxEntry && this.notificationRepo) {
          await this.notificationRepo.markOutboxDispatched(outboxEntry.record.id);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (outboxEntry && this.notificationRepo) {
          await this.notificationRepo.markOutboxFailed(
            outboxEntry.record.id,
            msg,
            new Date(Date.now() + 2_000).toISOString(),
          );
        }
        this.logger?.error('Failed to enqueue analytics recompute after question publish', {
          subjectId: payload.subjectId,
          outboxId: outboxEntry?.record.id ?? null,
          error: msg,
        });
      }
    });
  }

  public async enqueueSubjectRecompute(
    actor: AuthenticatedActor,
    subjectId: string,
    correlationId?: string,
  ): Promise<{ readonly queued: boolean; readonly jobId: string; readonly subjectId: string }> {
    assertCan(actor, Permission.ANALYTICS_COMPUTE, correlationId);
    const subject = await this.subjectRepo.findById(subjectId);
    if (!subject) {
      throw new NotFoundError('Subject', subjectId, correlationId);
    }
    if (!this.jobQueue) {
      await this.computeDatasetInternal(subjectId, actor.id, correlationId);
      return { queued: false, jobId: `sync-${this.crypto.generateId()}`, subjectId };
    }
    const job = await this.jobQueue.enqueue<AnalyticsRecomputeJobPayload>(
      QUEUE_ANALYTICS_RECOMPUTE,
      {
        subjectId,
        actorId: actor.id,
        correlationId,
      },
      {
        idempotencyKey: `analytics-manual:${subjectId}:${this.crypto.generateId()}`,
        attempts: 3,
        baseBackoffMs: 500,
        maxBackoffMs: 10000,
      },
    );
    return { queued: true, jobId: job.jobId, subjectId };
  }

  public async getSubjectAnalytics(
    actor: AuthenticatedActor,
    subjectId: string,
    correlationId?: string,
  ): Promise<AnalyticsDatasetDetail> {
    assertCan(actor, Permission.ANALYTICS_READ, correlationId);
    const cacheVer = await this.cache.getNamespaceVersion(ANALYTICS_CACHE_NAMESPACE);
    const cacheKey = `analytics:${subjectId}:v${cacheVer}`;
    const cached = await this.cache.get<AnalyticsDatasetDetail>(cacheKey);
    if (cached) {
      return cached;
    }

    const existing = await this.analyticsRepo.findLatestDataset(subjectId);
    if (existing) {
      await this.cache.set(cacheKey, existing, 5 * 60 * 1000);
      return existing;
    }

    // Materialize initial snapshot if none exists yet so dashboards never recompute on every request
    return this.computeDatasetInternal(subjectId, actor.id, correlationId);
  }

  public async recomputeSubjectAnalytics(
    actor: AuthenticatedActor,
    subjectId: string,
    correlationId?: string,
  ): Promise<AnalyticsDatasetDetail> {
    assertCan(actor, Permission.ANALYTICS_COMPUTE, correlationId);
    return this.computeDatasetInternal(subjectId, actor.id, correlationId);
  }

  private async computeDatasetInternal(
    subjectId: string,
    actorId: string,
    correlationId?: string,
  ): Promise<AnalyticsDatasetDetail> {
    const subject = await this.subjectRepo.findById(subjectId);
    if (!subject) {
      throw new NotFoundError('Subject', subjectId, correlationId);
    }

    const publishedSyllabus = await this.syllabusRepo.findPublishedVersion(subjectId);
    const topics = publishedSyllabus
      ? await this.syllabusRepo.listTopicsByVersion(publishedSyllabus.id)
      : [];
    const leafTopics = topics.filter((t) => t.examWeightPercent > 0);
    const catalogTopics = (leafTopics.length > 0 ? leafTopics : topics).map((t) => ({
      topicId: t.id,
      topicCode: t.topicCode,
      topicTitle: t.title,
    }));

    const observations = await this.analyticsRepo.listObservationsBySubject(subjectId);
    if (observations.length === 0) {
      throw new ConflictError(
        `Cannot compute historical analytics for subject '${subject.code}': no published past-question exam observations exist yet.`,
        undefined,
        correlationId,
      );
    }

    const years = observations.map((o) => o.examYear);
    const minYear = Math.min(...years);
    const maxYear = Math.max(...years);

    const computed = await this.pipeline.computeHistoricalMetrics({
      subjectId: subject.id,
      subjectCode: subject.code,
      subjectName: subject.name,
      minYear,
      maxYear,
      calculationVersion: ANALYTICS_CALCULATION_VERSION,
      observations,
      topicCatalog: catalogTopics,
    });

    const datasetVersion = `ds-${subject.code.toLowerCase()}-${minYear}-${maxYear}-${computed.sourceChecksum.slice(0, 8)}`;
    const saved = await this.analyticsRepo.saveComputedDataset({
      dataset: {
        datasetVersion,
        calculationVersion: ANALYTICS_CALCULATION_VERSION,
        subjectId: subject.id,
        subjectCode: subject.code,
        subjectName: subject.name,
        minYear,
        maxYear,
        missingYears: computed.missingYears,
        totalObservedQuestions: computed.totalObservedQuestions,
        sourceChecksum: computed.sourceChecksum,
        pipelineEngine: computed.pipelineEngine,
        createdBy: actorId,
      },
      metrics: computed.metrics,
    });

    const newVer = await this.cache.bumpNamespaceVersion(ANALYTICS_CACHE_NAMESPACE);
    await this.cache.set(`analytics:${subjectId}:v${newVer}`, saved, 5 * 60 * 1000);

    await this.eventBus.publish({
      eventId: this.crypto.generateId(),
      eventType: 'analytics.dataset_computed',
      occurredAt: new Date().toISOString(),
      correlationId,
      payload: {
        datasetId: saved.dataset.id,
        datasetVersion: saved.dataset.datasetVersion,
        subjectId: saved.dataset.subjectId,
        actorId,
      },
    });

    return saved;
  }
}
