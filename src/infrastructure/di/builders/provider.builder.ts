import type { AnalyticsPipelinePort } from '../../../application/ports/analytics.port.ts';
import type { PaymentProviderRegistry } from '../../../application/ports/billing.port.ts';
import type { CachePort } from '../../../application/ports/cache.port.ts';
import type { EventBus } from '../../../application/ports/event-bus.port.ts';
import type {
  AiClassifierPort,
  DocumentStoragePort,
  OcrProviderPort,
} from '../../../application/ports/extraction.ports.ts';
import type {
  JobDeadLetterRepository,
  JobQueuePort,
} from '../../../application/ports/job-queue.port.ts';
import type { Logger } from '../../../application/ports/logger.port.ts';
import type { CloudinaryMediaPort } from '../../../application/ports/media.port.ts';
import type { NotificationProviderPort } from '../../../application/ports/notifications.port.ts';
import type { QueueBackend } from '../../../application/ports/runtime.port.ts';
import { CloudinaryMediaAdapter } from '../../adapters/cloudinary-media.adapter.ts';
import {
  FilesystemDocumentStorageAdapter,
  InMemoryDocumentStorageAdapter,
} from '../../adapters/document-storage.adapter.ts';
import { ResendEmailAdapter } from '../../adapters/email-provider.adapter.ts';
import { GeminiClassifierAdapter } from '../../adapters/gemini-classifier.adapter.ts';
import { LayoutOcrAdapter } from '../../adapters/layout-ocr.adapter.ts';
import { PaymentProviderFactory } from '../../adapters/payment-providers.adapter.ts';
import { PythonAnalyticsHttpAdapter } from '../../adapters/python-analytics.adapter.ts';
import { RedisVersionedCache } from '../../cache/redis-versioned-cache.ts';
import { VersionedMemoryCache } from '../../cache/versioned-memory-cache.ts';
import type { ServerRawEnvSource, ServerRuntimeConfig } from '../../config/server-env.ts';
import { InMemoryEventBus } from '../../events/in-memory-event-bus.ts';
import { RedisEventBus } from '../../events/redis-event-bus.ts';
import { ConsoleLogger } from '../../logging/console-logger.ts';
import { StructuredErrorMonitor } from '../../monitoring/error-monitor.ts';
import { MetricsRegistry } from '../../monitoring/metrics-registry.ts';
import { BullMqJobQueueAdapter } from '../../queue/bullmq-job-queue.ts';
import { InProcessJobQueueAdapter } from '../../queue/in-process-job-queue.ts';

export interface ProviderBundle {
  readonly logger: Logger;
  readonly metrics: MetricsRegistry;
  readonly errorMonitor: StructuredErrorMonitor;
  readonly eventBus: EventBus;
  readonly cache: CachePort;
  readonly jobQueue: JobQueuePort;
  readonly paymentProviders: PaymentProviderRegistry;
  readonly analyticsPipeline: AnalyticsPipelinePort;
  readonly emailProvider: NotificationProviderPort;
  readonly mediaAdapter: CloudinaryMediaPort;
  readonly aiClassifier: AiClassifierPort;
  readonly ocrProvider: OcrProviderPort;
  readonly documentStorage: DocumentStoragePort;
  readonly queueBackend: QueueBackend;
  close(): Promise<void>;
}

export function buildExternalProviders(
  config: ServerRuntimeConfig,
  deadLetterRepo?: JobDeadLetterRepository,
  rawEnv: ServerRawEnvSource = process.env,
): ProviderBundle {
  const logger = new ConsoleLogger(config.logLevel, {
    service: 'api',
    env: config.env,
  });
  const metrics = new MetricsRegistry();
  const errorMonitor = new StructuredErrorMonitor(logger);

  const redisUrl = config.redisUrl;
  const redisCache = redisUrl ? new RedisVersionedCache(redisUrl, logger) : null;
  const redisBus = redisUrl
    ? new RedisEventBus(redisUrl, logger, () => metrics.recordDomainEvent())
    : null;

  const eventBus: EventBus =
    redisBus ?? new InMemoryEventBus(logger, () => metrics.recordDomainEvent());
  const cache: CachePort = redisCache ?? new VersionedMemoryCache(1000);
  const jobQueue: JobQueuePort = redisUrl
    ? new BullMqJobQueueAdapter(redisUrl, logger, deadLetterRepo, {
        requirePersistentDlq: config.isStrictProduction,
      })
    : new InProcessJobQueueAdapter(logger, deadLetterRepo, {
        requirePersistentDlq: config.isStrictProduction,
      });

  const paymentProviders = new PaymentProviderFactory(logger, config.isStrictProduction, rawEnv);
  const analyticsPipeline = new PythonAnalyticsHttpAdapter(logger);
  const emailProvider = new ResendEmailAdapter(logger, config.isStrictProduction);
  const mediaAdapter = new CloudinaryMediaAdapter();
  const aiClassifier = new GeminiClassifierAdapter();
  const ocrProvider = new LayoutOcrAdapter();
  const documentStorage: DocumentStoragePort =
    config.storageBackend === 'postgres'
      ? new FilesystemDocumentStorageAdapter()
      : new InMemoryDocumentStorageAdapter();

  return {
    logger,
    metrics,
    errorMonitor,
    eventBus,
    cache,
    jobQueue,
    paymentProviders,
    analyticsPipeline,
    emailProvider,
    mediaAdapter,
    aiClassifier,
    ocrProvider,
    documentStorage,
    queueBackend: jobQueue.backend,
    async close() {
      await jobQueue.close();
      await Promise.all([
        redisBus ? redisBus.close() : Promise.resolve(),
        redisCache ? redisCache.close() : Promise.resolve(),
      ]);
    },
  };
}
