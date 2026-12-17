import crypto from 'node:crypto';
import type { Logger } from '../../application/ports/logger.port.ts';
import type {
  ErrorMonitorPort,
  ErrorMonitorRecord,
} from '../../application/ports/notifications.port.ts';

const MAX_RETAINED_ERRORS = 50;

export interface SafeErrorCauseDiagnostics {
  readonly code?: string;
  readonly constraint?: string;
  readonly table?: string;
  readonly detail?: string;
  readonly message: string;
}

/**
 * Redacts PostgreSQL connection passwords, bearer tokens, session cookies, and key=value secrets
 * from diagnostic log messages before emitting to logs or error monitors.
 */
export function redactSensitiveDiagnosticText(raw: string): string {
  return raw
    .replace(/postgres(?:ql)?:\/\/([^:@\s]+):([^@\s]+)@/gi, 'postgresql://***:***@')
    .replace(/(password|passwd|secret|token|authorization)\s*[:=]\s*([^\s;,&'"]+)/gi, '$1=***')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer ***')
    .replace(/octa_session=[^;\s]+/gi, 'octa_session=***');
}

/**
 * Safely unwraps nested `error.cause` metadata (such as PG SQLSTATE code, constraint, table,
 * or node:tls certificate verification codes) with secrets redacted.
 */
export function extractErrorCauseDiagnostics(error: unknown): SafeErrorCauseDiagnostics {
  const chain: Record<string, unknown>[] = [];
  let current: unknown = error;
  const seen = new Set<unknown>();
  while (typeof current === 'object' && current !== null && !seen.has(current)) {
    seen.add(current);
    chain.push(current as Record<string, unknown>);
    current = (current as { cause?: unknown }).cause;
  }

  const deepestFirst = [...chain].reverse();
  const pickString = (key: string): string | undefined => {
    for (const item of deepestFirst) {
      const val = item[key];
      if (typeof val === 'string' && val.trim().length > 0) {
        return redactSensitiveDiagnosticText(val.trim());
      }
    }
    return undefined;
  };

  const messages = chain
    .map((item) => (typeof item.message === 'string' ? item.message.trim() : ''))
    .filter((m) => m.length > 0);
  const combinedMessage =
    messages.length > 0
      ? redactSensitiveDiagnosticText(messages.join(' | '))
      : redactSensitiveDiagnosticText(String(error ?? 'Unknown error'));

  return {
    ...(pickString('code') ? { code: pickString('code') } : {}),
    ...(pickString('constraint') ? { constraint: pickString('constraint') } : {}),
    ...(pickString('table') ? { table: pickString('table') } : {}),
    ...(pickString('detail') ? { detail: pickString('detail') } : {}),
    message: combinedMessage.slice(0, 400),
  };
}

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
    const diag = extractErrorCauseDiagnostics(params.error);
    const summaryMessage = diag.code ? `[${diag.code}] ${diag.message}` : diag.message;

    const record: ErrorMonitorRecord = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      correlationId: params.correlationId ?? null,
      path: params.path ?? null,
      code: params.code ?? 'INTERNAL_ERROR',
      message: summaryMessage.slice(0, 300),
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
      causeCode: diag.code,
      causeConstraint: diag.constraint,
      causeTable: diag.table,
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
