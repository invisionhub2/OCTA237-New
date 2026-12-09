import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LogLevel } from '../../../application/ports/logger.port.ts';
import { ConfigurationError } from '../../../domain/errors/app-error.ts';
import { AppEnvironment, parseClientEnv } from '../env.ts';

describe('parseClientEnv', () => {
  it('applies safe development defaults when variables are omitted', () => {
    const config = parseClientEnv({});
    assert.equal(config.env, AppEnvironment.DEVELOPMENT);
    assert.equal(config.appName, 'JAMB Examination Intelligence Platform');
    assert.equal(config.apiBaseUrl, '/api');
    assert.equal(config.logLevel, LogLevel.INFO);
    assert.equal(config.isDevelopment, true);
    assert.equal(config.isProduction, false);
    assert.equal(Object.isFrozen(config), true);
  });

  it('defaults log level to warn in production and strips trailing slashes from API URLs', () => {
    const config = parseClientEnv({
      VITE_APP_ENV: 'production',
      VITE_API_BASE_URL: 'https://api.jamb-intel.example.com/v1///',
    });

    assert.equal(config.env, AppEnvironment.PRODUCTION);
    assert.equal(config.logLevel, LogLevel.WARN);
    assert.equal(config.apiBaseUrl, 'https://api.jamb-intel.example.com/v1');
    assert.equal(config.isProduction, true);
  });

  it('falls back to Vite MODE when VITE_APP_ENV is not explicitly set', () => {
    const config = parseClientEnv({ MODE: 'staging', VITE_API_BASE_URL: '/api/v1/' });
    assert.equal(config.env, AppEnvironment.STAGING);
    assert.equal(config.apiBaseUrl, '/api/v1');
  });

  it('fails fast on unsupported environment names', () => {
    assert.throws(
      () => parseClientEnv({ VITE_APP_ENV: 'local-sandbox' }),
      (error: unknown) => error instanceof ConfigurationError,
    );
  });

  it('fails fast on unsupported log levels', () => {
    assert.throws(
      () => parseClientEnv({ VITE_LOG_LEVEL: 'verbose' }),
      (error: unknown) => error instanceof ConfigurationError,
    );
  });

  it('rejects malformed or non-HTTP API base URLs', () => {
    assert.throws(
      () => parseClientEnv({ VITE_API_BASE_URL: 'javascript:alert(1)' }),
      (error: unknown) => error instanceof ConfigurationError,
    );

    assert.throws(
      () => parseClientEnv({ VITE_API_BASE_URL: 'not-a-valid-url' }),
      (error: unknown) => error instanceof ConfigurationError,
    );

    assert.throws(
      () => parseClientEnv({ VITE_API_BASE_URL: '//evil.example.com/api' }),
      (error: unknown) => error instanceof ConfigurationError,
    );

    assert.throws(
      () => parseClientEnv({ VITE_API_BASE_URL: '///evil.example.com' }),
      (error: unknown) => error instanceof ConfigurationError,
    );
  });
});
