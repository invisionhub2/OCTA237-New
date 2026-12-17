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
  AuthTransactionContext,
  AuthUnitOfWork,
  PublicUser,
  SessionRepository,
  UserRecord,
  UserRepository,
  VerificationTokenRepository,
} from '../ports/auth.repository.port.ts';
import type { EventBus } from '../ports/event-bus.port.ts';
import type { NotificationProviderPort } from '../ports/notifications.port.ts';
import type { SecurityCryptoPort } from '../ports/security.port.ts';

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1000;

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

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    isActive: user.isActive,
    emailVerified: user.emailVerifiedAt !== null,
    lockVersion: user.lockVersion,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export class AuthService {
  private readonly users: UserRepository;
  private readonly sessions: SessionRepository;
  private readonly auditLogs: AuditLogRepository;
  private readonly verificationTokens?: VerificationTokenRepository;
  private readonly unitOfWork?: AuthUnitOfWork;
  private readonly emailProvider?: NotificationProviderPort;
  private readonly appBaseUrl: string;
  private readonly isSandboxEnvironment: boolean;
  private readonly crypto: SecurityCryptoPort;
  private readonly eventBus: EventBus;

  constructor(deps: {
    readonly users: UserRepository;
    readonly sessions: SessionRepository;
    readonly auditLogs: AuditLogRepository;
    readonly verificationTokens?: VerificationTokenRepository;
    readonly unitOfWork?: AuthUnitOfWork;
    readonly emailProvider?: NotificationProviderPort;
    readonly appBaseUrl?: string;
    readonly isSandboxEnvironment?: boolean;
    readonly crypto: SecurityCryptoPort;
    readonly eventBus: EventBus;
  }) {
    this.users = deps.users;
    this.sessions = deps.sessions;
    this.auditLogs = deps.auditLogs;
    this.verificationTokens = deps.verificationTokens;
    this.unitOfWork = deps.unitOfWork;
    this.emailProvider = deps.emailProvider;
    this.appBaseUrl = deps.appBaseUrl?.replace(/\/+$/, '') || 'http://localhost:3000';
    this.isSandboxEnvironment =
      deps.isSandboxEnvironment ??
      (process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'staging');
    this.crypto = deps.crypto;
    this.eventBus = deps.eventBus;
  }

  private async runTx<T>(fn: (ctx: AuthTransactionContext) => Promise<T>): Promise<T> {
    if (this.unitOfWork) {
      return await this.unitOfWork.runInTransaction(fn);
    }
    if (!this.verificationTokens) {
      throw new Error('VerificationTokenRepository is required for token operations.');
    }
    return await fn({
      users: this.users,
      sessions: this.sessions,
      auditLogs: this.auditLogs,
      verificationTokens: this.verificationTokens,
    });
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
    this.assertPasswordStrength(input.password, meta.correlationId);
    const passwordHash = await this.crypto.hashPassword(input.password);

    const token = this.crypto.generateSessionToken();
    const tokenHash = this.crypto.hashSessionToken(token);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

    const user = await (this.unitOfWork
      ? this.unitOfWork.runInTransaction(async (tx) => {
          const created = await tx.users.bootstrapAdminAtomically({
            email: input.email.trim().toLowerCase(),
            fullName: input.fullName.trim(),
            passwordHash,
            role: Role.SUPER_ADMIN,
          });
          await tx.auditLogs.append({
            actorId: created.id,
            actorEmail: created.email,
            actorRole: created.role,
            action: 'auth.admin_bootstrapped',
            resourceType: 'user',
            resourceId: created.id,
            correlationId: meta.correlationId,
            metadata: { email: created.email, ipAddress: meta.ipAddress },
          });
          await tx.sessions.create({
            userId: created.id,
            tokenHash,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            expiresAt,
          });
          return created;
        })
      : (async () => {
          const created = await this.users.bootstrapAdminAtomically({
            email: input.email.trim().toLowerCase(),
            fullName: input.fullName.trim(),
            passwordHash,
            role: Role.SUPER_ADMIN,
          });
          await this.auditLogs.append({
            actorId: created.id,
            actorEmail: created.email,
            actorRole: created.role,
            action: 'auth.admin_bootstrapped',
            resourceType: 'user',
            resourceId: created.id,
            correlationId: meta.correlationId,
            metadata: { email: created.email, ipAddress: meta.ipAddress },
          });
          await this.sessions.create({
            userId: created.id,
            tokenHash,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            expiresAt,
          });
          return created;
        })());

    return {
      token,
      expiresAt,
      user: toPublicUser(user),
      permissions: getPermissionsForRole(user.role),
    };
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
    const token = this.crypto.generateSessionToken();
    const tokenHash = this.crypto.hashSessionToken(token);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

    const user = await (this.unitOfWork
      ? this.unitOfWork.runInTransaction(async (tx) => {
          const created = await tx.users.create({
            email: input.email.trim().toLowerCase(),
            fullName: input.fullName.trim(),
            passwordHash,
            role: Role.STUDENT,
          });
          await tx.auditLogs.append({
            actorId: created.id,
            actorEmail: created.email,
            actorRole: created.role,
            action: 'auth.user_registered',
            resourceType: 'user',
            resourceId: created.id,
            correlationId: meta.correlationId,
            metadata: { role: Role.STUDENT, ipAddress: meta.ipAddress },
          });
          await tx.sessions.create({
            userId: created.id,
            tokenHash,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            expiresAt,
          });
          return created;
        })
      : (async () => {
          const created = await this.users.create({
            email: input.email.trim().toLowerCase(),
            fullName: input.fullName.trim(),
            passwordHash,
            role: Role.STUDENT,
          });
          await this.auditLogs.append({
            actorId: created.id,
            actorEmail: created.email,
            actorRole: created.role,
            action: 'auth.user_registered',
            resourceType: 'user',
            resourceId: created.id,
            correlationId: meta.correlationId,
            metadata: { role: Role.STUDENT, ipAddress: meta.ipAddress },
          });
          await this.sessions.create({
            userId: created.id,
            tokenHash,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            expiresAt,
          });
          return created;
        })());

    return {
      token,
      expiresAt,
      user: toPublicUser(user),
      permissions: getPermissionsForRole(user.role),
    };
  }

  public async login(
    input: { readonly email: string; readonly password: string },
    meta: RequestMeta,
  ): Promise<SessionAuthResult> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const user = await this.users.findByEmail(normalizedEmail);

    if (user === null) {
      await this.auditLogs.append({
        actorId: null,
        actorEmail: normalizedEmail,
        actorRole: Role.STUDENT,
        action: 'auth.login_failed',
        resourceType: 'user',
        resourceId: null,
        correlationId: meta.correlationId,
        metadata: { reason: 'unknown_account', ipAddress: meta.ipAddress },
      });
      throw new AuthenticationError('Invalid email or password.', meta.correlationId);
    }

    if (!user.isActive) {
      await this.auditLogs.append({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'auth.login_failed',
        resourceType: 'user',
        resourceId: user.id,
        correlationId: meta.correlationId,
        metadata: { reason: 'account_deactivated', ipAddress: meta.ipAddress },
      });
      throw new AuthorizationError('This account has been deactivated.', meta.correlationId);
    }

    if (user.lockedUntil !== null && Date.parse(user.lockedUntil) > Date.now()) {
      await this.auditLogs.append({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'auth.login_failed',
        resourceType: 'user',
        resourceId: user.id,
        correlationId: meta.correlationId,
        metadata: { reason: 'account_locked', ipAddress: meta.ipAddress },
      });
      throw new AuthenticationError(
        'Account is temporarily locked due to repeated failed sign-in attempts. Please try again later.',
        meta.correlationId,
      );
    }

    const valid = await this.crypto.verifyPassword(input.password, user.passwordHash);
    if (!valid) {
      const attempt = await (this.unitOfWork
        ? this.unitOfWork.runInTransaction(async (tx) => {
            const recorded = await tx.users.recordFailedLoginAttempt(
              user.id,
              MAX_FAILED_LOGIN_ATTEMPTS,
              LOCKOUT_DURATION_MS,
            );
            await tx.auditLogs.append({
              actorId: user.id,
              actorEmail: user.email,
              actorRole: user.role,
              action: recorded.justLocked ? 'auth.account_locked' : 'auth.login_failed',
              resourceType: 'user',
              resourceId: user.id,
              correlationId: meta.correlationId,
              metadata: {
                reason: 'invalid_password',
                failedLoginAttempts: recorded.failedLoginAttempts,
                lockedUntil: recorded.lockedUntil,
                ipAddress: meta.ipAddress,
              },
            });
            return recorded;
          })
        : (async () => {
            const recorded = await this.users.recordFailedLoginAttempt(
              user.id,
              MAX_FAILED_LOGIN_ATTEMPTS,
              LOCKOUT_DURATION_MS,
            );
            await this.auditLogs.append({
              actorId: user.id,
              actorEmail: user.email,
              actorRole: user.role,
              action: recorded.justLocked ? 'auth.account_locked' : 'auth.login_failed',
              resourceType: 'user',
              resourceId: user.id,
              correlationId: meta.correlationId,
              metadata: {
                reason: 'invalid_password',
                failedLoginAttempts: recorded.failedLoginAttempts,
                lockedUntil: recorded.lockedUntil,
                ipAddress: meta.ipAddress,
              },
            });
            return recorded;
          })());
      void attempt;
      throw new AuthenticationError('Invalid email or password.', meta.correlationId);
    }

    const token = this.crypto.generateSessionToken();
    const tokenHash = this.crypto.hashSessionToken(token);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

    await (this.unitOfWork
      ? this.unitOfWork.runInTransaction(async (tx) => {
          if (user.failedLoginAttempts > 0 || user.lockedUntil !== null) {
            await tx.users.resetFailedLogins(user.id);
          }
          await tx.sessions.create({
            userId: user.id,
            tokenHash,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            expiresAt,
          });
          await tx.auditLogs.append({
            actorId: user.id,
            actorEmail: user.email,
            actorRole: user.role,
            action: 'auth.login_succeeded',
            resourceType: 'user',
            resourceId: user.id,
            correlationId: meta.correlationId,
            metadata: { ipAddress: meta.ipAddress },
          });
        })
      : (async () => {
          if (user.failedLoginAttempts > 0 || user.lockedUntil !== null) {
            await this.users.resetFailedLogins(user.id);
          }
          await this.sessions.create({
            userId: user.id,
            tokenHash,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
            expiresAt,
          });
          await this.auditLogs.append({
            actorId: user.id,
            actorEmail: user.email,
            actorRole: user.role,
            action: 'auth.login_succeeded',
            resourceType: 'user',
            resourceId: user.id,
            correlationId: meta.correlationId,
            metadata: { ipAddress: meta.ipAddress },
          });
        })());

    return {
      token,
      expiresAt,
      user: toPublicUser(user),
      permissions: getPermissionsForRole(user.role),
    };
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

  public async getPublicProfileById(userId: string): Promise<PublicUser | null> {
    const user = await this.users.findById(userId);
    return user && user.isActive ? toPublicUser(user) : null;
  }

  public async logout(
    rawToken: string,
    actor?: AuthenticatedActor,
    meta?: RequestMeta,
  ): Promise<void> {
    if (!rawToken) {
      return;
    }
    const tokenHash = this.crypto.hashSessionToken(rawToken);
    await this.sessions.revokeByTokenHash(tokenHash);
    if (actor) {
      await this.auditLogs.append({
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'auth.logout',
        resourceType: 'session',
        resourceId: null,
        correlationId: meta?.correlationId ?? null,
        metadata: { ipAddress: meta?.ipAddress ?? null },
      });
    }
  }

  public async requestEmailVerification(
    actor: AuthenticatedActor,
    meta: RequestMeta,
  ): Promise<{
    readonly status: 'SENT' | 'ALREADY_VERIFIED' | 'SANDBOX_PREVIEW';
    readonly deliveryMode: 'live' | 'sandbox';
    readonly verificationToken?: string;
  }> {
    const user = await this.users.findById(actor.id);
    if (!user) {
      throw new NotFoundError('User', actor.id, meta.correlationId);
    }
    if (user.emailVerifiedAt !== null) {
      return { status: 'ALREADY_VERIFIED', deliveryMode: 'live' };
    }

    const rawToken = this.crypto.generateSessionToken();
    const tokenHash = this.crypto.hashSessionToken(rawToken);
    const expiresAt = new Date(Date.now() + EMAIL_VERIFY_TTL_MS).toISOString();

    await this.runTx(async (tx) => {
      await tx.verificationTokens.invalidateActiveTokens(user.id, 'email_verify');
      await tx.verificationTokens.createToken({
        userId: user.id,
        purpose: 'email_verify',
        tokenHash,
        expiresAt,
      });
      await tx.auditLogs.append({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'auth.email_verification_requested',
        resourceType: 'user',
        resourceId: user.id,
        correlationId: meta.correlationId,
        metadata: { ipAddress: meta.ipAddress },
      });
    });

    const verifyUrl = `${this.appBaseUrl}/verify-email?token=${encodeURIComponent(rawToken)}`;
    let deliveryMode: 'live' | 'sandbox' = 'sandbox';
    if (this.emailProvider) {
      const delivery = await this.emailProvider.sendEmail({
        toEmail: user.email,
        subject: 'Verify your OCTA237 account email',
        text: `Verify your email address using this single-use link (valid 24 hours): ${verifyUrl}`,
        html: `<p>Verify your email address for OCTA237 using this single-use link (valid 24 hours):</p><p><a href="${verifyUrl}">Verify email address</a></p>`,
        idempotencyKey: `email-verify:${tokenHash}`,
        correlationId: meta.correlationId,
      });
      deliveryMode = delivery.mode;
    }

    return {
      status: deliveryMode === 'live' ? 'SENT' : 'SANDBOX_PREVIEW',
      deliveryMode,
      ...(this.isSandboxEnvironment ? { verificationToken: rawToken } : {}),
    };
  }

  public async confirmEmailVerification(
    rawToken: string,
    meta: RequestMeta,
  ): Promise<{ readonly user: PublicUser }> {
    const tokenHash = this.crypto.hashSessionToken(rawToken.trim());
    const verifiedUser = await this.runTx(async (tx) => {
      const consumed = await tx.verificationTokens.consumeValidToken({
        purpose: 'email_verify',
        tokenHash,
      });
      if (!consumed) {
        throw new ValidationError(
          'Verification token is invalid, expired, or has already been used.',
          { field: 'token' },
          meta.correlationId,
        );
      }
      const updated = await tx.users.markEmailVerified(consumed.userId);
      if (!updated) {
        throw new NotFoundError('User', consumed.userId, meta.correlationId);
      }
      await tx.auditLogs.append({
        actorId: updated.id,
        actorEmail: updated.email,
        actorRole: updated.role,
        action: 'auth.email_verified',
        resourceType: 'user',
        resourceId: updated.id,
        correlationId: meta.correlationId,
        metadata: { ipAddress: meta.ipAddress },
      });
      return updated;
    });

    return { user: toPublicUser(verifiedUser) };
  }

  public async requestPasswordReset(
    email: string,
    meta: RequestMeta,
  ): Promise<{
    readonly accepted: true;
    readonly message: string;
    readonly deliveryMode?: 'live' | 'sandbox';
    readonly resetToken?: string;
  }> {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await this.users.findByEmail(normalizedEmail);
    const genericMessage =
      'If an active account exists for that email address, password reset instructions have been issued.';

    if (!user || !user.isActive) {
      return { accepted: true, message: genericMessage };
    }

    const rawToken = this.crypto.generateSessionToken();
    const tokenHash = this.crypto.hashSessionToken(rawToken);
    const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS).toISOString();

    await this.runTx(async (tx) => {
      await tx.verificationTokens.invalidateActiveTokens(user.id, 'password_reset');
      await tx.verificationTokens.createToken({
        userId: user.id,
        purpose: 'password_reset',
        tokenHash,
        expiresAt,
      });
      await tx.auditLogs.append({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'auth.password_reset_requested',
        resourceType: 'user',
        resourceId: user.id,
        correlationId: meta.correlationId,
        metadata: { ipAddress: meta.ipAddress },
      });
    });

    const resetUrl = `${this.appBaseUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
    let deliveryMode: 'live' | 'sandbox' = 'sandbox';
    if (this.emailProvider) {
      const delivery = await this.emailProvider.sendEmail({
        toEmail: user.email,
        subject: 'OCTA237 password reset instructions',
        text: `Reset your OCTA237 password using this single-use link (valid 30 minutes): ${resetUrl}`,
        html: `<p>Reset your OCTA237 password using this single-use link (valid 30 minutes):</p><p><a href="${resetUrl}">Reset password</a></p>`,
        idempotencyKey: `password-reset:${tokenHash}`,
        correlationId: meta.correlationId,
      });
      deliveryMode = delivery.mode;
    }

    return {
      accepted: true,
      message: genericMessage,
      deliveryMode,
      ...(this.isSandboxEnvironment ? { resetToken: rawToken } : {}),
    };
  }

  public async confirmPasswordReset(
    input: { readonly token: string; readonly newPassword: string },
    meta: RequestMeta,
  ): Promise<{ readonly reset: true }> {
    this.assertPasswordStrength(input.newPassword, meta.correlationId);
    const tokenHash = this.crypto.hashSessionToken(input.token.trim());
    const passwordHash = await this.crypto.hashPassword(input.newPassword);

    await this.runTx(async (tx) => {
      const consumed = await tx.verificationTokens.consumeValidToken({
        purpose: 'password_reset',
        tokenHash,
      });
      if (!consumed) {
        throw new ValidationError(
          'Password reset token is invalid, expired, or has already been used.',
          { field: 'token' },
          meta.correlationId,
        );
      }
      const updated = await tx.users.updatePasswordAndUnlock(consumed.userId, passwordHash);
      if (!updated) {
        throw new NotFoundError('User', consumed.userId, meta.correlationId);
      }
      await tx.sessions.revokeAllForUser(updated.id);
      await tx.auditLogs.append({
        actorId: updated.id,
        actorEmail: updated.email,
        actorRole: updated.role,
        action: 'auth.password_reset_completed',
        resourceType: 'user',
        resourceId: updated.id,
        correlationId: meta.correlationId,
        metadata: { ipAddress: meta.ipAddress },
      });
    });

    return { reset: true };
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

    const { existing, updated } = await (this.unitOfWork
      ? this.unitOfWork.runInTransaction(async (tx) => {
          const found = await tx.users.findById(params.targetUserId);
          if (found === null) {
            throw new NotFoundError('User', params.targetUserId, correlationId);
          }
          if (actor.id === found.id && params.role !== Role.SUPER_ADMIN) {
            throw new ValidationError(
              'You cannot demote your own Super Admin account.',
              undefined,
              correlationId,
            );
          }
          const saved = await tx.users.updateRole(
            params.targetUserId,
            params.role,
            params.expectedLockVersion,
          );
          if (saved === null) {
            throw new ConflictError(
              'User record was modified concurrently. Refresh and try again.',
              undefined,
              correlationId,
            );
          }
          await tx.auditLogs.append({
            actorId: actor.id,
            actorEmail: actor.email,
            actorRole: actor.role,
            action: 'auth.user_role_updated',
            resourceType: 'user',
            resourceId: saved.id,
            correlationId,
            metadata: {
              targetEmail: saved.email,
              previousRole: found.role,
              newRole: saved.role,
            },
          });
          return { existing: found, updated: saved };
        })
      : (async () => {
          const found = await this.users.findById(params.targetUserId);
          if (found === null) {
            throw new NotFoundError('User', params.targetUserId, correlationId);
          }
          if (actor.id === found.id && params.role !== Role.SUPER_ADMIN) {
            throw new ValidationError(
              'You cannot demote your own Super Admin account.',
              undefined,
              correlationId,
            );
          }
          const saved = await this.users.updateRole(
            params.targetUserId,
            params.role,
            params.expectedLockVersion,
          );
          if (saved === null) {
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
            resourceId: saved.id,
            correlationId,
            metadata: {
              targetEmail: saved.email,
              previousRole: found.role,
              newRole: saved.role,
            },
          });
          return { existing: found, updated: saved };
        })());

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

    const updated = await (this.unitOfWork
      ? this.unitOfWork.runInTransaction(async (tx) => {
          const saved = await tx.users.updateActiveStatus(
            params.targetUserId,
            params.isActive,
            params.expectedLockVersion,
          );
          if (saved === null) {
            throw new ConflictError(
              'User record was not found or modified concurrently.',
              undefined,
              correlationId,
            );
          }
          if (!params.isActive) {
            await tx.sessions.revokeAllForUser(saved.id);
          }
          await tx.auditLogs.append({
            actorId: actor.id,
            actorEmail: actor.email,
            actorRole: actor.role,
            action: params.isActive ? 'auth.user_activated' : 'auth.user_deactivated',
            resourceType: 'user',
            resourceId: saved.id,
            correlationId,
            metadata: { targetEmail: saved.email },
          });
          return saved;
        })
      : (async () => {
          const saved = await this.users.updateActiveStatus(
            params.targetUserId,
            params.isActive,
            params.expectedLockVersion,
          );
          if (saved === null) {
            throw new ConflictError(
              'User record was not found or modified concurrently.',
              undefined,
              correlationId,
            );
          }
          if (!params.isActive) {
            await this.sessions.revokeAllForUser(saved.id);
          }
          await this.auditLogs.append({
            actorId: actor.id,
            actorEmail: actor.email,
            actorRole: actor.role,
            action: params.isActive ? 'auth.user_activated' : 'auth.user_deactivated',
            resourceType: 'user',
            resourceId: saved.id,
            correlationId,
            metadata: { targetEmail: saved.email },
          });
          return saved;
        })());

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
}
