import {
  Permission,
  Role,
  assertCan,
  getPermissionsForRole,
  type AuthenticatedActor,
} from '../../domain/auth/rbac.ts';
import {
  AuthenticationError,
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../domain/errors/app-error.ts';
import type { CursorPage } from '../../domain/pagination/cursor.ts';
import type {
  AuditLogRecord,
  AuditLogRepository,
  PublicUser,
  SessionRepository,
  UserRecord,
  UserRepository,
} from '../ports/auth.repository.port.ts';
import type { EventBus } from '../ports/event-bus.port.ts';
import type { SecurityCryptoPort } from '../ports/security.port.ts';

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export interface SessionAuthResult {
  readonly token: string;
  readonly expiresAt: string;
  readonly user: PublicUser;
  readonly permissions: readonly Permission[];
}

export interface RequestMeta {
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
  readonly correlationId: string;
}

function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    isActive: user.isActive,
    lockVersion: user.lockVersion,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export class AuthService {
  private readonly users: UserRepository;
  private readonly sessions: SessionRepository;
  private readonly auditLogs: AuditLogRepository;
  private readonly crypto: SecurityCryptoPort;
  private readonly eventBus: EventBus;
  private bootstrapLock = false;

  constructor(deps: {
    readonly users: UserRepository;
    readonly sessions: SessionRepository;
    readonly auditLogs: AuditLogRepository;
    readonly crypto: SecurityCryptoPort;
    readonly eventBus: EventBus;
  }) {
    this.users = deps.users;
    this.sessions = deps.sessions;
    this.auditLogs = deps.auditLogs;
    this.crypto = deps.crypto;
    this.eventBus = deps.eventBus;
  }

  public async getBootstrapStatus(): Promise<{ readonly needsAdminBootstrap: boolean }> {
    const hasAdmin = await this.users.hasAnyAdmin();
    return { needsAdminBootstrap: !hasAdmin };
  }

  /**
   * One-time bootstrap creating the initial super_admin account when no admin exists yet.
   * Locks permanently after the first admin is claimed.
   */
  public async bootstrapFirstAdmin(
    input: { readonly email: string; readonly fullName: string; readonly password: string },
    meta: RequestMeta,
  ): Promise<SessionAuthResult> {
    if (this.bootstrapLock) {
      throw new ConflictError(
        'Admin bootstrap is already in progress.',
        undefined,
        meta.correlationId,
      );
    }
    this.bootstrapLock = true;
    try {
      const hasAdmin = await this.users.hasAnyAdmin();
      if (hasAdmin) {
        throw new ConflictError(
          'An administrator account has already been configured.',
          undefined,
          meta.correlationId,
        );
      }

      this.assertPasswordStrength(input.password, meta.correlationId);
      const passwordHash = await this.crypto.hashPassword(input.password);
      const user = await this.users.create({
        email: input.email.trim().toLowerCase(),
        fullName: input.fullName.trim(),
        passwordHash,
        role: Role.SUPER_ADMIN,
      });

      await this.auditLogs.append({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'auth.admin_bootstrapped',
        resourceType: 'user',
        resourceId: user.id,
        correlationId: meta.correlationId,
        metadata: { email: user.email },
      });

      return await this.issueSession(user, meta);
    } finally {
      this.bootstrapLock = false;
    }
  }

  /**
   * Public self-registration always assigns the least-privileged STUDENT role.
   */
  public async register(
    input: { readonly email: string; readonly fullName: string; readonly password: string },
    meta: RequestMeta,
  ): Promise<SessionAuthResult> {
    this.assertPasswordStrength(input.password, meta.correlationId);
    const passwordHash = await this.crypto.hashPassword(input.password);
    const user = await this.users.create({
      email: input.email.trim().toLowerCase(),
      fullName: input.fullName.trim(),
      passwordHash,
      role: Role.STUDENT,
    });

    await this.auditLogs.append({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'auth.user_registered',
      resourceType: 'user',
      resourceId: user.id,
      correlationId: meta.correlationId,
      metadata: { role: Role.STUDENT },
    });

    return await this.issueSession(user, meta);
  }

  public async login(
    input: { readonly email: string; readonly password: string },
    meta: RequestMeta,
  ): Promise<SessionAuthResult> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const user = await this.users.findByEmail(normalizedEmail);

    if (user === null) {
      throw new AuthenticationError('Invalid email or password.', meta.correlationId);
    }

    if (!user.isActive) {
      throw new AuthorizationError('This account has been deactivated.', meta.correlationId);
    }

    if (user.lockedUntil !== null && Date.parse(user.lockedUntil) > Date.now()) {
      throw new AuthenticationError(
        'Account is temporarily locked due to repeated failed sign-in attempts. Please try again later.',
        meta.correlationId,
      );
    }

    const valid = await this.crypto.verifyPassword(input.password, user.passwordHash);
    if (!valid) {
      const nextAttempts = user.failedLoginAttempts + 1;
      const lockedUntil =
        nextAttempts >= MAX_FAILED_LOGIN_ATTEMPTS
          ? new Date(Date.now() + LOCKOUT_DURATION_MS).toISOString()
          : null;
      await this.users.recordFailedLogin(user.id, lockedUntil);
      throw new AuthenticationError('Invalid email or password.', meta.correlationId);
    }

    if (user.failedLoginAttempts > 0 || user.lockedUntil !== null) {
      await this.users.resetFailedLogins(user.id);
    }

    return await this.issueSession(user, meta);
  }

  public async authenticateBearerToken(rawToken: string): Promise<AuthenticatedActor | null> {
    if (!rawToken || rawToken.length < 16) {
      return null;
    }
    const tokenHash = this.crypto.hashSessionToken(rawToken);
    const session = await this.sessions.findActiveByTokenHash(tokenHash);
    if (session === null) {
      return null;
    }
    const user = await this.users.findById(session.userId);
    if (user === null || !user.isActive) {
      return null;
    }
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      isActive: user.isActive,
    };
  }

  public async logout(rawToken: string): Promise<void> {
    if (!rawToken) {
      return;
    }
    const tokenHash = this.crypto.hashSessionToken(rawToken);
    await this.sessions.revokeByTokenHash(tokenHash);
  }

  public async listUsers(
    actor: AuthenticatedActor,
    params: {
      readonly cursor?: string;
      readonly limit?: number;
      readonly role?: Role;
      readonly search?: string;
    },
    correlationId: string,
  ): Promise<CursorPage<PublicUser>> {
    assertCan(actor, Permission.USER_READ, correlationId);
    return await this.users.listPaginated({
      cursor: params.cursor,
      limit: params.limit ?? 20,
      role: params.role,
      search: params.search,
    });
  }

  public async updateUserRole(
    actor: AuthenticatedActor,
    params: {
      readonly targetUserId: string;
      readonly role: Role;
      readonly expectedLockVersion: number;
    },
    correlationId: string,
  ): Promise<PublicUser> {
    assertCan(actor, Permission.USER_MANAGE_ROLES, correlationId);

    const existing = await this.users.findById(params.targetUserId);
    if (existing === null) {
      throw new NotFoundError('User', params.targetUserId, correlationId);
    }

    if (actor.id === existing.id && params.role !== Role.SUPER_ADMIN) {
      throw new ValidationError(
        'You cannot demote your own Super Admin account.',
        undefined,
        correlationId,
      );
    }

    const updated = await this.users.updateRole(
      params.targetUserId,
      params.role,
      params.expectedLockVersion,
    );
    if (updated === null) {
      throw new ConflictError(
        'User record was modified concurrently. Refresh and try again.',
        undefined,
        correlationId,
      );
    }

    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'auth.user_role_updated',
      resourceType: 'user',
      resourceId: updated.id,
      correlationId,
      metadata: {
        targetEmail: updated.email,
        previousRole: existing.role,
        newRole: updated.role,
      },
    });

    await this.eventBus.publish({
      eventId: this.crypto.generateId(),
      eventType: 'auth.user_role_changed',
      occurredAt: new Date().toISOString(),
      correlationId,
      payload: {
        targetUserId: updated.id,
        previousRole: existing.role,
        newRole: updated.role,
        actorId: actor.id,
      },
    });

    return toPublicUser(updated);
  }

  public async updateUserActiveStatus(
    actor: AuthenticatedActor,
    params: {
      readonly targetUserId: string;
      readonly isActive: boolean;
      readonly expectedLockVersion: number;
    },
    correlationId: string,
  ): Promise<PublicUser> {
    assertCan(actor, Permission.USER_MANAGE_ROLES, correlationId);

    if (actor.id === params.targetUserId && !params.isActive) {
      throw new ValidationError(
        'You cannot deactivate your own account.',
        undefined,
        correlationId,
      );
    }

    const updated = await this.users.updateActiveStatus(
      params.targetUserId,
      params.isActive,
      params.expectedLockVersion,
    );
    if (updated === null) {
      throw new ConflictError(
        'User record was not found or modified concurrently.',
        undefined,
        correlationId,
      );
    }

    if (!params.isActive) {
      await this.sessions.revokeAllForUser(updated.id);
    }

    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: params.isActive ? 'auth.user_activated' : 'auth.user_deactivated',
      resourceType: 'user',
      resourceId: updated.id,
      correlationId,
      metadata: { targetEmail: updated.email },
    });

    return toPublicUser(updated);
  }

  public async listAuditLogs(
    actor: AuthenticatedActor,
    params: {
      readonly cursor?: string;
      readonly limit?: number;
      readonly resourceType?: string;
      readonly action?: string;
    },
    correlationId: string,
  ): Promise<CursorPage<AuditLogRecord>> {
    assertCan(actor, Permission.AUDIT_READ, correlationId);
    return await this.auditLogs.listPaginated({
      cursor: params.cursor,
      limit: params.limit ?? 25,
      resourceType: params.resourceType,
      action: params.action,
    });
  }

  private assertPasswordStrength(password: string, correlationId: string): void {
    if (password.length < 8 || password.length > 128) {
      throw new ValidationError(
        'Password must be between 8 and 128 characters.',
        { field: 'password' },
        correlationId,
      );
    }
  }

  private async issueSession(user: UserRecord, meta: RequestMeta): Promise<SessionAuthResult> {
    const token = this.crypto.generateSessionToken();
    const tokenHash = this.crypto.hashSessionToken(token);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

    await this.sessions.create({
      userId: user.id,
      tokenHash,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      expiresAt,
    });

    return {
      token,
      expiresAt,
      user: toPublicUser(user),
      permissions: getPermissionsForRole(user.role),
    };
  }
}
