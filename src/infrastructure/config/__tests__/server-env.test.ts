import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pingDatabase } from '../../../db/index.ts';
import { ConfigurationError } from '../../../domain/errors/app-error.ts';
import { createAppContainer } from '../../di/container.ts';
import { parseServerConfig, ServerEnvironment } from '../server-env.ts';

describe('Server runtime persistence configuration enforcement', () => {
  it('fails fast with ConfigurationError when production omits DATABASE_URL', () => {
    assert.throws(
      () => parseServerConfig({ NODE_ENV: 'production' }),
      (error: unknown) => error instanceof ConfigurationError,
    );

    assert.throws(
      () => parseServerConfig({ NODE_ENV: 'staging', DATABASE_URL: '' }),
      (error: unknown) => error instanceof ConfigurationError,
    );
  });

  it('rejects non-PostgreSQL DATABASE_URL protocols in all environments', () => {
    assert.throws(
      () =>
        parseServerConfig({
          NODE_ENV: 'production',
          DATABASE_URL: 'mysql://user:pass@localhost:3306/octa',
        }),
      (error: unknown) => error instanceof ConfigurationError,
    );

    assert.throws(
      () =>
        parseServerConfig({
          NODE_ENV: 'development',
          DATABASE_URL: 'not-a-uri',
        }),
      (error: unknown) => error instanceof ConfigurationError,
    );
  });

  it('accepts valid PostgreSQL connection URIs in production and staging', () => {
    const config = parseServerConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://postgres:secret@db.example.com:5432/postgres',
    });
    assert.equal(config.env, ServerEnvironment.PRODUCTION);
    assert.equal(config.storageBackend, 'postgres');
    assert.equal(config.isProduction, true);
  });

  it('allows explicit in-memory fallback only in development and test runtimes', () => {
    const devConfig = parseServerConfig({ NODE_ENV: 'development' });
    assert.equal(devConfig.storageBackend, 'memory');

    const testConfig = parseServerConfig({ NODE_ENV: 'test' });
    assert.equal(testConfig.storageBackend, 'memory');
  });

  it('never reports pingDatabase() healthy when DATABASE_URL is absent', async () => {
    const previous = process.env.DATABASE_URL;
    try {
      process.env.DATABASE_URL = '';
      const result = await pingDatabase();
      assert.equal(result, false);
    } finally {
      process.env.DATABASE_URL = previous;
    }
  });

  it('blocks createAppContainer() in production without DATABASE_URL and builds cleanly in test', async () => {
    assert.throws(
      () => createAppContainer({ NODE_ENV: 'production', DATABASE_URL: '' }),
      (error: unknown) => error instanceof ConfigurationError,
    );

    const container = createAppContainer({ NODE_ENV: 'test', DATABASE_URL: '', REDIS_URL: '' });
    try {
      assert.equal(container.storageBackend, 'memory');
      const health = await container.checkPersistenceHealth();
      assert.equal(health.backend, 'memory');
      assert.equal(health.status, 'in_memory');
      assert.equal(health.healthy, true);
    } finally {
      await container.close();
    }
  });
});
