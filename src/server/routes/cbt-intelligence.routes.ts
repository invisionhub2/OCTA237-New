import { Router } from 'express';
import { z } from 'zod';
import type { ServerRuntimeContainer } from '../../application/ports/runtime.port.ts';
import { Permission } from '../../domain/auth/rbac.ts';
import { ExamMode } from '../../domain/cbt/entities.ts';
import { requirePermission } from '../middleware/request.middleware.ts';
import { asyncRoute, parseBody, readParam } from './route-helpers.ts';

const startExamSessionSchema = z.object({
  configId: z.string().uuid(),
  selectionSeed: z.string().trim().max(128).optional(),
  clientMode: z.enum(['online', 'offline']).optional(),
});

const createExamConfigSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(3)
    .max(80)
    .regex(/^[a-z0-9-]+$/i, 'Slug may contain only letters, numbers, and hyphens.'),
  title: z.string().trim().min(3).max(160),
  subjectId: z.string().uuid(),
  mode: z.nativeEnum(ExamMode).default(ExamMode.TIMED_MOCK),
  durationSeconds: z.number().int().min(60).max(14400),
  questionCount: z.number().int().min(1).max(200),
  passMarkPercent: z.number().int().min(0).max(100).default(50),
  topicFilterIds: z.array(z.string().uuid()).default([]),
  isDeterministicSeeded: z.boolean().default(true),
  isActive: z.boolean().default(true),
});

const updateExamConfigSchema = z.object({
  title: z.string().trim().min(3).max(160).optional(),
  mode: z.nativeEnum(ExamMode).optional(),
  durationSeconds: z.number().int().min(60).max(14400).optional(),
  questionCount: z.number().int().min(1).max(200).optional(),
  passMarkPercent: z.number().int().min(0).max(100).optional(),
  topicFilterIds: z.array(z.string().uuid()).optional(),
  isDeterministicSeeded: z.boolean().optional(),
  isActive: z.boolean().optional(),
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

export function createCbtIntelligenceRouter(container: ServerRuntimeContainer): Router {
  const router = Router();
  const { cbtService, analyticsService, predictionService, masteryService } = container;

  router.get(
    '/cbt/configs',
    requirePermission(Permission.EXAM_PRACTICE),
    asyncRoute(async (req, res) => {
      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId : undefined;
      const includeInactive = req.query.includeInactive === 'true';
      const configs = await cbtService.listExamConfigs(req.actor!, subjectId, includeInactive);
      res.json({ data: configs });
    }),
  );

  router.post(
    '/cbt/configs',
    requirePermission(Permission.CBT_ADMIN),
    asyncRoute(async (req, res) => {
      const body = parseBody(createExamConfigSchema, req.body, req.correlationId);
      const created = await cbtService.createExamConfig(req.actor!, body, req.correlationId);
      res.status(201).json({ data: created });
    }),
  );

  router.patch(
    '/cbt/configs/:configId',
    requirePermission(Permission.CBT_ADMIN),
    asyncRoute(async (req, res) => {
      const configId = readParam(req, 'configId', req.correlationId);
      const body = parseBody(updateExamConfigSchema, req.body, req.correlationId);
      const updated = await cbtService.updateExamConfig(
        req.actor!,
        configId,
        body,
        req.correlationId,
      );
      res.json({ data: updated });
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
    '/cbt/offline-packs',
    requirePermission(Permission.OFFLINE_SYNC),
    asyncRoute(async (req, res) => {
      const packs = await cbtService.listOfflinePacks(req.actor!);
      res.json({ data: packs });
    }),
  );

  router.get(
    '/cbt/offline-packs/:subjectId',
    requirePermission(Permission.OFFLINE_SYNC),
    asyncRoute(async (req, res) => {
      const subjectId = readParam(req, 'subjectId', req.correlationId);
      const pack = await cbtService.exportOfflinePack(req.actor!, subjectId, req.correlationId);
      res.json({ data: pack });
    }),
  );

  router.delete(
    '/cbt/offline-packs/:subjectId',
    requirePermission(Permission.OFFLINE_SYNC),
    asyncRoute(async (req, res) => {
      const subjectId = readParam(req, 'subjectId', req.correlationId);
      await cbtService.revokeOfflinePack(req.actor!, subjectId);
      res.status(204).end();
    }),
  );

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
      if (req.query.async === 'true') {
        const queued = await analyticsService.enqueueSubjectRecompute(
          req.actor!,
          subjectId,
          req.correlationId,
        );
        res.status(202).json({ data: queued });
        return;
      }
      const data = await analyticsService.recomputeSubjectAnalytics(
        req.actor!,
        subjectId,
        req.correlationId,
      );
      res.status(201).json({ data });
    }),
  );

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

  return router;
}
