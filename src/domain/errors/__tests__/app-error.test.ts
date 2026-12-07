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

describe('AppError hierarchy', () => {
  it('maps domain subclasses to expected status codes and error codes', () => {
    const cases: Array<[AppError, ErrorCode, number, boolean]> = [
      [
        new ValidationError('Invalid subject code', { field: 'subject' }),
        ErrorCode.VALIDATION_ERROR,
        400,
        true,
      ],
      [new AuthenticationError(), ErrorCode.AUTHENTICATION_REQUIRED, 401, true],
      [new AuthorizationError(), ErrorCode.FORBIDDEN, 403, true],
      [new NotFoundError('ExamPaper', '2024-MTH'), ErrorCode.NOT_FOUND, 404, true],
      [new ConflictError('Duplicate attempt'), ErrorCode.CONFLICT, 409, true],
      [new RateLimitError(), ErrorCode.RATE_LIMIT_EXCEEDED, 429, true],
      [
        new ExternalServiceError('Gemini', 'Timed out'),
        ErrorCode.EXTERNAL_SERVICE_ERROR,
        502,
        true,
      ],
      [new ConfigurationError('Missing env var'), ErrorCode.CONFIGURATION_ERROR, 500, false],
      [new InternalError('DB connection dropped'), ErrorCode.INTERNAL_ERROR, 500, false],
    ];

    for (const [error, expectedCode, expectedStatus, expectedOperational] of cases) {
      assert.equal(error instanceof Error, true);
      assert.equal(error instanceof AppError, true);
      assert.equal(isAppError(error), true);
      assert.equal(error.code, expectedCode);
      assert.equal(error.statusCode, expectedStatus);
      assert.equal(error.isOperational, expectedOperational);
    }
  });

  it('serializes operational errors with details and excludes stack traces', () => {
    const error = new ValidationError(
      'Score must be between 0 and 400',
      { field: 'score' },
      'req-123',
    );
    const payload = error.toPayload();

    assert.equal(payload.code, ErrorCode.VALIDATION_ERROR);
    assert.equal(payload.message, 'Score must be between 0 and 400');
    assert.equal(payload.statusCode, 400);
    assert.equal(payload.correlationId, 'req-123');
    assert.deepEqual(payload.details, { field: 'score' });
    assert.equal('stack' in payload, false);
  });

  it('masks internal message and details for non-operational errors', () => {
    const error = new ConfigurationError('Secret token mismatch', { key: 'INTERNAL_SECRET' });
    const payload = error.toPayload();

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
