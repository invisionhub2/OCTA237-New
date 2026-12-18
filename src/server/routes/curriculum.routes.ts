import { Router } from 'express';
import { z } from 'zod';
import type { ServerRuntimeContainer } from '../../application/ports/runtime.port.ts';
import { Permission } from '../../domain/auth/rbac.ts';
import { SubjectCategory } from '../../domain/curriculum/entities.ts';
import { requirePermission } from '../middleware/request.middleware.ts';
import { asyncRoute, parseBody, publishVersionSchema, readParam } from './route-helpers.ts';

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

export function createCurriculumRouter(container: ServerRuntimeContainer): Router {
  const router = Router();
  const { curriculumService, questionService } = container;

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
        actor: req.actor ?? null,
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

  return router;
}
