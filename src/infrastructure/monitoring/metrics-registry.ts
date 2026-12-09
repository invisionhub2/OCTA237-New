export interface RouteMetricSummary {
  readonly count: number;
  readonly errors5xx: number;
  readonly avgDurationMs: number;
}

export interface MetricsSnapshot {
  readonly startedAt: string;
  readonly uptimeSeconds: number;
  readonly totalRequests: number;
  readonly totalErrors4xx: number;
  readonly totalErrors5xx: number;
  readonly p50LatencyMs: number;
  readonly p95LatencyMs: number;
  readonly domainEventsPublished: number;
  readonly notificationsSent: number;
  readonly notificationsFailed: number;
  readonly routeBreakdown: Readonly<Record<string, RouteMetricSummary>>;
}

const MAX_LATENCY_SAMPLES = 512;

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round((sorted[idx] ?? 0) * 100) / 100;
}

/**
 * Bounded O(1)-append circular-buffer telemetry registry for HTTP requests,
 * domain events, and notification deliveries.
 */
export class MetricsRegistry {
  private readonly startedAtMs = Date.now();
  private totalRequests = 0;
  private totalErrors4xx = 0;
  private totalErrors5xx = 0;
  private domainEventsPublished = 0;
  private notificationsSent = 0;
  private notificationsFailed = 0;

  private readonly latencyRing: number[] = [];
  private ringCursor = 0;
  private readonly routes = new Map<
    string,
    { count: number; errors5xx: number; durationSumMs: number }
  >();

  public recordHttpRequest(params: {
    readonly method: string;
    readonly route: string;
    readonly statusCode: number;
    readonly durationMs: number;
  }): void {
    this.totalRequests += 1;
    if (params.statusCode >= 500) {
      this.totalErrors5xx += 1;
    } else if (params.statusCode >= 400) {
      this.totalErrors4xx += 1;
    }

    const boundedDuration = Math.max(0, Math.round(params.durationMs * 100) / 100);
    if (this.latencyRing.length < MAX_LATENCY_SAMPLES) {
      this.latencyRing.push(boundedDuration);
    } else {
      this.latencyRing[this.ringCursor] = boundedDuration;
      this.ringCursor = (this.ringCursor + 1) % MAX_LATENCY_SAMPLES;
    }

    const key = `${params.method.toUpperCase()} ${params.route}`;
    const existing = this.routes.get(key) ?? { count: 0, errors5xx: 0, durationSumMs: 0 };
    if (this.routes.size < 120 || this.routes.has(key)) {
      this.routes.set(key, {
        count: existing.count + 1,
        errors5xx: existing.errors5xx + (params.statusCode >= 500 ? 1 : 0),
        durationSumMs: existing.durationSumMs + boundedDuration,
      });
    }
  }

  public recordDomainEvent(): void {
    this.domainEventsPublished += 1;
  }

  public recordNotificationOutcome(succeeded: boolean): void {
    if (succeeded) {
      this.notificationsSent += 1;
    } else {
      this.notificationsFailed += 1;
    }
  }

  public getSnapshot(): MetricsSnapshot {
    const sorted = [...this.latencyRing].sort((a, b) => a - b);
    const breakdown: Record<string, RouteMetricSummary> = {};
    for (const [k, v] of this.routes.entries()) {
      breakdown[k] = {
        count: v.count,
        errors5xx: v.errors5xx,
        avgDurationMs: v.count === 0 ? 0 : Math.round((v.durationSumMs / v.count) * 100) / 100,
      };
    }

    return {
      startedAt: new Date(this.startedAtMs).toISOString(),
      uptimeSeconds: Math.max(0, Math.floor((Date.now() - this.startedAtMs) / 1000)),
      totalRequests: this.totalRequests,
      totalErrors4xx: this.totalErrors4xx,
      totalErrors5xx: this.totalErrors5xx,
      p50LatencyMs: percentile(sorted, 50),
      p95LatencyMs: percentile(sorted, 95),
      domainEventsPublished: this.domainEventsPublished,
      notificationsSent: this.notificationsSent,
      notificationsFailed: this.notificationsFailed,
      routeBreakdown: breakdown,
    };
  }

  public toPrometheusText(): string {
    const snap = this.getSnapshot();
    return [
      '# TYPE jamb_http_requests_total counter',
      `jamb_http_requests_total ${snap.totalRequests}`,
      '# TYPE jamb_http_errors_4xx_total counter',
      `jamb_http_errors_4xx_total ${snap.totalErrors4xx}`,
      '# TYPE jamb_http_errors_5xx_total counter',
      `jamb_http_errors_5xx_total ${snap.totalErrors5xx}`,
      '# TYPE jamb_http_latency_ms summary',
      `jamb_http_latency_ms{quantile="0.5"} ${snap.p50LatencyMs}`,
      `jamb_http_latency_ms{quantile="0.95"} ${snap.p95LatencyMs}`,
      '# TYPE jamb_domain_events_total counter',
      `jamb_domain_events_total ${snap.domainEventsPublished}`,
      '# TYPE jamb_notifications_sent_total counter',
      `jamb_notifications_sent_total ${snap.notificationsSent}`,
      '# TYPE jamb_notifications_failed_total counter',
      `jamb_notifications_failed_total ${snap.notificationsFailed}`,
      '',
    ].join('\n');
  }
}
