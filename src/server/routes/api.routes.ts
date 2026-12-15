import { Router } from 'express';
import type { ServerRuntimeContainer } from '../../application/ports/runtime.port.ts';
import {
  createAttachSessionMiddleware,
  createCsrfProtectionMiddleware,
  createRateLimitMiddleware,
  createRequestMetricsMiddleware,
} from '../middleware/request.middleware.ts';
import { createAuthGovernanceRouter } from './auth-governance.routes.ts';
import { createBillingSyncRouter } from './billing-sync.routes.ts';
import { createCbtIntelligenceRouter } from './cbt-intelligence.routes.ts';
import { createCurriculumRouter } from './curriculum.routes.ts';
import { createMonitoringRouter } from './monitoring.routes.ts';
import { createQuestionsExtractionRouter } from './questions-extraction.routes.ts';

export function createApiV1Router(container: ServerRuntimeContainer): Router {
  const router = Router();
  const { authService, metrics, createRateLimiter } = container;

  const apiRateLimit = createRateLimitMiddleware({
    bucket: 'api',
    maxRequests: 240,
    windowMs: 60_000,
    createLimiter: createRateLimiter,
  });

  router.use(createRequestMetricsMiddleware(metrics));
  router.use(apiRateLimit);
  router.use(createAttachSessionMiddleware(authService));
  router.use(createCsrfProtectionMiddleware(container.appBaseUrl));

  router.use(createMonitoringRouter(container));
  router.use(createAuthGovernanceRouter(container));
  router.use(createCurriculumRouter(container));
  router.use(createQuestionsExtractionRouter(container));
  router.use(createCbtIntelligenceRouter(container));
  router.use(createBillingSyncRouter(container));

  return router;
}
