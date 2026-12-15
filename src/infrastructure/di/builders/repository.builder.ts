import type { AnalyticsRepository } from '../../../application/ports/analytics.port.ts';
import type {
  AuditLogRepository,
  AuthUnitOfWork,
  SessionRepository,
  UserRepository,
  VerificationTokenRepository,
} from '../../../application/ports/auth.repository.port.ts';
import type { BillingRepository } from '../../../application/ports/billing.port.ts';
import type { CbtRepository } from '../../../application/ports/cbt.port.ts';
import type {
  SubjectRepository,
  SyllabusRepository,
} from '../../../application/ports/curriculum.repository.port.ts';
import type { ExtractionRepository } from '../../../application/ports/extraction.ports.ts';
import type { JobDeadLetterRepository } from '../../../application/ports/job-queue.port.ts';
import type { MasteryRepository } from '../../../application/ports/mastery.port.ts';
import type { MediaRepository } from '../../../application/ports/media.port.ts';
import type { NotificationRepository } from '../../../application/ports/notifications.port.ts';
import type { PredictionRepository } from '../../../application/ports/prediction.port.ts';
import type { QuestionRepository } from '../../../application/ports/questions.repository.port.ts';
import type { PersistenceBackend } from '../../../application/ports/runtime.port.ts';
import type { OfflineSyncRepository } from '../../../application/ports/sync.port.ts';
import { createDrizzleDb } from '../../../db/index.ts';
import type { ServerRawEnvSource } from '../../config/server-env.ts';
import {
  DrizzleAuditLogRepository,
  DrizzleAuthUnitOfWork,
  DrizzleSessionRepository,
  DrizzleUserRepository,
  DrizzleVerificationTokenRepository,
} from '../../persistence/drizzle/auth.repositories.ts';
import {
  DrizzleSubjectRepository,
  DrizzleSyllabusRepository,
} from '../../persistence/drizzle/curriculum.repositories.ts';
import {
  DrizzleJobDeadLetterRepository,
  DrizzleNotificationRepository,
} from '../../persistence/drizzle/phase15.repositories.ts';
import {
  DrizzleExtractionRepository,
  DrizzleMediaRepository,
  DrizzleQuestionRepository,
} from '../../persistence/drizzle/phase6_8.repositories.ts';
import {
  DrizzleAnalyticsRepository,
  DrizzleBillingRepository,
  DrizzleCbtRepository,
  DrizzleMasteryRepository,
  DrizzleOfflineSyncRepository,
  DrizzlePredictionRepository,
} from '../../persistence/drizzle/phase9_14.repositories.ts';
import {
  InMemoryAuditLogRepository,
  InMemoryAuthUnitOfWork,
  InMemoryCurriculumStore,
  InMemorySessionRepository,
  InMemorySubjectRepository,
  InMemorySyllabusRepository,
  InMemoryUserRepository,
  InMemoryVerificationTokenRepository,
} from '../../persistence/memory/in-memory.repositories.ts';
import {
  InMemoryJobDeadLetterRepository,
  InMemoryNotificationRepository,
} from '../../persistence/memory/phase15.memory-repositories.ts';
import {
  InMemoryExtractionRepository,
  InMemoryMediaRepository,
  InMemoryPhase68Store,
  InMemoryQuestionRepository,
} from '../../persistence/memory/phase6_8.memory-repositories.ts';
import {
  InMemoryAnalyticsRepository,
  InMemoryBillingRepository,
  InMemoryCbtRepository,
  InMemoryMasteryRepository,
  InMemoryOfflineSyncRepository,
  InMemoryPhase914Store,
  InMemoryPredictionRepository,
} from '../../persistence/memory/phase9_14.memory-repositories.ts';

export interface RepositoryBundle {
  readonly users: UserRepository;
  readonly sessions: SessionRepository;
  readonly auditLogs: AuditLogRepository;
  readonly verificationTokens: VerificationTokenRepository;
  readonly authUnitOfWork: AuthUnitOfWork;
  readonly subjects: SubjectRepository;
  readonly syllabuses: SyllabusRepository;
  readonly questions: QuestionRepository;
  readonly media: MediaRepository;
  readonly extraction: ExtractionRepository;
  readonly cbt: CbtRepository;
  readonly analytics: AnalyticsRepository;
  readonly prediction: PredictionRepository;
  readonly mastery: MasteryRepository;
  readonly billing: BillingRepository;
  readonly sync: OfflineSyncRepository;
  readonly notifications: NotificationRepository;
  readonly deadLetters: JobDeadLetterRepository;
  readonly storageBackend: PersistenceBackend;
}

export function buildRepositories(
  isPostgres: boolean,
  rawEnv?: ServerRawEnvSource,
): RepositoryBundle {
  if (isPostgres) {
    const db = createDrizzleDb(rawEnv);
    return {
      users: new DrizzleUserRepository(db),
      sessions: new DrizzleSessionRepository(db),
      auditLogs: new DrizzleAuditLogRepository(db),
      verificationTokens: new DrizzleVerificationTokenRepository(db),
      authUnitOfWork: new DrizzleAuthUnitOfWork(db),
      subjects: new DrizzleSubjectRepository(db),
      syllabuses: new DrizzleSyllabusRepository(db),
      questions: new DrizzleQuestionRepository(db),
      media: new DrizzleMediaRepository(db),
      extraction: new DrizzleExtractionRepository(db),
      cbt: new DrizzleCbtRepository(db),
      analytics: new DrizzleAnalyticsRepository(db),
      prediction: new DrizzlePredictionRepository(db),
      mastery: new DrizzleMasteryRepository(db),
      billing: new DrizzleBillingRepository(db),
      sync: new DrizzleOfflineSyncRepository(db),
      notifications: new DrizzleNotificationRepository(db),
      deadLetters: new DrizzleJobDeadLetterRepository(db),
      storageBackend: 'postgres',
    };
  }

  const users = new InMemoryUserRepository();
  const sessions = new InMemorySessionRepository();
  const auditLogs = new InMemoryAuditLogRepository();
  const verificationTokens = new InMemoryVerificationTokenRepository();
  const authUnitOfWork = new InMemoryAuthUnitOfWork({
    users,
    sessions,
    auditLogs,
    verificationTokens,
  });

  const curriculumStore = new InMemoryCurriculumStore(true);
  const phase68Store = new InMemoryPhase68Store(curriculumStore, true);
  const phase914Store = new InMemoryPhase914Store(curriculumStore, phase68Store, true);

  return {
    users,
    sessions,
    auditLogs,
    verificationTokens,
    authUnitOfWork,
    subjects: new InMemorySubjectRepository(curriculumStore),
    syllabuses: new InMemorySyllabusRepository(curriculumStore),
    questions: new InMemoryQuestionRepository(phase68Store),
    media: new InMemoryMediaRepository(phase68Store),
    extraction: new InMemoryExtractionRepository(phase68Store),
    cbt: new InMemoryCbtRepository(phase914Store),
    analytics: new InMemoryAnalyticsRepository(phase914Store),
    prediction: new InMemoryPredictionRepository(phase914Store),
    mastery: new InMemoryMasteryRepository(phase914Store),
    billing: new InMemoryBillingRepository(phase914Store),
    sync: new InMemoryOfflineSyncRepository(phase914Store),
    notifications: new InMemoryNotificationRepository(),
    deadLetters: new InMemoryJobDeadLetterRepository(),
    storageBackend: 'memory',
  };
}
