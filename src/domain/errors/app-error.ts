import { ErrorCode } from './error-codes.ts';

/**
 * Safe error representation for application boundaries and UI surfaces.
 * Intentionally excludes HTTP status codes, stack traces, and raw internal diagnostics.
 */
export interface SafeErrorPayload {
  readonly code: ErrorCode;
  readonly message: string;
  readonly correlationId?: string;
  readonly details?: Readonly<Record<string, unknown>>;
  readonly timestamp: string;
}

export interface AppErrorOptions {
  readonly code: ErrorCode;
  readonly message: string;
  readonly internalMessage?: string;
  readonly isOperational?: boolean;
  readonly correlationId?: string;
  readonly details?: Readonly<Record<string, unknown>>;
  readonly cause?: unknown;
}

/**
 * Base domain/application error providing structured classification and safe
 * boundary serialization without coupling inner layers to HTTP transport semantics.
 */
export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly isOperational: boolean;
  public readonly internalMessage?: string;
  public readonly correlationId?: string;
  public readonly details?: Readonly<Record<string, unknown>>;
  public readonly timestamp: string;

  constructor(options: AppErrorOptions) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.code = options.code;
    this.isOperational = options.isOperational ?? true;
    this.internalMessage = options.internalMessage;
    this.correlationId = options.correlationId;
    this.details = options.details ? Object.freeze({ ...options.details }) : undefined;
    this.timestamp = new Date().toISOString();
    Object.setPrototypeOf(this, new.target.prototype);
  }

  public toSafePayload(fallbackCorrelationId?: string): SafeErrorPayload {
    const resolvedCorrelationId = this.correlationId ?? fallbackCorrelationId;
    return {
      code: this.code,
      message: this.isOperational ? this.message : 'An unexpected internal error occurred.',
      timestamp: this.timestamp,
      ...(resolvedCorrelationId !== undefined ? { correlationId: resolvedCorrelationId } : {}),
      ...(this.isOperational && this.details !== undefined ? { details: this.details } : {}),
    };
  }
}

export class ValidationError extends AppError {
  constructor(
    message: string,
    details?: Readonly<Record<string, unknown>>,
    correlationId?: string,
  ) {
    super({
      code: ErrorCode.VALIDATION_ERROR,
      message,
      isOperational: true,
      details,
      correlationId,
    });
  }
}

export class NotFoundError extends AppError {
  constructor(resource: string, identifier?: string, correlationId?: string) {
    const message = identifier
      ? `${resource} '${identifier}' was not found.`
      : `${resource} was not found.`;
    super({
      code: ErrorCode.NOT_FOUND,
      message,
      isOperational: true,
      details: identifier ? { resource, identifier } : { resource },
      correlationId,
    });
  }
}

export class AuthenticationError extends AppError {
  constructor(message = 'Authentication is required.', correlationId?: string) {
    super({
      code: ErrorCode.AUTHENTICATION_REQUIRED,
      message,
      isOperational: true,
      correlationId,
    });
  }
}

export class AuthorizationError extends AppError {
  constructor(
    message = 'You do not have permission to perform this action.',
    correlationId?: string,
  ) {
    super({
      code: ErrorCode.FORBIDDEN,
      message,
      isOperational: true,
      correlationId,
    });
  }
}

export class ConflictError extends AppError {
  constructor(
    message: string,
    details?: Readonly<Record<string, unknown>>,
    correlationId?: string,
  ) {
    super({
      code: ErrorCode.CONFLICT,
      message,
      isOperational: true,
      details,
      correlationId,
    });
  }
}

export class RateLimitError extends AppError {
  constructor(message = 'Too many requests. Please try again later.', correlationId?: string) {
    super({
      code: ErrorCode.RATE_LIMIT_EXCEEDED,
      message,
      isOperational: true,
      correlationId,
    });
  }
}

/**
 * Upstream provider failure.
 * Keeps client-facing message generic and safe while retaining provider diagnostics in internalMessage.
 */
export class ExternalServiceError extends AppError {
  public readonly service: string;

  constructor(service: string, internalDetail?: string, cause?: unknown, correlationId?: string) {
    const normalizedService = service.trim() || 'external-provider';
    const internalSummary = internalDetail?.trim()
      ? `${normalizedService}: ${internalDetail.trim()}`
      : `${normalizedService}: upstream failure`;

    super({
      code: ErrorCode.EXTERNAL_SERVICE_ERROR,
      message: `External service '${normalizedService}' is temporarily unavailable.`,
      internalMessage: internalSummary,
      isOperational: true,
      details: { service: normalizedService },
      cause,
      correlationId,
    });
    this.service = normalizedService;
  }
}

export class ConfigurationError extends AppError {
  constructor(message: string, details?: Readonly<Record<string, unknown>>) {
    super({
      code: ErrorCode.CONFIGURATION_ERROR,
      message,
      internalMessage: message,
      isOperational: false,
      details,
    });
  }
}

export class InternalError extends AppError {
  constructor(
    message = 'An unexpected internal error occurred.',
    cause?: unknown,
    correlationId?: string,
  ) {
    super({
      code: ErrorCode.INTERNAL_ERROR,
      message,
      internalMessage: message,
      isOperational: false,
      cause,
      correlationId,
    });
  }
}

/**
 * Type guard verifying whether an unknown thrown value is an AppError instance.
 */
export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}

/**
 * Normalizes any thrown value into a structured AppError without losing the original cause.
 */
export function normalizeError(error: unknown, correlationId?: string): AppError {
  if (isAppError(error)) {
    return error;
  }

  if (error instanceof Error) {
    return new InternalError(error.message, error, correlationId);
  }

  return new InternalError('An unknown error occurred.', error, correlationId);
}
