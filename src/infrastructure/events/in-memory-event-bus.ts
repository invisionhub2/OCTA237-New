import type { DomainEventHandler, EventBus } from '../../application/ports/event-bus.port.ts';
import type { Logger } from '../../application/ports/logger.port.ts';
import type { PlatformDomainEvent } from '../../domain/events/domain-event.ts';

/**
 * In-process asynchronous domain event bus for the Modular Monolith.
 * Handler failures are isolated and logged so they never corrupt committed state.
 */
export class InMemoryEventBus implements EventBus {
  private readonly handlers = new Map<string, Set<DomainEventHandler>>();
  private readonly logger: Logger;
  private readonly onEventPublished?: () => void;

  constructor(logger: Logger, onEventPublished?: () => void) {
    this.logger = logger;
    this.onEventPublished = onEventPublished;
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
    const subscribers = this.handlers.get(event.eventType);
    if (!subscribers || subscribers.size === 0) {
      return;
    }

    const executions = Array.from(subscribers).map(async (handler) => {
      try {
        await handler(event);
      } catch (error) {
        this.logger.error('Domain event handler failed', {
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
