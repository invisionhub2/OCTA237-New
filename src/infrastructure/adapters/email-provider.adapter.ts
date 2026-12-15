import crypto from 'node:crypto';
import type { Logger } from '../../application/ports/logger.port.ts';
import type {
  EmailDeliveryRequest,
  EmailDeliveryResult,
  NotificationProviderPort,
} from '../../application/ports/notifications.port.ts';
import { ExternalServiceError } from '../../domain/errors/app-error.ts';

/**
 * Resend HTTP Email Adapter with sandbox structured-log fallback when RESEND_API_KEY is unset.
 * Passes Idempotency-Key header to guarantee idempotent email dispatch across retries.
 */
export class ResendEmailAdapter implements NotificationProviderPort {
  public readonly providerKey: 'resend' | 'sandbox_log';
  private readonly apiKey: string;
  private readonly fromAddress: string;
  private readonly strictProduction: boolean;
  private readonly logger: Logger;

  constructor(
    logger: Logger,
    strictProduction = process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'staging',
  ) {
    this.strictProduction = strictProduction;
    this.apiKey = process.env.RESEND_API_KEY?.trim() ?? '';
    this.fromAddress = process.env.EMAIL_FROM?.trim() || 'JAMB Intel <noreply@jamb-intel.local>';
    this.providerKey = this.apiKey ? 'resend' : 'sandbox_log';
    this.logger = logger;
  }

  public async sendEmail(request: EmailDeliveryRequest): Promise<EmailDeliveryResult> {
    if (!this.apiKey) {
      if (this.strictProduction) {
        throw new ExternalServiceError(
          'ResendEmailAdapter',
          'RESEND_API_KEY is missing; live email delivery cannot be completed in production/staging.',
          undefined,
          request.correlationId,
        );
      }
      const syntheticId = `sandbox_${crypto.createHash('sha256').update(request.idempotencyKey).digest('hex').slice(0, 16)}`;
      this.logger.info('Notification email dispatched via sandbox adapter', {
        providerMessageId: syntheticId,
        idempotencyKey: request.idempotencyKey,
        correlationId: request.correlationId ?? null,
        subject: request.subject,
      });
      return {
        providerKey: 'sandbox_log',
        providerMessageId: syntheticId,
        mode: 'sandbox',
      };
    }

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': request.idempotencyKey,
      },
      body: JSON.stringify({
        from: this.fromAddress,
        to: [request.toEmail],
        subject: request.subject,
        text: request.text,
        html: request.html,
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new ExternalServiceError(
        'ResendEmailAdapter',
        `HTTP ${response.status}: ${errorText.slice(0, 240)}`,
        undefined,
        request.correlationId,
      );
    }

    const parsed = (await response.json()) as { id?: string };
    return {
      providerKey: 'resend',
      providerMessageId: parsed.id ?? request.idempotencyKey,
      mode: 'live',
    };
  }
}
