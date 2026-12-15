import type { AnalyticsService } from '../services/analytics.service.ts';
import type { AuthService } from '../services/auth.service.ts';
import type { BillingService } from '../services/billing.service.ts';
import type { CbtService } from '../services/cbt.service.ts';
import type { CurriculumService } from '../services/curriculum.service.ts';
import type { ExtractionService } from '../services/extraction.service.ts';
import type { MasteryService } from '../services/mastery.service.ts';
import type { MediaService } from '../services/media.service.ts';
import type { NotificationService } from '../services/notification.service.ts';
import type { PredictionService } from '../services/prediction.service.ts';
import type { QuestionService } from '../services/question.service.ts';
import type { OfflineSyncService } from '../services/sync.service.ts';
import type { PaymentProviderRegistry } from './billing.port.ts';
import type { CachePort } from './cache.port.ts';
import type { EventBus } from './event-bus.port.ts';
import type { JobQueuePort } from './job-queue.port.ts';
import type { Logger } from './logger.port.ts';
import type { ErrorMonitorPort, MetricsPort } from './notifications.port.ts';
import type { RateLimiterFactory } from './security.port.ts';

export type PersistenceBackend = 'postgres' | 'memory';
export type QueueBackend = 'bullmq' | 'in-process';

export interface PersistenceHealthStatus {
  readonly backend: PersistenceBackend;
  readonly status: 'up' | 'in_memory' | 'down';
  readonly healthy: boolean;
}

/**
 * Port-level server composition contract exposed by the DI container
 * to transport delivery modules without exposing infrastructure concretions.
 */
export interface ServerRuntimeContainer {
  readonly logger: Logger;
  readonly eventBus: EventBus;
  readonly cache: CachePort;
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
  readonly metrics: MetricsPort;
  readonly errorMonitor: ErrorMonitorPort;
  readonly paymentProviders: PaymentProviderRegistry;
  readonly createRateLimiter: RateLimiterFactory;
  readonly storageBackend: PersistenceBackend;
  readonly queueBackend: QueueBackend;
  readonly appBaseUrl: string;
  readonly cookieSecureOverride: boolean | null;
  readonly isStrictProduction: boolean;
  checkPersistenceHealth(): Promise<PersistenceHealthStatus>;
  close(): Promise<void>;
}
