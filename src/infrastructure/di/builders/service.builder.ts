import crypto from 'node:crypto';
import { AnalyticsService } from '../../../application/services/analytics.service.ts';
import { AuthService } from '../../../application/services/auth.service.ts';
import { BillingService } from '../../../application/services/billing.service.ts';
import { CbtService } from '../../../application/services/cbt.service.ts';
import { CurriculumService } from '../../../application/services/curriculum.service.ts';
import { ExtractionService } from '../../../application/services/extraction.service.ts';
import { MasteryService } from '../../../application/services/mastery.service.ts';
import { MediaService } from '../../../application/services/media.service.ts';
import { NotificationService } from '../../../application/services/notification.service.ts';
import { PredictionService } from '../../../application/services/prediction.service.ts';
import { QuestionService } from '../../../application/services/question.service.ts';
import { OfflineSyncService } from '../../../application/services/sync.service.ts';
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} from '../../security/password.ts';
import type { ServerRuntimeConfig } from '../../config/server-env.ts';
import type { ProviderBundle } from './provider.builder.ts';
import type { RepositoryBundle } from './repository.builder.ts';

export interface ServiceBundle {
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

export function buildApplicationServices(
  repos: RepositoryBundle,
  providers: ProviderBundle,
  config?: Pick<ServerRuntimeConfig, 'appBaseUrl' | 'isStrictProduction'>,
): ServiceBundle {
  const cryptoPort = {
    hashPassword,
    verifyPassword,
    generateSessionToken,
    hashSessionToken,
    generateId: () => crypto.randomUUID(),
  };

  const authService = new AuthService({
    users: repos.users,
    sessions: repos.sessions,
    auditLogs: repos.auditLogs,
    verificationTokens: repos.verificationTokens,
    unitOfWork: repos.authUnitOfWork,
    emailProvider: providers.emailProvider,
    appBaseUrl: config?.appBaseUrl ?? 'http://localhost:3000',
    isSandboxEnvironment: !(config?.isStrictProduction ?? false),
    crypto: cryptoPort,
    eventBus: providers.eventBus,
  });

  const curriculumService = new CurriculumService({
    subjects: repos.subjects,
    syllabuses: repos.syllabuses,
    auditLogs: repos.auditLogs,
    cache: providers.cache,
    eventBus: providers.eventBus,
    crypto: cryptoPort,
  });

  const questionService = new QuestionService({
    questions: repos.questions,
    subjects: repos.subjects,
    syllabuses: repos.syllabuses,
    media: repos.media,
    auditLogs: repos.auditLogs,
    eventBus: providers.eventBus,
    crypto: cryptoPort,
  });

  const extractionService = new ExtractionService({
    extractionRepo: repos.extraction,
    subjects: repos.subjects,
    syllabuses: repos.syllabuses,
    questions: repos.questions,
    ocrProvider: providers.ocrProvider,
    aiClassifier: providers.aiClassifier,
    documentStorage: providers.documentStorage,
    jobQueue: providers.jobQueue,
    auditLogs: repos.auditLogs,
    eventBus: providers.eventBus,
    crypto: cryptoPort,
    logger: providers.logger,
  });

  const mediaService = new MediaService({
    mediaRepo: repos.media,
    cloudinary: providers.mediaAdapter,
    jobQueue: providers.jobQueue,
    auditLogs: repos.auditLogs,
    eventBus: providers.eventBus,
    crypto: cryptoPort,
    logger: providers.logger,
  });

  const billingService = new BillingService({
    billingRepo: repos.billing,
    providers: providers.paymentProviders,
    auditLogs: repos.auditLogs,
    eventBus: providers.eventBus,
    crypto: cryptoPort,
  });

  const cbtService = new CbtService({
    cbtRepo: repos.cbt,
    questionRepo: repos.questions,
    billingService,
    eventBus: providers.eventBus,
    crypto: cryptoPort,
    auditLogs: repos.auditLogs,
    subjectRepo: repos.subjects,
  });

  const analyticsService = new AnalyticsService({
    analyticsRepo: repos.analytics,
    pipeline: providers.analyticsPipeline,
    subjectRepo: repos.subjects,
    syllabusRepo: repos.syllabuses,
    cache: providers.cache,
    eventBus: providers.eventBus,
    crypto: cryptoPort,
    jobQueue: providers.jobQueue,
    logger: providers.logger,
    notificationRepo: repos.notifications,
  });

  const predictionService = new PredictionService({
    predictionRepo: repos.prediction,
    analyticsService,
    billingService,
    subjectRepo: repos.subjects,
    syllabusRepo: repos.syllabuses,
    eventBus: providers.eventBus,
    crypto: cryptoPort,
  });

  const masteryService = new MasteryService({
    masteryRepo: repos.mastery,
    predictionRepo: repos.prediction,
    subjectRepo: repos.subjects,
    syllabusRepo: repos.syllabuses,
    cache: providers.cache,
    eventBus: providers.eventBus,
    crypto: cryptoPort,
  });

  const offlineSyncService = new OfflineSyncService({
    syncRepo: repos.sync,
    cbtRepo: repos.cbt,
    cbtService,
    billingService,
    eventBus: providers.eventBus,
    crypto: cryptoPort,
  });

  const notificationService = new NotificationService({
    notificationRepo: repos.notifications,
    provider: providers.emailProvider,
    users: repos.users,
    auditLogs: repos.auditLogs,
    jobQueue: providers.jobQueue,
    eventBus: providers.eventBus,
    logger: providers.logger,
    deadLetterRepo: repos.deadLetters,
    errorMonitor: providers.errorMonitor,
    onDeliveryOutcome: (succeeded) => {
      providers.metrics.recordNotificationOutcome(succeeded);
    },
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
