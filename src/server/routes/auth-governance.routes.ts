import { Router } from 'express';
import { z } from 'zod';
import type { ServerRuntimeContainer } from '../../application/ports/runtime.port.ts';
import { Permission, Role, getPermissionsForRole } from '../../domain/auth/rbac.ts';
import {
  clearSessionCookie,
  createRateLimitMiddleware,
  requireAuth,
  requirePermission,
  setSessionCookie,
} from '../middleware/request.middleware.ts';
import {
  asyncRoute,
  buildCookieOptions,
  extractRequestMeta,
  parseBody,
  readParam,
} from './route-helpers.ts';

const authCredentialsSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(128),
});

const registerSchema = authCredentialsSchema.extend({
  fullName: z.string().trim().min(2).max(160),
});

const passwordResetRequestSchema = z.object({
  email: z.string().trim().email().max(255),
});

const passwordResetConfirmSchema = z.object({
  token: z.string().trim().min(16).max(256),
  newPassword: z.string().min(8).max(128),
});

const emailVerifyConfirmSchema = z.object({
  token: z.string().trim().min(16).max(256),
});

const updateUserRoleSchema = z.object({
  role: z.nativeEnum(Role),
  expectedLockVersion: z.number().int().min(1),
});

const updateUserStatusSchema = z.object({
  isActive: z.boolean(),
  expectedLockVersion: z.number().int().min(1),
});

export function createAuthGovernanceRouter(container: ServerRuntimeContainer): Router {
  const router = Router();
  const { authService, createRateLimiter } = container;
  const cookieOptions = buildCookieOptions(container);

  const loginRateLimit = createRateLimitMiddleware({
    bucket: 'auth_login',
    maxRequests: 20,
    windowMs: 15 * 60_000,
    createLimiter: createRateLimiter,
  });
  const registerRateLimit = createRateLimitMiddleware({
    bucket: 'auth_register',
    maxRequests: 15,
    windowMs: 15 * 60_000,
    createLimiter: createRateLimiter,
  });
  const bootstrapRateLimit = createRateLimitMiddleware({
    bucket: 'auth_bootstrap',
    maxRequests: 10,
    windowMs: 15 * 60_000,
    createLimiter: createRateLimiter,
  });
  const recoveryRateLimit = createRateLimitMiddleware({
    bucket: 'auth_recovery',
    maxRequests: 8,
    windowMs: 15 * 60_000,
    createLimiter: createRateLimiter,
  });
  const verifyRateLimit = createRateLimitMiddleware({
    bucket: 'auth_verify',
    maxRequests: 12,
    windowMs: 15 * 60_000,
    createLimiter: createRateLimiter,
  });

  router.get(
    '/auth/bootstrap-status',
    asyncRoute(async (_req, res) => {
      const status = await authService.getBootstrapStatus();
      res.json({ data: status });
    }),
  );

  router.post(
    '/auth/bootstrap-admin',
    bootstrapRateLimit,
    asyncRoute(async (req, res) => {
      const body = parseBody(registerSchema, req.body, req.correlationId);
      const result = await authService.bootstrapFirstAdmin(body, extractRequestMeta(req));
      setSessionCookie(req, res, result.token, result.expiresAt, cookieOptions);
      res.status(201).json({ data: result });
    }),
  );

  router.post(
    '/auth/register',
    registerRateLimit,
    asyncRoute(async (req, res) => {
      const body = parseBody(registerSchema, req.body, req.correlationId);
      const result = await authService.register(body, extractRequestMeta(req));
      setSessionCookie(req, res, result.token, result.expiresAt, cookieOptions);
      res.status(201).json({ data: result });
    }),
  );

  router.post(
    '/auth/login',
    loginRateLimit,
    asyncRoute(async (req, res) => {
      const body = parseBody(authCredentialsSchema, req.body, req.correlationId);
      const result = await authService.login(body, extractRequestMeta(req));
      setSessionCookie(req, res, result.token, result.expiresAt, cookieOptions);
      res.json({ data: result });
    }),
  );

  router.post(
    '/auth/logout',
    requireAuth,
    asyncRoute(async (req, res) => {
      if (req.bearerToken) {
        await authService.logout(req.bearerToken, req.actor ?? undefined, extractRequestMeta(req));
      }
      clearSessionCookie(req, res, cookieOptions);
      res.status(204).end();
    }),
  );

  router.post(
    '/auth/verify-email/request',
    verifyRateLimit,
    requireAuth,
    asyncRoute(async (req, res) => {
      const result = await authService.requestEmailVerification(
        req.actor!,
        extractRequestMeta(req),
      );
      res.json({ data: result });
    }),
  );

  router.post(
    '/auth/verify-email/confirm',
    verifyRateLimit,
    asyncRoute(async (req, res) => {
      const body = parseBody(emailVerifyConfirmSchema, req.body, req.correlationId);
      const result = await authService.confirmEmailVerification(
        body.token,
        extractRequestMeta(req),
      );
      res.json({ data: result });
    }),
  );

  router.post(
    '/auth/password-reset/request',
    recoveryRateLimit,
    asyncRoute(async (req, res) => {
      const body = parseBody(passwordResetRequestSchema, req.body, req.correlationId);
      const result = await authService.requestPasswordReset(body.email, extractRequestMeta(req));
      res.status(202).json({ data: result });
    }),
  );

  router.post(
    '/auth/password-reset/confirm',
    recoveryRateLimit,
    asyncRoute(async (req, res) => {
      const body = parseBody(passwordResetConfirmSchema, req.body, req.correlationId);
      const result = await authService.confirmPasswordReset(
        { token: body.token, newPassword: body.newPassword },
        extractRequestMeta(req),
      );
      clearSessionCookie(req, res, cookieOptions);
      res.json({ data: result });
    }),
  );

  router.get(
    '/auth/me',
    requireAuth,
    asyncRoute(async (req, res) => {
      const actor = req.actor!;
      const publicUser = (await authService.getPublicProfileById(actor.id)) ?? actor;
      res.json({
        data: {
          user: publicUser,
          permissions: getPermissionsForRole(actor.role),
        },
      });
    }),
  );

  router.get(
    '/users',
    requirePermission(Permission.USER_READ),
    asyncRoute(async (req, res) => {
      const roleQuery = typeof req.query.role === 'string' ? req.query.role : undefined;
      const role =
        roleQuery && Object.values(Role).includes(roleQuery as Role)
          ? (roleQuery as Role)
          : undefined;
      const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
      const page = await authService.listUsers(
        req.actor!,
        {
          cursor: typeof req.query.cursor === 'string' ? req.query.cursor : undefined,
          limit,
          role,
          search: typeof req.query.search === 'string' ? req.query.search : undefined,
        },
        req.correlationId,
      );
      res.json({ data: page });
    }),
  );

  router.patch(
    '/users/:userId/role',
    requirePermission(Permission.USER_MANAGE_ROLES),
    asyncRoute(async (req, res) => {
      const targetUserId = readParam(req, 'userId', req.correlationId);
      const body = parseBody(updateUserRoleSchema, req.body, req.correlationId);
      const updated = await authService.updateUserRole(
        req.actor!,
        { targetUserId, role: body.role, expectedLockVersion: body.expectedLockVersion },
        req.correlationId,
      );
      res.json({ data: updated });
    }),
  );

  router.patch(
    '/users/:userId/status',
    requirePermission(Permission.USER_MANAGE_ROLES),
    asyncRoute(async (req, res) => {
      const targetUserId = readParam(req, 'userId', req.correlationId);
      const body = parseBody(updateUserStatusSchema, req.body, req.correlationId);
      const updated = await authService.updateUserActiveStatus(
        req.actor!,
        { targetUserId, isActive: body.isActive, expectedLockVersion: body.expectedLockVersion },
        req.correlationId,
      );
      res.json({ data: updated });
    }),
  );

  router.get(
    '/audit-logs',
    requirePermission(Permission.AUDIT_READ),
    asyncRoute(async (req, res) => {
      const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
      const page = await authService.listAuditLogs(
        req.actor!,
        {
          cursor: typeof req.query.cursor === 'string' ? req.query.cursor : undefined,
          limit,
          resourceType:
            typeof req.query.resourceType === 'string' && req.query.resourceType.length > 0
              ? req.query.resourceType
              : undefined,
          action:
            typeof req.query.action === 'string' && req.query.action.length > 0
              ? req.query.action
              : undefined,
        },
        req.correlationId,
      );
      res.json({ data: page });
    }),
  );

  return router;
}
