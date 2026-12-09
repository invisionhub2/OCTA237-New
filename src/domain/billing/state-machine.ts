import { ConflictError } from '../errors/app-error.ts';

export enum SubscriptionStatus {
  PENDING = 'PENDING',
  TRIALING = 'TRIALING',
  ACTIVE = 'ACTIVE',
  PAST_DUE = 'PAST_DUE',
  CANCELLED = 'CANCELLED',
  EXPIRED = 'EXPIRED',
}

const ALLOWED_SUBSCRIPTION_TRANSITIONS: Readonly<
  Record<SubscriptionStatus, ReadonlySet<SubscriptionStatus>>
> = {
  [SubscriptionStatus.PENDING]: new Set([
    SubscriptionStatus.ACTIVE,
    SubscriptionStatus.TRIALING,
    SubscriptionStatus.EXPIRED,
    SubscriptionStatus.CANCELLED,
  ]),
  [SubscriptionStatus.TRIALING]: new Set([
    SubscriptionStatus.ACTIVE,
    SubscriptionStatus.PAST_DUE,
    SubscriptionStatus.CANCELLED,
    SubscriptionStatus.EXPIRED,
  ]),
  [SubscriptionStatus.ACTIVE]: new Set([
    SubscriptionStatus.PAST_DUE,
    SubscriptionStatus.CANCELLED,
    SubscriptionStatus.EXPIRED,
  ]),
  [SubscriptionStatus.PAST_DUE]: new Set([
    SubscriptionStatus.ACTIVE,
    SubscriptionStatus.CANCELLED,
    SubscriptionStatus.EXPIRED,
  ]),
  [SubscriptionStatus.CANCELLED]: new Set([SubscriptionStatus.ACTIVE]),
  [SubscriptionStatus.EXPIRED]: new Set([SubscriptionStatus.ACTIVE]),
};

export function assertSubscriptionTransition(
  subscriptionId: string,
  from: SubscriptionStatus,
  to: SubscriptionStatus,
): void {
  if (!ALLOWED_SUBSCRIPTION_TRANSITIONS[from].has(to)) {
    throw new ConflictError(
      `Invalid subscription state transition from '${from}' to '${to}' for subscription '${subscriptionId}'.`,
    );
  }
}
