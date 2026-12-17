import type {
  AiClassificationProposal,
  ExtractionJob,
  ExtractionSegmentRecord,
} from '../../domain/extraction/entities.ts';
import type { LayoutSegment } from '../../domain/extraction/layout-segmenter.ts';
import type {
  ExtractionJobStatus,
  ExtractionSegmentReviewStatus,
} from '../../domain/extraction/state-machine.ts';
import type { CursorPage } from '../../domain/pagination/cursor.ts';
import type { ContentBlock } from '../../domain/questions/content-blocks.ts';
import type {
  OptionKey,
  QuestionDifficulty,
  QuestionOption,
} from '../../domain/questions/entities.ts';

export type ExtractionSupportedContentType =
  'text/plain' | 'text/markdown' | 'application/pdf' | 'image/png' | 'image/jpeg';

export interface OcrExtractionInput {
  readonly sourceFilename: string;
  readonly contentType: ExtractionSupportedContentType;
  readonly rawTextContent?: string;
  readonly base64ImagePayload?: string;
  readonly sourceBytes?: Uint8Array;
  readonly chunkSize: number;
}

export interface OcrSourceInspection {
  readonly contentType: ExtractionSupportedContentType;
  readonly byteSize: number;
  readonly pageCount: number;
  readonly sha256: string;
  readonly binaryBytes: Uint8Array | null;
}

export interface OcrExtractionResult {
  readonly pageCount: number;
  readonly segments: readonly LayoutSegment[];
}

export interface OcrProviderPort {
  readonly providerName: string;
  inspectSource(input: {
    readonly sourceFilename: string;
    readonly contentType: ExtractionSupportedContentType;
    readonly rawTextContent?: string;
    readonly base64ImagePayload?: string;
  }): OcrSourceInspection;
  extractDocument?(input: OcrExtractionInput): Promise<OcrExtractionResult>;
  extractAndSegment(input: OcrExtractionInput): Promise<readonly LayoutSegment[]>;
}

export interface DocumentStoragePort {
  saveSourceDocument(params: {
    readonly storageKey: string;
    readonly contentType: ExtractionSupportedContentType;
    readonly data: Uint8Array;
  }): Promise<{
    readonly storageKey: string;
    readonly byteSize: number;
    readonly sha256: string;
  }>;
  readSourceDocument(storageKey: string, expectedSha256?: string): Promise<Uint8Array | null>;
  deleteSourceDocument(storageKey: string): Promise<boolean>;
  listStorageKeys?(): Promise<readonly string[]>;
}

export interface AiClassificationTopicContext {
  readonly topicCode: string;
  readonly title: string;
  readonly objectives: readonly string[];
}

export interface AiClassifierPort {
  readonly providerName: string;
  classifySegment(params: {
    readonly subjectCode: string;
    readonly subjectName: string;
    readonly segment: LayoutSegment;
    readonly topics: readonly AiClassificationTopicContext[];
  }): Promise<AiClassificationProposal>;
}

export interface CreateExtractionJobInput {
  readonly subjectId: string;
  readonly syllabusVersionId: string | null;
  readonly idempotencyKey: string;
  readonly contentHash: string;
  readonly sourceFilename: string;
  readonly contentType: OcrExtractionInput['contentType'];
  readonly sourceByteSize: number;
  readonly pageCount?: number;
  readonly sourceStorageKey?: string | null;
  readonly examYear: number;
  readonly chunkSize: number;
  readonly concurrencyLimit: number;
  readonly maxAttempts: number;
  readonly createdBy: string;
}

export interface CreateExtractionSegmentInput {
  readonly jobId: string;
  readonly segmentIndex: number;
  readonly pageNumber: number;
  readonly boundingSummary: string;
  readonly rawText: string;
  readonly sourceBlocks: readonly ContentBlock[];
  readonly reconstructedBlocks: readonly ContentBlock[];
  readonly proposedOptions: readonly QuestionOption[];
  readonly proposedCorrectOption: OptionKey;
  readonly suggestedTopicCode: string | null;
  readonly matchedTopicId: string | null;
  readonly confidence: number;
  readonly difficulty: QuestionDifficulty;
  readonly rationale: string;
  readonly reviewStatus: ExtractionSegmentReviewStatus;
}

export interface ExtractionRepository {
  findJobById(jobId: string): Promise<ExtractionJob | null>;
  findJobByIdempotencyKey(idempotencyKey: string): Promise<ExtractionJob | null>;
  findLatestJobByContentHash(subjectId: string, contentHash: string): Promise<ExtractionJob | null>;
  listJobsPaginated(params: {
    readonly cursor?: string;
    readonly limit: number;
    readonly subjectId?: string;
    readonly status?: ExtractionJobStatus;
  }): Promise<CursorPage<ExtractionJob>>;
  createJob(input: CreateExtractionJobInput): Promise<ExtractionJob>;
  transitionJob(params: {
    readonly jobId: string;
    readonly nextStatus: ExtractionJobStatus;
    readonly totalSegments?: number;
    readonly processedSegments?: number;
    readonly lastCheckpointIndex?: number;
    readonly pageCount?: number;
    readonly attemptCount?: number;
    readonly errorMessage?: string | null;
  }): Promise<ExtractionJob>;
  replaceJobSegments(
    jobId: string,
    segments: readonly Omit<CreateExtractionSegmentInput, 'jobId'>[],
  ): Promise<readonly ExtractionSegmentRecord[]>;
  updateSegmentClassification(params: {
    readonly segmentId: string;
    readonly reconstructedBlocks: readonly ContentBlock[];
    readonly proposedOptions: readonly QuestionOption[];
    readonly proposedCorrectOption: OptionKey;
    readonly suggestedTopicCode: string | null;
    readonly matchedTopicId: string | null;
    readonly confidence: number;
    readonly difficulty: QuestionDifficulty;
    readonly rationale: string;
    readonly reviewStatus: ExtractionSegmentReviewStatus;
  }): Promise<ExtractionSegmentRecord>;
  listSegmentsByJob(jobId: string): Promise<readonly ExtractionSegmentRecord[]>;
  findSegmentById(segmentId: string): Promise<ExtractionSegmentRecord | null>;
  updateSegmentReview(params: {
    readonly segmentId: string;
    readonly reviewStatus: ExtractionSegmentReviewStatus;
    readonly reconstructedBlocks?: readonly ContentBlock[];
    readonly proposedOptions?: readonly QuestionOption[];
    readonly proposedCorrectOption?: OptionKey;
    readonly matchedTopicId?: string | null;
    readonly difficulty?: QuestionDifficulty;
    readonly reviewedBy: string;
    readonly promotedQuestionId?: string | null;
  }): Promise<ExtractionSegmentRecord>;
  listReferencedStorageKeys(): Promise<readonly string[]>;
}
