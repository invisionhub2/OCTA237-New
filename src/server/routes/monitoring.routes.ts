import { Router } from 'express';
import type { ServerRuntimeContainer } from '../../application/ports/runtime.port.ts';
import { Permission } from '../../domain/auth/rbac.ts';
import { requirePermission } from '../middleware/request.middleware.ts';
import { asyncRoute, readParam } from './route-helpers.ts';

export function createMonitoringRouter(container: ServerRuntimeContainer): Router {
  const router = Router();
  const { notificationService, metrics, errorMonitor } = container;

  router.get(
    '/health',
    asyncRoute(async (_req, res) => {
      const queue = await container.jobQueue.getHealth();
      res.json({
        status: 'ok',
        storageBackend: container.storageBackend,
        queueBackend: queue.backend,
        timestamp: new Date().toISOString(),
      });
    }),
  );

  router.get(
    '/ready',
    asyncRoute(async (_req, res) => {
      const [persistence, queue] = await Promise.all([
        container.checkPersistenceHealth(),
        container.jobQueue.getHealth(),
      ]);
      const ready = persistence.healthy && queue.activeWorkers >= 1;
      res.status(ready ? 200 : 503).json({
        status: ready ? 'ready' : 'degraded',
        checks: {
          persistenceBackend: persistence.backend,
          database: persistence.status,
          queueBackend: queue.backend,
          activeWorkers: queue.activeWorkers,
          deadLetterCount: queue.deadLetterCount,
        },
        timestamp: new Date().toISOString(),
      });
    }),
  );

  router.get(
    '/notifications',
    requirePermission(Permission.NOTIFICATION_READ),
    asyncRoute(async (req, res) => {
      const result = await notificationService.listUserNotifications(
        req.actor!,
        40,
        req.correlationId,
      );
      res.json({ data: result });
    }),
  );

  router.post(
    '/notifications/:notificationId/read',
    requirePermission(Permission.NOTIFICATION_READ),
    asyncRoute(async (req, res) => {
      const id = readParam(req, 'notificationId', req.correlationId);
      const updated = await notificationService.markNotificationRead(
        req.actor!,
        id,
        req.correlationId,
      );
      res.json({ data: updated });
    }),
  );

  router.get(
    '/monitoring/metrics',
    requirePermission(Permission.MONITORING_READ),
    asyncRoute(async (req, res) => {
      if (req.query.format === 'prometheus') {
        res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
        res.send(metrics.toPrometheusText());
        return;
      }

      const [queue, deliveryOverview] = await Promise.all([
        container.jobQueue.getHealth(),
        notificationService.listRecentDeliveries(req.actor!, 40, req.correlationId),
      ]);
      res.json({
        data: {
          storageBackend: container.storageBackend,
          queue,
          metrics: metrics.getSnapshot(),
          recentErrors: errorMonitor.listRecentErrors(15),
          totalCapturedErrors: errorMonitor.getTotalCapturedCount(),
          pendingOutboxCount: deliveryOverview.pendingOutboxCount,
          recentDeliveries: deliveryOverview.deliveries,
          notificationDeadLetters: deliveryOverview.deadLetters,
        },
      });
    }),
  );

  router.post(
    '/monitoring/outbox/flush',
    requirePermission(Permission.MONITORING_ADMIN),
    asyncRoute(async (req, res) => {
      const outcome = await notificationService.flushPendingOutbox(req.actor!, req.correlationId);
      res.json({ data: outcome });
    }),
  );

  router.post(
    '/monitoring/dlq/:deadLetterId/retry',
    requirePermission(Permission.MONITORING_ADMIN),
    asyncRoute(async (req, res) => {
      const deadLetterId = readParam(req, 'deadLetterId', req.correlationId);
      const requeued = await notificationService.retryDeadLetter(
        req.actor!,
        deadLetterId,
        req.correlationId,
      );
      res.json({ data: { requeued } });
    }),
  );

  return router;
}
