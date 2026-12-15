/**
 * Cache port supporting TTL expiry and namespace/version invalidation for published syllabuses.
 */
export interface CachePort {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T, ttlMs: number): Promise<void>;
  delete(key: string): Promise<void>;
  deleteByPrefix(prefix: string): Promise<void>;
  getNamespaceVersion(namespace: string): Promise<number>;
  bumpNamespaceVersion(namespace: string): Promise<number>;
}
