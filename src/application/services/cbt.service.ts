import { assertCan, Permission, type AuthenticatedActor } from '../../domain/auth/rbac.ts';
import {
  computeRemainingSeconds,
  ExamMode,
  gradeExamAnswers,
  isExamClockExpired,
  type ExamConfig,
  type ExamSession,
  type ExamSessionDetail,
} from '../../domain/cbt/entities.ts';
import { selectDeterministicQuestions } from '../../domain/cbt/selection.ts';
import { ExamSessionStatus, isTerminalOrSubmitted } from '../../domain/cbt/state-machine.ts';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../domain/errors/app-error.ts';
import { type OptionKey } from '../../domain/questions/entities.ts';
import type { AuditLogRepository } from '../ports/auth.repository.port.ts';
import type { CbtRepository } from '../ports/cbt.port.ts';
import type { SubjectRepository } from '../ports/curriculum.repository.port.ts';
import type { EventBus } from '../ports/event-bus.port.ts';
import type { QuestionRepository } from '../ports/questions.repository.port.ts';
import type { SecurityCryptoPort } from '../ports/security.port.ts';
import type { BillingService } from './billing.service.ts';

export class CbtService {
  private readonly cbtRepo: CbtRepository;
  private readonly questionRepo: QuestionRepository;
  private readonly billingService: BillingService;
  private readonly eventBus: EventBus;
  private readonly crypto: SecurityCryptoPort;
  private readonly auditLogs?: AuditLogRepository;
  private readonly subjectRepo?: SubjectRepository;

  constructor(deps: {
    readonly cbtRepo: CbtRepository;
    readonly questionRepo: QuestionRepository;
    readonly billingService: BillingService;
    readonly eventBus: EventBus;
    readonly crypto: SecurityCryptoPort;
    readonly auditLogs?: AuditLogRepository;
    readonly subjectRepo?: SubjectRepository;
  }) {
    this.cbtRepo = deps.cbtRepo;
    this.questionRepo = deps.questionRepo;
    this.billingService = deps.billingService;
    this.eventBus = deps.eventBus;
    this.crypto = deps.crypto;
    this.auditLogs = deps.auditLogs;
    this.subjectRepo = deps.subjectRepo;
  }

  public async listExamConfigs(
    actor: AuthenticatedActor,
    subjectId?: string,
    includeInactive = false,
  ): Promise<readonly ExamConfig[]> {
    if (includeInactive) {
      assertCan(actor, Permission.CBT_ADMIN);
    } else {
      assertCan(actor, Permission.EXAM_PRACTICE);
    }
    return this.cbtRepo.listConfigs(subjectId, includeInactive);
  }

  public async createExamConfig(
    actor: AuthenticatedActor,
    input: {
      readonly slug: string;
      readonly title: string;
      readonly subjectId: string;
      readonly mode: ExamMode;
      readonly durationSeconds: number;
      readonly questionCount: number;
      readonly passMarkPercent: number;
      readonly topicFilterIds?: readonly string[];
      readonly isDeterministicSeeded?: boolean;
      readonly isActive?: boolean;
    },
    correlationId?: string,
  ): Promise<ExamConfig> {
    assertCan(actor, Permission.CBT_ADMIN, correlationId);
    const slug = input.slug.trim().toLowerCase();
    if (!slug) {
      throw new ValidationError('Exam configuration slug is required.', undefined, correlationId);
    }
    if (input.durationSeconds < 60) {
      throw new ValidationError(
        'Exam configuration durationSeconds must be at least 60 seconds.',
        undefined,
        correlationId,
      );
    }
    if (input.questionCount < 1) {
      throw new ValidationError(
        'Exam configuration questionCount must be at least 1.',
        undefined,
        correlationId,
      );
    }
    if (input.passMarkPercent < 0 || input.passMarkPercent > 100) {
      throw new ValidationError(
        'Exam configuration passMarkPercent must be between 0 and 100.',
        undefined,
        correlationId,
      );
    }

    if (this.subjectRepo) {
      const subject = await this.subjectRepo.findById(input.subjectId);
      if (!subject) {
        throw new NotFoundError('Subject', input.subjectId, correlationId);
      }
    }

    const existing = await this.cbtRepo.findConfigBySlug(slug);
    if (existing) {
      throw new ConflictError(
        `Exam configuration slug '${slug}' already exists.`,
        undefined,
        correlationId,
      );
    }

    const created = await this.cbtRepo.createConfig({
      slug,
      title: input.title.trim(),
      subjectId: input.subjectId,
      mode: input.mode,
      durationSeconds: input.durationSeconds,
      questionCount: input.questionCount,
      passMarkPercent: input.passMarkPercent,
      topicFilterIds: input.topicFilterIds ?? [],
      isDeterministicSeeded: input.isDeterministicSeeded ?? true,
      isActive: input.isActive ?? true,
    });

    if (this.auditLogs) {
      await this.auditLogs.append({
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'cbt.exam_config_created',
        resourceType: 'exam_config',
        resourceId: created.id,
        correlationId: correlationId ?? null,
        metadata: {
          slug: created.slug,
          subjectId: created.subjectId,
          questionCount: created.questionCount,
          durationSeconds: created.durationSeconds,
          isActive: created.isActive,
        },
      });
    }

    return created;
  }

  public async updateExamConfig(
    actor: AuthenticatedActor,
    configId: string,
    input: {
      readonly title?: string;
      readonly mode?: ExamMode;
      readonly durationSeconds?: number;
      readonly questionCount?: number;
      readonly passMarkPercent?: number;
      readonly topicFilterIds?: readonly string[];
      readonly isDeterministicSeeded?: boolean;
      readonly isActive?: boolean;
    },
    correlationId?: string,
  ): Promise<ExamConfig> {
    assertCan(actor, Permission.CBT_ADMIN, correlationId);
    const existing = await this.cbtRepo.findConfigById(configId);
    if (!existing) {
      throw new NotFoundError('ExamConfig', configId, correlationId);
    }
    if (input.durationSeconds !== undefined && input.durationSeconds < 60) {
      throw new ValidationError(
        'Exam configuration durationSeconds must be at least 60 seconds.',
        undefined,
        correlationId,
      );
    }
    if (input.questionCount !== undefined && input.questionCount < 1) {
      throw new ValidationError(
        'Exam configuration questionCount must be at least 1.',
        undefined,
        correlationId,
      );
    }
    if (
      input.passMarkPercent !== undefined &&
      (input.passMarkPercent < 0 || input.passMarkPercent > 100)
    ) {
      throw new ValidationError(
        'Exam configuration passMarkPercent must be between 0 and 100.',
        undefined,
        correlationId,
      );
    }

    const updated = await this.cbtRepo.updateConfig(configId, {
      ...(input.title !== undefined ? { title: input.title.trim() } : {}),
      ...(input.mode !== undefined ? { mode: input.mode } : {}),
      ...(input.durationSeconds !== undefined ? { durationSeconds: input.durationSeconds } : {}),
      ...(input.questionCount !== undefined ? { questionCount: input.questionCount } : {}),
      ...(input.passMarkPercent !== undefined ? { passMarkPercent: input.passMarkPercent } : {}),
      ...(input.topicFilterIds !== undefined ? { topicFilterIds: input.topicFilterIds } : {}),
      ...(input.isDeterministicSeeded !== undefined
        ? { isDeterministicSeeded: input.isDeterministicSeeded }
        : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
    });

    if (!updated) {
      throw new NotFoundError('ExamConfig', configId, correlationId);
    }

    if (this.auditLogs) {
      await this.auditLogs.append({
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'cbt.exam_config_updated',
        resourceType: 'exam_config',
        resourceId: updated.id,
        correlationId: correlationId ?? null,
        metadata: {
          slug: updated.slug,
          previousActive: existing.isActive,
          isActive: updated.isActive,
          questionCount: updated.questionCount,
        },
      });
    }

    return updated;
  }

  public async listStudentSessions(
    actor: AuthenticatedActor,
    limit = 20,
  ): Promise<readonly ExamSession[]> {
    assertCan(actor, Permission.EXAM_PRACTICE);
    return this.cbtRepo.listStudentSessions(actor.id, limit);
  }

  public async startExamSession(
    actor: AuthenticatedActor,
    input: {
      readonly configId: string;
      readonly selectionSeed?: string;
      readonly clientMode?: 'online' | 'offline';
    },
    correlationId?: string,
  ): Promise<ExamSessionDetail> {
    assertCan(actor, Permission.EXAM_PRACTICE, correlationId);
    const config = await this.cbtRepo.findConfigById(input.configId);
    if (!config || !config.isActive) {
      throw new NotFoundError('ExamConfig', input.configId, correlationId);
    }

    const entitlements = await this.billingService.getEntitlements(actor);

    const candidates = await this.questionRepo.listAllPublishedForSubject(
      config.subjectId,
      config.topicFilterIds,
    );

    const seed =
      input.selectionSeed?.trim() ||
      (config.isDeterministicSeeded ? `${config.slug}:${actor.id}` : this.crypto.generateId());

    const selected = selectDeterministicQuestions({
      candidates,
      count: config.questionCount,
      seedKey: seed,
      topicFilterIds: config.topicFilterIds,
    });

    if (selected.length < config.questionCount) {
      throw new ConflictError(
        `Cannot start '${config.title}': only ${selected.length} published question(s) match this configuration, but ${config.questionCount} required.`,
        undefined,
        correlationId,
      );
    }

    const session = await this.cbtRepo.createSessionWithItems({
      configId: config.id,
      studentId: actor.id,
      subjectId: config.subjectId,
      selectionSeed: seed,
      durationSeconds: config.durationSeconds,
      clientMode: input.clientMode ?? 'online',
      dailySessionLimit: entitlements.dailyCbtSessionLimit,
      quotaExceededMessage: `Daily CBT session limit (${entitlements.dailyCbtSessionLimit}) reached for plan '${entitlements.planName}'.`,
      items: selected.map((q, idx) => ({
        questionId: q.question.id,
        questionVersionId: q.activeVersion.id,
        position: idx + 1,
      })),
    });

    return this.buildSessionDetail(session, config);
  }

  public async getSessionDetail(
    actor: AuthenticatedActor,
    sessionId: string,
    correlationId?: string,
  ): Promise<ExamSessionDetail> {
    assertCan(actor, Permission.EXAM_PRACTICE, correlationId);
    const session = await this.cbtRepo.findSessionById(sessionId);
    if (!session) {
      throw new NotFoundError('ExamSession', sessionId, correlationId);
    }
    if (session.studentId !== actor.id) {
      throw new AuthorizationError('Cannot access another candidate exam session.', correlationId);
    }
    const config = await this.cbtRepo.findConfigById(session.configId);
    if (!config) {
      throw new NotFoundError('ExamConfig', session.configId, correlationId);
    }

    // Server-authoritative expiry check on read
    if (session.status === ExamSessionStatus.IN_PROGRESS && isExamClockExpired(session.expiresAt)) {
      const graded = await this.finalizeSession(actor, sessionId, true, correlationId);
      return graded;
    }

    return this.buildSessionDetail(session, config);
  }

  public async saveAnswerIdempotent(
    actor: AuthenticatedActor,
    input: {
      readonly sessionId: string;
      readonly questionId: string;
      readonly selectedOption: OptionKey | null;
      readonly isFlagged: boolean;
      readonly timeSpentSeconds: number;
      readonly idempotencyKey: string;
    },
    correlationId?: string,
  ): Promise<{
    readonly sessionStatus: ExamSessionStatus;
    readonly answeredCount: number;
    readonly remainingSeconds: number;
    readonly lockVersion: number;
  }> {
    assertCan(actor, Permission.EXAM_PRACTICE, correlationId);
    const session = await this.cbtRepo.findSessionById(input.sessionId);
    if (!session) {
      throw new NotFoundError('ExamSession', input.sessionId, correlationId);
    }
    if (session.studentId !== actor.id) {
      throw new AuthorizationError('Cannot modify another candidate exam session.', correlationId);
    }
    if (isTerminalOrSubmitted(session.status)) {
      throw new ConflictError(
        `Exam session is already '${session.status}' and no longer accepts answers.`,
        undefined,
        correlationId,
      );
    }
    if (isExamClockExpired(session.expiresAt)) {
      await this.finalizeSession(actor, session.id, true, correlationId);
      throw new ConflictError(
        'Server exam timer has expired. Session has been automatically submitted and graded.',
        undefined,
        correlationId,
      );
    }

    const items = await this.cbtRepo.listSessionItems(session.id, false);
    const belongs = items.some((i) => i.questionId === input.questionId);
    if (!belongs) {
      throw new ValidationError(
        'Question does not belong to this exam session.',
        undefined,
        correlationId,
      );
    }

    const result = await this.cbtRepo.upsertAnswerIdempotent(input);
    return {
      sessionStatus: session.status,
      answeredCount: result.answeredCount,
      remainingSeconds: computeRemainingSeconds(
        session.expiresAt,
        session.status,
        session.durationSeconds,
      ),
      lockVersion: result.answer.lockVersion,
    };
  }

  public async finalizeSession(
    actor: AuthenticatedActor,
    sessionId: string,
    forcedByTimeout = false,
    correlationId?: string,
  ): Promise<ExamSessionDetail> {
    assertCan(actor, Permission.EXAM_PRACTICE, correlationId);
    const session = await this.cbtRepo.findSessionById(sessionId);
    if (!session) {
      throw new NotFoundError('ExamSession', sessionId, correlationId);
    }
    if (session.studentId !== actor.id) {
      throw new AuthorizationError('Cannot submit another candidate exam session.', correlationId);
    }
    const config = await this.cbtRepo.findConfigById(session.configId);
    if (!config) {
      throw new NotFoundError('ExamConfig', session.configId, correlationId);
    }

    if (session.status === ExamSessionStatus.GRADED) {
      // Idempotent final submit return if already graded
      return this.buildSessionDetail(session, config);
    }

    const itemsWithSolutions = await this.cbtRepo.listSessionItems(sessionId, true);
    const answers = await this.cbtRepo.listSessionAnswers(sessionId);
    const expired = forcedByTimeout || isExamClockExpired(session.expiresAt);

    const grading = gradeExamAnswers({
      items: itemsWithSolutions.map((item) => ({
        questionId: item.questionId,
        topicId: item.topicId,
        topicCode: item.topicCode,
        topicTitle: item.topicTitle,
        correctOption: item.correctOption!,
      })),
      answers,
    });

    const gradedSession = await this.cbtRepo.finalizeAndGradeAtomically({
      sessionId,
      expectedLockVersion: session.lockVersion,
      targetSubmitStatus: expired ? ExamSessionStatus.EXPIRED : ExamSessionStatus.SUBMITTED,
      grading,
    });

    const answerByQ = new Map(answers.map((a) => [a.questionId, a]));
    await this.eventBus.publish({
      eventId: this.crypto.generateId(),
      eventType: 'cbt.exam_graded',
      occurredAt: new Date().toISOString(),
      correlationId,
      payload: {
        sessionId: gradedSession.id,
        studentId: gradedSession.studentId,
        subjectId: gradedSession.subjectId,
        scorePercent: gradedSession.scorePercent ?? 0,
        totalQuestions: gradedSession.totalQuestions,
        correctCount: gradedSession.correctCount ?? 0,
        topicOutcomes: grading.gradedAnswers.map((g) => {
          const item = itemsWithSolutions.find((i) => i.questionId === g.questionId);
          return {
            topicId: item?.topicId ?? null,
            isCorrect: g.isCorrect,
            timeSpentSeconds: answerByQ.get(g.questionId)?.timeSpentSeconds ?? 15,
          };
        }),
      },
    });

    return this.buildSessionDetail(gradedSession, config);
  }

  public async listOfflinePacks(actor: AuthenticatedActor, correlationId?: string) {
    assertCan(actor, Permission.OFFLINE_SYNC, correlationId);
    return this.cbtRepo.listActiveOfflinePacks(actor.id);
  }

  public async revokeOfflinePack(
    actor: AuthenticatedActor,
    subjectId: string,
    correlationId?: string,
  ): Promise<{ readonly revoked: boolean }> {
    assertCan(actor, Permission.OFFLINE_SYNC, correlationId);
    const revoked = await this.cbtRepo.revokeOfflinePackDownload(actor.id, subjectId);
    return { revoked };
  }

  /**
   * Builds a verifiable offline subject practice pack subject to server-persisted entitlement quota.
   */
  public async exportOfflinePack(
    actor: AuthenticatedActor,
    subjectId: string,
    correlationId?: string,
  ): Promise<{
    readonly subjectId: string;
    readonly packVersion: string;
    readonly exportedAt: string;
    readonly entitlementExpiresAt: string;
    readonly questions: readonly {
      readonly questionId: string;
      readonly questionVersionId: string;
      readonly questionCode: string;
      readonly topicId: string | null;
      readonly difficulty: string;
      readonly stemBlocks: readonly unknown[];
      readonly options: readonly unknown[];
      readonly correctOption: OptionKey;
      readonly explanationBlocks: readonly unknown[];
    }[];
  }> {
    assertCan(actor, Permission.OFFLINE_SYNC, correlationId);
    const [entitlements, activePackCount, alreadyHasSubject] = await Promise.all([
      this.billingService.getEntitlements(actor),
      this.cbtRepo.countActiveOfflinePacks(actor.id),
      this.cbtRepo.hasActiveOfflinePack(actor.id, subjectId),
    ]);

    if (!alreadyHasSubject && activePackCount >= entitlements.maxOfflinePacks) {
      throw new AuthorizationError(
        `Offline pack limit (${entitlements.maxOfflinePacks}) reached for plan '${entitlements.planName}'. Remove an existing pack or upgrade plan to store additional offline subjects.`,
        correlationId,
      );
    }

    const publishedQuestions = await this.questionRepo.listAllPublishedForSubject(subjectId);

    const packVersion = `pack-${new Date().toISOString().slice(0, 10)}`;
    const exportedAt = new Date().toISOString();

    await this.cbtRepo.recordOfflinePackDownload({
      userId: actor.id,
      subjectId,
      packVersion,
      questionCount: publishedQuestions.length,
    });

    return {
      subjectId,
      packVersion,
      exportedAt,
      entitlementExpiresAt: entitlements.offlineTokenExpiresAt,
      questions: publishedQuestions.map((item) => ({
        questionId: item.question.id,
        questionVersionId: item.activeVersion.id,
        questionCode: item.question.questionCode,
        topicId: item.question.topicId,
        difficulty: item.question.difficulty,
        stemBlocks: item.activeVersion.stemBlocks,
        options: item.activeVersion.options,
        correctOption: item.activeVersion.correctOption,
        explanationBlocks: item.activeVersion.explanationBlocks,
      })),
    };
  }

  private async buildSessionDetail(
    session: ExamSession,
    config: ExamConfig,
  ): Promise<ExamSessionDetail> {
    const includeSolutions = session.status === ExamSessionStatus.GRADED;
    const [items, answers] = await Promise.all([
      this.cbtRepo.listSessionItems(session.id, includeSolutions),
      this.cbtRepo.listSessionAnswers(session.id),
    ]);
    return {
      session,
      config,
      items,
      answers,
      serverNow: new Date().toISOString(),
      remainingSeconds: computeRemainingSeconds(
        session.expiresAt,
        session.status,
        session.durationSeconds,
      ),
    };
  }
}
