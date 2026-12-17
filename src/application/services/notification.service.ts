import { assertCan, Permission, type AuthenticatedActor } from '../../domain/auth/rbac.ts';
import { computeBackoffDelayMs } from '../../domain/extraction/state-machine.ts';
import {
  MAX_OUTBOX_ATTEMPTS,
  type DomainOutboxRecord,
  type NotificationRecord,
  type NotificationTemplateKey,
} from '../../domain/notifications/entities.ts';
import {
  renderNotificationTemplate,
  type NotificationTemplateParams,
} from '../../domain/notifications/templates.ts';
import type { AuditLogRepository, UserRepository } from '../ports/auth.repository.port.ts';
import type { EventBus } from '../ports/event-bus.port.ts';
import type {
  DeadLetterJobRecord,
  JobDeadLetterRepository,
  JobQueuePort,
} from '../ports/job-queue.port.ts';
import type { Logger } from '../ports/logger.port.ts';
import type {
  ErrorMonitorPort,
  NotificationProviderPort,
  NotificationRepository,
} from '../ports/notifications.port.ts';

export interface NotificationDispatchJobPayload {
  readonly notificationId: string;
  readonly toEmail: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly idempotencyKey: string;
  readonly correlationId?: string;
}

export interface OutboxEscalatedDlqPayload {
  readonly outboxId: string;
  readonly eventType: string;
  readonly correlationId: string | null;
  readonly originalPayload: Readonly<Record<string, unknown>>;
}

export class NotificationService {
  private readonly notificationRepo: NotificationRepository;
  private readonly provider: NotificationProviderPort;
  private readonly users: UserRepository;
  private readonly auditLogs: AuditLogRepository;
  private readonly jobQueue: JobQueuePort;
  private readonly eventBus: EventBus;
  private readonly logger: Logger;
  private readonly deadLetterRepo: JobDeadLetterRepository | null;
  private readonly errorMonitor: ErrorMonitorPort | null;
  private readonly onDeliveryOutcome?: (succeeded: boolean) => void;
  private readonly customOutboxHandlers = new Map<
    string,
    (record: DomainOutboxRecord) => Promise<void>
  >();

  constructor(deps: {
    readonly notificationRepo: NotificationRepository;
    readonly provider: NotificationProviderPort;
    readonly users: UserRepository;
    readonly auditLogs: AuditLogRepository;
    readonly jobQueue: JobQueuePort;
    readonly eventBus: EventBus;
    readonly logger: Logger;
    readonly deadLetterRepo?: JobDeadLetterRepository;
    readonly errorMonitor?: ErrorMonitorPort;
    readonly onDeliveryOutcome?: (succeeded: boolean) => void;
  }) {
    this.notificationRepo = deps.notificationRepo;
    this.provider = deps.provider;
    this.users = deps.users;
    this.auditLogs = deps.auditLogs;
    this.jobQueue = deps.jobQueue;
    this.eventBus = deps.eventBus;
    this.logger = deps.logger;
    this.deadLetterRepo = deps.deadLetterRepo ?? null;
    this.errorMonitor = deps.errorMonitor ?? null;
    this.onDeliveryOutcome = deps.onDeliveryOutcome;
  }

  public registerOutboxHandler(
    eventType: string,
    handler: (record: DomainOutboxRecord) => Promise<void>,
  ): void {
    this.customOutboxHandlers.set(eventType, handler);
  }

  public registerWorker(): void {
    this.jobQueue.registerWorker<NotificationDispatchJobPayload | OutboxEscalatedDlqPayload>(
      'notifications-dispatch',
      2,
      async (ctx) => {
        const { attemptNumber, maxAttempts } = ctx;
        if ('outboxId' in ctx.payload) {
          const dlqPayload = ctx.payload;
          await this.notificationRepo.resetOutboxForRetry?.(dlqPayload.outboxId);
          await this.dispatchOutboxRecord({
            id: dlqPayload.outboxId,
            eventType: dlqPayload.eventType,
            correlationId: dlqPayload.correlationId ?? null,
            idempotencyKey: `dlq-replay:${dlqPayload.outboxId}`,
            payload: dlqPayload.originalPayload,
            status: 'PENDING',
            attempts: 0,
            lastError: null,
            nextAttemptAt: new Date().toISOString(),
            createdAt: new Date().toISOString(),
            dispatchedAt: null,
          });
          return;
        }
        const payload = ctx.payload;
        try {
          const result = await this.provider.sendEmail({
            toEmail: payload.toEmail,
            subject: payload.subject,
            text: payload.text,
            html: payload.html,
            idempotencyKey: payload.idempotencyKey,
            correlationId: payload.correlationId,
          });

          await this.notificationRepo.updateDeliveryState({
            notificationId: payload.notificationId,
            status: 'SENT',
            providerMessageId: result.providerMessageId,
            attempts: attemptNumber,
            lastError: null,
            sentAt: new Date().toISOString(),
          });
          this.onDeliveryOutcome?.(true);
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Notification delivery failed';
          const isFinal = attemptNumber >= maxAttempts;
          await this.notificationRepo.updateDeliveryState({
            notificationId: payload.notificationId,
            status: isFinal ? 'DEAD_LETTERED' : 'FAILED',
            attempts: attemptNumber,
            lastError: message.slice(0, 400),
          });
          if (isFinal) {
            this.onDeliveryOutcome?.(false);
          }
          throw err;
        }
      },
    );
  }

  public registerEventListeners(): void {
    this.eventBus.subscribe('cbt.exam_graded', async (event) => {
      await this.recordOutboxAndDispatch({
        eventType: event.eventType,
        correlationId: event.correlationId ?? null,
        idempotencyKey: `outbox:cbt:${event.payload.sessionId}`,
        payload: {
          recipientUserId: event.payload.studentId,
          templateKey: 'exam_graded_summary',
          scorePercent: event.payload.scorePercent,
          correctCount: event.payload.correctCount,
          totalQuestions: event.payload.totalQuestions,
          sessionId: event.payload.sessionId,
        },
      });
    });

    this.eventBus.subscribe('billing.subscription_activated', async (event) => {
      await this.recordOutboxAndDispatch({
        eventType: event.eventType,
        correlationId: event.correlationId ?? null,
        idempotencyKey: `outbox:billing:${event.payload.reference}`,
        payload: {
          recipientUserId: event.payload.userId,
          templateKey: 'subscription_activated_receipt',
          planCode: event.payload.planCode,
          provider: event.payload.provider,
          reference: event.payload.reference,
        },
      });
    });

    this.eventBus.subscribe('curriculum.syllabus_version_published', async (event) => {
      await this.recordOutboxAndDispatch({
        eventType: event.eventType,
        correlationId: event.correlationId ?? null,
        idempotencyKey: `outbox:syllabus:${event.payload.syllabusVersionId}`,
        payload: {
          recipientUserId: event.payload.actorId,
          templateKey: 'syllabus_published_notice',
          subjectCode: event.payload.subjectCode,
          versionLabel: event.payload.versionLabel,
          topicCount: event.payload.topicCount,
        },
      });
    });
  }

  public async recordOutboxAndDispatch(params: {
    readonly eventType: string;
    readonly correlationId: string | null;
    readonly idempotencyKey: string;
    readonly payload: Readonly<Record<string, unknown>>;
  }): Promise<void> {
    const { record, isDuplicate } = await this.notificationRepo.createOutboxEvent(params);
    if (isDuplicate && record.status === 'DISPATCHED') {
      return;
    }

    try {
      await this.dispatchOutboxRecord(record);
    } catch (err) {
      await this.handleOutboxFailure(record, err);
    }
  }

  public startOutboxPoller(intervalMs = 5_000): () => void {
    let polling = false;
    let stopped = false;
    const boundedInterval = Math.max(500, intervalMs);

    const tick = async (): Promise<void> => {
      if (stopped || polling) {
        return;
      }
      polling = true;
      try {
        await this.processPendingOutboxBatch(false);
      } catch (err) {
        this.logger.error('Outbox background poller tick failed', {
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        polling = false;
      }
    };

    const timer = setInterval(() => {
      void tick();
    }, boundedInterval);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }

    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }

  public async flushPendingOutbox(
    actor?: AuthenticatedActor,
    correlationId?: string,
  ): Promise<{ readonly processedCount: number; readonly pendingRemaining: number }> {
    if (actor) {
      assertCan(actor, Permission.MONITORING_ADMIN, correlationId);
    }
    const { processedCount, pendingRemaining } = await this.processPendingOutboxBatch(true);

    if (actor) {
      await this.auditLogs.append({
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'monitoring.outbox_flushed',
        resourceType: 'domain_outbox_events',
        resourceId: null,
        correlationId: correlationId ?? null,
        metadata: { processedCount },
      });
    }

    return { processedCount, pendingRemaining };
  }

  private async processPendingOutboxBatch(
    includeFutureBackoff: boolean,
  ): Promise<{ readonly processedCount: number; readonly pendingRemaining: number }> {
    const pending = await this.notificationRepo.listPendingOutboxEvents(50, {
      includeFutureBackoff,
    });
    let processedCount = 0;

    for (const entry of pending) {
      try {
        await this.dispatchOutboxRecord(entry);
        processedCount += 1;
      } catch (err) {
        await this.handleOutboxFailure(entry, err);
      }
    }

    const pendingRemaining = await this.notificationRepo.countPendingOutboxEvents();
    return { processedCount, pendingRemaining };
  }

  private async handleOutboxFailure(record: DomainOutboxRecord, err: unknown): Promise<void> {
    const msg = err instanceof Error ? err.message : 'Outbox dispatch error';
    const delayMs = computeBackoffDelayMs(Math.max(1, record.attempts + 1), 1_000, 60_000);
    const nextAttemptAtIso = new Date(Date.now() + delayMs).toISOString();
    const updated = await this.notificationRepo.markOutboxFailed(record.id, msg, nextAttemptAtIso);
    const totalAttempts = updated?.attempts ?? record.attempts + 1;

    if (totalAttempts >= MAX_OUTBOX_ATTEMPTS) {
      const queueName = record.eventType.startsWith('analytics.')
        ? 'analytics-recompute'
        : 'notifications-dispatch';
      if (this.deadLetterRepo) {
        await this.deadLetterRepo
          .recordDeadLetter({
            queueName,
            idempotencyKey: `outbox-dlq:${record.idempotencyKey}`,
            payload: {
              outboxId: record.id,
              eventType: record.eventType,
              correlationId: record.correlationId,
              originalPayload: record.payload,
            },
            errorMessage: msg,
            attemptsMade: totalAttempts,
          })
          .catch((dlqErr) => {
            this.logger.error('Failed to persist dead-letter record for exhausted outbox event', {
              outboxId: record.id,
              eventType: record.eventType,
              error: dlqErr instanceof Error ? dlqErr.message : String(dlqErr),
            });
          });
      }
      this.errorMonitor?.captureException({
        error: err,
        correlationId: record.correlationId,
        path: 'domain-outbox',
        code: 'OUTBOX_MAX_ATTEMPTS_EXCEEDED',
      });
      this.logger.error('Domain outbox event exhausted max attempts and escalated to DLQ', {
        outboxId: record.id,
        eventType: record.eventType,
        attempts: totalAttempts,
        correlationId: record.correlationId,
        error: msg,
      });
      return;
    }

    this.logger.warn('Outbox event dispatch deferred for retry', {
      outboxId: record.id,
      eventType: record.eventType,
      attempts: totalAttempts,
      correlationId: record.correlationId,
      nextAttemptAtIso,
      error: msg,
    });
  }

  public async listUserNotifications(
    actor: AuthenticatedActor,
    limit = 30,
    correlationId?: string,
  ): Promise<{
    readonly items: readonly NotificationRecord[];
    readonly unreadCount: number;
  }> {
    assertCan(actor, Permission.NOTIFICATION_READ, correlationId);
    const items = await this.notificationRepo.listUserNotifications(actor.id, limit);
    const unreadCount = items.filter((n) => n.readAt === null).length;
    return { items, unreadCount };
  }

  public async markNotificationRead(
    actor: AuthenticatedActor,
    notificationId: string,
    correlationId?: string,
  ): Promise<NotificationRecord> {
    assertCan(actor, Permission.NOTIFICATION_READ, correlationId);
    return this.notificationRepo.markNotificationRead(notificationId, actor.id);
  }

  public async listRecentDeliveries(
    actor: AuthenticatedActor,
    limit = 40,
    correlationId?: string,
  ): Promise<{
    readonly deliveries: readonly NotificationRecord[];
    readonly pendingOutboxCount: number;
    readonly deadLetters: readonly DeadLetterJobRecord[];
  }> {
    assertCan(actor, Permission.MONITORING_READ, correlationId);
    const [deliveries, pendingOutboxCount, deadLetters] = await Promise.all([
      this.notificationRepo.listRecentDeliveries(limit),
      this.notificationRepo.countPendingOutboxEvents(),
      this.jobQueue.listDeadLetters('notifications-dispatch'),
    ]);
    return { deliveries, pendingOutboxCount, deadLetters };
  }

  public async retryDeadLetter(
    actor: AuthenticatedActor,
    deadLetterId: string,
    correlationId?: string,
  ): Promise<boolean> {
    assertCan(actor, Permission.MONITORING_ADMIN, correlationId);
    const requeued = await this.jobQueue.retryDeadLetter(deadLetterId);
    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'monitoring.dlq_retried',
      resourceType: 'job_queue_dlq',
      resourceId: deadLetterId,
      correlationId: correlationId ?? null,
      metadata: { requeued, queueName: 'notifications-dispatch' },
    });
    return requeued;
  }

  private async dispatchOutboxRecord(record: DomainOutboxRecord): Promise<void> {
    const customHandler = this.customOutboxHandlers.get(record.eventType);
    if (customHandler) {
      await customHandler(record);
      await this.notificationRepo.markOutboxDispatched(record.id);
      return;
    }

    const { id: outboxId, payload, correlationId } = record;
    const recipientUserId = String(payload.recipientUserId ?? '');
    const user = recipientUserId ? await this.users.findById(recipientUserId) : null;
    if (!user) {
      await this.notificationRepo.markOutboxDispatched(outboxId);
      return;
    }

    const templateKey = String(
      payload.templateKey ?? 'welcome_registered',
    ) as NotificationTemplateKey;
    const templateParams = this.buildTemplateParams(templateKey, user.fullName, payload);
    const rendered = renderNotificationTemplate(templateParams);

    // Channel 1: Immediate persistent In-App Inbox Notification (no external latency)
    const inApp = await this.notificationRepo.createNotificationIfNew({
      recipientUserId: user.id,
      templateKey,
      channel: 'in_app',
      title: rendered.subject,
      bodyText: rendered.bodyText,
      bodyHtml: null,
      idempotencyKey: `${outboxId}:in_app`,
    });
    if (!inApp.isDuplicate) {
      await this.notificationRepo.updateDeliveryState({
        notificationId: inApp.record.id,
        status: 'SENT',
        providerMessageId: 'in_app_inbox',
        attempts: 1,
        sentAt: new Date().toISOString(),
      });
    }

    // Channel 2: Asynchronous Queued Email Delivery with exponential backoff + DLQ
    const emailIdemKey = `${outboxId}:email`;
    const emailRecord = await this.notificationRepo.createNotificationIfNew({
      recipientUserId: user.id,
      templateKey,
      channel: 'email',
      title: rendered.subject,
      bodyText: rendered.bodyText,
      bodyHtml: rendered.bodyHtml,
      idempotencyKey: emailIdemKey,
    });

    if (!emailRecord.isDuplicate) {
      const jobPayload: NotificationDispatchJobPayload = {
        notificationId: emailRecord.record.id,
        toEmail: user.email,
        subject: rendered.subject,
        text: rendered.bodyText,
        html: rendered.bodyHtml,
        idempotencyKey: emailIdemKey,
        correlationId: correlationId ?? undefined,
      };
      await this.jobQueue.enqueue('notifications-dispatch', jobPayload, {
        idempotencyKey: emailIdemKey,
        attempts: 3,
        baseBackoffMs: 400,
        maxBackoffMs: 12_000,
      });
    }

    await this.notificationRepo.markOutboxDispatched(outboxId);
  }

  private buildTemplateParams(
    key: NotificationTemplateKey,
    fullName: string,
    payload: Readonly<Record<string, unknown>>,
  ): NotificationTemplateParams {
    switch (key) {
      case 'exam_graded_summary':
        return {
          key: 'exam_graded_summary',
          studentName: fullName,
          scorePercent: Number(payload.scorePercent ?? 0),
          correctCount: Number(payload.correctCount ?? 0),
          totalQuestions: Number(payload.totalQuestions ?? 0),
          sessionId: String(payload.sessionId ?? ''),
        };
      case 'subscription_activated_receipt':
        return {
          key: 'subscription_activated_receipt',
          fullName,
          planCode: String(payload.planCode ?? 'utme_pro'),
          provider: String(payload.provider ?? 'paystack'),
          reference: String(payload.reference ?? ''),
        };
      case 'syllabus_published_notice':
        return {
          key: 'syllabus_published_notice',
          subjectCode: String(payload.subjectCode ?? 'UTME'),
          versionLabel: String(payload.versionLabel ?? 'v1.0'),
          topicCount: Number(payload.topicCount ?? 0),
        };
      case 'welcome_registered':
      default:
        return {
          key: 'welcome_registered',
          fullName,
        };
    }
  }
}
