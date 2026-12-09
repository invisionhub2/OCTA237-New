/**
 * Sliding-window in-memory rate limiter keyed by client identifier (IP / route bucket).
 * Periodic pruning prevents unbounded memory growth.
 */
export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private lastPrunedAt = Date.now();

  constructor(params: { readonly maxRequests: number; readonly windowMs: number }) {
    this.maxRequests = params.maxRequests;
    this.windowMs = params.windowMs;
  }

  public consume(key: string): {
    readonly allowed: boolean;
    readonly remaining: number;
    readonly retryAfterSeconds: number;
  } {
    const now = Date.now();
    const cutoff = now - this.windowMs;

    if (now - this.lastPrunedAt > this.windowMs) {
      this.prune(cutoff);
      this.lastPrunedAt = now;
    }

    const existing = this.hits.get(key) ?? [];
    const recent = existing.filter((timestamp) => timestamp > cutoff);

    if (recent.length >= this.maxRequests) {
      const oldest = recent[0] ?? now;
      const retryAfterMs = Math.max(1000, oldest + this.windowMs - now);
      this.hits.set(key, recent);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    recent.push(now);
    this.hits.set(key, recent);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - recent.length),
      retryAfterSeconds: 0,
    };
  }

  private prune(cutoff: number): void {
    for (const [key, timestamps] of this.hits.entries()) {
      const recent = timestamps.filter((t) => t > cutoff);
      if (recent.length === 0) {
        this.hits.delete(key);
      } else {
        this.hits.set(key, recent);
      }
    }
  }
}
