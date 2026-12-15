import { Redis } from 'ioredis';
import type { CachePort } from '../../application/ports/cache.port.ts';
import type { Logger } from '../../application/ports/logger.port.ts';

const CACHE_KEY_PREFIX = 'octa:cache:item:';
const CACHE_NS_PREFIX = 'octa:cache:ns:';

const BUMP_NAMESPACE_LUA = `
local cur = redis.call('GET', KEYS[1])
if not cur then
  redis.call('SET', KEYS[1], '2')
  return 2
end
return redis.call('INCR', KEYS[1])
`;

/**
 * Shared Redis-backed versioned TTL cache adapter for multi-instance deployments.
 */
export class RedisVersionedCache implements CachePort {
  private readonly redis: Redis;
  private readonly logger: Logger;
  private closed = false;

  constructor(redisUrl: string, logger: Logger) {
    this.logger = logger;
    this.redis = new Redis(redisUrl, {
      maxRetriesPerRequest: 2,
      connectTimeout: 5000,
      enableReadyCheck: true,
    });
    this.redis.on('error', (error) => {
      if (!this.closed) {
        this.logger.warn('Redis cache connection warning', {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });
  }

  public async get<T>(key: string): Promise<T | undefined> {
    try {
      const raw = await this.redis.get(`${CACHE_KEY_PREFIX}${key}`);
      if (raw === null) {
        return undefined;
      }
      return JSON.parse(raw) as T;
    } catch (error) {
      this.logger.warn('Redis cache read error; treating as cache miss', {
        key,
        error: error instanceof Error ? error.message : String(error),
      });
      return undefined;
    }
  }

  public async set<T>(key: string, value: T, ttlMs: number): Promise<void> {
    try {
      const serialized = JSON.stringify(value);
      const boundedTtl = Math.max(100, Math.round(ttlMs));
      await this.redis.set(`${CACHE_KEY_PREFIX}${key}`, serialized, 'PX', boundedTtl);
    } catch (error) {
      this.logger.warn('Redis cache write failed', {
        key,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  public async delete(key: string): Promise<void> {
    try {
      await this.redis.del(`${CACHE_KEY_PREFIX}${key}`);
    } catch (error) {
      this.logger.warn('Redis cache delete failed', {
        key,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  public async deleteByPrefix(prefix: string): Promise<void> {
    try {
      const pattern = `${CACHE_KEY_PREFIX}${prefix}*`;
      let cursor = '0';
      do {
        const [nextCursor, keys] = await this.redis.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
        cursor = nextCursor;
        if (keys.length > 0) {
          await this.redis.del(...keys);
        }
      } while (cursor !== '0');
    } catch (error) {
      this.logger.warn('Redis cache prefix invalidation failed', {
        prefix,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  public async getNamespaceVersion(namespace: string): Promise<number> {
    try {
      const raw = await this.redis.get(`${CACHE_NS_PREFIX}${namespace}`);
      if (raw === null) {
        return 1;
      }
      const parsed = Number.parseInt(raw, 10);
      return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : 1;
    } catch (error) {
      this.logger.warn('Redis cache namespace version read failed', {
        namespace,
        error: error instanceof Error ? error.message : String(error),
      });
      return 1;
    }
  }

  public async bumpNamespaceVersion(namespace: string): Promise<number> {
    try {
      const result = await this.redis.eval(BUMP_NAMESPACE_LUA, 1, `${CACHE_NS_PREFIX}${namespace}`);
      const parsed = Number(result);
      return Number.isSafeInteger(parsed) && parsed >= 2 ? parsed : 2;
    } catch (error) {
      this.logger.warn('Redis cache namespace version bump failed', {
        namespace,
        error: error instanceof Error ? error.message : String(error),
      });
      return Date.now();
    }
  }

  public async ping(): Promise<boolean> {
    try {
      const reply = await this.redis.ping();
      return reply === 'PONG';
    } catch {
      return false;
    }
  }

  public async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    await this.redis.quit().catch(() => {
      this.redis.disconnect();
    });
  }
}
