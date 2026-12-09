import { ConflictError } from '../errors/app-error.ts';

export enum ExtractionJobStatus {
  QUEUED = 'queued',
  INGESTING = 'ingesting',
  SEGMENTING = 'segmenting',
  CLASSIFYING = 'classifying',
  AWAITING_REVIEW = 'awaiting_review',
  COMPLETED = 'completed',
  FAILED_RETRYABLE = 'failed_retryable',
  DEAD_LETTER = 'dead_letter',
  CANCELLED = 'cancelled',
}

export enum ExtractionSegmentReviewStatus {
  AUTO_RECOMMENDED = 'auto_recommended',
  NEEDS_HUMAN_REVIEW = 'needs_human_review',
  APPROVED = 'approved',
  REJECTED = 'rejected',
  PROMOTED = 'promoted',
}

export const EXTRACTION_STATUS_LABELS: Readonly<Record<ExtractionJobStatus, string>> = {
  [ExtractionJobStatus.QUEUED]: 'Queued',
  [ExtractionJobStatus.INGESTING]: 'Ingesting',
  [ExtractionJobStatus.SEGMENTING]: 'Segmenting',
  [ExtractionJobStatus.CLASSIFYING]: 'Classifying',
  [ExtractionJobStatus.AWAITING_REVIEW]: 'Awaiting Review',
  [ExtractionJobStatus.COMPLETED]: 'Completed',
  [ExtractionJobStatus.FAILED_RETRYABLE]: 'Retrying',
  [ExtractionJobStatus.DEAD_LETTER]: 'Dead Letter',
  [ExtractionJobStatus.CANCELLED]: 'Cancelled',
};

const ALLOWED_TRANSITIONS: Readonly<Record<ExtractionJobStatus, ReadonlySet<ExtractionJobStatus>>> =
  {
    [ExtractionJobStatus.QUEUED]: new Set([
      ExtractionJobStatus.INGESTING,
      ExtractionJobStatus.FAILED_RETRYABLE,
      ExtractionJobStatus.CANCELLED,
    ]),
    [ExtractionJobStatus.INGESTING]: new Set([
      ExtractionJobStatus.SEGMENTING,
      ExtractionJobStatus.FAILED_RETRYABLE,
      ExtractionJobStatus.CANCELLED,
    ]),
    [ExtractionJobStatus.SEGMENTING]: new Set([
      ExtractionJobStatus.CLASSIFYING,
      ExtractionJobStatus.AWAITING_REVIEW,
      ExtractionJobStatus.FAILED_RETRYABLE,
      ExtractionJobStatus.CANCELLED,
    ]),
    [ExtractionJobStatus.CLASSIFYING]: new Set([
      ExtractionJobStatus.AWAITING_REVIEW,
      ExtractionJobStatus.COMPLETED,
      ExtractionJobStatus.FAILED_RETRYABLE,
      ExtractionJobStatus.DEAD_LETTER,
      ExtractionJobStatus.CANCELLED,
    ]),
    [ExtractionJobStatus.FAILED_RETRYABLE]: new Set([
      ExtractionJobStatus.QUEUED,
      ExtractionJobStatus.INGESTING,
      ExtractionJobStatus.SEGMENTING,
      ExtractionJobStatus.CLASSIFYING,
      ExtractionJobStatus.DEAD_LETTER,
      ExtractionJobStatus.CANCELLED,
    ]),
    [ExtractionJobStatus.AWAITING_REVIEW]: new Set([
      ExtractionJobStatus.COMPLETED,
      ExtractionJobStatus.CANCELLED,
    ]),
    [ExtractionJobStatus.COMPLETED]: new Set(),
    [ExtractionJobStatus.DEAD_LETTER]: new Set([ExtractionJobStatus.QUEUED]),
    [ExtractionJobStatus.CANCELLED]: new Set(),
  };

export function canTransitionExtractionJob(
  from: ExtractionJobStatus,
  to: ExtractionJobStatus,
): boolean {
  return ALLOWED_TRANSITIONS[from].has(to);
}

/**
 * Enforces explicit state machine invariants on extraction job lifecycle changes.
 */
export function assertExtractionTransition(
  jobId: string,
  from: ExtractionJobStatus,
  to: ExtractionJobStatus,
): ExtractionJobStatus {
  if (!canTransitionExtractionJob(from, to)) {
    throw new ConflictError(`Invalid extraction job state transition from '${from}' to '${to}'.`, {
      jobId,
      from,
      to,
    });
  }
  return to;
}

/**
 * Exponential backoff with full jitter for retryable extraction and media jobs.
 */
export function computeBackoffDelayMs(
  attempt: number,
  baseMs = 500,
  maxMs = 30_000,
  randomFn: () => number = Math.random,
): number {
  const safeAttempt = Math.max(1, Math.trunc(attempt));
  const exponential = Math.min(maxMs, baseMs * Math.pow(2, safeAttempt - 1));
  return Math.max(100, Math.round(exponential * (0.5 + randomFn() * 0.5)));
}
