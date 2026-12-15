import crypto from 'node:crypto';
import { Redis } from 'ioredis';
import type {
  RateLimitCheckResult,
  RateLimiterPort,
} from '../../application/ports/security.port.ts';
import { ExternalServiceError } from '../../domain/errors/app-error.ts';

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local clearBefore = tonumber(ARGV[2])
local windowMs = tonumber(ARGV[3])
local maxRequests = tonumber(ARGV[4])
local member = ARGV[5]

redis.call('ZREMRANGEBYSCORE', key, 0, clearBefore)
local currentCount = redis.call('ZCARD', key)
if currentCount >= maxRequests then
  redis.call('PEXPIRE', key, windowMs)
  return {0, 0}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, windowMs)
local remaining = maxRequests - (currentCount + 1)
if remaining < 0 then
  remaining = 0
end
return {1, remaining}
`;

/**
 * Shared production rate limiter backed by atomic Redis Lua + sorted sets (ZSET)
 * across multiple application instances. Fails closed when failClosed=true.
 */
export class RedisRateLimiter implements RateLimiterPort {
  private readonly redis: Redis;
  private readonly ownsRedis: boolean;
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly failClosed: boolean;

  constructor(params: {
    readonly redisUrl?: string;
    readonly redisClient?: Redis;
    readonly maxRequests: number;
    readonly windowMs: number;
    readonly failClosed?: boolean;
  }) {
    this.maxRequests = params.maxRequests;
    this.windowMs = params.windowMs;
    this.failClosed = params.failClosed ?? true;
    if (params.redisClient) {
      this.redis = params.redisClient;
      this.ownsRedis = false;
    } else if (params.redisUrl) {
      this.redis = new Redis(params.redisUrl, {
        maxRetriesPerRequest: 2,
        connectTimeout: 5000,
        enableOfflineQueue: false,
      });
      this.ownsRedis = true;
    } else {
      throw new Error('RedisRateLimiter requires either redisUrl or redisClient.');
    }
  }

  public async consume(key: string): Promise<RateLimitCheckResult> {
    const now = Date.now();
    const clearBefore = now - this.windowMs;
    const member = `${now}-${crypto.randomUUID()}`;

    try {
      const result = (await this.redis.eval(
        SLIDING_WINDOW_LUA,
        1,
        key,
        String(now),
        String(clearBefore),
        String(this.windowMs),
        String(this.maxRequests),
        member,
      )) as [number, number] | null;

      if (!Array.isArray(result) || result.length < 2) {
        if (this.failClosed) {
          throw new ExternalServiceError('RedisRateLimiter', 'Invalid rate limiter script output.');
        }
        return {
          allowed: true,
          remaining: Math.max(0, this.maxRequests - 1),
          retryAfterSeconds: 0,
        };
      }

      const allowed = Number(result[0]) === 1;
      const remaining = Math.max(0, Number(result[1]) || 0);
      return {
        allowed,
        remaining,
        retryAfterSeconds: allowed ? 0 : Math.ceil(this.windowMs / 1000),
      };
    } catch (error) {
      if (this.failClosed) {
        if (error instanceof ExternalServiceError) {
          throw error;
        }
        throw new ExternalServiceError(
          'RedisRateLimiter',
          error instanceof Error ? error.message : 'Redis rate limiter unavailable.',
        );
      }
      return {
        allowed: true,
        remaining: Math.max(0, this.maxRequests - 1),
        retryAfterSeconds: 0,
      };
    }
  }

  public async close(): Promise<void> {
    if (this.ownsRedis) {
      await this.redis.quit().catch(() => {
        this.redis.disconnect();
      });
    }
  }
}
