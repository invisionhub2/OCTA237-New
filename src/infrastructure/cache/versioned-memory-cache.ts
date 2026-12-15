import type { CachePort } from '../../application/ports/cache.port.ts';

interface CacheEntry {
  readonly value: unknown;
  readonly expiresAt: number;
}

/**
 * Bounded in-memory TTL cache supporting versioned namespaces for published syllabus trees.
 * Bumping a namespace version logically invalidates stale reads in O(1) time.
 */
export class VersionedMemoryCache implements CachePort {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly versions = new Map<string, number>();
  private readonly maxEntries: number;

  constructor(maxEntries = 500) {
    this.maxEntries = maxEntries;
  }

  public async get<T>(key: string): Promise<T | undefined> {
    const entry = this.entries.get(key);
    if (entry === undefined) {
      return undefined;
    }
    if (Date.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value as T;
  }

  public async set<T>(key: string, value: T, ttlMs: number): Promise<void> {
    if (this.entries.size >= this.maxEntries && !this.entries.has(key)) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(key, {
      value,
      expiresAt: Date.now() + Math.max(100, ttlMs),
    });
  }

  public async delete(key: string): Promise<void> {
    this.entries.delete(key);
  }

  public async deleteByPrefix(prefix: string): Promise<void> {
    for (const key of this.entries.keys()) {
      if (key.startsWith(prefix)) {
        this.entries.delete(key);
      }
    }
  }

  public async getNamespaceVersion(namespace: string): Promise<number> {
    return this.versions.get(namespace) ?? 1;
  }

  public async bumpNamespaceVersion(namespace: string): Promise<number> {
    const next = (this.versions.get(namespace) ?? 1) + 1;
    this.versions.set(namespace, next);
    return next;
  }
}
