import type { ServerRuntimeContainer } from '../../application/ports/runtime.port.ts';
import { closeDatabasePool, pingDatabase } from '../../db/index.ts';
import { parseServerConfig, type ServerRawEnvSource } from '../config/server-env.ts';
import { RedisRateLimiter } from '../security/redis-rate-limiter.ts';
import { SlidingWindowRateLimiter } from '../security/rate-limiter.ts';
import { buildExternalProviders } from './builders/provider.builder.ts';
import { buildRepositories } from './builders/repository.builder.ts';
import { buildApplicationServices } from './builders/service.builder.ts';
import { registerWorkersAndSubscribersOnce } from './builders/worker.builder.ts';

export type AppContainer = ServerRuntimeContainer;

/**
 * Authoritative Server Composition Root.
 * Delegates repository, provider, service, and worker construction to dedicated builders
 * while honoring fail-fast ServerRuntimeConfig semantics.
 */
export function createAppContainer(rawEnv: ServerRawEnvSource = process.env): AppContainer {
  const config = parseServerConfig(rawEnv);
  const repos = buildRepositories(config.storageBackend === 'postgres', rawEnv);
  const providers = buildExternalProviders(config);
  const services = buildApplicationServices(repos, providers);

  registerWorkersAndSubscribersOnce(services);

  let closed = false;

  return {
    logger: providers.logger,
    eventBus: providers.eventBus,
    cache: providers.cache,
    jobQueue: providers.jobQueue,
    errorMonitor: providers.errorMonitor,
    metrics: providers.metrics,
    paymentProviders: providers.paymentProviders,
    createRateLimiter: (params) =>
      config.redisUrl
        ? new RedisRateLimiter({ redisUrl: config.redisUrl, ...params })
        : new SlidingWindowRateLimiter(params),
    storageBackend: repos.storageBackend,
    queueBackend: providers.queueBackend,

    authService: services.authService,
    curriculumService: services.curriculumService,
    questionService: services.questionService,
    extractionService: services.extractionService,
    mediaService: services.mediaService,
    cbtService: services.cbtService,
    analyticsService: services.analyticsService,
    predictionService: services.predictionService,
    masteryService: services.masteryService,
    billingService: services.billingService,
    offlineSyncService: services.offlineSyncService,
    notificationService: services.notificationService,

    async checkPersistenceHealth() {
      if (repos.storageBackend === 'memory') {
        return {
          backend: 'memory' as const,
          status: 'in_memory' as const,
          healthy: true,
        };
      }
      try {
        const up = await pingDatabase();
        return {
          backend: 'postgres' as const,
          status: up ? ('up' as const) : ('down' as const),
          healthy: up,
        };
      } catch {
        return {
          backend: 'postgres' as const,
          status: 'down' as const,
          healthy: false,
        };
      }
    },

    async close() {
      if (closed) {
        return;
      }
      closed = true;
      await providers.jobQueue.close();
      if (repos.storageBackend === 'postgres') {
        await closeDatabasePool();
      }
    },
  };
}
