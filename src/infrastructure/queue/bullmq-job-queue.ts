import { Queue, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import crypto from 'node:crypto';
import type {
  DeadLetterJobRecord,
  EnqueueJobOptions,
  JobDeadLetterRepository,
  JobQueueHealth,
  JobQueuePort,
  QueueName,
  QueuedJobContext,
} from '../../application/ports/job-queue.port.ts';
import type { Logger } from '../../application/ports/logger.port.ts';
import { ConfigurationError } from '../../domain/errors/app-error.ts';
import { computeBackoffDelayMs } from '../../domain/extraction/state-machine.ts';

/**
 * Production BullMQ + Redis producer-consumer adapter with configurable
 * bounded concurrency, exponential backoff with jitter, idempotency keys,
 * and persistent dead-letter storage.
 */
export class BullMqJobQueueAdapter implements JobQueuePort {
  public readonly backend = 'bullmq' as const;
  private readonly connection: Redis;
  private readonly queues = new Map<QueueName, Queue>();
  private readonly workers: Worker[] = [];
  private readonly deadLetterRepo: JobDeadLetterRepository | null;
  private readonly fallbackDeadLetters = new Map<string, DeadLetterJobRecord>();
  private readonly requirePersistentDlq: boolean;
  private readonly logger: Logger;

  constructor(
    redisUrl: string,
    logger: Logger,
    deadLetterRepo?: JobDeadLetterRepository,
    options?: { readonly requirePersistentDlq?: boolean },
  ) {
    this.logger = logger;
    this.deadLetterRepo = deadLetterRepo ?? null;
    this.requirePersistentDlq = options?.requirePersistentDlq ?? false;
    if (this.requirePersistentDlq && !this.deadLetterRepo) {
      throw new ConfigurationError(
        'Persistent JobDeadLetterRepository is required in strict production mode for BullMQ dead-letter handling.',
        { key: 'DATABASE_URL' },
      );
    }
    this.connection = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });
  }

  private getOrCreateQueue(queueName: QueueName): Queue {
    let queue = this.queues.get(queueName);
    if (!queue) {
      queue = new Queue(queueName, { connection: this.connection });
      this.queues.set(queueName, queue);
    }
    return queue;
  }

  public registerWorker<TPayload>(
    queueName: QueueName,
    concurrency: number,
    handler: (ctx: QueuedJobContext<TPayload>) => Promise<void>,
  ): void {
    this.getOrCreateQueue(queueName);
    const worker = new Worker<TPayload>(
      queueName,
      async (job: Job<TPayload>) => {
        await handler({
          queueName,
          jobId: job.id ?? crypto.randomUUID(),
          payload: job.data,
          attemptNumber: job.attemptsMade + 1,
          maxAttempts: job.opts.attempts ?? 3,
        });
      },
      {
        connection: this.connection.duplicate(),
        concurrency: Math.max(1, concurrency),
        settings: {
          backoffStrategy: (attemptsMade: number) =>
            computeBackoffDelayMs(attemptsMade, 500, 20_000),
        },
      },
    );

    worker.on('failed', (job, err) => {
      if (!job) {
        return;
      }
      const maxAttempts = job.opts.attempts ?? 3;
      if (job.attemptsMade >= maxAttempts) {
        const recordParams = {
          queueName,
          idempotencyKey: job.id ?? crypto.randomUUID(),
          payload: job.data,
          errorMessage: err.message,
          attemptsMade: job.attemptsMade,
        };

        if (this.deadLetterRepo) {
          void this.deadLetterRepo.recordDeadLetter(recordParams).catch((dlqErr) => {
            this.logger.error('Failed to persist BullMQ dead-letter job record', {
              queueName,
              jobId: job.id,
              error: dlqErr instanceof Error ? dlqErr.message : String(dlqErr),
            });
          });
        } else {
          const dlqId = crypto.randomUUID();
          this.fallbackDeadLetters.set(dlqId, {
            id: dlqId,
            ...recordParams,
            failedAt: new Date().toISOString(),
          });
        }

        this.logger.error('BullMQ job moved to dead-letter log', {
          queueName,
          jobId: job.id,
          attemptsMade: job.attemptsMade,
          errorMessage: err.message,
        });
      }
    });

    this.workers.push(worker);
  }

  public async enqueue<TPayload>(
    queueName: QueueName,
    payload: TPayload,
    options: EnqueueJobOptions,
  ): Promise<{ readonly jobId: string; readonly deduplicated: boolean }> {
    const queue = this.getOrCreateQueue(queueName);
    const existing = await queue.getJob(options.idempotencyKey);
    if (existing) {
      return { jobId: existing.id ?? options.idempotencyKey, deduplicated: true };
    }

    const job = await queue.add(queueName, payload, {
      jobId: options.idempotencyKey,
      attempts: options.attempts,
      backoff: { type: 'custom' },
      removeOnComplete: 200,
      removeOnFail: 200,
    });

    return { jobId: job.id ?? options.idempotencyKey, deduplicated: false };
  }

  public async listDeadLetters(queueName?: QueueName): Promise<readonly DeadLetterJobRecord[]> {
    if (this.deadLetterRepo) {
      return this.deadLetterRepo.listDeadLetters(queueName);
    }
    const list = Array.from(this.fallbackDeadLetters.values());
    return queueName ? list.filter((d) => d.queueName === queueName) : list;
  }

  public async retryDeadLetter(deadLetterId: string): Promise<boolean> {
    let record: DeadLetterJobRecord | null;
    if (this.deadLetterRepo) {
      record = await this.deadLetterRepo.consumeDeadLetterForRetry(deadLetterId);
    } else {
      record = this.fallbackDeadLetters.get(deadLetterId) ?? null;
      if (record) {
        this.fallbackDeadLetters.delete(deadLetterId);
      }
    }
    if (!record) {
      return false;
    }

    await this.enqueue(record.queueName, record.payload, {
      idempotencyKey: `${record.idempotencyKey}:retry:${Date.now()}`,
      attempts: 3,
      baseBackoffMs: 500,
      maxBackoffMs: 20_000,
    });
    return true;
  }

  public async getHealth(): Promise<JobQueueHealth> {
    const deadLetterCount = this.deadLetterRepo
      ? await this.deadLetterRepo.countPendingDeadLetters()
      : this.fallbackDeadLetters.size;
    return {
      backend: 'bullmq',
      activeWorkers: this.workers.length,
      deadLetterCount,
    };
  }

  public async close(): Promise<void> {
    await Promise.all(this.workers.map((w) => w.close()));
    await Promise.all(Array.from(this.queues.values()).map((q) => q.close()));
    await this.connection.quit().catch(() => {
      this.connection.disconnect();
    });
  }
}
