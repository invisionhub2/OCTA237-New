import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AppError,
  AuthenticationError,
  AuthorizationError,
  ConfigurationError,
  ConflictError,
  ErrorCode,
  ExternalServiceError,
  InternalError,
  NotFoundError,
  RateLimitError,
  ValidationError,
  isAppError,
  normalizeError,
} from '../index.ts';

describe('AppError domain classification', () => {
  it('maps domain subclasses to expected error codes without HTTP transport properties', () => {
    const cases: Array<[AppError, ErrorCode, boolean]> = [
      [
        new ValidationError('Invalid subject code', { field: 'subject' }),
        ErrorCode.VALIDATION_ERROR,
        true,
      ],
      [new AuthenticationError(), ErrorCode.AUTHENTICATION_REQUIRED, true],
      [new AuthorizationError(), ErrorCode.FORBIDDEN, true],
      [new NotFoundError('ExamPaper', '2024-MTH'), ErrorCode.NOT_FOUND, true],
      [new ConflictError('Duplicate attempt'), ErrorCode.CONFLICT, true],
      [new RateLimitError(), ErrorCode.RATE_LIMIT_EXCEEDED, true],
      [
        new ExternalServiceError('Gemini', 'Upstream 503 with secret internal token'),
        ErrorCode.EXTERNAL_SERVICE_ERROR,
        true,
      ],
      [new ConfigurationError('Missing env var'), ErrorCode.CONFIGURATION_ERROR, false],
      [new InternalError('DB connection dropped'), ErrorCode.INTERNAL_ERROR, false],
    ];

    for (const [error, expectedCode, expectedOperational] of cases) {
      assert.equal(error instanceof Error, true);
      assert.equal(error instanceof AppError, true);
      assert.equal(isAppError(error), true);
      assert.equal(error.code, expectedCode);
      assert.equal(error.isOperational, expectedOperational);
      assert.equal('statusCode' in error, false);
    }
  });

  it('serializes safe operational payloads without stack traces or HTTP status codes', () => {
    const error = new ValidationError(
      'Score must be between 0 and 400',
      { field: 'score' },
      'req-123',
    );
    const payload = error.toSafePayload();

    assert.equal(payload.code, ErrorCode.VALIDATION_ERROR);
    assert.equal(payload.message, 'Score must be between 0 and 400');
    assert.equal(payload.correlationId, 'req-123');
    assert.deepEqual(payload.details, { field: 'score' });
    assert.equal('statusCode' in payload, false);
    assert.equal('stack' in payload, false);
  });

  it('prevents ExternalServiceError from leaking raw upstream provider messages', () => {
    const error = new ExternalServiceError(
      'ResendEmailAdapter',
      'HTTP 401: invalid bearer re_live_secret_12345',
      new Error('socket reset'),
      'corr-ext-1',
    );
    const payload = error.toSafePayload();

    assert.equal(error.service, 'ResendEmailAdapter');
    assert.equal(
      error.internalMessage,
      'ResendEmailAdapter: HTTP 401: invalid bearer re_live_secret_12345',
    );
    assert.equal(
      payload.message,
      "External service 'ResendEmailAdapter' is temporarily unavailable.",
    );
    assert.equal(payload.message.includes('re_live_secret_12345'), false);
    assert.deepEqual(payload.details, { service: 'ResendEmailAdapter' });
    assert.equal(payload.correlationId, 'corr-ext-1');
  });

  it('masks internal message and details for non-operational errors', () => {
    const error = new ConfigurationError('Secret token mismatch', { key: 'INTERNAL_SECRET' });
    const payload = error.toSafePayload();

    assert.equal(payload.code, ErrorCode.CONFIGURATION_ERROR);
    assert.equal(payload.message, 'An unexpected internal error occurred.');
    assert.equal(payload.details, undefined);
  });

  it('freezes error details to prevent accidental mutation', () => {
    const error = new ValidationError('Bad input', { field: 'email' });
    assert.equal(Object.isFrozen(error.details), true);
  });

  it('normalizes native Error and non-Error thrown values into AppError', () => {
    const existing = new NotFoundError('Topic', 'calculus');
    assert.equal(normalizeError(existing), existing);

    const native = new TypeError('Cannot read properties');
    const normalizedNative = normalizeError(native, 'corr-1');
    assert.equal(normalizedNative.code, ErrorCode.INTERNAL_ERROR);
    assert.equal(normalizedNative.isOperational, false);
    assert.equal(normalizedNative.cause, native);
    assert.equal(normalizedNative.correlationId, 'corr-1');

    const normalizedPrimitive = normalizeError('unexpected string throw', 'corr-2');
    assert.equal(normalizedPrimitive.code, ErrorCode.INTERNAL_ERROR);
    assert.equal(normalizedPrimitive.cause, 'unexpected string throw');
    assert.equal(normalizedPrimitive.correlationId, 'corr-2');
  });
});
