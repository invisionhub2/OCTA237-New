import { LogLevel, type LogContext, type Logger } from '../../application/ports/logger.port.ts';

const LEVEL_PRIORITY: Readonly<Record<LogLevel, number>> = {
  [LogLevel.DEBUG]: 10,
  [LogLevel.INFO]: 20,
  [LogLevel.WARN]: 30,
  [LogLevel.ERROR]: 40,
};

const SENSITIVE_KEY_PATTERN =
  /pass(word|phrase)?|secret|token|api[-_]?key|authorization|cookie|credential/i;

/**
 * Redacts sensitive keys recursively before emitting structured log entries.
 */
export function redactContext(value: unknown, seen: WeakSet<object> = new WeakSet()): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }

  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => redactContext(item, seen));
    }

    const redacted: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        redacted[key] = '[REDACTED]';
      } else {
        redacted[key] = redactContext(entry, seen);
      }
    }
    return redacted;
  } finally {
    seen.delete(value);
  }
}

export class ConsoleLogger implements Logger {
  private readonly minLevel: LogLevel;
  private readonly defaultContext: LogContext;

  constructor(minLevel: LogLevel = LogLevel.INFO, defaultContext: LogContext = {}) {
    this.minLevel = minLevel;
    this.defaultContext = Object.freeze({ ...defaultContext });
  }

  public debug(message: string, context?: LogContext): void {
    this.emit(LogLevel.DEBUG, message, context);
  }

  public info(message: string, context?: LogContext): void {
    this.emit(LogLevel.INFO, message, context);
  }

  public warn(message: string, context?: LogContext): void {
    this.emit(LogLevel.WARN, message, context);
  }

  public error(message: string, context?: LogContext): void {
    this.emit(LogLevel.ERROR, message, context);
  }

  public child(defaultContext: LogContext): Logger {
    return new ConsoleLogger(this.minLevel, {
      ...this.defaultContext,
      ...defaultContext,
    });
  }

  private emit(level: LogLevel, message: string, context?: LogContext): void {
    if (LEVEL_PRIORITY[level] < LEVEL_PRIORITY[this.minLevel]) {
      return;
    }

    const mergedContext =
      context !== undefined ? { ...this.defaultContext, ...context } : this.defaultContext;
    const safeContext =
      Object.keys(mergedContext).length > 0 ? redactContext(mergedContext) : undefined;

    const record = {
      timestamp: new Date().toISOString(),
      level,
      message,
      ...(safeContext !== undefined ? { context: safeContext } : {}),
    };

    if (level === LogLevel.ERROR) {
      console.error(JSON.stringify(record));
      return;
    }

    if (level === LogLevel.WARN) {
      console.warn(JSON.stringify(record));
      return;
    }

    // eslint-disable-next-line no-console -- Structured info/debug output isolated inside ConsoleLogger adapter
    console.info(JSON.stringify(record));
  }
}
