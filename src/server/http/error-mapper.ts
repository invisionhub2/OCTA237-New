import type { SafeErrorPayload } from '../../domain/errors/app-error.ts';
import type { AppError } from '../../domain/errors/app-error.ts';
import { ErrorCode } from '../../domain/errors/error-codes.ts';

export interface HttpErrorPayload extends SafeErrorPayload {
  readonly statusCode: number;
}

export interface SerializedHttpError {
  readonly statusCode: number;
  readonly body: {
    readonly error: HttpErrorPayload;
  };
}

const ERROR_CODE_TO_HTTP_STATUS: Readonly<Record<ErrorCode, number>> = {
  [ErrorCode.VALIDATION_ERROR]: 400,
  [ErrorCode.AUTHENTICATION_REQUIRED]: 401,
  [ErrorCode.FORBIDDEN]: 403,
  [ErrorCode.NOT_FOUND]: 404,
  [ErrorCode.CONFLICT]: 409,
  [ErrorCode.RATE_LIMIT_EXCEEDED]: 429,
  [ErrorCode.EXTERNAL_SERVICE_ERROR]: 502,
  [ErrorCode.CONFIGURATION_ERROR]: 500,
  [ErrorCode.INTERNAL_ERROR]: 500,
};

/**
 * Maps domain/application ErrorCode classifications to HTTP transport status codes.
 * Lives strictly in the server delivery layer so domain and application remain transport-agnostic.
 */
export function mapErrorCodeToHttpStatus(code: ErrorCode): number {
  return ERROR_CODE_TO_HTTP_STATUS[code] ?? 500;
}

export function serializeHttpError(
  error: AppError,
  fallbackCorrelationId?: string,
): SerializedHttpError {
  const statusCode = mapErrorCodeToHttpStatus(error.code);
  const safePayload = error.toSafePayload(fallbackCorrelationId);
  return {
    statusCode,
    body: {
      error: {
        ...safePayload,
        statusCode,
      },
    },
  };
}
