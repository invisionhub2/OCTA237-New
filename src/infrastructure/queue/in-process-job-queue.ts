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

interface PendingTask<TPayload = unknown> {
  readonly jobId: string;
  readonly queueName: QueueName;
  readonly payload: TPayload;
  readonly options: EnqueueJobOptions;
  attempt: number;
}

interface WorkerRegistration {
  readonly concurrency: number;
  readonly handler: (ctx: QueuedJobContext<unknown>) => Promise<void>;
  activeCount: number;
  readonly queue: PendingTask[];
}

/**
 * Bounded in-process producer-consumer queue implementing the exact same JobQueuePort
 * contract as BullMqJobQueueAdapter when REDIS_URL is not configured in preview/tests.
 */
export class InProcessJobQueueAdapter implements JobQueuePort {
  public readonly backend = 'in-process' as const;
  private readonly workers = new Map<QueueName, WorkerRegistration>();
  private readonly seenKeys = new Map<string, string>();
  private readonly deadLetters = new Map<string, DeadLetterJobRecord>();
  private readonly deadLetterRepo: JobDeadLetterRepository | null;
  private readonly requirePersistentDlq: boolean;
  private readonly logger: Logger;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();

  constructor(
    logger: Logger,
    deadLetterRepo?: JobDeadLetterRepository,
    options?: { readonly requirePersistentDlq?: boolean },
  ) {
    this.logger = logger;
    this.deadLetterRepo = deadLetterRepo ?? null;
    this.requirePersistentDlq = options?.requirePersistentDlq ?? false;
    if (this.requirePersistentDlq && !this.deadLetterRepo) {
      throw new ConfigurationError(
        'Persistent JobDeadLetterRepository is required when requirePersistentDlq is enabled.',
      );
    }
  }

  public registerWorker<TPayload>(
    queueName: QueueName,
    concurrency: number,
    handler: (ctx: QueuedJobContext<TPayload>) => Promise<void>,
  ): void {
    this.workers.set(queueName, {
      concurrency: Math.max(1, concurrency),
      handler: handler as (ctx: QueuedJobContext<unknown>) => Promise<void>,
      activeCount: 0,
      queue: [],
    });
  }

  public async enqueue<TPayload>(
    queueName: QueueName,
    payload: TPayload,
    options: EnqueueJobOptions,
  ): Promise<{ readonly jobId: string; readonly deduplicated: boolean }> {
    const compositeKey = `${queueName}:${options.idempotencyKey}`;
    const existingId = this.seenKeys.get(compositeKey);
    if (existingId) {
      return { jobId: existingId, deduplicated: true };
    }

    const jobId = crypto.randomUUID();
    this.seenKeys.set(compositeKey, jobId);

    const registration = this.workers.get(queueName);
    if (!registration) {
      return { jobId, deduplicated: false };
    }

    registration.queue.push({
      jobId,
      queueName,
      payload,
      options,
      attempt: 1,
    });
    this.scheduleDrain(queueName);
    return { jobId, deduplicated: false };
  }

  public async listDeadLetters(queueName?: QueueName): Promise<readonly DeadLetterJobRecord[]> {
    if (this.deadLetterRepo) {
      return this.deadLetterRepo.listDeadLetters(queueName);
    }
    const list = Array.from(this.deadLetters.values());
    return queueName ? list.filter((d) => d.queueName === queueName) : list;
  }

  public async retryDeadLetter(deadLetterId: string): Promise<boolean> {
    let dlq: DeadLetterJobRecord | null;
    if (this.deadLetterRepo) {
      dlq = await this.deadLetterRepo.consumeDeadLetterForRetry(deadLetterId);
    } else {
      dlq = this.deadLetters.get(deadLetterId) ?? null;
      if (dlq) {
        this.deadLetters.delete(deadLetterId);
      }
    }
    if (!dlq) {
      return false;
    }
    await this.enqueue(dlq.queueName, dlq.payload, {
      idempotencyKey: `${dlq.idempotencyKey}:retry:${Date.now()}`,
      attempts: 3,
      baseBackoffMs: 400,
      maxBackoffMs: 12_000,
    });
    return true;
  }

  public async getHealth(): Promise<JobQueueHealth> {
    const deadLetterCount = this.deadLetterRepo
      ? await this.deadLetterRepo.countPendingDeadLetters()
      : this.deadLetters.size;
    return {
      backend: 'in-process',
      activeWorkers: this.workers.size,
      deadLetterCount,
    };
  }

  public async close(): Promise<void> {
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }

  private scheduleDrain(queueName: QueueName): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      void this.drain(queueName);
    }, 10);
    this.timers.add(timer);
  }

  private async drain(queueName: QueueName): Promise<void> {
    const reg = this.workers.get(queueName);
    if (!reg) {
      return;
    }

    while (reg.activeCount < reg.concurrency && reg.queue.length > 0) {
      const task = reg.queue.shift();
      if (!task) {
        break;
      }
      reg.activeCount += 1;

      void (async () => {
        try {
          await reg.handler({
            queueName: task.queueName,
            jobId: task.jobId,
            payload: task.payload,
            attemptNumber: task.attempt,
            maxAttempts: task.options.attempts,
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Worker task failed';
          if (task.attempt < task.options.attempts) {
            const delayMs = computeBackoffDelayMs(
              task.attempt,
              task.options.baseBackoffMs,
              task.options.maxBackoffMs,
            );
            task.attempt += 1;
            const retryTimer = setTimeout(() => {
              this.timers.delete(retryTimer);
              reg.queue.push(task);
              void this.drain(queueName);
            }, delayMs);
            this.timers.add(retryTimer);
          } else {
            if (this.deadLetterRepo) {
              await this.deadLetterRepo.recordDeadLetter({
                queueName: task.queueName,
                idempotencyKey: task.options.idempotencyKey,
                payload: task.payload,
                errorMessage: message,
                attemptsMade: task.attempt,
              });
            } else {
              const dlqId = crypto.randomUUID();
              this.deadLetters.set(dlqId, {
                id: dlqId,
                queueName: task.queueName,
                idempotencyKey: task.options.idempotencyKey,
                payload: task.payload,
                errorMessage: message,
                attemptsMade: task.attempt,
                failedAt: new Date().toISOString(),
              });
            }
            this.logger.error('In-process queue moved job to dead-letter store', {
              queueName: task.queueName,
              jobId: task.jobId,
              errorMessage: message,
            });
          }
        } finally {
          reg.activeCount -= 1;
          if (reg.queue.length > 0) {
            this.scheduleDrain(queueName);
          }
        }
      })();
    }
  }
}
