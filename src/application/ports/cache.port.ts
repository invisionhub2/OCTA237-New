/**
 * Cache port supporting TTL expiry and namespace/version invalidation for published syllabuses.
 */
export interface CachePort {
  get<T>(key: string): T | undefined;
  set<T>(key: string, value: T, ttlMs: number): void;
  delete(key: string): void;
  deleteByPrefix(prefix: string): void;
  getNamespaceVersion(namespace: string): number;
  bumpNamespaceVersion(namespace: string): number;
}
