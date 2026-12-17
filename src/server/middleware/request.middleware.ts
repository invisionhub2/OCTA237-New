import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Logger } from '../../application/ports/logger.port.ts';
import type { ErrorMonitorPort, MetricsPort } from '../../application/ports/notifications.port.ts';
import type { RateLimiterFactory } from '../../application/ports/security.port.ts';
import type { AuthService } from '../../application/services/auth.service.ts';
import { assertCan, type AuthenticatedActor, type Permission } from '../../domain/auth/rbac.ts';
import {
  AuthenticationError,
  AuthorizationError,
  RateLimitError,
  normalizeError,
} from '../../domain/errors/app-error.ts';
import { extractErrorCauseDiagnostics } from '../../infrastructure/monitoring/error-monitor.ts';
import { serializeHttpError } from '../http/error-mapper.ts';

export const SESSION_COOKIE_NAME = 'octa_session';

export interface PlatformRequest extends Request {
  correlationId: string;
  actor: AuthenticatedActor | null;
  bearerToken: string | null;
  authSource: 'bearer' | 'cookie' | null;
}

function getClientIp(req: Request): string {
  // Rely exclusively on Express req.ip (governed by configured `trust proxy`), never raw X-Forwarded-For headers
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function parseCookieHeader(header: string | undefined, name: string): string | null {
  if (!header) {
    return null;
  }
  const pairs = header.split(';');
  for (const pair of pairs) {
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = pair.slice(0, eqIndex).trim();
    if (key === name) {
      const rawVal = pair.slice(eqIndex + 1).trim();
      try {
        return decodeURIComponent(rawVal);
      } catch {
        return rawVal;
      }
    }
  }
  return null;
}

function shouldUseSecureCookie(
  req: Request,
  appBaseUrl: string,
  cookieSecureOverride: boolean | null,
): boolean {
  if (cookieSecureOverride !== null) {
    return cookieSecureOverride;
  }
  return req.secure || appBaseUrl.startsWith('https://');
}

export function setSessionCookie(
  req: Request,
  res: Response,
  token: string,
  expiresAtIso: string,
  opts: { readonly appBaseUrl: string; readonly cookieSecureOverride: boolean | null },
): void {
  const expiresMs = Date.parse(expiresAtIso);
  const maxAgeMs = Number.isFinite(expiresMs) ? Math.max(0, expiresMs - Date.now()) : 86_400_000;
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldUseSecureCookie(req, opts.appBaseUrl, opts.cookieSecureOverride),
    path: '/api',
    maxAge: maxAgeMs,
  });
}

export function clearSessionCookie(
  req: Request,
  res: Response,
  opts: { readonly appBaseUrl: string; readonly cookieSecureOverride: boolean | null },
): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldUseSecureCookie(req, opts.appBaseUrl, opts.cookieSecureOverride),
    path: '/api',
  });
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
  typed.authSource = null;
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
          typed.authSource = actor ? 'bearer' : null;
        } catch (error) {
          next(error);
          return;
        }
      }
      next();
      return;
    }

    const cookieToken = parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME);
    if (cookieToken && cookieToken.length > 0) {
      try {
        const actor = await authService.authenticateBearerToken(cookieToken);
        typed.actor = actor;
        typed.bearerToken = actor ? cookieToken : null;
        typed.authSource = actor ? 'cookie' : null;
      } catch (error) {
        next(error);
        return;
      }
    }
    next();
  };
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function createCsrfProtectionMiddleware(appBaseUrl: string) {
  let configuredOrigin = 'http://localhost:3000';
  try {
    configuredOrigin = new URL(appBaseUrl).origin;
  } catch {
    configuredOrigin = 'http://localhost:3000';
  }

  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }
    const typed = req as PlatformRequest;
    const hasSessionCookie =
      typed.authSource === 'cookie' ||
      parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME) !== null;

    // Pure Bearer API calls without session cookies or webhook endpoints without cookies are exempt.
    if (!hasSessionCookie || typed.authSource === 'bearer') {
      next();
      return;
    }

    const secFetchSite = req.headers['sec-fetch-site'];
    if (typeof secFetchSite === 'string' && secFetchSite.toLowerCase() === 'cross-site') {
      next(
        new AuthorizationError('Cross-site state-changing request rejected.', typed.correlationId),
      );
      return;
    }

    const allowedOrigins = new Set<string>([configuredOrigin]);
    const hostHeader = req.get('host');
    if (hostHeader) {
      allowedOrigins.add(`${req.protocol}://${hostHeader}`);
    }

    const originHeader = req.headers.origin;
    if (typeof originHeader === 'string' && originHeader.length > 0) {
      try {
        const normalized = new URL(originHeader).origin;
        if (!allowedOrigins.has(normalized)) {
          next(
            new AuthorizationError(
              'Invalid request origin for cookie session.',
              typed.correlationId,
            ),
          );
          return;
        }
        next();
        return;
      } catch {
        next(new AuthorizationError('Malformed Origin header.', typed.correlationId));
        return;
      }
    }

    const refererHeader = req.headers.referer;
    if (typeof refererHeader === 'string' && refererHeader.length > 0) {
      try {
        const normalized = new URL(refererHeader).origin;
        if (!allowedOrigins.has(normalized)) {
          next(
            new AuthorizationError(
              'Invalid request referer for cookie session.',
              typed.correlationId,
            ),
          );
          return;
        }
        next();
        return;
      } catch {
        next(new AuthorizationError('Malformed Referer header.', typed.correlationId));
        return;
      }
    }

    const requestedWith = req.headers['x-requested-with'];
    if (typeof requestedWith === 'string' && requestedWith.trim().length > 0) {
      next();
      return;
    }

    next(
      new AuthorizationError(
        'Missing CSRF validation headers for cookie-authenticated mutation.',
        typed.correlationId,
      ),
    );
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
    res.setHeader('X-Correlation-Id', correlationId);

    const normalized = normalizeError(err, correlationId);
    const serialized = serializeHttpError(normalized, correlationId);

    if (!normalized.isOperational || normalized.internalMessage || serialized.statusCode >= 500) {
      const causeDiag = extractErrorCauseDiagnostics(err);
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
        causeCode: causeDiag.code,
        causeConstraint: causeDiag.constraint,
        causeTable: causeDiag.table,
        causeMessage: causeDiag.message,
      });
    }

    res.status(serialized.statusCode).json(serialized.body);
  };
}
