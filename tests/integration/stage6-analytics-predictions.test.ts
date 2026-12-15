import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { LogLevel } from '../../src/application/ports/logger.port.ts';
import { AnalyticsService } from '../../src/application/services/analytics.service.ts';
import { AuthService } from '../../src/application/services/auth.service.ts';
import { BillingService } from '../../src/application/services/billing.service.ts';
import { CurriculumService } from '../../src/application/services/curriculum.service.ts';
import { PredictionService } from '../../src/application/services/prediction.service.ts';
import { SubjectCategory } from '../../src/domain/curriculum/entities.ts';
import { ConflictError, ValidationError } from '../../src/domain/errors/app-error.ts';
import {
  runRollingOriginBacktest,
  CalibratedLogisticEnsembleStrategy,
} from '../../src/domain/predictions/strategies.ts';
import { PaymentProviderFactory } from '../../src/infrastructure/adapters/payment-providers.adapter.ts';
import { PythonAnalyticsHttpAdapter } from '../../src/infrastructure/adapters/python-analytics.adapter.ts';
import { VersionedMemoryCache } from '../../src/infrastructure/cache/versioned-memory-cache.ts';
import { InMemoryEventBus } from '../../src/infrastructure/events/in-memory-event-bus.ts';
import { InProcessJobQueueAdapter } from '../../src/infrastructure/queue/in-process-job-queue.ts';
import { ConsoleLogger } from '../../src/infrastructure/logging/console-logger.ts';
import {
  InMemoryAuditLogRepository,
  InMemoryAuthUnitOfWork,
  InMemoryCurriculumStore,
  InMemorySessionRepository,
  InMemorySubjectRepository,
  InMemorySyllabusRepository,
  InMemoryUserRepository,
  InMemoryVerificationTokenRepository,
} from '../../src/infrastructure/persistence/memory/in-memory.repositories.ts';
import { InMemoryPhase68Store } from '../../src/infrastructure/persistence/memory/phase6_8.memory-repositories.ts';
import {
  InMemoryAnalyticsRepository,
  InMemoryBillingRepository,
  InMemoryPhase914Store,
  InMemoryPredictionRepository,
} from '../../src/infrastructure/persistence/memory/phase9_14.memory-repositories.ts';
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} from '../../src/infrastructure/security/password.ts';

function buildAnalyticsTestApp() {
  const logger = new ConsoleLogger(LogLevel.ERROR);
  const eventBus = new InMemoryEventBus(logger);
  const cache = new VersionedMemoryCache(100);
  const jobQueue = new InProcessJobQueueAdapter(logger);
  const cryptoPort = {
    hashPassword,
    verifyPassword,
    generateSessionToken,
    hashSessionToken,
    generateId: () => crypto.randomUUID(),
  };

  const users = new InMemoryUserRepository();
  const sessions = new InMemorySessionRepository();
  const auditLogs = new InMemoryAuditLogRepository();
  const verificationTokens = new InMemoryVerificationTokenRepository();
  const authUnitOfWork = new InMemoryAuthUnitOfWork({
    users,
    sessions,
    auditLogs,
    verificationTokens,
  });

  const curriculumStore = new InMemoryCurriculumStore(true);
  const subjects = new InMemorySubjectRepository(curriculumStore);
  const syllabuses = new InMemorySyllabusRepository(curriculumStore);
  const phase68Store = new InMemoryPhase68Store(curriculumStore, true);
  const phase914Store = new InMemoryPhase914Store(curriculumStore, phase68Store, true);
  const analyticsRepo = new InMemoryAnalyticsRepository(phase914Store);
  const predictionRepo = new InMemoryPredictionRepository(phase914Store);
  const billingRepo = new InMemoryBillingRepository(phase914Store);
  const paymentProviders = new PaymentProviderFactory(logger);
  const pipeline = new PythonAnalyticsHttpAdapter(logger);

  const authService = new AuthService({
    users,
    sessions,
    auditLogs,
    verificationTokens,
    unitOfWork: authUnitOfWork,
    crypto: cryptoPort,
    eventBus,
  });

  const curriculumService = new CurriculumService({
    subjects,
    syllabuses,
    auditLogs,
    cache,
    eventBus,
    crypto: cryptoPort,
  });

  const billingService = new BillingService({
    billingRepo,
    providers: paymentProviders,
    auditLogs,
    eventBus,
    crypto: cryptoPort,
  });

  const analyticsService = new AnalyticsService({
    analyticsRepo,
    pipeline,
    subjectRepo: subjects,
    syllabusRepo: syllabuses,
    cache,
    eventBus,
    crypto: cryptoPort,
    jobQueue,
    logger,
  });
  analyticsService.registerWorker();

  const predictionService = new PredictionService({
    predictionRepo,
    analyticsService,
    billingService,
    subjectRepo: subjects,
    syllabusRepo: syllabuses,
    eventBus,
    crypto: cryptoPort,
  });

  return {
    authService,
    curriculumService,
    analyticsService,
    predictionService,
    phase914Store,
    analyticsRepo,
  };
}

describe('Stage 6 — Scientific Honesty for Analytics & Predictions', () => {
  it('rejects analytics recompute on subjects with zero historical observations instead of inventing 2015-2025 defaults', async () => {
    const app = buildAnalyticsTestApp();
    const meta = { ipAddress: '127.0.0.1', userAgent: 'node-test', correlationId: 'corr-s6-1' };

    const admin = (
      await app.authService.bootstrapFirstAdmin(
        {
          email: 'analyst-s6@jamb.edu.ng',
          fullName: 'Lead Analyst',
          password: 'StrongPassword123!',
        },
        meta,
      )
    ).user;

    const emptySubj = await app.curriculumService.createSubject(
      admin,
      {
        code: 'GOV',
        name: 'Government',
        category: SubjectCategory.ARTS,
        description: 'UTME Government syllabus without historical question bank yet.',
      },
      'corr-s6-subj',
    );

    await assert.rejects(
      () => app.analyticsService.getSubjectAnalytics(admin, emptySubj.id, 'corr-s6-empty'),
      (err: unknown) =>
        err instanceof ConflictError && err.message.includes('no published past-question'),
    );
  });

  it('emits INSUFFICIENT_EVIDENCE and null backtest metrics (never 0.2/0.55/0.67) when fewer than minTrain+1 observed years exist', () => {
    const strategy = new CalibratedLogisticEnsembleStrategy();
    const backtest = runRollingOriginBacktest({
      metrics: [
        {
          id: 'm1',
          datasetId: 'ds-sparse',
          subjectId: 's1',
          topicId: 't1',
          topicCode: 'T-1',
          topicTitle: 'Sparse Topic 1',
          observedYearsCount: 2,
          missingYearsCount: 0,
          totalQuestionCount: 6,
          meanQuestionsPerObservedYear: 3,
          stdDevQuestions: 0,
          shareOfTotalPercent: 50,
          linearTrendSlope: 0,
          easySharePercent: 50,
          mediumSharePercent: 50,
          hardSharePercent: 0,
          lastAppearedYear: 2024,
          yearlySeries: [
            {
              year: 2023,
              status: 'OBSERVED',
              questionCount: 3,
              avgDifficultyScore: 1.5,
              shareOfPaperPercent: 50,
            },
            {
              year: 2024,
              status: 'OBSERVED',
              questionCount: 3,
              avgDifficultyScore: 1.5,
              shareOfPaperPercent: 50,
            },
          ],
        },
      ],
      syllabusWeightByTopicId: new Map([['t1', 50]]),
      strategy,
      minTrainYears: 3,
    });

    assert.equal(backtest.evaluationStatus, 'INSUFFICIENT_EVIDENCE');
    assert.ok(backtest.diagnosticReason && backtest.diagnosticReason.includes('at least 4'));
    assert.equal(backtest.foldsEvaluated, 0);
    assert.equal(backtest.brierScore, null);
    assert.equal(backtest.logLoss, null);
    assert.equal(backtest.meanAbsoluteError, null);
    assert.equal(backtest.top3HitRate, null);
    assert.equal(backtest.baselineBrierScore, null);
  });

  it('derives targetExamYear dynamically from dataset maxYear + 1 and supports async analytics queueing', async () => {
    const app = buildAnalyticsTestApp();
    const meta = { ipAddress: '127.0.0.1', userAgent: 'node-test', correlationId: 'corr-s6-2' };

    const admin = (
      await app.authService.bootstrapFirstAdmin(
        {
          email: 'chief-s6@jamb.edu.ng',
          fullName: 'Chief Modeler',
          password: 'StrongPassword123!',
        },
        meta,
      )
    ).user;

    const subjectPage = await app.curriculumService.listSubjects({ limit: 10, actor: admin });
    const math = subjectPage.items.find((s) => s.code === 'MTH')!;
    const mathObs = app.phase914Store.historicalObservations.filter((o) => o.subjectId === math.id);
    assert.ok(mathObs.length > 0);
    const sampleObs = mathObs[0]!;

    // Add a 2028 observation so dataset.maxYear becomes 2028 -> default targetExamYear MUST become 2029 (not hardcoded 2026)
    app.phase914Store.historicalObservations.push({
      ...sampleObs,
      examYear: 2028,
      questionCount: 6,
    });

    const queued = await app.analyticsService.enqueueSubjectRecompute(admin, math.id, 'corr-q');
    assert.equal(queued.queued, true);

    // Wait briefly for InProcessJobQueueAdapter worker to compute dataset
    await new Promise((resolve) => setTimeout(resolve, 60));

    const latestDs = await app.analyticsRepo.findLatestDataset(math.id);
    assert.ok(latestDs);
    assert.equal(latestDs.dataset.maxYear, 2028);

    const runDetail = await app.predictionService.getLatestPredictions(admin, math.id, 'corr-pred');
    assert.equal(runDetail.run.targetExamYear, 2029);

    // Reject targetExamYear <= minYear
    await assert.rejects(
      () =>
        app.predictionService.runPredictionModel(admin, {
          subjectId: math.id,
          strategyKey: 'calibrated_logistic_ensemble',
          targetExamYear: latestDs.dataset.minYear,
        }),
      (err: unknown) => err instanceof ValidationError,
    );
  });
});
