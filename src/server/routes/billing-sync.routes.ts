import { Router, type Request } from 'express';
import { z } from 'zod';
import type { ServerRuntimeContainer } from '../../application/ports/runtime.port.ts';
import { Permission } from '../../domain/auth/rbac.ts';
import { AuthorizationError, ValidationError } from '../../domain/errors/app-error.ts';
import { requirePermission } from '../middleware/request.middleware.ts';
import { asyncRoute, parseBody, readParam } from './route-helpers.ts';

const checkoutInitSchema = z.object({
  planCode: z.enum(['utme_pro', 'institutional']),
  provider: z.enum(['paystack', 'flutterwave']),
  idempotencyKey: z.string().trim().min(6).max(128),
  callbackUrl: z.string().url().max(500).optional(),
});

const offlineSyncBatchSchema = z.object({
  operations: z
    .array(
      z.object({
        operationId: z.string().trim().min(4).max(128),
        operationType: z.enum(['CBT_ANSWER_UPSERT', 'CBT_SESSION_SUBMIT', 'STUDY_NOTE_UPSERT']),
        entityId: z.string().trim().min(1).max(128),
        baseVersion: z.number().int().min(0),
        clientTimestamp: z.string().trim().min(4).max(64),
        payload: z.record(z.string(), z.unknown()),
      }),
    )
    .max(50),
});

export function createBillingSyncRouter(container: ServerRuntimeContainer): Router {
  const router = Router();
  const { billingService, offlineSyncService, paymentProviders } = container;

  router.get(
    '/billing/plans',
    asyncRoute(async (_req, res) => {
      const plans = await billingService.listPlans();
      res.json({ data: plans });
    }),
  );

  router.get(
    '/billing/overview',
    requirePermission(Permission.BILLING_READ_OWN),
    asyncRoute(async (req, res) => {
      const overview = await billingService.getBillingOverview(req.actor!);
      res.json({ data: overview });
    }),
  );

  router.post(
    '/billing/checkout',
    requirePermission(Permission.BILLING_CHECKOUT),
    asyncRoute(async (req, res) => {
      const body = parseBody(checkoutInitSchema, req.body, req.correlationId);
      const origin = container.appBaseUrl;
      const result = await billingService.initializeCheckout(
        req.actor!,
        {
          planCode: body.planCode,
          provider: body.provider,
          idempotencyKey: body.idempotencyKey,
          callbackUrl: body.callbackUrl ?? `${origin}/billing/callback`,
        },
        req.correlationId,
      );
      res.status(201).json({ data: result });
    }),
  );

  router.post(
    '/billing/subscription/cancel',
    requirePermission(Permission.BILLING_CHECKOUT),
    asyncRoute(async (req, res) => {
      const updated = await billingService.cancelSubscription(req.actor!, req.correlationId);
      res.json({ data: updated });
    }),
  );

  // Authoritative provider webhook endpoint (NO user auth; cryptographically verified via HMAC/hash)
  router.post(
    '/billing/webhooks/:provider',
    asyncRoute(async (req, res) => {
      const providerParam = readParam(req, 'provider', req.correlationId);
      const provider = providerParam === 'flutterwave' ? 'flutterwave' : 'paystack';
      const rawBody =
        (req as Request & { rawBody?: string }).rawBody ?? JSON.stringify(req.body ?? {});

      const headers: Record<string, string | undefined> = {
        'x-paystack-signature':
          typeof req.headers['x-paystack-signature'] === 'string'
            ? req.headers['x-paystack-signature']
            : undefined,
        'verif-hash':
          typeof req.headers['verif-hash'] === 'string' ? req.headers['verif-hash'] : undefined,
      };

      const outcome = await billingService.processProviderWebhook({
        provider,
        rawBody,
        headers,
        correlationId: req.correlationId,
      });
      res.json({ data: outcome });
    }),
  );

  // Sandbox webhook verification trigger (strictly disabled in production/staging)
  router.post(
    '/billing/sandbox/confirm-webhook',
    requirePermission(Permission.BILLING_CHECKOUT),
    asyncRoute(async (req, res) => {
      if (!paymentProviders.isSandboxAllowed()) {
        throw new AuthorizationError(
          'Sandbox payment webhook simulation is disabled in production and staging.',
          req.correlationId,
        );
      }
      const ref = typeof req.body?.providerReference === 'string' ? req.body.providerReference : '';
      const provider = req.body?.provider === 'flutterwave' ? 'flutterwave' : 'paystack';
      if (!ref) {
        throw new ValidationError('providerReference is required.', undefined, req.correlationId);
      }

      const overview = await billingService.getBillingOverview(req.actor!);
      const matchingTx = overview.transactions.find((t) => t.providerReference === ref);
      if (!matchingTx) {
        throw new ValidationError(
          'Transaction reference not found for your account.',
          undefined,
          req.correlationId,
        );
      }

      const rawPayload = JSON.stringify(
        provider === 'paystack'
          ? {
              event: 'charge.success',
              data: {
                id: `evt_${ref}`,
                reference: ref,
                amount: matchingTx.amountNgnKobo,
                currency: 'NGN',
                status: 'success',
              },
            }
          : {
              event: 'charge.completed',
              data: {
                id: `evt_${ref}`,
                tx_ref: ref,
                amount: Math.round(matchingTx.amountNgnKobo / 100),
                currency: 'NGN',
                status: 'successful',
              },
            },
      );

      const headers: Record<string, string | undefined> =
        provider === 'paystack'
          ? { 'x-paystack-signature': paymentProviders.getPaystackSandboxSignature(rawPayload) }
          : { 'verif-hash': paymentProviders.getFlutterwaveSandboxVerifHash() };

      const outcome = await billingService.processProviderWebhook({
        provider,
        rawBody: rawPayload,
        headers,
        correlationId: req.correlationId,
      });
      res.json({ data: outcome });
    }),
  );

  router.get(
    '/sync/notes',
    requirePermission(Permission.OFFLINE_SYNC),
    asyncRoute(async (req, res) => {
      const notes = await offlineSyncService.listStudyNotes(req.actor!, req.correlationId);
      res.json({ data: notes });
    }),
  );

  router.post(
    '/sync/batch',
    requirePermission(Permission.OFFLINE_SYNC),
    asyncRoute(async (req, res) => {
      const body = parseBody(offlineSyncBatchSchema, req.body, req.correlationId);
      const result = await offlineSyncService.processOutboxBatch(
        req.actor!,
        body.operations,
        req.correlationId,
      );
      res.json({ data: result });
    }),
  );

  return router;
}
