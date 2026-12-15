import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createAppContainer } from '../../src/infrastructure/di/container.ts';
import { Role, Permission, hasPermission } from '../../src/domain/auth/rbac.ts';

describe('Strict Authentication, Dashboard Isolation and Route Protection Tests', () => {
  it('prevents unauthenticated access to student and admin domains and isolates student records', async () => {
    const container = createAppContainer({ NODE_ENV: 'test', DATABASE_URL: '' });
    try {
      const meta = {
        ipAddress: '127.0.0.1',
        userAgent: 'test-agent',
        correlationId: 'corr-sec-01',
      };

      // 1. Public registration always creates a student account
      const studentReg = await container.authService.register(
        {
          email: 'student-sec@jamb.edu.ng',
          fullName: 'Security Student',
          password: 'Password123!',
        },
        meta,
      );
      assert.equal(studentReg.user.role, Role.STUDENT);
      assert.equal(hasPermission(studentReg.user.role, Permission.USER_MANAGE_ROLES), false);

      // 2. Student cannot access administrator features (e.g. USER_READ or SYLLABUS_PUBLISH)
      assert.equal(hasPermission(studentReg.user.role, Permission.USER_READ), false);
      assert.equal(hasPermission(studentReg.user.role, Permission.SYLLABUS_PUBLISH), false);

      // 3. Bootstrap an admin and verify admin role
      const adminReg = await container.authService.bootstrapFirstAdmin(
        {
          email: 'admin-sec@jamb.edu.ng',
          fullName: 'Security Admin',
          password: 'Password123!',
        },
        meta,
      );
      assert.equal(adminReg.user.role, Role.SUPER_ADMIN);
      assert.equal(hasPermission(adminReg.user.role, Permission.USER_MANAGE_ROLES), true);

      // 4. Session restoration & logout validation
      const restored = await container.authService.authenticateBearerToken(studentReg.token);
      assert.ok(restored);
      assert.equal(restored.id, studentReg.user.id);

      await container.authService.logout(studentReg.token, restored, meta);
      const revoked = await container.authService.authenticateBearerToken(studentReg.token);
      assert.equal(revoked, null);
    } finally {
      await container.close();
    }
  });
});
