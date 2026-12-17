import assert from 'node:assert/strict';
import express from 'express';
import { describe, it } from 'node:test';
import { Role } from '../../src/domain/auth/rbac.ts';
import { SubjectCategory } from '../../src/domain/curriculum/entities.ts';
import { createAppContainer } from '../../src/infrastructure/di/container.ts';
import {
  correlationIdMiddleware,
  createErrorHandlerMiddleware,
  securityHeadersMiddleware,
} from '../../src/server/middleware/request.middleware.ts';
import { createApiV1Router } from '../../src/server/routes/api.routes.ts';

async function startTestHttpServer() {
  const container = createAppContainer({ NODE_ENV: 'test', DATABASE_URL: '' });
  const app = express();
  app.use(securityHeadersMiddleware);
  app.use(correlationIdMiddleware);
  app.use(express.json({ limit: '2mb' }));
  app.use('/api/v1', createApiV1Router(container));
  app.use(createErrorHandlerMiddleware(container.logger, container.errorMonitor));

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;

  return {
    container,
    baseUrl,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await container.close();
    },
  };
}

describe('Strict Authentication, Dashboard Isolation & HTTP Route Protection Tests', () => {
  it('enforces 401 unauthenticated, 403 student/admin RBAC, mass-assignment protection, cross-student isolation, CSRF, and revocation', async () => {
    const { container, baseUrl, close } = await startTestHttpServer();
    try {
      const meta = {
        ipAddress: '127.0.0.1',
        userAgent: 'security-test',
        correlationId: 'corr-sec-http-01',
      };

      // Bootstrap initial Super Admin & Student A / Student B
      const adminAuth = await container.authService.bootstrapFirstAdmin(
        {
          email: 'admin-sec@jamb.edu.ng',
          fullName: 'Security Admin',
          password: 'AdminPassword123!',
        },
        meta,
      );
      assert.equal(adminAuth.user.role, Role.SUPER_ADMIN);

      // Mass-assignment attempt via HTTP /auth/register passing role='super_admin' MUST yield STUDENT
      const registerRes = await fetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Student Alpha',
          email: 'alpha@jamb.edu.ng',
          password: 'Password123!',
          role: 'super_admin',
        }),
      });
      assert.equal(registerRes.status, 201);
      const registerJson = (await registerRes.json()) as {
        data: { user: { id: string; role: Role }; token: string };
      };
      assert.equal(registerJson.data.user.role, Role.STUDENT);
      const studentAToken = registerJson.data.token;
      const studentAId = registerJson.data.user.id;
      const setCookieHeader = registerRes.headers.get('set-cookie') ?? '';
      assert.ok(setCookieHeader.includes('octa_session='));
      const cookiePair = setCookieHeader.split(';')[0]!;

      const studentBAuth = await container.authService.register(
        {
          email: 'beta@jamb.edu.ng',
          fullName: 'Student Beta',
          password: 'Password123!',
        },
        meta,
      );
      const studentBToken = studentBAuth.token;

      // 1. Unauthenticated requests to protected student & admin routes MUST return 401
      const protectedUnauthChecks: Array<{ method: string; path: string; body?: unknown }> = [
        { method: 'GET', path: '/cbt/configs' },
        { method: 'GET', path: '/cbt/sessions' },
        {
          method: 'POST',
          path: '/cbt/sessions',
          body: { configId: '00000000-0000-0000-0000-000000000001' },
        },
        { method: 'GET', path: '/mastery/subjects/00000000-0000-0000-0000-000000000001' },
        { method: 'GET', path: '/billing/overview' },
        { method: 'GET', path: '/cbt/offline-packs' },
        { method: 'POST', path: '/sync/batch', body: { operations: [] } },
        { method: 'GET', path: '/notifications' },
        { method: 'GET', path: '/users' },
        { method: 'GET', path: '/audit-logs' },
        { method: 'GET', path: '/monitoring/metrics' },
        { method: 'GET', path: '/extraction-jobs' },
        {
          method: 'POST',
          path: '/subjects',
          body: { code: 'BIO', name: 'Biology', category: SubjectCategory.SCIENCE },
        },
      ];

      for (const check of protectedUnauthChecks) {
        const res = await fetch(`${baseUrl}${check.path}`, {
          method: check.method,
          headers: check.body ? { 'Content-Type': 'application/json' } : undefined,
          body: check.body ? JSON.stringify(check.body) : undefined,
        });
        assert.equal(
          res.status,
          401,
          `Expected 401 for unauthenticated ${check.method} ${check.path}, got ${res.status}`,
        );
      }

      // 2. Logged-in Student MUST receive 403 on ALL admin/content/governance endpoints
      const studentForbiddenChecks: Array<{ method: string; path: string; body?: unknown }> = [
        { method: 'GET', path: '/users' },
        {
          method: 'PATCH',
          path: `/users/${studentAId}/role`,
          body: { role: Role.SUPER_ADMIN, expectedLockVersion: 1 },
        },
        {
          method: 'PATCH',
          path: `/users/${studentAId}/status`,
          body: { isActive: false, expectedLockVersion: 1 },
        },
        { method: 'GET', path: '/audit-logs' },
        { method: 'GET', path: '/monitoring/metrics' },
        { method: 'POST', path: '/monitoring/outbox/flush' },
        {
          method: 'POST',
          path: '/subjects',
          body: { code: 'GEO', name: 'Geography', category: SubjectCategory.ARTS },
        },
        {
          method: 'POST',
          path: '/cbt/configs',
          body: {
            slug: 'student-forged-cfg',
            title: 'Forged Config',
            subjectId: '00000000-0000-0000-0000-000000000001',
            durationSeconds: 1800,
            questionCount: 10,
          },
        },
        { method: 'GET', path: '/extraction-jobs' },
        {
          method: 'POST',
          path: '/predictions/run',
          body: {
            subjectId: '00000000-0000-0000-0000-000000000001',
            strategyKey: 'baseline_frequency',
          },
        },
      ];

      for (const check of studentForbiddenChecks) {
        const res = await fetch(`${baseUrl}${check.path}`, {
          method: check.method,
          headers: {
            Authorization: `Bearer ${studentAToken}`,
            ...(check.body ? { 'Content-Type': 'application/json' } : {}),
          },
          body: check.body ? JSON.stringify(check.body) : undefined,
        });
        assert.equal(
          res.status,
          403,
          `Expected 403 for student ${check.method} ${check.path}, got ${res.status}`,
        );
      }

      // 3. Student CANNOT read draft syllabus versions or draft questions
      const subjectsRes = await fetch(`${baseUrl}/subjects`, {
        headers: { Authorization: `Bearer ${adminAuth.token}` },
      });
      assert.equal(subjectsRes.status, 200);
      const subjectsPayload = (await subjectsRes.json()) as {
        data: { items: Array<{ id: string; code: string }> };
      };
      const firstSubject = subjectsPayload.data.items[0]!;
      assert.ok(firstSubject);

      const createDraftRes = await fetch(`${baseUrl}/subjects/${firstSubject.id}/versions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminAuth.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          versionLabel: '2026.draft-sec',
          effectiveYear: 2026,
          changeSummary: 'Security draft isolation test',
          cloneFromPublished: false,
        }),
      });
      assert.equal(createDraftRes.status, 201);
      const createdDraft = (await createDraftRes.json()) as { data: { id: string } };

      const studentDraftTreeRes = await fetch(
        `${baseUrl}/syllabus-versions/${createdDraft.data.id}/tree`,
        {
          headers: { Authorization: `Bearer ${studentAToken}` },
        },
      );
      assert.equal(studentDraftTreeRes.status, 403);

      const createDraftQRes = await fetch(`${baseUrl}/questions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminAuth.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          questionCode: 'SEC-DRAFT-001',
          subjectId: firstSubject.id,
          examYear: 2026,
          stemBlocks: [{ id: 's1', type: 'text', text: 'Draft security test question' }],
          options: [
            { key: 'A', blocks: [{ id: 'oa', type: 'text', text: 'Opt A' }] },
            { key: 'B', blocks: [{ id: 'ob', type: 'text', text: 'Opt B' }] },
            { key: 'C', blocks: [{ id: 'oc', type: 'text', text: 'Opt C' }] },
            { key: 'D', blocks: [{ id: 'od', type: 'text', text: 'Opt D' }] },
          ],
          correctOption: 'A',
        }),
      });
      assert.equal(createDraftQRes.status, 201);
      const createdDraftQ = (await createDraftQRes.json()) as {
        data: { question: { id: string } };
      };

      const studentDraftQRes = await fetch(
        `${baseUrl}/questions/${createdDraftQ.data.question.id}`,
        {
          headers: { Authorization: `Bearer ${studentAToken}` },
        },
      );
      assert.equal(studentDraftQRes.status, 404);

      // 4. Cross-student CBT session ownership isolation
      const configsRes = await fetch(`${baseUrl}/cbt/configs`, {
        headers: { Authorization: `Bearer ${studentAToken}` },
      });
      assert.equal(configsRes.status, 200);
      const configsPayload = (await configsRes.json()) as {
        data: Array<{ id: string }>;
      };
      assert.ok(configsPayload.data.length > 0);

      const startSessionRes = await fetch(`${baseUrl}/cbt/sessions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentAToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ configId: configsPayload.data[0]!.id }),
      });
      assert.equal(startSessionRes.status, 201);
      const startSessionJson = (await startSessionRes.json()) as {
        data: { session: { id: string }; items: Array<{ questionId: string }> };
      };
      const sessionAId = startSessionJson.data.session.id;
      const firstQuestionId = startSessionJson.data.items[0]!.questionId;

      // Student B cannot read, save answer to, or submit Student A's CBT session
      const crossReadRes = await fetch(`${baseUrl}/cbt/sessions/${sessionAId}`, {
        headers: { Authorization: `Bearer ${studentBToken}` },
      });
      assert.equal(crossReadRes.status, 403);

      const crossAnswerRes = await fetch(`${baseUrl}/cbt/sessions/${sessionAId}/answers`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${studentBToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          questionId: firstQuestionId,
          selectedOption: 'A',
          isFlagged: false,
          timeSpentSeconds: 10,
          idempotencyKey: 'cross-student-op-1',
        }),
      });
      assert.equal(crossAnswerRes.status, 403);

      const crossSubmitRes = await fetch(`${baseUrl}/cbt/sessions/${sessionAId}/submit`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentBToken}` },
      });
      assert.equal(crossSubmitRes.status, 403);

      // Student B attempting offline sync CBT answer mutation against Student A's session is REJECTED
      const crossSyncRes = await fetch(`${baseUrl}/sync/batch`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentBToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          operations: [
            {
              operationId: 'sync-cross-op-1',
              operationType: 'CBT_ANSWER_UPSERT',
              entityId: `${sessionAId}:${firstQuestionId}`,
              baseVersion: 0,
              clientTimestamp: new Date().toISOString(),
              payload: { sessionId: sessionAId, questionId: firstQuestionId, selectedOption: 'B' },
            },
          ],
        }),
      });
      assert.equal(crossSyncRes.status, 200);
      const crossSyncJson = (await crossSyncRes.json()) as {
        data: { outcomes: Array<{ status: string }> };
      };
      assert.equal(crossSyncJson.data.outcomes[0]?.status, 'REJECTED');

      // 5. CSRF protection rejects cross-origin cookie-authenticated mutation
      const csrfRejectRes = await fetch(`${baseUrl}/cbt/sessions/${sessionAId}/submit`, {
        method: 'POST',
        headers: {
          Cookie: cookiePair,
          Origin: 'https://malicious.attacker.example',
        },
      });
      assert.equal(csrfRejectRes.status, 403);

      // 6. Deactivated user session and logged-out token immediately return 401
      const deactivateRes = await fetch(`${baseUrl}/users/${studentAId}/status`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminAuth.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ isActive: false, expectedLockVersion: 1 }),
      });
      assert.equal(deactivateRes.status, 200);

      const deactivatedMeRes = await fetch(`${baseUrl}/auth/me`, {
        headers: { Authorization: `Bearer ${studentAToken}` },
      });
      assert.equal(deactivatedMeRes.status, 401);

      // Student B logout immediately revokes token
      const logoutRes = await fetch(`${baseUrl}/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentBToken}` },
      });
      assert.equal(logoutRes.status, 204);

      const afterLogoutMe = await fetch(`${baseUrl}/auth/me`, {
        headers: { Authorization: `Bearer ${studentBToken}` },
      });
      assert.equal(afterLogoutMe.status, 401);
    } finally {
      await close();
    }
  });
});
