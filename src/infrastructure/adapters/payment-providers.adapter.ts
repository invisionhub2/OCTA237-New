import crypto from 'node:crypto';
import type {
  ParsedWebhookEvent,
  PaymentInitRequest,
  PaymentInitResponse,
  PaymentProviderAdapter,
  PaymentProviderRegistry,
} from '../../application/ports/billing.port.ts';
import type { Logger } from '../../application/ports/logger.port.ts';
import type { PaymentProviderKey } from '../../domain/billing/entities.ts';
import { ValidationError } from '../../domain/errors/app-error.ts';

function timingSafeHexEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a.toLowerCase(), 'utf8');
  const bufB = Buffer.from(b.toLowerCase(), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Paystack Payment Adapter (Adapter Pattern).
 * Uses real Paystack Initialize API when PAYSTACK_SECRET_KEY is configured, and
 * validates x-paystack-signature using HMAC-SHA512 + timingSafeEqual.
 */
export class PaystackAdapter implements PaymentProviderAdapter {
  public readonly providerKey = 'paystack' as const;
  private readonly secretKey: string;
  private readonly webhookSecret: string;
  private readonly logger: Logger;

  constructor(logger: Logger) {
    this.secretKey = process.env.PAYSTACK_SECRET_KEY?.trim() ?? '';
    this.webhookSecret =
      process.env.PAYSTACK_WEBHOOK_SECRET?.trim() ||
      this.secretKey ||
      'dev-sandbox-paystack-webhook-secret';
    this.logger = logger;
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
    if (!signature) {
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
      metadata: data.metadata ?? {},
    };
  }

  public computeSandboxSignature(rawBody: string): string {
    return crypto.createHmac('sha512', this.webhookSecret).update(rawBody).digest('hex');
  }
}

/**
 * Flutterwave Payment Adapter (Adapter Pattern).
 * Uses verif-hash constant-time comparison for webhook authenticity.
 */
export class FlutterwaveAdapter implements PaymentProviderAdapter {
  public readonly providerKey = 'flutterwave' as const;
  private readonly secretKey: string;
  private readonly webhookHash: string;
  private readonly logger: Logger;

  constructor(logger: Logger) {
    this.secretKey = process.env.FLUTTERWAVE_SECRET_KEY?.trim() ?? '';
    this.webhookHash =
      process.env.FLUTTERWAVE_WEBHOOK_HASH?.trim() || 'dev-sandbox-flutterwave-verif-hash';
    this.logger = logger;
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
    if (!incomingHash) {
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
      metadata: data.meta ?? {},
    };
  }

  public getSandboxVerifHash(): string {
    return this.webhookHash;
  }
}

/**
 * Strategy Factory for selecting payment providers without modifying billing orchestration logic.
 */
export class PaymentProviderFactory implements PaymentProviderRegistry {
  private readonly paystack: PaystackAdapter;
  private readonly flutterwave: FlutterwaveAdapter;

  constructor(logger: Logger) {
    this.paystack = new PaystackAdapter(logger);
    this.flutterwave = new FlutterwaveAdapter(logger);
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

  public getPaystackSandboxSignature(rawBody: string): string {
    return this.paystack.computeSandboxSignature(rawBody);
  }

  public getFlutterwaveSandboxVerifHash(): string {
    return this.flutterwave.getSandboxVerifHash();
  }
}
