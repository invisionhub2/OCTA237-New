import type {
  DomainOutboxRecord,
  NotificationChannel,
  NotificationRecord,
  NotificationStatus,
  NotificationTemplateKey,
} from '../../domain/notifications/entities.ts';

export interface EmailDeliveryRequest {
  readonly toEmail: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly idempotencyKey: string;
  readonly correlationId?: string;
}

export interface EmailDeliveryResult {
  readonly providerKey: 'resend' | 'sandbox_log';
  readonly providerMessageId: string;
  readonly mode: 'live' | 'sandbox';
}

export interface NotificationProviderPort {
  readonly providerKey: 'resend' | 'sandbox_log';
  sendEmail(request: EmailDeliveryRequest): Promise<EmailDeliveryResult>;
}

export interface NotificationRepository {
  createOutboxEvent(params: {
    readonly eventType: string;
    readonly correlationId: string | null;
    readonly idempotencyKey: string;
    readonly payload: Readonly<Record<string, unknown>>;
  }): Promise<{ readonly record: DomainOutboxRecord; readonly isDuplicate: boolean }>;

  listPendingOutboxEvents(limit: number): Promise<readonly DomainOutboxRecord[]>;
  countPendingOutboxEvents(): Promise<number>;
  markOutboxDispatched(outboxId: string): Promise<void>;
  markOutboxFailed(outboxId: string, errorMessage: string): Promise<void>;

  createNotificationIfNew(params: {
    readonly recipientUserId: string;
    readonly templateKey: NotificationTemplateKey;
    readonly channel: NotificationChannel;
    readonly title: string;
    readonly bodyText: string;
    readonly bodyHtml: string | null;
    readonly idempotencyKey: string;
  }): Promise<{ readonly record: NotificationRecord; readonly isDuplicate: boolean }>;

  findNotificationById(notificationId: string): Promise<NotificationRecord | null>;
  listUserNotifications(userId: string, limit: number): Promise<readonly NotificationRecord[]>;
  listRecentDeliveries(limit: number): Promise<readonly NotificationRecord[]>;

  updateDeliveryState(params: {
    readonly notificationId: string;
    readonly status: NotificationStatus;
    readonly providerMessageId?: string | null;
    readonly attempts: number;
    readonly lastError?: string | null;
    readonly sentAt?: string | null;
  }): Promise<NotificationRecord>;

  markNotificationRead(notificationId: string, userId: string): Promise<NotificationRecord>;
}

export interface ErrorMonitorRecord {
  readonly id: string;
  readonly timestamp: string;
  readonly correlationId: string | null;
  readonly path: string | null;
  readonly code: string;
  readonly message: string;
}

export interface ErrorMonitorPort {
  captureException(params: {
    readonly error: unknown;
    readonly correlationId?: string | null;
    readonly path?: string | null;
    readonly code?: string;
  }): void;
  listRecentErrors(limit: number): readonly ErrorMonitorRecord[];
  getTotalCapturedCount(): number;
}
