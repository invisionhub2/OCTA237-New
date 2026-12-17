import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, it } from 'node:test';
import type { AiClassifierPort } from '../../../application/ports/extraction.ports.ts';
import { LogLevel } from '../../../application/ports/logger.port.ts';
import { ExtractionService } from '../../../application/services/extraction.service.ts';
import { Role, type AuthenticatedActor } from '../../../domain/auth/rbac.ts';
import { InternalError, ValidationError } from '../../../domain/errors/app-error.ts';
import { ExtractionJobStatus } from '../../../domain/extraction/state-machine.ts';
import { QuestionDifficulty } from '../../../domain/questions/entities.ts';
import { InMemoryEventBus } from '../../events/in-memory-event-bus.ts';
import { ConsoleLogger } from '../../logging/console-logger.ts';
import {
  InMemoryAuditLogRepository,
  InMemoryCurriculumStore,
  InMemorySubjectRepository,
  InMemorySyllabusRepository,
} from '../../persistence/memory/in-memory.repositories.ts';
import {
  InMemoryExtractionRepository,
  InMemoryPhase68Store,
  InMemoryQuestionRepository,
} from '../../persistence/memory/phase6_8.memory-repositories.ts';
import { InProcessJobQueueAdapter } from '../../queue/in-process-job-queue.ts';
import { FilesystemDocumentStorageAdapter } from '../document-storage.adapter.ts';
import { LayoutOcrAdapter } from '../layout-ocr.adapter.ts';

function buildMinimalFlatePdf(lines: readonly string[]): Buffer {
  const streamOps = [
    'BT',
    '/F1 12 Tf',
    '50 750 Td',
    ...lines.map(
      (line, i) => `${i === 0 ? '' : '0 -18 Td '}(${line.replace(/[()\\]/g, '\\$&')}) Tj`,
    ),
    'ET',
  ].join('\n');
  const compressed = zlib.deflateSync(Buffer.from(streamOps, 'latin1'));
  return Buffer.from(
    [
      '%PDF-1.4\n',
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
      '2 0 obj\n<< /Type /Pages /Kids [4 0 R] /Count 1 >>\nendobj\n',
      `3 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`,
      compressed.toString('latin1'),
      '\nendstream\nendobj\n',
      '4 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 3 0 R >>\nendobj\n%%EOF\n',
    ].join(''),
    'latin1',
  );
}

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('Stage 4 — Durable Filesystem Document Storage & Reconciliation', () => {
  it('writes atomically, leaves zero temp staging files, verifies SHA-256 across fresh instances, and blocks traversal', async () => {
    const rootDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'octa-doc-storage-'));
    tempDirs.push(rootDir);

    const payload = new Uint8Array(Buffer.from('JAMB-PDF-BINARY-CONTENT-123456', 'utf8'));
    const expectedSha = crypto.createHash('sha256').update(payload).digest('hex');

    const writer = new FilesystemDocumentStorageAdapter(rootDir);
    const saved = await writer.saveSourceDocument({
      storageKey: 'MTH/2025/sample-exam.pdf',
      contentType: 'application/pdf',
      data: payload,
    });

    assert.equal(saved.storageKey, 'MTH/2025/sample-exam.pdf');
    assert.equal(saved.sha256, expectedSha);
    assert.equal(saved.byteSize, payload.byteLength);

    const dirEntries = await fs.promises.readdir(path.join(rootDir, 'MTH', '2025'));
    assert.deepEqual(dirEntries, ['sample-exam.pdf']);

    // Simulate process restart with a fresh adapter instance
    const reader = new FilesystemDocumentStorageAdapter(rootDir);
    const restored = await reader.readSourceDocument('MTH/2025/sample-exam.pdf', expectedSha);
    assert.ok(restored);
    assert.equal(Buffer.from(restored).toString('utf8'), 'JAMB-PDF-BINARY-CONTENT-123456');

    await assert.rejects(
      () => reader.readSourceDocument('MTH/2025/sample-exam.pdf', '0'.repeat(64)),
      InternalError,
    );

    await assert.rejects(
      () =>
        writer.saveSourceDocument({
          storageKey: '../outside/escape.pdf',
          contentType: 'application/pdf',
          data: payload,
        }),
      ValidationError,
    );

    await assert.rejects(() => reader.readSourceDocument('/etc/passwd'), ValidationError);
    await assert.rejects(() => reader.deleteSourceDocument('MTH\\..\\escape.pdf'), ValidationError);
  });

  it('cleans up newly saved storage bytes if createJob fails and detects missing artifacts during worker replay', async () => {
    const rootDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'octa-doc-worker-'));
    tempDirs.push(rootDir);

    const curriculum = new InMemoryCurriculumStore(true);
    const subjects = new InMemorySubjectRepository(curriculum);
    const syllabuses = new InMemorySyllabusRepository(curriculum);
    const phase68 = new InMemoryPhase68Store(curriculum, true);
    const extractionRepo = new InMemoryExtractionRepository(phase68);
    const questions = new InMemoryQuestionRepository(phase68);
    const auditLogs = new InMemoryAuditLogRepository();
    const logger = new ConsoleLogger(LogLevel.ERROR, { service: 'test', env: 'test' });
    const eventBus = new InMemoryEventBus(logger);
    const jobQueue = new InProcessJobQueueAdapter(logger);
    const documentStorage = new FilesystemDocumentStorageAdapter(rootDir);
    const ocrProvider = new LayoutOcrAdapter();

    const stubClassifier: AiClassifierPort = {
      providerName: 'stub-classifier',
      async classifySegment({ segment, topics }) {
        return {
          suggestedTopicCode: topics[0]?.topicCode ?? 'MTH-1',
          confidence: 0.92,
          difficulty: QuestionDifficulty.MEDIUM,
          rationale: 'Verified algebra.',
          reconstructedStem: segment.rawText,
          extractedLatex: [],
          options: { A: '1', B: '2', C: '3', D: '4' },
          suggestedCorrectOption: 'B',
        };
      },
    };

    const math = await subjects.findByCode('MTH');
    assert.ok(math);

    const reviewer: AuthenticatedActor = {
      id: crypto.randomUUID(),
      email: 'admin@jamb.local',
      role: Role.CURRICULUM_ADMIN,
      fullName: 'Curriculum Admin',
      isActive: true,
    };

    // 1. Partial failure rollback: createJob fails -> no orphan file left on disk
    const failingRepo = Object.create(extractionRepo) as InMemoryExtractionRepository;
    failingRepo.createJob = async () => {
      throw new InternalError('Simulated DB write failure');
    };
    const failingService = new ExtractionService({
      extractionRepo: failingRepo,
      subjects,
      syllabuses,
      questions,
      ocrProvider,
      aiClassifier: stubClassifier,
      documentStorage,
      jobQueue,
      auditLogs,
      eventBus,
      crypto: {
        hashPassword: async (p) => p,
        verifyPassword: async () => true,
        generateSessionToken: () => 'tok',
        hashSessionToken: (t) => t,
        generateId: () => crypto.randomUUID(),
      },
      logger,
    });

    const pdf1 = buildMinimalFlatePdf(['1. Solve x + 1 = 3.', 'A. 1', 'B. 2', 'C. 3', 'D. 4']);
    await assert.rejects(
      () =>
        failingService.submitDocument(
          reviewer,
          {
            subjectId: math.id,
            sourceFilename: 'rollback-test.pdf',
            contentType: 'application/pdf',
            base64ImagePayload: pdf1.toString('base64'),
            examYear: 2025,
          },
          'corr-rollback',
        ),
      /Simulated DB write failure/,
    );
    assert.deepEqual(await documentStorage.listStorageKeys(), []);

    // 2. Worker reloads source bytes from durable storage cleanly even without inline base64
    const service = new ExtractionService({
      extractionRepo,
      subjects,
      syllabuses,
      questions,
      ocrProvider,
      aiClassifier: stubClassifier,
      documentStorage,
      jobQueue,
      auditLogs,
      eventBus,
      crypto: {
        hashPassword: async (p) => p,
        verifyPassword: async () => true,
        generateSessionToken: () => 'tok',
        hashSessionToken: (t) => t,
        generateId: () => crypto.randomUUID(),
      },
      logger,
    });

    // Save document manually and create queued job with NO inline base64 in payload
    const pdf2 = buildMinimalFlatePdf(['1. What is 2 + 2?', 'A. 3', 'B. 4', 'C. 5', 'D. 6']);
    const pdf2Sha = crypto.createHash('sha256').update(pdf2).digest('hex');
    const saved2 = await documentStorage.saveSourceDocument({
      storageKey: 'MTH/2025/replay-test.pdf',
      contentType: 'application/pdf',
      data: pdf2,
    });
    const replayJob = await extractionRepo.createJob({
      subjectId: math.id,
      syllabusVersionId: null,
      idempotencyKey: 'replay-key-1',
      contentHash: pdf2Sha,
      sourceFilename: 'replay-test.pdf',
      contentType: 'application/pdf',
      sourceByteSize: pdf2.byteLength,
      pageCount: 1,
      sourceStorageKey: saved2.storageKey,
      examYear: 2025,
      chunkSize: 4,
      concurrencyLimit: 2,
      maxAttempts: 3,
      createdBy: reviewer.id,
    });

    await service.processExtractionJob({
      jobId: crypto.randomUUID(),
      queueName: 'extraction-jobs',
      attemptNumber: 1,
      maxAttempts: 3,
      payload: {
        jobId: replayJob.id,
        subjectId: math.id,
        syllabusVersionId: null,
        sourceFilename: 'replay-test.pdf',
        contentType: 'application/pdf',
        sourceStorageKey: saved2.storageKey,
        chunkSize: 4,
        concurrencyLimit: 2,
        correlationId: 'corr-replay',
      },
    });
    const afterReplay = await extractionRepo.findJobById(replayJob.id);
    assert.equal(afterReplay?.status, ExtractionJobStatus.AWAITING_REVIEW);

    // 3. Missing artifact on disk fails explicitly rather than silently falling back
    const missingJob = await extractionRepo.createJob({
      subjectId: math.id,
      syllabusVersionId: null,
      idempotencyKey: 'missing-key-1',
      contentHash: 'a'.repeat(64),
      sourceFilename: 'missing.pdf',
      contentType: 'application/pdf',
      sourceByteSize: 100,
      pageCount: 1,
      sourceStorageKey: 'MTH/2025/deleted-file.pdf',
      examYear: 2025,
      chunkSize: 4,
      concurrencyLimit: 2,
      maxAttempts: 3,
      createdBy: reviewer.id,
    });

    await assert.rejects(
      () =>
        service.processExtractionJob({
          jobId: crypto.randomUUID(),
          queueName: 'extraction-jobs',
          attemptNumber: 1,
          maxAttempts: 3,
          payload: {
            jobId: missingJob.id,
            subjectId: math.id,
            syllabusVersionId: null,
            sourceFilename: 'missing.pdf',
            contentType: 'application/pdf',
            sourceStorageKey: 'MTH/2025/deleted-file.pdf',
            chunkSize: 4,
            concurrencyLimit: 2,
            correlationId: 'corr-missing',
          },
        }),
      /missing from durable storage/i,
    );

    // 4. Orphan reconciliation removes unreferenced files while keeping active job files
    await documentStorage.saveSourceDocument({
      storageKey: 'MTH/2025/orphan-artifact.pdf',
      contentType: 'application/pdf',
      data: pdf1,
    });
    const reconciled = await service.reconcileOrphanedDocuments();
    assert.deepEqual(reconciled.deletedKeys, ['MTH/2025/orphan-artifact.pdf']);
    assert.deepEqual(await documentStorage.listStorageKeys(), ['MTH/2025/replay-test.pdf']);

    await jobQueue.close();
  });
});
