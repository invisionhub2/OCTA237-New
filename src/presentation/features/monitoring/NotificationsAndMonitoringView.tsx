import { Activity, Bell, Check, RefreshCw, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { DeadLetterJobRecord } from '../../../application/ports/job-queue.port.ts';
import type { ErrorMonitorRecord } from '../../../application/ports/notifications.port.ts';
import { Permission } from '../../../domain/auth/rbac.ts';
import type { NotificationRecord } from '../../../domain/notifications/entities.ts';
import type { MetricsSnapshot } from '../../../infrastructure/monitoring/metrics-registry.ts';
import { ApiClientError, apiClient } from '../../../infrastructure/http/api-client.ts';
import { Button, EmptyState, InlineAlert, SkeletonRows } from '../../design-system/primitives.tsx';
import { useAuth } from '../auth/AuthContext.tsx';

type MonitoringTab = 'inbox' | 'telemetry';

interface MonitoringSnapshotState {
  readonly storageBackend: 'postgres' | 'memory';
  readonly queue: {
    readonly backend: 'bullmq' | 'in-process';
    readonly activeWorkers: number;
    readonly deadLetterCount: number;
  };
  readonly metrics: MetricsSnapshot;
  readonly recentErrors: readonly ErrorMonitorRecord[];
  readonly totalCapturedErrors: number;
  readonly pendingOutboxCount: number;
  readonly recentDeliveries: readonly NotificationRecord[];
  readonly notificationDeadLetters: readonly DeadLetterJobRecord[];
}

export default function NotificationsAndMonitoringView() {
  const { user, can, openAuthModal } = useAuth();
  const canReadInbox = can(Permission.NOTIFICATION_READ);
  const canReadTelemetry = can(Permission.MONITORING_READ);
  const canAdminMonitoring = can(Permission.MONITORING_ADMIN);

  const [tab, setTab] = useState<MonitoringTab>('inbox');
  const [notifications, setNotifications] = useState<readonly NotificationRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [telemetry, setTelemetry] = useState<MonitoringSnapshotState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const activeTab: MonitoringTab = tab === 'telemetry' && !canReadTelemetry ? 'inbox' : tab;

  const refreshData = useCallback(async () => {
    if (!canReadInbox) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [inboxData, telemetryData] = await Promise.all([
        apiClient.listNotifications(),
        canReadTelemetry ? apiClient.getMonitoringSnapshot() : Promise.resolve(null),
      ]);
      setNotifications(inboxData.items);
      setUnreadCount(inboxData.unreadCount);
      setTelemetry(telemetryData);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Unable to load notifications and telemetry.',
      );
    } finally {
      setLoading(false);
    }
  }, [canReadInbox, canReadTelemetry]);

  useEffect(() => {
    let active = true;
    const loadInitial = async () => {
      if (!canReadInbox) {
        if (active) {
          setLoading(false);
        }
        return;
      }
      try {
        const [inboxData, telemetryData] = await Promise.all([
          apiClient.listNotifications(),
          canReadTelemetry ? apiClient.getMonitoringSnapshot() : Promise.resolve(null),
        ]);
        if (!active) {
          return;
        }
        setNotifications(inboxData.items);
        setUnreadCount(inboxData.unreadCount);
        setTelemetry(telemetryData);
        setError(null);
      } catch (err) {
        if (!active) {
          return;
        }
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load notifications and telemetry.',
        );
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };
    void loadInitial();
    return () => {
      active = false;
    };
  }, [canReadInbox, canReadTelemetry]);

  const handleMarkRead = async (notificationId: string) => {
    setBusyAction(notificationId);
    setError(null);
    setNotice(null);
    try {
      const updated = await apiClient.markNotificationRead(notificationId);
      setNotifications((prev) => prev.map((item) => (item.id === notificationId ? updated : item)));
      setUnreadCount((prev) => Math.max(0, prev - 1));
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to mark notification read.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleFlushOutbox = async () => {
    setBusyAction('flush-outbox');
    setError(null);
    setNotice(null);
    try {
      const outcome = await apiClient.flushNotificationOutbox();
      setNotice(
        `Flushed ${outcome.processedCount} outbox event(s); ${outcome.pendingRemaining} remaining.`,
      );
      await refreshData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Outbox flush failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRetryDeadLetter = async (deadLetterId: string) => {
    setBusyAction(`dlq-${deadLetterId}`);
    setError(null);
    setNotice(null);
    try {
      const outcome = await apiClient.retryNotificationDeadLetter(deadLetterId);
      setNotice(
        outcome.requeued
          ? 'Dead-letter notification re-queued for asynchronous delivery.'
          : 'Dead-letter item was already processed.',
      );
      await refreshData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to requeue dead-letter job.');
    } finally {
      setBusyAction(null);
    }
  };

  if (!canReadInbox) {
    return (
      <EmptyState
        title="Sign in to view notifications"
        description="Exam grading summaries, subscription receipts, and curriculum publish alerts appear here."
        action={user === null ? <Button onClick={openAuthModal}>Sign in</Button> : undefined}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">
            Notifications &amp; Monitoring
          </h1>
          <p className="mt-1 text-sm text-muted">
            Event-driven delivery inbox, outbox backlog, queue health, and HTTP latency telemetry.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-[var(--radius-control)] border border-rule bg-surface p-0.5">
            <button
              type="button"
              onClick={() => setTab('inbox')}
              className={`inline-flex items-center gap-1.5 rounded-[var(--radius-control)] px-3 py-1.5 text-xs font-medium transition-colors ${
                activeTab === 'inbox'
                  ? 'bg-accent-tint text-accent'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
              Inbox ({unreadCount} unread)
            </button>
            {canReadTelemetry ? (
              <button
                type="button"
                onClick={() => setTab('telemetry')}
                className={`inline-flex items-center gap-1.5 rounded-[var(--radius-control)] px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeTab === 'telemetry'
                    ? 'bg-accent-tint text-accent'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                System Telemetry
              </button>
            ) : null}
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => void refreshData()}
            disabled={loading}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </Button>
        </div>
      </div>

      {error ? <InlineAlert tone="error" message={error} /> : null}
      {notice ? <InlineAlert tone="success" message={notice} /> : null}

      {loading ? (
        <SkeletonRows rows={5} columns={4} />
      ) : activeTab === 'inbox' ? (
        notifications.length === 0 ? (
          <EmptyState
            title="No notifications yet"
            description="Completed CBT mock exams, subscription activations, and newly published syllabus versions generate event-driven alerts automatically."
          />
        ) : (
          <div className="overflow-hidden rounded-[var(--radius-surface)] border border-rule bg-surface">
            <div className="divide-y divide-rule">
              {notifications.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                      <span className="font-mono uppercase">{item.channel}</span>
                      <span aria-hidden="true">·</span>
                      <span>Status: {item.status}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {new Date(item.createdAt).toLocaleString()}
                      </span>
                      {item.readAt === null ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-accent">Unread</span>
                        </>
                      ) : null}
                    </div>
                    <h2 className="text-sm font-semibold text-ink">{item.title}</h2>
                    <p className="text-sm text-ink-secondary">{item.bodyText}</p>
                  </div>

                  {item.readAt === null ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busyAction === item.id}
                      onClick={() => void handleMarkRead(item.id)}
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      {busyAction === item.id ? 'Saving...' : 'Mark read'}
                    </Button>
                  ) : (
                    <span className="text-xs text-muted whitespace-nowrap">Read</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )
      ) : telemetry ? (
        <div className="space-y-6">
          {/* Primary Telemetry Figures */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-[var(--radius-surface)] border border-rule bg-surface p-5">
              <p className="text-xs font-medium text-muted">HTTP Requests &amp; Errors</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-ink">
                {telemetry.metrics.totalRequests.toLocaleString()}
              </p>
              <p className="mt-1 text-xs text-ink-secondary tabular-nums">
                4xx: {telemetry.metrics.totalErrors4xx} · 5xx: {telemetry.metrics.totalErrors5xx} ·
                Exceptions: {telemetry.totalCapturedErrors}
              </p>
            </div>

            <div className="rounded-[var(--radius-surface)] border border-rule bg-surface p-5">
              <p className="text-xs font-medium text-muted">Latency (p50 / p95)</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-ink">
                {telemetry.metrics.p50LatencyMs} ms
              </p>
              <p className="mt-1 text-xs text-ink-secondary tabular-nums">
                p95: {telemetry.metrics.p95LatencyMs} ms · Uptime: {telemetry.metrics.uptimeSeconds}
                s
              </p>
            </div>

            <div className="rounded-[var(--radius-surface)] border border-rule bg-surface p-5">
              <p className="text-xs font-medium text-muted">Outbox &amp; Deliveries</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-ink">
                {telemetry.metrics.notificationsSent} sent
              </p>
              <p className="mt-1 text-xs text-ink-secondary tabular-nums">
                Pending outbox: {telemetry.pendingOutboxCount} · Failed:{' '}
                {telemetry.metrics.notificationsFailed}
              </p>
            </div>

            <div className="rounded-[var(--radius-surface)] border border-rule bg-surface p-5">
              <p className="text-xs font-medium text-muted">Worker &amp; Persistence</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-ink">
                {telemetry.queue.backend}
              </p>
              <p className="mt-1 text-xs text-ink-secondary tabular-nums">
                DB: {telemetry.storageBackend} · Workers: {telemetry.queue.activeWorkers} · DLQ:{' '}
                {telemetry.notificationDeadLetters.length}
              </p>
            </div>
          </div>

          {canAdminMonitoring ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-surface)] border border-rule bg-surface px-5 py-4">
              <div>
                <h2 className="text-sm font-semibold text-ink">Transactional Outbox Sweeper</h2>
                <p className="text-xs text-muted">
                  Replays any pending outbox events into the asynchronous notification queue.
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={busyAction === 'flush-outbox'}
                onClick={() => void handleFlushOutbox()}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                {busyAction === 'flush-outbox' ? 'Flushing...' : 'Flush pending outbox'}
              </Button>
            </div>
          ) : null}

          {/* Dead-Letter Queue */}
          <div className="overflow-x-auto rounded-[var(--radius-surface)] border border-rule bg-surface">
            <div className="border-b border-rule px-5 py-3.5">
              <h2 className="text-sm font-semibold text-ink">
                Dead-Letter Notification Jobs ({telemetry.notificationDeadLetters.length})
              </h2>
            </div>
            {telemetry.notificationDeadLetters.length === 0 ? (
              <p className="px-5 py-6 text-sm text-muted">
                No dead-lettered notification deliveries.
              </p>
            ) : (
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-rule bg-surface-subtle/60 text-xs font-medium text-muted">
                    <th className="px-5 py-3 font-medium">Failed At</th>
                    <th className="px-5 py-3 font-medium">Attempts</th>
                    <th className="px-5 py-3 font-medium">Error</th>
                    <th className="px-5 py-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rule">
                  {telemetry.notificationDeadLetters.map((dlq) => (
                    <tr key={dlq.id}>
                      <td className="px-5 py-3 font-mono text-xs tabular-nums text-muted whitespace-nowrap">
                        {new Date(dlq.failedAt).toLocaleString()}
                      </td>
                      <td className="px-5 py-3 font-mono text-xs tabular-nums text-ink">
                        {dlq.attemptsMade}
                      </td>
                      <td className="px-5 py-3 text-xs text-state-danger">{dlq.errorMessage}</td>
                      <td className="px-5 py-3 text-right">
                        {canAdminMonitoring ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={busyAction === `dlq-${dlq.id}`}
                            onClick={() => void handleRetryDeadLetter(dlq.id)}
                          >
                            Retry
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Recent Delivery Ledger */}
          <div className="overflow-x-auto rounded-[var(--radius-surface)] border border-rule bg-surface">
            <div className="border-b border-rule px-5 py-3.5">
              <h2 className="text-sm font-semibold text-ink">
                Recent Notification Deliveries ({telemetry.recentDeliveries.length})
              </h2>
            </div>
            {telemetry.recentDeliveries.length === 0 ? (
              <p className="px-5 py-6 text-sm text-muted">
                No notification deliveries recorded in this runtime window.
              </p>
            ) : (
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-rule bg-surface-subtle/60 text-xs font-medium text-muted">
                    <th className="px-5 py-3 font-medium">Template</th>
                    <th className="px-5 py-3 font-medium">Channel</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                    <th className="px-5 py-3 font-medium">Attempts</th>
                    <th className="px-5 py-3 font-medium">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rule">
                  {telemetry.recentDeliveries.map((item) => (
                    <tr key={item.id}>
                      <td className="px-5 py-3 font-mono text-xs text-ink">{item.templateKey}</td>
                      <td className="px-5 py-3 text-xs text-ink-secondary">{item.channel}</td>
                      <td className="px-5 py-3 font-mono text-xs text-ink">{item.status}</td>
                      <td className="px-5 py-3 font-mono text-xs tabular-nums text-muted">
                        {item.attempts}
                      </td>
                      <td className="px-5 py-3 font-mono text-xs tabular-nums text-muted whitespace-nowrap">
                        {new Date(item.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Recent Errors */}
          <div className="overflow-x-auto rounded-[var(--radius-surface)] border border-rule bg-surface">
            <div className="border-b border-rule px-5 py-3.5">
              <h2 className="text-sm font-semibold text-ink">
                Captured Exception Monitor ({telemetry.recentErrors.length})
              </h2>
            </div>
            {telemetry.recentErrors.length === 0 ? (
              <p className="px-5 py-6 text-sm text-muted">No exceptions captured.</p>
            ) : (
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-rule bg-surface-subtle/60 text-xs font-medium text-muted">
                    <th className="px-5 py-3 font-medium">Timestamp</th>
                    <th className="px-5 py-3 font-medium">Code</th>
                    <th className="px-5 py-3 font-medium">Path</th>
                    <th className="px-5 py-3 font-medium">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rule">
                  {telemetry.recentErrors.map((err) => (
                    <tr key={err.id}>
                      <td className="px-5 py-3 font-mono text-xs tabular-nums text-muted whitespace-nowrap">
                        {new Date(err.timestamp).toLocaleString()}
                      </td>
                      <td className="px-5 py-3 font-mono text-xs text-state-danger">{err.code}</td>
                      <td className="px-5 py-3 font-mono text-xs text-ink-secondary">
                        {err.path ?? '-'}
                      </td>
                      <td className="px-5 py-3 text-xs text-ink">{err.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
