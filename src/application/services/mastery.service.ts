import { assertCan, Permission, type AuthenticatedActor } from '../../domain/auth/rbac.ts';
import { NotFoundError } from '../../domain/errors/app-error.ts';
import type { StudentMasteryOverview, StudentTopicMastery } from '../../domain/mastery/entities.ts';
import {
  getMasteryStrategy,
  rankTopicRecommendations,
  type MasteryStrategyKey,
} from '../../domain/mastery/strategies.ts';
import type { CachePort } from '../ports/cache.port.ts';
import type { SubjectRepository, SyllabusRepository } from '../ports/curriculum.repository.port.ts';
import type { EventBus } from '../ports/event-bus.port.ts';
import type { MasteryRepository } from '../ports/mastery.port.ts';
import type { PredictionRepository } from '../ports/prediction.port.ts';
import type { SecurityCryptoPort } from '../ports/security.port.ts';

const RECOMMENDATIONS_CACHE_NS = 'student_recommendations';

export class MasteryService {
  private readonly masteryRepo: MasteryRepository;
  private readonly predictionRepo: PredictionRepository;
  private readonly subjectRepo: SubjectRepository;
  private readonly syllabusRepo: SyllabusRepository;
  private readonly cache: CachePort;
  private readonly eventBus: EventBus;
  private readonly crypto: SecurityCryptoPort;

  constructor(deps: {
    readonly masteryRepo: MasteryRepository;
    readonly predictionRepo: PredictionRepository;
    readonly subjectRepo: SubjectRepository;
    readonly syllabusRepo: SyllabusRepository;
    readonly cache: CachePort;
    readonly eventBus: EventBus;
    readonly crypto: SecurityCryptoPort;
  }) {
    this.masteryRepo = deps.masteryRepo;
    this.predictionRepo = deps.predictionRepo;
    this.subjectRepo = deps.subjectRepo;
    this.syllabusRepo = deps.syllabusRepo;
    this.cache = deps.cache;
    this.eventBus = deps.eventBus;
    this.crypto = deps.crypto;
  }

  public registerEventListeners(): void {
    this.eventBus.subscribe('cbt.exam_graded', async (event) => {
      await this.applyExamOutcomes({
        studentId: event.payload.studentId,
        subjectId: event.payload.subjectId,
        outcomes: event.payload.topicOutcomes,
        strategyKey: 'confidence_weighted',
        correlationId: event.correlationId,
      });
    });
  }

  public async applyExamOutcomes(params: {
    readonly studentId: string;
    readonly subjectId: string;
    readonly outcomes: readonly {
      readonly topicId: string | null;
      readonly isCorrect: boolean;
      readonly timeSpentSeconds: number;
    }[];
    readonly strategyKey?: MasteryStrategyKey;
    readonly correlationId?: string;
  }): Promise<readonly StudentTopicMastery[]> {
    const strategy = getMasteryStrategy(params.strategyKey ?? 'confidence_weighted');
    const grouped = new Map<string, { attempts: number; correct: number; timeTotal: number }>();

    for (const outcome of params.outcomes) {
      if (!outcome.topicId) {
        continue;
      }
      const bucket = grouped.get(outcome.topicId) ?? {
        attempts: 0,
        correct: 0,
        timeTotal: 0,
      };
      bucket.attempts += 1;
      if (outcome.isCorrect) {
        bucket.correct += 1;
      }
      bucket.timeTotal += outcome.timeSpentSeconds;
      grouped.set(outcome.topicId, bucket);
    }

    const updated: StudentTopicMastery[] = [];
    for (const [topicId, agg] of grouped.entries()) {
      const record = await this.masteryRepo.upsertTopicMasteryIncrementally({
        studentId: params.studentId,
        subjectId: params.subjectId,
        topicId,
        deltaAttempts: agg.attempts,
        deltaCorrect: agg.correct,
        totalTimeSecondsDelta: agg.timeTotal,
        strategyKey: strategy.key,
        computeFn: (attempts, correct) =>
          strategy.compute({ attemptsCount: attempts, correctCount: correct }),
      });
      updated.push(record);
    }

    if (updated.length > 0) {
      await this.cache.bumpNamespaceVersion(RECOMMENDATIONS_CACHE_NS);
      await this.eventBus.publish({
        eventId: this.crypto.generateId(),
        eventType: 'mastery.student_updated',
        occurredAt: new Date().toISOString(),
        correlationId: params.correlationId,
        payload: {
          studentId: params.studentId,
          subjectId: params.subjectId,
          updatedTopicsCount: updated.length,
        },
      });
    }

    return updated;
  }

  public async getStudentMasteryOverview(
    actor: AuthenticatedActor,
    subjectId: string,
    strategyKey: MasteryStrategyKey = 'confidence_weighted',
    correlationId?: string,
  ): Promise<StudentMasteryOverview> {
    assertCan(actor, Permission.MASTERY_READ, correlationId);
    const subject = await this.subjectRepo.findById(subjectId);
    if (!subject) {
      throw new NotFoundError('Subject', subjectId, correlationId);
    }

    const cacheVer = await this.cache.getNamespaceVersion(RECOMMENDATIONS_CACHE_NS);
    const cacheKey = `mastery:${actor.id}:${subjectId}:${strategyKey}:v${cacheVer}`;
    const cached = await this.cache.get<StudentMasteryOverview>(cacheKey);
    if (cached) {
      return cached;
    }

    const [storedMastery, publishedSyllabus, latestPreds] = await Promise.all([
      this.masteryRepo.listStudentSubjectMastery(actor.id, subjectId),
      this.syllabusRepo.findPublishedVersion(subjectId),
      this.predictionRepo.findLatestRun(subjectId),
    ]);

    const syllabusTopics = publishedSyllabus
      ? await this.syllabusRepo.listTopicsByVersion(publishedSyllabus.id)
      : [];
    const leafTopics = syllabusTopics.filter((t) => t.examWeightPercent > 0);
    const catalogTopics = leafTopics.length > 0 ? leafTopics : syllabusTopics;

    const strategy = getMasteryStrategy(strategyKey);
    const storedByTopic = new Map(storedMastery.map((m) => [m.topicId, m]));
    const predByTopic = new Map(
      (latestPreds?.predictions ?? []).map((p) => [p.topicId, p.calibratedProbability]),
    );

    const topics: StudentTopicMastery[] = catalogTopics.map((topic) => {
      const existing = storedByTopic.get(topic.id);
      const attempts = existing?.attemptsCount ?? 0;
      const correct = existing?.correctCount ?? 0;
      const computed = strategy.compute({ attemptsCount: attempts, correctCount: correct });

      return {
        id: existing?.id ?? `${actor.id}:${topic.id}`,
        studentId: actor.id,
        subjectId,
        topicId: topic.id,
        topicCode: topic.topicCode,
        topicTitle: topic.title,
        attemptsCount: attempts,
        correctCount: correct,
        avgTimeSeconds: existing?.avgTimeSeconds ?? 0,
        rawAccuracy: computed.rawAccuracy,
        masteryScore: computed.masteryScore,
        confidenceLower: computed.confidenceLower,
        confidenceUpper: computed.confidenceUpper,
        uncertaintyWidth: computed.uncertaintyWidth,
        confidenceLevel: computed.confidenceLevel,
        scoringStrategyKey: strategy.key,
        lastPracticedAt: existing?.lastPracticedAt ?? null,
        updatedAt: existing?.updatedAt ?? new Date().toISOString(),
      };
    });

    const recommendations = rankTopicRecommendations({
      items: topics.map((t) => {
        const syllabusTopic = catalogTopics.find((c) => c.id === t.topicId);
        return {
          topicId: t.topicId,
          topicCode: t.topicCode,
          topicTitle: t.topicTitle,
          studentMasteryScore: t.masteryScore,
          studentUncertaintyWidth: t.uncertaintyWidth,
          confidenceLevel: t.confidenceLevel,
          attemptsCount: t.attemptsCount,
          historicalExamProbability: predByTopic.get(t.topicId) ?? 0.5,
          syllabusWeightPercent: syllabusTopic?.examWeightPercent ?? 15,
        };
      }),
    });

    const overview: StudentMasteryOverview = {
      subjectId: subject.id,
      subjectCode: subject.code,
      strategyKey: strategy.key,
      recommendationVersion: `rec-v${cacheVer}`,
      topics,
      recommendations,
    };

    await this.cache.set(cacheKey, overview, 3 * 60 * 1000);
    return overview;
  }
}
