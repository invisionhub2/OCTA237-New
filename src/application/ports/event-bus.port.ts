import type { DomainEvent, PlatformDomainEvent } from '../../domain/events/domain-event.ts';

export type DomainEventHandler<TEvent extends DomainEvent = PlatformDomainEvent> = (
  event: TEvent,
) => void | Promise<void>;

/**
 * Port for asynchronous domain event distribution across modules.
 * Allows swapping the in-process bus for a durable queue/broker without changing services.
 */
export interface EventBus {
  publish<TEvent extends PlatformDomainEvent>(event: TEvent): Promise<void>;
  subscribe<TType extends PlatformDomainEvent['eventType']>(
    eventType: TType,
    handler: DomainEventHandler<Extract<PlatformDomainEvent, { eventType: TType }>>,
  ): () => void;
}
