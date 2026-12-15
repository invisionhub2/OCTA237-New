import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createAppContainer, type AppContainer } from '../../src/infrastructure/di/container.ts';
import {
  correlationIdMiddleware,
  createErrorHandlerMiddleware,
  securityHeadersMiddleware,
} from '../../src/server/middleware/request.middleware.ts';
import { createApiV1Router } from '../../src/server/routes/api.routes.ts';

describe('Phase 16 — HTTP API Contract & Security Boundary Suite', () => {
  let server: http.Server;
  let baseUrl = '';
  let container: AppContainer;
  let adminToken = '';
  let studentToken = '';

  const prevNodeEnv = process.env.NODE_ENV;
  const prevDbUrl = process.env.DATABASE_URL;
  const prevRedisUrl = process.env.REDIS_URL;

  before(async () => {
    // Run against deterministic clean in-memory container during test execution
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = '';
    process.env.REDIS_URL = '';
    container = createAppContainer();

    const app = express();
    app.use(securityHeadersMiddleware);
    app.use(correlationIdMiddleware);
    app.use(
      express.json({
        limit: '2mb',
        verify: (req, _res, buf) => {
          (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
        },
      }),
    );
    app.use('/api/v1', createApiV1Router(container));
    app.use(createErrorHandlerMiddleware(container.logger, container.errorMonitor));

    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;

    // Bootstrap admin and register a student over HTTP contract
    const adminRes = await fetch(`${baseUrl}/auth/bootstrap-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'contract-admin@jamb.edu.ng',
        password: 'ContractPassword123!',
        fullName: 'Contract Admin',
      }),
    });
    assert.equal(adminRes.status, 201);
    const adminJson = (await adminRes.json()) as { data: { token: string } };
    adminToken = adminJson.data.token;

    const studentRes = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'contract-student@jamb.edu.ng',
        password: 'StudentPassword123!',
        fullName: 'Contract Student',
      }),
    });
    assert.equal(studentRes.status, 201);
    const studentJson = (await studentRes.json()) as { data: { token: string } };
    studentToken = studentJson.data.token;
  });

  after(async () => {
    await container.close();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    process.env.NODE_ENV = prevNodeEnv;
    process.env.DATABASE_URL = prevDbUrl;
    process.env.REDIS_URL = prevRedisUrl;
  });

  it('serves /health and /ready probes with security and correlation headers', async () => {
    const res = await fetch(`${baseUrl}/health`, {
      headers: { 'X-Correlation-Id': 'qa-contract-probe-01' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-correlation-id'), 'qa-contract-probe-01');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');

    const body = (await res.json()) as { status: string; queueBackend: string };
    assert.equal(body.status, 'ok');
    assert.equal(body.queueBackend, 'in-process');

    const readyRes = await fetch(`${baseUrl}/ready`);
    assert.equal(readyRes.status, 200);
    const readyBody = (await readyRes.json()) as {
      status: string;
      checks: { persistenceBackend: string; database: string; activeWorkers: number };
    };
    assert.equal(readyBody.status, 'ready');
    assert.equal(readyBody.checks.persistenceBackend, 'memory');
    assert.equal(readyBody.checks.database, 'in_memory');
    assert.ok(readyBody.checks.activeWorkers >= 1);
  });

  it('enforces authentication and RBAC permissions across notifications and monitoring endpoints', async () => {
    const unauth = await fetch(`${baseUrl}/notifications`);
    assert.equal(unauth.status, 401);

    // Student can access own notifications inbox
    const studentInbox = await fetch(`${baseUrl}/notifications`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    assert.equal(studentInbox.status, 200);

    // Student is blocked from monitoring metrics and outbox flush
    const studentMetrics = await fetch(`${baseUrl}/monitoring/metrics`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    assert.equal(studentMetrics.status, 403);

    const studentFlush = await fetch(`${baseUrl}/monitoring/outbox/flush`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    assert.equal(studentFlush.status, 403);

    // Admin retrieves JSON telemetry + Prometheus exposition format + can flush outbox
    const adminMetrics = await fetch(`${baseUrl}/monitoring/metrics`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminMetrics.status, 200);
    const metricsJson = (await adminMetrics.json()) as {
      data: { metrics: { totalRequests: number } };
    };
    assert.ok(metricsJson.data.metrics.totalRequests >= 4);

    const promRes = await fetch(`${baseUrl}/monitoring/metrics?format=prometheus`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(promRes.status, 200);
    const promText = await promRes.text();
    assert.equal(promText.includes('jamb_http_requests_total'), true);

    const flushRes = await fetch(`${baseUrl}/monitoring/outbox/flush`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(flushRes.status, 200);
  });

  it('rejects malformed payloads with safe 400 errors and rejects forged payment webhooks with 403', async () => {
    const badRegister = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'not-an-email',
        password: '123',
        fullName: 'A',
      }),
    });
    assert.equal(badRegister.status, 400);
    const errPayload = (await badRegister.json()) as {
      error: { code: string; message: string; correlationId?: string };
    };
    assert.equal(errPayload.error.code, 'VALIDATION_ERROR');
    assert.ok(errPayload.error.correlationId);

    const forgedWebhook = await fetch(`${baseUrl}/billing/webhooks/paystack`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-paystack-signature': '0000forgedsignature',
      },
      body: JSON.stringify({
        event: 'charge.success',
        data: { id: 'evt_forged', reference: 'JAMB-FORGED-1' },
      }),
    });
    assert.equal(forgedWebhook.status, 403);
  });

  it('issues HttpOnly cookies on sign-in, blocks cross-origin CSRF mutations, and allows student checkout with BILLING_CHECKOUT', async () => {
    const loginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'contract-student@jamb.edu.ng',
        password: 'StudentPassword123!',
      }),
    });
    assert.equal(loginRes.status, 200);
    const setCookieHeader = loginRes.headers.get('set-cookie') ?? '';
    assert.ok(setCookieHeader.includes('octa_session='));
    assert.ok(setCookieHeader.toLowerCase().includes('httponly'));

    const cookiePair = setCookieHeader.split(';')[0]!;

    // Cookie restores session on /auth/me without Bearer header
    const meRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(meRes.status, 200);

    // Cross-site Origin on cookie-authenticated mutation is rejected with 403
    const csrfBlocked = await fetch(`${baseUrl}/billing/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookiePair,
        Origin: 'https://evil.example.net',
      },
      body: JSON.stringify({
        planCode: 'utme_pro',
        provider: 'paystack',
        idempotencyKey: 'csrf-blocked-01',
      }),
    });
    assert.equal(csrfBlocked.status, 403);

    // Same-origin student checkout succeeds with student cookie + X-Requested-With
    const checkoutOk = await fetch(`${baseUrl}/billing/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookiePair,
        'X-Requested-With': 'octa237',
      },
      body: JSON.stringify({
        planCode: 'utme_pro',
        provider: 'paystack',
        idempotencyKey: 'student-checkout-01',
      }),
    });
    assert.equal(checkoutOk.status, 201);
  });
});
