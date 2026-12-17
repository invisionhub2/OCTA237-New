import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { ConfigurationError } from '../../domain/errors/app-error.ts';
import {
  buildPgPoolConfig,
  createPgPool,
  extractPgErrorDiagnostics,
  redactDatabaseCredentials,
} from '../index.ts';

describe('PostgreSQL TLS Hardening, CA Verification & Diagnostic Redaction', () => {
  it('enforces strict TLS rejectUnauthorized=true and rejects missing or malformed CA paths', () => {
    const cfg = buildPgPoolConfig({
      NODE_ENV: 'production',
      DATABASE_URL:
        'postgresql://postgres:supersecret@db.example.com:5432/postgres?sslmode=verify-full',
      REDIS_URL: 'redis://localhost:6379',
    });

    assert.deepEqual(cfg.ssl, { rejectUnauthorized: true });
    assert.equal(
      cfg.connectionString,
      'postgresql://postgres:supersecret@db.example.com:5432/postgres',
    );

    assert.throws(
      () =>
        buildPgPoolConfig({
          NODE_ENV: 'production',
          DATABASE_URL: 'postgresql://postgres:secret@db.example.com:5432/postgres',
          REDIS_URL: 'redis://localhost:6379',
          DATABASE_SSL_CA_PATH: '/nonexistent/missing-root-ca.pem',
        }),
      (err: unknown) => err instanceof ConfigurationError,
    );

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'octa-bad-pem-'));
    const badPemPath = path.join(tmpDir, 'bad.pem');
    try {
      fs.writeFileSync(badPemPath, 'not-a-valid-pem-cert', 'utf8');
      assert.throws(
        () =>
          buildPgPoolConfig({
            NODE_ENV: 'production',
            DATABASE_URL: 'postgresql://postgres:secret@db.example.com:5432/postgres',
            REDIS_URL: 'redis://localhost:6379',
            DATABASE_SSL_CA_PATH: badPemPath,
          }),
        (err: unknown) => err instanceof ConfigurationError,
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('redacts database credentials and unwraps PostgreSQL / TLS error causes cleanly', () => {
    const redacted = redactDatabaseCredentials(
      'connect failed postgresql://postgres.abc:SuperSecretPass123@aws-1.pooler.supabase.com:6543/postgres password=mySecretValue',
    );
    assert.ok(!redacted.includes('SuperSecretPass123'));
    assert.ok(!redacted.includes('mySecretValue'));
    assert.ok(redacted.includes('postgresql://***:***@aws-1.pooler.supabase.com:6543/postgres'));
    assert.ok(redacted.includes('password=***'));

    const pgCause = Object.assign(new Error('column "email_verified_at" does not exist'), {
      code: '42703',
      table: 'users',
      detail: 'select from postgresql://user:Secret99@host:5432/db failed',
    });
    const wrapped = new Error('Failed to look up user by email.', { cause: pgCause });
    const diag = extractPgErrorDiagnostics(wrapped);
    assert.equal(diag.code, '42703');
    assert.equal(diag.table, 'users');
    assert.ok(diag.detail && !diag.detail.includes('Secret99'));
    assert.ok(diag.message.includes('Failed to look up user by email.'));
    assert.ok(diag.message.includes('email_verified_at'));
  });

  it('fails TLS handshake with an untrusted CA and succeeds with configured Supabase CA when DATABASE_URL is set', async () => {
    const databaseUrl = process.env.DATABASE_URL?.trim();
    if (!databaseUrl) {
      return;
    }

    const caPath = path.resolve(process.cwd(), 'certs/supabase-root-ca.pem');
    if (!fs.existsSync(caPath)) {
      return;
    }

    // Unrelated valid X.509 self-signed test CA certificate (different root CA)
    const wrongCaPem =
      '-----BEGIN CERTIFICATE-----\n' +
      'MIIDJTCCAg2gAwIBAgIUThVWsYXRAm3h1YjVGi1HpLC6U0IwDQYJKoZIhvcNAQEL\n' +
      'BQAwIjEgMB4GA1UEAwwXdW50cnVzdGVkLXRlc3QtY2EubG9jYWwwHhcNMjYxMjE1\n' +
      'MTUyNDE4WhcNMzYxMjEyMTUyNDE4WjAiMSAwHgYDVQQDDBd1bnRydXN0ZWQtdGVz\n' +
      'dC1jYS5sb2NhbDCCASIwDQYJKoZIhvcNAQEBBQADggEPADCCAQoCggEBAMrRthFD\n' +
      'y+66aknHkXGTUednWfDW8f7TZ2A8ms7kij4g65dbJVYgjzZnsV8f1Xa75pgnt46\n' +
      '/zHn67P02OvttBeFv673+thNZCpYC5PTZbfK/kJl8wN07dzWTnUZIFT9V3ztMh+\n' +
      'Opu7kSxN2/k+ruUEkFUWX6ZmWCIXoTi+1tgUjItOOvTSFAE5hDHgXrePbwuegmc9\n' +
      'E2X3xhzQveUyDX7NC5R5S/ywUAHKE2c73qVj3XtiqYoPM5kguelQr5RQz2Y7gDB\n' +
      'HUl2hiXPirUSvK987FQmMxsASIvwU4GHhxkQdLckSYVqafU2Z9l6wX8XJqxyVOP+\n' +
      'yOfG7S2ZIgyHG0i8hcCAwEAAaNTMFEwHQYDVR0OBBYEFEsOBwdnDvf5N/YJsK8d\n' +
      'q3Syz4ahMB8GA1UdIwQYMBaAFEsOBwdnDvf5N/YJsK8dq3Syz4ahMA8GA1UdEwEB\n' +
      '/wQFMAMBAf8wDQYJKoZIhvcNAQELBQADggEBAIu1Hzj/VCQLnqOAhlI7RlujOXiL\n' +
      'uH1t+i1n5JG9Hd0aEe2eEhFSn9YGdpkI7b+MXqdGmjXQra74mr4rMc6b1pOJK2ZS\n' +
      '/RFXGSdzYeXgxlxZ3zERF55rkPHXteaqQx3N18f5fdK0r3Y6F96NaklGuvvuE3D6\n' +
      'Esf3iSC1NMGPss+RXYPPHyoOr/Xb7PDvVEc3+91vTurTj84qTFlFt/64nfiiVXns\n' +
      'AguIvLxV9TRzsx813EUW1I4S5U2uIcDSkPuXOMDTQnmzfYPyPyJ4sOrtydZvpV7U\n' +
      'KdkX/3ToZ381H4+P5jVNumDmOHWq9fbywKSgoRH0lRgfenjguHZnPbLxpEI=\n' +
      '-----END CERTIFICATE-----';

    const wrongPool = createPgPool({
      NODE_ENV: 'production',
      DATABASE_URL: databaseUrl,
      REDIS_URL: 'redis://localhost:6379',
      DATABASE_SSL: 'true',
      DATABASE_SSL_CA: wrongCaPem,
      DATABASE_POOL_CONNECTION_TIMEOUT_MS: '8000',
    });

    try {
      await assert.rejects(
        async () => {
          await wrongPool.query('SELECT 1');
        },
        (err: unknown) => {
          const diag = extractPgErrorDiagnostics(err);
          return (
            diag.code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
            diag.code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
            diag.code === 'ERR_TLS_CERT_ALTNAME_INVALID' ||
            /certificate|self-signed|unable to verify/i.test(diag.message)
          );
        },
      );
    } finally {
      await wrongPool.end();
    }

    const validPool = createPgPool({
      NODE_ENV: 'production',
      DATABASE_URL: databaseUrl,
      REDIS_URL: 'redis://localhost:6379',
      DATABASE_SSL: 'true',
      DATABASE_SSL_CA_PATH: caPath,
      DATABASE_POOL_CONNECTION_TIMEOUT_MS: '8000',
    });

    try {
      const res = await validPool.query('SELECT 1 AS ok');
      assert.equal(res.rows[0]?.ok, 1);
    } finally {
      await validPool.end();
    }
  });
});
