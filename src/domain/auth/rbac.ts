import { AuthorizationError } from '../errors/app-error.ts';

/**
 * Platform roles ordered from least privilege (STUDENT) to full governance (SUPER_ADMIN).
 */
export enum Role {
  STUDENT = 'student',
  ANALYST = 'analyst',
  REVIEWER = 'reviewer',
  CURRICULUM_ADMIN = 'curriculum_admin',
  SUPER_ADMIN = 'super_admin',
}

/**
 * Fine-grained permissions evaluated centrally on the backend.
 */
export enum Permission {
  SUBJECT_READ = 'subject:read',
  SUBJECT_WRITE = 'subject:write',
  SUBJECT_ARCHIVE = 'subject:archive',
  SYLLABUS_READ_PUBLISHED = 'syllabus:read_published',
  SYLLABUS_READ_DRAFT = 'syllabus:read_draft',
  SYLLABUS_WRITE_DRAFT = 'syllabus:write_draft',
  SYLLABUS_IMPORT_BULK = 'syllabus:import_bulk',
  SYLLABUS_PUBLISH = 'syllabus:publish',
  USER_READ = 'user:read',
  USER_MANAGE_ROLES = 'user:manage_roles',
  AUDIT_READ = 'audit:read',
  QUESTION_READ_PUBLISHED = 'question:read_published',
  QUESTION_READ_DRAFT = 'question:read_draft',
  QUESTION_WRITE_DRAFT = 'question:write_draft',
  QUESTION_PUBLISH = 'question:publish',
  EXTRACTION_READ = 'extraction:read',
  EXTRACTION_SUBMIT = 'extraction:submit',
  EXTRACTION_REVIEW = 'extraction:review',
  MEDIA_READ = 'media:read',
  MEDIA_UPLOAD = 'media:upload',
  MEDIA_DELETE = 'media:delete',
  EXAM_PRACTICE = 'exam:practice',
  CBT_ADMIN = 'cbt:admin',
  ANALYTICS_READ = 'analytics:read',
  ANALYTICS_COMPUTE = 'analytics:compute',
  PREDICTION_READ = 'prediction:read',
  PREDICTION_RUN = 'prediction:run',
  MASTERY_READ = 'mastery:read',
  BILLING_READ_OWN = 'billing:read_own',
  BILLING_CHECKOUT = 'billing:checkout',
  BILLING_MANAGE = 'billing:manage',
  BILLING_ADMIN = 'billing:admin',
  OFFLINE_SYNC = 'offline:sync',
  NOTIFICATION_READ = 'notification:read',
  MONITORING_READ = 'monitoring:read',
  MONITORING_ADMIN = 'monitoring:admin',
}

export interface AuthenticatedActor {
  readonly id: string;
  readonly email: string;
  readonly fullName: string;
  readonly role: Role;
  readonly isActive: boolean;
}

const ROLE_PERMISSIONS: Readonly<Record<Role, ReadonlySet<Permission>>> = {
  [Role.STUDENT]: new Set([
    Permission.SUBJECT_READ,
    Permission.SYLLABUS_READ_PUBLISHED,
    Permission.QUESTION_READ_PUBLISHED,
    Permission.MEDIA_READ,
    Permission.EXAM_PRACTICE,
    Permission.ANALYTICS_READ,
    Permission.PREDICTION_READ,
    Permission.MASTERY_READ,
    Permission.BILLING_READ_OWN,
    Permission.BILLING_CHECKOUT,
    Permission.OFFLINE_SYNC,
    Permission.NOTIFICATION_READ,
  ]),
  [Role.ANALYST]: new Set([
    Permission.SUBJECT_READ,
    Permission.SYLLABUS_READ_PUBLISHED,
    Permission.SYLLABUS_READ_DRAFT,
    Permission.QUESTION_READ_PUBLISHED,
    Permission.QUESTION_READ_DRAFT,
    Permission.EXTRACTION_READ,
    Permission.MEDIA_READ,
    Permission.EXAM_PRACTICE,
    Permission.ANALYTICS_READ,
    Permission.ANALYTICS_COMPUTE,
    Permission.PREDICTION_READ,
    Permission.PREDICTION_RUN,
    Permission.MASTERY_READ,
    Permission.BILLING_READ_OWN,
    Permission.BILLING_CHECKOUT,
    Permission.OFFLINE_SYNC,
    Permission.NOTIFICATION_READ,
    Permission.MONITORING_READ,
  ]),
  [Role.REVIEWER]: new Set([
    Permission.SUBJECT_READ,
    Permission.SYLLABUS_READ_PUBLISHED,
    Permission.SYLLABUS_READ_DRAFT,
    Permission.QUESTION_READ_PUBLISHED,
    Permission.QUESTION_READ_DRAFT,
    Permission.EXTRACTION_READ,
    Permission.EXTRACTION_REVIEW,
    Permission.MEDIA_READ,
    Permission.AUDIT_READ,
    Permission.EXAM_PRACTICE,
    Permission.CBT_ADMIN,
    Permission.ANALYTICS_READ,
    Permission.PREDICTION_READ,
    Permission.MASTERY_READ,
    Permission.BILLING_READ_OWN,
    Permission.BILLING_CHECKOUT,
    Permission.OFFLINE_SYNC,
    Permission.NOTIFICATION_READ,
    Permission.MONITORING_READ,
  ]),
  [Role.CURRICULUM_ADMIN]: new Set([
    Permission.SUBJECT_READ,
    Permission.SUBJECT_WRITE,
    Permission.SUBJECT_ARCHIVE,
    Permission.SYLLABUS_READ_PUBLISHED,
    Permission.SYLLABUS_READ_DRAFT,
    Permission.SYLLABUS_WRITE_DRAFT,
    Permission.SYLLABUS_IMPORT_BULK,
    Permission.SYLLABUS_PUBLISH,
    Permission.QUESTION_READ_PUBLISHED,
    Permission.QUESTION_READ_DRAFT,
    Permission.QUESTION_WRITE_DRAFT,
    Permission.QUESTION_PUBLISH,
    Permission.EXTRACTION_READ,
    Permission.EXTRACTION_SUBMIT,
    Permission.EXTRACTION_REVIEW,
    Permission.MEDIA_READ,
    Permission.MEDIA_UPLOAD,
    Permission.MEDIA_DELETE,
    Permission.AUDIT_READ,
    Permission.EXAM_PRACTICE,
    Permission.ANALYTICS_READ,
    Permission.ANALYTICS_COMPUTE,
    Permission.PREDICTION_READ,
    Permission.PREDICTION_RUN,
    Permission.MASTERY_READ,
    Permission.BILLING_READ_OWN,
    Permission.BILLING_CHECKOUT,
    Permission.OFFLINE_SYNC,
    Permission.NOTIFICATION_READ,
    Permission.MONITORING_READ,
  ]),
  [Role.SUPER_ADMIN]: new Set(Object.values(Permission)),
};

export const ROLE_LABELS: Readonly<Record<Role, string>> = {
  [Role.STUDENT]: 'Student',
  [Role.ANALYST]: 'Analyst',
  [Role.REVIEWER]: 'Reviewer',
  [Role.CURRICULUM_ADMIN]: 'Curriculum Admin',
  [Role.SUPER_ADMIN]: 'Super Admin',
};

export function hasPermission(role: Role, permission: Permission): boolean {
  const permissions = ROLE_PERMISSIONS[role];
  return permissions.has(permission);
}

export function getPermissionsForRole(role: Role): readonly Permission[] {
  return Array.from(ROLE_PERMISSIONS[role]);
}

/**
 * Centralized permission policy evaluator. Throws AuthorizationError when denied.
 */
export function assertCan(
  actor: AuthenticatedActor,
  permission: Permission,
  correlationId?: string,
): void {
  if (!actor.isActive) {
    throw new AuthorizationError('Account is deactivated.', correlationId);
  }
  if (!hasPermission(actor.role, permission)) {
    throw new AuthorizationError(
      `Missing required permission '${permission}' for role '${actor.role}'.`,
      correlationId,
    );
  }
}
