import { Redis } from 'ioredis';
import type {
  RateLimitCheckResult,
  RateLimiterPort,
} from '../../application/ports/security.port.ts';

/**
 * Shared production rate limiter backed by Redis sorted sets (ZSET) for atomic window tracking
 * across multiple application instances.
 */
export class RedisRateLimiter implements RateLimiterPort {
  private readonly redis: Redis;
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(params: {
    readonly redisUrl: string;
    readonly maxRequests: number;
    readonly windowMs: number;
  }) {
    this.maxRequests = params.maxRequests;
    this.windowMs = params.windowMs;
    this.redis = new Redis(params.redisUrl, {
      maxRetriesPerRequest: 2,
      connectTimeout: 5000,
      enableOfflineQueue: false,
    });
  }

  public async consume(key: string): Promise<RateLimitCheckResult> {
    const now = Date.now();
    const clearBefore = now - this.windowMs;
    const member = `${now}-${Math.random()}`;

    try {
      const pipeline = this.redis.pipeline();
      pipeline.zremrangebyscore(key, 0, clearBefore);
      pipeline.zadd(key, String(now), member);
      pipeline.zcard(key);
      pipeline.pexpire(key, this.windowMs);
      const results = await pipeline.exec();

      if (!results) {
        return {
          allowed: true,
          remaining: Math.max(0, this.maxRequests - 1),
          retryAfterSeconds: 0,
        };
      }

      const countResult = results[2];
      const count = countResult && countResult[1] !== null ? Number(countResult[1]) : 1;

      if (count > this.maxRequests) {
        await this.redis.zrem(key, member).catch(() => {});
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds: Math.ceil(this.windowMs / 1000),
        };
      }

      return {
        allowed: true,
        remaining: Math.max(0, this.maxRequests - count),
        retryAfterSeconds: 0,
      };
    } catch {
      return {
        allowed: true,
        remaining: Math.max(0, this.maxRequests - 1),
        retryAfterSeconds: 0,
      };
    }
  }
}
