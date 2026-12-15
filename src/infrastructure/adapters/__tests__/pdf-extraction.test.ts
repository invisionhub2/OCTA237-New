import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { describe, it } from 'node:test';
import type { AiClassifierPort } from '../../../application/ports/extraction.ports.ts';
import { ExtractionService } from '../../../application/services/extraction.service.ts';
import { Role, type AuthenticatedActor } from '../../../domain/auth/rbac.ts';
import { ValidationError } from '../../../domain/errors/app-error.ts';
import { QuestionDifficulty } from '../../../domain/questions/entities.ts';
import { InMemoryAuditLogRepository } from '../../persistence/memory/in-memory.repositories.ts';
import {
  InMemoryCurriculumStore,
  InMemorySubjectRepository,
  InMemorySyllabusRepository,
} from '../../persistence/memory/in-memory.repositories.ts';
import {
  InMemoryExtractionRepository,
  InMemoryPhase68Store,
  InMemoryQuestionRepository,
} from '../../persistence/memory/phase6_8.memory-repositories.ts';
import { InMemoryEventBus } from '../../events/in-memory-event-bus.ts';
import { ConsoleLogger } from '../../logging/console-logger.ts';
import { LogLevel } from '../../../application/ports/logger.port.ts';
import { InProcessJobQueueAdapter } from '../../queue/in-process-job-queue.ts';
import { InMemoryDocumentStorageAdapter } from '../document-storage.adapter.ts';
import { extractTextFromPdfBuffer, LayoutOcrAdapter } from '../layout-ocr.adapter.ts';

function buildMinimalFlatePdf(pagesText: readonly string[][]): Buffer {
  const objects: string[] = [];
  // 1: Catalog, 2: Pages
  const pageObjNums: number[] = [];
  let nextObj = 3;

  const pageEntries: { pageObjNum: number; contentObjNum: number; compressed: Buffer }[] = [];
  for (const lines of pagesText) {
    const contentObjNum = nextObj++;
    const pageObjNum = nextObj++;
    pageObjNums.push(pageObjNum);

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
    pageEntries.push({ pageObjNum, contentObjNum, compressed });
  }

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>\nendobj\n`,
  );

  for (const entry of pageEntries) {
    objects.push(
      `${entry.contentObjNum} 0 obj\n<< /Length ${entry.compressed.length} /Filter /FlateDecode >>\nstream\n`,
    );
    objects.push(entry.compressed.toString('latin1'));
    objects.push('\nendstream\nendobj\n');
    objects.push(
      `${entry.pageObjNum} 0 obj\n<< /Type /Page /Parent 2 0 R /Contents ${entry.contentObjNum} 0 R >>\nendobj\n`,
    );
  }

  return Buffer.from(`%PDF-1.4\n${objects.join('')}\n%%EOF\n`, 'latin1');
}

describe('Stage 4 — PDF Extraction, Magic-Byte Validation & Document Provenance', () => {
  it('decompresses multi-page FlateDecode PDF streams and tracks accurate page numbers', async () => {
    const pdfBuf = buildMinimalFlatePdf([
      ['1. Solve for x if 2x + 4 = 12.', 'A. 2', 'B. 4', 'C. 6', 'D. 8'],
      ['2. Differentiate y = x^3 with respect to x.', 'A. x^2', 'B. 2x^2', 'C. 3x^2', 'D. 3x'],
    ]);

    const extracted = extractTextFromPdfBuffer(pdfBuf);
    assert.equal(extracted.pageCount, 2);
    assert.ok(extracted.text.includes('Solve for x if 2x + 4 = 12'));
    assert.ok(extracted.text.includes('Differentiate y = x^3'));

    const ocr = new LayoutOcrAdapter();
    const inspection = ocr.inspectSource({
      sourceFilename: 'jamb-math-2024.pdf',
      contentType: 'application/pdf',
      base64ImagePayload: pdfBuf.toString('base64'),
    });
    assert.equal(inspection.pageCount, 2);
    assert.equal(inspection.byteSize, pdfBuf.byteLength);
    assert.equal(inspection.sha256, crypto.createHash('sha256').update(pdfBuf).digest('hex'));

    const doc = await ocr.extractDocument({
      sourceFilename: 'jamb-math-2024.pdf',
      contentType: 'application/pdf',
      sourceBytes: pdfBuf,
      chunkSize: 120,
    });
    assert.equal(doc.pageCount, 2);
    assert.equal(doc.segments.length, 2);
    assert.equal(doc.segments[0]?.pageNumber, 1);
    assert.equal(doc.segments[1]?.pageNumber, 2);
    assert.equal(doc.segments[0]?.detectedOptions.B, '4');
    assert.equal(doc.segments[1]?.detectedOptions.C, '3x^2');
  });

  it('rejects non-PDF headers, corrupt PNG/JPEG magic bytes, and encrypted PDFs', () => {
    const ocr = new LayoutOcrAdapter();

    assert.throws(
      () =>
        ocr.inspectSource({
          sourceFilename: 'fake.pdf',
          contentType: 'application/pdf',
          base64ImagePayload: Buffer.from('not a pdf payload').toString('base64'),
        }),
      ValidationError,
    );

    assert.throws(
      () =>
        ocr.inspectSource({
          sourceFilename: 'fake.png',
          contentType: 'image/png',
          base64ImagePayload: Buffer.from('JPEGDATA').toString('base64'),
        }),
      ValidationError,
    );

    assert.throws(
      () =>
        ocr.inspectSource({
          sourceFilename: 'locked.pdf',
          contentType: 'application/pdf',
          base64ImagePayload: Buffer.from(
            '%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n2 0 obj\n<< /Filter /Standard /Encrypt 3 0 R >>\nendobj\n%%EOF',
            'latin1',
          ).toString('base64'),
        }),
      /Encrypted or password-protected/i,
    );
  });

  it('persists source PDF artifact bytes and propagates SHA-256 + page provenance into promoted questions', async () => {
    const pdfBuf = buildMinimalFlatePdf([
      ['1. Evaluate log10(1000).', 'A. 2', 'B. 3', 'C. 4', 'D. 10'],
    ]);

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
    const documentStorage = new InMemoryDocumentStorageAdapter();
    const ocrProvider = new LayoutOcrAdapter();

    const stubClassifier: AiClassifierPort = {
      providerName: 'stub-classifier',
      async classifySegment({ segment, topics }) {
        return {
          suggestedTopicCode: topics[0]?.topicCode ?? 'MTH-1',
          confidence: 0.91,
          difficulty: QuestionDifficulty.MEDIUM,
          rationale: 'Logarithm identity verification.',
          reconstructedStem: segment.rawText,
          extractedLatex: ['\\log_{10}(1000) = 3'],
          options: { A: '2', B: '3', C: '4', D: '10' },
          suggestedCorrectOption: 'B',
        };
      },
    };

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
    service.registerWorker();

    const math = await subjects.findByCode('MTH');
    assert.ok(math);

    const reviewer: AuthenticatedActor = {
      id: crypto.randomUUID(),
      email: 'reviewer@jamb.local',
      role: Role.CURRICULUM_ADMIN,
      fullName: 'Curriculum Reviewer',
      isActive: true,
    };

    const { job } = await service.submitDocument(
      reviewer,
      {
        subjectId: math.id,
        sourceFilename: 'UTME-2024-Math.pdf',
        contentType: 'application/pdf',
        base64ImagePayload: pdfBuf.toString('base64'),
        examYear: 2024,
      },
      'corr-pdf-01',
    );

    assert.equal(job.contentType, 'application/pdf');
    assert.equal(job.sourceByteSize, pdfBuf.byteLength);
    assert.ok(job.sourceStorageKey);

    const persistedBytes = await documentStorage.readSourceDocument(job.sourceStorageKey);
    assert.ok(persistedBytes);
    assert.equal(persistedBytes.byteLength, pdfBuf.byteLength);

    // Wait briefly for in-process queue completion
    let detail = await service.getJobDetail(reviewer, job.id, 'corr-pdf-01');
    for (let i = 0; i < 20 && detail.segments.length === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 25));
      detail = await service.getJobDetail(reviewer, job.id, 'corr-pdf-01');
    }

    assert.equal(detail.segments.length, 1);
    const segment = detail.segments[0]!;
    assert.equal(segment.pageNumber, 1);

    const promoted = await service.promoteSegmentToQuestion(
      reviewer,
      segment.id,
      { publishImmediately: true },
      'corr-pdf-02',
    );

    assert.ok(promoted.question.question.sourceProvenance.includes('UTME-2024-Math.pdf'));
    assert.ok(promoted.question.question.sourceProvenance.includes('Page 1'));
    assert.ok(
      promoted.question.question.sourceProvenance.includes(
        `sha256:${job.contentHash.slice(0, 12)}`,
      ),
    );

    await jobQueue.close();
  });
});
