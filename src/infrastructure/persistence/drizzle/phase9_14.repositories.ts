import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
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
import type { AppDatabase as DrizzleDb } from '../../../db/index.ts';
import {
  analyticsDatasets,
  examAnswers,
  examConfigs,
  examSessionItems,
  examSessions,
  historicalTopicMetrics,
  offlinePackDownloads,
  offlineSyncReceipts,
  paymentTransactions,
  paymentWebhookEvents,
  predictionRuns,
  questions,
  questionVersions,
  studyNotes,
  studentTopicMastery,
  subjects,
  subscriptionPlans,
  subscriptions,
  syllabusTopics,
  topicPredictions,
  users,
} from '../../../db/schema.ts';
import type {
  AnalyticsDataset,
  AnalyticsDatasetDetail,
  HistoricalExamObservationRow,
  TopicHistoricalMetric,
  YearlyTopicObservation,
} from '../../../domain/analytics/entities.ts';
import type {
  PaymentProviderKey,
  PaymentTransactionRecord,
  PlanCode,
  SubscriptionPlan,
  SubscriptionRecord,
  WebhookEventRecord,
} from '../../../domain/billing/entities.ts';
import { SubscriptionStatus } from '../../../domain/billing/state-machine.ts';
import type {
  ExamAnswerRecord,
  ExamConfig,
  ExamMode,
  ExamSession,
  ExamSessionQuestionItem,
  ServerGradingResult,
} from '../../../domain/cbt/entities.ts';
import type { ExamSessionStatus } from '../../../domain/cbt/state-machine.ts';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
} from '../../../domain/errors/app-error.ts';
import type { StudentTopicMastery } from '../../../domain/mastery/entities.ts';
import type { MasteryStrategyKey } from '../../../domain/mastery/strategies.ts';
import type {
  BacktestMetrics,
  PredictionRun,
  PredictionRunDetail,
  TopicPredictionItem,
} from '../../../domain/predictions/entities.ts';
import type { OptionKey, QuestionDifficulty } from '../../../domain/questions/entities.ts';
import type { SyncOperationOutcomeStatus } from '../../../domain/sync/conflict.ts';

function mapExamConfigRow(row: {
  cfg: typeof examConfigs.$inferSelect;
  subjectCode: string;
}): ExamConfig {
  return {
    id: row.cfg.id,
    slug: row.cfg.slug,
    title: row.cfg.title,
    subjectId: row.cfg.subjectId,
    subjectCode: row.subjectCode,
    mode: row.cfg.mode as ExamMode,
    durationSeconds: row.cfg.durationSeconds,
    questionCount: row.cfg.questionCount,
    passMarkPercent: row.cfg.passMarkPercent,
    topicFilterIds: row.cfg.topicFilterIds,
    difficultyMix: null,
    isDeterministicSeeded: row.cfg.isDeterministicSeeded,
    isActive: row.cfg.isActive,
    createdAt: row.cfg.createdAt.toISOString(),
    updatedAt: row.cfg.updatedAt.toISOString(),
  };
}

export class DrizzleCbtRepository implements CbtRepository {
  private readonly db: DrizzleDb;

  constructor(db: DrizzleDb) {
    this.db = db;
  }

  public async listConfigs(
    subjectId?: string,
    includeInactive = false,
  ): Promise<readonly ExamConfig[]> {
    const conditions = [];
    if (!includeInactive) {
      conditions.push(eq(examConfigs.isActive, true));
    }
    if (subjectId) {
      conditions.push(eq(examConfigs.subjectId, subjectId));
    }

    const baseQuery = this.db
      .select({
        cfg: examConfigs,
        subjectCode: subjects.code,
      })
      .from(examConfigs)
      .innerJoin(subjects, eq(examConfigs.subjectId, subjects.id));

    const rows =
      conditions.length > 0 ? await baseQuery.where(and(...conditions)) : await baseQuery;

    return rows.map(mapExamConfigRow);
  }

  public async findConfigById(configId: string): Promise<ExamConfig | null> {
    const [row] = await this.db
      .select({ cfg: examConfigs, subjectCode: subjects.code })
      .from(examConfigs)
      .innerJoin(subjects, eq(examConfigs.subjectId, subjects.id))
      .where(eq(examConfigs.id, configId))
      .limit(1);
    return row ? mapExamConfigRow(row) : null;
  }

  public async findConfigBySlug(slug: string): Promise<ExamConfig | null> {
    const [row] = await this.db
      .select({ cfg: examConfigs, subjectCode: subjects.code })
      .from(examConfigs)
      .innerJoin(subjects, eq(examConfigs.subjectId, subjects.id))
      .where(eq(examConfigs.slug, slug))
      .limit(1);
    return row ? mapExamConfigRow(row) : null;
  }

  public async createConfig(input: CreateExamConfigInput): Promise<ExamConfig> {
    const [inserted] = await this.db
      .insert(examConfigs)
      .values({
        slug: input.slug,
        title: input.title,
        subjectId: input.subjectId,
        mode: input.mode,
        durationSeconds: input.durationSeconds,
        questionCount: input.questionCount,
        passMarkPercent: input.passMarkPercent,
        topicFilterIds: [...input.topicFilterIds],
        isDeterministicSeeded: input.isDeterministicSeeded,
        isActive: input.isActive,
      })
      .returning();

    const loaded = inserted ? await this.findConfigById(inserted.id) : null;
    if (!loaded) {
      throw new ConflictError(`Failed to load newly created ExamConfig '${input.slug}'.`);
    }
    return loaded;
  }

  public async updateConfig(
    configId: string,
    input: UpdateExamConfigInput,
  ): Promise<ExamConfig | null> {
    const [updated] = await this.db
      .update(examConfigs)
      .set({
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.mode !== undefined ? { mode: input.mode } : {}),
        ...(input.durationSeconds !== undefined ? { durationSeconds: input.durationSeconds } : {}),
        ...(input.questionCount !== undefined ? { questionCount: input.questionCount } : {}),
        ...(input.passMarkPercent !== undefined ? { passMarkPercent: input.passMarkPercent } : {}),
        ...(input.topicFilterIds !== undefined
          ? { topicFilterIds: [...input.topicFilterIds] }
          : {}),
        ...(input.isDeterministicSeeded !== undefined
          ? { isDeterministicSeeded: input.isDeterministicSeeded }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        updatedAt: new Date(),
      })
      .where(eq(examConfigs.id, configId))
      .returning();

    if (!updated) {
      return null;
    }
    return this.findConfigById(updated.id);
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
    return this.db.transaction(async (tx) => {
      if (params.dailySessionLimit !== undefined) {
        // Lock the student's user row to serialize concurrent session-start quota checks atomically.
        await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, params.studentId))
          .for('update');

        const startOfDay = new Date();
        startOfDay.setUTCHours(0, 0, 0, 0);
        const [cntRes] = await tx
          .select({ cnt: sql<number>`count(*)::int` })
          .from(examSessions)
          .where(
            and(
              eq(examSessions.studentId, params.studentId),
              gte(examSessions.createdAt, startOfDay),
            ),
          );
        const todayCount = cntRes?.cnt ?? 0;
        if (todayCount >= params.dailySessionLimit) {
          throw new AuthorizationError(
            params.quotaExceededMessage ??
              `Daily CBT session limit (${params.dailySessionLimit}) reached.`,
          );
        }
      }

      const now = new Date();
      const expiresAt = new Date(now.getTime() + params.durationSeconds * 1000);
      const [inserted] = await tx
        .insert(examSessions)
        .values({
          configId: params.configId,
          studentId: params.studentId,
          subjectId: params.subjectId,
          status: 'IN_PROGRESS',
          selectionSeed: params.selectionSeed,
          durationSeconds: params.durationSeconds,
          startedAt: now,
          expiresAt,
          totalQuestions: params.items.length,
          answeredCount: 0,
          lockVersion: 1,
          clientMode: params.clientMode,
        })
        .returning();

      if (params.items.length > 0 && inserted) {
        await tx.insert(examSessionItems).values(
          params.items.map((item) => ({
            sessionId: inserted.id,
            questionId: item.questionId,
            questionVersionId: item.questionVersionId,
            position: item.position,
          })),
        );
      }
      return mapSessionRow(inserted!);
    });
  }

  public async findSessionById(sessionId: string): Promise<ExamSession | null> {
    const [row] = await this.db
      .select()
      .from(examSessions)
      .where(eq(examSessions.id, sessionId))
      .limit(1);
    return row ? mapSessionRow(row) : null;
  }

  public async listStudentSessions(studentId: string, limit = 20): Promise<readonly ExamSession[]> {
    const rows = await this.db
      .select()
      .from(examSessions)
      .where(eq(examSessions.studentId, studentId))
      .orderBy(desc(examSessions.createdAt))
      .limit(limit);
    return rows.map(mapSessionRow);
  }

  public async countStudentSessionsToday(studentId: string): Promise<number> {
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const [res] = await this.db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(examSessions)
      .where(and(eq(examSessions.studentId, studentId), gte(examSessions.createdAt, startOfDay)));
    return res?.cnt ?? 0;
  }

  public async listSessionItems(
    sessionId: string,
    includeSolutions: boolean,
  ): Promise<readonly ExamSessionQuestionItem[]> {
    const rows = await this.db
      .select({
        item: examSessionItems,
        q: questions,
        ver: questionVersions,
        topicCode: syllabusTopics.topicCode,
        topicTitle: syllabusTopics.title,
      })
      .from(examSessionItems)
      .innerJoin(questions, eq(examSessionItems.questionId, questions.id))
      .innerJoin(questionVersions, eq(examSessionItems.questionVersionId, questionVersions.id))
      .leftJoin(syllabusTopics, eq(questions.topicId, syllabusTopics.id))
      .where(eq(examSessionItems.sessionId, sessionId))
      .orderBy(examSessionItems.position);

    return rows.map((r) => ({
      id: r.item.id,
      sessionId: r.item.sessionId,
      questionId: r.q.id,
      questionVersionId: r.ver.id,
      questionCode: r.q.questionCode,
      topicId: r.q.topicId,
      topicCode: r.topicCode ?? null,
      topicTitle: r.topicTitle ?? null,
      difficulty: r.q.difficulty as QuestionDifficulty,
      position: r.item.position,
      stemBlocks: r.ver.stemBlocks,
      options: r.ver.options,
      ...(includeSolutions
        ? {
            correctOption: r.ver.correctOption,
            explanationBlocks: r.ver.explanationBlocks,
          }
        : {}),
    }));
  }

  public async listSessionAnswers(sessionId: string): Promise<readonly ExamAnswerRecord[]> {
    const rows = await this.db
      .select()
      .from(examAnswers)
      .where(eq(examAnswers.sessionId, sessionId));
    return rows.map(mapAnswerRow);
  }

  public async upsertAnswerIdempotent(params: {
    readonly sessionId: string;
    readonly questionId: string;
    readonly selectedOption: OptionKey | null;
    readonly isFlagged: boolean;
    readonly timeSpentSeconds: number;
    readonly idempotencyKey: string;
  }): Promise<{ readonly answer: ExamAnswerRecord; readonly answeredCount: number }> {
    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(examAnswers)
        .where(
          and(
            eq(examAnswers.sessionId, params.sessionId),
            eq(examAnswers.questionId, params.questionId),
          ),
        )
        .limit(1);

      let saved;
      if (existing && existing.idempotencyKey === params.idempotencyKey) {
        saved = existing;
      } else if (existing) {
        const [updated] = await tx
          .update(examAnswers)
          .set({
            selectedOption: params.selectedOption,
            isFlagged: params.isFlagged,
            timeSpentSeconds: Math.max(existing.timeSpentSeconds, params.timeSpentSeconds),
            idempotencyKey: params.idempotencyKey,
            answeredAt: new Date(),
            lockVersion: existing.lockVersion + 1,
          })
          .where(eq(examAnswers.id, existing.id))
          .returning();
        saved = updated!;
      } else {
        const [inserted] = await tx
          .insert(examAnswers)
          .values({
            sessionId: params.sessionId,
            questionId: params.questionId,
            selectedOption: params.selectedOption,
            isFlagged: params.isFlagged,
            timeSpentSeconds: params.timeSpentSeconds,
            idempotencyKey: params.idempotencyKey,
          })
          .returning();
        saved = inserted!;
      }

      const [cntRes] = await tx
        .select({ cnt: sql<number>`count(*)::int` })
        .from(examAnswers)
        .where(
          and(
            eq(examAnswers.sessionId, params.sessionId),
            sql`${examAnswers.selectedOption} IS NOT NULL`,
          ),
        );
      const answeredCount = cntRes?.cnt ?? 0;
      await tx
        .update(examSessions)
        .set({ answeredCount, updatedAt: new Date() })
        .where(eq(examSessions.id, params.sessionId));

      return { answer: mapAnswerRow(saved), answeredCount };
    });
  }

  public async finalizeAndGradeAtomically(params: {
    readonly sessionId: string;
    readonly expectedLockVersion: number;
    readonly targetSubmitStatus: ExamSessionStatus.SUBMITTED | ExamSessionStatus.EXPIRED;
    readonly grading: ServerGradingResult;
  }): Promise<ExamSession> {
    return this.db.transaction(async (tx) => {
      const now = new Date();
      const [updated] = await tx
        .update(examSessions)
        .set({
          status: 'GRADED',
          submittedAt: now,
          gradedAt: now,
          totalQuestions: params.grading.totalQuestions,
          answeredCount: params.grading.answeredCount,
          correctCount: params.grading.correctCount,
          scorePercent: params.grading.scorePercent,
          utmeScaledScore: params.grading.utmeScaledScore,
          lockVersion: params.expectedLockVersion + 1,
          updatedAt: now,
        })
        .where(
          and(
            eq(examSessions.id, params.sessionId),
            eq(examSessions.lockVersion, params.expectedLockVersion),
          ),
        )
        .returning();

      if (!updated) {
        throw new ConflictError('Exam session was already submitted or modified concurrently.');
      }

      for (const graded of params.grading.gradedAnswers) {
        await tx
          .update(examAnswers)
          .set({ isCorrect: graded.isCorrect })
          .where(
            and(
              eq(examAnswers.sessionId, params.sessionId),
              eq(examAnswers.questionId, graded.questionId),
            ),
          );
      }

      return mapSessionRow(updated);
    });
  }

  public async countActiveOfflinePacks(userId: string): Promise<number> {
    const [res] = await this.db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(offlinePackDownloads)
      .where(
        and(
          eq(offlinePackDownloads.userId, userId),
          sql`${offlinePackDownloads.revokedAt} IS NULL`,
        ),
      );
    return res?.cnt ?? 0;
  }

  public async hasActiveOfflinePack(userId: string, subjectId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: offlinePackDownloads.id })
      .from(offlinePackDownloads)
      .where(
        and(
          eq(offlinePackDownloads.userId, userId),
          eq(offlinePackDownloads.subjectId, subjectId),
          sql`${offlinePackDownloads.revokedAt} IS NULL`,
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  public async listActiveOfflinePacks(
    userId: string,
  ): Promise<readonly OfflinePackDownloadRecord[]> {
    const rows = await this.db
      .select()
      .from(offlinePackDownloads)
      .where(
        and(
          eq(offlinePackDownloads.userId, userId),
          sql`${offlinePackDownloads.revokedAt} IS NULL`,
        ),
      )
      .orderBy(desc(offlinePackDownloads.downloadedAt));
    return rows.map(mapOfflinePackRow);
  }

  public async recordOfflinePackDownload(params: {
    readonly userId: string;
    readonly subjectId: string;
    readonly packVersion: string;
    readonly questionCount: number;
  }): Promise<OfflinePackDownloadRecord> {
    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(offlinePackDownloads)
        .where(
          and(
            eq(offlinePackDownloads.userId, params.userId),
            eq(offlinePackDownloads.subjectId, params.subjectId),
            sql`${offlinePackDownloads.revokedAt} IS NULL`,
          ),
        )
        .limit(1);

      if (existing) {
        const [updated] = await tx
          .update(offlinePackDownloads)
          .set({
            packVersion: params.packVersion,
            questionCount: params.questionCount,
            downloadedAt: new Date(),
          })
          .where(eq(offlinePackDownloads.id, existing.id))
          .returning();
        return mapOfflinePackRow(updated!);
      }

      const [inserted] = await tx
        .insert(offlinePackDownloads)
        .values({
          userId: params.userId,
          subjectId: params.subjectId,
          packVersion: params.packVersion,
          questionCount: params.questionCount,
        })
        .returning();
      return mapOfflinePackRow(inserted!);
    });
  }

  public async revokeOfflinePackDownload(userId: string, subjectId: string): Promise<boolean> {
    const updated = await this.db
      .update(offlinePackDownloads)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(offlinePackDownloads.userId, userId),
          eq(offlinePackDownloads.subjectId, subjectId),
          sql`${offlinePackDownloads.revokedAt} IS NULL`,
        ),
      )
      .returning({ id: offlinePackDownloads.id });
    return updated.length > 0;
  }
}

export class DrizzleAnalyticsRepository implements AnalyticsRepository {
  private readonly db: DrizzleDb;

  constructor(db: DrizzleDb) {
    this.db = db;
  }

  /**
   * SQL group-by aggregation near the database over published question history.
   */
  public async listObservationsBySubject(
    subjectId: string,
  ): Promise<readonly HistoricalExamObservationRow[]> {
    const rows = await this.db
      .select({
        subjectId: questions.subjectId,
        topicId: syllabusTopics.id,
        topicCode: syllabusTopics.topicCode,
        topicTitle: syllabusTopics.title,
        examYear: questions.examYear,
        difficulty: questions.difficulty,
        questionCount: sql<number>`count(*)::int`,
      })
      .from(questions)
      .innerJoin(syllabusTopics, eq(questions.topicId, syllabusTopics.id))
      .where(and(eq(questions.subjectId, subjectId), eq(questions.isActive, true)))
      .groupBy(
        questions.subjectId,
        syllabusTopics.id,
        syllabusTopics.topicCode,
        syllabusTopics.title,
        questions.examYear,
        questions.difficulty,
      );

    return rows.map((r) => ({
      subjectId: r.subjectId,
      topicId: r.topicId,
      topicCode: r.topicCode,
      topicTitle: r.topicTitle,
      examYear: r.examYear,
      difficulty: r.difficulty as 'easy' | 'medium' | 'hard',
      questionCount: r.questionCount,
    }));
  }

  public async findLatestDataset(subjectId: string): Promise<AnalyticsDatasetDetail | null> {
    const [row] = await this.db
      .select({ ds: analyticsDatasets, code: subjects.code, name: subjects.name })
      .from(analyticsDatasets)
      .innerJoin(subjects, eq(analyticsDatasets.subjectId, subjects.id))
      .where(eq(analyticsDatasets.subjectId, subjectId))
      .orderBy(desc(analyticsDatasets.createdAt))
      .limit(1);

    if (!row) {
      return null;
    }
    return this.hydrateDataset(row.ds, row.code, row.name);
  }

  public async findDatasetById(datasetId: string): Promise<AnalyticsDatasetDetail | null> {
    const [row] = await this.db
      .select({ ds: analyticsDatasets, code: subjects.code, name: subjects.name })
      .from(analyticsDatasets)
      .innerJoin(subjects, eq(analyticsDatasets.subjectId, subjects.id))
      .where(eq(analyticsDatasets.id, datasetId))
      .limit(1);
    if (!row) {
      return null;
    }
    return this.hydrateDataset(row.ds, row.code, row.name);
  }

  public async saveComputedDataset(params: {
    readonly dataset: Omit<AnalyticsDataset, 'id' | 'createdAt'>;
    readonly metrics: readonly Omit<TopicHistoricalMetric, 'id' | 'datasetId' | 'subjectId'>[];
  }): Promise<AnalyticsDatasetDetail> {
    const dsId = await this.db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(analyticsDatasets)
        .values({
          datasetVersion: params.dataset.datasetVersion,
          calculationVersion: params.dataset.calculationVersion,
          subjectId: params.dataset.subjectId,
          minYear: params.dataset.minYear,
          maxYear: params.dataset.maxYear,
          missingYears: [...params.dataset.missingYears],
          totalObservedQuestions: params.dataset.totalObservedQuestions,
          sourceChecksum: params.dataset.sourceChecksum,
          pipelineEngine: params.dataset.pipelineEngine,
          createdBy: params.dataset.createdBy,
        })
        .returning();

      if (inserted && params.metrics.length > 0) {
        await tx.insert(historicalTopicMetrics).values(
          params.metrics.map((m) => ({
            datasetId: inserted.id,
            subjectId: params.dataset.subjectId,
            topicId: m.topicId,
            observedYearsCount: m.observedYearsCount,
            missingYearsCount: m.missingYearsCount,
            totalQuestionCount: m.totalQuestionCount,
            meanQuestionsPerObservedYear: m.meanQuestionsPerObservedYear,
            stdDevQuestions: m.stdDevQuestions,
            shareOfTotalPercent: m.shareOfTotalPercent,
            linearTrendSlope: m.linearTrendSlope,
            easySharePercent: m.easySharePercent,
            mediumSharePercent: m.mediumSharePercent,
            hardSharePercent: m.hardSharePercent,
            lastAppearedYear: m.lastAppearedYear,
            yearlySeries: [...m.yearlySeries],
          })),
        );
      }
      return inserted!.id;
    });

    const detail = await this.findDatasetById(dsId);
    return detail!;
  }

  private async hydrateDataset(
    ds: typeof analyticsDatasets.$inferSelect,
    subjectCode: string,
    subjectName: string,
  ): Promise<AnalyticsDatasetDetail> {
    const metricRows = await this.db
      .select({
        m: historicalTopicMetrics,
        topicCode: syllabusTopics.topicCode,
        topicTitle: syllabusTopics.title,
      })
      .from(historicalTopicMetrics)
      .innerJoin(syllabusTopics, eq(historicalTopicMetrics.topicId, syllabusTopics.id))
      .where(eq(historicalTopicMetrics.datasetId, ds.id));

    return {
      dataset: {
        id: ds.id,
        datasetVersion: ds.datasetVersion,
        calculationVersion: ds.calculationVersion,
        subjectId: ds.subjectId,
        subjectCode,
        subjectName,
        minYear: ds.minYear,
        maxYear: ds.maxYear,
        missingYears: ds.missingYears,
        totalObservedQuestions: ds.totalObservedQuestions,
        sourceChecksum: ds.sourceChecksum,
        pipelineEngine: ds.pipelineEngine as 'python_pandas' | 'sql_ts_fallback',
        createdBy: ds.createdBy,
        createdAt: ds.createdAt.toISOString(),
      },
      topicMetrics: metricRows.map((r) => ({
        id: r.m.id,
        datasetId: r.m.datasetId,
        subjectId: r.m.subjectId,
        topicId: r.m.topicId,
        topicCode: r.topicCode,
        topicTitle: r.topicTitle,
        observedYearsCount: r.m.observedYearsCount,
        missingYearsCount: r.m.missingYearsCount,
        totalQuestionCount: r.m.totalQuestionCount,
        meanQuestionsPerObservedYear: r.m.meanQuestionsPerObservedYear,
        stdDevQuestions: r.m.stdDevQuestions,
        shareOfTotalPercent: r.m.shareOfTotalPercent,
        linearTrendSlope: r.m.linearTrendSlope,
        easySharePercent: r.m.easySharePercent,
        mediumSharePercent: r.m.mediumSharePercent,
        hardSharePercent: r.m.hardSharePercent,
        lastAppearedYear: r.m.lastAppearedYear,
        yearlySeries: r.m.yearlySeries as YearlyTopicObservation[],
      })),
    };
  }
}

export class DrizzlePredictionRepository implements PredictionRepository {
  private readonly db: DrizzleDb;

  constructor(db: DrizzleDb) {
    this.db = db;
  }

  public async findLatestRun(subjectId: string): Promise<PredictionRunDetail | null> {
    const runs = await this.listRunsBySubject(subjectId, 1);
    const latest = runs[0];
    if (!latest) {
      return null;
    }
    const predRows = await this.db
      .select({
        p: topicPredictions,
        topicCode: syllabusTopics.topicCode,
        topicTitle: syllabusTopics.title,
      })
      .from(topicPredictions)
      .innerJoin(syllabusTopics, eq(topicPredictions.topicId, syllabusTopics.id))
      .where(eq(topicPredictions.runId, latest.id))
      .orderBy(topicPredictions.rankPosition);

    return {
      run: latest,
      predictions: predRows.map((r) => ({
        id: r.p.id,
        runId: r.p.runId,
        topicId: r.p.topicId,
        topicCode: r.topicCode,
        topicTitle: r.topicTitle,
        rawScore: r.p.rawScore,
        calibratedProbability: r.p.calibratedProbability,
        expectedQuestionSharePercent: r.p.expectedQuestionSharePercent,
        rankPosition: r.p.rankPosition,
        evidence: r.p.evidence as TopicPredictionItem['evidence'],
      })),
    };
  }

  public async listRunsBySubject(subjectId: string, limit = 10): Promise<readonly PredictionRun[]> {
    const rows = await this.db
      .select({
        run: predictionRuns,
        subjectCode: subjects.code,
        datasetVersion: analyticsDatasets.datasetVersion,
      })
      .from(predictionRuns)
      .innerJoin(subjects, eq(predictionRuns.subjectId, subjects.id))
      .innerJoin(analyticsDatasets, eq(predictionRuns.datasetId, analyticsDatasets.id))
      .where(eq(predictionRuns.subjectId, subjectId))
      .orderBy(desc(predictionRuns.createdAt))
      .limit(limit);

    return rows.map((r) => ({
      id: r.run.id,
      subjectId: r.run.subjectId,
      subjectCode: r.subjectCode,
      datasetId: r.run.datasetId,
      datasetVersion: r.datasetVersion,
      targetExamYear: r.run.targetExamYear,
      strategyKey: r.run.strategyKey as PredictionRun['strategyKey'],
      modelVersion: r.run.modelVersion,
      randomSeed: r.run.randomSeed,
      backtestMetrics: r.run.backtestMetrics as unknown as BacktestMetrics,
      createdBy: r.run.createdBy,
      createdAt: r.run.createdAt.toISOString(),
    }));
  }

  public async saveRunWithPredictions(params: {
    readonly run: Omit<PredictionRun, 'id' | 'createdAt'>;
    readonly predictions: readonly Omit<TopicPredictionItem, 'id' | 'runId'>[];
  }): Promise<PredictionRunDetail> {
    const runId = await this.db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(predictionRuns)
        .values({
          subjectId: params.run.subjectId,
          datasetId: params.run.datasetId,
          targetExamYear: params.run.targetExamYear,
          strategyKey: params.run.strategyKey,
          modelVersion: params.run.modelVersion,
          randomSeed: params.run.randomSeed,
          backtestMetrics: params.run.backtestMetrics as unknown as Record<string, unknown>,
          createdBy: params.run.createdBy,
        })
        .returning();

      if (inserted && params.predictions.length > 0) {
        await tx.insert(topicPredictions).values(
          params.predictions.map((p) => ({
            runId: inserted.id,
            topicId: p.topicId,
            rawScore: p.rawScore,
            calibratedProbability: p.calibratedProbability,
            expectedQuestionSharePercent: p.expectedQuestionSharePercent,
            rankPosition: p.rankPosition,
            evidence: p.evidence as unknown as Record<string, unknown>,
          })),
        );
      }
      return inserted!.id;
    });

    const latest = await this.findLatestRun(params.run.subjectId);
    if (!latest || latest.run.id !== runId) {
      throw new NotFoundError('PredictionRun', runId);
    }
    return latest;
  }
}

export class DrizzleMasteryRepository implements MasteryRepository {
  private readonly db: DrizzleDb;

  constructor(db: DrizzleDb) {
    this.db = db;
  }

  public async listStudentSubjectMastery(
    studentId: string,
    subjectId: string,
  ): Promise<readonly StudentTopicMastery[]> {
    const rows = await this.db
      .select({
        m: studentTopicMastery,
        topicCode: syllabusTopics.topicCode,
        topicTitle: syllabusTopics.title,
      })
      .from(studentTopicMastery)
      .innerJoin(syllabusTopics, eq(studentTopicMastery.topicId, syllabusTopics.id))
      .where(
        and(
          eq(studentTopicMastery.studentId, studentId),
          eq(studentTopicMastery.subjectId, subjectId),
        ),
      );

    return rows.map((r) => ({
      id: r.m.id,
      studentId: r.m.studentId,
      subjectId: r.m.subjectId,
      topicId: r.m.topicId,
      topicCode: r.topicCode,
      topicTitle: r.topicTitle,
      attemptsCount: r.m.attemptsCount,
      correctCount: r.m.correctCount,
      avgTimeSeconds: r.m.avgTimeSeconds,
      rawAccuracy: r.m.rawAccuracy,
      masteryScore: r.m.masteryScore,
      confidenceLower: r.m.confidenceLower,
      confidenceUpper: r.m.confidenceUpper,
      uncertaintyWidth: r.m.uncertaintyWidth,
      confidenceLevel: r.m.confidenceLevel as StudentTopicMastery['confidenceLevel'],
      scoringStrategyKey: r.m.scoringStrategyKey as MasteryStrategyKey,
      lastPracticedAt: r.m.lastPracticedAt?.toISOString() ?? null,
      updatedAt: r.m.updatedAt.toISOString(),
    }));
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
    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(studentTopicMastery)
        .where(
          and(
            eq(studentTopicMastery.studentId, params.studentId),
            eq(studentTopicMastery.topicId, params.topicId),
          ),
        )
        .limit(1);

      const nextAttempts = (existing?.attemptsCount ?? 0) + params.deltaAttempts;
      const nextCorrect = (existing?.correctCount ?? 0) + params.deltaCorrect;
      const prevTime = (existing?.avgTimeSeconds ?? 0) * (existing?.attemptsCount ?? 0);
      const nextAvgTime =
        nextAttempts > 0
          ? Math.round(((prevTime + params.totalTimeSecondsDelta) / nextAttempts) * 10) / 10
          : 0;
      const computed = params.computeFn(nextAttempts, nextCorrect);
      const now = new Date();

      let saved;
      if (existing) {
        const [updated] = await tx
          .update(studentTopicMastery)
          .set({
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
          })
          .where(eq(studentTopicMastery.id, existing.id))
          .returning();
        saved = updated!;
      } else {
        const [inserted] = await tx
          .insert(studentTopicMastery)
          .values({
            studentId: params.studentId,
            subjectId: params.subjectId,
            topicId: params.topicId,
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
          })
          .returning();
        saved = inserted!;
      }

      const [topic] = await tx
        .select({ topicCode: syllabusTopics.topicCode, title: syllabusTopics.title })
        .from(syllabusTopics)
        .where(eq(syllabusTopics.id, params.topicId))
        .limit(1);

      return {
        id: saved.id,
        studentId: saved.studentId,
        subjectId: saved.subjectId,
        topicId: saved.topicId,
        topicCode: topic?.topicCode ?? 'TOPIC',
        topicTitle: topic?.title ?? 'Syllabus Topic',
        attemptsCount: saved.attemptsCount,
        correctCount: saved.correctCount,
        avgTimeSeconds: saved.avgTimeSeconds,
        rawAccuracy: saved.rawAccuracy,
        masteryScore: saved.masteryScore,
        confidenceLower: saved.confidenceLower,
        confidenceUpper: saved.confidenceUpper,
        uncertaintyWidth: saved.uncertaintyWidth,
        confidenceLevel: saved.confidenceLevel as StudentTopicMastery['confidenceLevel'],
        scoringStrategyKey: saved.scoringStrategyKey as MasteryStrategyKey,
        lastPracticedAt: saved.lastPracticedAt?.toISOString() ?? null,
        updatedAt: saved.updatedAt.toISOString(),
      };
    });
  }
}

export class DrizzleBillingRepository implements BillingRepository {
  private readonly db: DrizzleDb;

  constructor(db: DrizzleDb) {
    this.db = db;
  }

  public async listPlans(): Promise<readonly SubscriptionPlan[]> {
    const rows = await this.db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.isActive, true));
    return rows.map((p) => ({
      ...p,
      code: p.code as PlanCode,
    }));
  }

  public async findPlanByCode(code: PlanCode): Promise<SubscriptionPlan | null> {
    const [row] = await this.db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.code, code))
      .limit(1);
    return row ? { ...row, code: row.code as PlanCode } : null;
  }

  public async findActiveOrLatestSubscription(userId: string): Promise<SubscriptionRecord | null> {
    const [row] = await this.db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.userId, userId))
      .orderBy(desc(subscriptions.updatedAt))
      .limit(1);
    return row ? mapSubRow(row) : null;
  }

  public async listUserTransactions(
    userId: string,
    limit = 20,
  ): Promise<readonly PaymentTransactionRecord[]> {
    const rows = await this.db
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.userId, userId))
      .orderBy(desc(paymentTransactions.createdAt))
      .limit(limit);
    return rows.map(mapTxRow);
  }

  public async findTransactionByIdempotencyKey(
    idempotencyKey: string,
  ): Promise<PaymentTransactionRecord | null> {
    const [row] = await this.db
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.idempotencyKey, idempotencyKey))
      .limit(1);
    return row ? mapTxRow(row) : null;
  }

  public async findTransactionByReference(
    providerReference: string,
  ): Promise<PaymentTransactionRecord | null> {
    const [row] = await this.db
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.providerReference, providerReference))
      .limit(1);
    return row ? mapTxRow(row) : null;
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
    const [inserted] = await this.db
      .insert(paymentTransactions)
      .values({
        userId: params.userId,
        provider: params.provider,
        idempotencyKey: params.idempotencyKey,
        providerReference: params.providerReference,
        amountNgnKobo: params.amountNgnKobo,
        currency: 'NGN',
        status: 'INITIALIZED',
        authorizationUrl: params.authorizationUrl,
        metadata: { ...params.metadata },
      })
      .returning();
    return mapTxRow(inserted!);
  }

  public async recordWebhookEventIfNew(params: {
    readonly provider: PaymentProviderKey;
    readonly externalEventId: string;
    readonly eventType: string;
    readonly signatureVerified: boolean;
    readonly rawPayload: string;
  }): Promise<{ readonly record: WebhookEventRecord; readonly isDuplicate: boolean }> {
    const [inserted] = await this.db
      .insert(paymentWebhookEvents)
      .values({
        provider: params.provider,
        externalEventId: params.externalEventId,
        eventType: params.eventType,
        signatureVerified: params.signatureVerified,
        processingStatus: 'RECEIVED',
        rawPayload: params.rawPayload,
      })
      .onConflictDoNothing()
      .returning();

    if (inserted) {
      return { record: mapWebhookRow(inserted), isDuplicate: false };
    }

    const [existing] = await this.db
      .select()
      .from(paymentWebhookEvents)
      .where(
        and(
          eq(paymentWebhookEvents.provider, params.provider),
          eq(paymentWebhookEvents.externalEventId, params.externalEventId),
        ),
      )
      .limit(1);

    return { record: mapWebhookRow(existing!), isDuplicate: true };
  }

  public async markWebhookProcessed(
    webhookId: string,
    status: WebhookEventRecord['processingStatus'],
    errorMessage: string | null = null,
  ): Promise<void> {
    await this.db
      .update(paymentWebhookEvents)
      .set({
        processingStatus: status,
        errorMessage,
        processedAt: new Date(),
      })
      .where(eq(paymentWebhookEvents.id, webhookId));
  }

  public async activateSubscriptionTransactionally(params: {
    readonly transactionId: string;
    readonly userId: string;
    readonly plan: SubscriptionPlan;
    readonly provider: PaymentProviderKey;
    readonly providerReference: string;
    readonly targetStatus: SubscriptionStatus;
  }): Promise<SubscriptionRecord> {
    return this.db.transaction(async (tx) => {
      const now = new Date();
      const periodEnd = new Date(
        now.getTime() + params.plan.billingIntervalDays * 24 * 60 * 60 * 1000,
      );

      const [existing] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.userId, params.userId))
        .orderBy(desc(subscriptions.updatedAt))
        .limit(1);

      let subRow;
      if (existing) {
        const [updated] = await tx
          .update(subscriptions)
          .set({
            planId: params.plan.id,
            planCode: params.plan.code,
            status: params.targetStatus,
            provider: params.provider,
            providerSubscriptionCode: params.providerReference,
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
            cancelAtPeriodEnd: false,
            lockVersion: existing.lockVersion + 1,
            updatedAt: now,
          })
          .where(eq(subscriptions.id, existing.id))
          .returning();
        subRow = updated!;
      } else {
        const [inserted] = await tx
          .insert(subscriptions)
          .values({
            userId: params.userId,
            planId: params.plan.id,
            planCode: params.plan.code,
            status: params.targetStatus,
            provider: params.provider,
            providerSubscriptionCode: params.providerReference,
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
            cancelAtPeriodEnd: false,
          })
          .returning();
        subRow = inserted!;
      }

      await tx
        .update(paymentTransactions)
        .set({
          subscriptionId: subRow.id,
          status: 'SUCCEEDED',
          updatedAt: now,
        })
        .where(eq(paymentTransactions.id, params.transactionId));

      return mapSubRow(subRow);
    });
  }

  public async cancelSubscription(userId: string): Promise<SubscriptionRecord> {
    const existing = await this.findActiveOrLatestSubscription(userId);
    if (!existing) {
      throw new NotFoundError('Subscription', userId);
    }
    const [updated] = await this.db
      .update(subscriptions)
      .set({
        cancelAtPeriodEnd: true,
        status: SubscriptionStatus.CANCELLED,
        lockVersion: existing.lockVersion + 1,
        updatedAt: new Date(),
      })
      .where(eq(subscriptions.id, existing.id))
      .returning();
    return mapSubRow(updated!);
  }
}

export class DrizzleOfflineSyncRepository implements OfflineSyncRepository {
  private readonly db: DrizzleDb;

  constructor(db: DrizzleDb) {
    this.db = db;
  }

  public async findReceipt(
    userId: string,
    operationId: string,
  ): Promise<OfflineSyncReceiptRecord | null> {
    const [row] = await this.db
      .select()
      .from(offlineSyncReceipts)
      .where(
        and(
          eq(offlineSyncReceipts.userId, userId),
          eq(offlineSyncReceipts.operationId, operationId),
        ),
      )
      .limit(1);
    return row
      ? {
          id: row.id,
          userId: row.userId,
          operationId: row.operationId,
          operationType: row.operationType,
          entityId: row.entityId,
          status: row.status as SyncOperationOutcomeStatus,
          serverVersion: row.serverVersion,
          processedAt: row.processedAt.toISOString(),
        }
      : null;
  }

  public async saveReceipt(params: {
    readonly userId: string;
    readonly operationId: string;
    readonly operationType: string;
    readonly entityId: string;
    readonly status: SyncOperationOutcomeStatus;
    readonly serverVersion: number | null;
  }): Promise<OfflineSyncReceiptRecord> {
    const [inserted] = await this.db
      .insert(offlineSyncReceipts)
      .values({
        userId: params.userId,
        operationId: params.operationId,
        operationType: params.operationType,
        entityId: params.entityId,
        status: params.status,
        serverVersion: params.serverVersion,
      })
      .returning();
    return {
      id: inserted!.id,
      userId: inserted!.userId,
      operationId: inserted!.operationId,
      operationType: inserted!.operationType,
      entityId: inserted!.entityId,
      status: inserted!.status as SyncOperationOutcomeStatus,
      serverVersion: inserted!.serverVersion,
      processedAt: inserted!.processedAt.toISOString(),
    };
  }

  public async findStudyNote(userId: string, noteKey: string): Promise<StudyNoteRecord | null> {
    const [row] = await this.db
      .select()
      .from(studyNotes)
      .where(and(eq(studyNotes.userId, userId), eq(studyNotes.noteKey, noteKey)))
      .limit(1);
    return row ? mapStudyNoteRow(row) : null;
  }

  public async listStudyNotes(userId: string, limit = 100): Promise<readonly StudyNoteRecord[]> {
    const rows = await this.db
      .select()
      .from(studyNotes)
      .where(eq(studyNotes.userId, userId))
      .orderBy(desc(studyNotes.updatedAt))
      .limit(limit);
    return rows.map(mapStudyNoteRow);
  }

  public async upsertStudyNote(params: {
    readonly userId: string;
    readonly noteKey: string;
    readonly subjectId: string | null;
    readonly topicId: string | null;
    readonly title: string;
    readonly content: string;
  }): Promise<StudyNoteRecord> {
    const now = new Date();
    const [existing] = await this.db
      .select()
      .from(studyNotes)
      .where(and(eq(studyNotes.userId, params.userId), eq(studyNotes.noteKey, params.noteKey)))
      .limit(1);

    if (existing) {
      const [updated] = await this.db
        .update(studyNotes)
        .set({
          subjectId: params.subjectId,
          topicId: params.topicId,
          title: params.title,
          content: params.content,
          lockVersion: existing.lockVersion + 1,
          updatedAt: now,
        })
        .where(eq(studyNotes.id, existing.id))
        .returning();
      return mapStudyNoteRow(updated!);
    }

    const [inserted] = await this.db
      .insert(studyNotes)
      .values({
        userId: params.userId,
        noteKey: params.noteKey,
        subjectId: params.subjectId,
        topicId: params.topicId,
        title: params.title,
        content: params.content,
        lockVersion: 1,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return mapStudyNoteRow(inserted!);
  }
}

function mapOfflinePackRow(
  row: typeof offlinePackDownloads.$inferSelect,
): OfflinePackDownloadRecord {
  return {
    id: row.id,
    userId: row.userId,
    subjectId: row.subjectId,
    packVersion: row.packVersion,
    questionCount: row.questionCount,
    downloadedAt: row.downloadedAt.toISOString(),
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
  };
}

function mapStudyNoteRow(row: typeof studyNotes.$inferSelect): StudyNoteRecord {
  return {
    id: row.id,
    userId: row.userId,
    noteKey: row.noteKey,
    subjectId: row.subjectId,
    topicId: row.topicId,
    title: row.title,
    content: row.content,
    lockVersion: row.lockVersion,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapSessionRow(row: typeof examSessions.$inferSelect): ExamSession {
  return {
    id: row.id,
    configId: row.configId,
    studentId: row.studentId,
    subjectId: row.subjectId,
    status: row.status as ExamSessionStatus,
    selectionSeed: row.selectionSeed,
    durationSeconds: row.durationSeconds,
    startedAt: row.startedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    submittedAt: row.submittedAt?.toISOString() ?? null,
    gradedAt: row.gradedAt?.toISOString() ?? null,
    totalQuestions: row.totalQuestions,
    answeredCount: row.answeredCount,
    correctCount: row.correctCount,
    scorePercent: row.scorePercent,
    utmeScaledScore: row.utmeScaledScore,
    lockVersion: row.lockVersion,
    clientMode: row.clientMode as 'online' | 'offline',
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapAnswerRow(row: typeof examAnswers.$inferSelect): ExamAnswerRecord {
  return {
    id: row.id,
    sessionId: row.sessionId,
    questionId: row.questionId,
    selectedOption: row.selectedOption,
    isFlagged: row.isFlagged,
    timeSpentSeconds: row.timeSpentSeconds,
    idempotencyKey: row.idempotencyKey,
    isCorrect: row.isCorrect,
    answeredAt: row.answeredAt.toISOString(),
    lockVersion: row.lockVersion,
  };
}

function mapSubRow(row: typeof subscriptions.$inferSelect): SubscriptionRecord {
  return {
    id: row.id,
    userId: row.userId,
    planId: row.planId,
    planCode: row.planCode as PlanCode,
    status: row.status as SubscriptionStatus,
    provider: row.provider as PaymentProviderKey | 'system',
    providerSubscriptionCode: row.providerSubscriptionCode,
    currentPeriodStart: row.currentPeriodStart.toISOString(),
    currentPeriodEnd: row.currentPeriodEnd.toISOString(),
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    lockVersion: row.lockVersion,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapTxRow(row: typeof paymentTransactions.$inferSelect): PaymentTransactionRecord {
  return {
    id: row.id,
    subscriptionId: row.subscriptionId,
    userId: row.userId,
    provider: row.provider as PaymentProviderKey,
    idempotencyKey: row.idempotencyKey,
    providerReference: row.providerReference,
    amountNgnKobo: row.amountNgnKobo,
    currency: row.currency,
    status: row.status as PaymentTransactionRecord['status'],
    authorizationUrl: row.authorizationUrl,
    metadata: row.metadata,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapWebhookRow(row: typeof paymentWebhookEvents.$inferSelect): WebhookEventRecord {
  return {
    id: row.id,
    provider: row.provider as PaymentProviderKey,
    externalEventId: row.externalEventId,
    eventType: row.eventType,
    signatureVerified: row.signatureVerified,
    processingStatus: row.processingStatus as WebhookEventRecord['processingStatus'],
    rawPayload: row.rawPayload,
    errorMessage: row.errorMessage,
    receivedAt: row.receivedAt.toISOString(),
    processedAt: row.processedAt?.toISOString() ?? null,
  };
}

// Keep unused imports clean for Drizzle
void inArray;
