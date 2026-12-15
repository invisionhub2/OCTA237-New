import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createAppContainer } from '../../src/infrastructure/di/container.ts';
import { Role, Permission, hasPermission } from '../../src/domain/auth/rbac.ts';
import { ConflictError, AuthenticationError } from '../../src/domain/errors/app-error.ts';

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
});
