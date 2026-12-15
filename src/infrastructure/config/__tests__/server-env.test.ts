import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildPgPoolConfig, pingDatabase } from '../../../db/index.ts';
import { ConfigurationError } from '../../../domain/errors/app-error.ts';
import { createAppContainer } from '../../di/container.ts';
import { parseServerConfig, ServerEnvironment } from '../server-env.ts';

const SAMPLE_PEM =
  '-----BEGIN CERTIFICATE-----\nMIIBszCCAVugAwIBAgIUfakeTestCertPemOnlyForUnitTests00000000000=\n-----END CERTIFICATE-----';

describe('Server runtime persistence configuration enforcement', () => {
  it('fails fast with ConfigurationError when production or staging omits DATABASE_URL', () => {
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

  it('accepts valid PostgreSQL and Redis connection URIs in production and staging with strict TLS defaults', () => {
    const config = parseServerConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://postgres:secret@db.example.com:5432/postgres',
      REDIS_URL: 'rediss://default:secret@redis.example.com:6379',
    });
    assert.equal(config.env, ServerEnvironment.PRODUCTION);
    assert.equal(config.storageBackend, 'postgres');
    assert.equal(config.isProduction, true);
    assert.equal(config.database?.tls.enabled, true);
    assert.equal(config.database?.tls.rejectUnauthorized, true);
    assert.equal(config.database?.pool.max, 10);
    assert.equal(config.redisUrl, 'rediss://default:secret@redis.example.com:6379');
  });

  it('fails fast with ConfigurationError when production or staging omits REDIS_URL or uses invalid REDIS_URL', () => {
    assert.throws(
      () =>
        parseServerConfig({
          NODE_ENV: 'production',
          DATABASE_URL: 'postgresql://postgres:secret@db.example.com:5432/postgres',
        }),
      (error: unknown) => error instanceof ConfigurationError,
    );

    assert.throws(
      () =>
        parseServerConfig({
          NODE_ENV: 'staging',
          DATABASE_URL: 'postgresql://postgres:secret@db.example.com:5432/postgres',
          REDIS_URL: 'http://redis.example.com:6379',
        }),
      (error: unknown) => error instanceof ConfigurationError,
    );
  });

  it('rejects insecure TLS settings in production and staging', () => {
    for (const env of ['production', 'staging'] as const) {
      assert.throws(
        () =>
          parseServerConfig({
            NODE_ENV: env,
            DATABASE_URL: 'postgresql://postgres:secret@localhost:5432/postgres',
            REDIS_URL: 'redis://redis.example.com:6379',
            DATABASE_SSL: 'false',
          }),
        (error: unknown) => error instanceof ConfigurationError,
      );

      for (const badMode of ['disable', 'allow', 'prefer', 'no-verify']) {
        assert.throws(
          () =>
            parseServerConfig({
              NODE_ENV: env,
              DATABASE_URL: `postgresql://postgres:secret@db.example.com:5432/postgres?sslmode=${badMode}`,
              REDIS_URL: 'redis://redis.example.com:6379',
            }),
          (error: unknown) => error instanceof ConfigurationError,
        );
      }

      assert.throws(
        () =>
          parseServerConfig({
            NODE_ENV: env,
            DATABASE_URL:
              'postgresql://postgres:secret@db.example.com:5432/postgres?sslmode=require&uselibpqcompat=true',
            REDIS_URL: 'redis://redis.example.com:6379',
          }),
        (error: unknown) => error instanceof ConfigurationError,
      );
    }

    assert.throws(
      () =>
        parseServerConfig({
          NODE_ENV: 'development',
          DATABASE_URL: 'postgresql://postgres:secret@localhost:5432/postgres',
          DATABASE_SSL_REJECT_UNAUTHORIZED: 'false',
        }),
      (error: unknown) => error instanceof ConfigurationError,
    );
  });

  it('permits disabled TLS only on explicit local/private hosts in development and test', () => {
    const localDev = parseServerConfig({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://postgres:secret@localhost:5432/postgres',
      DATABASE_SSL: 'false',
    });
    assert.equal(localDev.database?.tls.enabled, false);

    assert.throws(
      () =>
        parseServerConfig({
          NODE_ENV: 'development',
          DATABASE_URL: 'postgresql://postgres:secret@prod.supabase.co:5432/postgres',
          DATABASE_SSL: 'false',
        }),
      (error: unknown) => error instanceof ConfigurationError,
    );
  });

  it('builds verified pg.PoolConfig with inline CA or CA file path and configurable pool limits', () => {
    const inlineCfg = buildPgPoolConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://postgres:secret@db.example.com:5432/postgres?sslmode=verify-full',
      REDIS_URL: 'redis://redis.example.com:6379',
      DATABASE_SSL_CA: SAMPLE_PEM.replace(/\n/g, '\\n'),
      DATABASE_POOL_MAX: '25',
      DATABASE_POOL_MIN: '2',
      DATABASE_POOL_IDLE_TIMEOUT_MS: '45000',
      DATABASE_POOL_CONNECTION_TIMEOUT_MS: '10000',
      DATABASE_STATEMENT_TIMEOUT_MS: '20000',
    });

    assert.equal(inlineCfg.max, 25);
    assert.equal(inlineCfg.min, 2);
    assert.equal(inlineCfg.idleTimeoutMillis, 45_000);
    assert.equal(inlineCfg.connectionTimeoutMillis, 10_000);
    assert.equal(inlineCfg.statement_timeout, 20_000);
    assert.equal(
      inlineCfg.connectionString,
      'postgresql://postgres:secret@db.example.com:5432/postgres',
    );
    assert.deepEqual(inlineCfg.ssl, {
      rejectUnauthorized: true,
      ca: `${SAMPLE_PEM}\n`,
    });

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'octa-ca-test-'));
    const caPath = path.join(tmpDir, 'ca.crt');
    try {
      fs.writeFileSync(caPath, SAMPLE_PEM, 'utf8');
      const fileCfg = buildPgPoolConfig({
        NODE_ENV: 'staging',
        DATABASE_URL: 'postgresql://postgres:secret@db.example.com:5432/postgres',
        REDIS_URL: 'redis://redis.example.com:6379',
        DATABASE_SSL_CA_PATH: caPath,
      });
      assert.deepEqual(fileCfg.ssl, {
        rejectUnauthorized: true,
        ca: `${SAMPLE_PEM}\n`,
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    assert.throws(
      () =>
        buildPgPoolConfig({
          NODE_ENV: 'production',
          DATABASE_URL: 'postgresql://postgres:secret@db.example.com:5432/postgres',
          REDIS_URL: 'redis://redis.example.com:6379',
          DATABASE_SSL_CA_PATH: '/nonexistent/path/ca.pem',
        }),
      (error: unknown) => error instanceof ConfigurationError,
    );
  });

  it('rejects invalid pool bounds', () => {
    assert.throws(
      () =>
        parseServerConfig({
          NODE_ENV: 'production',
          DATABASE_URL: 'postgresql://postgres:secret@db.example.com:5432/postgres',
          REDIS_URL: 'redis://redis.example.com:6379',
          DATABASE_POOL_MAX: '4',
          DATABASE_POOL_MIN: '8',
        }),
      (error: unknown) => error instanceof ConfigurationError,
    );
  });

  it('allows explicit in-memory fallback only in development and test runtimes', () => {
    const devConfig = parseServerConfig({ NODE_ENV: 'development' });
    assert.equal(devConfig.storageBackend, 'memory');

    const testConfig = parseServerConfig({ NODE_ENV: 'test' });
    assert.equal(testConfig.storageBackend, 'memory');
  });

  it('never reports pingDatabase() healthy when DATABASE_URL is absent', async () => {
    const result = await pingDatabase({ DATABASE_URL: '' });
    assert.equal(result, false);
  });

  it('blocks createAppContainer() in production without DATABASE_URL or REDIS_URL and builds cleanly in test', async () => {
    assert.throws(
      () =>
        createAppContainer({
          NODE_ENV: 'production',
          DATABASE_URL: '',
          REDIS_URL: 'redis://redis.example.com:6379',
        }),
      (error: unknown) => error instanceof ConfigurationError,
    );

    assert.throws(
      () =>
        createAppContainer({
          NODE_ENV: 'production',
          DATABASE_URL: 'postgresql://postgres:secret@db.example.com:5432/postgres',
          REDIS_URL: '',
        }),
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
