import { assertCan, Permission, type AuthenticatedActor } from '../../domain/auth/rbac.ts';
import { isTerminalOrSubmitted } from '../../domain/cbt/state-machine.ts';
import { ValidationError } from '../../domain/errors/app-error.ts';
import type { OptionKey } from '../../domain/questions/entities.ts';
import {
  evaluateVersionConflict,
  MAX_OFFLINE_SYNC_BATCH_SIZE,
  type OfflineOutboxOperation,
  type SyncOperationOutcome,
} from '../../domain/sync/conflict.ts';
import type { CbtRepository } from '../ports/cbt.port.ts';
import type { EventBus } from '../ports/event-bus.port.ts';
import type { SecurityCryptoPort } from '../ports/security.port.ts';
import type { OfflineSyncRepository } from '../ports/sync.port.ts';
import type { BillingService } from './billing.service.ts';
import type { CbtService } from './cbt.service.ts';

export class OfflineSyncService {
  private readonly syncRepo: OfflineSyncRepository;
  private readonly cbtRepo: CbtRepository;
  private readonly cbtService: CbtService;
  private readonly billingService: BillingService;
  private readonly eventBus: EventBus;
  private readonly crypto: SecurityCryptoPort;

  constructor(deps: {
    readonly syncRepo: OfflineSyncRepository;
    readonly cbtRepo: CbtRepository;
    readonly cbtService: CbtService;
    readonly billingService: BillingService;
    readonly eventBus: EventBus;
    readonly crypto: SecurityCryptoPort;
  }) {
    this.syncRepo = deps.syncRepo;
    this.cbtRepo = deps.cbtRepo;
    this.cbtService = deps.cbtService;
    this.billingService = deps.billingService;
    this.eventBus = deps.eventBus;
    this.crypto = deps.crypto;
  }

  public async processOutboxBatch(
    actor: AuthenticatedActor,
    operations: readonly OfflineOutboxOperation[],
    correlationId?: string,
  ): Promise<{
    readonly outcomes: readonly SyncOperationOutcome[];
    readonly serverEntitlements: Awaited<ReturnType<BillingService['getEntitlements']>>;
  }> {
    assertCan(actor, Permission.OFFLINE_SYNC, correlationId);
    if (operations.length > MAX_OFFLINE_SYNC_BATCH_SIZE) {
      throw new ValidationError(
        `Offline sync batch exceeds maximum bounded size of ${MAX_OFFLINE_SYNC_BATCH_SIZE} operations.`,
        undefined,
        correlationId,
      );
    }

    const serverEntitlements = await this.billingService.getEntitlements(actor);
    const outcomes: SyncOperationOutcome[] = [];
    let acceptedCount = 0;
    let duplicateCount = 0;
    let conflictCount = 0;

    for (const op of operations) {
      const prior = await this.syncRepo.findReceipt(actor.id, op.operationId);
      if (prior) {
        duplicateCount += 1;
        outcomes.push({
          operationId: op.operationId,
          entityId: op.entityId,
          status: 'DUPLICATE',
          serverVersion: prior.serverVersion,
          conflictReason: null,
        });
        continue;
      }

      if (op.operationType === 'CBT_ANSWER_UPSERT') {
        const sessionId = String(op.payload.sessionId ?? '');
        const questionId = String(op.payload.questionId ?? '');
        const session = await this.cbtRepo.findSessionById(sessionId);

        if (!session || session.studentId !== actor.id) {
          outcomes.push({
            operationId: op.operationId,
            entityId: op.entityId,
            status: 'REJECTED',
            serverVersion: null,
            conflictReason: 'Exam session does not exist or belongs to another candidate.',
          });
          continue;
        }

        const existingAnswers = await this.cbtRepo.listSessionAnswers(sessionId);
        const existingAnswer = existingAnswers.find((a) => a.questionId === questionId);

        const conflict = evaluateVersionConflict({
          baseVersion: op.baseVersion,
          currentServerVersion: existingAnswer?.lockVersion ?? null,
          isImmutableOnServer: isTerminalOrSubmitted(session.status),
        });

        if (conflict.hasConflict) {
          conflictCount += 1;
          await this.syncRepo.saveReceipt({
            userId: actor.id,
            operationId: op.operationId,
            operationType: op.operationType,
            entityId: op.entityId,
            status: 'CONFLICT',
            serverVersion: existingAnswer?.lockVersion ?? session.lockVersion,
          });
          outcomes.push({
            operationId: op.operationId,
            entityId: op.entityId,
            status: 'CONFLICT',
            serverVersion: existingAnswer?.lockVersion ?? session.lockVersion,
            conflictReason: conflict.reason,
            serverRecord: existingAnswer
              ? {
                  selectedOption: existingAnswer.selectedOption,
                  lockVersion: existingAnswer.lockVersion,
                }
              : { status: session.status, lockVersion: session.lockVersion },
          });
          continue;
        }

        const saved = await this.cbtRepo.upsertAnswerIdempotent({
          sessionId,
          questionId,
          selectedOption: (op.payload.selectedOption as OptionKey | null) ?? null,
          isFlagged: Boolean(op.payload.isFlagged),
          timeSpentSeconds: Number(op.payload.timeSpentSeconds ?? 0),
          idempotencyKey: op.operationId,
        });

        acceptedCount += 1;
        await this.syncRepo.saveReceipt({
          userId: actor.id,
          operationId: op.operationId,
          operationType: op.operationType,
          entityId: op.entityId,
          status: 'ACCEPTED',
          serverVersion: saved.answer.lockVersion,
        });
        outcomes.push({
          operationId: op.operationId,
          entityId: op.entityId,
          status: 'ACCEPTED',
          serverVersion: saved.answer.lockVersion,
          conflictReason: null,
        });
      } else if (op.operationType === 'CBT_SESSION_SUBMIT') {
        const sessionId = String(op.payload.sessionId ?? op.entityId);
        const graded = await this.cbtService.finalizeSession(
          actor,
          sessionId,
          false,
          correlationId,
        );
        acceptedCount += 1;
        await this.syncRepo.saveReceipt({
          userId: actor.id,
          operationId: op.operationId,
          operationType: op.operationType,
          entityId: op.entityId,
          status: 'ACCEPTED',
          serverVersion: graded.session.lockVersion,
        });
        outcomes.push({
          operationId: op.operationId,
          entityId: op.entityId,
          status: 'ACCEPTED',
          serverVersion: graded.session.lockVersion,
          conflictReason: null,
        });
      } else if (op.operationType === 'STUDY_NOTE_UPSERT') {
        const title =
          typeof op.payload.title === 'string' ? op.payload.title.trim().slice(0, 200) : '';
        const content =
          typeof op.payload.content === 'string' ? op.payload.content.slice(0, 20_000) : '';
        const subjectId =
          typeof op.payload.subjectId === 'string' && op.payload.subjectId.trim()
            ? op.payload.subjectId.trim()
            : null;
        const topicId =
          typeof op.payload.topicId === 'string' && op.payload.topicId.trim()
            ? op.payload.topicId.trim()
            : null;

        const existingNote = await this.syncRepo.findStudyNote(actor.id, op.entityId);
        const conflict = evaluateVersionConflict({
          baseVersion: op.baseVersion,
          currentServerVersion: existingNote?.lockVersion ?? null,
          isImmutableOnServer: false,
        });

        if (conflict.hasConflict && existingNote) {
          conflictCount += 1;
          await this.syncRepo.saveReceipt({
            userId: actor.id,
            operationId: op.operationId,
            operationType: op.operationType,
            entityId: op.entityId,
            status: 'CONFLICT',
            serverVersion: existingNote.lockVersion,
          });
          outcomes.push({
            operationId: op.operationId,
            entityId: op.entityId,
            status: 'CONFLICT',
            serverVersion: existingNote.lockVersion,
            conflictReason: conflict.reason,
            serverRecord: {
              title: existingNote.title,
              content: existingNote.content,
              lockVersion: existingNote.lockVersion,
            },
          });
          continue;
        }

        const savedNote = await this.syncRepo.upsertStudyNote({
          userId: actor.id,
          noteKey: op.entityId,
          subjectId,
          topicId,
          title,
          content,
        });
        acceptedCount += 1;
        await this.syncRepo.saveReceipt({
          userId: actor.id,
          operationId: op.operationId,
          operationType: op.operationType,
          entityId: op.entityId,
          status: 'ACCEPTED',
          serverVersion: savedNote.lockVersion,
        });
        outcomes.push({
          operationId: op.operationId,
          entityId: op.entityId,
          status: 'ACCEPTED',
          serverVersion: savedNote.lockVersion,
          conflictReason: null,
        });
      } else {
        await this.syncRepo.saveReceipt({
          userId: actor.id,
          operationId: op.operationId,
          operationType: op.operationType,
          entityId: op.entityId,
          status: 'REJECTED',
          serverVersion: null,
        });
        outcomes.push({
          operationId: op.operationId,
          entityId: op.entityId,
          status: 'REJECTED',
          serverVersion: null,
          conflictReason: `Unsupported offline sync operationType '${String(op.operationType)}'.`,
        });
      }
    }

    await this.eventBus.publish({
      eventId: this.crypto.generateId(),
      eventType: 'sync.batch_applied',
      occurredAt: new Date().toISOString(),
      correlationId,
      payload: {
        userId: actor.id,
        acceptedCount,
        duplicateCount,
        conflictCount,
      },
    });

    return { outcomes, serverEntitlements };
  }

  public async listStudyNotes(actor: AuthenticatedActor, correlationId?: string) {
    assertCan(actor, Permission.OFFLINE_SYNC, correlationId);
    return this.syncRepo.listStudyNotes(actor.id, 100);
  }
}
