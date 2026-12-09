export interface SecurityCryptoPort {
  hashPassword(password: string): Promise<string>;
  verifyPassword(password: string, storedHash: string): Promise<boolean>;
  generateSessionToken(): string;
  hashSessionToken(token: string): string;
  generateId(): string;
}
