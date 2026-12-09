import { assertCan, Permission, type AuthenticatedActor } from '../../domain/auth/rbac.ts';
import {
  computeRemainingSeconds,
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
import { QuestionVersionStatus, type OptionKey } from '../../domain/questions/entities.ts';
import type { CbtRepository } from '../ports/cbt.port.ts';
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

  constructor(deps: {
    readonly cbtRepo: CbtRepository;
    readonly questionRepo: QuestionRepository;
    readonly billingService: BillingService;
    readonly eventBus: EventBus;
    readonly crypto: SecurityCryptoPort;
  }) {
    this.cbtRepo = deps.cbtRepo;
    this.questionRepo = deps.questionRepo;
    this.billingService = deps.billingService;
    this.eventBus = deps.eventBus;
    this.crypto = deps.crypto;
  }

  public async listExamConfigs(
    actor: AuthenticatedActor,
    subjectId?: string,
  ): Promise<readonly ExamConfig[]> {
    assertCan(actor, Permission.EXAM_PRACTICE);
    return this.cbtRepo.listConfigs(subjectId);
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
    const todayCount = await this.cbtRepo.countStudentSessionsToday(actor.id);
    if (todayCount >= entitlements.dailyCbtSessionLimit) {
      throw new AuthorizationError(
        `Daily CBT session limit (${entitlements.dailyCbtSessionLimit}) reached for plan '${entitlements.planName}'.`,
        correlationId,
      );
    }

    const questionPage = await this.questionRepo.listPaginated({
      limit: 100,
      subjectId: config.subjectId,
      status: QuestionVersionStatus.PUBLISHED,
      includeDrafts: false,
    });

    const seed =
      input.selectionSeed?.trim() ||
      (config.isDeterministicSeeded ? `${config.slug}:${actor.id}` : this.crypto.generateId());

    const selected = selectDeterministicQuestions({
      candidates: questionPage.items,
      count: config.questionCount,
      seedKey: seed,
      topicFilterIds: config.topicFilterIds,
    });

    if (selected.length === 0) {
      throw new ValidationError(
        `No published questions available for subject '${config.subjectCode}'.`,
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

  /**
   * Builds a verifiable offline subject practice pack subject to server-evaluated entitlement quota.
   */
  public async exportOfflinePack(
    actor: AuthenticatedActor,
    subjectId: string,
    alreadyDownloadedCount: number,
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
    const entitlements = await this.billingService.getEntitlements(actor);
    if (alreadyDownloadedCount >= entitlements.maxOfflinePacks) {
      throw new AuthorizationError(
        `Offline pack limit (${entitlements.maxOfflinePacks}) reached for plan '${entitlements.planName}'. Upgrade plan to store additional offline subjects.`,
        correlationId,
      );
    }

    const page = await this.questionRepo.listPaginated({
      limit: 50,
      subjectId,
      status: QuestionVersionStatus.PUBLISHED,
      includeDrafts: false,
    });

    return {
      subjectId,
      packVersion: `pack-${new Date().toISOString().slice(0, 10)}`,
      exportedAt: new Date().toISOString(),
      entitlementExpiresAt: entitlements.offlineTokenExpiresAt,
      questions: page.items.map((item) => ({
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
