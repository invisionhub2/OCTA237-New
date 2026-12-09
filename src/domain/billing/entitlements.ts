import type {
  EntitlementSnapshot,
  PlanCode,
  SubscriptionPlan,
  SubscriptionRecord,
} from './entities.ts';
import { SubscriptionStatus } from './state-machine.ts';

export const DEFAULT_PLAN_DEFINITIONS: readonly Omit<SubscriptionPlan, 'id'>[] = [
  {
    code: 'free',
    name: 'Standard Candidate',
    description:
      'Core published syllabus explorer, diagnostic CBT drills, and 1 offline subject pack.',
    priceNgnKobo: 0,
    billingIntervalDays: 30,
    maxOfflinePacks: 1,
    dailyCbtSessionLimit: 5,
    includesPredictions: true,
    includesMasteryEngine: true,
    offlineGraceDays: 3,
    isActive: true,
  },
  {
    code: 'utme_pro',
    name: 'UTME Pro Intelligence',
    description:
      'Unlimited timed CBT mocks, full calibrated topic predictions, mastery tracking, and 6 offline packs.',
    priceNgnKobo: 250000, // NGN 2,500 / month
    billingIntervalDays: 30,
    maxOfflinePacks: 6,
    dailyCbtSessionLimit: 100,
    includesPredictions: true,
    includesMasteryEngine: true,
    offlineGraceDays: 14,
    isActive: true,
  },
  {
    code: 'institutional',
    name: 'School & Tutorial Centre',
    description:
      'Cohort diagnostics, unrestricted offline CBT packs, and administrative governance access.',
    priceNgnKobo: 1500000, // NGN 15,000 / month
    billingIntervalDays: 30,
    maxOfflinePacks: 20,
    dailyCbtSessionLimit: 500,
    includesPredictions: true,
    includesMasteryEngine: true,
    offlineGraceDays: 30,
    isActive: true,
  },
];

export function evaluateServerEntitlements(params: {
  readonly userId: string;
  readonly subscription: SubscriptionRecord | null;
  readonly planByCode: ReadonlyMap<PlanCode, SubscriptionPlan>;
  readonly signToken: (payload: string) => string;
  readonly nowMs?: number;
}): EntitlementSnapshot {
  const nowMs = params.nowMs ?? Date.now();
  const freePlan = params.planByCode.get('free')!;

  const isSubscriptionActive =
    params.subscription !== null &&
    (params.subscription.status === SubscriptionStatus.ACTIVE ||
      params.subscription.status === SubscriptionStatus.TRIALING) &&
    new Date(params.subscription.currentPeriodEnd).getTime() > nowMs;

  const effectivePlan =
    isSubscriptionActive && params.subscription
      ? (params.planByCode.get(params.subscription.planCode) ?? freePlan)
      : freePlan;

  const status =
    isSubscriptionActive && params.subscription
      ? params.subscription.status
      : (params.subscription?.status ?? SubscriptionStatus.ACTIVE);

  const graceMs = effectivePlan.offlineGraceDays * 24 * 60 * 60 * 1000;
  const offlineTokenExpiresAt = new Date(nowMs + graceMs).toISOString();
  const evaluatedAt = new Date(nowMs).toISOString();

  const payload = `${params.userId}:${effectivePlan.code}:${effectivePlan.maxOfflinePacks}:${offlineTokenExpiresAt}`;
  return {
    userId: params.userId,
    planCode: effectivePlan.code,
    planName: effectivePlan.name,
    subscriptionStatus: status,
    maxOfflinePacks: effectivePlan.maxOfflinePacks,
    dailyCbtSessionLimit: effectivePlan.dailyCbtSessionLimit,
    includesPredictions: effectivePlan.includesPredictions,
    includesMasteryEngine: effectivePlan.includesMasteryEngine,
    offlineTokenExpiresAt,
    evaluatedAt,
    serverSignature: params.signToken(payload),
  };
}
