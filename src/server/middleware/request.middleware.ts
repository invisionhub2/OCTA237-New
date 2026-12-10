import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Logger } from '../../application/ports/logger.port.ts';
import type { ErrorMonitorPort, MetricsPort } from '../../application/ports/notifications.port.ts';
import type { RateLimiterFactory } from '../../application/ports/security.port.ts';
import type { AuthService } from '../../application/services/auth.service.ts';
import { assertCan, type AuthenticatedActor, type Permission } from '../../domain/auth/rbac.ts';
import {
  AuthenticationError,
  RateLimitError,
  normalizeError,
} from '../../domain/errors/app-error.ts';
import { serializeHttpError } from '../http/error-mapper.ts';

export interface PlatformRequest extends Request {
  correlationId: string;
  actor: AuthenticatedActor | null;
  bearerToken: string | null;
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0]?.trim() ?? 'unknown';
  }
  return req.ip || 'unknown';
}

export function correlationIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.headers['x-correlation-id'];
  const correlationId =
    typeof incoming === 'string' && /^[a-zA-Z0-9._-]{8,64}$/.test(incoming)
      ? incoming
      : crypto.randomUUID();
  const typed = req as PlatformRequest;
  typed.correlationId = correlationId;
  typed.actor = null;
  typed.bearerToken = null;
  res.setHeader('X-Correlation-Id', correlationId);
  next();
}

export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
}

export function createRequestMetricsMiddleware(metrics: MetricsPort) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
      const routePath =
        (req.route as { path?: string } | undefined)?.path ??
        req.path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ':id');
      metrics.recordHttpRequest({
        method: req.method,
        route: routePath,
        statusCode: res.statusCode,
        durationMs,
      });
    });
    next();
  };
}

export function createRateLimitMiddleware(params: {
  readonly bucket: string;
  readonly maxRequests: number;
  readonly windowMs: number;
  readonly createLimiter: RateLimiterFactory;
}) {
  const limiter = params.createLimiter({
    maxRequests: params.maxRequests,
    windowMs: params.windowMs,
  });

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const typed = req as PlatformRequest;
    const key = `${params.bucket}:${getClientIp(req)}`;
    try {
      const result = await limiter.consume(key);
      res.setHeader('X-RateLimit-Remaining', String(result.remaining));
      if (!result.allowed) {
        res.setHeader('Retry-After', String(result.retryAfterSeconds));
        next(
          new RateLimitError(
            `Rate limit exceeded. Retry after ${result.retryAfterSeconds} seconds.`,
            typed.correlationId,
          ),
        );
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function createAttachSessionMiddleware(authService: AuthService) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const typed = req as PlatformRequest;
    const header = req.headers.authorization;
    if (typeof header === 'string' && header.startsWith('Bearer ')) {
      const token = header.slice('Bearer '.length).trim();
      if (token.length > 0) {
        try {
          const actor = await authService.authenticateBearerToken(token);
          typed.actor = actor;
          typed.bearerToken = actor ? token : null;
        } catch (error) {
          next(error);
          return;
        }
      }
    }
    next();
  };
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const typed = req as PlatformRequest;
  if (typed.actor === null) {
    next(new AuthenticationError('Sign in required to access this resource.', typed.correlationId));
    return;
  }
  next();
}

export function requirePermission(permission: Permission) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const typed = req as PlatformRequest;
    if (typed.actor === null) {
      next(
        new AuthenticationError('Sign in required to access this resource.', typed.correlationId),
      );
      return;
    }
    try {
      assertCan(typed.actor, permission, typed.correlationId);
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function createErrorHandlerMiddleware(logger: Logger, errorMonitor?: ErrorMonitorPort) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const typed = req as PlatformRequest;
    const correlationId = typed.correlationId || crypto.randomUUID();
    const normalized = normalizeError(err, correlationId);
    const serialized = serializeHttpError(normalized);

    if (!normalized.isOperational || normalized.internalMessage) {
      if (!normalized.isOperational) {
        errorMonitor?.captureException({
          error: err,
          correlationId,
          path: req.path,
          code: normalized.code,
        });
      }
      logger.error('Server request error', {
        correlationId,
        path: req.path,
        method: req.method,
        code: normalized.code,
        statusCode: serialized.statusCode,
        diagnostic: normalized.internalMessage ?? normalized.message,
      });
    }

    res.status(serialized.statusCode).json(serialized.body);
  };
}
