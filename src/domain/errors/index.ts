export { ErrorCode } from './error-codes.ts';
export {
  AppError,
  AuthenticationError,
  AuthorizationError,
  ConfigurationError,
  ConflictError,
  ExternalServiceError,
  InternalError,
  NotFoundError,
  RateLimitError,
  ValidationError,
  isAppError,
  normalizeError,
  type AppErrorOptions,
  type SafeErrorPayload,
} from './app-error.ts';
export {
  err,
  flatMapResult,
  isErr,
  isOk,
  mapResult,
  ok,
  unwrapOr,
  type Err,
  type Ok,
  type Result,
} from './result.ts';
