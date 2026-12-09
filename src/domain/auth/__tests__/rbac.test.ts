import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AuthorizationError } from '../../errors/app-error.ts';
import { Permission, Role, assertCan, hasPermission } from '../rbac.ts';

describe('RBAC permission policy', () => {
  it('enforces least privilege for Student role', () => {
    assert.equal(hasPermission(Role.STUDENT, Permission.SUBJECT_READ), true);
    assert.equal(hasPermission(Role.STUDENT, Permission.SYLLABUS_READ_PUBLISHED), true);
    assert.equal(hasPermission(Role.STUDENT, Permission.SYLLABUS_READ_DRAFT), false);
    assert.equal(hasPermission(Role.STUDENT, Permission.SYLLABUS_PUBLISH), false);
    assert.equal(hasPermission(Role.STUDENT, Permission.USER_MANAGE_ROLES), false);
  });

  it('allows Curriculum Admin syllabus mutations without granting user role management', () => {
    assert.equal(hasPermission(Role.CURRICULUM_ADMIN, Permission.SYLLABUS_WRITE_DRAFT), true);
    assert.equal(hasPermission(Role.CURRICULUM_ADMIN, Permission.SYLLABUS_IMPORT_BULK), true);
    assert.equal(hasPermission(Role.CURRICULUM_ADMIN, Permission.SYLLABUS_PUBLISH), true);
    assert.equal(hasPermission(Role.CURRICULUM_ADMIN, Permission.USER_MANAGE_ROLES), false);
  });

  it('denies deactivated accounts even with Super Admin role', () => {
    assert.throws(
      () =>
        assertCan(
          {
            id: 'u-1',
            email: 'admin@example.com',
            fullName: 'Inactive Admin',
            role: Role.SUPER_ADMIN,
            isActive: false,
          },
          Permission.SUBJECT_READ,
        ),
      (err: unknown) => err instanceof AuthorizationError,
    );
  });
});
