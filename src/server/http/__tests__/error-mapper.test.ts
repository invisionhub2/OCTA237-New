import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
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
} from '../../../domain/errors/index.ts';
import { mapErrorCodeToHttpStatus, serializeHttpError } from '../error-mapper.ts';

describe('HTTP transport error mapper', () => {
  it('maps every ErrorCode to its expected HTTP status code', () => {
    assert.equal(mapErrorCodeToHttpStatus(ErrorCode.VALIDATION_ERROR), 400);
    assert.equal(mapErrorCodeToHttpStatus(ErrorCode.AUTHENTICATION_REQUIRED), 401);
    assert.equal(mapErrorCodeToHttpStatus(ErrorCode.FORBIDDEN), 403);
    assert.equal(mapErrorCodeToHttpStatus(ErrorCode.NOT_FOUND), 404);
    assert.equal(mapErrorCodeToHttpStatus(ErrorCode.CONFLICT), 409);
    assert.equal(mapErrorCodeToHttpStatus(ErrorCode.RATE_LIMIT_EXCEEDED), 429);
    assert.equal(mapErrorCodeToHttpStatus(ErrorCode.EXTERNAL_SERVICE_ERROR), 502);
    assert.equal(mapErrorCodeToHttpStatus(ErrorCode.CONFIGURATION_ERROR), 500);
    assert.equal(mapErrorCodeToHttpStatus(ErrorCode.INTERNAL_ERROR), 500);
  });

  it('serializes domain errors to HTTP status and body without leaking upstream provider strings', () => {
    const ext = new ExternalServiceError(
      'cloudinary-rest-v1',
      'Signature mismatch for secret XYZ-987',
      undefined,
      'corr-http-1',
    );
    const serialized = serializeHttpError(ext);

    assert.equal(serialized.statusCode, 502);
    assert.equal(serialized.body.error.statusCode, 502);
    assert.equal(serialized.body.error.code, ErrorCode.EXTERNAL_SERVICE_ERROR);
    assert.equal(
      serialized.body.error.message,
      "External service 'cloudinary-rest-v1' is temporarily unavailable.",
    );
    assert.equal(serialized.body.error.message.includes('XYZ-987'), false);
    assert.equal(JSON.stringify(serialized.body).includes('XYZ-987'), false);
    assert.equal(serialized.body.error.correlationId, 'corr-http-1');
  });

  it('serializes domain subclasses consistently', () => {
    assert.equal(serializeHttpError(new ValidationError('Invalid')).statusCode, 400);
    assert.equal(serializeHttpError(new AuthenticationError()).statusCode, 401);
    assert.equal(serializeHttpError(new AuthorizationError()).statusCode, 403);
    assert.equal(serializeHttpError(new NotFoundError('Subject', 'MTH')).statusCode, 404);
    assert.equal(serializeHttpError(new ConflictError('Conflict')).statusCode, 409);
    assert.equal(serializeHttpError(new RateLimitError()).statusCode, 429);
    assert.equal(serializeHttpError(new ConfigurationError('Bad config')).statusCode, 500);
    assert.equal(serializeHttpError(new InternalError('Boom')).statusCode, 500);
  });
});
