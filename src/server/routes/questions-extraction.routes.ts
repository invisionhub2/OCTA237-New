import { Router } from 'express';
import { z } from 'zod';
import type { ServerRuntimeContainer } from '../../application/ports/runtime.port.ts';
import { Permission } from '../../domain/auth/rbac.ts';
import { ExtractionJobStatus } from '../../domain/extraction/state-machine.ts';
import { MediaAssetStatus } from '../../domain/media/entities.ts';
import { QuestionDifficulty, QuestionVersionStatus } from '../../domain/questions/entities.ts';
import { requirePermission } from '../middleware/request.middleware.ts';
import {
  asyncRoute,
  contentBlockSchema,
  parseBody,
  publishVersionSchema,
  questionOptionSchema,
  readParam,
} from './route-helpers.ts';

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

export function createQuestionsExtractionRouter(container: ServerRuntimeContainer): Router {
  const router = Router();
  const { questionService, extractionService, mediaService } = container;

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

  return router;
}
