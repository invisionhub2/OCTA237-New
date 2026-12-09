import crypto from 'node:crypto';
import type {
  AnalyticsRepository,
  AnalyticsPipelinePort,
} from '../../application/ports/analytics.port.ts';
import type {
  AuditLogRepository,
  SessionRepository,
  UserRepository,
} from '../../application/ports/auth.repository.port.ts';
import type {
  BillingRepository,
  PaymentProviderRegistry,
} from '../../application/ports/billing.port.ts';
import type { CachePort } from '../../application/ports/cache.port.ts';
import type { CbtRepository } from '../../application/ports/cbt.port.ts';
import type {
  SubjectRepository,
  SyllabusRepository,
} from '../../application/ports/curriculum.repository.port.ts';
import type { EventBus } from '../../application/ports/event-bus.port.ts';
import type {
  AiClassifierPort,
  ExtractionRepository,
  OcrProviderPort,
} from '../../application/ports/extraction.ports.ts';
import type { JobQueuePort } from '../../application/ports/job-queue.port.ts';
import type { Logger } from '../../application/ports/logger.port.ts';
import type { MasteryRepository } from '../../application/ports/mastery.port.ts';
import type { CloudinaryMediaPort, MediaRepository } from '../../application/ports/media.port.ts';
import type {
  ErrorMonitorPort,
  MetricsPort,
  NotificationProviderPort,
  NotificationRepository,
} from '../../application/ports/notifications.port.ts';
import type { PredictionRepository } from '../../application/ports/prediction.port.ts';
import type { QuestionRepository } from '../../application/ports/questions.repository.port.ts';
import type {
  PersistenceBackend,
  PersistenceHealthStatus,
  ServerRuntimeContainer,
} from '../../application/ports/runtime.port.ts';
import type {
  RateLimiterFactory,
  SecurityCryptoPort,
} from '../../application/ports/security.port.ts';
import type { OfflineSyncRepository } from '../../application/ports/sync.port.ts';
import { AnalyticsService } from '../../application/services/analytics.service.ts';
import { AuthService } from '../../application/services/auth.service.ts';
import { BillingService } from '../../application/services/billing.service.ts';
import { CbtService } from '../../application/services/cbt.service.ts';
import { CurriculumService } from '../../application/services/curriculum.service.ts';
import { ExtractionService } from '../../application/services/extraction.service.ts';
import { MasteryService } from '../../application/services/mastery.service.ts';
import { MediaService } from '../../application/services/media.service.ts';
import { NotificationService } from '../../application/services/notification.service.ts';
import { PredictionService } from '../../application/services/prediction.service.ts';
import { QuestionService } from '../../application/services/question.service.ts';
import { OfflineSyncService } from '../../application/services/sync.service.ts';
import { closeDatabasePool, createDrizzleDb, pingDatabase } from '../../db/index.ts';
import { Role } from '../../domain/auth/rbac.ts';
import { CloudinaryMediaAdapter } from '../adapters/cloudinary-media.adapter.ts';
import { ResendEmailAdapter } from '../adapters/email-provider.adapter.ts';
import { GeminiClassifierAdapter } from '../adapters/gemini-classifier.adapter.ts';
import { LayoutOcrAdapter } from '../adapters/layout-ocr.adapter.ts';
import { PaymentProviderFactory } from '../adapters/payment-providers.adapter.ts';
import { PythonAnalyticsHttpAdapter } from '../adapters/python-analytics.adapter.ts';
import { VersionedMemoryCache } from '../cache/versioned-memory-cache.ts';
import { parseServerConfig } from '../config/server-env.ts';
import { InMemoryEventBus } from '../events/in-memory-event-bus.ts';
import { ConsoleLogger } from '../logging/console-logger.ts';
import { StructuredErrorMonitor } from '../monitoring/error-monitor.ts';
import { MetricsRegistry } from '../monitoring/metrics-registry.ts';
import {
  DrizzleAuditLogRepository,
  DrizzleSessionRepository,
  DrizzleUserRepository,
} from '../persistence/drizzle/auth.repositories.ts';
import {
  DrizzleSubjectRepository,
  DrizzleSyllabusRepository,
} from '../persistence/drizzle/curriculum.repositories.ts';
import {
  DrizzleExtractionRepository,
  DrizzleMediaRepository,
  DrizzleQuestionRepository,
} from '../persistence/drizzle/phase6_8.repositories.ts';
import {
  DrizzleAnalyticsRepository,
  DrizzleBillingRepository,
  DrizzleCbtRepository,
  DrizzleMasteryRepository,
  DrizzleOfflineSyncRepository,
  DrizzlePredictionRepository,
} from '../persistence/drizzle/phase9_14.repositories.ts';
import { DrizzleNotificationRepository } from '../persistence/drizzle/phase15.repositories.ts';
import {
  InMemoryAuditLogRepository,
  InMemoryCurriculumStore,
  InMemorySessionRepository,
  InMemorySubjectRepository,
  InMemorySyllabusRepository,
  InMemoryUserRepository,
} from '../persistence/memory/in-memory.repositories.ts';
import {
  InMemoryExtractionRepository,
  InMemoryMediaRepository,
  InMemoryPhase68Store,
  InMemoryQuestionRepository,
} from '../persistence/memory/phase6_8.memory-repositories.ts';
import {
  InMemoryAnalyticsRepository,
  InMemoryBillingRepository,
  InMemoryCbtRepository,
  InMemoryMasteryRepository,
  InMemoryOfflineSyncRepository,
  InMemoryPhase914Store,
  InMemoryPredictionRepository,
} from '../persistence/memory/phase9_14.memory-repositories.ts';
import { InMemoryNotificationRepository } from '../persistence/memory/phase15.memory-repositories.ts';
import { BullMqJobQueueAdapter } from '../queue/bullmq-job-queue.ts';
import { InProcessJobQueueAdapter } from '../queue/in-process-job-queue.ts';
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} from '../security/password.ts';
import { SlidingWindowRateLimiter } from '../security/rate-limiter.ts';

export type AppContainer = ServerRuntimeContainer;

interface RepositorySet {
  readonly users: UserRepository;
  readonly sessions: SessionRepository;
  readonly auditLogs: AuditLogRepository;
  readonly subjects: SubjectRepository;
  readonly syllabuses: SyllabusRepository;
  readonly questions: QuestionRepository;
  readonly extractionRepo: ExtractionRepository;
  readonly mediaRepo: MediaRepository;
  readonly cbtRepo: CbtRepository;
  readonly analyticsRepo: AnalyticsRepository;
  readonly predictionRepo: PredictionRepository;
  readonly masteryRepo: MasteryRepository;
  readonly billingRepo: BillingRepository;
  readonly syncRepo: OfflineSyncRepository;
  readonly notificationRepo: NotificationRepository;
}

interface ExternalProviderSet {
  readonly ocrProvider: OcrProviderPort;
  readonly aiClassifier: AiClassifierPort;
  readonly cloudinary: CloudinaryMediaPort;
  readonly analyticsPipeline: AnalyticsPipelinePort;
  readonly paymentProviders: PaymentProviderRegistry;
  readonly emailProvider: NotificationProviderPort;
}

interface ApplicationServiceSet {
  readonly authService: AuthService;
  readonly curriculumService: CurriculumService;
  readonly questionService: QuestionService;
  readonly extractionService: ExtractionService;
  readonly mediaService: MediaService;
  readonly cbtService: CbtService;
  readonly analyticsService: AnalyticsService;
  readonly predictionService: PredictionService;
  readonly masteryService: MasteryService;
  readonly billingService: BillingService;
  readonly offlineSyncService: OfflineSyncService;
  readonly notificationService: NotificationService;
}

const nodeCryptoAdapter: SecurityCryptoPort = {
  hashPassword,
  verifyPassword,
  generateSessionToken,
  hashSessionToken,
  generateId: () => crypto.randomUUID(),
};

function buildRepositories(storageBackend: PersistenceBackend): RepositorySet {
  if (storageBackend === 'postgres') {
    const db = createDrizzleDb();
    return {
      users: new DrizzleUserRepository(db),
      sessions: new DrizzleSessionRepository(db),
      auditLogs: new DrizzleAuditLogRepository(db),
      subjects: new DrizzleSubjectRepository(db),
      syllabuses: new DrizzleSyllabusRepository(db),
      questions: new DrizzleQuestionRepository(db),
      extractionRepo: new DrizzleExtractionRepository(db),
      mediaRepo: new DrizzleMediaRepository(db),
      cbtRepo: new DrizzleCbtRepository(db),
      analyticsRepo: new DrizzleAnalyticsRepository(db),
      predictionRepo: new DrizzlePredictionRepository(db),
      masteryRepo: new DrizzleMasteryRepository(db),
      billingRepo: new DrizzleBillingRepository(db),
      syncRepo: new DrizzleOfflineSyncRepository(db),
      notificationRepo: new DrizzleNotificationRepository(db),
    };
  }

  const curriculumStore = new InMemoryCurriculumStore(true);
  const phase68Store = new InMemoryPhase68Store(curriculumStore, true);
  const phase914Store = new InMemoryPhase914Store(curriculumStore, phase68Store, true);

  return {
    users: new InMemoryUserRepository(),
    sessions: new InMemorySessionRepository(),
    auditLogs: new InMemoryAuditLogRepository(),
    subjects: new InMemorySubjectRepository(curriculumStore),
    syllabuses: new InMemorySyllabusRepository(curriculumStore),
    questions: new InMemoryQuestionRepository(phase68Store),
    extractionRepo: new InMemoryExtractionRepository(phase68Store),
    mediaRepo: new InMemoryMediaRepository(phase68Store),
    cbtRepo: new InMemoryCbtRepository(phase914Store),
    analyticsRepo: new InMemoryAnalyticsRepository(phase914Store),
    predictionRepo: new InMemoryPredictionRepository(phase914Store),
    masteryRepo: new InMemoryMasteryRepository(phase914Store),
    billingRepo: new InMemoryBillingRepository(phase914Store),
    syncRepo: new InMemoryOfflineSyncRepository(phase914Store),
    notificationRepo: new InMemoryNotificationRepository(),
  };
}

function buildExternalProviders(logger: Logger): ExternalProviderSet {
  return {
    ocrProvider: new LayoutOcrAdapter(),
    aiClassifier: new GeminiClassifierAdapter(),
    cloudinary: new CloudinaryMediaAdapter(),
    analyticsPipeline: new PythonAnalyticsHttpAdapter(logger),
    paymentProviders: new PaymentProviderFactory(logger),
    emailProvider: new ResendEmailAdapter(logger),
  };
}

function registerDomainEventSubscribers(eventBus: EventBus, logger: Logger): void {
  eventBus.subscribe('curriculum.syllabus_version_published', (event) => {
    logger.info('Published syllabus version event dispatched', {
      subjectCode: event.payload.subjectCode,
      versionLabel: event.payload.versionLabel,
      checksum: event.payload.checksum,
      topicCount: event.payload.topicCount,
      correlationId: event.correlationId,
    });
  });

  eventBus.subscribe('questions.question_version_published', (event) => {
    logger.info('Published question version event dispatched', {
      questionCode: event.payload.questionCode,
      checksum: event.payload.checksum,
      correlationId: event.correlationId,
    });
  });

  eventBus.subscribe('extraction.job_transitioned', (event) => {
    logger.info('Extraction job state transitioned', {
      jobId: event.payload.jobId,
      previousStatus: event.payload.previousStatus,
      nextStatus: event.payload.nextStatus,
      processedSegments: event.payload.processedSegments,
      totalSegments: event.payload.totalSegments,
    });
  });

  eventBus.subscribe('media.asset_processed', (event) => {
    logger.info('Media asset processed via Cloudinary', {
      assetId: event.payload.assetId,
      cloudinaryPublicId: event.payload.cloudinaryPublicId,
    });
  });

  eventBus.subscribe('auth.user_role_changed', (event) => {
    logger.info('User role change event recorded', {
      targetUserId: event.payload.targetUserId,
      previousRole: event.payload.previousRole,
      newRole: event.payload.newRole,
      correlationId: event.correlationId,
    });
  });

  eventBus.subscribe('cbt.exam_graded', (event) => {
    logger.info('CBT exam graded and mastery update dispatched', {
      sessionId: event.payload.sessionId,
      scorePercent: event.payload.scorePercent,
      totalQuestions: event.payload.totalQuestions,
    });
  });

  eventBus.subscribe('billing.subscription_activated', (event) => {
    logger.info('Subscription activated via verified provider webhook', {
      subscriptionId: event.payload.subscriptionId,
      planCode: event.payload.planCode,
      provider: event.payload.provider,
    });
  });
}

function maybeBootstrapMemoryAdmin(
  users: UserRepository,
  storageBackend: PersistenceBackend,
): void {
  if (storageBackend !== 'memory') {
    return;
  }
  const envAdminEmail = process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase();
  const envAdminPassword = process.env.ADMIN_BOOTSTRAP_PASSWORD;
  if (!envAdminEmail || !envAdminPassword || envAdminPassword.length < 8) {
    return;
  }

  void (async () => {
    const existing = await users.findByEmail(envAdminEmail);
    if (existing === null) {
      const hash = await hashPassword(envAdminPassword);
      await users.create({
        email: envAdminEmail,
        fullName: 'Platform Administrator',
        passwordHash: hash,
        role: Role.SUPER_ADMIN,
      });
    }
  })();
}

function buildApplicationServices(params: {
  readonly repos: RepositorySet;
  readonly providers: ExternalProviderSet;
  readonly cache: CachePort;
  readonly eventBus: EventBus;
  readonly jobQueue: JobQueuePort;
  readonly logger: Logger;
  readonly metrics: MetricsPort;
}): ApplicationServiceSet {
  const { repos, providers, cache, eventBus, jobQueue, logger, metrics } = params;

  const authService = new AuthService({
    users: repos.users,
    sessions: repos.sessions,
    auditLogs: repos.auditLogs,
    crypto: nodeCryptoAdapter,
    eventBus,
  });

  const curriculumService = new CurriculumService({
    subjects: repos.subjects,
    syllabuses: repos.syllabuses,
    auditLogs: repos.auditLogs,
    cache,
    eventBus,
    crypto: nodeCryptoAdapter,
  });

  const questionService = new QuestionService({
    questions: repos.questions,
    subjects: repos.subjects,
    syllabuses: repos.syllabuses,
    media: repos.mediaRepo,
    auditLogs: repos.auditLogs,
    eventBus,
    crypto: nodeCryptoAdapter,
  });

  const extractionService = new ExtractionService({
    extractionRepo: repos.extractionRepo,
    subjects: repos.subjects,
    syllabuses: repos.syllabuses,
    questions: repos.questions,
    ocrProvider: providers.ocrProvider,
    aiClassifier: providers.aiClassifier,
    jobQueue,
    auditLogs: repos.auditLogs,
    eventBus,
    crypto: nodeCryptoAdapter,
    logger,
  });

  const mediaService = new MediaService({
    mediaRepo: repos.mediaRepo,
    cloudinary: providers.cloudinary,
    jobQueue,
    auditLogs: repos.auditLogs,
    eventBus,
    crypto: nodeCryptoAdapter,
    logger,
  });

  const billingService = new BillingService({
    billingRepo: repos.billingRepo,
    providers: providers.paymentProviders,
    auditLogs: repos.auditLogs,
    eventBus,
    crypto: nodeCryptoAdapter,
  });

  const cbtService = new CbtService({
    cbtRepo: repos.cbtRepo,
    questionRepo: repos.questions,
    billingService,
    eventBus,
    crypto: nodeCryptoAdapter,
  });

  const analyticsService = new AnalyticsService({
    analyticsRepo: repos.analyticsRepo,
    pipeline: providers.analyticsPipeline,
    subjectRepo: repos.subjects,
    syllabusRepo: repos.syllabuses,
    cache,
    eventBus,
    crypto: nodeCryptoAdapter,
  });

  const predictionService = new PredictionService({
    predictionRepo: repos.predictionRepo,
    analyticsService,
    billingService,
    subjectRepo: repos.subjects,
    syllabusRepo: repos.syllabuses,
    eventBus,
    crypto: nodeCryptoAdapter,
  });

  const masteryService = new MasteryService({
    masteryRepo: repos.masteryRepo,
    predictionRepo: repos.predictionRepo,
    subjectRepo: repos.subjects,
    syllabusRepo: repos.syllabuses,
    cache,
    eventBus,
    crypto: nodeCryptoAdapter,
  });

  const offlineSyncService = new OfflineSyncService({
    syncRepo: repos.syncRepo,
    cbtRepo: repos.cbtRepo,
    cbtService,
    billingService,
    eventBus,
    crypto: nodeCryptoAdapter,
  });

  const notificationService = new NotificationService({
    notificationRepo: repos.notificationRepo,
    provider: providers.emailProvider,
    users: repos.users,
    auditLogs: repos.auditLogs,
    jobQueue,
    eventBus,
    logger,
    onDeliveryOutcome: (ok) => metrics.recordNotificationOutcome(ok),
  });

  return {
    authService,
    curriculumService,
    questionService,
    extractionService,
    mediaService,
    cbtService,
    analyticsService,
    predictionService,
    masteryService,
    billingService,
    offlineSyncService,
    notificationService,
  };
}

function registerWorkersAndSubscribersOnce(services: ApplicationServiceSet): () => void {
  let registered = false;
  return () => {
    if (registered) {
      return;
    }
    registered = true;
    services.extractionService.registerWorker();
    services.mediaService.registerWorker();
    services.masteryService.registerEventListeners();
    services.notificationService.registerWorker();
    services.notificationService.registerEventListeners();
  };
}

/**
 * Authoritative server Dependency Injection composition root.
 * - Validates server runtime configuration via parseServerConfig(process.env)
 * - Enforces PostgreSQL persistence in production and staging (fail-fast ConfigurationError)
 * - Permits in-memory persistence strictly in development/test when DATABASE_URL is absent
 * - Exposes only port abstractions to transport routes and middleware
 */
export function createAppContainer(
  rawEnv: Readonly<Record<string, string | undefined>> = process.env,
): ServerRuntimeContainer {
  const config = parseServerConfig(rawEnv);

  const logger: Logger = new ConsoleLogger(config.logLevel, { service: 'jamb-platform-api' });
  const metrics: MetricsPort = new MetricsRegistry();
  const errorMonitor: ErrorMonitorPort = new StructuredErrorMonitor(logger);
  const eventBus: EventBus = new InMemoryEventBus(logger, () => metrics.recordDomainEvent());
  const cache: CachePort = new VersionedMemoryCache(500);

  const jobQueue: JobQueuePort = config.redisUrl
    ? new BullMqJobQueueAdapter(config.redisUrl, logger)
    : new InProcessJobQueueAdapter(logger);

  const repos = buildRepositories(config.storageBackend);
  const providers = buildExternalProviders(logger);

  registerDomainEventSubscribers(eventBus, logger);
  maybeBootstrapMemoryAdmin(repos.users, config.storageBackend);

  const services = buildApplicationServices({
    repos,
    providers,
    cache,
    eventBus,
    jobQueue,
    logger,
    metrics,
  });

  const ensureWorkersRegistered = registerWorkersAndSubscribersOnce(services);
  ensureWorkersRegistered();

  const createRateLimiter: RateLimiterFactory = (params) => new SlidingWindowRateLimiter(params);

  let closed = false;

  return {
    logger,
    eventBus,
    cache,
    jobQueue,
    ...services,
    metrics,
    errorMonitor,
    paymentProviders: providers.paymentProviders,
    createRateLimiter,
    storageBackend: config.storageBackend,
    queueBackend: jobQueue.backend,
    async checkPersistenceHealth(): Promise<PersistenceHealthStatus> {
      if (config.storageBackend === 'memory') {
        return { backend: 'memory', status: 'in_memory', healthy: true };
      }

      try {
        const up = await pingDatabase();
        return {
          backend: 'postgres',
          status: up ? 'up' : 'down',
          healthy: up,
        };
      } catch {
        return {
          backend: 'postgres',
          status: 'down',
          healthy: false,
        };
      }
    },
    async close(): Promise<void> {
      if (closed) {
        return;
      }
      closed = true;
      await jobQueue.close();
      if (config.storageBackend === 'postgres') {
        await closeDatabasePool();
      }
    },
  };
}
