import { assertCan, Permission, type AuthenticatedActor } from '../../domain/auth/rbac.ts';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../domain/errors/app-error.ts';
import type { PredictionRun, PredictionRunDetail } from '../../domain/predictions/entities.ts';
import {
  engineerTopicFeatures,
  getPredictionStrategy,
  normalizeTopicFeatures,
  runRollingOriginBacktest,
  type PredictionStrategyKey,
} from '../../domain/predictions/strategies.ts';
import type { SubjectRepository, SyllabusRepository } from '../ports/curriculum.repository.port.ts';
import type { EventBus } from '../ports/event-bus.port.ts';
import type { PredictionRepository } from '../ports/prediction.port.ts';
import type { SecurityCryptoPort } from '../ports/security.port.ts';
import type { AnalyticsService } from './analytics.service.ts';
import type { BillingService } from './billing.service.ts';

export class PredictionService {
  private readonly predictionRepo: PredictionRepository;
  private readonly analyticsService: AnalyticsService;
  private readonly billingService: BillingService;
  private readonly subjectRepo: SubjectRepository;
  private readonly syllabusRepo: SyllabusRepository;
  private readonly eventBus: EventBus;
  private readonly crypto: SecurityCryptoPort;

  constructor(deps: {
    readonly predictionRepo: PredictionRepository;
    readonly analyticsService: AnalyticsService;
    readonly billingService: BillingService;
    readonly subjectRepo: SubjectRepository;
    readonly syllabusRepo: SyllabusRepository;
    readonly eventBus: EventBus;
    readonly crypto: SecurityCryptoPort;
  }) {
    this.predictionRepo = deps.predictionRepo;
    this.analyticsService = deps.analyticsService;
    this.billingService = deps.billingService;
    this.subjectRepo = deps.subjectRepo;
    this.syllabusRepo = deps.syllabusRepo;
    this.eventBus = deps.eventBus;
    this.crypto = deps.crypto;
  }

  public async getLatestPredictions(
    actor: AuthenticatedActor,
    subjectId: string,
    correlationId?: string,
  ): Promise<PredictionRunDetail> {
    assertCan(actor, Permission.PREDICTION_READ, correlationId);
    const entitlements = await this.billingService.getEntitlements(actor);
    if (!entitlements.includesPredictions) {
      throw new AuthorizationError(
        'Current subscription plan does not include predictions.',
        correlationId,
      );
    }

    const existing = await this.predictionRepo.findLatestRun(subjectId);
    if (existing) {
      return existing;
    }

    return this.executePredictionInternal(actor, {
      subjectId,
      strategyKey: 'calibrated_logistic_ensemble',
      randomSeed: 42,
      correlationId,
    });
  }

  public async listRunHistory(
    actor: AuthenticatedActor,
    subjectId: string,
    correlationId?: string,
  ): Promise<readonly PredictionRun[]> {
    assertCan(actor, Permission.PREDICTION_READ, correlationId);
    return this.predictionRepo.listRunsBySubject(subjectId, 10);
  }

  public async runPredictionModel(
    actor: AuthenticatedActor,
    input: {
      readonly subjectId: string;
      readonly strategyKey: PredictionStrategyKey;
      readonly targetExamYear?: number;
      readonly randomSeed?: number;
    },
    correlationId?: string,
  ): Promise<PredictionRunDetail> {
    assertCan(actor, Permission.PREDICTION_RUN, correlationId);
    return this.executePredictionInternal(actor, {
      subjectId: input.subjectId,
      strategyKey: input.strategyKey,
      targetExamYear: input.targetExamYear,
      randomSeed: input.randomSeed ?? 42,
      correlationId,
    });
  }

  private async executePredictionInternal(
    actor: AuthenticatedActor,
    params: {
      readonly subjectId: string;
      readonly strategyKey: PredictionStrategyKey;
      readonly targetExamYear?: number;
      readonly randomSeed: number;
      readonly correlationId?: string;
    },
  ): Promise<PredictionRunDetail> {
    const subject = await this.subjectRepo.findById(params.subjectId);
    if (!subject) {
      throw new NotFoundError('Subject', params.subjectId, params.correlationId);
    }

    const analyticsDetail = await this.analyticsService.getSubjectAnalytics(
      actor,
      params.subjectId,
      params.correlationId,
    );
    if (
      analyticsDetail.topicMetrics.length === 0 ||
      analyticsDetail.dataset.totalObservedQuestions <= 0
    ) {
      throw new ConflictError(
        `Cannot generate predictions for '${subject.code}': dataset '${analyticsDetail.dataset.datasetVersion}' contains zero topic observations.`,
        undefined,
        params.correlationId,
      );
    }

    const resolvedTargetExamYear = params.targetExamYear ?? analyticsDetail.dataset.maxYear + 1;
    if (resolvedTargetExamYear <= analyticsDetail.dataset.minYear) {
      throw new ValidationError(
        `Target exam year (${resolvedTargetExamYear}) must be greater than earliest dataset observation year (${analyticsDetail.dataset.minYear}).`,
        undefined,
        params.correlationId,
      );
    }

    const publishedSyllabus = await this.syllabusRepo.findPublishedVersion(params.subjectId);
    const topics = publishedSyllabus
      ? await this.syllabusRepo.listTopicsByVersion(publishedSyllabus.id)
      : [];
    const syllabusWeightByTopicId = new Map(topics.map((t) => [t.id, t.examWeightPercent]));

    const strategy = getPredictionStrategy(params.strategyKey);

    // Stage 1 & 2: Strictly cut off features prior to targetExamYear
    const rawFeatures = engineerTopicFeatures({
      metrics: analyticsDetail.topicMetrics,
      syllabusWeightByTopicId,
      cutoffYear: resolvedTargetExamYear - 1,
    });
    const normalized = normalizeTopicFeatures(rawFeatures);
    const scored = strategy.scoreAndCalibrate(normalized);

    // Stage 3: Time-based rolling-origin backtesting
    const backtestMetrics = runRollingOriginBacktest({
      metrics: analyticsDetail.topicMetrics,
      syllabusWeightByTopicId,
      strategy,
    });

    const metricByTopicId = new Map(analyticsDetail.topicMetrics.map((m) => [m.topicId, m]));
    const featureByTopicId = new Map(rawFeatures.map((f) => [f.topicId, f]));

    const sortedPredictions = [...scored]
      .sort((a, b) => b.calibratedProbability - a.calibratedProbability)
      .map((item, idx) => {
        const metric = metricByTopicId.get(item.topicId);
        const feat = featureByTopicId.get(item.topicId);
        const slope = feat?.trendSlope ?? 0;
        const trendDirection: 'rising' | 'stable' | 'declining' =
          slope > 0.004 ? 'rising' : slope < -0.004 ? 'declining' : 'stable';

        return {
          topicId: item.topicId,
          topicCode: item.topicCode,
          topicTitle: item.topicTitle,
          rawScore: item.rawScore,
          calibratedProbability: item.calibratedProbability,
          expectedQuestionSharePercent: item.expectedQuestionSharePercent,
          rankPosition: idx + 1,
          evidence: {
            observedYears: metric?.observedYearsCount ?? 0,
            recencyWeightedSharePercent: Math.round((feat?.recencyWeightedShare ?? 0) * 1000) / 10,
            syllabusWeightPercent: feat?.syllabusWeightPercent ?? 0,
            trendDirection,
            topDrivers: item.topDrivers,
          },
        };
      });

    const saved = await this.predictionRepo.saveRunWithPredictions({
      run: {
        subjectId: subject.id,
        subjectCode: subject.code,
        datasetId: analyticsDetail.dataset.id,
        datasetVersion: analyticsDetail.dataset.datasetVersion,
        targetExamYear: resolvedTargetExamYear,
        strategyKey: params.strategyKey,
        modelVersion: strategy.modelVersion,
        randomSeed: params.randomSeed,
        backtestMetrics,
        createdBy: actor.id,
      },
      predictions: sortedPredictions,
    });

    await this.eventBus.publish({
      eventId: this.crypto.generateId(),
      eventType: 'predictions.run_completed',
      occurredAt: new Date().toISOString(),
      correlationId: params.correlationId,
      payload: {
        runId: saved.run.id,
        subjectId: saved.run.subjectId,
        strategyKey: saved.run.strategyKey,
        modelVersion: saved.run.modelVersion,
        brierScore: saved.run.backtestMetrics.brierScore,
        actorId: actor.id,
      },
    });

    return saved;
  }
}
