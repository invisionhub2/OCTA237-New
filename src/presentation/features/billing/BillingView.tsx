import { CheckCircle2, CreditCard, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ClientGatewayError } from '../../../application/ports/browser-workspace.port.ts';
import type {
  EntitlementSnapshot,
  PaymentProviderKey,
  PaymentTransactionRecord,
  PlanCode,
  SubscriptionPlan,
  SubscriptionRecord,
} from '../../../domain/billing/entities.ts';
import { useBrowserServices } from '../../context/BrowserServicesContext.tsx';
import {
  Button,
  EmptyState,
  InlineAlert,
  Select,
  SkeletonRows,
} from '../../design-system/primitives.tsx';
import { useAuth } from '../auth/AuthContext.tsx';

function formatNaira(kobo: number): string {
  return `₦${(kobo / 100).toLocaleString('en-NG')}`;
}

export default function BillingView() {
  const { billing, offlineStorage } = useBrowserServices();
  const { user, openAuthModal } = useAuth();
  const [plans, setPlans] = useState<readonly SubscriptionPlan[]>([]);
  const [subscription, setSubscription] = useState<SubscriptionRecord | null>(null);
  const [entitlements, setEntitlements] = useState<EntitlementSnapshot | null>(null);
  const [transactions, setTransactions] = useState<readonly PaymentTransactionRecord[]>([]);
  const [provider, setProvider] = useState<PaymentProviderKey>('paystack');
  const [pendingTx, setPendingTx] = useState<PaymentTransactionRecord | null>(null);
  const [pendingTxMode, setPendingTxMode] = useState<'live' | 'sandbox' | null>(null);
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadBilling = useCallback(async () => {
    setLoading(true);
    try {
      if (!user) {
        const publicPlans = await billing.listBillingPlans();
        setPlans(publicPlans);
        return;
      }
      const overview = await billing.getBillingOverview();
      setPlans(overview.plans);
      setSubscription(overview.subscription);
      setEntitlements(overview.entitlements);
      setTransactions(overview.transactions);
      await offlineStorage.saveEntitlementSnapshot(overview.entitlements);
    } catch (err) {
      setErrorMsg(
        err instanceof ClientGatewayError ? err.message : 'Unable to load billing overview.',
      );
    } finally {
      setLoading(false);
    }
  }, [offlineStorage, user, billing]);

  useEffect(() => {
    let active = true;
    const req = user
      ? billing.getBillingOverview().then(async (overview) => {
          await offlineStorage.saveEntitlementSnapshot(overview.entitlements);
          return { mode: 'auth' as const, overview };
        })
      : billing.listBillingPlans().then((publicPlans) => ({
          mode: 'public' as const,
          publicPlans,
        }));

    void req
      .then((res) => {
        if (!active) {
          return;
        }
        if (res.mode === 'public') {
          setPlans(res.publicPlans);
        } else {
          setPlans(res.overview.plans);
          setSubscription(res.overview.subscription);
          setEntitlements(res.overview.entitlements);
          setTransactions(res.overview.transactions);
        }
      })
      .catch((err) => {
        if (active) {
          setErrorMsg(
            err instanceof ClientGatewayError ? err.message : 'Unable to load billing overview.',
          );
        }
      });

    return () => {
      active = false;
    };
  }, [offlineStorage, user, billing]);

  const handleCheckout = async (planCode: Exclude<PlanCode, 'free'>) => {
    if (!user) {
      openAuthModal();
      return;
    }
    setErrorMsg(null);
    setStatusMsg(null);
    setLoading(true);
    try {
      const res = await billing.initializeCheckout({
        planCode,
        provider,
        idempotencyKey: crypto.randomUUID(),
      });
      setPendingTx(res.transaction);
      setPendingTxMode(res.providerMode);
      setStatusMsg(
        `Checkout initialized (${res.providerMode} mode) for ref ${res.transaction.providerReference}. Entitlement activates strictly after verified provider webhook.`,
      );
      await loadBilling();
    } catch (err) {
      setErrorMsg(
        err instanceof ClientGatewayError ? err.message : 'Checkout initialization failed.',
      );
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmWebhook = async (tx: PaymentTransactionRecord) => {
    setErrorMsg(null);
    setStatusMsg(null);
    setLoading(true);
    try {
      const outcome = await billing.confirmSandboxWebhook({
        provider: tx.provider,
        providerReference: tx.providerReference,
      });
      setPendingTx(null);
      setPendingTxMode(null);
      setStatusMsg(
        `Webhook verified (${outcome.status}) — subscription activated transactionally.`,
      );
      await loadBilling();
    } catch (err) {
      setErrorMsg(err instanceof ClientGatewayError ? err.message : 'Webhook verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleCancel = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      await billing.cancelSubscription();
      setStatusMsg('Subscription cancelled.');
      await loadBilling();
    } catch (err) {
      setErrorMsg(
        err instanceof ClientGatewayError ? err.message : 'Unable to cancel subscription.',
      );
    } finally {
      setLoading(false);
    }
  };

  if (!user) {
    return (
      <EmptyState
        title="Sign in to manage subscriptions and entitlements"
        description="Server-evaluated access tiers, Paystack/Flutterwave checkout, and offline pack quotas require authentication."
        action={<Button onClick={openAuthModal}>Sign in</Button>}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
            Subscriptions &amp; Entitlements
          </h1>
          <p className="mt-1 text-sm text-muted">
            Provider-verified billing via Paystack or Flutterwave with HMAC webhook deduplication
            and server-signed offline quotas.
          </p>
        </div>

        <div className="w-56">
          <Select
            aria-label="Payment provider"
            value={provider}
            onChange={(e) => setProvider(e.target.value as PaymentProviderKey)}
          >
            <option value="paystack">Paystack (NGN)</option>
            <option value="flutterwave">Flutterwave (NGN)</option>
          </Select>
        </div>
      </div>

      {errorMsg ? <InlineAlert tone="error" message={errorMsg} /> : null}
      {statusMsg ? <InlineAlert tone="success" message={statusMsg} /> : null}

      {entitlements ? (
        <div className="grid gap-4 rounded-[var(--radius-surface)] border border-rule bg-surface p-5 sm:grid-cols-4">
          <div>
            <p className="text-xs text-muted">Active Plan</p>
            <p className="mt-1 text-base font-semibold text-ink">{entitlements.planName}</p>
            <p className="mt-0.5 font-mono text-xs text-accent">
              {entitlements.subscriptionStatus}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted">Daily CBT Limit</p>
            <p className="mt-1 font-mono text-xl font-bold text-ink tabular-nums">
              {entitlements.dailyCbtSessionLimit} / day
            </p>
          </div>
          <div>
            <p className="text-xs text-muted">Offline Subject Packs</p>
            <p className="mt-1 font-mono text-xl font-bold text-ink tabular-nums">
              Up to {entitlements.maxOfflinePacks}
            </p>
            <p className="mt-0.5 text-xs text-muted tabular-nums">
              Grace until {new Date(entitlements.offlineTokenExpiresAt).toLocaleDateString()}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted">Server Entitlement Digest</p>
            <p className="mt-1 truncate font-mono text-xs text-ink">
              {entitlements.serverSignature.slice(0, 18)}…
            </p>
            {subscription && subscription.status === 'ACTIVE' ? (
              <Button
                variant="secondary"
                size="sm"
                className="mt-2"
                onClick={() => void handleCancel()}
                disabled={loading}
              >
                Cancel plan
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {pendingTx && pendingTx.status === 'INITIALIZED' ? (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-surface)] border border-accent/30 bg-accent-tint/40 p-4">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-ink">
              Pending Checkout · {pendingTx.provider.toUpperCase()} ({pendingTx.providerReference})
            </p>
            <p className="text-xs text-ink-secondary">
              {pendingTxMode === 'sandbox'
                ? `In production, ${pendingTx.provider} posts a signed webhook to /api/v1/billing/webhooks/${pendingTx.provider}. Verify the sandbox webhook signature below to activate entitlement transactionally.`
                : `Complete payment on ${pendingTx.provider}; your subscription activates automatically once the signed provider webhook is verified.`}
            </p>
          </div>
          {pendingTxMode === 'sandbox' ? (
            <Button
              size="sm"
              onClick={() => void handleConfirmWebhook(pendingTx)}
              disabled={loading}
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Verify signed webhook &amp; activate
            </Button>
          ) : pendingTx.authorizationUrl ? (
            <a
              href={pendingTx.authorizationUrl}
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-[var(--radius-control)] bg-accent px-3.5 py-2 text-xs font-semibold text-white hover:opacity-95"
            >
              Continue to {pendingTx.provider} checkout
            </a>
          ) : null}
        </div>
      ) : null}

      {loading && plans.length === 0 ? (
        <SkeletonRows rows={3} columns={3} />
      ) : (
        <div className="grid gap-4 md:grid-cols-3">
          {plans.map((plan) => {
            const isCurrent = entitlements?.planCode === plan.code;
            return (
              <div
                key={plan.id}
                className={`flex flex-col justify-between rounded-[var(--radius-surface)] border p-5 space-y-4 ${
                  isCurrent ? 'border-accent bg-surface' : 'border-rule bg-surface'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold text-ink">{plan.name}</h2>
                    {isCurrent ? (
                      <CheckCircle2 className="h-4 w-4 text-accent" aria-hidden="true" />
                    ) : null}
                  </div>
                  <p className="font-mono text-2xl font-bold text-ink tabular-nums">
                    {plan.priceNgnKobo === 0 ? 'Free' : `${formatNaira(plan.priceNgnKobo)} / mo`}
                  </p>
                  <p className="text-xs leading-relaxed text-muted">{plan.description}</p>
                  <ul className="space-y-1 pt-2 text-xs text-ink-secondary tabular-nums">
                    <li>· {plan.dailyCbtSessionLimit} CBT mocks / day</li>
                    <li>· {plan.maxOfflinePacks} offline IndexedDB packs</li>
                    <li>· {plan.offlineGraceDays}-day offline entitlement grace</li>
                  </ul>
                </div>

                {plan.code === 'free' ? (
                  <Button variant="secondary" size="sm" disabled>
                    {isCurrent ? 'Current baseline' : 'Baseline tier'}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    disabled={loading}
                    onClick={() => void handleCheckout(plan.code as Exclude<PlanCode, 'free'>)}
                  >
                    <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                    {isCurrent ? 'Renew via ' + provider : 'Subscribe via ' + provider}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {transactions.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-ink">Append-Only Transaction Ledger</h2>
          <div className="overflow-x-auto rounded-[var(--radius-surface)] border border-rule bg-surface">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-rule bg-surface-subtle text-xs text-ink-secondary">
                  <th className="px-4 py-2.5 font-medium">Reference</th>
                  <th className="px-4 py-2.5 font-medium">Provider</th>
                  <th className="px-4 py-2.5 font-medium">Amount</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Recorded</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {transactions.map((tx) => (
                  <tr key={tx.id}>
                    <td className="px-4 py-3 font-mono text-xs text-ink">{tx.providerReference}</td>
                    <td className="px-4 py-3 text-xs capitalize text-ink-secondary">
                      {tx.provider}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs font-medium text-ink tabular-nums">
                      {formatNaira(tx.amountNgnKobo)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-ink">
                      {tx.status}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted tabular-nums">
                      {new Date(tx.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
