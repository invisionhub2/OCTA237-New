import { assertCan, Permission, type AuthenticatedActor } from '../../domain/auth/rbac.ts';
import type {
  EntitlementSnapshot,
  PaymentProviderKey,
  PaymentTransactionRecord,
  PlanCode,
  SubscriptionPlan,
  SubscriptionRecord,
} from '../../domain/billing/entities.ts';
import { evaluateServerEntitlements } from '../../domain/billing/entitlements.ts';
import { SubscriptionStatus } from '../../domain/billing/state-machine.ts';
import {
  AuthorizationError,
  NotFoundError,
  ValidationError,
} from '../../domain/errors/app-error.ts';
import type { AuditLogRepository } from '../ports/auth.repository.port.ts';
import type { BillingRepository, PaymentProviderRegistry } from '../ports/billing.port.ts';
import type { EventBus } from '../ports/event-bus.port.ts';
import type { SecurityCryptoPort } from '../ports/security.port.ts';

export class BillingService {
  private readonly billingRepo: BillingRepository;
  private readonly providers: PaymentProviderRegistry;
  private readonly auditLogs: AuditLogRepository;
  private readonly eventBus: EventBus;
  private readonly crypto: SecurityCryptoPort;

  constructor(deps: {
    readonly billingRepo: BillingRepository;
    readonly providers: PaymentProviderRegistry;
    readonly auditLogs: AuditLogRepository;
    readonly eventBus: EventBus;
    readonly crypto: SecurityCryptoPort;
  }) {
    this.billingRepo = deps.billingRepo;
    this.providers = deps.providers;
    this.auditLogs = deps.auditLogs;
    this.eventBus = deps.eventBus;
    this.crypto = deps.crypto;
  }

  public async listPlans(): Promise<readonly SubscriptionPlan[]> {
    return this.billingRepo.listPlans();
  }

  public async getBillingOverview(actor: AuthenticatedActor): Promise<{
    readonly plans: readonly SubscriptionPlan[];
    readonly subscription: SubscriptionRecord | null;
    readonly entitlements: EntitlementSnapshot;
    readonly transactions: readonly PaymentTransactionRecord[];
  }> {
    assertCan(actor, Permission.BILLING_READ_OWN);
    const [plans, subscription, transactions, entitlements] = await Promise.all([
      this.billingRepo.listPlans(),
      this.billingRepo.findActiveOrLatestSubscription(actor.id),
      this.billingRepo.listUserTransactions(actor.id, 20),
      this.getEntitlements(actor),
    ]);
    return { plans, subscription, entitlements, transactions };
  }

  public async getEntitlements(actor: AuthenticatedActor): Promise<EntitlementSnapshot> {
    const [plans, subscription] = await Promise.all([
      this.billingRepo.listPlans(),
      this.billingRepo.findActiveOrLatestSubscription(actor.id),
    ]);
    const planMap = new Map(plans.map((p) => [p.code, p]));
    return evaluateServerEntitlements({
      userId: actor.id,
      subscription,
      planByCode: planMap,
      signToken: (payload) => this.crypto.hashSessionToken(payload),
    });
  }

  public async initializeCheckout(
    actor: AuthenticatedActor,
    input: {
      readonly planCode: PlanCode;
      readonly provider: PaymentProviderKey;
      readonly idempotencyKey: string;
      readonly callbackUrl: string;
    },
    correlationId?: string,
  ): Promise<{
    readonly transaction: PaymentTransactionRecord;
    readonly providerMode: 'live' | 'sandbox';
  }> {
    assertCan(actor, Permission.BILLING_CHECKOUT, correlationId);
    if (input.planCode === 'free') {
      throw new ValidationError(
        'Free tier does not require paid checkout.',
        undefined,
        correlationId,
      );
    }

    const existingTx = await this.billingRepo.findTransactionByIdempotencyKey(input.idempotencyKey);
    if (existingTx) {
      if (existingTx.userId !== actor.id) {
        throw new AuthorizationError(
          'Idempotency key belongs to another user account.',
          correlationId,
        );
      }
      const mode = existingTx.metadata.providerMode === 'live' ? 'live' : 'sandbox';
      return { transaction: existingTx, providerMode: mode };
    }

    const plan = await this.billingRepo.findPlanByCode(input.planCode);
    if (!plan) {
      throw new NotFoundError('SubscriptionPlan', input.planCode, correlationId);
    }

    const adapter = this.providers.getProvider(input.provider);
    const reference = `JAMB-${input.provider.toUpperCase()}-${this.crypto.generateId().slice(0, 12)}`;

    const initialized = await adapter.initializeTransaction({
      email: actor.email,
      amountNgnKobo: plan.priceNgnKobo,
      reference,
      callbackUrl: input.callbackUrl,
      metadata: {
        userId: actor.id,
        planCode: plan.code,
      },
    });

    const transaction = await this.billingRepo.createInitializedTransaction({
      userId: actor.id,
      provider: input.provider,
      idempotencyKey: input.idempotencyKey,
      providerReference: initialized.providerReference,
      amountNgnKobo: plan.priceNgnKobo,
      authorizationUrl: initialized.authorizationUrl,
      metadata: {
        planCode: plan.code,
        providerMode: initialized.providerMode,
      },
    });

    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'billing.checkout_initialized',
      resourceType: 'payment_transaction',
      resourceId: transaction.id,
      correlationId: correlationId ?? null,
      metadata: {
        provider: input.provider,
        planCode: plan.code,
        amountNgnKobo: plan.priceNgnKobo,
        providerMode: initialized.providerMode,
      },
    });

    return { transaction, providerMode: initialized.providerMode };
  }

  /**
   * Authoritative webhook verification & persist-before-process deduplication pipeline.
   * Subscriptions are ONLY activated after cryptographic signature verification,
   * strict amount/currency validation, and (in live mode) provider transaction verify API confirmation.
   */
  public async processProviderWebhook(params: {
    readonly provider: PaymentProviderKey;
    readonly rawBody: string;
    readonly headers: Readonly<Record<string, string | undefined>>;
    readonly correlationId?: string;
  }): Promise<{
    readonly status: 'PROCESSED' | 'IGNORED_DUPLICATE';
    readonly subscriptionId: string | null;
  }> {
    const adapter = this.providers.getProvider(params.provider);
    const signatureValid = adapter.verifyWebhookSignature(params.rawBody, params.headers);
    if (!signatureValid) {
      throw new AuthorizationError(
        `Invalid webhook signature for provider '${params.provider}'.`,
        params.correlationId,
      );
    }

    const parsed = adapter.parseWebhookPayload(params.rawBody);

    const { record: webhookRecord, isDuplicate } = await this.billingRepo.recordWebhookEventIfNew({
      provider: params.provider,
      externalEventId: parsed.externalEventId,
      eventType: parsed.eventType,
      signatureVerified: true,
      rawPayload: params.rawBody,
    });

    if (isDuplicate && webhookRecord.processingStatus !== 'FAILED') {
      return { status: 'IGNORED_DUPLICATE', subscriptionId: null };
    }

    if (!parsed.isSuccessfulCharge) {
      await this.billingRepo.markWebhookProcessed(webhookRecord.id, 'PROCESSED');
      return { status: 'PROCESSED', subscriptionId: null };
    }

    const tx = await this.billingRepo.findTransactionByReference(parsed.providerReference);
    if (!tx) {
      await this.billingRepo.markWebhookProcessed(
        webhookRecord.id,
        'FAILED',
        `Transaction '${parsed.providerReference}' not found.`,
      );
      throw new NotFoundError('PaymentTransaction', parsed.providerReference, params.correlationId);
    }

    let authoritativeAmount = parsed.amountNgnKobo;
    let authoritativeCurrency = parsed.currency;

    if (adapter.isLiveConfigured()) {
      const verification = await adapter.verifyTransaction(parsed.providerReference);
      if (!verification.verified) {
        await this.billingRepo.markWebhookProcessed(
          webhookRecord.id,
          'FAILED',
          `Live provider verification returned status '${verification.status}'.`,
        );
        throw new ValidationError(
          'Provider transaction verification failed.',
          undefined,
          params.correlationId,
        );
      }
      authoritativeAmount = verification.amountNgnKobo ?? authoritativeAmount;
      authoritativeCurrency = verification.currency ?? authoritativeCurrency;
    }

    if (
      authoritativeCurrency &&
      authoritativeCurrency.toUpperCase() !== tx.currency.toUpperCase()
    ) {
      await this.billingRepo.markWebhookProcessed(
        webhookRecord.id,
        'FAILED',
        `Currency mismatch: expected ${tx.currency}, got ${authoritativeCurrency}.`,
      );
      throw new ValidationError(
        'Payment currency mismatch detected.',
        undefined,
        params.correlationId,
      );
    }

    if (authoritativeAmount === null || authoritativeAmount < tx.amountNgnKobo) {
      await this.billingRepo.markWebhookProcessed(
        webhookRecord.id,
        'FAILED',
        'Webhook paid amount is missing or less than initialized transaction amount.',
      );
      throw new ValidationError(
        'Payment amount verification failed.',
        undefined,
        params.correlationId,
      );
    }

    const planCode = (tx.metadata.planCode as PlanCode | undefined) ?? 'utme_pro';
    const plan = await this.billingRepo.findPlanByCode(planCode);
    if (!plan) {
      throw new NotFoundError('SubscriptionPlan', planCode, params.correlationId);
    }

    const sub = await this.billingRepo.activateSubscriptionTransactionally({
      transactionId: tx.id,
      userId: tx.userId,
      plan,
      provider: params.provider,
      providerReference: parsed.providerReference,
      targetStatus: SubscriptionStatus.ACTIVE,
    });

    await this.billingRepo.markWebhookProcessed(webhookRecord.id, 'PROCESSED');

    await this.eventBus.publish({
      eventId: this.crypto.generateId(),
      eventType: 'billing.subscription_activated',
      occurredAt: new Date().toISOString(),
      correlationId: params.correlationId,
      payload: {
        subscriptionId: sub.id,
        userId: sub.userId,
        planCode: sub.planCode,
        provider: params.provider,
        reference: parsed.providerReference,
      },
    });

    return { status: 'PROCESSED', subscriptionId: sub.id };
  }

  public async cancelSubscription(
    actor: AuthenticatedActor,
    correlationId?: string,
  ): Promise<SubscriptionRecord> {
    assertCan(actor, Permission.BILLING_CHECKOUT, correlationId);
    const updated = await this.billingRepo.cancelSubscription(actor.id);
    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'billing.subscription_cancelled',
      resourceType: 'subscription',
      resourceId: updated.id,
      correlationId: correlationId ?? null,
      metadata: { planCode: updated.planCode },
    });
    return updated;
  }
}
