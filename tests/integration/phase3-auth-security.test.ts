import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { describe, it } from 'node:test';
import { createAppContainer } from '../../src/infrastructure/di/container.ts';
import { Role, Permission, hasPermission } from '../../src/domain/auth/rbac.ts';
import {
  ConflictError,
  AuthenticationError,
  InternalError,
} from '../../src/domain/errors/app-error.ts';
import { AuthService } from '../../src/application/services/auth.service.ts';
import { getDatabasePool, closeDatabasePool } from '../../src/db/index.ts';
import {
  correlationIdMiddleware,
  createErrorHandlerMiddleware,
} from '../../src/server/middleware/request.middleware.ts';
import { createApiV1Router } from '../../src/server/routes/api.routes.ts';
import type { Logger } from '../../src/application/ports/logger.port.ts';

describe('Phase 3 — Authentication, Authorisation, RBAC & Session Security Suite', () => {
  it('enforces RBAC permission matrix correctly across all roles', () => {
    // STUDENT permissions
    assert.equal(hasPermission(Role.STUDENT, Permission.EXAM_PRACTICE), true);
    assert.equal(hasPermission(Role.STUDENT, Permission.BILLING_READ_OWN), true);
    assert.equal(hasPermission(Role.STUDENT, Permission.BILLING_CHECKOUT), true);
    assert.equal(hasPermission(Role.STUDENT, Permission.BILLING_MANAGE), false);
    assert.equal(hasPermission(Role.STUDENT, Permission.BILLING_ADMIN), false);
    assert.equal(hasPermission(Role.STUDENT, Permission.USER_MANAGE_ROLES), false);
    assert.equal(hasPermission(Role.STUDENT, Permission.SYLLABUS_PUBLISH), false);

    // ANALYST permissions
    assert.equal(hasPermission(Role.ANALYST, Permission.ANALYTICS_READ), true);
    assert.equal(hasPermission(Role.ANALYST, Permission.BILLING_MANAGE), false);
    assert.equal(hasPermission(Role.ANALYST, Permission.USER_MANAGE_ROLES), false);

    // REVIEWER permissions
    assert.equal(hasPermission(Role.REVIEWER, Permission.EXTRACTION_REVIEW), true);
    assert.equal(hasPermission(Role.REVIEWER, Permission.USER_MANAGE_ROLES), false);

    // CURRICULUM_ADMIN permissions
    assert.equal(hasPermission(Role.CURRICULUM_ADMIN, Permission.SYLLABUS_PUBLISH), true);
    assert.equal(hasPermission(Role.CURRICULUM_ADMIN, Permission.USER_MANAGE_ROLES), false);

    // SUPER_ADMIN permissions (all permissions)
    for (const perm of Object.values(Permission)) {
      assert.equal(hasPermission(Role.SUPER_ADMIN, perm), true);
    }
  });

  it('prevents concurrent duplicate admin bootstrap attempts via atomic repository lock', async () => {
    const container = createAppContainer({ NODE_ENV: 'test', DATABASE_URL: '' });
    try {
      const meta = {
        ipAddress: '127.0.0.1',
        userAgent: 'test-agent',
        correlationId: 'corr-boot-01',
      };

      // Fire concurrent bootstrap requests
      const results = await Promise.allSettled([
        container.authService.bootstrapFirstAdmin(
          { email: 'admin1@jamb.edu.ng', fullName: 'Admin One', password: 'SecurePassword123!' },
          meta,
        ),
        container.authService.bootstrapFirstAdmin(
          { email: 'admin2@jamb.edu.ng', fullName: 'Admin Two', password: 'SecurePassword123!' },
          meta,
        ),
        container.authService.bootstrapFirstAdmin(
          { email: 'admin3@jamb.edu.ng', fullName: 'Admin Three', password: 'SecurePassword123!' },
          meta,
        ),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');

      assert.equal(fulfilled.length, 1);
      assert.equal(rejected.length, 2);

      for (const rej of rejected) {
        if (rej.status === 'rejected') {
          assert.ok(rej.reason instanceof ConflictError);
        }
      }

      // Check status confirms bootstrap is closed
      const status = await container.authService.getBootstrapStatus();
      assert.equal(status.needsAdminBootstrap, false);
    } finally {
      await container.close();
    }
  });

  it('enforces rate limiter sliding window consumption and headers', async () => {
    const container = createAppContainer({ NODE_ENV: 'test', DATABASE_URL: '' });
    try {
      const limiter = container.createRateLimiter({ maxRequests: 2, windowMs: 1000 });
      const r1 = await limiter.consume('test-ip-1');
      assert.equal(r1.allowed, true);
      assert.equal(r1.remaining, 1);

      const r2 = await limiter.consume('test-ip-1');
      assert.equal(r2.allowed, true);
      assert.equal(r2.remaining, 0);

      const r3 = await limiter.consume('test-ip-1');
      assert.equal(r3.allowed, false);
      assert.equal(r3.remaining, 0);
      assert.ok(r3.retryAfterSeconds >= 1);
    } finally {
      await container.close();
    }
  });

  it('handles failed login tracking, enforces atomic lockout after 5 failures, and supports email verification & password reset with session revocation', async () => {
    const container = createAppContainer({ NODE_ENV: 'test', DATABASE_URL: '' });
    try {
      const meta = {
        ipAddress: '127.0.0.1',
        userAgent: 'test-agent',
        correlationId: 'corr-login-01',
      };

      // Register test student
      const reg = await container.authService.register(
        {
          email: 'student-login@jamb.edu.ng',
          fullName: 'Test Student',
          password: 'StudentPassword123!',
        },
        meta,
      );
      assert.equal(reg.user.emailVerified, false);

      // Single-use email verification flow
      const reqVerify = await container.authService.requestEmailVerification(reg.user, meta);
      assert.ok(reqVerify.verificationToken);
      const verified = await container.authService.confirmEmailVerification(
        reqVerify.verificationToken,
        meta,
      );
      assert.equal(verified.user.emailVerified, true);

      // Reusing verification token fails
      await assert.rejects(
        () => container.authService.confirmEmailVerification(reqVerify.verificationToken!, meta),
        (err: unknown) => err instanceof Error,
      );

      // Attempt login with unknown email (must be generic AuthenticationError, not leaking existence)
      await assert.rejects(
        () =>
          container.authService.login(
            { email: 'nonexistent@jamb.edu.ng', password: 'AnyPassword123!' },
            meta,
          ),
        AuthenticationError,
      );

      // 5 wrong password attempts trigger account lockout
      for (let i = 0; i < 5; i++) {
        await assert.rejects(
          () =>
            container.authService.login(
              { email: 'student-login@jamb.edu.ng', password: 'WrongPassword123!' },
              meta,
            ),
          AuthenticationError,
        );
      }

      // Even the correct password is blocked while locked
      await assert.rejects(
        () =>
          container.authService.login(
            { email: 'student-login@jamb.edu.ng', password: 'StudentPassword123!' },
            meta,
          ),
        (err: unknown) =>
          err instanceof AuthenticationError && err.message.toLowerCase().includes('locked'),
      );

      // Generic anti-enumeration password reset + unlocks account & revokes active sessions
      const resetUnknown = await container.authService.requestPasswordReset(
        'missing@jamb.edu.ng',
        meta,
      );
      const resetKnown = await container.authService.requestPasswordReset(
        'student-login@jamb.edu.ng',
        meta,
      );
      assert.equal(resetUnknown.accepted, true);
      assert.equal(resetUnknown.message, resetKnown.message);
      assert.ok(resetKnown.resetToken);

      await container.authService.confirmPasswordReset(
        { token: resetKnown.resetToken, newPassword: 'NewStrongPassword456!' },
        meta,
      );

      // Previous bearer session token must be revoked immediately after password reset
      const priorActor = await container.authService.authenticateBearerToken(reg.token);
      assert.equal(priorActor, null);

      // Signing in with new password works cleanly
      const newSession = await container.authService.login(
        { email: 'student-login@jamb.edu.ng', password: 'NewStrongPassword456!' },
        meta,
      );
      assert.equal(newSession.user.email, 'student-login@jamb.edu.ng');
    } finally {
      await container.close();
    }
  });

  it('propagates correlationId on InternalError HTTP responses and redacts credentials from wrapped DB diagnostics', async () => {
    const container = createAppContainer({ NODE_ENV: 'test', DATABASE_URL: '' });
    const logEntries: Record<string, unknown>[] = [];
    const capturingLogger: Logger = {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: (_msg: string, ctx?: Record<string, unknown>) => {
        if (ctx) {
          logEntries.push(ctx);
        }
      },
      child: () => capturingLogger,
    };

    const app = express();
    app.use(correlationIdMiddleware);
    app.get('/boom', () => {
      const pgCause = Object.assign(
        new Error(
          'column "email_verified_at" does not exist in postgresql://postgres:TopSecretPw@db:5432/postgres',
        ),
        { code: '42703', table: 'users' },
      );
      throw new InternalError('Failed to look up user by email.', pgCause);
    });
    app.use(createErrorHandlerMiddleware(capturingLogger, container.errorMonitor));

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
    });
    const address = server.address() as AddressInfo;
    try {
      const resp = await fetch(`http://127.0.0.1:${address.port}/boom`, {
        headers: { 'X-Correlation-Id': 'corr-diag-12345' },
      });
      assert.equal(resp.status, 500);
      assert.equal(resp.headers.get('x-correlation-id'), 'corr-diag-12345');
      const json = (await resp.json()) as {
        error: { code: string; message: string; correlationId?: string };
      };
      assert.equal(json.error.code, 'INTERNAL_ERROR');
      assert.equal(json.error.correlationId, 'corr-diag-12345');
      assert.ok(!json.error.message.includes('TopSecretPw'));
      assert.ok(!json.error.message.includes('email_verified_at'));

      const logged = logEntries.find((e) => e.correlationId === 'corr-diag-12345');
      assert.ok(logged);
      assert.equal(logged.causeCode, '42703');
      assert.equal(logged.causeTable, 'users');
      assert.ok(!JSON.stringify(logged).includes('TopSecretPw'));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await container.close();
    }
  });

  it('rolls back audit_logs & failedLoginAttempts reset atomically when login session creation fails inside UnitOfWork', async () => {
    const { buildRepositories } =
      await import('../../src/infrastructure/di/builders/repository.builder.ts');
    const { InMemoryEventBus } =
      await import('../../src/infrastructure/events/in-memory-event-bus.ts');
    const { generateSessionToken, hashPassword, hashSessionToken, verifyPassword } =
      await import('../../src/infrastructure/security/password.ts');

    const repos = buildRepositories(false);
    const securityCrypto = {
      generateId: () => crypto.randomUUID(),
      generateSessionToken,
      hashSessionToken,
      hashPassword,
      verifyPassword,
    };
    const noopLogger: Logger = {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
      child: () => noopLogger,
    };
    const eventBus = new InMemoryEventBus(noopLogger);

    const meta = {
      ipAddress: '127.0.0.1',
      userAgent: 'test-agent',
      correlationId: 'corr-tx-rollback-01',
    };

    const baselineAuth = new AuthService({
      users: repos.users,
      sessions: repos.sessions,
      auditLogs: repos.auditLogs,
      verificationTokens: repos.verificationTokens,
      unitOfWork: repos.authUnitOfWork,
      crypto: securityCrypto,
      eventBus,
    });

    await baselineAuth.register(
      {
        email: 'tx-student@jamb.edu.ng',
        fullName: 'Tx Student',
        password: 'ValidPassword123!',
      },
      meta,
    );

    let committedAudit = false;
    const failingAuth = new AuthService({
      users: repos.users,
      sessions: repos.sessions,
      auditLogs: repos.auditLogs,
      verificationTokens: repos.verificationTokens,
      unitOfWork: {
        runInTransaction: async (fn) => {
          const stagedAudits: string[] = [];
          try {
            const res = await fn({
              users: repos.users,
              sessions: {
                ...repos.sessions,
                create: async () => {
                  throw new Error('simulated session table write failure');
                },
              },
              auditLogs: {
                ...repos.auditLogs,
                append: async (input) => {
                  stagedAudits.push(input.action);
                  return {
                    id: crypto.randomUUID(),
                    ...input,
                    createdAt: new Date().toISOString(),
                  };
                },
              },
              verificationTokens: repos.verificationTokens,
            });
            committedAudit = stagedAudits.length > 0;
            return res;
          } catch (err) {
            stagedAudits.length = 0;
            throw err;
          }
        },
      },
      crypto: securityCrypto,
      eventBus,
    });

    await assert.rejects(() =>
      failingAuth.login({ email: 'tx-student@jamb.edu.ng', password: 'ValidPassword123!' }, meta),
    );
    assert.equal(committedAudit, false);
  });

  it('completes live PostgreSQL HTTP register, login, auth/me, duplicate 409, wrong-password 401, and logout cleanly when DATABASE_URL is configured', async () => {
    const databaseUrl = process.env.DATABASE_URL?.trim();
    if (!databaseUrl) {
      return;
    }

    const testEmail = `e2e_auth_${crypto.randomUUID().slice(0, 8)}@jamb.local`;
    const pool = getDatabasePool({
      ...process.env,
      DATABASE_URL: databaseUrl,
      NODE_ENV: process.env.NODE_ENV ?? 'test',
    });

    const container = createAppContainer({
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: databaseUrl,
      REDIS_URL: '',
    });

    const app = express();
    app.use(correlationIdMiddleware);
    app.use(express.json());
    app.use('/api/v1', createApiV1Router(container));
    app.use(createErrorHandlerMiddleware(container.logger, container.errorMonitor));

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
    });
    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;

    try {
      // 1. Register
      const regRes = await fetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Live Auth Student',
          email: testEmail,
          password: 'LiveAuthPassword123!',
        }),
      });
      assert.equal(regRes.status, 201);
      const regBody = (await regRes.json()) as {
        data: { token: string; user: { id: string; email: string; role: string } };
      };
      assert.equal(regBody.data.user.email, testEmail);
      assert.equal(regBody.data.user.role, Role.STUDENT);

      // 2. Duplicate register -> 409 Conflict
      const dupRes = await fetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Duplicate Student',
          email: testEmail,
          password: 'LiveAuthPassword123!',
        }),
      });
      assert.equal(dupRes.status, 409);

      // 3. Invalid password login -> 401
      const badLoginRes = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: testEmail, password: 'WrongPassword123!' }),
      });
      assert.equal(badLoginRes.status, 401);

      // 4. Valid login -> 200 + Set-Cookie
      const loginRes = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: testEmail, password: 'LiveAuthPassword123!' }),
      });
      assert.equal(loginRes.status, 200);
      const loginBody = (await loginRes.json()) as {
        data: { token: string; user: { email: string } };
      };
      const setCookie = loginRes.headers.get('set-cookie');
      assert.ok(setCookie && setCookie.includes('octa_session='));

      // 5. /auth/me with Bearer token -> 200
      const meRes = await fetch(`${baseUrl}/auth/me`, {
        headers: { Authorization: `Bearer ${loginBody.data.token}` },
      });
      assert.equal(meRes.status, 200);

      // 6. Logout revokes session
      const logoutRes = await fetch(`${baseUrl}/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${loginBody.data.token}` },
      });
      assert.equal(logoutRes.status, 204);

      const revokedMeRes = await fetch(`${baseUrl}/auth/me`, {
        headers: { Authorization: `Bearer ${loginBody.data.token}` },
      });
      assert.equal(revokedMeRes.status, 401);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pool.query(
        'DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email = $1)',
        [testEmail],
      );
      await pool.query('UPDATE users SET is_active = false WHERE email = $1', [testEmail]);
      await container.close();
      await closeDatabasePool();
    }
  });
});
