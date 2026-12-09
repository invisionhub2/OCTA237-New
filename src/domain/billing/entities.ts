import type { SubscriptionStatus } from './state-machine.ts';

export type PaymentProviderKey = 'paystack' | 'flutterwave';
export type PlanCode = 'free' | 'utme_pro' | 'institutional';

export interface SubscriptionPlan {
  readonly id: string;
  readonly code: PlanCode;
  readonly name: string;
  readonly description: string;
  readonly priceNgnKobo: number;
  readonly billingIntervalDays: number;
  readonly maxOfflinePacks: number;
  readonly dailyCbtSessionLimit: number;
  readonly includesPredictions: boolean;
  readonly includesMasteryEngine: boolean;
  readonly offlineGraceDays: number;
  readonly isActive: boolean;
}

export interface SubscriptionRecord {
  readonly id: string;
  readonly userId: string;
  readonly planId: string;
  readonly planCode: PlanCode;
  readonly status: SubscriptionStatus;
  readonly provider: PaymentProviderKey | 'system';
  readonly providerSubscriptionCode: string | null;
  readonly currentPeriodStart: string;
  readonly currentPeriodEnd: string;
  readonly cancelAtPeriodEnd: boolean;
  readonly lockVersion: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface PaymentTransactionRecord {
  readonly id: string;
  readonly subscriptionId: string | null;
  readonly userId: string;
  readonly provider: PaymentProviderKey;
  readonly idempotencyKey: string;
  readonly providerReference: string;
  readonly amountNgnKobo: number;
  readonly currency: string;
  readonly status: 'INITIALIZED' | 'SUCCEEDED' | 'FAILED';
  readonly authorizationUrl: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface WebhookEventRecord {
  readonly id: string;
  readonly provider: PaymentProviderKey;
  readonly externalEventId: string;
  readonly eventType: string;
  readonly signatureVerified: boolean;
  readonly processingStatus: 'RECEIVED' | 'PROCESSED' | 'IGNORED_DUPLICATE' | 'FAILED';
  readonly rawPayload: string;
  readonly errorMessage: string | null;
  readonly receivedAt: string;
  readonly processedAt: string | null;
}

export interface EntitlementSnapshot {
  readonly userId: string;
  readonly planCode: PlanCode;
  readonly planName: string;
  readonly subscriptionStatus: SubscriptionStatus;
  readonly maxOfflinePacks: number;
  readonly dailyCbtSessionLimit: number;
  readonly includesPredictions: boolean;
  readonly includesMasteryEngine: boolean;
  readonly offlineTokenExpiresAt: string;
  readonly evaluatedAt: string;
  readonly serverSignature: string;
}
