import crypto from 'node:crypto';
import type {
  ParsedWebhookEvent,
  PaymentInitRequest,
  PaymentInitResponse,
  PaymentProviderAdapter,
  PaymentProviderRegistry,
  ProviderTransactionVerification,
} from '../../application/ports/billing.port.ts';
import type { Logger } from '../../application/ports/logger.port.ts';
import type { PaymentProviderKey } from '../../domain/billing/entities.ts';
import {
  AuthorizationError,
  ConfigurationError,
  ExternalServiceError,
  ValidationError,
} from '../../domain/errors/app-error.ts';
import type { ServerRawEnvSource } from '../config/server-env.ts';

function timingSafeHexEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a.toLowerCase(), 'utf8');
  const bufB = Buffer.from(b.toLowerCase(), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function defaultStrictProduction(): boolean {
  const env = process.env.NODE_ENV?.trim().toLowerCase();
  return env === 'production' || env === 'staging';
}

/**
 * Paystack Payment Adapter (Adapter Pattern).
 * Uses real Paystack Initialize & Verify APIs when PAYSTACK_SECRET_KEY is configured, and
 * validates x-paystack-signature using HMAC-SHA512 + timingSafeEqual.
 * Never falls back to dev-sandbox secrets in production/staging.
 */
export class PaystackAdapter implements PaymentProviderAdapter {
  public readonly providerKey = 'paystack' as const;
  private readonly secretKey: string;
  private readonly webhookSecret: string;
  private readonly strictProduction: boolean;
  private readonly logger: Logger;

  constructor(
    logger: Logger,
    strictProduction = defaultStrictProduction(),
    rawEnv: ServerRawEnvSource = process.env,
  ) {
    this.strictProduction = strictProduction;
    this.secretKey = rawEnv.PAYSTACK_SECRET_KEY?.trim() ?? '';
    const configuredWebhookSecret = rawEnv.PAYSTACK_WEBHOOK_SECRET?.trim() ?? '';
    this.webhookSecret =
      configuredWebhookSecret ||
      this.secretKey ||
      (this.strictProduction ? '' : 'dev-sandbox-paystack-webhook-secret');
    this.logger = logger;
  }

  public isLiveConfigured(): boolean {
    return Boolean(this.secretKey);
  }

  public async initializeTransaction(request: PaymentInitRequest): Promise<PaymentInitResponse> {
    if (this.secretKey) {
      const response = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.secretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: request.email,
          amount: request.amountNgnKobo,
          currency: 'NGN',
          reference: request.reference,
          callback_url: request.callbackUrl,
          metadata: request.metadata,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        const text = await response.text();
        this.logger.error('Paystack initialization failed', { status: response.status, text });
        throw new ValidationError('Unable to initialize Paystack checkout session.');
      }
      const data = (await response.json()) as {
        data?: { authorization_url?: string; reference?: string };
      };
      return {
        providerReference: data.data?.reference ?? request.reference,
        authorizationUrl:
          data.data?.authorization_url ?? `${request.callbackUrl}?ref=${request.reference}`,
        providerMode: 'live',
      };
    }

    if (this.strictProduction) {
      throw new ConfigurationError(
        'PAYSTACK_SECRET_KEY is required to initialize Paystack checkout in production/staging.',
        { key: 'PAYSTACK_SECRET_KEY' },
      );
    }

    return {
      providerReference: request.reference,
      authorizationUrl: `${request.callbackUrl}?provider=paystack&reference=${encodeURIComponent(request.reference)}`,
      providerMode: 'sandbox',
    };
  }

  public verifyWebhookSignature(
    rawBody: string,
    headers: Readonly<Record<string, string | undefined>>,
  ): boolean {
    const signature = headers['x-paystack-signature'] ?? '';
    if (!signature || !this.webhookSecret) {
      return false;
    }
    const expected = crypto.createHmac('sha512', this.webhookSecret).update(rawBody).digest('hex');
    return timingSafeHexEquals(expected, signature);
  }

  public parseWebhookPayload(rawBody: string): ParsedWebhookEvent {
    let parsed: {
      event?: string;
      data?: {
        id?: string | number;
        reference?: string;
        amount?: number;
        currency?: string;
        status?: string;
        metadata?: Record<string, unknown>;
      };
    };
    try {
      parsed = JSON.parse(rawBody) as typeof parsed;
    } catch {
      throw new ValidationError('Malformed Paystack webhook JSON payload.');
    }

    const eventType = parsed.event ?? 'unknown';
    const data = parsed.data ?? {};
    const reference = data.reference ?? '';
    if (!reference) {
      throw new ValidationError('Webhook payload missing transaction reference.');
    }

    return {
      externalEventId: String(data.id ?? `${eventType}:${reference}`),
      eventType,
      providerReference: reference,
      isSuccessfulCharge:
        eventType === 'charge.success' && (data.status ?? 'success') === 'success',
      amountNgnKobo: typeof data.amount === 'number' ? data.amount : null,
      currency: typeof data.currency === 'string' ? data.currency.toUpperCase() : null,
      metadata: data.metadata ?? {},
    };
  }

  public async verifyTransaction(
    providerReference: string,
  ): Promise<ProviderTransactionVerification> {
    if (!this.secretKey) {
      throw new ConfigurationError('PAYSTACK_SECRET_KEY is not configured for live verification.');
    }
    const response = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(providerReference)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.secretKey}`,
        },
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!response.ok) {
      const errorText = await response.text();
      throw new ExternalServiceError(
        'PaystackVerify',
        `HTTP ${response.status}: ${errorText.slice(0, 200)}`,
      );
    }
    const body = (await response.json()) as {
      status?: boolean;
      data?: { status?: string; amount?: number; currency?: string };
    };
    const status = body.data?.status ?? 'unknown';
    return {
      verified: Boolean(body.status) && status.toLowerCase() === 'success',
      amountNgnKobo: typeof body.data?.amount === 'number' ? body.data.amount : null,
      currency: typeof body.data?.currency === 'string' ? body.data.currency.toUpperCase() : null,
      status,
    };
  }

  public computeSandboxSignature(rawBody: string): string {
    if (this.strictProduction || !this.webhookSecret) {
      throw new AuthorizationError('Sandbox webhook signatures are disabled in this environment.');
    }
    return crypto.createHmac('sha512', this.webhookSecret).update(rawBody).digest('hex');
  }
}

/**
 * Flutterwave Payment Adapter (Adapter Pattern).
 * Uses verif-hash constant-time comparison and live verify_by_reference verification.
 */
export class FlutterwaveAdapter implements PaymentProviderAdapter {
  public readonly providerKey = 'flutterwave' as const;
  private readonly secretKey: string;
  private readonly webhookHash: string;
  private readonly strictProduction: boolean;
  private readonly logger: Logger;

  constructor(
    logger: Logger,
    strictProduction = defaultStrictProduction(),
    rawEnv: ServerRawEnvSource = process.env,
  ) {
    this.strictProduction = strictProduction;
    this.secretKey = rawEnv.FLUTTERWAVE_SECRET_KEY?.trim() ?? '';
    this.webhookHash =
      rawEnv.FLUTTERWAVE_WEBHOOK_HASH?.trim() ||
      (this.strictProduction ? '' : 'dev-sandbox-flutterwave-verif-hash');
    this.logger = logger;
  }

  public isLiveConfigured(): boolean {
    return Boolean(this.secretKey);
  }

  public async initializeTransaction(request: PaymentInitRequest): Promise<PaymentInitResponse> {
    if (this.secretKey) {
      const response = await fetch('https://api.flutterwave.com/v3/payments', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.secretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          tx_ref: request.reference,
          amount: Math.round(request.amountNgnKobo / 100),
          currency: 'NGN',
          redirect_url: request.callbackUrl,
          customer: { email: request.email },
          meta: request.metadata,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        this.logger.error('Flutterwave initialization failed', { status: response.status });
        throw new ValidationError('Unable to initialize Flutterwave checkout session.');
      }
      const data = (await response.json()) as { data?: { link?: string } };
      return {
        providerReference: request.reference,
        authorizationUrl: data.data?.link ?? `${request.callbackUrl}?ref=${request.reference}`,
        providerMode: 'live',
      };
    }

    if (this.strictProduction) {
      throw new ConfigurationError(
        'FLUTTERWAVE_SECRET_KEY is required to initialize Flutterwave checkout in production/staging.',
        { key: 'FLUTTERWAVE_SECRET_KEY' },
      );
    }

    return {
      providerReference: request.reference,
      authorizationUrl: `${request.callbackUrl}?provider=flutterwave&reference=${encodeURIComponent(request.reference)}`,
      providerMode: 'sandbox',
    };
  }

  public verifyWebhookSignature(
    _rawBody: string,
    headers: Readonly<Record<string, string | undefined>>,
  ): boolean {
    const incomingHash = headers['verif-hash'] ?? '';
    if (!incomingHash || !this.webhookHash) {
      return false;
    }
    return timingSafeHexEquals(this.webhookHash, incomingHash);
  }

  public parseWebhookPayload(rawBody: string): ParsedWebhookEvent {
    let parsed: {
      event?: string;
      data?: {
        id?: string | number;
        tx_ref?: string;
        amount?: number;
        currency?: string;
        status?: string;
        meta?: Record<string, unknown>;
      };
    };
    try {
      parsed = JSON.parse(rawBody) as typeof parsed;
    } catch {
      throw new ValidationError('Malformed Flutterwave webhook JSON payload.');
    }

    const eventType = parsed.event ?? 'charge.completed';
    const data = parsed.data ?? {};
    const reference = data.tx_ref ?? '';
    if (!reference) {
      throw new ValidationError('Flutterwave webhook payload missing tx_ref.');
    }

    return {
      externalEventId: String(data.id ?? `${eventType}:${reference}`),
      eventType,
      providerReference: reference,
      isSuccessfulCharge:
        eventType === 'charge.completed' && (data.status ?? '').toLowerCase() === 'successful',
      amountNgnKobo: typeof data.amount === 'number' ? Math.round(data.amount * 100) : null,
      currency: typeof data.currency === 'string' ? data.currency.toUpperCase() : null,
      metadata: data.meta ?? {},
    };
  }

  public async verifyTransaction(
    providerReference: string,
  ): Promise<ProviderTransactionVerification> {
    if (!this.secretKey) {
      throw new ConfigurationError(
        'FLUTTERWAVE_SECRET_KEY is not configured for live verification.',
      );
    }
    const response = await fetch(
      `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(providerReference)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.secretKey}`,
        },
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!response.ok) {
      const errorText = await response.text();
      throw new ExternalServiceError(
        'FlutterwaveVerify',
        `HTTP ${response.status}: ${errorText.slice(0, 200)}`,
      );
    }
    const body = (await response.json()) as {
      status?: string;
      data?: { status?: string; amount?: number; currency?: string };
    };
    const status = body.data?.status ?? 'unknown';
    return {
      verified: body.status === 'success' && status.toLowerCase() === 'successful',
      amountNgnKobo:
        typeof body.data?.amount === 'number' ? Math.round(body.data.amount * 100) : null,
      currency: typeof body.data?.currency === 'string' ? body.data.currency.toUpperCase() : null,
      status,
    };
  }

  public getSandboxVerifHash(): string {
    if (this.strictProduction || !this.webhookHash) {
      throw new AuthorizationError('Sandbox webhook signatures are disabled in this environment.');
    }
    return this.webhookHash;
  }
}

/**
 * Strategy Factory for selecting payment providers without modifying billing orchestration logic.
 */
export class PaymentProviderFactory implements PaymentProviderRegistry {
  private readonly paystack: PaystackAdapter;
  private readonly flutterwave: FlutterwaveAdapter;
  private readonly strictProduction: boolean;

  constructor(
    logger: Logger,
    strictProduction = defaultStrictProduction(),
    rawEnv: ServerRawEnvSource = process.env,
  ) {
    this.strictProduction = strictProduction;
    this.paystack = new PaystackAdapter(logger, strictProduction, rawEnv);
    this.flutterwave = new FlutterwaveAdapter(logger, strictProduction, rawEnv);
  }

  public getProvider(key: PaymentProviderKey): PaymentProviderAdapter {
    if (key === 'paystack') {
      return this.paystack;
    }
    if (key === 'flutterwave') {
      return this.flutterwave;
    }
    throw new ValidationError(`Unsupported payment provider: ${String(key)}`);
  }

  public isSandboxAllowed(): boolean {
    return !this.strictProduction;
  }

  public getPaystackSandboxSignature(rawBody: string): string {
    return this.paystack.computeSandboxSignature(rawBody);
  }

  public getFlutterwaveSandboxVerifHash(): string {
    return this.flutterwave.getSandboxVerifHash();
  }
}
