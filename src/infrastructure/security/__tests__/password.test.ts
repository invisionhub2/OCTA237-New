import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} from '../password.ts';
import { SlidingWindowRateLimiter } from '../rate-limiter.ts';

describe('Security utilities', () => {
  it('hashes passwords with unique salts and verifies accurately', async () => {
    const hashA = await hashPassword('CorrectHorseBattery99');
    const hashB = await hashPassword('CorrectHorseBattery99');

    assert.notEqual(hashA, hashB);
    assert.equal(await verifyPassword('CorrectHorseBattery99', hashA), true);
    assert.equal(await verifyPassword('WrongPassword99', hashA), false);
    assert.equal(await verifyPassword('anything', 'invalid-format'), false);
  });

  it('produces deterministic SHA-256 hashes for opaque session tokens', () => {
    const token = generateSessionToken();
    assert.ok(token.length >= 32);
    assert.equal(hashSessionToken(token).length, 64);
    assert.equal(hashSessionToken(token), hashSessionToken(token));
  });

  it('enforces sliding-window rate limits per key', () => {
    const limiter = new SlidingWindowRateLimiter({ maxRequests: 2, windowMs: 10_000 });
    assert.equal(limiter.consume('ip-1').allowed, true);
    assert.equal(limiter.consume('ip-1').allowed, true);
    assert.equal(limiter.consume('ip-1').allowed, false);
    assert.equal(limiter.consume('ip-2').allowed, true);
  });
});
