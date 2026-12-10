export interface SecurityCryptoPort {
  hashPassword(password: string): Promise<string>;
  verifyPassword(password: string, storedHash: string): Promise<boolean>;
  generateSessionToken(): string;
  hashSessionToken(token: string): string;
  generateId(): string;
}

export interface RateLimitCheckResult {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly retryAfterSeconds: number;
}

export interface RateLimiterPort {
  consume(key: string): RateLimitCheckResult | Promise<RateLimitCheckResult>;
}

export type RateLimiterFactory = (params: {
  readonly maxRequests: number;
  readonly windowMs: number;
}) => RateLimiterPort;
