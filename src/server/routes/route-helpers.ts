import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import type { ServerRuntimeContainer } from '../../application/ports/runtime.port.ts';
import { ValidationError } from '../../domain/errors/app-error.ts';
import type { PlatformRequest } from '../middleware/request.middleware.ts';

export const contentBlockSchema = z.discriminatedUnion('type', [
  z.object({
    id: z.string().trim().min(1).max(64),
    type: z.literal('text'),
    text: z.string().min(1).max(8000),
    emphasis: z.enum(['normal', 'lead', 'blockquote']).optional(),
  }),
  z.object({
    id: z.string().trim().min(1).max(64),
    type: z.literal('formula'),
    latex: z.string().min(1).max(2000),
    displayMode: z.boolean(),
    fallbackText: z.string().max(1000).optional(),
  }),
  z.object({
    id: z.string().trim().min(1).max(64),
    type: z.literal('image'),
    assetId: z.string().trim().min(1).max(128),
    alt: z.string().min(1).max(300),
    caption: z.string().max(400).optional(),
    preferredWidth: z.number().int().min(120).max(1600).optional(),
  }),
  z.object({
    id: z.string().trim().min(1).max(64),
    type: z.literal('table'),
    caption: z.string().max(300).optional(),
    headers: z.array(z.string().max(200)).min(1).max(12),
    rows: z.array(z.array(z.string().max(500))).max(50),
  }),
  z.object({
    id: z.string().trim().min(1).max(64),
    type: z.literal('callout'),
    label: z.string().min(1).max(80),
    body: z.string().min(1).max(2000),
  }),
]);

export const questionOptionSchema = z.object({
  key: z.enum(['A', 'B', 'C', 'D']),
  blocks: z.array(contentBlockSchema).min(1).max(10),
});

export const publishVersionSchema = z.object({
  expectedLockVersion: z.number().int().min(1),
});

export function parseBody<T>(schema: z.ZodType<T>, raw: unknown, correlationId: string): T {
  const result = schema.safeParse(raw);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    throw new ValidationError(
      firstIssue
        ? `${firstIssue.path.join('.') || 'body'}: ${firstIssue.message}`
        : 'Invalid input.',
      { issues: result.error.issues.slice(0, 8) },
      correlationId,
    );
  }
  return result.data;
}

export function readParam(req: Request, name: string, correlationId: string): string {
  const value = req.params[name];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ValidationError(`Missing route parameter '${name}'.`, undefined, correlationId);
  }
  return value;
}

export function asyncRoute(handler: (req: PlatformRequest, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void handler(req as PlatformRequest, res).catch(next);
  };
}

export function extractRequestMeta(req: PlatformRequest) {
  // Use trusted Express req.ip (governed by `trust proxy`) rather than raw X-Forwarded-For headers
  const ipAddress = req.ip ?? req.socket?.remoteAddress ?? null;
  const userAgent =
    typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null;
  return { ipAddress, userAgent, correlationId: req.correlationId };
}

export function buildCookieOptions(container: ServerRuntimeContainer) {
  return {
    appBaseUrl: container.appBaseUrl,
    cookieSecureOverride: container.cookieSecureOverride,
  };
}
