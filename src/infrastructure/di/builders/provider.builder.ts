import type { AnalyticsPipelinePort } from '../../../application/ports/analytics.port.ts';
import type { PaymentProviderRegistry } from '../../../application/ports/billing.port.ts';
import type { CachePort } from '../../../application/ports/cache.port.ts';
import type { EventBus } from '../../../application/ports/event-bus.port.ts';
import type {
  AiClassifierPort,
  OcrProviderPort,
} from '../../../application/ports/extraction.ports.ts';
import type { JobQueuePort } from '../../../application/ports/job-queue.port.ts';
import type { Logger } from '../../../application/ports/logger.port.ts';
import type { CloudinaryMediaPort } from '../../../application/ports/media.port.ts';
import type { NotificationProviderPort } from '../../../application/ports/notifications.port.ts';
import type { QueueBackend } from '../../../application/ports/runtime.port.ts';
import { CloudinaryMediaAdapter } from '../../adapters/cloudinary-media.adapter.ts';
import { ResendEmailAdapter } from '../../adapters/email-provider.adapter.ts';
import { GeminiClassifierAdapter } from '../../adapters/gemini-classifier.adapter.ts';
import { LayoutOcrAdapter } from '../../adapters/layout-ocr.adapter.ts';
import { PaymentProviderFactory } from '../../adapters/payment-providers.adapter.ts';
import { PythonAnalyticsHttpAdapter } from '../../adapters/python-analytics.adapter.ts';
import { VersionedMemoryCache } from '../../cache/versioned-memory-cache.ts';
import type { ServerRuntimeConfig } from '../../config/server-env.ts';
import { InMemoryEventBus } from '../../events/in-memory-event-bus.ts';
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
  readonly queueBackend: QueueBackend;
}

export function buildExternalProviders(config: ServerRuntimeConfig): ProviderBundle {
  const logger = new ConsoleLogger(config.logLevel, {
    service: 'api',
    env: config.env,
  });
  const metrics = new MetricsRegistry();
  const errorMonitor = new StructuredErrorMonitor(logger);
  const eventBus = new InMemoryEventBus(logger, () => metrics.recordDomainEvent());
  const cache = new VersionedMemoryCache(1000);

  const useRedis = Boolean(
    config.redisUrl &&
    (config.redisUrl.startsWith('redis://') || config.redisUrl.startsWith('rediss://')),
  );

  const jobQueue: JobQueuePort =
    useRedis && config.redisUrl
      ? new BullMqJobQueueAdapter(config.redisUrl, logger)
      : new InProcessJobQueueAdapter(logger);

  const paymentProviders = new PaymentProviderFactory(logger);
  const analyticsPipeline = new PythonAnalyticsHttpAdapter(logger);
  const emailProvider = new ResendEmailAdapter(logger);
  const mediaAdapter = new CloudinaryMediaAdapter();
  const aiClassifier = new GeminiClassifierAdapter();
  const ocrProvider = new LayoutOcrAdapter();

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
    queueBackend: jobQueue.backend,
  };
}
