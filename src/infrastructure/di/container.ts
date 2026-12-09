import crypto from 'node:crypto';
import type { JobQueuePort } from '../../application/ports/job-queue.port.ts';
import { LogLevel, type Logger } from '../../application/ports/logger.port.ts';
import type { SecurityCryptoPort } from '../../application/ports/security.port.ts';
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
import { createDrizzleDb, hasDatabaseUrl } from '../../db/index.ts';
import { Role } from '../../domain/auth/rbac.ts';
import { CloudinaryMediaAdapter } from '../adapters/cloudinary-media.adapter.ts';
import { ResendEmailAdapter } from '../adapters/email-provider.adapter.ts';
import { GeminiClassifierAdapter } from '../adapters/gemini-classifier.adapter.ts';
import { LayoutOcrAdapter } from '../adapters/layout-ocr.adapter.ts';
import { PaymentProviderFactory } from '../adapters/payment-providers.adapter.ts';
import { PythonAnalyticsHttpAdapter } from '../adapters/python-analytics.adapter.ts';
import { VersionedMemoryCache } from '../cache/versioned-memory-cache.ts';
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

export interface AppContainer {
  readonly logger: Logger;
  readonly eventBus: InMemoryEventBus;
  readonly cache: VersionedMemoryCache;
  readonly jobQueue: JobQueuePort;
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
  readonly metricsRegistry: MetricsRegistry;
  readonly errorMonitor: StructuredErrorMonitor;
  readonly paymentProviders: PaymentProviderFactory;
  readonly storageBackend: 'postgres' | 'memory';
  readonly queueBackend: 'bullmq' | 'in-process';
}

const nodeCryptoAdapter: SecurityCryptoPort = {
  hashPassword,
  verifyPassword,
  generateSessionToken,
  hashSessionToken,
  generateId: () => crypto.randomUUID(),
};

/**
 * Dependency Injection composition root.
 * Selects Drizzle ORM (Supabase PostgreSQL) whenever DATABASE_URL is configured,
 * BullMQ + Redis whenever REDIS_URL is configured, and clean in-process ports otherwise.
 */
export function createAppContainer(): AppContainer {
  const minLevel = process.env.NODE_ENV === 'production' ? LogLevel.INFO : LogLevel.DEBUG;
  const logger = new ConsoleLogger(minLevel, { service: 'jamb-platform-api' });
  const metricsRegistry = new MetricsRegistry();
  const errorMonitor = new StructuredErrorMonitor(logger);
  const eventBus = new InMemoryEventBus(logger, () => metricsRegistry.recordDomainEvent());
  const cache = new VersionedMemoryCache(500);

  const usePostgres = hasDatabaseUrl();
  const redisUrl = process.env.REDIS_URL?.trim();
  const jobQueue: JobQueuePort = redisUrl
    ? new BullMqJobQueueAdapter(redisUrl, logger)
    : new InProcessJobQueueAdapter(logger);

  const users = usePostgres
    ? new DrizzleUserRepository(createDrizzleDb())
    : new InMemoryUserRepository();
  const sessions = usePostgres
    ? new DrizzleSessionRepository(createDrizzleDb())
    : new InMemorySessionRepository();
  const auditLogs = usePostgres
    ? new DrizzleAuditLogRepository(createDrizzleDb())
    : new InMemoryAuditLogRepository();

  const memoryStore = usePostgres ? null : new InMemoryCurriculumStore(true);
  const subjects = usePostgres
    ? new DrizzleSubjectRepository(createDrizzleDb())
    : new InMemorySubjectRepository(memoryStore!);
  const syllabuses = usePostgres
    ? new DrizzleSyllabusRepository(createDrizzleDb())
    : new InMemorySyllabusRepository(memoryStore!);

  const phase68Store = usePostgres ? null : new InMemoryPhase68Store(memoryStore!, true);
  const questions = usePostgres
    ? new DrizzleQuestionRepository(createDrizzleDb())
    : new InMemoryQuestionRepository(phase68Store!);
  const extractionRepo = usePostgres
    ? new DrizzleExtractionRepository(createDrizzleDb())
    : new InMemoryExtractionRepository(phase68Store!);
  const mediaRepo = usePostgres
    ? new DrizzleMediaRepository(createDrizzleDb())
    : new InMemoryMediaRepository(phase68Store!);

  const phase914Store = usePostgres
    ? null
    : new InMemoryPhase914Store(memoryStore!, phase68Store!, true);
  const cbtRepo = usePostgres
    ? new DrizzleCbtRepository(createDrizzleDb())
    : new InMemoryCbtRepository(phase914Store!);
  const analyticsRepo = usePostgres
    ? new DrizzleAnalyticsRepository(createDrizzleDb())
    : new InMemoryAnalyticsRepository(phase914Store!);
  const predictionRepo = usePostgres
    ? new DrizzlePredictionRepository(createDrizzleDb())
    : new InMemoryPredictionRepository(phase914Store!);
  const masteryRepo = usePostgres
    ? new DrizzleMasteryRepository(createDrizzleDb())
    : new InMemoryMasteryRepository(phase914Store!);
  const billingRepo = usePostgres
    ? new DrizzleBillingRepository(createDrizzleDb())
    : new InMemoryBillingRepository(phase914Store!);
  const syncRepo = usePostgres
    ? new DrizzleOfflineSyncRepository(createDrizzleDb())
    : new InMemoryOfflineSyncRepository(phase914Store!);
  const notificationRepo = usePostgres
    ? new DrizzleNotificationRepository(createDrizzleDb())
    : new InMemoryNotificationRepository();

  const ocrProvider = new LayoutOcrAdapter();
  const aiClassifier = new GeminiClassifierAdapter();
  const cloudinary = new CloudinaryMediaAdapter();
  const analyticsPipeline = new PythonAnalyticsHttpAdapter(logger);
  const paymentProviders = new PaymentProviderFactory(logger);
  const emailProvider = new ResendEmailAdapter(logger);

  // Wire event-driven subscribers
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

  // Optional environment-driven initial admin bootstrap
  const envAdminEmail = process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase();
  const envAdminPassword = process.env.ADMIN_BOOTSTRAP_PASSWORD;
  if (envAdminEmail && envAdminPassword && envAdminPassword.length >= 8 && !usePostgres) {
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

  const authService = new AuthService({
    users,
    sessions,
    auditLogs,
    crypto: nodeCryptoAdapter,
    eventBus,
  });

  const curriculumService = new CurriculumService({
    subjects,
    syllabuses,
    auditLogs,
    cache,
    eventBus,
    crypto: nodeCryptoAdapter,
  });

  const questionService = new QuestionService({
    questions,
    subjects,
    syllabuses,
    media: mediaRepo,
    auditLogs,
    eventBus,
    crypto: nodeCryptoAdapter,
  });

  const extractionService = new ExtractionService({
    extractionRepo,
    subjects,
    syllabuses,
    questions,
    ocrProvider,
    aiClassifier,
    jobQueue,
    auditLogs,
    eventBus,
    crypto: nodeCryptoAdapter,
    logger,
  });

  const mediaService = new MediaService({
    mediaRepo,
    cloudinary,
    jobQueue,
    auditLogs,
    eventBus,
    crypto: nodeCryptoAdapter,
    logger,
  });

  const billingService = new BillingService({
    billingRepo,
    providers: paymentProviders,
    auditLogs,
    eventBus,
    crypto: nodeCryptoAdapter,
  });

  const cbtService = new CbtService({
    cbtRepo,
    questionRepo: questions,
    billingService,
    eventBus,
    crypto: nodeCryptoAdapter,
  });

  const analyticsService = new AnalyticsService({
    analyticsRepo,
    pipeline: analyticsPipeline,
    subjectRepo: subjects,
    syllabusRepo: syllabuses,
    cache,
    eventBus,
    crypto: nodeCryptoAdapter,
  });

  const predictionService = new PredictionService({
    predictionRepo,
    analyticsService,
    billingService,
    subjectRepo: subjects,
    syllabusRepo: syllabuses,
    eventBus,
    crypto: nodeCryptoAdapter,
  });

  const masteryService = new MasteryService({
    masteryRepo,
    predictionRepo,
    subjectRepo: subjects,
    syllabusRepo: syllabuses,
    cache,
    eventBus,
    crypto: nodeCryptoAdapter,
  });

  const offlineSyncService = new OfflineSyncService({
    syncRepo,
    cbtRepo,
    cbtService,
    billingService,
    eventBus,
    crypto: nodeCryptoAdapter,
  });

  const notificationService = new NotificationService({
    notificationRepo,
    provider: emailProvider,
    users,
    auditLogs,
    jobQueue,
    eventBus,
    logger,
    onDeliveryOutcome: (ok) => metricsRegistry.recordNotificationOutcome(ok),
  });

  extractionService.registerWorker();
  mediaService.registerWorker();
  masteryService.registerEventListeners();
  notificationService.registerWorker();
  notificationService.registerEventListeners();

  return {
    logger,
    eventBus,
    cache,
    jobQueue,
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
    metricsRegistry,
    errorMonitor,
    paymentProviders,
    storageBackend: usePostgres ? 'postgres' : 'memory',
    queueBackend: jobQueue.backend,
  };
}
