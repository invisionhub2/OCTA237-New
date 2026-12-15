import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { LogLevel } from '../../src/application/ports/logger.port.ts';
import { AuthService } from '../../src/application/services/auth.service.ts';
import { BillingService } from '../../src/application/services/billing.service.ts';
import { CbtService } from '../../src/application/services/cbt.service.ts';
import { CurriculumService } from '../../src/application/services/curriculum.service.ts';
import { QuestionService } from '../../src/application/services/question.service.ts';
import { Role } from '../../src/domain/auth/rbac.ts';
import { ExamMode } from '../../src/domain/cbt/entities.ts';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
} from '../../src/domain/errors/app-error.ts';
import { QuestionDifficulty } from '../../src/domain/questions/entities.ts';
import { PaymentProviderFactory } from '../../src/infrastructure/adapters/payment-providers.adapter.ts';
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
  InMemoryBillingRepository,
  InMemoryCbtRepository,
  InMemoryPhase914Store,
} from '../../src/infrastructure/persistence/memory/phase9_14.memory-repositories.ts';
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} from '../../src/infrastructure/security/password.ts';

function setupCbtTestApp() {
  const logger = new ConsoleLogger(LogLevel.ERROR);
  const eventBus = new InMemoryEventBus(logger);
  const cache = new VersionedMemoryCache(100);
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
  const billingRepo = new InMemoryBillingRepository(phase914Store);
  const paymentProviders = new PaymentProviderFactory(logger);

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
    auditLogs,
    subjectRepo: subjects,
  });

  return {
    authService,
    curriculumService,
    questionService,
    billingService,
    cbtService,
    auditLogs,
    phase914Store,
  };
}

describe('Stage 5 — CBT Pool Completeness, Atomic Daily Quota & Admin Config CRUD', () => {
  it('supports >100 published questions without cap and rejects insufficient pools explicitly', async () => {
    const app = setupCbtTestApp();
    const meta = { ipAddress: '127.0.0.1', userAgent: 'node-test', correlationId: 'corr-s5-1' };

    const admin = (
      await app.authService.bootstrapFirstAdmin(
        {
          email: 'admin-s5@jamb.edu.ng',
          fullName: 'Admin Examiner',
          password: 'StrongPassword123!',
        },
        meta,
      )
    ).user;
    const student = (
      await app.authService.register(
        {
          email: 'student-s5@jamb.edu.ng',
          fullName: 'Candidate Five',
          password: 'StrongPassword123!',
        },
        meta,
      )
    ).user;

    const subjectPage = await app.curriculumService.listSubjects({ limit: 10, actor: admin });
    const eco = subjectPage.items.find((s) => s.code === 'ECO')!;
    assert.ok(eco);

    // Seed 120 additional published Economics questions (total >= 121)
    for (let i = 1; i <= 120; i += 1) {
      const created = await app.questionService.createQuestion(
        admin,
        {
          questionCode: `ECO-S5-${String(i).padStart(3, '0')}`,
          subjectId: eco.id,
          syllabusVersionId: eco.publishedVersionId ?? null,
          topicId: null,
          examYear: 2024,
          paperType: 'UTME',
          difficulty: QuestionDifficulty.MEDIUM,
          sourceProvenance: 'Stage 5 verification pool',
          versionLabel: '2024.1',
          sourceBlocks: [{ id: `src-${i}`, type: 'text', text: `Economics pool item ${i}` }],
          stemBlocks: [
            {
              id: `stem-${i}`,
              type: 'text',
              text: `Economics question ${i}: define opportunity cost.`,
            },
          ],
          options: [
            {
              key: 'A',
              blocks: [{ id: `opt-a-${i}`, type: 'text', text: 'Next best alternative forgone' }],
            },
            { key: 'B', blocks: [{ id: `opt-b-${i}`, type: 'text', text: 'Total sunk cost' }] },
            { key: 'C', blocks: [{ id: `opt-c-${i}`, type: 'text', text: 'Marginal tax rate' }] },
            { key: 'D', blocks: [{ id: `opt-d-${i}`, type: 'text', text: 'Nominal GDP' }] },
          ],
          correctOption: 'A',
          explanationBlocks: [
            { id: `exp-${i}`, type: 'text', text: 'Standard microeconomics definition.' },
          ],
        },
        `corr-q-${i}`,
      );
      await app.questionService.publishVersion(
        admin,
        created.activeVersion.id,
        created.activeVersion.lockVersion,
        `corr-pub-${i}`,
      );
    }

    // Student cannot create ExamConfig
    await assert.rejects(
      () =>
        app.cbtService.createExamConfig(student, {
          slug: 'eco-115-forbidden',
          title: 'Unauthorized Config',
          subjectId: eco.id,
          mode: ExamMode.TIMED_MOCK,
          durationSeconds: 3600,
          questionCount: 115,
          passMarkPercent: 50,
        }),
      (err: unknown) => err instanceof AuthorizationError,
    );

    // Admin creates 115-question config (>100 cap) -> student receives full 115 questions
    const cfg115 = await app.cbtService.createExamConfig(admin, {
      slug: 'eco-115-full-mock',
      title: 'Economics 115-Item Marathon',
      subjectId: eco.id,
      mode: ExamMode.TIMED_MOCK,
      durationSeconds: 5400,
      questionCount: 115,
      passMarkPercent: 55,
    });
    assert.equal(cfg115.questionCount, 115);

    const session115 = await app.cbtService.startExamSession(student, {
      configId: cfg115.id,
      selectionSeed: 'seed-115',
    });
    assert.equal(session115.items.length, 115);

    // Offline pack export also includes full >50 pool
    const offlinePack = await app.cbtService.exportOfflinePack(student, eco.id);
    assert.ok(offlinePack.questions.length >= 121);

    // Insufficient pool throws ConflictError instead of returning an undersized session
    const cfgOversized = await app.cbtService.createExamConfig(admin, {
      slug: 'eco-200-insufficient',
      title: 'Economics 200-Item Impossible Mock',
      subjectId: eco.id,
      mode: ExamMode.DIAGNOSTIC,
      durationSeconds: 3600,
      questionCount: 200,
      passMarkPercent: 50,
    });

    await assert.rejects(
      () =>
        app.cbtService.startExamSession(student, {
          configId: cfgOversized.id,
          selectionSeed: 'seed-oversized',
        }),
      (err: unknown) => err instanceof ConflictError && err.message.includes('200 required'),
    );

    // Admin can toggle active status and filter inactive configs from student view
    const deactivated = await app.cbtService.updateExamConfig(admin, cfg115.id, {
      isActive: false,
      title: 'Economics 115-Item Marathon (Paused)',
    });
    assert.equal(deactivated.isActive, false);

    const studentConfigs = await app.cbtService.listExamConfigs(student, eco.id);
    assert.equal(
      studentConfigs.some((c) => c.id === cfg115.id),
      false,
    );

    const adminConfigs = await app.cbtService.listExamConfigs(admin, eco.id, true);
    assert.equal(
      adminConfigs.some((c) => c.id === cfg115.id && !c.isActive),
      true,
    );

    await assert.rejects(
      () => app.cbtService.startExamSession(student, { configId: cfg115.id }),
      (err: unknown) => err instanceof NotFoundError,
    );

    const audits = await app.auditLogs.listPaginated({ limit: 20, resourceType: 'exam_config' });
    assert.ok(audits.items.some((a) => a.action === 'cbt.exam_config_created'));
    assert.ok(audits.items.some((a) => a.action === 'cbt.exam_config_updated'));
    assert.equal(admin.role, Role.SUPER_ADMIN);
  });

  it('enforces daily CBT session quota atomically under parallel session start requests', async () => {
    const app = setupCbtTestApp();
    const meta = { ipAddress: '127.0.0.1', userAgent: 'node-test', correlationId: 'corr-quota' };

    const student = (
      await app.authService.register(
        {
          email: 'quota-racer@jamb.edu.ng',
          fullName: 'Quota Racer',
          password: 'StrongPassword123!',
        },
        meta,
      )
    ).user;

    const configs = await app.cbtService.listExamConfigs(student);
    assert.ok(configs.length > 0);
    const configId = configs[0]!.id;

    // Free plan allows 3 sessions/day. Fire 6 parallel start requests.
    const outcomes = await Promise.allSettled(
      Array.from({ length: 6 }, (_, idx) =>
        app.cbtService.startExamSession(student, {
          configId,
          selectionSeed: `parallel-seed-${idx}`,
        }),
      ),
    );

    const created = outcomes.filter((r) => r.status === 'fulfilled');
    const rejected = outcomes.filter((r) => r.status === 'rejected');
    assert.equal(created.length, 5);
    assert.equal(rejected.length, 1);
    assert.ok(rejected.every((r) => r.reason instanceof AuthorizationError));
  });
});
