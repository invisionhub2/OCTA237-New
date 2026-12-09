import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { Permission, Role, getPermissionsForRole } from '../../domain/auth/rbac.ts';
import { SubjectCategory } from '../../domain/curriculum/entities.ts';
import { ValidationError } from '../../domain/errors/app-error.ts';
import { ExtractionJobStatus } from '../../domain/extraction/state-machine.ts';
import { MediaAssetStatus } from '../../domain/media/entities.ts';
import { QuestionDifficulty, QuestionVersionStatus } from '../../domain/questions/entities.ts';
import type { ServerRuntimeContainer } from '../../application/ports/runtime.port.ts';
import {
  createAttachSessionMiddleware,
  createRateLimitMiddleware,
  createRequestMetricsMiddleware,
  requireAuth,
  requirePermission,
  type PlatformRequest,
} from '../middleware/request.middleware.ts';

const authCredentialsSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(128),
});

const registerSchema = authCredentialsSchema.extend({
  fullName: z.string().trim().min(2).max(160),
});

const updateUserRoleSchema = z.object({
  role: z.nativeEnum(Role),
  expectedLockVersion: z.number().int().min(1),
});

const updateUserStatusSchema = z.object({
  isActive: z.boolean(),
  expectedLockVersion: z.number().int().min(1),
});

const createSubjectSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(16)
    .regex(/^[A-Za-z0-9_-]+$/, 'Code must contain only letters, digits, hyphens, or underscores.'),
  name: z.string().trim().min(2).max(120),
  category: z.nativeEnum(SubjectCategory),
  description: z.string().trim().max(1500).default(''),
});

const updateSubjectSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  category: z.nativeEnum(SubjectCategory).optional(),
  description: z.string().trim().max(1500).optional(),
  isActive: z.boolean().optional(),
  expectedLockVersion: z.number().int().min(1),
});

const createDraftSchema = z.object({
  versionLabel: z.string().trim().min(1).max(32),
  effectiveYear: z.number().int().min(1978).max(2100),
  changeSummary: z.string().trim().max(1000).default(''),
  cloneFromPublished: z.boolean().default(true),
});

const createTopicSchema = z.object({
  parentTopicId: z.string().uuid().nullable().default(null),
  topicCode: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/),
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().max(2000).default(''),
  objectives: z.array(z.string().trim().max(400)).max(25).default([]),
  recommendedTexts: z.array(z.string().trim().max(250)).max(15).default([]),
  examWeightPercent: z.number().int().min(0).max(100).default(0),
  sortOrder: z.number().int().min(0).max(10000).default(0),
});

const updateTopicSchema = z.object({
  parentTopicId: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().max(2000).optional(),
  objectives: z.array(z.string().trim().max(400)).max(25).optional(),
  recommendedTexts: z.array(z.string().trim().max(250)).max(15).optional(),
  examWeightPercent: z.number().int().min(0).max(100).optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
});

const bulkImportSchema = z.object({
  format: z.enum(['json', 'csv']),
  content: z.string().min(2).max(500_000),
  mode: z.enum(['replace', 'append']).default('replace'),
});

const publishVersionSchema = z.object({
  expectedLockVersion: z.number().int().min(1),
});

const contentBlockSchema = z.discriminatedUnion('type', [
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

const questionOptionSchema = z.object({
  key: z.enum(['A', 'B', 'C', 'D']),
  blocks: z.array(contentBlockSchema).min(1).max(10),
});

const createQuestionSchema = z.object({
  questionCode: z
    .string()
    .trim()
    .min(3)
    .max(48)
    .regex(/^[A-Za-z0-9._-]+$/),
  subjectId: z.string().uuid(),
  syllabusVersionId: z.string().uuid().nullable().default(null),
  topicId: z.string().uuid().nullable().default(null),
  examYear: z.number().int().min(1978).max(2100),
  paperType: z.string().trim().min(2).max(64).default('UTME'),
  difficulty: z.nativeEnum(QuestionDifficulty).default(QuestionDifficulty.MEDIUM),
  sourceProvenance: z.string().trim().max(255).default('Manual authoring'),
  versionLabel: z.string().trim().min(1).max(32).default('v1.0'),
  sourceBlocks: z.array(contentBlockSchema).max(40).default([]),
  stemBlocks: z.array(contentBlockSchema).min(1).max(40),
  options: z.array(questionOptionSchema).length(4),
  correctOption: z.enum(['A', 'B', 'C', 'D']),
  explanationBlocks: z.array(contentBlockSchema).max(40).default([]),
});

const createQuestionDraftSchema = z.object({
  versionLabel: z.string().trim().min(1).max(32),
  cloneFromVersionId: z.string().uuid().nullable().default(null),
});

const updateQuestionDraftSchema = z.object({
  topicId: z.string().uuid().nullable().optional(),
  difficulty: z.nativeEnum(QuestionDifficulty).optional(),
  versionLabel: z.string().trim().min(1).max(32).optional(),
  sourceBlocks: z.array(contentBlockSchema).max(40).default([]),
  stemBlocks: z.array(contentBlockSchema).min(1).max(40),
  options: z.array(questionOptionSchema).length(4),
  correctOption: z.enum(['A', 'B', 'C', 'D']),
  explanationBlocks: z.array(contentBlockSchema).max(40).default([]),
  expectedLockVersion: z.number().int().min(1),
});

const submitExtractionSchema = z.object({
  subjectId: z.string().uuid(),
  syllabusVersionId: z.string().uuid().nullable().optional(),
  sourceFilename: z.string().trim().min(2).max(255),
  contentType: z.enum([
    'text/plain',
    'text/markdown',
    'application/pdf',
    'image/png',
    'image/jpeg',
  ]),
  rawTextContent: z.string().max(400_000).optional(),
  base64ImagePayload: z.string().max(5_000_000).optional(),
  examYear: z.number().int().min(1978).max(2100),
  idempotencyKey: z.string().trim().max(128).optional(),
  chunkSize: z.number().int().min(1).max(20).optional(),
  concurrencyLimit: z.number().int().min(1).max(4).optional(),
});

const reviewSegmentSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  reconstructedBlocks: z.array(contentBlockSchema).min(1).max(40).optional(),
  proposedOptions: z.array(questionOptionSchema).length(4).optional(),
  proposedCorrectOption: z.enum(['A', 'B', 'C', 'D']).optional(),
  matchedTopicId: z.string().uuid().nullable().optional(),
  difficulty: z.nativeEnum(QuestionDifficulty).optional(),
});

const promoteSegmentSchema = z.object({
  questionCode: z
    .string()
    .trim()
    .min(3)
    .max(48)
    .regex(/^[A-Za-z0-9._-]+$/)
    .optional(),
  topicId: z.string().uuid().nullable().optional(),
  difficulty: z.nativeEnum(QuestionDifficulty).optional(),
  publishImmediately: z.boolean().optional(),
});

const uploadMediaSchema = z.object({
  originalFilename: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(3).max(80),
  base64Data: z.string().max(5_000_000).optional(),
  remoteUrl: z.string().url().max(1000).optional(),
});

const startExamSessionSchema = z.object({
  configId: z.string().uuid(),
  selectionSeed: z.string().trim().max(128).optional(),
  clientMode: z.enum(['online', 'offline']).optional(),
});

const saveExamAnswerSchema = z.object({
  questionId: z.string().uuid(),
  selectedOption: z.enum(['A', 'B', 'C', 'D']).nullable(),
  isFlagged: z.boolean().default(false),
  timeSpentSeconds: z.number().int().min(0).max(7200).default(0),
  idempotencyKey: z.string().trim().min(4).max(128),
});

const runPredictionSchema = z.object({
  subjectId: z.string().uuid(),
  strategyKey: z.enum([
    'baseline_frequency',
    'recency_weighted_trend',
    'calibrated_logistic_ensemble',
  ]),
  targetExamYear: z.number().int().min(2024).max(2035).optional(),
  randomSeed: z.number().int().min(1).max(100000).optional(),
});

const checkoutInitSchema = z.object({
  planCode: z.enum(['utme_pro', 'institutional']),
  provider: z.enum(['paystack', 'flutterwave']),
  idempotencyKey: z.string().trim().min(6).max(128),
  callbackUrl: z.string().url().max(500).optional(),
});

const offlineSyncBatchSchema = z.object({
  operations: z
    .array(
      z.object({
        operationId: z.string().trim().min(4).max(128),
        operationType: z.enum(['CBT_ANSWER_UPSERT', 'CBT_SESSION_SUBMIT', 'STUDY_NOTE_UPSERT']),
        entityId: z.string().trim().min(1).max(128),
        baseVersion: z.number().int().min(0),
        clientTimestamp: z.string().trim().min(4).max(64),
        payload: z.record(z.string(), z.unknown()),
      }),
    )
    .max(50),
});

function parseBody<T>(schema: z.ZodType<T>, raw: unknown, correlationId: string): T {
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

function readParam(req: Request, name: string, correlationId: string): string {
  const value = req.params[name];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ValidationError(`Missing route parameter '${name}'.`, undefined, correlationId);
  }
  return value;
}

function asyncRoute(handler: (req: PlatformRequest, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void handler(req as PlatformRequest, res).catch(next);
  };
}

function extractRequestMeta(req: PlatformRequest) {
  const forwarded = req.headers['x-forwarded-for'];
  const ipAddress =
    typeof forwarded === 'string' && forwarded.length > 0
      ? (forwarded.split(',')[0]?.trim() ?? null)
      : (req.ip ?? null);
  const userAgent =
    typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null;
  return { ipAddress, userAgent, correlationId: req.correlationId };
}

export function createApiV1Router(container: ServerRuntimeContainer): Router {
  const router = Router();
  const {
    authService,
    curriculumService,
    questionService,
    extractionService,
    mediaService,
    cbtService,
    analyticsService,
    predictionService,
    masteryService,
    billingService,
    offlineSyncService,
    notificationService,
    metrics,
    errorMonitor,
    paymentProviders,
    createRateLimiter,
  } = container;

  const authRateLimit = createRateLimitMiddleware({
    bucket: 'auth',
    maxRequests: 20,
    windowMs: 60_000,
    createLimiter: createRateLimiter,
  });
  const apiRateLimit = createRateLimitMiddleware({
    bucket: 'api',
    maxRequests: 240,
    windowMs: 60_000,
    createLimiter: createRateLimiter,
  });

  router.use(createRequestMetricsMiddleware(metrics));
  router.use(apiRateLimit);
  router.use(createAttachSessionMiddleware(authService));

  router.get(
    '/health',
    asyncRoute(async (_req, res) => {
      const queue = await container.jobQueue.getHealth();
      res.json({
        status: 'ok',
        storageBackend: container.storageBackend,
        queueBackend: queue.backend,
        timestamp: new Date().toISOString(),
      });
    }),
  );

  router.get(
    '/ready',
    asyncRoute(async (_req, res) => {
      const [persistence, queue] = await Promise.all([
        container.checkPersistenceHealth(),
        container.jobQueue.getHealth(),
      ]);
      const ready = persistence.healthy && queue.activeWorkers >= 1;
      res.status(ready ? 200 : 503).json({
        status: ready ? 'ready' : 'degraded',
        checks: {
          persistenceBackend: persistence.backend,
          database: persistence.status,
          queueBackend: queue.backend,
          activeWorkers: queue.activeWorkers,
          deadLetterCount: queue.deadLetterCount,
        },
        timestamp: new Date().toISOString(),
      });
    }),
  );

  // --------------------------------------------------------------------------
  // Authentication & Session Routes (Phase 3)
  // --------------------------------------------------------------------------
  router.get(
    '/auth/bootstrap-status',
    asyncRoute(async (_req, res) => {
      const status = await authService.getBootstrapStatus();
      res.json({ data: status });
    }),
  );

  router.post(
    '/auth/bootstrap-admin',
    authRateLimit,
    asyncRoute(async (req, res) => {
      const body = parseBody(registerSchema, req.body, req.correlationId);
      const result = await authService.bootstrapFirstAdmin(body, extractRequestMeta(req));
      res.status(201).json({ data: result });
    }),
  );

  router.post(
    '/auth/register',
    authRateLimit,
    asyncRoute(async (req, res) => {
      const body = parseBody(registerSchema, req.body, req.correlationId);
      const result = await authService.register(body, extractRequestMeta(req));
      res.status(201).json({ data: result });
    }),
  );

  router.post(
    '/auth/login',
    authRateLimit,
    asyncRoute(async (req, res) => {
      const body = parseBody(authCredentialsSchema, req.body, req.correlationId);
      const result = await authService.login(body, extractRequestMeta(req));
      res.json({ data: result });
    }),
  );

  router.post(
    '/auth/logout',
    requireAuth,
    asyncRoute(async (req, res) => {
      if (req.bearerToken) {
        await authService.logout(req.bearerToken);
      }
      res.status(204).end();
    }),
  );

  router.get(
    '/auth/me',
    requireAuth,
    asyncRoute(async (req, res) => {
      const actor = req.actor!;
      res.json({
        data: {
          user: actor,
          permissions: getPermissionsForRole(actor.role),
        },
      });
    }),
  );

  // --------------------------------------------------------------------------
  // User Role Governance & Audit Logs (Phase 3)
  // --------------------------------------------------------------------------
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

  // --------------------------------------------------------------------------
  // Subject & Hierarchical Syllabus Routes (Phase 5)
  // --------------------------------------------------------------------------
  router.get(
    '/overview',
    asyncRoute(async (_req, res) => {
      const [metrics, questionCounts] = await Promise.all([
        curriculumService.getOverviewMetrics(),
        questionService.getStatusCounts(),
      ]);
      res.json({ data: { ...metrics, questionCounts } });
    }),
  );

  router.get(
    '/subjects',
    asyncRoute(async (req, res) => {
      const catQuery = typeof req.query.category === 'string' ? req.query.category : undefined;
      const category =
        catQuery && Object.values(SubjectCategory).includes(catQuery as SubjectCategory)
          ? (catQuery as SubjectCategory)
          : undefined;
      const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
      const page = await curriculumService.listSubjects({
        cursor: typeof req.query.cursor === 'string' ? req.query.cursor : undefined,
        limit,
        category,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        includeInactive: req.query.includeInactive === 'true',
        actor: req.actor,
      });
      res.json({ data: page });
    }),
  );

  router.post(
    '/subjects',
    requirePermission(Permission.SUBJECT_WRITE),
    asyncRoute(async (req, res) => {
      const body = parseBody(createSubjectSchema, req.body, req.correlationId);
      const subject = await curriculumService.createSubject(req.actor!, body, req.correlationId);
      res.status(201).json({ data: subject });
    }),
  );

  router.patch(
    '/subjects/:subjectId',
    requirePermission(Permission.SUBJECT_WRITE),
    asyncRoute(async (req, res) => {
      const subjectId = readParam(req, 'subjectId', req.correlationId);
      const body = parseBody(updateSubjectSchema, req.body, req.correlationId);
      const updated = await curriculumService.updateSubject(
        req.actor!,
        subjectId,
        body,
        req.correlationId,
      );
      res.json({ data: updated });
    }),
  );

  router.get(
    '/subjects/:subjectId/versions',
    asyncRoute(async (req, res) => {
      const subjectId = readParam(req, 'subjectId', req.correlationId);
      const data = await curriculumService.listSubjectVersions(
        subjectId,
        req.actor,
        req.correlationId,
      );
      res.json({ data });
    }),
  );

  router.post(
    '/subjects/:subjectId/versions',
    requirePermission(Permission.SYLLABUS_WRITE_DRAFT),
    asyncRoute(async (req, res) => {
      const subjectId = readParam(req, 'subjectId', req.correlationId);
      const body = parseBody(createDraftSchema, req.body, req.correlationId);
      const draft = await curriculumService.createDraftVersion(
        req.actor!,
        subjectId,
        body,
        req.correlationId,
      );
      res.status(201).json({ data: draft });
    }),
  );

  router.get(
    '/syllabus-versions/:versionId/tree',
    asyncRoute(async (req, res) => {
      const versionId = readParam(req, 'versionId', req.correlationId);
      const tree = await curriculumService.getVersionTree(versionId, req.actor, req.correlationId);
      res.json({ data: tree });
    }),
  );

  router.post(
    '/syllabus-versions/:versionId/topics',
    requirePermission(Permission.SYLLABUS_WRITE_DRAFT),
    asyncRoute(async (req, res) => {
      const versionId = readParam(req, 'versionId', req.correlationId);
      const body = parseBody(createTopicSchema, req.body, req.correlationId);
      const topic = await curriculumService.addTopicToDraft(
        req.actor!,
        versionId,
        body,
        req.correlationId,
      );
      res.status(201).json({ data: topic });
    }),
  );

  router.patch(
    '/syllabus-topics/:topicId',
    requirePermission(Permission.SYLLABUS_WRITE_DRAFT),
    asyncRoute(async (req, res) => {
      const topicId = readParam(req, 'topicId', req.correlationId);
      const body = parseBody(updateTopicSchema, req.body, req.correlationId);
      const updated = await curriculumService.updateDraftTopic(
        req.actor!,
        topicId,
        body,
        req.correlationId,
      );
      res.json({ data: updated });
    }),
  );

  router.delete(
    '/syllabus-topics/:topicId',
    requirePermission(Permission.SYLLABUS_WRITE_DRAFT),
    asyncRoute(async (req, res) => {
      const topicId = readParam(req, 'topicId', req.correlationId);
      await curriculumService.deleteDraftTopic(req.actor!, topicId, req.correlationId);
      res.status(204).end();
    }),
  );

  router.post(
    '/syllabus-versions/:versionId/import',
    requirePermission(Permission.SYLLABUS_IMPORT_BULK),
    asyncRoute(async (req, res) => {
      const versionId = readParam(req, 'versionId', req.correlationId);
      const body = parseBody(bulkImportSchema, req.body, req.correlationId);
      const summary = await curriculumService.bulkImportTopics(
        req.actor!,
        versionId,
        body,
        req.correlationId,
      );
      res.status(201).json({ data: summary });
    }),
  );

  router.post(
    '/syllabus-versions/:versionId/publish',
    requirePermission(Permission.SYLLABUS_PUBLISH),
    asyncRoute(async (req, res) => {
      const versionId = readParam(req, 'versionId', req.correlationId);
      const body = parseBody(publishVersionSchema, req.body, req.correlationId);
      const published = await curriculumService.publishVersion(
        req.actor!,
        versionId,
        body.expectedLockVersion,
        req.correlationId,
      );
      res.json({ data: published });
    }),
  );

  // --------------------------------------------------------------------------
  // Structured Question Bank Routes (Phase 6)
  // --------------------------------------------------------------------------
  router.get(
    '/questions',
    asyncRoute(async (req, res) => {
      const diffQuery = typeof req.query.difficulty === 'string' ? req.query.difficulty : undefined;
      const difficulty =
        diffQuery && Object.values(QuestionDifficulty).includes(diffQuery as QuestionDifficulty)
          ? (diffQuery as QuestionDifficulty)
          : undefined;
      const statusQuery = typeof req.query.status === 'string' ? req.query.status : undefined;
      const status =
        statusQuery &&
        Object.values(QuestionVersionStatus).includes(statusQuery as QuestionVersionStatus)
          ? (statusQuery as QuestionVersionStatus)
          : undefined;
      const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;

      const page = await questionService.listQuestions({
        cursor: typeof req.query.cursor === 'string' ? req.query.cursor : undefined,
        limit,
        subjectId: typeof req.query.subjectId === 'string' ? req.query.subjectId : undefined,
        topicId: typeof req.query.topicId === 'string' ? req.query.topicId : undefined,
        difficulty,
        status,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        actor: req.actor,
      });
      res.json({ data: page });
    }),
  );

  router.post(
    '/questions',
    requirePermission(Permission.QUESTION_WRITE_DRAFT),
    asyncRoute(async (req, res) => {
      const body = parseBody(createQuestionSchema, req.body, req.correlationId);
      const created = await questionService.createQuestion(req.actor!, body, req.correlationId);
      res.status(201).json({ data: created });
    }),
  );

  router.get(
    '/questions/:questionId',
    asyncRoute(async (req, res) => {
      const questionId = readParam(req, 'questionId', req.correlationId);
      const data = await questionService.getQuestionDetail(
        questionId,
        req.actor,
        req.correlationId,
      );
      res.json({ data });
    }),
  );

  router.post(
    '/questions/:questionId/versions',
    requirePermission(Permission.QUESTION_WRITE_DRAFT),
    asyncRoute(async (req, res) => {
      const questionId = readParam(req, 'questionId', req.correlationId);
      const body = parseBody(createQuestionDraftSchema, req.body, req.correlationId);
      const draft = await questionService.createDraftVersion(
        req.actor!,
        questionId,
        body,
        req.correlationId,
      );
      res.status(201).json({ data: draft });
    }),
  );

  router.patch(
    '/question-versions/:versionId',
    requirePermission(Permission.QUESTION_WRITE_DRAFT),
    asyncRoute(async (req, res) => {
      const versionId = readParam(req, 'versionId', req.correlationId);
      const body = parseBody(updateQuestionDraftSchema, req.body, req.correlationId);
      const updated = await questionService.updateDraftVersion(
        req.actor!,
        versionId,
        body,
        req.correlationId,
      );
      res.json({ data: updated });
    }),
  );

  router.post(
    '/question-versions/:versionId/publish',
    requirePermission(Permission.QUESTION_PUBLISH),
    asyncRoute(async (req, res) => {
      const versionId = readParam(req, 'versionId', req.correlationId);
      const body = parseBody(publishVersionSchema, req.body, req.correlationId);
      const published = await questionService.publishVersion(
        req.actor!,
        versionId,
        body.expectedLockVersion,
        req.correlationId,
      );
      res.json({ data: published });
    }),
  );

  // --------------------------------------------------------------------------
  // Document Extraction & AI Classification Pipeline (Phase 7)
  // --------------------------------------------------------------------------
  router.get(
    '/extraction-jobs',
    requirePermission(Permission.EXTRACTION_READ),
    asyncRoute(async (req, res) => {
      const statusQuery = typeof req.query.status === 'string' ? req.query.status : undefined;
      const status =
        statusQuery &&
        Object.values(ExtractionJobStatus).includes(statusQuery as ExtractionJobStatus)
          ? (statusQuery as ExtractionJobStatus)
          : undefined;
      const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
      const page = await extractionService.listJobs(
        req.actor!,
        {
          cursor: typeof req.query.cursor === 'string' ? req.query.cursor : undefined,
          limit,
          subjectId: typeof req.query.subjectId === 'string' ? req.query.subjectId : undefined,
          status,
        },
        req.correlationId,
      );
      res.json({ data: page });
    }),
  );

  router.get(
    '/extraction-jobs/dead-letters',
    requirePermission(Permission.EXTRACTION_READ),
    asyncRoute(async (req, res) => {
      const records = await extractionService.listDeadLetters(req.actor!, req.correlationId);
      res.json({ data: records });
    }),
  );

  router.post(
    '/extraction-jobs',
    requirePermission(Permission.EXTRACTION_SUBMIT),
    asyncRoute(async (req, res) => {
      const body = parseBody(submitExtractionSchema, req.body, req.correlationId);
      const result = await extractionService.submitDocument(req.actor!, body, req.correlationId);
      res.status(result.deduplicated ? 200 : 202).json({ data: result });
    }),
  );

  router.get(
    '/extraction-jobs/:jobId',
    requirePermission(Permission.EXTRACTION_READ),
    asyncRoute(async (req, res) => {
      const jobId = readParam(req, 'jobId', req.correlationId);
      const detail = await extractionService.getJobDetail(req.actor!, jobId, req.correlationId);
      res.json({ data: detail });
    }),
  );

  router.post(
    '/extraction-jobs/:jobId/retry',
    requirePermission(Permission.EXTRACTION_SUBMIT),
    asyncRoute(async (req, res) => {
      const jobId = readParam(req, 'jobId', req.correlationId);
      const job = await extractionService.retryDeadLetter(req.actor!, jobId, req.correlationId);
      res.json({ data: job });
    }),
  );

  router.patch(
    '/extraction-segments/:segmentId/review',
    requirePermission(Permission.EXTRACTION_REVIEW),
    asyncRoute(async (req, res) => {
      const segmentId = readParam(req, 'segmentId', req.correlationId);
      const body = parseBody(reviewSegmentSchema, req.body, req.correlationId);
      const updated = await extractionService.reviewSegment(
        req.actor!,
        segmentId,
        body,
        req.correlationId,
      );
      res.json({ data: updated });
    }),
  );

  router.post(
    '/extraction-segments/:segmentId/promote',
    requirePermission(Permission.EXTRACTION_REVIEW),
    asyncRoute(async (req, res) => {
      const segmentId = readParam(req, 'segmentId', req.correlationId);
      const body = parseBody(promoteSegmentSchema, req.body, req.correlationId);
      const result = await extractionService.promoteSegmentToQuestion(
        req.actor!,
        segmentId,
        body,
        req.correlationId,
      );
      res.status(201).json({ data: result });
    }),
  );

  // --------------------------------------------------------------------------
  // Cloudinary Media Management Routes (Phase 8)
  // --------------------------------------------------------------------------
  router.get(
    '/media-assets',
    requirePermission(Permission.MEDIA_READ),
    asyncRoute(async (req, res) => {
      const statusQuery = typeof req.query.status === 'string' ? req.query.status : undefined;
      const status =
        statusQuery && Object.values(MediaAssetStatus).includes(statusQuery as MediaAssetStatus)
          ? (statusQuery as MediaAssetStatus)
          : undefined;
      const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
      const page = await mediaService.listAssets(
        req.actor!,
        {
          cursor: typeof req.query.cursor === 'string' ? req.query.cursor : undefined,
          limit,
          status,
          search: typeof req.query.search === 'string' ? req.query.search : undefined,
        },
        req.correlationId,
      );
      res.json({ data: page });
    }),
  );

  router.post(
    '/media-assets',
    requirePermission(Permission.MEDIA_UPLOAD),
    asyncRoute(async (req, res) => {
      const body = parseBody(uploadMediaSchema, req.body, req.correlationId);
      const result = await mediaService.enqueueAssetUpload(req.actor!, body, req.correlationId);
      res.status(result.reused ? 200 : 202).json({ data: result });
    }),
  );

  router.delete(
    '/media-assets/:assetId',
    requirePermission(Permission.MEDIA_DELETE),
    asyncRoute(async (req, res) => {
      const assetId = readParam(req, 'assetId', req.correlationId);
      await mediaService.deleteAsset(req.actor!, assetId, req.correlationId);
      res.status(204).end();
    }),
  );

  // --------------------------------------------------------------------------
  // Practice & CBT Engine Routes (Phase 9)
  // --------------------------------------------------------------------------
  router.get(
    '/cbt/configs',
    requirePermission(Permission.EXAM_PRACTICE),
    asyncRoute(async (req, res) => {
      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId : undefined;
      const configs = await cbtService.listExamConfigs(req.actor!, subjectId);
      res.json({ data: configs });
    }),
  );

  router.get(
    '/cbt/sessions',
    requirePermission(Permission.EXAM_PRACTICE),
    asyncRoute(async (req, res) => {
      const sessions = await cbtService.listStudentSessions(req.actor!, 20);
      res.json({ data: sessions });
    }),
  );

  router.post(
    '/cbt/sessions',
    requirePermission(Permission.EXAM_PRACTICE),
    asyncRoute(async (req, res) => {
      const body = parseBody(startExamSessionSchema, req.body, req.correlationId);
      const detail = await cbtService.startExamSession(req.actor!, body, req.correlationId);
      res.status(201).json({ data: detail });
    }),
  );

  router.get(
    '/cbt/sessions/:sessionId',
    requirePermission(Permission.EXAM_PRACTICE),
    asyncRoute(async (req, res) => {
      const sessionId = readParam(req, 'sessionId', req.correlationId);
      const detail = await cbtService.getSessionDetail(req.actor!, sessionId, req.correlationId);
      res.json({ data: detail });
    }),
  );

  router.put(
    '/cbt/sessions/:sessionId/answers',
    requirePermission(Permission.EXAM_PRACTICE),
    asyncRoute(async (req, res) => {
      const sessionId = readParam(req, 'sessionId', req.correlationId);
      const body = parseBody(saveExamAnswerSchema, req.body, req.correlationId);
      const result = await cbtService.saveAnswerIdempotent(
        req.actor!,
        { sessionId, ...body },
        req.correlationId,
      );
      res.json({ data: result });
    }),
  );

  router.post(
    '/cbt/sessions/:sessionId/submit',
    requirePermission(Permission.EXAM_PRACTICE),
    asyncRoute(async (req, res) => {
      const sessionId = readParam(req, 'sessionId', req.correlationId);
      const graded = await cbtService.finalizeSession(
        req.actor!,
        sessionId,
        false,
        req.correlationId,
      );
      res.json({ data: graded });
    }),
  );

  router.get(
    '/cbt/offline-packs/:subjectId',
    requirePermission(Permission.OFFLINE_SYNC),
    asyncRoute(async (req, res) => {
      const subjectId = readParam(req, 'subjectId', req.correlationId);
      const existingCount =
        typeof req.query.existingCount === 'string' ? Number(req.query.existingCount) : 0;
      const pack = await cbtService.exportOfflinePack(
        req.actor!,
        subjectId,
        Number.isFinite(existingCount) ? existingCount : 0,
        req.correlationId,
      );
      res.json({ data: pack });
    }),
  );

  // --------------------------------------------------------------------------
  // Historical Analytics Routes (Phase 10)
  // --------------------------------------------------------------------------
  router.get(
    '/analytics/subjects/:subjectId',
    requirePermission(Permission.ANALYTICS_READ),
    asyncRoute(async (req, res) => {
      const subjectId = readParam(req, 'subjectId', req.correlationId);
      const data = await analyticsService.getSubjectAnalytics(
        req.actor!,
        subjectId,
        req.correlationId,
      );
      res.json({ data });
    }),
  );

  router.post(
    '/analytics/subjects/:subjectId/recompute',
    requirePermission(Permission.ANALYTICS_COMPUTE),
    asyncRoute(async (req, res) => {
      const subjectId = readParam(req, 'subjectId', req.correlationId);
      const data = await analyticsService.recomputeSubjectAnalytics(
        req.actor!,
        subjectId,
        req.correlationId,
      );
      res.status(201).json({ data });
    }),
  );

  // --------------------------------------------------------------------------
  // Prediction Engine Routes (Phase 11)
  // --------------------------------------------------------------------------
  router.get(
    '/predictions/subjects/:subjectId',
    requirePermission(Permission.PREDICTION_READ),
    asyncRoute(async (req, res) => {
      const subjectId = readParam(req, 'subjectId', req.correlationId);
      const [latest, history] = await Promise.all([
        predictionService.getLatestPredictions(req.actor!, subjectId, req.correlationId),
        predictionService.listRunHistory(req.actor!, subjectId, req.correlationId),
      ]);
      res.json({ data: { latest, history } });
    }),
  );

  router.post(
    '/predictions/run',
    requirePermission(Permission.PREDICTION_RUN),
    asyncRoute(async (req, res) => {
      const body = parseBody(runPredictionSchema, req.body, req.correlationId);
      const result = await predictionService.runPredictionModel(
        req.actor!,
        body,
        req.correlationId,
      );
      res.status(201).json({ data: result });
    }),
  );

  // --------------------------------------------------------------------------
  // Student Mastery & Personalisation Routes (Phase 12)
  // --------------------------------------------------------------------------
  router.get(
    '/mastery/subjects/:subjectId',
    requirePermission(Permission.MASTERY_READ),
    asyncRoute(async (req, res) => {
      const subjectId = readParam(req, 'subjectId', req.correlationId);
      const strategyParam =
        req.query.strategy === 'bayesian_bkt' ? 'bayesian_bkt' : 'confidence_weighted';
      const overview = await masteryService.getStudentMasteryOverview(
        req.actor!,
        subjectId,
        strategyParam,
        req.correlationId,
      );
      res.json({ data: overview });
    }),
  );

  // --------------------------------------------------------------------------
  // Subscriptions, Payments & Webhooks (Phase 13)
  // --------------------------------------------------------------------------
  router.get(
    '/billing/plans',
    asyncRoute(async (_req, res) => {
      const plans = await billingService.listPlans();
      res.json({ data: plans });
    }),
  );

  router.get(
    '/billing/overview',
    requireAuth,
    asyncRoute(async (req, res) => {
      const overview = await billingService.getBillingOverview(req.actor!);
      res.json({ data: overview });
    }),
  );

  router.post(
    '/billing/checkout',
    requirePermission(Permission.BILLING_MANAGE),
    asyncRoute(async (req, res) => {
      const body = parseBody(checkoutInitSchema, req.body, req.correlationId);
      const origin = `${req.protocol}://${req.get('host') ?? 'localhost:3000'}`;
      const result = await billingService.initializeCheckout(
        req.actor!,
        {
          planCode: body.planCode,
          provider: body.provider,
          idempotencyKey: body.idempotencyKey,
          callbackUrl: body.callbackUrl ?? `${origin}/billing/callback`,
        },
        req.correlationId,
      );
      res.status(201).json({ data: result });
    }),
  );

  router.post(
    '/billing/subscription/cancel',
    requirePermission(Permission.BILLING_MANAGE),
    asyncRoute(async (req, res) => {
      const updated = await billingService.cancelSubscription(req.actor!, req.correlationId);
      res.json({ data: updated });
    }),
  );

  // Authoritative provider webhook endpoint (NO user auth; cryptographically verified via HMAC/hash)
  router.post(
    '/billing/webhooks/:provider',
    asyncRoute(async (req, res) => {
      const providerParam = readParam(req, 'provider', req.correlationId);
      const provider = providerParam === 'flutterwave' ? 'flutterwave' : 'paystack';
      const rawBody =
        (req as Request & { rawBody?: string }).rawBody ?? JSON.stringify(req.body ?? {});

      const headers: Record<string, string | undefined> = {
        'x-paystack-signature':
          typeof req.headers['x-paystack-signature'] === 'string'
            ? req.headers['x-paystack-signature']
            : undefined,
        'verif-hash':
          typeof req.headers['verif-hash'] === 'string' ? req.headers['verif-hash'] : undefined,
      };

      const outcome = await billingService.processProviderWebhook({
        provider,
        rawBody,
        headers,
        correlationId: req.correlationId,
      });
      res.json({ data: outcome });
    }),
  );

  // Sandbox webhook verification trigger (when live provider secrets are unset) — runs real HMAC signature verification
  router.post(
    '/billing/sandbox/confirm-webhook',
    requirePermission(Permission.BILLING_MANAGE),
    asyncRoute(async (req, res) => {
      const ref = typeof req.body?.providerReference === 'string' ? req.body.providerReference : '';
      const provider = req.body?.provider === 'flutterwave' ? 'flutterwave' : 'paystack';
      if (!ref) {
        throw new ValidationError('providerReference is required.', undefined, req.correlationId);
      }

      const rawPayload = JSON.stringify(
        provider === 'paystack'
          ? {
              event: 'charge.success',
              data: { id: `evt_${ref}`, reference: ref, status: 'success' },
            }
          : {
              event: 'charge.completed',
              data: { id: `evt_${ref}`, tx_ref: ref, status: 'successful' },
            },
      );

      const headers: Record<string, string | undefined> =
        provider === 'paystack'
          ? { 'x-paystack-signature': paymentProviders.getPaystackSandboxSignature(rawPayload) }
          : { 'verif-hash': paymentProviders.getFlutterwaveSandboxVerifHash() };

      const outcome = await billingService.processProviderWebhook({
        provider,
        rawBody: rawPayload,
        headers,
        correlationId: req.correlationId,
      });
      res.json({ data: outcome });
    }),
  );

  // --------------------------------------------------------------------------
  // Offline Outbox Sync Route (Phase 14)
  // --------------------------------------------------------------------------
  router.post(
    '/sync/batch',
    requirePermission(Permission.OFFLINE_SYNC),
    asyncRoute(async (req, res) => {
      const body = parseBody(offlineSyncBatchSchema, req.body, req.correlationId);
      const result = await offlineSyncService.processOutboxBatch(
        req.actor!,
        body.operations,
        req.correlationId,
      );
      res.json({ data: result });
    }),
  );

  // --------------------------------------------------------------------------
  // Notifications & Monitoring Routes (Phase 15)
  // --------------------------------------------------------------------------
  router.get(
    '/notifications',
    requirePermission(Permission.NOTIFICATION_READ),
    asyncRoute(async (req, res) => {
      const result = await notificationService.listUserNotifications(
        req.actor!,
        40,
        req.correlationId,
      );
      res.json({ data: result });
    }),
  );

  router.post(
    '/notifications/:notificationId/read',
    requirePermission(Permission.NOTIFICATION_READ),
    asyncRoute(async (req, res) => {
      const id = readParam(req, 'notificationId', req.correlationId);
      const updated = await notificationService.markNotificationRead(
        req.actor!,
        id,
        req.correlationId,
      );
      res.json({ data: updated });
    }),
  );

  router.get(
    '/monitoring/metrics',
    requirePermission(Permission.MONITORING_READ),
    asyncRoute(async (req, res) => {
      if (req.query.format === 'prometheus') {
        res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
        res.send(metrics.toPrometheusText());
        return;
      }

      const [queue, deliveryOverview] = await Promise.all([
        container.jobQueue.getHealth(),
        notificationService.listRecentDeliveries(req.actor!, 40, req.correlationId),
      ]);
      res.json({
        data: {
          storageBackend: container.storageBackend,
          queue,
          metrics: metrics.getSnapshot(),
          recentErrors: errorMonitor.listRecentErrors(15),
          totalCapturedErrors: errorMonitor.getTotalCapturedCount(),
          pendingOutboxCount: deliveryOverview.pendingOutboxCount,
          recentDeliveries: deliveryOverview.deliveries,
          notificationDeadLetters: deliveryOverview.deadLetters,
        },
      });
    }),
  );

  router.post(
    '/monitoring/outbox/flush',
    requirePermission(Permission.MONITORING_ADMIN),
    asyncRoute(async (req, res) => {
      const outcome = await notificationService.flushPendingOutbox(req.actor!, req.correlationId);
      res.json({ data: outcome });
    }),
  );

  router.post(
    '/monitoring/dlq/:deadLetterId/retry',
    requirePermission(Permission.MONITORING_ADMIN),
    asyncRoute(async (req, res) => {
      const deadLetterId = readParam(req, 'deadLetterId', req.correlationId);
      const requeued = await notificationService.retryDeadLetter(
        req.actor!,
        deadLetterId,
        req.correlationId,
      );
      res.json({ data: { requeued } });
    }),
  );

  return router;
}
