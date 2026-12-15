import { and, desc, eq, gt, ilike, isNull, lt, or, sql } from 'drizzle-orm';
import type {
  AuditLogRecord,
  AuditLogRepository,
  AuthTransactionContext,
  AuthUnitOfWork,
  CreateUserInput,
  FailedLoginAttemptResult,
  PublicUser,
  SessionRecord,
  SessionRepository,
  UserRecord,
  UserRepository,
  VerificationPurpose,
  VerificationTokenRecord,
  VerificationTokenRepository,
} from '../../../application/ports/auth.repository.port.ts';
import type { AppDatabase } from '../../../db/index.ts';
import { auditLogs, sessions, users, verificationTokens } from '../../../db/schema.ts';
import type { Role } from '../../../domain/auth/rbac.ts';
import { ConflictError, InternalError } from '../../../domain/errors/app-error.ts';
import {
  clampPageLimit,
  decodeCursor,
  encodeCursor,
  type CursorPage,
} from '../../../domain/pagination/cursor.ts';

type DbExecutor = Pick<AppDatabase, 'select' | 'insert' | 'update' | 'delete' | 'execute'>;

function mapUserRow(row: typeof users.$inferSelect): UserRecord {
  return {
    id: row.id,
    email: row.email,
    fullName: row.fullName,
    passwordHash: row.passwordHash,
    role: row.role as Role,
    isActive: row.isActive,
    failedLoginAttempts: row.failedLoginAttempts,
    lockedUntil: row.lockedUntil ? row.lockedUntil.toISOString() : null,
    emailVerifiedAt: row.emailVerifiedAt ? row.emailVerifiedAt.toISOString() : null,
    lockVersion: row.lockVersion,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toPublicUser(row: typeof users.$inferSelect): PublicUser {
  return {
    id: row.id,
    email: row.email,
    fullName: row.fullName,
    role: row.role as Role,
    isActive: row.isActive,
    emailVerified: row.emailVerifiedAt !== null,
    lockVersion: row.lockVersion,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapSessionRow(row: typeof sessions.$inferSelect): SessionRecord {
  return {
    id: row.id,
    userId: row.userId,
    tokenHash: row.tokenHash,
    ipAddress: row.ipAddress,
    userAgent: row.userAgent,
    expiresAt: row.expiresAt.toISOString(),
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapAuditRow(row: typeof auditLogs.$inferSelect): AuditLogRecord {
  return {
    id: row.id,
    actorId: row.actorId,
    actorEmail: row.actorEmail,
    actorRole: row.actorRole as Role,
    action: row.action,
    resourceType: row.resourceType,
    resourceId: row.resourceId,
    correlationId: row.correlationId,
    metadata: row.metadata,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapVerificationRow(row: typeof verificationTokens.$inferSelect): VerificationTokenRecord {
  return {
    id: row.id,
    userId: row.userId,
    purpose: row.purpose as VerificationPurpose,
    tokenHash: row.tokenHash,
    expiresAt: row.expiresAt.toISOString(),
    consumedAt: row.consumedAt ? row.consumedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

function getPgErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  const direct = (error as { code?: unknown }).code;
  if (typeof direct === 'string') {
    return direct;
  }
  const cause = (error as { cause?: unknown }).cause;
  if (
    typeof cause === 'object' &&
    cause !== null &&
    typeof (cause as { code?: unknown }).code === 'string'
  ) {
    return (cause as { code: string }).code;
  }
  return undefined;
}

export class DrizzleUserRepository implements UserRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  public async findById(id: string): Promise<UserRecord | null> {
    try {
      const [row] = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
      return row ? mapUserRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to look up user.', error);
    }
  }

  public async findByEmail(email: string): Promise<UserRecord | null> {
    try {
      const [row] = await this.db
        .select()
        .from(users)
        .where(eq(users.email, email.toLowerCase()))
        .limit(1);
      return row ? mapUserRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to look up user by email.', error);
    }
  }

  public async hasAnyAdmin(): Promise<boolean> {
    try {
      const [row] = await this.db
        .select({ id: users.id })
        .from(users)
        .where(or(eq(users.role, 'super_admin'), eq(users.role, 'curriculum_admin')))
        .limit(1);
      return row !== undefined;
    } catch (error) {
      throw new InternalError('Failed to check admin existence.', error);
    }
  }

  public async create(input: CreateUserInput): Promise<UserRecord> {
    try {
      const [row] = await this.db
        .insert(users)
        .values({
          email: input.email.toLowerCase(),
          fullName: input.fullName,
          passwordHash: input.passwordHash,
          role: input.role,
        })
        .returning();
      if (!row) {
        throw new InternalError('User creation returned no record.');
      }
      return mapUserRow(row);
    } catch (error) {
      if (getPgErrorCode(error) === '23505') {
        throw new ConflictError('An account with this email already exists.');
      }
      throw new InternalError('Failed to create user account.', error);
    }
  }

  public async bootstrapAdminAtomically(input: CreateUserInput): Promise<UserRecord> {
    const runWithExecutor = async (exec: DbExecutor): Promise<UserRecord> => {
      await exec.execute(sql`SELECT pg_advisory_xact_lock(99991111)`);
      const [existing] = await exec
        .select({ id: users.id })
        .from(users)
        .where(or(eq(users.role, 'super_admin'), eq(users.role, 'curriculum_admin')))
        .limit(1);

      if (existing) {
        throw new ConflictError('An administrator account has already been configured.');
      }

      const [row] = await exec
        .insert(users)
        .values({
          email: input.email.toLowerCase(),
          fullName: input.fullName,
          passwordHash: input.passwordHash,
          role: input.role,
        })
        .returning();

      if (!row) {
        throw new InternalError('Admin bootstrap insertion failed.');
      }
      return mapUserRow(row);
    };

    try {
      if ('transaction' in this.db && typeof (this.db as AppDatabase).transaction === 'function') {
        return await (this.db as AppDatabase).transaction(async (tx) => runWithExecutor(tx));
      }
      return await runWithExecutor(this.db);
    } catch (error) {
      if (error instanceof ConflictError || error instanceof InternalError) {
        throw error;
      }
      if (getPgErrorCode(error) === '23505') {
        throw new ConflictError('An account with this email already exists.');
      }
      throw new InternalError('Failed to bootstrap admin account transactionally.', error);
    }
  }

  public async recordFailedLoginAttempt(
    userId: string,
    maxAttempts: number,
    lockDurationMs: number,
  ): Promise<FailedLoginAttemptResult> {
    try {
      const [row] = await this.db
        .update(users)
        .set({
          failedLoginAttempts: sql`${users.failedLoginAttempts} + 1`,
          lockedUntil: sql`CASE WHEN ${users.failedLoginAttempts} + 1 >= ${maxAttempts} THEN NOW() + (${lockDurationMs} * interval '1 millisecond') ELSE ${users.lockedUntil} END`,
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId))
        .returning({
          failedLoginAttempts: users.failedLoginAttempts,
          lockedUntil: users.lockedUntil,
        });

      const attempts = row?.failedLoginAttempts ?? 0;
      const lockedUntil = row?.lockedUntil ? row.lockedUntil.toISOString() : null;
      return {
        failedLoginAttempts: attempts,
        lockedUntil,
        justLocked: attempts >= maxAttempts && lockedUntil !== null,
      };
    } catch (error) {
      throw new InternalError('Failed to record login attempt.', error);
    }
  }

  public async resetFailedLogins(userId: string): Promise<void> {
    try {
      await this.db
        .update(users)
        .set({
          failedLoginAttempts: 0,
          lockedUntil: null,
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId));
    } catch (error) {
      throw new InternalError('Failed to reset login attempts.', error);
    }
  }

  public async updatePasswordAndUnlock(
    userId: string,
    passwordHash: string,
  ): Promise<UserRecord | null> {
    try {
      const [row] = await this.db
        .update(users)
        .set({
          passwordHash,
          failedLoginAttempts: 0,
          lockedUntil: null,
          lockVersion: sql`${users.lockVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId))
        .returning();
      return row ? mapUserRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to update user password.', error);
    }
  }

  public async markEmailVerified(userId: string): Promise<UserRecord | null> {
    try {
      const [row] = await this.db
        .update(users)
        .set({
          emailVerifiedAt: sql`COALESCE(${users.emailVerifiedAt}, NOW())`,
          lockVersion: sql`${users.lockVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId))
        .returning();
      return row ? mapUserRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to mark email verified.', error);
    }
  }

  public async updateRole(
    userId: string,
    role: Role,
    expectedLockVersion: number,
  ): Promise<UserRecord | null> {
    try {
      const [row] = await this.db
        .update(users)
        .set({
          role,
          lockVersion: sql`${users.lockVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(and(eq(users.id, userId), eq(users.lockVersion, expectedLockVersion)))
        .returning();
      return row ? mapUserRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to update user role.', error);
    }
  }

  public async updateActiveStatus(
    userId: string,
    isActive: boolean,
    expectedLockVersion: number,
  ): Promise<UserRecord | null> {
    try {
      const [row] = await this.db
        .update(users)
        .set({
          isActive,
          lockVersion: sql`${users.lockVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(and(eq(users.id, userId), eq(users.lockVersion, expectedLockVersion)))
        .returning();
      return row ? mapUserRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to update user active status.', error);
    }
  }

  public async listPaginated(params: {
    readonly cursor?: string;
    readonly limit: number;
    readonly role?: Role;
    readonly search?: string;
  }): Promise<CursorPage<PublicUser>> {
    const limit = clampPageLimit(params.limit);
    const conditions = [];

    if (params.role !== undefined) {
      conditions.push(eq(users.role, params.role));
    }
    if (params.search && params.search.trim().length > 0) {
      const pattern = `%${params.search.trim()}%`;
      conditions.push(or(ilike(users.email, pattern), ilike(users.fullName, pattern)));
    }
    if (params.cursor) {
      const decoded = decodeCursor(params.cursor);
      const cursorDate = new Date(decoded.sortValue);
      conditions.push(
        or(
          lt(users.createdAt, cursorDate),
          and(eq(users.createdAt, cursorDate), lt(users.id, decoded.id)),
        ),
      );
    }

    try {
      const rows = await this.db
        .select()
        .from(users)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(users.createdAt), desc(users.id))
        .limit(limit + 1);

      const hasMore = rows.length > limit;
      const sliced = hasMore ? rows.slice(0, limit) : rows;
      const last = sliced[sliced.length - 1];

      return {
        items: sliced.map(toPublicUser),
        hasMore,
        nextCursor:
          hasMore && last
            ? encodeCursor({ sortValue: last.createdAt.toISOString(), id: last.id })
            : null,
      };
    } catch (error) {
      throw new InternalError('Failed to list users.', error);
    }
  }
}

export class DrizzleSessionRepository implements SessionRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  public async create(input: {
    readonly userId: string;
    readonly tokenHash: string;
    readonly ipAddress: string | null;
    readonly userAgent: string | null;
    readonly expiresAt: string;
  }): Promise<SessionRecord> {
    try {
      const [row] = await this.db
        .insert(sessions)
        .values({
          userId: input.userId,
          tokenHash: input.tokenHash,
          ipAddress: input.ipAddress,
          userAgent: input.userAgent,
          expiresAt: new Date(input.expiresAt),
        })
        .returning();
      if (!row) {
        throw new InternalError('Session creation failed.');
      }
      return mapSessionRow(row);
    } catch (error) {
      throw new InternalError('Failed to persist session.', error);
    }
  }

  public async findActiveByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
    try {
      const [row] = await this.db
        .select()
        .from(sessions)
        .where(
          and(
            eq(sessions.tokenHash, tokenHash),
            isNull(sessions.revokedAt),
            gt(sessions.expiresAt, new Date()),
          ),
        )
        .limit(1);
      return row ? mapSessionRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to validate session.', error);
    }
  }

  public async revokeByTokenHash(tokenHash: string): Promise<void> {
    try {
      await this.db
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt)));
    } catch (error) {
      throw new InternalError('Failed to revoke session.', error);
    }
  }

  public async revokeAllForUser(userId: string): Promise<void> {
    try {
      await this.db
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
    } catch (error) {
      throw new InternalError('Failed to revoke user sessions.', error);
    }
  }
}

export class DrizzleAuditLogRepository implements AuditLogRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  public async append(input: {
    readonly actorId: string | null;
    readonly actorEmail: string;
    readonly actorRole: Role;
    readonly action: string;
    readonly resourceType: string;
    readonly resourceId: string | null;
    readonly correlationId: string | null;
    readonly metadata: Readonly<Record<string, unknown>>;
  }): Promise<AuditLogRecord> {
    try {
      const [row] = await this.db
        .insert(auditLogs)
        .values({
          actorId: input.actorId,
          actorEmail: input.actorEmail,
          actorRole: input.actorRole,
          action: input.action,
          resourceType: input.resourceType,
          resourceId: input.resourceId,
          correlationId: input.correlationId,
          metadata: { ...input.metadata },
        })
        .returning();
      if (!row) {
        throw new InternalError('Audit log insert returned no record.');
      }
      return mapAuditRow(row);
    } catch (error) {
      throw new InternalError('Failed to append audit log.', error);
    }
  }

  public async listPaginated(params: {
    readonly cursor?: string;
    readonly limit: number;
    readonly resourceType?: string;
    readonly action?: string;
  }): Promise<CursorPage<AuditLogRecord>> {
    const limit = clampPageLimit(params.limit);
    const conditions = [];

    if (params.resourceType) {
      conditions.push(eq(auditLogs.resourceType, params.resourceType));
    }
    if (params.action) {
      conditions.push(ilike(auditLogs.action, `%${params.action.trim()}%`));
    }
    if (params.cursor) {
      const decoded = decodeCursor(params.cursor);
      const cursorDate = new Date(decoded.sortValue);
      conditions.push(
        or(
          lt(auditLogs.createdAt, cursorDate),
          and(eq(auditLogs.createdAt, cursorDate), lt(auditLogs.id, decoded.id)),
        ),
      );
    }

    try {
      const rows = await this.db
        .select()
        .from(auditLogs)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
        .limit(limit + 1);

      const hasMore = rows.length > limit;
      const sliced = hasMore ? rows.slice(0, limit) : rows;
      const last = sliced[sliced.length - 1];

      return {
        items: sliced.map(mapAuditRow),
        hasMore,
        nextCursor:
          hasMore && last
            ? encodeCursor({ sortValue: last.createdAt.toISOString(), id: last.id })
            : null,
      };
    } catch (error) {
      throw new InternalError('Failed to query audit logs.', error);
    }
  }
}

export class DrizzleVerificationTokenRepository implements VerificationTokenRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  public async createToken(params: {
    readonly userId: string;
    readonly purpose: VerificationPurpose;
    readonly tokenHash: string;
    readonly expiresAt: string;
  }): Promise<VerificationTokenRecord> {
    try {
      const [row] = await this.db
        .insert(verificationTokens)
        .values({
          userId: params.userId,
          purpose: params.purpose,
          tokenHash: params.tokenHash,
          expiresAt: new Date(params.expiresAt),
        })
        .returning();
      if (!row) {
        throw new InternalError('Failed to persist verification token.');
      }
      return mapVerificationRow(row);
    } catch (error) {
      throw new InternalError('Failed to create verification token.', error);
    }
  }

  public async consumeValidToken(params: {
    readonly purpose: VerificationPurpose;
    readonly tokenHash: string;
  }): Promise<VerificationTokenRecord | null> {
    try {
      const [row] = await this.db
        .update(verificationTokens)
        .set({ consumedAt: new Date() })
        .where(
          and(
            eq(verificationTokens.purpose, params.purpose),
            eq(verificationTokens.tokenHash, params.tokenHash),
            isNull(verificationTokens.consumedAt),
            gt(verificationTokens.expiresAt, new Date()),
          ),
        )
        .returning();
      return row ? mapVerificationRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to consume verification token.', error);
    }
  }

  public async invalidateActiveTokens(userId: string, purpose: VerificationPurpose): Promise<void> {
    try {
      await this.db
        .update(verificationTokens)
        .set({ consumedAt: new Date() })
        .where(
          and(
            eq(verificationTokens.userId, userId),
            eq(verificationTokens.purpose, purpose),
            isNull(verificationTokens.consumedAt),
          ),
        );
    } catch (error) {
      throw new InternalError('Failed to invalidate active tokens.', error);
    }
  }
}

export class DrizzleAuthUnitOfWork implements AuthUnitOfWork {
  private readonly db: AppDatabase;

  constructor(db: AppDatabase) {
    this.db = db;
  }

  public async runInTransaction<T>(fn: (ctx: AuthTransactionContext) => Promise<T>): Promise<T> {
    return await this.db.transaction(async (tx) =>
      fn({
        users: new DrizzleUserRepository(tx),
        sessions: new DrizzleSessionRepository(tx),
        auditLogs: new DrizzleAuditLogRepository(tx),
        verificationTokens: new DrizzleVerificationTokenRepository(tx),
      }),
    );
  }
}
