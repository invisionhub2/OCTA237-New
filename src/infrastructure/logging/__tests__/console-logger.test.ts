import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { redactContext } from '../console-logger.ts';

describe('redactContext', () => {
  it('redacts sensitive keys recursively across nested objects and arrays', () => {
    const input = {
      userId: 'usr-42',
      apiKey: 'secret-key-value',
      nested: {
        authorization: 'Bearer abc',
        passwordHash: 'hash',
        safeField: 'Mathematics',
      },
      items: [{ accessToken: 'tok-1', subject: 'Physics' }],
    };

    const output = redactContext(input);
    assert.deepEqual(output, {
      userId: 'usr-42',
      apiKey: '[REDACTED]',
      nested: {
        authorization: '[REDACTED]',
        passwordHash: '[REDACTED]',
        safeField: 'Mathematics',
      },
      items: [{ accessToken: '[REDACTED]', subject: 'Physics' }],
    });
  });

  it('handles circular object references without throwing', () => {
    const node: Record<string, unknown> = { label: 'root' };
    node.self = node;

    const output = redactContext(node) as Record<string, unknown>;
    assert.equal(output.label, 'root');
    assert.equal(output.self, '[Circular]');
  });

  it('preserves shared non-circular object references across sibling properties', () => {
    const shared = { subject: 'Physics', apiKey: 'secret-value' };
    const output = redactContext({ primary: shared, secondary: shared }) as Record<string, unknown>;

    assert.deepEqual(output.primary, { subject: 'Physics', apiKey: '[REDACTED]' });
    assert.deepEqual(output.secondary, { subject: 'Physics', apiKey: '[REDACTED]' });
  });
});
