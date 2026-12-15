import type {
  PaymentProviderKey,
  PaymentTransactionRecord,
  PlanCode,
  SubscriptionPlan,
  SubscriptionRecord,
  WebhookEventRecord,
} from '../../domain/billing/entities.ts';
import type { SubscriptionStatus } from '../../domain/billing/state-machine.ts';

export interface PaymentInitRequest {
  readonly email: string;
  readonly amountNgnKobo: number;
  readonly reference: string;
  readonly callbackUrl: string;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export interface PaymentInitResponse {
  readonly providerReference: string;
  readonly authorizationUrl: string;
  readonly providerMode: 'live' | 'sandbox';
}

export interface ParsedWebhookEvent {
  readonly externalEventId: string;
  readonly eventType: string;
  readonly providerReference: string;
  readonly isSuccessfulCharge: boolean;
  readonly amountNgnKobo: number | null;
  readonly currency: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export interface ProviderTransactionVerification {
  readonly verified: boolean;
  readonly amountNgnKobo: number | null;
  readonly currency: string | null;
  readonly status: string;
}

export interface PaymentProviderAdapter {
  readonly providerKey: PaymentProviderKey;
  isLiveConfigured(): boolean;
  initializeTransaction(request: PaymentInitRequest): Promise<PaymentInitResponse>;
  verifyWebhookSignature(
    rawBody: string,
    headers: Readonly<Record<string, string | undefined>>,
  ): boolean;
  parseWebhookPayload(rawBody: string): ParsedWebhookEvent;
  verifyTransaction(providerReference: string): Promise<ProviderTransactionVerification>;
}

export interface PaymentProviderRegistry {
  getProvider(key: PaymentProviderKey): PaymentProviderAdapter;
  isSandboxAllowed(): boolean;
  getPaystackSandboxSignature(rawBody: string): string;
  getFlutterwaveSandboxVerifHash(): string;
}

export interface BillingRepository {
  listPlans(): Promise<readonly SubscriptionPlan[]>;
  findPlanByCode(code: PlanCode): Promise<SubscriptionPlan | null>;
  findActiveOrLatestSubscription(userId: string): Promise<SubscriptionRecord | null>;
  listUserTransactions(
    userId: string,
    limit?: number,
  ): Promise<readonly PaymentTransactionRecord[]>;
  findTransactionByIdempotencyKey(idempotencyKey: string): Promise<PaymentTransactionRecord | null>;
  findTransactionByReference(providerReference: string): Promise<PaymentTransactionRecord | null>;
  createInitializedTransaction(params: {
    readonly userId: string;
    readonly provider: PaymentProviderKey;
    readonly idempotencyKey: string;
    readonly providerReference: string;
    readonly amountNgnKobo: number;
    readonly authorizationUrl: string;
    readonly metadata: Readonly<Record<string, unknown>>;
  }): Promise<PaymentTransactionRecord>;
  recordWebhookEventIfNew(params: {
    readonly provider: PaymentProviderKey;
    readonly externalEventId: string;
    readonly eventType: string;
    readonly signatureVerified: boolean;
    readonly rawPayload: string;
  }): Promise<{ readonly record: WebhookEventRecord; readonly isDuplicate: boolean }>;
  markWebhookProcessed(
    webhookId: string,
    status: WebhookEventRecord['processingStatus'],
    errorMessage?: string | null,
  ): Promise<void>;
  activateSubscriptionTransactionally(params: {
    readonly transactionId: string;
    readonly userId: string;
    readonly plan: SubscriptionPlan;
    readonly provider: PaymentProviderKey;
    readonly providerReference: string;
    readonly targetStatus: SubscriptionStatus;
  }): Promise<SubscriptionRecord>;
  cancelSubscription(userId: string): Promise<SubscriptionRecord>;
}
