import crypto from 'node:crypto';
import type {
  DeadLetterJobRecord,
  JobDeadLetterRepository,
  QueueName,
} from '../../../application/ports/job-queue.port.ts';
import type { NotificationRepository } from '../../../application/ports/notifications.port.ts';
import { NotFoundError } from '../../../domain/errors/app-error.ts';
import {
  MAX_OUTBOX_ATTEMPTS,
  type DomainOutboxRecord,
  type NotificationChannel,
  type NotificationRecord,
  type NotificationStatus,
  type NotificationTemplateKey,
} from '../../../domain/notifications/entities.ts';

export class InMemoryNotificationRepository implements NotificationRepository {
  private readonly outbox = new Map<string, DomainOutboxRecord>();
  private readonly outboxByIdem = new Map<string, string>();
  private readonly notifications = new Map<string, NotificationRecord>();
  private readonly notifByIdem = new Map<string, string>();

  public async createOutboxEvent(params: {
    readonly eventType: string;
    readonly correlationId: string | null;
    readonly idempotencyKey: string;
    readonly payload: Readonly<Record<string, unknown>>;
  }): Promise<{ readonly record: DomainOutboxRecord; readonly isDuplicate: boolean }> {
    const existingId = this.outboxByIdem.get(params.idempotencyKey);
    if (existingId) {
      const found = this.outbox.get(existingId);
      if (found) {
        return { record: found, isDuplicate: true };
      }
    }

    const nowIso = new Date().toISOString();
    const record: DomainOutboxRecord = {
      id: crypto.randomUUID(),
      eventType: params.eventType,
      correlationId: params.correlationId,
      idempotencyKey: params.idempotencyKey,
      payload: { ...params.payload },
      status: 'PENDING',
      attempts: 0,
      lastError: null,
      nextAttemptAt: nowIso,
      createdAt: nowIso,
      dispatchedAt: null,
    };
    this.outbox.set(record.id, record);
    this.outboxByIdem.set(record.idempotencyKey, record.id);
    return { record, isDuplicate: false };
  }

  public async listPendingOutboxEvents(
    limit: number,
    options?: { readonly includeFutureBackoff?: boolean },
  ): Promise<readonly DomainOutboxRecord[]> {
    const nowMs = Date.now();
    return Array.from(this.outbox.values())
      .filter((e) => {
        if (e.status === 'PENDING') {
          return true;
        }
        if (e.status === 'FAILED' && e.attempts < MAX_OUTBOX_ATTEMPTS) {
          if (options?.includeFutureBackoff) {
            return true;
          }
          return Date.parse(e.nextAttemptAt) <= nowMs;
        }
        return false;
      })
      .sort((a, b) => a.nextAttemptAt.localeCompare(b.nextAttemptAt))
      .slice(0, limit);
  }

  public async countPendingOutboxEvents(): Promise<number> {
    let count = 0;
    for (const item of this.outbox.values()) {
      if (
        item.status === 'PENDING' ||
        (item.status === 'FAILED' && item.attempts < MAX_OUTBOX_ATTEMPTS)
      ) {
        count += 1;
      }
    }
    return count;
  }

  public async markOutboxDispatched(outboxId: string): Promise<void> {
    const existing = this.outbox.get(outboxId);
    if (!existing) {
      return;
    }
    this.outbox.set(outboxId, {
      ...existing,
      status: 'DISPATCHED',
      attempts: existing.attempts + 1,
      dispatchedAt: new Date().toISOString(),
    });
  }

  public async markOutboxFailed(
    outboxId: string,
    errorMessage: string,
    nextAttemptAtIso?: string,
  ): Promise<DomainOutboxRecord | null> {
    const existing = this.outbox.get(outboxId);
    if (!existing) {
      return null;
    }
    const updated: DomainOutboxRecord = {
      ...existing,
      status: 'FAILED',
      attempts: existing.attempts + 1,
      lastError: errorMessage.slice(0, 500),
      nextAttemptAt: nextAttemptAtIso ?? new Date(Date.now() + 5_000).toISOString(),
    };
    this.outbox.set(outboxId, updated);
    return updated;
  }

  public async resetOutboxForRetry(outboxId: string): Promise<void> {
    const existing = this.outbox.get(outboxId);
    if (!existing) {
      return;
    }
    this.outbox.set(outboxId, {
      ...existing,
      status: 'PENDING',
      attempts: 0,
      lastError: null,
      nextAttemptAt: new Date().toISOString(),
    });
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
    const existingId = this.notifByIdem.get(params.idempotencyKey);
    if (existingId) {
      const found = this.notifications.get(existingId);
      if (found) {
        return { record: found, isDuplicate: true };
      }
    }

    const record: NotificationRecord = {
      id: crypto.randomUUID(),
      recipientUserId: params.recipientUserId,
      templateKey: params.templateKey,
      channel: params.channel,
      title: params.title,
      bodyText: params.bodyText,
      bodyHtml: params.bodyHtml,
      idempotencyKey: params.idempotencyKey,
      status: 'PENDING',
      providerMessageId: null,
      attempts: 0,
      lastError: null,
      readAt: null,
      createdAt: new Date().toISOString(),
      sentAt: null,
    };
    this.notifications.set(record.id, record);
    this.notifByIdem.set(record.idempotencyKey, record.id);
    return { record, isDuplicate: false };
  }

  public async findNotificationById(notificationId: string): Promise<NotificationRecord | null> {
    return this.notifications.get(notificationId) ?? null;
  }

  public async listUserNotifications(
    userId: string,
    limit: number,
  ): Promise<readonly NotificationRecord[]> {
    return Array.from(this.notifications.values())
      .filter((n) => n.recipientUserId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  }

  public async listRecentDeliveries(limit: number): Promise<readonly NotificationRecord[]> {
    return Array.from(this.notifications.values())
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  }

  public async updateDeliveryState(params: {
    readonly notificationId: string;
    readonly status: NotificationStatus;
    readonly providerMessageId?: string | null;
    readonly attempts: number;
    readonly lastError?: string | null;
    readonly sentAt?: string | null;
  }): Promise<NotificationRecord> {
    const existing = this.notifications.get(params.notificationId);
    if (!existing) {
      throw new NotFoundError('Notification', params.notificationId);
    }
    const updated: NotificationRecord = {
      ...existing,
      status: params.status,
      providerMessageId: params.providerMessageId ?? existing.providerMessageId,
      attempts: params.attempts,
      lastError: params.lastError ?? null,
      sentAt: params.sentAt ?? existing.sentAt,
    };
    this.notifications.set(updated.id, updated);
    return updated;
  }

  public async markNotificationRead(
    notificationId: string,
    userId: string,
  ): Promise<NotificationRecord> {
    const existing = this.notifications.get(notificationId);
    if (!existing || existing.recipientUserId !== userId) {
      throw new NotFoundError('Notification', notificationId);
    }
    const updated: NotificationRecord = {
      ...existing,
      readAt: existing.readAt ?? new Date().toISOString(),
    };
    this.notifications.set(updated.id, updated);
    return updated;
  }
}

export class InMemoryJobDeadLetterRepository implements JobDeadLetterRepository {
  private readonly records = new Map<string, DeadLetterJobRecord & { retriedAt: string | null }>();

  public async recordDeadLetter(params: {
    readonly queueName: QueueName;
    readonly idempotencyKey: string;
    readonly payload: unknown;
    readonly errorMessage: string;
    readonly attemptsMade: number;
  }): Promise<DeadLetterJobRecord> {
    const entry: DeadLetterJobRecord & { retriedAt: string | null } = {
      id: crypto.randomUUID(),
      queueName: params.queueName,
      idempotencyKey: params.idempotencyKey,
      payload: params.payload,
      errorMessage: params.errorMessage.slice(0, 1000),
      attemptsMade: Math.max(1, params.attemptsMade),
      failedAt: new Date().toISOString(),
      retriedAt: null,
    };
    this.records.set(entry.id, entry);
    return entry;
  }

  public async listDeadLetters(queueName?: QueueName): Promise<readonly DeadLetterJobRecord[]> {
    const pending = Array.from(this.records.values())
      .filter((item) => item.retriedAt === null && (!queueName || item.queueName === queueName))
      .sort((a, b) => b.failedAt.localeCompare(a.failedAt));
    return pending.map(({ retriedAt: _r, ...rest }) => rest);
  }

  public async countPendingDeadLetters(): Promise<number> {
    let count = 0;
    for (const item of this.records.values()) {
      if (item.retriedAt === null) {
        count += 1;
      }
    }
    return count;
  }

  public async consumeDeadLetterForRetry(
    deadLetterId: string,
  ): Promise<DeadLetterJobRecord | null> {
    const existing = this.records.get(deadLetterId);
    if (!existing || existing.retriedAt !== null) {
      return null;
    }
    existing.retriedAt = new Date().toISOString();
    const { retriedAt: _r, ...rest } = existing;
    return rest;
  }
}
