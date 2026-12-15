export type QueueName =
  'extraction-jobs' | 'media-processing' | 'notifications-dispatch' | 'analytics-recompute';

export interface EnqueueJobOptions {
  readonly idempotencyKey: string;
  readonly attempts: number;
  readonly baseBackoffMs: number;
  readonly maxBackoffMs: number;
}

export interface QueuedJobContext<TPayload> {
  readonly queueName: QueueName;
  readonly jobId: string;
  readonly payload: TPayload;
  readonly attemptNumber: number;
  readonly maxAttempts: number;
}

export interface DeadLetterJobRecord {
  readonly id: string;
  readonly queueName: QueueName;
  readonly idempotencyKey: string;
  readonly payload: unknown;
  readonly errorMessage: string;
  readonly attemptsMade: number;
  readonly failedAt: string;
}

export interface JobQueueHealth {
  readonly backend: 'bullmq' | 'in-process';
  readonly activeWorkers: number;
  readonly deadLetterCount: number;
}

export interface JobDeadLetterRepository {
  recordDeadLetter(params: {
    readonly queueName: QueueName;
    readonly idempotencyKey: string;
    readonly payload: unknown;
    readonly errorMessage: string;
    readonly attemptsMade: number;
  }): Promise<DeadLetterJobRecord>;
  listDeadLetters(queueName?: QueueName): Promise<readonly DeadLetterJobRecord[]>;
  countPendingDeadLetters(): Promise<number>;
  consumeDeadLetterForRetry(deadLetterId: string): Promise<DeadLetterJobRecord | null>;
}

export interface JobQueuePort {
  readonly backend: 'bullmq' | 'in-process';
  registerWorker<TPayload>(
    queueName: QueueName,
    concurrency: number,
    handler: (ctx: QueuedJobContext<TPayload>) => Promise<void>,
  ): void;
  enqueue<TPayload>(
    queueName: QueueName,
    payload: TPayload,
    options: EnqueueJobOptions,
  ): Promise<{ readonly jobId: string; readonly deduplicated: boolean }>;
  listDeadLetters(queueName?: QueueName): Promise<readonly DeadLetterJobRecord[]>;
  retryDeadLetter(deadLetterId: string): Promise<boolean>;
  getHealth(): Promise<JobQueueHealth>;
  close(): Promise<void>;
}
