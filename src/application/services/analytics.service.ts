import { assertCan, Permission, type AuthenticatedActor } from '../../domain/auth/rbac.ts';
import type { AnalyticsDatasetDetail } from '../../domain/analytics/entities.ts';
import { NotFoundError } from '../../domain/errors/app-error.ts';
import type { AnalyticsPipelinePort, AnalyticsRepository } from '../ports/analytics.port.ts';
import type { CachePort } from '../ports/cache.port.ts';
import type { SubjectRepository, SyllabusRepository } from '../ports/curriculum.repository.port.ts';
import type { EventBus } from '../ports/event-bus.port.ts';
import type { SecurityCryptoPort } from '../ports/security.port.ts';

const ANALYTICS_CACHE_NAMESPACE = 'historical_analytics';
const ANALYTICS_CALCULATION_VERSION = 'calc-v2.0';

export class AnalyticsService {
  private readonly analyticsRepo: AnalyticsRepository;
  private readonly pipeline: AnalyticsPipelinePort;
  private readonly subjectRepo: SubjectRepository;
  private readonly syllabusRepo: SyllabusRepository;
  private readonly cache: CachePort;
  private readonly eventBus: EventBus;
  private readonly crypto: SecurityCryptoPort;

  constructor(deps: {
    readonly analyticsRepo: AnalyticsRepository;
    readonly pipeline: AnalyticsPipelinePort;
    readonly subjectRepo: SubjectRepository;
    readonly syllabusRepo: SyllabusRepository;
    readonly cache: CachePort;
    readonly eventBus: EventBus;
    readonly crypto: SecurityCryptoPort;
  }) {
    this.analyticsRepo = deps.analyticsRepo;
    this.pipeline = deps.pipeline;
    this.subjectRepo = deps.subjectRepo;
    this.syllabusRepo = deps.syllabusRepo;
    this.cache = deps.cache;
    this.eventBus = deps.eventBus;
    this.crypto = deps.crypto;
  }

  public async getSubjectAnalytics(
    actor: AuthenticatedActor,
    subjectId: string,
    correlationId?: string,
  ): Promise<AnalyticsDatasetDetail> {
    assertCan(actor, Permission.ANALYTICS_READ, correlationId);
    const cacheVer = this.cache.getNamespaceVersion(ANALYTICS_CACHE_NAMESPACE);
    const cacheKey = `analytics:${subjectId}:v${cacheVer}`;
    const cached = this.cache.get<AnalyticsDatasetDetail>(cacheKey);
    if (cached) {
      return cached;
    }

    const existing = await this.analyticsRepo.findLatestDataset(subjectId);
    if (existing) {
      this.cache.set(cacheKey, existing, 5 * 60 * 1000);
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
    const years = observations.map((o) => o.examYear);
    const minYear = years.length > 0 ? Math.min(...years) : 2015;
    const maxYear = years.length > 0 ? Math.max(...years) : 2025;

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

    this.cache.bumpNamespaceVersion(ANALYTICS_CACHE_NAMESPACE);
    const newVer = this.cache.getNamespaceVersion(ANALYTICS_CACHE_NAMESPACE);
    this.cache.set(`analytics:${subjectId}:v${newVer}`, saved, 5 * 60 * 1000);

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
