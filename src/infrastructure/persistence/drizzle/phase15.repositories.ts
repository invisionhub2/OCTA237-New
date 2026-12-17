import { and, desc, eq, isNull, lte, or, sql } from 'drizzle-orm';
import type {
  DeadLetterJobRecord,
  JobDeadLetterRepository,
  QueueName,
} from '../../../application/ports/job-queue.port.ts';
import type { NotificationRepository } from '../../../application/ports/notifications.port.ts';
import type { AppDatabase } from '../../../db/index.ts';
import { domainOutboxEvents, jobDeadLetters, notifications } from '../../../db/schema.ts';
import { NotFoundError } from '../../../domain/errors/app-error.ts';
import {
  MAX_OUTBOX_ATTEMPTS,
  type DomainOutboxRecord,
  type NotificationChannel,
  type NotificationRecord,
  type NotificationStatus,
  type NotificationTemplateKey,
  type OutboxEventStatus,
} from '../../../domain/notifications/entities.ts';

function mapOutboxRow(row: typeof domainOutboxEvents.$inferSelect): DomainOutboxRecord {
  return {
    id: row.id,
    eventType: row.eventType,
    correlationId: row.correlationId,
    idempotencyKey: row.idempotencyKey,
    payload: row.payload,
    status: row.status as OutboxEventStatus,
    attempts: row.attempts,
    lastError: row.lastError,
    nextAttemptAt: row.nextAttemptAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    dispatchedAt: row.dispatchedAt?.toISOString() ?? null,
  };
}

function mapDeadLetterRow(row: typeof jobDeadLetters.$inferSelect): DeadLetterJobRecord {
  return {
    id: row.id,
    queueName: row.queueName as QueueName,
    idempotencyKey: row.idempotencyKey,
    payload: row.payload,
    errorMessage: row.errorMessage,
    attemptsMade: row.attemptsMade,
    failedAt: row.failedAt.toISOString(),
  };
}

function mapNotificationRow(row: typeof notifications.$inferSelect): NotificationRecord {
  return {
    id: row.id,
    recipientUserId: row.recipientUserId,
    templateKey: row.templateKey as NotificationTemplateKey,
    channel: row.channel as NotificationChannel,
    title: row.title,
    bodyText: row.bodyText,
    bodyHtml: row.bodyHtml,
    idempotencyKey: row.idempotencyKey,
    status: row.status as NotificationStatus,
    providerMessageId: row.providerMessageId,
    attempts: row.attempts,
    lastError: row.lastError,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    sentAt: row.sentAt?.toISOString() ?? null,
  };
}

export class DrizzleNotificationRepository implements NotificationRepository {
  private readonly db: AppDatabase;

  constructor(db: AppDatabase) {
    this.db = db;
  }

  public async createOutboxEvent(params: {
    readonly eventType: string;
    readonly correlationId: string | null;
    readonly idempotencyKey: string;
    readonly payload: Readonly<Record<string, unknown>>;
  }): Promise<{ readonly record: DomainOutboxRecord; readonly isDuplicate: boolean }> {
    const [existing] = await this.db
      .select()
      .from(domainOutboxEvents)
      .where(eq(domainOutboxEvents.idempotencyKey, params.idempotencyKey))
      .limit(1);
    if (existing) {
      return { record: mapOutboxRow(existing), isDuplicate: true };
    }

    const [inserted] = await this.db
      .insert(domainOutboxEvents)
      .values({
        eventType: params.eventType,
        correlationId: params.correlationId,
        idempotencyKey: params.idempotencyKey,
        payload: { ...params.payload },
        status: 'PENDING',
        nextAttemptAt: new Date(),
      })
      .onConflictDoNothing({ target: domainOutboxEvents.idempotencyKey })
      .returning();

    if (!inserted) {
      const [refetched] = await this.db
        .select()
        .from(domainOutboxEvents)
        .where(eq(domainOutboxEvents.idempotencyKey, params.idempotencyKey))
        .limit(1);
      return { record: mapOutboxRow(refetched!), isDuplicate: true };
    }

    return { record: mapOutboxRow(inserted), isDuplicate: false };
  }

  public async listPendingOutboxEvents(
    limit: number,
    options?: { readonly includeFutureBackoff?: boolean },
  ): Promise<readonly DomainOutboxRecord[]> {
    const now = new Date();
    const retryableFailed = options?.includeFutureBackoff
      ? and(
          eq(domainOutboxEvents.status, 'FAILED'),
          sql`${domainOutboxEvents.attempts} < ${MAX_OUTBOX_ATTEMPTS}`,
        )
      : and(
          eq(domainOutboxEvents.status, 'FAILED'),
          sql`${domainOutboxEvents.attempts} < ${MAX_OUTBOX_ATTEMPTS}`,
          lte(domainOutboxEvents.nextAttemptAt, now),
        );

    const rows = await this.db
      .select()
      .from(domainOutboxEvents)
      .where(or(eq(domainOutboxEvents.status, 'PENDING'), retryableFailed))
      .orderBy(domainOutboxEvents.nextAttemptAt, domainOutboxEvents.createdAt)
      .limit(limit);
    return rows.map(mapOutboxRow);
  }

  public async countPendingOutboxEvents(): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(domainOutboxEvents)
      .where(
        or(
          eq(domainOutboxEvents.status, 'PENDING'),
          and(
            eq(domainOutboxEvents.status, 'FAILED'),
            sql`${domainOutboxEvents.attempts} < ${MAX_OUTBOX_ATTEMPTS}`,
          ),
        ),
      );
    return row?.count ?? 0;
  }

  public async markOutboxDispatched(outboxId: string): Promise<void> {
    await this.db
      .update(domainOutboxEvents)
      .set({
        status: 'DISPATCHED',
        dispatchedAt: new Date(),
        attempts: sql`${domainOutboxEvents.attempts} + 1`,
      })
      .where(eq(domainOutboxEvents.id, outboxId));
  }

  public async markOutboxFailed(
    outboxId: string,
    errorMessage: string,
    nextAttemptAtIso?: string,
  ): Promise<DomainOutboxRecord | null> {
    const [updated] = await this.db
      .update(domainOutboxEvents)
      .set({
        status: 'FAILED',
        lastError: errorMessage.slice(0, 500),
        attempts: sql`${domainOutboxEvents.attempts} + 1`,
        nextAttemptAt: nextAttemptAtIso ? new Date(nextAttemptAtIso) : new Date(Date.now() + 5_000),
      })
      .where(eq(domainOutboxEvents.id, outboxId))
      .returning();
    return updated ? mapOutboxRow(updated) : null;
  }

  public async resetOutboxForRetry(outboxId: string): Promise<void> {
    await this.db
      .update(domainOutboxEvents)
      .set({
        status: 'PENDING',
        attempts: 0,
        lastError: null,
        nextAttemptAt: new Date(),
      })
      .where(eq(domainOutboxEvents.id, outboxId));
  }

  public async createNotificationIfNew(params: {
    readonly recipientUserId: string;
    readonly templateKey: NotificationTemplateKey;
    readonly channel: NotificationChannel;
    readonly title: string;
    readonly bodyText: string;
    readonly bodyHtml: string | null;
    readonly idempotencyKey: string;
  }): Promise<{ readonly record: NotificationRecord; readonly isDuplicate: boolean }> {
    const [existing] = await this.db
      .select()
      .from(notifications)
      .where(eq(notifications.idempotencyKey, params.idempotencyKey))
      .limit(1);
    if (existing) {
      return { record: mapNotificationRow(existing), isDuplicate: true };
    }

    const [inserted] = await this.db
      .insert(notifications)
      .values({
        recipientUserId: params.recipientUserId,
        templateKey: params.templateKey,
        channel: params.channel,
        title: params.title,
        bodyText: params.bodyText,
        bodyHtml: params.bodyHtml,
        idempotencyKey: params.idempotencyKey,
        status: 'PENDING',
      })
      .onConflictDoNothing({ target: notifications.idempotencyKey })
      .returning();

    if (!inserted) {
      const [refetched] = await this.db
        .select()
        .from(notifications)
        .where(eq(notifications.idempotencyKey, params.idempotencyKey))
        .limit(1);
      return { record: mapNotificationRow(refetched!), isDuplicate: true };
    }

    return { record: mapNotificationRow(inserted), isDuplicate: false };
  }

  public async findNotificationById(notificationId: string): Promise<NotificationRecord | null> {
    const [row] = await this.db
      .select()
      .from(notifications)
      .where(eq(notifications.id, notificationId))
      .limit(1);
    return row ? mapNotificationRow(row) : null;
  }

  public async listUserNotifications(
    userId: string,
    limit: number,
  ): Promise<readonly NotificationRecord[]> {
    const rows = await this.db
      .select()
      .from(notifications)
      .where(eq(notifications.recipientUserId, userId))
      .orderBy(desc(notifications.createdAt))
      .limit(limit);
    return rows.map(mapNotificationRow);
  }

  public async listRecentDeliveries(limit: number): Promise<readonly NotificationRecord[]> {
    const rows = await this.db
      .select()
      .from(notifications)
      .orderBy(desc(notifications.createdAt))
      .limit(limit);
    return rows.map(mapNotificationRow);
  }

  public async updateDeliveryState(params: {
    readonly notificationId: string;
    readonly status: NotificationStatus;
    readonly providerMessageId?: string | null;
    readonly attempts: number;
    readonly lastError?: string | null;
    readonly sentAt?: string | null;
  }): Promise<NotificationRecord> {
    const [updated] = await this.db
      .update(notifications)
      .set({
        status: params.status,
        providerMessageId: params.providerMessageId ?? null,
        attempts: params.attempts,
        lastError: params.lastError ?? null,
        sentAt: params.sentAt ? new Date(params.sentAt) : null,
      })
      .where(eq(notifications.id, params.notificationId))
      .returning();
    if (!updated) {
      throw new NotFoundError('Notification', params.notificationId);
    }
    return mapNotificationRow(updated);
  }

  public async markNotificationRead(
    notificationId: string,
    userId: string,
  ): Promise<NotificationRecord> {
    const existing = await this.findNotificationById(notificationId);
    if (!existing || existing.recipientUserId !== userId) {
      throw new NotFoundError('Notification', notificationId);
    }
    const [updated] = await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(eq(notifications.id, notificationId))
      .returning();
    return mapNotificationRow(updated!);
  }
}

export class DrizzleJobDeadLetterRepository implements JobDeadLetterRepository {
  private readonly db: AppDatabase;

  constructor(db: AppDatabase) {
    this.db = db;
  }

  public async recordDeadLetter(params: {
    readonly queueName: QueueName;
    readonly idempotencyKey: string;
    readonly payload: unknown;
    readonly errorMessage: string;
    readonly attemptsMade: number;
  }): Promise<DeadLetterJobRecord> {
    const [inserted] = await this.db
      .insert(jobDeadLetters)
      .values({
        queueName: params.queueName,
        idempotencyKey: params.idempotencyKey,
        payload: params.payload,
        errorMessage: params.errorMessage.slice(0, 1000),
        attemptsMade: Math.max(1, params.attemptsMade),
      })
      .returning();
    return mapDeadLetterRow(inserted!);
  }

  public async listDeadLetters(queueName?: QueueName): Promise<readonly DeadLetterJobRecord[]> {
    const whereClause = queueName
      ? and(isNull(jobDeadLetters.retriedAt), eq(jobDeadLetters.queueName, queueName))
      : isNull(jobDeadLetters.retriedAt);
    const rows = await this.db
      .select()
      .from(jobDeadLetters)
      .where(whereClause)
      .orderBy(desc(jobDeadLetters.failedAt))
      .limit(100);
    return rows.map(mapDeadLetterRow);
  }

  public async countPendingDeadLetters(): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(jobDeadLetters)
      .where(isNull(jobDeadLetters.retriedAt));
    return row?.count ?? 0;
  }

  public async consumeDeadLetterForRetry(
    deadLetterId: string,
  ): Promise<DeadLetterJobRecord | null> {
    const [updated] = await this.db
      .update(jobDeadLetters)
      .set({ retriedAt: new Date() })
      .where(and(eq(jobDeadLetters.id, deadLetterId), isNull(jobDeadLetters.retriedAt)))
      .returning();
    return updated ? mapDeadLetterRow(updated) : null;
  }
}
