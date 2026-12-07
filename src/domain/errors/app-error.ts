import { ErrorCode } from './error-codes.ts';

/**
 * RFC 7807-inspired safe error payload for API responses and user-facing boundaries.
 * Intentionally excludes stack traces and internal implementation details.
 */
export interface ErrorPayload {
  readonly code: ErrorCode;
  readonly message: string;
  readonly statusCode: number;
  readonly correlationId?: string;
  readonly details?: Readonly<Record<string, unknown>>;
  readonly timestamp: string;
}

export interface AppErrorOptions {
  readonly code: ErrorCode;
  readonly message: string;
  readonly statusCode: number;
  readonly isOperational?: boolean;
  readonly correlationId?: string;
  readonly details?: Readonly<Record<string, unknown>>;
  readonly cause?: unknown;
}

/**
 * Base application error providing structured metadata, HTTP status mapping,
 * and safe serialization across architectural boundaries.
 */
export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;
  public readonly isOperational: boolean;
  public readonly correlationId?: string;
  public readonly details?: Readonly<Record<string, unknown>>;
  public readonly timestamp: string;

  constructor(options: AppErrorOptions) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.code = options.code;
    this.statusCode = options.statusCode;
    this.isOperational = options.isOperational ?? true;
    this.correlationId = options.correlationId;
    this.details = options.details ? Object.freeze({ ...options.details }) : undefined;
    this.timestamp = new Date().toISOString();
    Object.setPrototypeOf(this, new.target.prototype);
  }

  public toPayload(): ErrorPayload {
    const payload: ErrorPayload = {
      code: this.code,
      message: this.isOperational ? this.message : 'An unexpected internal error occurred.',
      statusCode: this.statusCode,
      timestamp: this.timestamp,
      ...(this.correlationId !== undefined ? { correlationId: this.correlationId } : {}),
      ...(this.isOperational && this.details !== undefined ? { details: this.details } : {}),
    };
    return payload;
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
      statusCode: 400,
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
      statusCode: 404,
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
      statusCode: 401,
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
      statusCode: 403,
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
      statusCode: 409,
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
      statusCode: 429,
      isOperational: true,
      correlationId,
    });
  }
}

export class ExternalServiceError extends AppError {
  constructor(service: string, message: string, cause?: unknown, correlationId?: string) {
    super({
      code: ErrorCode.EXTERNAL_SERVICE_ERROR,
      message: `${service}: ${message}`,
      statusCode: 502,
      isOperational: true,
      details: { service },
      cause,
      correlationId,
    });
  }
}

export class ConfigurationError extends AppError {
  constructor(message: string, details?: Readonly<Record<string, unknown>>) {
    super({
      code: ErrorCode.CONFIGURATION_ERROR,
      message,
      statusCode: 500,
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
      statusCode: 500,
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
