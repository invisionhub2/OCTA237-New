import crypto from 'node:crypto';
import type { NotificationRepository } from '../../../application/ports/notifications.port.ts';
import { NotFoundError } from '../../../domain/errors/app-error.ts';
import type {
  DomainOutboxRecord,
  NotificationChannel,
  NotificationRecord,
  NotificationStatus,
  NotificationTemplateKey,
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

    const record: DomainOutboxRecord = {
      id: crypto.randomUUID(),
      eventType: params.eventType,
      correlationId: params.correlationId,
      idempotencyKey: params.idempotencyKey,
      payload: { ...params.payload },
      status: 'PENDING',
      attempts: 0,
      lastError: null,
      createdAt: new Date().toISOString(),
      dispatchedAt: null,
    };
    this.outbox.set(record.id, record);
    this.outboxByIdem.set(record.idempotencyKey, record.id);
    return { record, isDuplicate: false };
  }

  public async listPendingOutboxEvents(limit: number): Promise<readonly DomainOutboxRecord[]> {
    return Array.from(this.outbox.values())
      .filter((e) => e.status === 'PENDING')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .slice(0, limit);
  }

  public async countPendingOutboxEvents(): Promise<number> {
    let count = 0;
    for (const item of this.outbox.values()) {
      if (item.status === 'PENDING') {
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

  public async markOutboxFailed(outboxId: string, errorMessage: string): Promise<void> {
    const existing = this.outbox.get(outboxId);
    if (!existing) {
      return;
    }
    this.outbox.set(outboxId, {
      ...existing,
      status: 'FAILED',
      attempts: existing.attempts + 1,
      lastError: errorMessage.slice(0, 500),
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
