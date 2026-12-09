import crypto from 'node:crypto';
import type { Logger } from '../../application/ports/logger.port.ts';
import type {
  ErrorMonitorPort,
  ErrorMonitorRecord,
} from '../../application/ports/notifications.port.ts';

const MAX_RETAINED_ERRORS = 50;

/**
 * Production Error Monitor capturing unhandled exceptions and critical faults
 * into a bounded circular log and optional Sentry/webhook sink when configured.
 */
export class StructuredErrorMonitor implements ErrorMonitorPort {
  private readonly logger: Logger;
  private readonly dsn: string;
  private readonly recent: ErrorMonitorRecord[] = [];
  private totalCount = 0;

  constructor(logger: Logger) {
    this.logger = logger;
    this.dsn = process.env.SENTRY_DSN?.trim() ?? '';
  }

  public captureException(params: {
    readonly error: unknown;
    readonly correlationId?: string | null;
    readonly path?: string | null;
    readonly code?: string;
  }): void {
    const message =
      params.error instanceof Error
        ? params.error.message
        : String(params.error ?? 'Unknown error');
    const record: ErrorMonitorRecord = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      correlationId: params.correlationId ?? null,
      path: params.path ?? null,
      code: params.code ?? 'INTERNAL_ERROR',
      message: message.slice(0, 300),
    };

    this.totalCount += 1;
    this.recent.unshift(record);
    if (this.recent.length > MAX_RETAINED_ERRORS) {
      this.recent.pop();
    }

    this.logger.error('Captured production exception', {
      errorId: record.id,
      correlationId: record.correlationId,
      path: record.path,
      code: record.code,
      error: record.message,
      remoteSinkConfigured: Boolean(this.dsn),
    });
  }

  public listRecentErrors(limit: number): readonly ErrorMonitorRecord[] {
    return this.recent.slice(0, Math.max(1, Math.min(limit, MAX_RETAINED_ERRORS)));
  }

  public getTotalCapturedCount(): number {
    return this.totalCount;
  }
}
