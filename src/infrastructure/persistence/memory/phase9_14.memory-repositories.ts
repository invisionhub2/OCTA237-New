import crypto from 'node:crypto';
import type { AnalyticsRepository } from '../../../application/ports/analytics.port.ts';
import type { BillingRepository } from '../../../application/ports/billing.port.ts';
import type {
  CbtRepository,
  CreateExamConfigInput,
  OfflinePackDownloadRecord,
  UpdateExamConfigInput,
} from '../../../application/ports/cbt.port.ts';
import type { MasteryRepository } from '../../../application/ports/mastery.port.ts';
import type { PredictionRepository } from '../../../application/ports/prediction.port.ts';
import type {
  OfflineSyncReceiptRecord,
  OfflineSyncRepository,
  StudyNoteRecord,
} from '../../../application/ports/sync.port.ts';
import { buildSeedHistoricalObservations } from '../../../db/seed-data.ts';
import type {
  AnalyticsDataset,
  AnalyticsDatasetDetail,
  HistoricalExamObservationRow,
  TopicHistoricalMetric,
} from '../../../domain/analytics/entities.ts';
import type {
  PaymentProviderKey,
  PaymentTransactionRecord,
  PlanCode,
  SubscriptionPlan,
  SubscriptionRecord,
  WebhookEventRecord,
} from '../../../domain/billing/entities.ts';
import { DEFAULT_PLAN_DEFINITIONS } from '../../../domain/billing/entitlements.ts';
import { SubscriptionStatus } from '../../../domain/billing/state-machine.ts';
import type {
  ExamAnswerRecord,
  ExamConfig,
  ExamSession,
  ExamSessionQuestionItem,
  ServerGradingResult,
} from '../../../domain/cbt/entities.ts';
import { ExamMode } from '../../../domain/cbt/entities.ts';
import { ExamSessionStatus } from '../../../domain/cbt/state-machine.ts';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
} from '../../../domain/errors/app-error.ts';
import type { StudentTopicMastery } from '../../../domain/mastery/entities.ts';
import type { MasteryStrategyKey } from '../../../domain/mastery/strategies.ts';
import type {
  PredictionRun,
  PredictionRunDetail,
  TopicPredictionItem,
} from '../../../domain/predictions/entities.ts';
import type { OptionKey } from '../../../domain/questions/entities.ts';
import type { SyncOperationOutcomeStatus } from '../../../domain/sync/conflict.ts';
import type { InMemoryCurriculumStore } from './in-memory.repositories.ts';
import type { InMemoryPhase68Store } from './phase6_8.memory-repositories.ts';

export class InMemoryPhase914Store {
  public readonly examConfigs = new Map<string, ExamConfig>();
  public readonly examSessions = new Map<string, ExamSession>();
  public readonly examSessionItems = new Map<
    string,
    { questionId: string; questionVersionId: string; position: number }[]
  >();
  public readonly examAnswers = new Map<string, ExamAnswerRecord>();

  public readonly historicalObservations: HistoricalExamObservationRow[] = [];
  public readonly analyticsDatasets = new Map<string, AnalyticsDataset>();
  public readonly historicalTopicMetrics = new Map<string, TopicHistoricalMetric[]>();

  public readonly predictionRuns = new Map<string, PredictionRun>();
  public readonly topicPredictions = new Map<string, TopicPredictionItem[]>();

  public readonly studentMastery = new Map<string, StudentTopicMastery>();

  public readonly plans = new Map<PlanCode, SubscriptionPlan>();
  public readonly subscriptions = new Map<string, SubscriptionRecord>();
  public readonly transactions = new Map<string, PaymentTransactionRecord>();
  public readonly webhookEvents = new Map<string, WebhookEventRecord>();
  public readonly syncReceipts = new Map<string, OfflineSyncReceiptRecord>();
  public readonly offlinePacks = new Map<string, OfflinePackDownloadRecord>();
  public readonly studyNotes = new Map<string, StudyNoteRecord>();

  public readonly curriculumStore: InMemoryCurriculumStore;
  public readonly phase68Store: InMemoryPhase68Store;

  constructor(
    curriculumStore: InMemoryCurriculumStore,
    phase68Store: InMemoryPhase68Store,
    seedDefaults = true,
  ) {
    this.curriculumStore = curriculumStore;
    this.phase68Store = phase68Store;
    if (seedDefaults) {
      this.seedDefaults();
    }
  }

  private seedDefaults(): void {
    const now = new Date().toISOString();
    for (const planDef of DEFAULT_PLAN_DEFINITIONS) {
      this.plans.set(planDef.code, {
        ...planDef,
        id: crypto.randomUUID(),
      });
    }

    const subjectByCode = new Map(
      Array.from(this.curriculumStore.subjects.values()).map((s) => [s.code, s]),
    );
    const topicByCode = new Map(
      Array.from(this.curriculumStore.topics.values()).map((t) => [t.topicCode, t]),
    );

    for (const subject of subjectByCode.values()) {
      const seededPublishedCount = Array.from(this.phase68Store.questions.values()).filter(
        (q) => q.subjectId === subject.id && q.isActive,
      ).length;
      const cfg: ExamConfig = {
        id: crypto.randomUUID(),
        slug: `${subject.code.toLowerCase()}-utme-mock-1`,
        title: `${subject.name} UTME Timed Simulation`,
        subjectId: subject.id,
        subjectCode: subject.code,
        mode: ExamMode.TIMED_MOCK,
        durationSeconds: 1800,
        questionCount: Math.max(1, Math.min(10, seededPublishedCount)),
        passMarkPercent: 50,
        topicFilterIds: [],
        difficultyMix: null,
        isDeterministicSeeded: true,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      this.examConfigs.set(cfg.id, cfg);
    }

    for (const obs of buildSeedHistoricalObservations()) {
      const subject = subjectByCode.get(obs.subjectCode);
      const topic = topicByCode.get(obs.topicCode);
      if (!subject || !topic) {
        continue;
      }
      this.historicalObservations.push({
        subjectId: subject.id,
        topicId: topic.id,
        topicCode: topic.topicCode,
        topicTitle: topic.title,
        examYear: obs.examYear,
        difficulty: obs.difficulty,
        questionCount: obs.questionCount,
      });
    }
  }
}

export class InMemoryCbtRepository implements CbtRepository {
  private readonly store: InMemoryPhase914Store;

  constructor(store: InMemoryPhase914Store) {
    this.store = store;
  }

  public async listConfigs(
    subjectId?: string,
    includeInactive = false,
  ): Promise<readonly ExamConfig[]> {
    return Array.from(this.store.examConfigs.values())
      .filter((c) => (includeInactive || c.isActive) && (!subjectId || c.subjectId === subjectId))
      .sort((a, b) => a.title.localeCompare(b.title));
  }

  public async findConfigById(configId: string): Promise<ExamConfig | null> {
    return this.store.examConfigs.get(configId) ?? null;
  }

  public async findConfigBySlug(slug: string): Promise<ExamConfig | null> {
    for (const cfg of this.store.examConfigs.values()) {
      if (cfg.slug === slug) {
        return cfg;
      }
    }
    return null;
  }

  public async createConfig(input: CreateExamConfigInput): Promise<ExamConfig> {
    const existing = await this.findConfigBySlug(input.slug);
    if (existing) {
      throw new ConflictError(`ExamConfig slug '${input.slug}' already exists.`);
    }
    const subject = this.store.curriculumStore.subjects.get(input.subjectId);
    if (!subject) {
      throw new NotFoundError('Subject', input.subjectId);
    }
    const now = new Date().toISOString();
    const cfg: ExamConfig = {
      id: crypto.randomUUID(),
      slug: input.slug,
      title: input.title,
      subjectId: input.subjectId,
      subjectCode: subject.code,
      mode: input.mode,
      durationSeconds: input.durationSeconds,
      questionCount: input.questionCount,
      passMarkPercent: input.passMarkPercent,
      topicFilterIds: [...input.topicFilterIds],
      difficultyMix: null,
      isDeterministicSeeded: input.isDeterministicSeeded,
      isActive: input.isActive,
      createdAt: now,
      updatedAt: now,
    };
    this.store.examConfigs.set(cfg.id, cfg);
    return cfg;
  }

  public async updateConfig(
    configId: string,
    input: UpdateExamConfigInput,
  ): Promise<ExamConfig | null> {
    const existing = this.store.examConfigs.get(configId);
    if (!existing) {
      return null;
    }
    const updated: ExamConfig = {
      ...existing,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.mode !== undefined ? { mode: input.mode } : {}),
      ...(input.durationSeconds !== undefined ? { durationSeconds: input.durationSeconds } : {}),
      ...(input.questionCount !== undefined ? { questionCount: input.questionCount } : {}),
      ...(input.passMarkPercent !== undefined ? { passMarkPercent: input.passMarkPercent } : {}),
      ...(input.topicFilterIds !== undefined ? { topicFilterIds: [...input.topicFilterIds] } : {}),
      ...(input.isDeterministicSeeded !== undefined
        ? { isDeterministicSeeded: input.isDeterministicSeeded }
        : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      updatedAt: new Date().toISOString(),
    };
    this.store.examConfigs.set(configId, updated);
    return updated;
  }

  public async createSessionWithItems(params: {
    readonly configId: string;
    readonly studentId: string;
    readonly subjectId: string;
    readonly selectionSeed: string;
    readonly durationSeconds: number;
    readonly clientMode: 'online' | 'offline';
    readonly dailySessionLimit?: number;
    readonly quotaExceededMessage?: string;
    readonly items: readonly {
      readonly questionId: string;
      readonly questionVersionId: string;
      readonly position: number;
    }[];
  }): Promise<ExamSession> {
    // Synchronous check + write with zero await points guarantees atomicity under concurrent calls.
    if (params.dailySessionLimit !== undefined) {
      const todayPrefix = new Date().toISOString().slice(0, 10);
      const todayCount = Array.from(this.store.examSessions.values()).filter(
        (s) => s.studentId === params.studentId && s.createdAt.startsWith(todayPrefix),
      ).length;
      if (todayCount >= params.dailySessionLimit) {
        throw new AuthorizationError(
          params.quotaExceededMessage ??
            `Daily CBT session limit (${params.dailySessionLimit}) reached.`,
        );
      }
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresIso = new Date(nowMs + params.durationSeconds * 1000).toISOString();
    const session: ExamSession = {
      id: crypto.randomUUID(),
      configId: params.configId,
      studentId: params.studentId,
      subjectId: params.subjectId,
      status: ExamSessionStatus.IN_PROGRESS,
      selectionSeed: params.selectionSeed,
      durationSeconds: params.durationSeconds,
      startedAt: nowIso,
      expiresAt: expiresIso,
      submittedAt: null,
      gradedAt: null,
      totalQuestions: params.items.length,
      answeredCount: 0,
      correctCount: null,
      scorePercent: null,
      utmeScaledScore: null,
      lockVersion: 1,
      clientMode: params.clientMode,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.store.examSessions.set(session.id, session);
    this.store.examSessionItems.set(
      session.id,
      params.items.map((item) => ({ ...item })),
    );
    return session;
  }

  public async findSessionById(sessionId: string): Promise<ExamSession | null> {
    return this.store.examSessions.get(sessionId) ?? null;
  }

  public async listStudentSessions(studentId: string, limit = 20): Promise<readonly ExamSession[]> {
    return Array.from(this.store.examSessions.values())
      .filter((s) => s.studentId === studentId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  }

  public async countStudentSessionsToday(studentId: string): Promise<number> {
    const todayPrefix = new Date().toISOString().slice(0, 10);
    return Array.from(this.store.examSessions.values()).filter(
      (s) => s.studentId === studentId && s.createdAt.startsWith(todayPrefix),
    ).length;
  }

  public async listSessionItems(
    sessionId: string,
    includeSolutions: boolean,
  ): Promise<readonly ExamSessionQuestionItem[]> {
    const rawItems = this.store.examSessionItems.get(sessionId) ?? [];
    const results: ExamSessionQuestionItem[] = [];

    for (const item of rawItems.sort((a, b) => a.position - b.position)) {
      const q = this.store.phase68Store.questions.get(item.questionId);
      const qVer = this.store.phase68Store.questionVersions.get(item.questionVersionId);
      if (!q || !qVer) {
        continue;
      }
      const topic = q.topicId ? this.store.curriculumStore.topics.get(q.topicId) : undefined;
      results.push({
        id: `${sessionId}:${item.position}`,
        sessionId,
        questionId: q.id,
        questionVersionId: qVer.id,
        questionCode: q.questionCode,
        topicId: q.topicId,
        topicCode: topic?.topicCode ?? null,
        topicTitle: topic?.title ?? null,
        difficulty: q.difficulty,
        position: item.position,
        stemBlocks: qVer.stemBlocks,
        options: qVer.options,
        ...(includeSolutions
          ? {
              correctOption: qVer.correctOption,
              explanationBlocks: qVer.explanationBlocks,
            }
          : {}),
      });
    }
    return results;
  }

  public async listSessionAnswers(sessionId: string): Promise<readonly ExamAnswerRecord[]> {
    return Array.from(this.store.examAnswers.values()).filter((a) => a.sessionId === sessionId);
  }

  public async upsertAnswerIdempotent(params: {
    readonly sessionId: string;
    readonly questionId: string;
    readonly selectedOption: OptionKey | null;
    readonly isFlagged: boolean;
    readonly timeSpentSeconds: number;
    readonly idempotencyKey: string;
  }): Promise<{ readonly answer: ExamAnswerRecord; readonly answeredCount: number }> {
    const mapKey = `${params.sessionId}::${params.questionId}`;
    const existing = this.store.examAnswers.get(mapKey);

    if (existing && existing.idempotencyKey === params.idempotencyKey) {
      const answeredCount = Array.from(this.store.examAnswers.values()).filter(
        (a) => a.sessionId === params.sessionId && a.selectedOption !== null,
      ).length;
      return { answer: existing, answeredCount };
    }

    const now = new Date().toISOString();
    const record: ExamAnswerRecord = {
      id: existing?.id ?? crypto.randomUUID(),
      sessionId: params.sessionId,
      questionId: params.questionId,
      selectedOption: params.selectedOption,
      isFlagged: params.isFlagged,
      timeSpentSeconds: Math.max(existing?.timeSpentSeconds ?? 0, params.timeSpentSeconds),
      idempotencyKey: params.idempotencyKey,
      isCorrect: existing?.isCorrect ?? null,
      answeredAt: now,
      lockVersion: (existing?.lockVersion ?? 0) + 1,
    };
    this.store.examAnswers.set(mapKey, record);

    const answeredCount = Array.from(this.store.examAnswers.values()).filter(
      (a) => a.sessionId === params.sessionId && a.selectedOption !== null,
    ).length;

    const session = this.store.examSessions.get(params.sessionId);
    if (session) {
      this.store.examSessions.set(session.id, {
        ...session,
        answeredCount,
        updatedAt: now,
      });
    }

    return { answer: record, answeredCount };
  }

  public async finalizeAndGradeAtomically(params: {
    readonly sessionId: string;
    readonly expectedLockVersion: number;
    readonly targetSubmitStatus: ExamSessionStatus.SUBMITTED | ExamSessionStatus.EXPIRED;
    readonly grading: ServerGradingResult;
  }): Promise<ExamSession> {
    const existing = this.store.examSessions.get(params.sessionId);
    if (!existing) {
      throw new NotFoundError('ExamSession', params.sessionId);
    }
    if (existing.lockVersion !== params.expectedLockVersion) {
      throw new ConflictError('Exam session was already submitted or modified concurrently.');
    }

    const now = new Date().toISOString();
    for (const graded of params.grading.gradedAnswers) {
      const mapKey = `${params.sessionId}::${graded.questionId}`;
      const ans = this.store.examAnswers.get(mapKey);
      if (ans) {
        this.store.examAnswers.set(mapKey, {
          ...ans,
          isCorrect: graded.isCorrect,
        });
      }
    }

    const finalized: ExamSession = {
      ...existing,
      status: ExamSessionStatus.GRADED,
      submittedAt: existing.submittedAt ?? now,
      gradedAt: now,
      totalQuestions: params.grading.totalQuestions,
      answeredCount: params.grading.answeredCount,
      correctCount: params.grading.correctCount,
      scorePercent: params.grading.scorePercent,
      utmeScaledScore: params.grading.utmeScaledScore,
      lockVersion: existing.lockVersion + 1,
      updatedAt: now,
    };
    this.store.examSessions.set(finalized.id, finalized);
    return finalized;
  }

  public async countActiveOfflinePacks(userId: string): Promise<number> {
    let count = 0;
    for (const pack of this.store.offlinePacks.values()) {
      if (pack.userId === userId && pack.revokedAt === null) {
        count += 1;
      }
    }
    return count;
  }

  public async hasActiveOfflinePack(userId: string, subjectId: string): Promise<boolean> {
    const existing = this.store.offlinePacks.get(`${userId}::${subjectId}`);
    return Boolean(existing && existing.revokedAt === null);
  }

  public async listActiveOfflinePacks(
    userId: string,
  ): Promise<readonly OfflinePackDownloadRecord[]> {
    return Array.from(this.store.offlinePacks.values())
      .filter((p) => p.userId === userId && p.revokedAt === null)
      .sort((a, b) => b.downloadedAt.localeCompare(a.downloadedAt));
  }

  public async recordOfflinePackDownload(params: {
    readonly userId: string;
    readonly subjectId: string;
    readonly packVersion: string;
    readonly questionCount: number;
  }): Promise<OfflinePackDownloadRecord> {
    const key = `${params.userId}::${params.subjectId}`;
    const existing = this.store.offlinePacks.get(key);
    const now = new Date().toISOString();
    const record: OfflinePackDownloadRecord = {
      id: existing && existing.revokedAt === null ? existing.id : crypto.randomUUID(),
      userId: params.userId,
      subjectId: params.subjectId,
      packVersion: params.packVersion,
      questionCount: params.questionCount,
      downloadedAt: now,
      revokedAt: null,
    };
    this.store.offlinePacks.set(key, record);
    return record;
  }

  public async revokeOfflinePackDownload(userId: string, subjectId: string): Promise<boolean> {
    const key = `${userId}::${subjectId}`;
    const existing = this.store.offlinePacks.get(key);
    if (!existing || existing.revokedAt !== null) {
      return false;
    }
    this.store.offlinePacks.set(key, {
      ...existing,
      revokedAt: new Date().toISOString(),
    });
    return true;
  }
}

export class InMemoryAnalyticsRepository implements AnalyticsRepository {
  private readonly store: InMemoryPhase914Store;

  constructor(store: InMemoryPhase914Store) {
    this.store = store;
  }

  public async listObservationsBySubject(
    subjectId: string,
  ): Promise<readonly HistoricalExamObservationRow[]> {
    return this.store.historicalObservations.filter((r) => r.subjectId === subjectId);
  }

  public async findLatestDataset(subjectId: string): Promise<AnalyticsDatasetDetail | null> {
    const matching = Array.from(this.store.analyticsDatasets.values())
      .filter((d) => d.subjectId === subjectId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const latest = matching[0];
    if (!latest) {
      return null;
    }
    return {
      dataset: latest,
      topicMetrics: this.store.historicalTopicMetrics.get(latest.id) ?? [],
    };
  }

  public async findDatasetById(datasetId: string): Promise<AnalyticsDatasetDetail | null> {
    const dataset = this.store.analyticsDatasets.get(datasetId);
    if (!dataset) {
      return null;
    }
    return {
      dataset,
      topicMetrics: this.store.historicalTopicMetrics.get(dataset.id) ?? [],
    };
  }

  public async saveComputedDataset(params: {
    readonly dataset: Omit<AnalyticsDataset, 'id' | 'createdAt'>;
    readonly metrics: readonly Omit<TopicHistoricalMetric, 'id' | 'datasetId' | 'subjectId'>[];
  }): Promise<AnalyticsDatasetDetail> {
    const now = new Date().toISOString();
    const datasetId = crypto.randomUUID();
    const dataset: AnalyticsDataset = {
      ...params.dataset,
      id: datasetId,
      createdAt: now,
    };
    this.store.analyticsDatasets.set(datasetId, dataset);

    const savedMetrics: TopicHistoricalMetric[] = params.metrics.map((m) => ({
      ...m,
      id: crypto.randomUUID(),
      datasetId,
      subjectId: params.dataset.subjectId,
    }));
    this.store.historicalTopicMetrics.set(datasetId, savedMetrics);

    return { dataset, topicMetrics: savedMetrics };
  }
}

export class InMemoryPredictionRepository implements PredictionRepository {
  private readonly store: InMemoryPhase914Store;

  constructor(store: InMemoryPhase914Store) {
    this.store = store;
  }

  public async findLatestRun(subjectId: string): Promise<PredictionRunDetail | null> {
    const runs = await this.listRunsBySubject(subjectId, 1);
    const latest = runs[0];
    if (!latest) {
      return null;
    }
    return {
      run: latest,
      predictions: this.store.topicPredictions.get(latest.id) ?? [],
    };
  }

  public async listRunsBySubject(subjectId: string, limit = 10): Promise<readonly PredictionRun[]> {
    return Array.from(this.store.predictionRuns.values())
      .filter((r) => r.subjectId === subjectId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  }

  public async saveRunWithPredictions(params: {
    readonly run: Omit<PredictionRun, 'id' | 'createdAt'>;
    readonly predictions: readonly Omit<TopicPredictionItem, 'id' | 'runId'>[];
  }): Promise<PredictionRunDetail> {
    const runId = crypto.randomUUID();
    const run: PredictionRun = {
      ...params.run,
      id: runId,
      createdAt: new Date().toISOString(),
    };
    this.store.predictionRuns.set(runId, run);

    const predictions: TopicPredictionItem[] = params.predictions.map((p) => ({
      ...p,
      id: crypto.randomUUID(),
      runId,
    }));
    this.store.topicPredictions.set(runId, predictions);
    return { run, predictions };
  }
}

export class InMemoryMasteryRepository implements MasteryRepository {
  private readonly store: InMemoryPhase914Store;

  constructor(store: InMemoryPhase914Store) {
    this.store = store;
  }

  public async listStudentSubjectMastery(
    studentId: string,
    subjectId: string,
  ): Promise<readonly StudentTopicMastery[]> {
    return Array.from(this.store.studentMastery.values()).filter(
      (m) => m.studentId === studentId && m.subjectId === subjectId,
    );
  }

  public async upsertTopicMasteryIncrementally(params: {
    readonly studentId: string;
    readonly subjectId: string;
    readonly topicId: string;
    readonly deltaAttempts: number;
    readonly deltaCorrect: number;
    readonly totalTimeSecondsDelta: number;
    readonly strategyKey: MasteryStrategyKey;
    readonly computeFn: (
      attempts: number,
      correct: number,
    ) => {
      readonly rawAccuracy: number;
      readonly masteryScore: number;
      readonly confidenceLower: number;
      readonly confidenceUpper: number;
      readonly uncertaintyWidth: number;
      readonly confidenceLevel: StudentTopicMastery['confidenceLevel'];
    };
  }): Promise<StudentTopicMastery> {
    const key = `${params.studentId}::${params.topicId}`;
    const existing = this.store.studentMastery.get(key);
    const topic = this.store.curriculumStore.topics.get(params.topicId);

    const nextAttempts = (existing?.attemptsCount ?? 0) + params.deltaAttempts;
    const nextCorrect = (existing?.correctCount ?? 0) + params.deltaCorrect;
    const prevTotalTime = (existing?.avgTimeSeconds ?? 0) * (existing?.attemptsCount ?? 0);
    const nextAvgTime =
      nextAttempts > 0
        ? Math.round(((prevTotalTime + params.totalTimeSecondsDelta) / nextAttempts) * 10) / 10
        : 0;

    const computed = params.computeFn(nextAttempts, nextCorrect);
    const now = new Date().toISOString();

    const updated: StudentTopicMastery = {
      id: existing?.id ?? crypto.randomUUID(),
      studentId: params.studentId,
      subjectId: params.subjectId,
      topicId: params.topicId,
      topicCode: topic?.topicCode ?? existing?.topicCode ?? 'TOPIC',
      topicTitle: topic?.title ?? existing?.topicTitle ?? 'Syllabus Topic',
      attemptsCount: nextAttempts,
      correctCount: nextCorrect,
      avgTimeSeconds: nextAvgTime,
      rawAccuracy: computed.rawAccuracy,
      masteryScore: computed.masteryScore,
      confidenceLower: computed.confidenceLower,
      confidenceUpper: computed.confidenceUpper,
      uncertaintyWidth: computed.uncertaintyWidth,
      confidenceLevel: computed.confidenceLevel,
      scoringStrategyKey: params.strategyKey,
      lastPracticedAt: now,
      updatedAt: now,
    };

    this.store.studentMastery.set(key, updated);
    return updated;
  }
}

export class InMemoryBillingRepository implements BillingRepository {
  private readonly store: InMemoryPhase914Store;

  constructor(store: InMemoryPhase914Store) {
    this.store = store;
  }

  public async listPlans(): Promise<readonly SubscriptionPlan[]> {
    return Array.from(this.store.plans.values()).filter((p) => p.isActive);
  }

  public async findPlanByCode(code: PlanCode): Promise<SubscriptionPlan | null> {
    return this.store.plans.get(code) ?? null;
  }

  public async findActiveOrLatestSubscription(userId: string): Promise<SubscriptionRecord | null> {
    const subs = Array.from(this.store.subscriptions.values())
      .filter((s) => s.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return subs[0] ?? null;
  }

  public async listUserTransactions(
    userId: string,
    limit = 20,
  ): Promise<readonly PaymentTransactionRecord[]> {
    return Array.from(this.store.transactions.values())
      .filter((t) => t.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  }

  public async findTransactionByIdempotencyKey(
    idempotencyKey: string,
  ): Promise<PaymentTransactionRecord | null> {
    for (const tx of this.store.transactions.values()) {
      if (tx.idempotencyKey === idempotencyKey) {
        return tx;
      }
    }
    return null;
  }

  public async findTransactionByReference(
    providerReference: string,
  ): Promise<PaymentTransactionRecord | null> {
    for (const tx of this.store.transactions.values()) {
      if (tx.providerReference === providerReference) {
        return tx;
      }
    }
    return null;
  }

  public async createInitializedTransaction(params: {
    readonly userId: string;
    readonly provider: PaymentProviderKey;
    readonly idempotencyKey: string;
    readonly providerReference: string;
    readonly amountNgnKobo: number;
    readonly authorizationUrl: string;
    readonly metadata: Readonly<Record<string, unknown>>;
  }): Promise<PaymentTransactionRecord> {
    const now = new Date().toISOString();
    const record: PaymentTransactionRecord = {
      id: crypto.randomUUID(),
      subscriptionId: null,
      userId: params.userId,
      provider: params.provider,
      idempotencyKey: params.idempotencyKey,
      providerReference: params.providerReference,
      amountNgnKobo: params.amountNgnKobo,
      currency: 'NGN',
      status: 'INITIALIZED',
      authorizationUrl: params.authorizationUrl,
      metadata: params.metadata,
      createdAt: now,
      updatedAt: now,
    };
    this.store.transactions.set(record.id, record);
    return record;
  }

  public async recordWebhookEventIfNew(params: {
    readonly provider: PaymentProviderKey;
    readonly externalEventId: string;
    readonly eventType: string;
    readonly signatureVerified: boolean;
    readonly rawPayload: string;
  }): Promise<{ readonly record: WebhookEventRecord; readonly isDuplicate: boolean }> {
    const key = `${params.provider}::${params.externalEventId}`;
    const existing = this.store.webhookEvents.get(key);
    if (existing) {
      return { record: existing, isDuplicate: true };
    }
    const record: WebhookEventRecord = {
      id: crypto.randomUUID(),
      provider: params.provider,
      externalEventId: params.externalEventId,
      eventType: params.eventType,
      signatureVerified: params.signatureVerified,
      processingStatus: 'RECEIVED',
      rawPayload: params.rawPayload,
      errorMessage: null,
      receivedAt: new Date().toISOString(),
      processedAt: null,
    };
    this.store.webhookEvents.set(key, record);
    return { record, isDuplicate: false };
  }

  public async markWebhookProcessed(
    webhookId: string,
    status: WebhookEventRecord['processingStatus'],
    errorMessage: string | null = null,
  ): Promise<void> {
    for (const [k, ev] of this.store.webhookEvents.entries()) {
      if (ev.id === webhookId) {
        this.store.webhookEvents.set(k, {
          ...ev,
          processingStatus: status,
          errorMessage,
          processedAt: new Date().toISOString(),
        });
        break;
      }
    }
  }

  public async activateSubscriptionTransactionally(params: {
    readonly transactionId: string;
    readonly userId: string;
    readonly plan: SubscriptionPlan;
    readonly provider: PaymentProviderKey;
    readonly providerReference: string;
    readonly targetStatus: SubscriptionStatus;
  }): Promise<SubscriptionRecord> {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const periodEndIso = new Date(
      nowMs + params.plan.billingIntervalDays * 24 * 60 * 60 * 1000,
    ).toISOString();

    const existing = await this.findActiveOrLatestSubscription(params.userId);
    const sub: SubscriptionRecord = existing
      ? {
          ...existing,
          planId: params.plan.id,
          planCode: params.plan.code,
          status: params.targetStatus,
          provider: params.provider,
          providerSubscriptionCode: params.providerReference,
          currentPeriodStart: nowIso,
          currentPeriodEnd: periodEndIso,
          cancelAtPeriodEnd: false,
          lockVersion: existing.lockVersion + 1,
          updatedAt: nowIso,
        }
      : {
          id: crypto.randomUUID(),
          userId: params.userId,
          planId: params.plan.id,
          planCode: params.plan.code,
          status: params.targetStatus,
          provider: params.provider,
          providerSubscriptionCode: params.providerReference,
          currentPeriodStart: nowIso,
          currentPeriodEnd: periodEndIso,
          cancelAtPeriodEnd: false,
          lockVersion: 1,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
    this.store.subscriptions.set(sub.id, sub);

    const tx = this.store.transactions.get(params.transactionId);
    if (tx) {
      this.store.transactions.set(tx.id, {
        ...tx,
        subscriptionId: sub.id,
        status: 'SUCCEEDED',
        updatedAt: nowIso,
      });
    }
    return sub;
  }

  public async cancelSubscription(userId: string): Promise<SubscriptionRecord> {
    const existing = await this.findActiveOrLatestSubscription(userId);
    if (!existing) {
      throw new NotFoundError('Subscription', userId);
    }
    const updated: SubscriptionRecord = {
      ...existing,
      cancelAtPeriodEnd: true,
      status: SubscriptionStatus.CANCELLED,
      lockVersion: existing.lockVersion + 1,
      updatedAt: new Date().toISOString(),
    };
    this.store.subscriptions.set(updated.id, updated);
    return updated;
  }
}

export class InMemoryOfflineSyncRepository implements OfflineSyncRepository {
  private readonly store: InMemoryPhase914Store;

  constructor(store: InMemoryPhase914Store) {
    this.store = store;
  }

  public async findReceipt(
    userId: string,
    operationId: string,
  ): Promise<OfflineSyncReceiptRecord | null> {
    return this.store.syncReceipts.get(`${userId}::${operationId}`) ?? null;
  }

  public async saveReceipt(params: {
    readonly userId: string;
    readonly operationId: string;
    readonly operationType: string;
    readonly entityId: string;
    readonly status: SyncOperationOutcomeStatus;
    readonly serverVersion: number | null;
  }): Promise<OfflineSyncReceiptRecord> {
    const record: OfflineSyncReceiptRecord = {
      id: crypto.randomUUID(),
      userId: params.userId,
      operationId: params.operationId,
      operationType: params.operationType,
      entityId: params.entityId,
      status: params.status,
      serverVersion: params.serverVersion,
      processedAt: new Date().toISOString(),
    };
    this.store.syncReceipts.set(`${params.userId}::${params.operationId}`, record);
    return record;
  }

  public async findStudyNote(userId: string, noteKey: string): Promise<StudyNoteRecord | null> {
    return this.store.studyNotes.get(`${userId}::${noteKey}`) ?? null;
  }

  public async listStudyNotes(userId: string, limit = 100): Promise<readonly StudyNoteRecord[]> {
    return Array.from(this.store.studyNotes.values())
      .filter((n) => n.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, limit);
  }

  public async upsertStudyNote(params: {
    readonly userId: string;
    readonly noteKey: string;
    readonly subjectId: string | null;
    readonly topicId: string | null;
    readonly title: string;
    readonly content: string;
  }): Promise<StudyNoteRecord> {
    const key = `${params.userId}::${params.noteKey}`;
    const existing = this.store.studyNotes.get(key);
    const now = new Date().toISOString();
    const record: StudyNoteRecord = {
      id: existing?.id ?? crypto.randomUUID(),
      userId: params.userId,
      noteKey: params.noteKey,
      subjectId: params.subjectId,
      topicId: params.topicId,
      title: params.title,
      content: params.content,
      lockVersion: (existing?.lockVersion ?? 0) + 1,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.store.studyNotes.set(key, record);
    return record;
  }
}
