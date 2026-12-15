import type { ContentBlock } from '../questions/content-blocks.ts';
import { QuestionDifficulty, type OptionKey, type QuestionOption } from '../questions/entities.ts';
import type { ExtractionJobStatus, ExtractionSegmentReviewStatus } from './state-machine.ts';

/**
 * Minimum AI confidence score required for automatic recommendation.
 * Items below this threshold are always routed to human-in-the-loop review.
 */
export const AUTO_RECOMMEND_CONFIDENCE_THRESHOLD = 0.82;

export interface AiClassificationProposal {
  readonly suggestedTopicCode: string;
  readonly confidence: number;
  readonly difficulty: QuestionDifficulty;
  readonly rationale: string;
  readonly reconstructedStem: string;
  readonly extractedLatex: readonly string[];
  readonly options: Readonly<Record<OptionKey, string>>;
  readonly suggestedCorrectOption: OptionKey;
}

export type ExtractionContentType =
  'text/plain' | 'text/markdown' | 'application/pdf' | 'image/png' | 'image/jpeg';

export interface ExtractionJob {
  readonly id: string;
  readonly subjectId: string;
  readonly syllabusVersionId: string | null;
  readonly idempotencyKey: string;
  readonly contentHash: string;
  readonly sourceFilename: string;
  readonly contentType: ExtractionContentType;
  readonly sourceByteSize: number;
  readonly pageCount: number;
  readonly sourceStorageKey: string | null;
  readonly examYear: number;
  readonly status: ExtractionJobStatus;
  readonly totalSegments: number;
  readonly processedSegments: number;
  readonly lastCheckpointIndex: number;
  readonly attemptCount: number;
  readonly maxAttempts: number;
  readonly chunkSize: number;
  readonly concurrencyLimit: number;
  readonly errorMessage: string | null;
  readonly createdBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ExtractionSegmentRecord {
  readonly id: string;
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
  readonly promotedQuestionId: string | null;
  readonly reviewedBy: string | null;
  readonly reviewedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}
