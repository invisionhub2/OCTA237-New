import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { LogLevel } from '../../src/application/ports/logger.port.ts';
import { AuthService } from '../../src/application/services/auth.service.ts';
import { CurriculumService } from '../../src/application/services/curriculum.service.ts';
import { Role } from '../../src/domain/auth/rbac.ts';
import { SubjectCategory, SyllabusVersionStatus } from '../../src/domain/curriculum/entities.ts';
import { AuthorizationError, ConflictError } from '../../src/domain/errors/app-error.ts';
import { VersionedMemoryCache } from '../../src/infrastructure/cache/versioned-memory-cache.ts';
import { InMemoryEventBus } from '../../src/infrastructure/events/in-memory-event-bus.ts';
import { ConsoleLogger } from '../../src/infrastructure/logging/console-logger.ts';
import {
  InMemoryAuditLogRepository,
  InMemoryCurriculumStore,
  InMemorySessionRepository,
  InMemorySubjectRepository,
  InMemorySyllabusRepository,
  InMemoryUserRepository,
} from '../../src/infrastructure/persistence/memory/in-memory.repositories.ts';
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} from '../../src/infrastructure/security/password.ts';

function buildServices() {
  const logger = new ConsoleLogger(LogLevel.ERROR);
  const eventBus = new InMemoryEventBus(logger);
  const cache = new VersionedMemoryCache(100);
  const users = new InMemoryUserRepository();
  const sessions = new InMemorySessionRepository();
  const auditLogs = new InMemoryAuditLogRepository();
  const store = new InMemoryCurriculumStore(false);
  const subjects = new InMemorySubjectRepository(store);
  const syllabuses = new InMemorySyllabusRepository(store);
  const cryptoPort = {
    hashPassword,
    verifyPassword,
    generateSessionToken,
    hashSessionToken,
    generateId: () => crypto.randomUUID(),
  };

  return {
    authService: new AuthService({ users, sessions, auditLogs, crypto: cryptoPort, eventBus }),
    curriculumService: new CurriculumService({
      subjects,
      syllabuses,
      auditLogs,
      cache,
      eventBus,
      crypto: cryptoPort,
    }),
  };
}

describe('Auth & Curriculum service workflow', () => {
  it('bootstraps first admin once, blocks student mutations, and publishes immutable versions with cache rotation', async () => {
    const { authService, curriculumService } = buildServices();
    const meta = { ipAddress: '127.0.0.1', userAgent: 'test', correlationId: 'corr-workflow' };

    assert.equal((await authService.getBootstrapStatus()).needsAdminBootstrap, true);
    const adminSession = await authService.bootstrapFirstAdmin(
      { email: 'admin@jamb.edu.ng', fullName: 'Chief Examiner', password: 'StrongPassword123!' },
      meta,
    );
    assert.equal(adminSession.user.role, Role.SUPER_ADMIN);
    assert.equal((await authService.getBootstrapStatus()).needsAdminBootstrap, false);

    // Second bootstrap must fail
    await assert.rejects(
      () =>
        authService.bootstrapFirstAdmin(
          { email: 'second@jamb.edu.ng', fullName: 'Attacker', password: 'StrongPassword123!' },
          meta,
        ),
      (err: unknown) => err instanceof ConflictError,
    );

    const studentSession = await authService.register(
      { email: 'student@jamb.edu.ng', fullName: 'Candidate One', password: 'StrongPassword123!' },
      meta,
    );
    assert.equal(studentSession.user.role, Role.STUDENT);

    // Student cannot create subject
    await assert.rejects(
      () =>
        curriculumService.createSubject(
          studentSession.user,
          { code: 'GOV', name: 'Government', category: SubjectCategory.ARTS, description: '' },
          'corr-1',
        ),
      (err: unknown) => err instanceof AuthorizationError,
    );

    // Admin creates subject, draft, bulk imports CSV, and publishes
    const subject = await curriculumService.createSubject(
      adminSession.user,
      { code: 'GOV', name: 'Government', category: SubjectCategory.ARTS, description: 'Civics' },
      'corr-2',
    );
    const draft = await curriculumService.createDraftVersion(
      adminSession.user,
      subject.id,
      {
        versionLabel: '2026.1',
        effectiveYear: 2026,
        changeSummary: 'Initial',
        cloneFromPublished: false,
      },
      'corr-3',
    );

    const imported = await curriculumService.bulkImportTopics(
      adminSession.user,
      draft.id,
      {
        format: 'csv',
        mode: 'replace',
        content: [
          'topicCode,parentTopicCode,title,description,objectives,examWeightPercent,sortOrder',
          'GOV-1,,Elements,Basics,Obj 1|Obj 2,40,1',
          'GOV-1.1,GOV-1,Federalism,Structure,Compare models,60,1',
        ].join('\n'),
      },
      'corr-4',
    );
    assert.equal(imported.importedCount, 2);

    const published = await curriculumService.publishVersion(
      adminSession.user,
      draft.id,
      draft.lockVersion,
      'corr-5',
    );
    assert.equal(published.status, SyllabusVersionStatus.PUBLISHED);
    assert.ok(published.checksum !== null);

    // Published version cannot be mutated
    await assert.rejects(
      () =>
        curriculumService.addTopicToDraft(
          adminSession.user,
          published.id,
          {
            parentTopicId: null,
            topicCode: 'GOV-2',
            title: 'Blocked edit',
            description: '',
            objectives: [],
            recommendedTexts: [],
            examWeightPercent: 0,
            sortOrder: 2,
          },
          'corr-6',
        ),
      (err: unknown) => err instanceof ConflictError,
    );

    // Cached read bumps version on subsequent publish
    const firstRead = await curriculumService.getVersionTree(
      published.id,
      studentSession.user,
      'corr-7',
    );
    const draft2 = await curriculumService.createDraftVersion(
      adminSession.user,
      subject.id,
      {
        versionLabel: '2026.2',
        effectiveYear: 2026,
        changeSummary: 'Rev 2',
        cloneFromPublished: true,
      },
      'corr-8',
    );
    const published2 = await curriculumService.publishVersion(
      adminSession.user,
      draft2.id,
      draft2.lockVersion,
      'corr-9',
    );
    const secondRead = await curriculumService.getVersionTree(
      published2.id,
      studentSession.user,
      'corr-10',
    );
    assert.ok(secondRead.cacheVersion > firstRead.cacheVersion);

    // Audit logs recorded all privileged actions
    const logs = await authService.listAuditLogs(adminSession.user, { limit: 20 }, 'corr-11');
    assert.ok(logs.items.some((e) => e.action === 'curriculum.syllabus_published'));
    assert.ok(logs.items.some((e) => e.action === 'curriculum.topics_bulk_imported'));
  });
});
