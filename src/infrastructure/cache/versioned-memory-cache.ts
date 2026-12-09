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

  public get<T>(key: string): T | undefined {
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

  public set<T>(key: string, value: T, ttlMs: number): void {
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

  public delete(key: string): void {
    this.entries.delete(key);
  }

  public deleteByPrefix(prefix: string): void {
    for (const key of this.entries.keys()) {
      if (key.startsWith(prefix)) {
        this.entries.delete(key);
      }
    }
  }

  public getNamespaceVersion(namespace: string): number {
    return this.versions.get(namespace) ?? 1;
  }

  public bumpNamespaceVersion(namespace: string): number {
    const next = this.getNamespaceVersion(namespace) + 1;
    this.versions.set(namespace, next);
    return next;
  }
}
