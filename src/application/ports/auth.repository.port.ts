import type { Role } from '../../domain/auth/rbac.ts';
import type { CursorPage } from '../../domain/pagination/cursor.ts';

export interface UserRecord {
  readonly id: string;
  readonly email: string;
  readonly fullName: string;
  readonly passwordHash: string;
  readonly role: Role;
  readonly isActive: boolean;
  readonly failedLoginAttempts: number;
  readonly lockedUntil: string | null;
  readonly lockVersion: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type PublicUser = Omit<UserRecord, 'passwordHash' | 'failedLoginAttempts' | 'lockedUntil'>;

export interface SessionRecord {
  readonly id: string;
  readonly userId: string;
  readonly tokenHash: string;
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
  readonly expiresAt: string;
  readonly revokedAt: string | null;
  readonly createdAt: string;
}

export interface AuditLogRecord {
  readonly id: string;
  readonly actorId: string | null;
  readonly actorEmail: string;
  readonly actorRole: Role;
  readonly action: string;
  readonly resourceType: string;
  readonly resourceId: string | null;
  readonly correlationId: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

export interface CreateUserInput {
  readonly email: string;
  readonly fullName: string;
  readonly passwordHash: string;
  readonly role: Role;
}

export interface UserRepository {
  findById(id: string): Promise<UserRecord | null>;
  findByEmail(email: string): Promise<UserRecord | null>;
  hasAnyAdmin(): Promise<boolean>;
  create(input: CreateUserInput): Promise<UserRecord>;
  bootstrapAdminAtomically(input: CreateUserInput): Promise<UserRecord>;
  recordFailedLogin(userId: string, lockedUntil: string | null): Promise<void>;
  resetFailedLogins(userId: string): Promise<void>;
  updateRole(userId: string, role: Role, expectedLockVersion: number): Promise<UserRecord | null>;
  updateActiveStatus(
    userId: string,
    isActive: boolean,
    expectedLockVersion: number,
  ): Promise<UserRecord | null>;
  listPaginated(params: {
    readonly cursor?: string;
    readonly limit: number;
    readonly role?: Role;
    readonly search?: string;
  }): Promise<CursorPage<PublicUser>>;
}

export interface SessionRepository {
  create(input: {
    readonly userId: string;
    readonly tokenHash: string;
    readonly ipAddress: string | null;
    readonly userAgent: string | null;
    readonly expiresAt: string;
  }): Promise<SessionRecord>;
  findActiveByTokenHash(tokenHash: string): Promise<SessionRecord | null>;
  revokeByTokenHash(tokenHash: string): Promise<void>;
  revokeAllForUser(userId: string): Promise<void>;
}

export interface AuditLogRepository {
  append(input: {
    readonly actorId: string | null;
    readonly actorEmail: string;
    readonly actorRole: Role;
    readonly action: string;
    readonly resourceType: string;
    readonly resourceId: string | null;
    readonly correlationId: string | null;
    readonly metadata: Readonly<Record<string, unknown>>;
  }): Promise<AuditLogRecord>;
  listPaginated(params: {
    readonly cursor?: string;
    readonly limit: number;
    readonly resourceType?: string;
    readonly action?: string;
  }): Promise<CursorPage<AuditLogRecord>>;
}
