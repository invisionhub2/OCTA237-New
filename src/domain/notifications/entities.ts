export type NotificationChannel = 'in_app' | 'email';

export type NotificationStatus = 'PENDING' | 'SENT' | 'FAILED' | 'DEAD_LETTERED';

export type OutboxEventStatus = 'PENDING' | 'DISPATCHED' | 'FAILED';

export const MAX_OUTBOX_ATTEMPTS = 5;

export type NotificationTemplateKey =
  | 'exam_graded_summary'
  | 'subscription_activated_receipt'
  | 'syllabus_published_notice'
  | 'welcome_registered';

export interface NotificationRecord {
  readonly id: string;
  readonly recipientUserId: string;
  readonly templateKey: NotificationTemplateKey;
  readonly channel: NotificationChannel;
  readonly title: string;
  readonly bodyText: string;
  readonly bodyHtml: string | null;
  readonly idempotencyKey: string;
  readonly status: NotificationStatus;
  readonly providerMessageId: string | null;
  readonly attempts: number;
  readonly lastError: string | null;
  readonly readAt: string | null;
  readonly createdAt: string;
  readonly sentAt: string | null;
}

export interface DomainOutboxRecord {
  readonly id: string;
  readonly eventType: string;
  readonly correlationId: string | null;
  readonly idempotencyKey: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly status: OutboxEventStatus;
  readonly attempts: number;
  readonly lastError: string | null;
  readonly nextAttemptAt: string;
  readonly createdAt: string;
  readonly dispatchedAt: string | null;
}
