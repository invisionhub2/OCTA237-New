import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { LogLevel } from '../../src/application/ports/logger.port.ts';
import { AnalyticsService } from '../../src/application/services/analytics.service.ts';
import { AuthService } from '../../src/application/services/auth.service.ts';
import { BillingService } from '../../src/application/services/billing.service.ts';
import { CbtService } from '../../src/application/services/cbt.service.ts';
import { CurriculumService } from '../../src/application/services/curriculum.service.ts';
import { MasteryService } from '../../src/application/services/mastery.service.ts';
import { PredictionService } from '../../src/application/services/prediction.service.ts';
import { QuestionService } from '../../src/application/services/question.service.ts';
import { OfflineSyncService } from '../../src/application/services/sync.service.ts';
import { Role } from '../../src/domain/auth/rbac.ts';
import { ExamSessionStatus } from '../../src/domain/cbt/state-machine.ts';
import {
  AuthorizationError,
  ConflictError,
  ValidationError,
} from '../../src/domain/errors/app-error.ts';
import { PaymentProviderFactory } from '../../src/infrastructure/adapters/payment-providers.adapter.ts';
import { PythonAnalyticsHttpAdapter } from '../../src/infrastructure/adapters/python-analytics.adapter.ts';
import { VersionedMemoryCache } from '../../src/infrastructure/cache/versioned-memory-cache.ts';
import { InMemoryEventBus } from '../../src/infrastructure/events/in-memory-event-bus.ts';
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
import {
  InMemoryMediaRepository,
  InMemoryPhase68Store,
  InMemoryQuestionRepository,
} from '../../src/infrastructure/persistence/memory/phase6_8.memory-repositories.ts';
import {
  InMemoryAnalyticsRepository,
  InMemoryBillingRepository,
  InMemoryCbtRepository,
  InMemoryMasteryRepository,
  InMemoryOfflineSyncRepository,
  InMemoryPhase914Store,
  InMemoryPredictionRepository,
} from '../../src/infrastructure/persistence/memory/phase9_14.memory-repositories.ts';
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} from '../../src/infrastructure/security/password.ts';

function buildTestPlatform() {
  const logger = new ConsoleLogger(LogLevel.ERROR);
  const eventBus = new InMemoryEventBus(logger);
  const cache = new VersionedMemoryCache(200);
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
  const questionRepo = new InMemoryQuestionRepository(phase68Store);
  const mediaRepo = new InMemoryMediaRepository(phase68Store);

  const phase914Store = new InMemoryPhase914Store(curriculumStore, phase68Store, true);
  const cbtRepo = new InMemoryCbtRepository(phase914Store);
  const analyticsRepo = new InMemoryAnalyticsRepository(phase914Store);
  const predictionRepo = new InMemoryPredictionRepository(phase914Store);
  const masteryRepo = new InMemoryMasteryRepository(phase914Store);
  const billingRepo = new InMemoryBillingRepository(phase914Store);
  const syncRepo = new InMemoryOfflineSyncRepository(phase914Store);

  const paymentProviders = new PaymentProviderFactory(logger, false, {});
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
  const questionService = new QuestionService({
    questions: questionRepo,
    subjects,
    syllabuses,
    media: mediaRepo,
    auditLogs,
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
  const cbtService = new CbtService({
    cbtRepo,
    questionRepo,
    billingService,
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
  });
  const predictionService = new PredictionService({
    predictionRepo,
    analyticsService,
    billingService,
    subjectRepo: subjects,
    syllabusRepo: syllabuses,
    eventBus,
    crypto: cryptoPort,
  });
  const masteryService = new MasteryService({
    masteryRepo,
    predictionRepo,
    subjectRepo: subjects,
    syllabusRepo: syllabuses,
    cache,
    eventBus,
    crypto: cryptoPort,
  });
  masteryService.registerEventListeners();

  const offlineSyncService = new OfflineSyncService({
    syncRepo,
    cbtRepo,
    cbtService,
    billingService,
    eventBus,
    crypto: cryptoPort,
  });

  return {
    phase914Store,
    paymentProviders,
    authService,
    curriculumService,
    questionService,
    billingService,
    cbtService,
    analyticsService,
    predictionService,
    masteryService,
    offlineSyncService,
  };
}

describe('Phases 9-14 End-to-End Application Workflows', () => {
  it('executes CBT practice, clock expiry guard, event-driven mastery update, historical analytics, billing webhooks, predictions, and offline conflict sync', async () => {
    const app = buildTestPlatform();
    const meta = { ipAddress: '127.0.0.1', userAgent: 'node-test', correlationId: 'corr-p9-14' };

    const admin = (
      await app.authService.bootstrapFirstAdmin(
        { email: 'chief@jamb.edu.ng', fullName: 'Chief Examiner', password: 'StrongPassword123!' },
        meta,
      )
    ).user;
    assert.equal(admin.role, Role.SUPER_ADMIN);

    const student = (
      await app.authService.register(
        { email: 'candidate@jamb.edu.ng', fullName: 'Candidate A', password: 'StrongPassword123!' },
        meta,
      )
    ).user;

    const subjectPage = await app.curriculumService.listSubjects({ limit: 10, actor: student });
    const mathSubject = subjectPage.items.find((s) => s.code === 'MTH')!;
    assert.ok(mathSubject);

    // Phase 10: Historical Analytics snapshot + explicit 2020 missing year check
    const analytics = await app.analyticsService.getSubjectAnalytics(
      student,
      mathSubject.id,
      'c-1',
    );
    assert.ok(analytics.dataset.missingYears.includes(2020));
    assert.ok(analytics.dataset.sourceChecksum.length > 0);
    assert.ok(analytics.topicMetrics.length > 0);

    // Phase 13 + 14: Server-tracked offline pack quota (maxOfflinePacks = 1 on Free tier)
    const englishSubject = subjectPage.items.find((s) => s.code !== 'MTH')!;
    assert.ok(englishSubject);
    const firstFreePack = await app.cbtService.exportOfflinePack(
      student,
      englishSubject.id,
      'c-2a',
    );
    assert.equal(firstFreePack.subjectId, englishSubject.id);

    await assert.rejects(
      () => app.cbtService.exportOfflinePack(student, mathSubject.id, 'c-2b'),
      (err: unknown) => err instanceof AuthorizationError,
    );

    // Phase 13: Initialize Paystack checkout idempotently & reject tampered webhook signature
    const idemKey = 'checkout-idem-001';
    const checkout1 = await app.billingService.initializeCheckout(
      student,
      {
        planCode: 'utme_pro',
        provider: 'paystack',
        idempotencyKey: idemKey,
        callbackUrl: 'http://localhost:3000/billing',
      },
      'c-3',
    );
    const checkout2 = await app.billingService.initializeCheckout(
      student,
      {
        planCode: 'utme_pro',
        provider: 'paystack',
        idempotencyKey: idemKey,
        callbackUrl: 'http://localhost:3000/billing',
      },
      'c-3b',
    );
    assert.equal(checkout1.transaction.id, checkout2.transaction.id);

    const webhookPayload = JSON.stringify({
      event: 'charge.success',
      data: {
        id: 'evt-paystack-1001',
        reference: checkout1.transaction.providerReference,
        amount: checkout1.transaction.amountNgnKobo,
        status: 'success',
      },
    });

    await assert.rejects(
      () =>
        app.billingService.processProviderWebhook({
          provider: 'paystack',
          rawBody: webhookPayload,
          headers: { 'x-paystack-signature': 'deadbeef' },
          correlationId: 'c-4',
        }),
      (err: unknown) => err instanceof AuthorizationError,
    );

    // Also verify Flutterwave verif-hash rejection on invalid header
    await assert.rejects(
      () =>
        app.billingService.processProviderWebhook({
          provider: 'flutterwave',
          rawBody: JSON.stringify({ event: 'charge.completed', data: { tx_ref: 'bad-ref' } }),
          headers: { 'verif-hash': 'wrong-hash' },
          correlationId: 'c-4b',
        }),
      (err: unknown) => err instanceof AuthorizationError,
    );

    // Valid Paystack HMAC-SHA512 activates subscription & deduplicates replay
    const validSig = app.paymentProviders.getPaystackSandboxSignature(webhookPayload);
    const processed = await app.billingService.processProviderWebhook({
      provider: 'paystack',
      rawBody: webhookPayload,
      headers: { 'x-paystack-signature': validSig },
      correlationId: 'c-5',
    });
    assert.equal(processed.status, 'PROCESSED');
    assert.ok(processed.subscriptionId !== null);

    const replay = await app.billingService.processProviderWebhook({
      provider: 'paystack',
      rawBody: webhookPayload,
      headers: { 'x-paystack-signature': validSig },
      correlationId: 'c-5b',
    });
    assert.equal(replay.status, 'IGNORED_DUPLICATE');

    const proEntitlements = await app.billingService.getEntitlements(student);
    assert.equal(proEntitlements.includesPredictions, true);
    assert.equal(proEntitlements.maxOfflinePacks, 6);
    assert.equal(proEntitlements.dailyCbtSessionLimit, 100);

    const exportedPack = await app.cbtService.exportOfflinePack(student, mathSubject.id, 'c-5c');
    assert.ok(exportedPack.questions.length > 0);

    // Phase 11: Student can now access calibrated predictions + backtest report
    const preds = await app.predictionService.getLatestPredictions(student, mathSubject.id, 'c-6');
    assert.ok(preds.predictions.length > 0);
    assert.equal(preds.run.backtestMetrics.evaluationStatus, 'EVALUATED');
    assert.ok(
      preds.run.backtestMetrics.brierScore !== null && preds.run.backtestMetrics.brierScore >= 0,
    );

    // Phase 9: CBT Session lifecycle, idempotent autosave, grading & Phase 12 Mastery auto-update
    const configs = await app.cbtService.listExamConfigs(student, mathSubject.id);
    assert.ok(configs.length > 0);
    const sessionDetail = await app.cbtService.startExamSession(
      student,
      { configId: configs[0]!.id, selectionSeed: 'reproducible-seed-1' },
      'c-7',
    );
    assert.equal(sessionDetail.session.status, ExamSessionStatus.IN_PROGRESS);
    const firstQuestion = sessionDetail.items[0]!;

    const ansIdem = 'ans-key-1';
    const save1 = await app.cbtService.saveAnswerIdempotent(
      student,
      {
        sessionId: sessionDetail.session.id,
        questionId: firstQuestion.questionId,
        selectedOption: 'A',
        isFlagged: false,
        timeSpentSeconds: 18,
        idempotencyKey: ansIdem,
      },
      'c-8',
    );
    const save2 = await app.cbtService.saveAnswerIdempotent(
      student,
      {
        sessionId: sessionDetail.session.id,
        questionId: firstQuestion.questionId,
        selectedOption: 'A',
        isFlagged: false,
        timeSpentSeconds: 18,
        idempotencyKey: ansIdem,
      },
      'c-8b',
    );
    assert.equal(save1.lockVersion, save2.lockVersion);
    assert.equal(save1.answeredCount, 1);

    // Phase 14: Offline sync rejects > 50 batch, applies valid update, deduplicates, and flags stale conflict
    const oversized = Array.from({ length: 51 }, (_, idx) => ({
      operationId: `op-over-${idx}`,
      operationType: 'STUDY_NOTE_UPSERT' as const,
      entityId: `note-${idx}`,
      baseVersion: 0,
      clientTimestamp: new Date().toISOString(),
      payload: {},
    }));
    await assert.rejects(
      () => app.offlineSyncService.processOutboxBatch(student, oversized, 'c-9'),
      (err: unknown) => err instanceof ValidationError,
    );

    const syncBatch1 = await app.offlineSyncService.processOutboxBatch(
      student,
      [
        {
          operationId: 'sync-op-1',
          operationType: 'CBT_ANSWER_UPSERT',
          entityId: `${sessionDetail.session.id}:${firstQuestion.questionId}`,
          baseVersion: save1.lockVersion,
          clientTimestamp: new Date().toISOString(),
          payload: {
            sessionId: sessionDetail.session.id,
            questionId: firstQuestion.questionId,
            selectedOption: 'C',
            isFlagged: true,
            timeSpentSeconds: 25,
          },
        },
        {
          operationId: 'sync-op-1', // duplicate inside same batch
          operationType: 'CBT_ANSWER_UPSERT',
          entityId: `${sessionDetail.session.id}:${firstQuestion.questionId}`,
          baseVersion: save1.lockVersion,
          clientTimestamp: new Date().toISOString(),
          payload: {},
        },
        {
          operationId: 'sync-op-stale',
          operationType: 'CBT_ANSWER_UPSERT',
          entityId: `${sessionDetail.session.id}:${firstQuestion.questionId}`,
          baseVersion: 0, // strictly stale behind serverVersion
          clientTimestamp: new Date().toISOString(),
          payload: {
            sessionId: sessionDetail.session.id,
            questionId: firstQuestion.questionId,
            selectedOption: 'D',
            isFlagged: false,
            timeSpentSeconds: 10,
          },
        },
      ],
      'c-10',
    );
    assert.equal(syncBatch1.outcomes[0]?.status, 'ACCEPTED');
    assert.equal(syncBatch1.outcomes[1]?.status, 'DUPLICATE');
    assert.equal(syncBatch1.outcomes[2]?.status, 'CONFLICT');

    // Persisted study note sync & optimistic concurrency conflict check
    const noteBatch = await app.offlineSyncService.processOutboxBatch(
      student,
      [
        {
          operationId: 'sync-note-1',
          operationType: 'STUDY_NOTE_UPSERT',
          entityId: 'note:mth-indices',
          baseVersion: 0,
          clientTimestamp: new Date().toISOString(),
          payload: {
            subjectId: mathSubject.id,
            title: 'Indices & Logarithms Rules',
            content: 'a^m * a^n = a^(m+n)',
          },
        },
      ],
      'c-10b',
    );
    assert.equal(noteBatch.outcomes[0]?.status, 'ACCEPTED');
    assert.equal(noteBatch.outcomes[0]?.serverVersion, 1);
    const notes = await app.offlineSyncService.listStudyNotes(student, 'c-10c');
    assert.equal(notes.length, 1);
    assert.equal(notes[0]?.title, 'Indices & Logarithms Rules');

    // Finalize & grade transactionally -> EventBus triggers MasteryService incremental update
    const graded = await app.cbtService.finalizeSession(
      student,
      sessionDetail.session.id,
      false,
      'c-11',
    );
    assert.equal(graded.session.status, ExamSessionStatus.GRADED);

    // Late answer after grading must be rejected cleanly
    await assert.rejects(
      () =>
        app.cbtService.saveAnswerIdempotent(
          student,
          {
            sessionId: sessionDetail.session.id,
            questionId: firstQuestion.questionId,
            selectedOption: 'B',
            isFlagged: false,
            timeSpentSeconds: 5,
            idempotencyKey: 'late-ans-key',
          },
          'c-12',
        ),
      (err: unknown) => err instanceof ConflictError,
    );

    // Phase 12: MasteryService updated topic mastery from cbt.exam_graded event
    const mastery = await app.masteryService.getStudentMasteryOverview(
      student,
      mathSubject.id,
      'confidence_weighted',
      'c-13',
    );
    assert.ok(mastery.recommendations.length > 0);

    // Phase 9: Server-authoritative clock expiration on an active session auto-submits on answer attempt
    const secondSession = await app.cbtService.startExamSession(
      student,
      { configId: configs[0]!.id, selectionSeed: 'reproducible-seed-2' },
      'c-14',
    );
    const storedSess = app.phase914Store.examSessions.get(secondSession.session.id)!;
    app.phase914Store.examSessions.set(secondSession.session.id, {
      ...storedSess,
      expiresAt: new Date(Date.now() - 5_000).toISOString(),
    });
    await assert.rejects(
      () =>
        app.cbtService.saveAnswerIdempotent(
          student,
          {
            sessionId: secondSession.session.id,
            questionId: secondSession.items[0]!.questionId,
            selectedOption: 'A',
            isFlagged: false,
            timeSpentSeconds: 5,
            idempotencyKey: 'expired-ans-key',
          },
          'c-15',
        ),
      (err: unknown) => err instanceof ConflictError,
    );
    const autoGraded = await app.cbtService.getSessionDetail(
      student,
      secondSession.session.id,
      'c-16',
    );
    assert.equal(autoGraded.session.status, ExamSessionStatus.GRADED);
  });
});
