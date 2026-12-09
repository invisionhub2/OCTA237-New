/**
 * Ports-and-adapters boundary interfaces for external integrations.
 * Concrete adapters live under src/infrastructure/adapters/ and can be replaced
 * without modifying domain or application logic.
 */

export interface AiExplanationRequest {
  readonly subjectCode: string;
  readonly topicTitle: string;
  readonly prompt: string;
}

export interface AiProviderPort {
  generateExplanation(request: AiExplanationRequest): Promise<{ readonly text: string }>;
}

export interface PaymentCheckoutRequest {
  readonly userId: string;
  readonly planCode: string;
  readonly amountMinor: number;
  readonly currency: 'NGN';
  readonly idempotencyKey: string;
}

export interface PaymentProviderPort {
  createCheckout(request: PaymentCheckoutRequest): Promise<{
    readonly reference: string;
    readonly checkoutUrl: string;
  }>;
  verifyWebhookSignature(rawBody: string, signature: string): boolean;
}

export interface MediaAssetPort {
  createSignedUploadUrl(params: {
    readonly key: string;
    readonly contentType: string;
    readonly maxBytes: number;
  }): Promise<{ readonly uploadUrl: string; readonly publicPath: string }>;
  deleteAsset(key: string): Promise<void>;
}

/**
 * Contract for the independently deployable Python analytics service.
 * Separated because statistical modelling and cohort predictions have distinct
 * computational workloads from the transactional Modular Monolith.
 */
export interface TopicWeightProjection {
  readonly topicCode: string;
  readonly predictedFrequency: number;
  readonly confidenceInterval: readonly [number, number];
}

export interface PythonAnalyticsServicePort {
  requestSyllabusProjection(params: {
    readonly subjectCode: string;
    readonly syllabusVersionId: string;
  }): Promise<{
    readonly modelVersion: string;
    readonly computedAt: string;
    readonly projections: readonly TopicWeightProjection[];
  }>;
}
