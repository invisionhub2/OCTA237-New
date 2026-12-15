import crypto from 'node:crypto';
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
import type {
  CreateSubjectInput,
  CreateTopicInput,
  SubjectRepository,
  SyllabusRepository,
  UpdateSubjectInput,
  UpdateTopicInput,
} from '../../../application/ports/curriculum.repository.port.ts';
import { INITIAL_JAMB_SUBJECTS } from '../../../db/seed-data.ts';
import { Role } from '../../../domain/auth/rbac.ts';
import {
  SyllabusVersionStatus,
  type Subject,
  type SubjectCategory,
  type SubjectWithVersionSummary,
  type SyllabusTopic,
  type SyllabusVersion,
} from '../../../domain/curriculum/entities.ts';
import type { ParsedTopicImportRow } from '../../../domain/curriculum/import-strategies.ts';
import { computeSyllabusChecksum } from '../../../domain/curriculum/syllabus-tree.ts';
import { ConflictError } from '../../../domain/errors/app-error.ts';
import {
  clampPageLimit,
  decodeCursor,
  encodeCursor,
  type CursorPage,
} from '../../../domain/pagination/cursor.ts';

function toPublicUser(user: UserRecord): PublicUser {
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

/**
 * In-memory repositories implementing the exact same ports as Drizzle PostgreSQL.
 * Activated automatically when DATABASE_URL is not configured yet in local preview
 * or isolated integration tests.
 */
export class InMemoryUserRepository implements UserRepository {
  private readonly store = new Map<string, UserRecord>();

  public async findById(id: string): Promise<UserRecord | null> {
    return this.store.get(id) ?? null;
  }

  public async findByEmail(email: string): Promise<UserRecord | null> {
    const target = email.toLowerCase();
    for (const user of this.store.values()) {
      if (user.email === target) {
        return user;
      }
    }
    return null;
  }

  public async hasAnyAdmin(): Promise<boolean> {
    for (const user of this.store.values()) {
      if (user.role === Role.SUPER_ADMIN || user.role === Role.CURRICULUM_ADMIN) {
        return true;
      }
    }
    return false;
  }

  private bootstrapMutex = Promise.resolve();

  public async bootstrapAdminAtomically(input: CreateUserInput): Promise<UserRecord> {
    let release!: () => void;
    const nextMutex = new Promise<void>((resolve) => {
      release = resolve;
    });
    const currentMutex = this.bootstrapMutex;
    this.bootstrapMutex = nextMutex;

    await currentMutex;
    try {
      const hasAdmin = await this.hasAnyAdmin();
      if (hasAdmin) {
        throw new ConflictError('An administrator account has already been configured.');
      }
      return await this.create(input);
    } finally {
      release();
    }
  }

  public async create(input: CreateUserInput): Promise<UserRecord> {
    const existing = await this.findByEmail(input.email);
    if (existing !== null) {
      throw new ConflictError('An account with this email already exists.');
    }
    const now = new Date().toISOString();
    const record: UserRecord = {
      id: crypto.randomUUID(),
      email: input.email.toLowerCase(),
      fullName: input.fullName,
      passwordHash: input.passwordHash,
      role: input.role,
      isActive: true,
      failedLoginAttempts: 0,
      lockedUntil: null,
      emailVerifiedAt: null,
      lockVersion: 1,
      createdAt: now,
      updatedAt: now,
    };
    this.store.set(record.id, record);
    return record;
  }

  public async recordFailedLoginAttempt(
    userId: string,
    maxAttempts: number,
    lockDurationMs: number,
  ): Promise<FailedLoginAttemptResult> {
    const user = this.store.get(userId);
    if (!user) {
      return { failedLoginAttempts: 0, lockedUntil: null, justLocked: false };
    }
    const nextAttempts = user.failedLoginAttempts + 1;
    const justLocked = nextAttempts >= maxAttempts;
    const lockedUntil = justLocked
      ? new Date(Date.now() + lockDurationMs).toISOString()
      : user.lockedUntil;

    this.store.set(userId, {
      ...user,
      failedLoginAttempts: nextAttempts,
      lockedUntil,
      updatedAt: new Date().toISOString(),
    });
    return {
      failedLoginAttempts: nextAttempts,
      lockedUntil,
      justLocked,
    };
  }

  public async resetFailedLogins(userId: string): Promise<void> {
    const user = this.store.get(userId);
    if (!user) {
      return;
    }
    this.store.set(userId, {
      ...user,
      failedLoginAttempts: 0,
      lockedUntil: null,
      updatedAt: new Date().toISOString(),
    });
  }

  public async updatePasswordAndUnlock(
    userId: string,
    passwordHash: string,
  ): Promise<UserRecord | null> {
    const user = this.store.get(userId);
    if (!user) {
      return null;
    }
    const updated: UserRecord = {
      ...user,
      passwordHash,
      failedLoginAttempts: 0,
      lockedUntil: null,
      lockVersion: user.lockVersion + 1,
      updatedAt: new Date().toISOString(),
    };
    this.store.set(userId, updated);
    return updated;
  }

  public async markEmailVerified(userId: string): Promise<UserRecord | null> {
    const user = this.store.get(userId);
    if (!user) {
      return null;
    }
    const updated: UserRecord = {
      ...user,
      emailVerifiedAt: user.emailVerifiedAt ?? new Date().toISOString(),
      lockVersion: user.lockVersion + 1,
      updatedAt: new Date().toISOString(),
    };
    this.store.set(userId, updated);
    return updated;
  }

  public async updateRole(
    userId: string,
    role: Role,
    expectedLockVersion: number,
  ): Promise<UserRecord | null> {
    const user = this.store.get(userId);
    if (!user || user.lockVersion !== expectedLockVersion) {
      return null;
    }
    const updated: UserRecord = {
      ...user,
      role,
      lockVersion: user.lockVersion + 1,
      updatedAt: new Date().toISOString(),
    };
    this.store.set(userId, updated);
    return updated;
  }

  public async updateActiveStatus(
    userId: string,
    isActive: boolean,
    expectedLockVersion: number,
  ): Promise<UserRecord | null> {
    const user = this.store.get(userId);
    if (!user || user.lockVersion !== expectedLockVersion) {
      return null;
    }
    const updated: UserRecord = {
      ...user,
      isActive,
      lockVersion: user.lockVersion + 1,
      updatedAt: new Date().toISOString(),
    };
    this.store.set(userId, updated);
    return updated;
  }

  public async listPaginated(params: {
    readonly cursor?: string;
    readonly limit: number;
    readonly role?: Role;
    readonly search?: string;
  }): Promise<CursorPage<PublicUser>> {
    const limit = clampPageLimit(params.limit);
    let rows = Array.from(this.store.values());

    if (params.role !== undefined) {
      rows = rows.filter((u) => u.role === params.role);
    }
    if (params.search && params.search.trim().length > 0) {
      const q = params.search.trim().toLowerCase();
      rows = rows.filter(
        (u) => u.email.toLowerCase().includes(q) || u.fullName.toLowerCase().includes(q),
      );
    }

    rows.sort((a, b) => {
      const cmp = b.createdAt.localeCompare(a.createdAt);
      return cmp !== 0 ? cmp : b.id.localeCompare(a.id);
    });

    if (params.cursor) {
      const decoded = decodeCursor(params.cursor);
      rows = rows.filter(
        (u) =>
          u.createdAt < decoded.sortValue ||
          (u.createdAt === decoded.sortValue && u.id < decoded.id),
      );
    }

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const last = sliced[sliced.length - 1];

    return {
      items: sliced.map(toPublicUser),
      hasMore,
      nextCursor: hasMore && last ? encodeCursor({ sortValue: last.createdAt, id: last.id }) : null,
    };
  }
}

export class InMemorySessionRepository implements SessionRepository {
  private readonly store = new Map<string, SessionRecord>();

  public async create(input: {
    readonly userId: string;
    readonly tokenHash: string;
    readonly ipAddress: string | null;
    readonly userAgent: string | null;
    readonly expiresAt: string;
  }): Promise<SessionRecord> {
    const record: SessionRecord = {
      id: crypto.randomUUID(),
      userId: input.userId,
      tokenHash: input.tokenHash,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      expiresAt: input.expiresAt,
      revokedAt: null,
      createdAt: new Date().toISOString(),
    };
    this.store.set(record.tokenHash, record);
    return record;
  }

  public async findActiveByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
    const session = this.store.get(tokenHash);
    if (!session || session.revokedAt !== null) {
      return null;
    }
    if (Date.parse(session.expiresAt) <= Date.now()) {
      return null;
    }
    return session;
  }

  public async revokeByTokenHash(tokenHash: string): Promise<void> {
    const session = this.store.get(tokenHash);
    if (session && session.revokedAt === null) {
      this.store.set(tokenHash, { ...session, revokedAt: new Date().toISOString() });
    }
  }

  public async revokeAllForUser(userId: string): Promise<void> {
    const now = new Date().toISOString();
    for (const [key, session] of this.store.entries()) {
      if (session.userId === userId && session.revokedAt === null) {
        this.store.set(key, { ...session, revokedAt: now });
      }
    }
  }
}

export class InMemoryAuditLogRepository implements AuditLogRepository {
  private readonly entries: AuditLogRecord[] = [];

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
    const record: AuditLogRecord = {
      id: crypto.randomUUID(),
      actorId: input.actorId,
      actorEmail: input.actorEmail,
      actorRole: input.actorRole,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      correlationId: input.correlationId,
      metadata: Object.freeze({ ...input.metadata }),
      createdAt: new Date().toISOString(),
    };
    this.entries.push(record);
    return record;
  }

  public async listPaginated(params: {
    readonly cursor?: string;
    readonly limit: number;
    readonly resourceType?: string;
    readonly action?: string;
  }): Promise<CursorPage<AuditLogRecord>> {
    const limit = clampPageLimit(params.limit);
    let rows = [...this.entries];

    if (params.resourceType) {
      rows = rows.filter((e) => e.resourceType === params.resourceType);
    }
    if (params.action && params.action.trim().length > 0) {
      const q = params.action.trim().toLowerCase();
      rows = rows.filter((e) => e.action.toLowerCase().includes(q));
    }

    rows.sort((a, b) => {
      const cmp = b.createdAt.localeCompare(a.createdAt);
      return cmp !== 0 ? cmp : b.id.localeCompare(a.id);
    });

    if (params.cursor) {
      const decoded = decodeCursor(params.cursor);
      rows = rows.filter(
        (e) =>
          e.createdAt < decoded.sortValue ||
          (e.createdAt === decoded.sortValue && e.id < decoded.id),
      );
    }

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const last = sliced[sliced.length - 1];

    return {
      items: sliced,
      hasMore,
      nextCursor: hasMore && last ? encodeCursor({ sortValue: last.createdAt, id: last.id }) : null,
    };
  }
}

export class InMemoryVerificationTokenRepository implements VerificationTokenRepository {
  private readonly tokens = new Map<string, VerificationTokenRecord>();

  public async createToken(params: {
    readonly userId: string;
    readonly purpose: VerificationPurpose;
    readonly tokenHash: string;
    readonly expiresAt: string;
  }): Promise<VerificationTokenRecord> {
    const record: VerificationTokenRecord = {
      id: crypto.randomUUID(),
      userId: params.userId,
      purpose: params.purpose,
      tokenHash: params.tokenHash,
      expiresAt: params.expiresAt,
      consumedAt: null,
      createdAt: new Date().toISOString(),
    };
    this.tokens.set(record.tokenHash, record);
    return record;
  }

  public async consumeValidToken(params: {
    readonly purpose: VerificationPurpose;
    readonly tokenHash: string;
  }): Promise<VerificationTokenRecord | null> {
    const existing = this.tokens.get(params.tokenHash);
    if (
      !existing ||
      existing.purpose !== params.purpose ||
      existing.consumedAt !== null ||
      Date.parse(existing.expiresAt) <= Date.now()
    ) {
      return null;
    }
    const consumed: VerificationTokenRecord = {
      ...existing,
      consumedAt: new Date().toISOString(),
    };
    this.tokens.set(params.tokenHash, consumed);
    return consumed;
  }

  public async invalidateActiveTokens(userId: string, purpose: VerificationPurpose): Promise<void> {
    const now = new Date().toISOString();
    for (const [hash, rec] of this.tokens.entries()) {
      if (rec.userId === userId && rec.purpose === purpose && rec.consumedAt === null) {
        this.tokens.set(hash, { ...rec, consumedAt: now });
      }
    }
  }
}

export class InMemoryAuthUnitOfWork implements AuthUnitOfWork {
  private mutex = Promise.resolve();
  private readonly ctx: AuthTransactionContext;

  constructor(ctx: AuthTransactionContext) {
    this.ctx = ctx;
  }

  public async runInTransaction<T>(fn: (ctx: AuthTransactionContext) => Promise<T>): Promise<T> {
    let release!: () => void;
    const nextMutex = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prev = this.mutex;
    this.mutex = nextMutex;
    await prev;
    try {
      return await fn(this.ctx);
    } finally {
      release();
    }
  }
}

export class InMemoryCurriculumStore {
  public readonly subjects = new Map<string, Subject>();
  public readonly versions = new Map<string, SyllabusVersion>();
  public readonly topics = new Map<string, SyllabusTopic>();

  constructor(seedInitial = true) {
    if (seedInitial) {
      this.seed();
    }
  }

  private seed(): void {
    const now = new Date('2026-01-15T09:00:00.000Z').toISOString();

    for (const def of INITIAL_JAMB_SUBJECTS) {
      const subjectId = crypto.randomUUID();
      this.subjects.set(subjectId, {
        id: subjectId,
        code: def.code,
        name: def.name,
        category: def.category,
        description: def.description,
        isActive: true,
        lockVersion: 1,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
      });

      const versionId = crypto.randomUUID();
      const codeToId = new Map<string, string>();
      const codeToDepth = new Map<string, number>();
      const versionTopics: SyllabusTopic[] = [];

      for (const topicDef of def.topics) {
        const topicId = crypto.randomUUID();
        const parentId =
          topicDef.parentTopicCode !== null
            ? (codeToId.get(topicDef.parentTopicCode) ?? null)
            : null;
        const depth =
          topicDef.parentTopicCode !== null
            ? (codeToDepth.get(topicDef.parentTopicCode) ?? 0) + 1
            : 0;

        const topic: SyllabusTopic = {
          id: topicId,
          syllabusVersionId: versionId,
          parentTopicId: parentId,
          topicCode: topicDef.topicCode,
          title: topicDef.title,
          description: topicDef.description,
          objectives: [...topicDef.objectives],
          recommendedTexts: [...topicDef.recommendedTexts],
          examWeightPercent: topicDef.examWeightPercent,
          sortOrder: topicDef.sortOrder,
          depth,
          createdAt: now,
          updatedAt: now,
        };
        this.topics.set(topicId, topic);
        codeToId.set(topicDef.topicCode, topicId);
        codeToDepth.set(topicDef.topicCode, depth);
        versionTopics.push(topic);
      }

      this.versions.set(versionId, {
        id: versionId,
        subjectId,
        versionNumber: 1,
        versionLabel: def.versionLabel,
        effectiveYear: def.effectiveYear,
        status: SyllabusVersionStatus.PUBLISHED,
        changeSummary: def.changeSummary,
        checksum: computeSyllabusChecksum(versionTopics),
        publishedAt: now,
        publishedBy: null,
        lockVersion: 1,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
      });
    }
  }
}

export class InMemorySubjectRepository implements SubjectRepository {
  private readonly store: InMemoryCurriculumStore;

  constructor(store: InMemoryCurriculumStore) {
    this.store = store;
  }

  public async findById(id: string): Promise<Subject | null> {
    return this.store.subjects.get(id) ?? null;
  }

  public async findByCode(code: string): Promise<Subject | null> {
    const upper = code.toUpperCase();
    for (const s of this.store.subjects.values()) {
      if (s.code === upper) {
        return s;
      }
    }
    return null;
  }

  public async create(input: CreateSubjectInput): Promise<Subject> {
    const existing = await this.findByCode(input.code);
    if (existing !== null) {
      throw new ConflictError(`Subject code '${input.code.toUpperCase()}' already exists.`);
    }
    const now = new Date().toISOString();
    const record: Subject = {
      id: crypto.randomUUID(),
      code: input.code.toUpperCase(),
      name: input.name,
      category: input.category,
      description: input.description,
      isActive: true,
      lockVersion: 1,
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
    };
    this.store.subjects.set(record.id, record);
    return record;
  }

  public async update(id: string, input: UpdateSubjectInput): Promise<Subject | null> {
    const existing = this.store.subjects.get(id);
    if (!existing || existing.lockVersion !== input.expectedLockVersion) {
      return null;
    }
    const updated: Subject = {
      ...existing,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.category !== undefined ? { category: input.category } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      lockVersion: existing.lockVersion + 1,
      updatedAt: new Date().toISOString(),
    };
    this.store.subjects.set(id, updated);
    return updated;
  }

  public async listPaginated(params: {
    readonly cursor?: string;
    readonly limit: number;
    readonly category?: SubjectCategory;
    readonly search?: string;
    readonly includeInactive?: boolean;
  }): Promise<CursorPage<SubjectWithVersionSummary>> {
    const limit = clampPageLimit(params.limit);
    let rows = Array.from(this.store.subjects.values());

    if (!params.includeInactive) {
      rows = rows.filter((s) => s.isActive);
    }
    if (params.category !== undefined) {
      rows = rows.filter((s) => s.category === params.category);
    }
    if (params.search && params.search.trim().length > 0) {
      const q = params.search.trim().toLowerCase();
      rows = rows.filter(
        (s) => s.code.toLowerCase().includes(q) || s.name.toLowerCase().includes(q),
      );
    }

    rows.sort((a, b) => {
      const cmp = a.code.localeCompare(b.code);
      return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
    });

    if (params.cursor) {
      const decoded = decodeCursor(params.cursor);
      rows = rows.filter(
        (s) => s.code > decoded.sortValue || (s.code === decoded.sortValue && s.id > decoded.id),
      );
    }

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;

    const allVersions = Array.from(this.store.versions.values());
    const allTopics = Array.from(this.store.topics.values());

    const items: SubjectWithVersionSummary[] = sliced.map((subject) => {
      const versions = allVersions.filter((v) => v.subjectId === subject.id);
      const published = versions.find((v) => v.status === SyllabusVersionStatus.PUBLISHED);
      const draft = versions.find((v) => v.status === SyllabusVersionStatus.DRAFT);
      const publishedTopicCount = published
        ? allTopics.filter((t) => t.syllabusVersionId === published.id).length
        : 0;

      return {
        ...subject,
        publishedVersionLabel: published?.versionLabel ?? null,
        publishedVersionId: published?.id ?? null,
        publishedTopicCount,
        hasDraft: draft !== undefined,
        draftVersionId: draft?.id ?? null,
        versionCount: versions.length,
      };
    });

    const last = sliced[sliced.length - 1];
    return {
      items,
      hasMore,
      nextCursor: hasMore && last ? encodeCursor({ sortValue: last.code, id: last.id }) : null,
    };
  }
}

export class InMemorySyllabusRepository implements SyllabusRepository {
  private readonly store: InMemoryCurriculumStore;

  constructor(store: InMemoryCurriculumStore) {
    this.store = store;
  }

  public async findVersionById(id: string): Promise<SyllabusVersion | null> {
    return this.store.versions.get(id) ?? null;
  }

  public async listVersionsBySubject(
    subjectId: string,
    includeDrafts: boolean,
  ): Promise<readonly SyllabusVersion[]> {
    return Array.from(this.store.versions.values())
      .filter(
        (v) =>
          v.subjectId === subjectId && (includeDrafts || v.status !== SyllabusVersionStatus.DRAFT),
      )
      .sort((a, b) => b.versionNumber - a.versionNumber);
  }

  public async findPublishedVersion(subjectId: string): Promise<SyllabusVersion | null> {
    for (const v of this.store.versions.values()) {
      if (v.subjectId === subjectId && v.status === SyllabusVersionStatus.PUBLISHED) {
        return v;
      }
    }
    return null;
  }

  public async findDraftVersion(subjectId: string): Promise<SyllabusVersion | null> {
    for (const v of this.store.versions.values()) {
      if (v.subjectId === subjectId && v.status === SyllabusVersionStatus.DRAFT) {
        return v;
      }
    }
    return null;
  }

  public async createDraftVersion(params: {
    readonly subjectId: string;
    readonly versionLabel: string;
    readonly effectiveYear: number;
    readonly changeSummary: string;
    readonly cloneFromVersionId: string | null;
    readonly createdBy: string;
  }): Promise<SyllabusVersion> {
    const existingDraft = await this.findDraftVersion(params.subjectId);
    if (existingDraft !== null) {
      throw new ConflictError('A draft syllabus version already exists for this subject.');
    }

    let maxNum = 0;
    for (const v of this.store.versions.values()) {
      if (v.subjectId === params.subjectId && v.versionNumber > maxNum) {
        maxNum = v.versionNumber;
      }
    }

    const now = new Date().toISOString();
    const draft: SyllabusVersion = {
      id: crypto.randomUUID(),
      subjectId: params.subjectId,
      versionNumber: maxNum + 1,
      versionLabel: params.versionLabel,
      effectiveYear: params.effectiveYear,
      status: SyllabusVersionStatus.DRAFT,
      changeSummary: params.changeSummary,
      checksum: null,
      publishedAt: null,
      publishedBy: null,
      lockVersion: 1,
      createdBy: params.createdBy,
      createdAt: now,
      updatedAt: now,
    };
    this.store.versions.set(draft.id, draft);

    if (params.cloneFromVersionId !== null) {
      const sourceTopics = (await this.listTopicsByVersion(params.cloneFromVersionId))
        .slice()
        .sort((a, b) => a.depth - b.depth || a.sortOrder - b.sortOrder);

      const oldToNew = new Map<string, string>();
      for (const src of sourceTopics) {
        const newId = crypto.randomUUID();
        const parentId =
          src.parentTopicId !== null ? (oldToNew.get(src.parentTopicId) ?? null) : null;
        this.store.topics.set(newId, {
          ...src,
          id: newId,
          syllabusVersionId: draft.id,
          parentTopicId: parentId,
          createdAt: now,
          updatedAt: now,
        });
        oldToNew.set(src.id, newId);
      }
    }

    return draft;
  }

  public async publishVersionAtomically(params: {
    readonly versionId: string;
    readonly subjectId: string;
    readonly checksum: string;
    readonly publishedBy: string;
    readonly expectedLockVersion: number;
  }): Promise<SyllabusVersion> {
    const draft = this.store.versions.get(params.versionId);
    if (
      !draft ||
      draft.status !== SyllabusVersionStatus.DRAFT ||
      draft.lockVersion !== params.expectedLockVersion
    ) {
      throw new ConflictError(
        'Syllabus version was modified concurrently or is no longer a draft. Refresh and try again.',
      );
    }

    const now = new Date().toISOString();
    for (const [id, v] of this.store.versions.entries()) {
      if (v.subjectId === params.subjectId && v.status === SyllabusVersionStatus.PUBLISHED) {
        this.store.versions.set(id, {
          ...v,
          status: SyllabusVersionStatus.ARCHIVED,
          lockVersion: v.lockVersion + 1,
          updatedAt: now,
        });
      }
    }

    const published: SyllabusVersion = {
      ...draft,
      status: SyllabusVersionStatus.PUBLISHED,
      checksum: params.checksum,
      publishedAt: now,
      publishedBy: params.publishedBy,
      lockVersion: draft.lockVersion + 1,
      updatedAt: now,
    };
    this.store.versions.set(published.id, published);
    return published;
  }

  public async listTopicsByVersion(versionId: string): Promise<readonly SyllabusTopic[]> {
    return Array.from(this.store.topics.values())
      .filter((t) => t.syllabusVersionId === versionId)
      .sort(
        (a, b) =>
          a.depth - b.depth || a.sortOrder - b.sortOrder || a.topicCode.localeCompare(b.topicCode),
      );
  }

  public async findTopicById(topicId: string): Promise<SyllabusTopic | null> {
    return this.store.topics.get(topicId) ?? null;
  }

  public async createTopic(input: CreateTopicInput): Promise<SyllabusTopic> {
    const upperCode = input.topicCode.toUpperCase();
    for (const t of this.store.topics.values()) {
      if (t.syllabusVersionId === input.syllabusVersionId && t.topicCode === upperCode) {
        throw new ConflictError(`Topic code '${upperCode}' already exists in this version.`);
      }
    }
    const now = new Date().toISOString();
    const record: SyllabusTopic = {
      id: crypto.randomUUID(),
      syllabusVersionId: input.syllabusVersionId,
      parentTopicId: input.parentTopicId,
      topicCode: upperCode,
      title: input.title,
      description: input.description,
      objectives: [...input.objectives],
      recommendedTexts: [...input.recommendedTexts],
      examWeightPercent: input.examWeightPercent,
      sortOrder: input.sortOrder,
      depth: input.depth,
      createdAt: now,
      updatedAt: now,
    };
    this.store.topics.set(record.id, record);
    return record;
  }

  public async updateTopic(
    topicId: string,
    input: UpdateTopicInput,
  ): Promise<SyllabusTopic | null> {
    const existing = this.store.topics.get(topicId);
    if (!existing) {
      return null;
    }
    const updated: SyllabusTopic = {
      ...existing,
      ...(input.parentTopicId !== undefined ? { parentTopicId: input.parentTopicId } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.objectives !== undefined ? { objectives: [...input.objectives] } : {}),
      ...(input.recommendedTexts !== undefined
        ? { recommendedTexts: [...input.recommendedTexts] }
        : {}),
      ...(input.examWeightPercent !== undefined
        ? { examWeightPercent: input.examWeightPercent }
        : {}),
      ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      ...(input.depth !== undefined ? { depth: input.depth } : {}),
      updatedAt: new Date().toISOString(),
    };
    this.store.topics.set(topicId, updated);
    return updated;
  }

  public async deleteTopic(topicId: string): Promise<boolean> {
    if (!this.store.topics.has(topicId)) {
      return false;
    }
    // Cascade delete descendants (mirrors PostgreSQL ON DELETE CASCADE)
    const toDelete = new Set<string>([topicId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const topic of this.store.topics.values()) {
        if (
          topic.parentTopicId !== null &&
          toDelete.has(topic.parentTopicId) &&
          !toDelete.has(topic.id)
        ) {
          toDelete.add(topic.id);
          changed = true;
        }
      }
    }
    for (const id of toDelete) {
      this.store.topics.delete(id);
    }
    return true;
  }

  public async replaceTopicsBulkAtomically(params: {
    readonly versionId: string;
    readonly rows: readonly ParsedTopicImportRow[];
    readonly mode: 'replace' | 'append';
  }): Promise<readonly SyllabusTopic[]> {
    const codeToId = new Map<string, string>();
    if (params.mode === 'append') {
      for (const topic of this.store.topics.values()) {
        if (topic.syllabusVersionId === params.versionId) {
          codeToId.set(topic.topicCode, topic.id);
        }
      }
      for (const row of params.rows) {
        if (codeToId.has(row.topicCode)) {
          throw new ConflictError(
            `Bulk import contains topicCode '${row.topicCode}' which already exists in this draft.`,
          );
        }
      }
    } else {
      for (const [id, topic] of this.store.topics.entries()) {
        if (topic.syllabusVersionId === params.versionId) {
          this.store.topics.delete(id);
        }
      }
    }

    const now = new Date().toISOString();
    const inserted: SyllabusTopic[] = [];
    for (const row of params.rows) {
      const id = crypto.randomUUID();
      const parentId =
        row.parentTopicCode !== null ? (codeToId.get(row.parentTopicCode) ?? null) : null;
      const topic: SyllabusTopic = {
        id,
        syllabusVersionId: params.versionId,
        parentTopicId: parentId,
        topicCode: row.topicCode,
        title: row.title,
        description: row.description,
        objectives: [...row.objectives],
        recommendedTexts: [...row.recommendedTexts],
        examWeightPercent: row.examWeightPercent,
        sortOrder: row.sortOrder,
        depth: row.depth,
        createdAt: now,
        updatedAt: now,
      };
      this.store.topics.set(id, topic);
      codeToId.set(row.topicCode, id);
      inserted.push(topic);
    }
    return inserted;
  }

  public async countVersionsByStatus(): Promise<Readonly<Record<SyllabusVersionStatus, number>>> {
    const counts: Record<SyllabusVersionStatus, number> = {
      [SyllabusVersionStatus.DRAFT]: 0,
      [SyllabusVersionStatus.PUBLISHED]: 0,
      [SyllabusVersionStatus.ARCHIVED]: 0,
    };
    for (const v of this.store.versions.values()) {
      counts[v.status] += 1;
    }
    return counts;
  }
}
