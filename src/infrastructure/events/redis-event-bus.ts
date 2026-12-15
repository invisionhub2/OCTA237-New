import { Redis } from 'ioredis';
import type { DomainEventHandler, EventBus } from '../../application/ports/event-bus.port.ts';
import type { Logger } from '../../application/ports/logger.port.ts';
import type { PlatformDomainEvent } from '../../domain/events/domain-event.ts';

const DOMAIN_EVENT_CHANNEL = 'octa:domain_events';

/**
 * Redis Pub/Sub backed distributed domain event bus.
 * Broadcasts published domain events across application instances and isolates handler errors.
 */
export class RedisEventBus implements EventBus {
  private readonly handlers = new Map<string, Set<DomainEventHandler>>();
  private readonly pub: Redis;
  private readonly sub: Redis;
  private readonly logger: Logger;
  private readonly onEventPublished?: () => void;
  private readonly readyPromise: Promise<void>;
  private closed = false;

  constructor(redisUrl: string, logger: Logger, onEventPublished?: () => void) {
    this.logger = logger;
    this.onEventPublished = onEventPublished;
    this.pub = new Redis(redisUrl, {
      maxRetriesPerRequest: 2,
      connectTimeout: 5000,
      enableReadyCheck: true,
    });
    this.sub = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      connectTimeout: 5000,
      enableReadyCheck: true,
    });

    this.pub.on('error', (error) => {
      if (!this.closed) {
        this.logger.error('RedisEventBus publisher error', {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });
    this.sub.on('error', (error) => {
      if (!this.closed) {
        this.logger.error('RedisEventBus subscriber error', {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });

    this.sub.on('message', (channel, rawMessage) => {
      if (channel !== DOMAIN_EVENT_CHANNEL) {
        return;
      }
      void this.dispatchMessage(rawMessage);
    });

    this.readyPromise = this.sub
      .subscribe(DOMAIN_EVENT_CHANNEL)
      .then(() => undefined)
      .catch((error) => {
        this.logger.error('RedisEventBus failed initial channel subscription', {
          channel: DOMAIN_EVENT_CHANNEL,
          error: error instanceof Error ? error.message : String(error),
        });
      });
  }

  public subscribe<TType extends PlatformDomainEvent['eventType']>(
    eventType: TType,
    handler: DomainEventHandler<Extract<PlatformDomainEvent, { eventType: TType }>>,
  ): () => void {
    let set = this.handlers.get(eventType);
    if (set === undefined) {
      set = new Set();
      this.handlers.set(eventType, set);
    }
    const wrapped = handler as DomainEventHandler;
    set.add(wrapped);
    return () => {
      set.delete(wrapped);
    };
  }

  public async publish<TEvent extends PlatformDomainEvent>(event: TEvent): Promise<void> {
    this.onEventPublished?.();
    await this.readyPromise;
    try {
      await this.pub.publish(DOMAIN_EVENT_CHANNEL, JSON.stringify(event));
    } catch (error) {
      this.logger.error('Failed to publish domain event to Redis; falling back to local handlers', {
        eventType: event.eventType,
        eventId: event.eventId,
        correlationId: event.correlationId,
        error: error instanceof Error ? error.message : String(error),
      });
      await this.dispatchParsedEvent(event);
    }
  }

  public async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    await this.sub.unsubscribe(DOMAIN_EVENT_CHANNEL).catch(() => undefined);
    await Promise.all([
      this.sub.quit().catch(() => this.sub.disconnect()),
      this.pub.quit().catch(() => this.pub.disconnect()),
    ]);
  }

  private async dispatchMessage(rawMessage: string): Promise<void> {
    let parsed: PlatformDomainEvent;
    try {
      parsed = JSON.parse(rawMessage) as PlatformDomainEvent;
    } catch (error) {
      this.logger.error('Received malformed JSON domain event from Redis', {
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    await this.dispatchParsedEvent(parsed);
  }

  private async dispatchParsedEvent(event: PlatformDomainEvent): Promise<void> {
    const subscribers = this.handlers.get(event.eventType);
    if (!subscribers || subscribers.size === 0) {
      return;
    }

    const executions = Array.from(subscribers).map(async (handler) => {
      try {
        await handler(event);
      } catch (error) {
        this.logger.error('Distributed domain event handler failed', {
          eventType: event.eventType,
          eventId: event.eventId,
          correlationId: event.correlationId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });

    await Promise.all(executions);
  }
}
