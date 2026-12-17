import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { LogLevel } from '../../src/application/ports/logger.port.ts';
import type {
  EmailDeliveryRequest,
  EmailDeliveryResult,
  NotificationProviderPort,
} from '../../src/application/ports/notifications.port.ts';
import { AuthService } from '../../src/application/services/auth.service.ts';
import { BillingService } from '../../src/application/services/billing.service.ts';
import { CbtService } from '../../src/application/services/cbt.service.ts';
import { CurriculumService } from '../../src/application/services/curriculum.service.ts';
import { NotificationService } from '../../src/application/services/notification.service.ts';
import { SubjectCategory } from '../../src/domain/curriculum/entities.ts';
import {
  AuthorizationError,
  ConfigurationError,
  ConflictError,
} from '../../src/domain/errors/app-error.ts';
import { MAX_OUTBOX_ATTEMPTS } from '../../src/domain/notifications/entities.ts';
import { PaymentProviderFactory } from '../../src/infrastructure/adapters/payment-providers.adapter.ts';
import { VersionedMemoryCache } from '../../src/infrastructure/cache/versioned-memory-cache.ts';
import { InMemoryEventBus } from '../../src/infrastructure/events/in-memory-event-bus.ts';
import { ConsoleLogger } from '../../src/infrastructure/logging/console-logger.ts';
import {
  InMemoryAuditLogRepository,
  InMemoryCurriculumStore,
  InMemorySessionRepository,
  InMemorySubjectRepository,
  InMemorySyllabusRepository,
  InMemoryUserRepository,
} from '../../src/infrastructure/persistence/memory/in-memory.repositories.ts';
import {
  InMemoryPhase68Store,
  InMemoryQuestionRepository,
} from '../../src/infrastructure/persistence/memory/phase6_8.memory-repositories.ts';
import {
  InMemoryBillingRepository,
  InMemoryCbtRepository,
  InMemoryPhase914Store,
} from '../../src/infrastructure/persistence/memory/phase9_14.memory-repositories.ts';
import {
  InMemoryJobDeadLetterRepository,
  InMemoryNotificationRepository,
} from '../../src/infrastructure/persistence/memory/phase15.memory-repositories.ts';
import { BullMqJobQueueAdapter } from '../../src/infrastructure/queue/bullmq-job-queue.ts';
import { InProcessJobQueueAdapter } from '../../src/infrastructure/queue/in-process-job-queue.ts';
import { StructuredErrorMonitor } from '../../src/infrastructure/monitoring/error-monitor.ts';
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} from '../../src/infrastructure/security/password.ts';

class ControllableEmailProvider implements NotificationProviderPort {
  public readonly providerKey = 'sandbox_log' as const;
  public shouldFail = false;
  public sentRequests: EmailDeliveryRequest[] = [];

  public async sendEmail(request: EmailDeliveryRequest): Promise<EmailDeliveryResult> {
    if (this.shouldFail) {
      throw new Error('Simulated upstream SMTP 503');
    }
    this.sentRequests.push(request);
    return {
      providerKey: 'sandbox_log',
      providerMessageId: `msg_${this.sentRequests.length}`,
      mode: 'sandbox',
    };
  }
}

async function waitFor(
  predicate: () => Promise<boolean> | boolean,
  timeoutMs = 4000,
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Timed out waiting for async notification condition.');
}

function buildTestEnvironment() {
  const logger = new ConsoleLogger(LogLevel.ERROR);
  const eventBus = new InMemoryEventBus(logger);
  const cache = new VersionedMemoryCache(100);
  const deadLetterRepo = new InMemoryJobDeadLetterRepository();
  const jobQueue = new InProcessJobQueueAdapter(logger, deadLetterRepo);
  const emailProvider = new ControllableEmailProvider();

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
  const curriculumStore = new InMemoryCurriculumStore(true);
  const subjects = new InMemorySubjectRepository(curriculumStore);
  const syllabuses = new InMemorySyllabusRepository(curriculumStore);
  const phase68Store = new InMemoryPhase68Store(curriculumStore, true);
  const questionRepo = new InMemoryQuestionRepository(phase68Store);
  const phase914Store = new InMemoryPhase914Store(curriculumStore, phase68Store, true);
  const cbtRepo = new InMemoryCbtRepository(phase914Store);
  const billingRepo = new InMemoryBillingRepository(phase914Store);
  const notificationRepo = new InMemoryNotificationRepository();
  const paymentProviders = new PaymentProviderFactory(logger, false, {});

  const authService = new AuthService({ users, sessions, auditLogs, crypto: cryptoPort, eventBus });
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
  const cbtService = new CbtService({
    cbtRepo,
    questionRepo,
    billingService,
    eventBus,
    crypto: cryptoPort,
  });
  const errorMonitor = new StructuredErrorMonitor(logger);
  const notificationService = new NotificationService({
    notificationRepo,
    provider: emailProvider,
    users,
    auditLogs,
    jobQueue,
    eventBus,
    logger,
    deadLetterRepo,
    errorMonitor,
  });
  notificationService.registerWorker();
  notificationService.registerEventListeners();

  return {
    authService,
    curriculumService,
    billingService,
    cbtService,
    notificationService,
    notificationRepo,
    deadLetterRepo,
    errorMonitor,
    jobQueue,
    emailProvider,
    paymentProviders,
  };
}

describe('Phase 15 & 16 — Concurrency, Event Outbox, Retry/DLQ & Throughput', () => {
  it('handles parallel duplicate CBT autosaves, concurrent exam submissions, and duplicate webhooks idempotently', async () => {
    const env = buildTestEnvironment();
    const studentAuth = await env.authService.register(
      {
        email: 'concurrency@jamb.edu.ng',
        password: 'StrongPassword123!',
        fullName: 'Concurrency Tester',
      },
      { ipAddress: '127.0.0.1', userAgent: 'node-test', correlationId: 'corr-conc-1' },
    );
    const configs = await env.cbtService.listExamConfigs(studentAuth.user);
    const sessionDetail = await env.cbtService.startExamSession(studentAuth.user, {
      configId: configs[0]!.id,
      selectionSeed: 'race-seed-1',
    });

    const firstQ = sessionDetail.items[0]!;
    // 10 parallel identical autosaves must collapse cleanly with zero duplicate corruption
    const autosaveOutcomes = await Promise.all(
      Array.from({ length: 10 }, () =>
        env.cbtService.saveAnswerIdempotent(studentAuth.user, {
          sessionId: sessionDetail.session.id,
          questionId: firstQ.questionId,
          selectedOption: 'A',
          isFlagged: false,
          timeSpentSeconds: 18,
          idempotencyKey: 'same-autosave-key-001',
        }),
      ),
    );
    assert.ok(autosaveOutcomes.every((o) => o.answeredCount === 1));

    // 6 parallel finalizeSession calls must prevent double-submission via optimistic lock:
    // exactly 1 winner grades atomically, remaining concurrent races receive ConflictError,
    // and only 1 in-app + 1 email notice is dispatched.
    const settledFinalize = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        env.cbtService.finalizeSession(studentAuth.user, sessionDetail.session.id),
      ),
    );
    const winners = settledFinalize.filter((r) => r.status === 'fulfilled');
    const conflicts = settledFinalize.filter((r) => r.status === 'rejected');
    assert.equal(winners.length, 1);
    assert.equal(conflicts.length, 5);
    assert.ok(conflicts.every((c) => c.reason instanceof ConflictError));

    // Subsequent sequential retry after grading resolves idempotently with identical score
    const idempotentRetry = await env.cbtService.finalizeSession(
      studentAuth.user,
      sessionDetail.session.id,
    );
    assert.equal(idempotentRetry.session.scorePercent, winners[0]!.value.session.scorePercent);

    await waitFor(() => env.emailProvider.sentRequests.length === 1);
    const inbox = await env.notificationService.listUserNotifications(studentAuth.user);
    assert.equal(inbox.items.length, 2); // 1 in_app + 1 email

    // Concurrent duplicate verified webhook flood: only 1 PROCESSED, rest IGNORED_DUPLICATE
    const checkout = await env.billingService.initializeCheckout(studentAuth.user, {
      planCode: 'utme_pro',
      provider: 'paystack',
      idempotencyKey: 'checkout-race-001',
      callbackUrl: 'http://localhost:3000/callback',
    });
    const rawWebhook = JSON.stringify({
      event: 'charge.success',
      data: {
        id: 'evt_concurrent_1',
        reference: checkout.transaction.providerReference,
        amount: checkout.transaction.amountNgnKobo,
        currency: 'NGN',
        status: 'success',
      },
    });
    const sig = env.paymentProviders.getPaystackSandboxSignature(rawWebhook);

    const webhookResults = await Promise.all(
      Array.from({ length: 6 }, () =>
        env.billingService.processProviderWebhook({
          provider: 'paystack',
          rawBody: rawWebhook,
          headers: { 'x-paystack-signature': sig },
        }),
      ),
    );
    const processedCount = webhookResults.filter((r) => r.status === 'PROCESSED').length;
    const ignoredCount = webhookResults.filter((r) => r.status === 'IGNORED_DUPLICATE').length;
    assert.equal(processedCount, 1);
    assert.equal(ignoredCount, 5);

    await env.jobQueue.close();
  });

  it('rejects stale optimistic locking updates with ConflictError', async () => {
    const env = buildTestEnvironment();
    const adminAuth = await env.authService.bootstrapFirstAdmin(
      { email: 'lock-admin@jamb.edu.ng', password: 'StrongPassword123!', fullName: 'Lock Admin' },
      { ipAddress: null, userAgent: null, correlationId: 'corr-lock-0' },
    );
    const created = await env.curriculumService.createSubject(
      adminAuth.user,
      {
        code: 'LOCK1',
        name: 'Locking Subject',
        category: SubjectCategory.SCIENCE,
        description: 'Initial',
      },
      'corr-lock-1',
    );
    await env.curriculumService.updateSubject(
      adminAuth.user,
      created.id,
      {
        name: 'Locking Subject v2',
        expectedLockVersion: 1,
      },
      'corr-lock-2',
    );
    await assert.rejects(
      () =>
        env.curriculumService.updateSubject(
          adminAuth.user,
          created.id,
          {
            name: 'Stale Write',
            expectedLockVersion: 1,
          },
          'corr-lock-3',
        ),
      ConflictError,
    );
    await env.jobQueue.close();
  });

  it('isolates email failures via outbox + retries -> DLQ -> RBAC admin recovery', async () => {
    const env = buildTestEnvironment();
    const adminAuth = await env.authService.bootstrapFirstAdmin(
      { email: 'ops-admin@jamb.edu.ng', password: 'StrongPassword123!', fullName: 'Ops Admin' },
      { ipAddress: null, userAgent: null, correlationId: 'corr-ops-0' },
    );
    const studentAuth = await env.authService.register(
      { email: 'dlq-student@jamb.edu.ng', password: 'StrongPassword123!', fullName: 'DLQ User' },
      { ipAddress: null, userAgent: null, correlationId: 'corr-dlq-0' },
    );

    env.emailProvider.shouldFail = true;
    await env.notificationService.recordOutboxAndDispatch({
      eventType: 'cbt.exam_graded',
      correlationId: 'corr-dlq-1',
      idempotencyKey: 'outbox:dlq-test-1',
      payload: {
        recipientUserId: studentAuth.user.id,
        templateKey: 'exam_graded_summary',
        scorePercent: 85,
        correctCount: 17,
        totalQuestions: 20,
        sessionId: 'sess-dlq-test-1',
      },
    });

    // Wait for 3 attempts to exhaust and land in dead-letter queue
    await waitFor(async () => {
      const dlqs = await env.jobQueue.listDeadLetters('notifications-dispatch');
      return dlqs.length === 1;
    }, 8000);

    const dlqs = await env.jobQueue.listDeadLetters('notifications-dispatch');
    assert.equal(dlqs.length, 1);

    // Student cannot invoke monitoring admin controls
    await assert.rejects(
      () => env.notificationService.retryDeadLetter(studentAuth.user, dlqs[0]!.id),
      AuthorizationError,
    );

    // Recover upstream provider and retry from DLQ as super admin
    env.emailProvider.shouldFail = false;
    const requeued = await env.notificationService.retryDeadLetter(adminAuth.user, dlqs[0]!.id);
    assert.equal(requeued, true);

    await waitFor(() => env.emailProvider.sentRequests.length === 1);
    const deliveries = await env.notificationService.listRecentDeliveries(adminAuth.user);
    const emailRow = deliveries.deliveries.find((d) => d.channel === 'email');
    assert.equal(emailRow?.status, 'SENT');

    await env.jobQueue.close();
  });

  it('throughput smoke test: processes 200 concurrent deterministic CBT operations within latency budget', async () => {
    const env = buildTestEnvironment();
    const studentAuth = await env.authService.register(
      { email: 'load@jamb.edu.ng', password: 'StrongPassword123!', fullName: 'Load User' },
      { ipAddress: null, userAgent: null, correlationId: 'corr-load-0' },
    );
    const configs = await env.cbtService.listExamConfigs(studentAuth.user);
    const sessionDetail = await env.cbtService.startExamSession(studentAuth.user, {
      configId: configs[0]!.id,
      selectionSeed: 'load-seed-1',
    });

    const startMs = Date.now();
    const batch = Array.from({ length: 200 }, (_, i) => {
      const q = sessionDetail.items[i % sessionDetail.items.length]!;
      return env.cbtService.saveAnswerIdempotent(studentAuth.user, {
        sessionId: sessionDetail.session.id,
        questionId: q.questionId,
        selectedOption: 'B',
        isFlagged: false,
        timeSpentSeconds: 10 + i,
        idempotencyKey: `load-op-${i}`,
      });
    });

    const outcomes = await Promise.all(batch);
    const elapsedMs = Date.now() - startMs;
    assert.equal(outcomes.length, 200);
    assert.ok(elapsedMs < 3000, `Expected 200 concurrent saves < 3000ms, got ${elapsedMs}ms`);

    await env.jobQueue.close();
  });

  it('automatically dispatches pending and backoff-due outbox entries via background poller and retains DLQ across restarts', async () => {
    const env = buildTestEnvironment();
    const studentAuth = await env.authService.register(
      {
        email: 'outbox-poller@jamb.edu.ng',
        password: 'StrongPassword123!',
        fullName: 'Poller User',
      },
      { ipAddress: null, userAgent: null, correlationId: 'corr-outbox-0' },
    );

    const created = await env.notificationRepo.createOutboxEvent({
      eventType: 'auth.user_registered',
      correlationId: 'corr-outbox-1',
      idempotencyKey: 'outbox:poller-test-1',
      payload: {
        recipientUserId: studentAuth.user.id,
        templateKey: 'welcome_registered',
      },
    });
    assert.equal(created.isDuplicate, false);
    assert.equal(await env.notificationRepo.countPendingOutboxEvents(), 1);

    // Simulate failed attempt scheduled for immediate retry
    await env.notificationRepo.markOutboxFailed(
      created.record.id,
      'Transient dispatch failure',
      new Date(Date.now() - 1000).toISOString(),
    );

    const stopPoller = env.notificationService.startOutboxPoller(500);
    try {
      await waitFor(
        async () => (await env.notificationRepo.countPendingOutboxEvents()) === 0,
        3000,
      );
      await waitFor(() => env.emailProvider.sentRequests.length === 1, 3000);
    } finally {
      stopPoller();
    }

    // Verify DLQ entries persist even if queue adapter is replaced (restart simulation)
    await env.deadLetterRepo.recordDeadLetter({
      queueName: 'notifications-dispatch',
      idempotencyKey: 'restart-persist-1',
      payload: { notificationId: 'n1' },
      errorMessage: 'Persisted before restart',
      attemptsMade: 3,
    });
    const freshQueueAfterRestart = new InProcessJobQueueAdapter(
      new ConsoleLogger(LogLevel.ERROR),
      env.deadLetterRepo,
    );
    const recoveredDlqs = await freshQueueAfterRestart.listDeadLetters('notifications-dispatch');
    assert.equal(recoveredDlqs.length, 1);
    assert.equal(recoveredDlqs[0]!.idempotencyKey, 'restart-persist-1');
    await freshQueueAfterRestart.close();
    await env.jobQueue.close();
  });

  it('requires persistent dead-letter storage in strict mode and escalates exhausted outbox retries into DLQ with admin replay', async () => {
    const logger = new ConsoleLogger(LogLevel.ERROR);
    assert.throws(
      () =>
        new BullMqJobQueueAdapter('redis://127.0.0.1:6379', logger, undefined, {
          requirePersistentDlq: true,
        }),
      ConfigurationError,
    );
    assert.throws(
      () => new InProcessJobQueueAdapter(logger, undefined, { requirePersistentDlq: true }),
      ConfigurationError,
    );

    const env = buildTestEnvironment();
    const adminAuth = await env.authService.bootstrapFirstAdmin(
      {
        email: 'outbox-dlq-admin@jamb.edu.ng',
        password: 'StrongPassword123!',
        fullName: 'Outbox Admin',
      },
      { ipAddress: null, userAgent: null, correlationId: 'corr-outbox-dlq-0' },
    );

    let customFails = true;
    env.notificationService.registerOutboxHandler('analytics.recompute_requested', async () => {
      if (customFails) {
        throw new Error('Analytics microservice unreachable');
      }
    });

    for (let attempt = 0; attempt < MAX_OUTBOX_ATTEMPTS; attempt += 1) {
      await env.notificationService.recordOutboxAndDispatch({
        eventType: 'analytics.recompute_requested',
        correlationId: 'corr-outbox-escalate',
        idempotencyKey: 'outbox:analytics:escalate-1',
        payload: { subjectId: 'sub-1', actorId: adminAuth.user.id },
      });
    }

    assert.equal(await env.notificationRepo.countPendingOutboxEvents(), 0);
    assert.ok(env.errorMonitor.getTotalCapturedCount() >= 1);

    const analyticsDlqs = await env.deadLetterRepo.listDeadLetters('analytics-recompute');
    assert.equal(analyticsDlqs.length, 1);
    assert.equal(analyticsDlqs[0]!.idempotencyKey, 'outbox-dlq:outbox:analytics:escalate-1');
    assert.equal(analyticsDlqs[0]!.attemptsMade, MAX_OUTBOX_ATTEMPTS);

    // Exhausted custom/notification outbox escalation can also be retried cleanly
    customFails = false;
    const notifDlqRecord = await env.deadLetterRepo.recordDeadLetter({
      queueName: 'notifications-dispatch',
      idempotencyKey: 'outbox-dlq:manual-replay-1',
      payload: {
        outboxId: (
          await env.notificationRepo.createOutboxEvent({
            eventType: 'analytics.recompute_requested',
            correlationId: 'corr-replay-dlq',
            idempotencyKey: 'outbox:analytics:replay-1',
            payload: { subjectId: 'sub-1', actorId: adminAuth.user.id },
          })
        ).record.id,
        eventType: 'analytics.recompute_requested',
        correlationId: 'corr-replay-dlq',
        originalPayload: { subjectId: 'sub-1', actorId: adminAuth.user.id },
      },
      errorMessage: 'Transient analytics outage',
      attemptsMade: MAX_OUTBOX_ATTEMPTS,
    });

    const replayed = await env.notificationService.retryDeadLetter(
      adminAuth.user,
      notifDlqRecord.id,
      'corr-replay-admin',
    );
    assert.equal(replayed, true);
    await waitFor(
      async () => (await env.deadLetterRepo.listDeadLetters('notifications-dispatch')).length === 0,
      3000,
    );

    await env.jobQueue.close();
  });
});
