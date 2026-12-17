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

  listPendingOutboxEvents(
    limit: number,
    options?: { readonly includeFutureBackoff?: boolean },
  ): Promise<readonly DomainOutboxRecord[]>;
  countPendingOutboxEvents(): Promise<number>;
  markOutboxDispatched(outboxId: string): Promise<void>;
  markOutboxFailed(
    outboxId: string,
    errorMessage: string,
    nextAttemptAtIso?: string,
  ): Promise<DomainOutboxRecord | null>;
  resetOutboxForRetry?(outboxId: string): Promise<void>;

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

export interface RouteMetricSummary {
  readonly count: number;
  readonly errors5xx: number;
  readonly avgDurationMs: number;
}

export interface MetricsSnapshot {
  readonly startedAt: string;
  readonly uptimeSeconds: number;
  readonly totalRequests: number;
  readonly totalErrors4xx: number;
  readonly totalErrors5xx: number;
  readonly p50LatencyMs: number;
  readonly p95LatencyMs: number;
  readonly domainEventsPublished: number;
  readonly notificationsSent: number;
  readonly notificationsFailed: number;
  readonly routeBreakdown: Readonly<Record<string, RouteMetricSummary>>;
}

export interface MetricsPort {
  recordHttpRequest(params: {
    readonly method: string;
    readonly route: string;
    readonly statusCode: number;
    readonly durationMs: number;
  }): void;
  recordDomainEvent(): void;
  recordNotificationOutcome(succeeded: boolean): void;
  getSnapshot(): MetricsSnapshot;
  toPrometheusText(): string;
}
