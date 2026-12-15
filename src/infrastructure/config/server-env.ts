import { LogLevel } from '../../application/ports/logger.port.ts';
import type { PersistenceBackend } from '../../application/ports/runtime.port.ts';
import { ConfigurationError } from '../../domain/errors/app-error.ts';

export enum ServerEnvironment {
  DEVELOPMENT = 'development',
  TEST = 'test',
  STAGING = 'staging',
  PRODUCTION = 'production',
}

export interface DatabasePoolConfig {
  readonly max: number;
  readonly min: number;
  readonly idleTimeoutMillis: number;
  readonly connectionTimeoutMillis: number;
  readonly statementTimeoutMs: number;
}

export interface DatabaseTlsConfig {
  readonly enabled: boolean;
  readonly rejectUnauthorized: true;
  readonly inlineCaPem: string | null;
  readonly caFilePath: string | null;
}

export interface DatabaseRuntimeConfig {
  readonly rawUrl: string;
  readonly sanitizedConnectionString: string;
  readonly host: string;
  readonly tls: DatabaseTlsConfig;
  readonly pool: DatabasePoolConfig;
}

export type TrustProxySetting = boolean | number | string | readonly string[];

export interface ServerRuntimeConfig {
  readonly env: ServerEnvironment;
  readonly logLevel: LogLevel;
  readonly databaseUrl: string | null;
  readonly database: DatabaseRuntimeConfig | null;
  readonly redisUrl: string | null;
  readonly storageBackend: PersistenceBackend;
  readonly isProduction: boolean;
  readonly isStrictProduction: boolean;
  readonly trustProxy: TrustProxySetting;
  readonly appBaseUrl: string;
  readonly cookieSecureOverride: boolean | null;
}

export type ServerRawEnvSource = Readonly<Record<string, string | undefined>>;

const ALLOWED_SERVER_ENVIRONMENTS = new Set<string>(Object.values(ServerEnvironment));
const MEMORY_PERMITTED_ENVIRONMENTS = new Set<ServerEnvironment>([
  ServerEnvironment.DEVELOPMENT,
  ServerEnvironment.TEST,
]);
const STRICT_TLS_ENVIRONMENTS = new Set<ServerEnvironment>([
  ServerEnvironment.PRODUCTION,
  ServerEnvironment.STAGING,
]);
const INSECURE_SSL_MODES = new Set(['disable', 'allow', 'prefer', 'no-verify']);
const STRICT_SSL_MODES = new Set(['require', 'verify-ca', 'verify-full']);

function readTrimmed(source: ServerRawEnvSource, key: string): string | undefined {
  const value = source[key];
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseBooleanFlag(source: ServerRawEnvSource, key: string): boolean | undefined {
  const raw = readTrimmed(source, key);
  if (raw === undefined) {
    return undefined;
  }
  const normalized = raw.toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
    return true;
  }
  if (normalized === 'false' || normalized === '0' || normalized === 'no') {
    return false;
  }
  throw new ConfigurationError(
    `Invalid boolean value '${raw}' for ${key}. Expected 'true' or 'false'.`,
    { key, received: raw },
  );
}

function parseBoundedInt(
  source: ServerRawEnvSource,
  key: string,
  defaultValue: number,
  min: number,
  max: number,
): number {
  const raw = readTrimmed(source, key);
  if (raw === undefined) {
    return defaultValue;
  }
  if (!/^-?\d+$/.test(raw)) {
    throw new ConfigurationError(
      `Invalid integer value '${raw}' for ${key}. Expected an integer between ${min} and ${max}.`,
      { key, received: raw },
    );
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new ConfigurationError(`${key} must be between ${min} and ${max} (received ${parsed}).`, {
      key,
      received: parsed,
      min,
      max,
    });
  }
  return parsed;
}

function isLocalOrPrivatePgHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === 'postgres' ||
    host === 'db' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  // Single-label Docker service names on bridge networks (e.g. "ci-smoke-pg-123")
  if (!host.includes('.') && !host.includes(':')) {
    return true;
  }
  // RFC1918 private IPv4 ranges for isolated container networks
  if (host.startsWith('10.') || host.startsWith('192.168.')) {
    return true;
  }
  const match172 = /^172\.(\d{1,3})\./.exec(host);
  if (match172) {
    const secondOctet = Number.parseInt(match172[1]!, 10);
    return secondOctet >= 16 && secondOctet <= 31;
  }
  return false;
}

export function normalizePemCertificate(rawPem: string): string {
  const normalized = rawPem.includes('\\n') ? rawPem.replace(/\\n/g, '\n') : rawPem;
  const trimmed = normalized.trim();
  if (
    !trimmed.includes('-----BEGIN CERTIFICATE-----') ||
    !trimmed.includes('-----END CERTIFICATE-----')
  ) {
    throw new ConfigurationError(
      'DATABASE_SSL_CA must contain a valid PEM-encoded certificate block (BEGIN/END CERTIFICATE).',
      { key: 'DATABASE_SSL_CA' },
    );
  }
  return `${trimmed}\n`;
}

function validatePostgresUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ConfigurationError('DATABASE_URL must be a valid PostgreSQL connection URI.', {
      key: 'DATABASE_URL',
    });
  }

  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new ConfigurationError(
      `Unsupported DATABASE_URL protocol '${parsed.protocol}'. Expected postgres: or postgresql:.`,
      { key: 'DATABASE_URL' },
    );
  }

  if (!parsed.hostname) {
    throw new ConfigurationError('DATABASE_URL must include a valid PostgreSQL host.', {
      key: 'DATABASE_URL',
    });
  }

  return parsed;
}

export function parseDatabaseRuntimeConfig(
  rawUrl: string,
  env: ServerEnvironment,
  source: ServerRawEnvSource = process.env,
): DatabaseRuntimeConfig {
  const parsedUrl = validatePostgresUrl(rawUrl);
  const rejectUnauthorizedFlag = parseBooleanFlag(source, 'DATABASE_SSL_REJECT_UNAUTHORIZED');
  if (rejectUnauthorizedFlag === false) {
    throw new ConfigurationError(
      'Disabling TLS certificate verification via DATABASE_SSL_REJECT_UNAUTHORIZED=false is strictly prohibited.',
      { key: 'DATABASE_SSL_REJECT_UNAUTHORIZED' },
    );
  }

  const sslModeRaw = parsedUrl.searchParams.get('sslmode')?.trim().toLowerCase() ?? null;
  const useLibpqCompat =
    parsedUrl.searchParams.get('uselibpqcompat')?.trim().toLowerCase() === 'true';
  const explicitSslFlag = parseBooleanFlag(source, 'DATABASE_SSL');
  const strictTlsRequired = STRICT_TLS_ENVIRONMENTS.has(env);

  if (sslModeRaw && !INSECURE_SSL_MODES.has(sslModeRaw) && !STRICT_SSL_MODES.has(sslModeRaw)) {
    throw new ConfigurationError(
      `Unsupported PostgreSQL sslmode '${sslModeRaw}' in DATABASE_URL.`,
      { key: 'DATABASE_URL', sslmode: sslModeRaw },
    );
  }

  if (sslModeRaw && INSECURE_SSL_MODES.has(sslModeRaw)) {
    if (strictTlsRequired) {
      throw new ConfigurationError(
        `Insecure PostgreSQL sslmode='${sslModeRaw}' is forbidden when NODE_ENV='${env}'. Server certificate verification is mandatory.`,
        { key: 'DATABASE_URL', env, sslmode: sslModeRaw },
      );
    }
    if (explicitSslFlag === true) {
      throw new ConfigurationError(
        `Conflicting TLS configuration: DATABASE_SSL=true cannot be combined with sslmode=${sslModeRaw}.`,
        { key: 'DATABASE_SSL', sslmode: sslModeRaw },
      );
    }
  }

  if (useLibpqCompat && sslModeRaw === 'require' && strictTlsRequired) {
    throw new ConfigurationError(
      `Insecure PostgreSQL TLS compatibility flag 'uselibpqcompat=true' with 'sslmode=require' bypasses certificate verification and is forbidden when NODE_ENV='${env}'.`,
      { key: 'DATABASE_URL', env },
    );
  }

  if (explicitSslFlag === false) {
    if (strictTlsRequired) {
      throw new ConfigurationError(
        `DATABASE_SSL=false is forbidden when NODE_ENV='${env}'. Encrypted PostgreSQL TLS with certificate verification is required.`,
        { key: 'DATABASE_SSL', env },
      );
    }
    if (sslModeRaw && STRICT_SSL_MODES.has(sslModeRaw)) {
      throw new ConfigurationError(
        `Conflicting TLS configuration: DATABASE_SSL=false cannot be combined with sslmode=${sslModeRaw}.`,
        { key: 'DATABASE_SSL', sslmode: sslModeRaw },
      );
    }
  }

  const tlsDisabledViaUrl = sslModeRaw !== null && INSECURE_SSL_MODES.has(sslModeRaw);
  const tlsEnabled = explicitSslFlag === false ? false : !tlsDisabledViaUrl;

  if (!tlsEnabled && !isLocalOrPrivatePgHost(parsedUrl.hostname)) {
    throw new ConfigurationError(
      `Disabling PostgreSQL TLS is permitted only for local/private development or test hosts, not remote host '${parsedUrl.hostname}'.`,
      { key: 'DATABASE_SSL', host: parsedUrl.hostname, env },
    );
  }

  const rawInlineCa = readTrimmed(source, 'DATABASE_SSL_CA');
  const caFilePath = readTrimmed(source, 'DATABASE_SSL_CA_PATH') ?? null;
  if (rawInlineCa && caFilePath) {
    throw new ConfigurationError(
      'Specify either DATABASE_SSL_CA or DATABASE_SSL_CA_PATH, not both.',
      { key: 'DATABASE_SSL_CA' },
    );
  }
  const inlineCaPem = rawInlineCa ? normalizePemCertificate(rawInlineCa) : null;

  const maxPool = parseBoundedInt(source, 'DATABASE_POOL_MAX', 10, 1, 100);
  const minPool = parseBoundedInt(source, 'DATABASE_POOL_MIN', 0, 0, maxPool);
  const idleTimeoutMillis = parseBoundedInt(
    source,
    'DATABASE_POOL_IDLE_TIMEOUT_MS',
    30_000,
    1_000,
    600_000,
  );
  const connectionTimeoutMillis = parseBoundedInt(
    source,
    'DATABASE_POOL_CONNECTION_TIMEOUT_MS',
    15_000,
    1_000,
    120_000,
  );
  const statementTimeoutMs = parseBoundedInt(
    source,
    'DATABASE_STATEMENT_TIMEOUT_MS',
    30_000,
    0,
    600_000,
  );

  // Strip URL TLS query parameters so pg-connection-string cannot silently
  // override explicit tls/rejectUnauthorized settings enforced by getDatabasePool().
  const sanitizedUrl = new URL(parsedUrl.toString());
  sanitizedUrl.searchParams.delete('sslmode');
  sanitizedUrl.searchParams.delete('uselibpqcompat');
  sanitizedUrl.searchParams.delete('sslrootcert');

  return Object.freeze({
    rawUrl,
    sanitizedConnectionString: sanitizedUrl.toString(),
    host: parsedUrl.hostname,
    tls: Object.freeze({
      enabled: tlsEnabled,
      rejectUnauthorized: true as const,
      inlineCaPem,
      caFilePath,
    }),
    pool: Object.freeze({
      max: maxPool,
      min: minPool,
      idleTimeoutMillis,
      connectionTimeoutMillis,
      statementTimeoutMs,
    }),
  });
}

function parseTrustProxy(source: ServerRawEnvSource): TrustProxySetting {
  const raw = readTrimmed(source, 'TRUST_PROXY');
  if (raw === undefined) {
    return 1;
  }
  const normalized = raw.toLowerCase();
  if (normalized === 'false') {
    return false;
  }
  if (normalized === 'true') {
    return true;
  }
  if (/^\d+$/.test(raw)) {
    const hops = Number.parseInt(raw, 10);
    if (!Number.isSafeInteger(hops) || hops < 0 || hops > 16) {
      throw new ConfigurationError('TRUST_PROXY integer hop count must be between 0 and 16.', {
        key: 'TRUST_PROXY',
        received: raw,
      });
    }
    return hops;
  }
  if (raw.includes(',')) {
    const entries = raw
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
    if (entries.length === 0) {
      throw new ConfigurationError('TRUST_PROXY comma-separated list cannot be empty.', {
        key: 'TRUST_PROXY',
      });
    }
    return entries;
  }
  return raw;
}

function parseAppBaseUrl(source: ServerRawEnvSource, env: ServerEnvironment): string {
  const raw = readTrimmed(source, 'APP_BASE_URL') ?? 'http://localhost:3000';
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ConfigurationError('APP_BASE_URL must be a valid HTTP/HTTPS origin URL.', {
      key: 'APP_BASE_URL',
      received: raw,
    });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ConfigurationError(
      `Unsupported APP_BASE_URL protocol '${parsed.protocol}'. Expected http: or https:.`,
      { key: 'APP_BASE_URL' },
    );
  }
  if (parsed.pathname !== '/' || parsed.search || parsed.hash) {
    return `${parsed.protocol}//${parsed.host}`;
  }
  if (!parsed.host) {
    throw new ConfigurationError('APP_BASE_URL must include a hostname.', {
      key: 'APP_BASE_URL',
      env,
    });
  }
  return `${parsed.protocol}//${parsed.host}`;
}

function parseRedisUrl(source: ServerRawEnvSource, env: ServerEnvironment): string | null {
  const raw = readTrimmed(source, 'REDIS_URL');
  if (!raw) {
    if (STRICT_TLS_ENVIRONMENTS.has(env)) {
      throw new ConfigurationError(
        `REDIS_URL is required when NODE_ENV='${env}'. Shared Redis cache, event bus, rate limiting, and BullMQ queues cannot fall back to in-memory adapters.`,
        { key: 'REDIS_URL', env },
      );
    }
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ConfigurationError('REDIS_URL must be a valid Redis connection URI.', {
      key: 'REDIS_URL',
    });
  }

  if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
    throw new ConfigurationError(
      `Unsupported REDIS_URL protocol '${parsed.protocol}'. Expected redis: or rediss:.`,
      { key: 'REDIS_URL' },
    );
  }

  if (!parsed.hostname) {
    throw new ConfigurationError('REDIS_URL must include a valid Redis host.', {
      key: 'REDIS_URL',
    });
  }

  return raw;
}

/**
 * Parses and validates server runtime configuration with fail-fast guarantees.
 * Production and staging require a valid PostgreSQL DATABASE_URL with verified TLS
 * and a valid REDIS_URL; silent in-memory fallback is strictly restricted to development and test environments.
 */
export function parseServerConfig(source: ServerRawEnvSource = process.env): ServerRuntimeConfig {
  const rawEnv = readTrimmed(source, 'NODE_ENV') ?? ServerEnvironment.DEVELOPMENT;
  if (!ALLOWED_SERVER_ENVIRONMENTS.has(rawEnv)) {
    throw new ConfigurationError(
      `Invalid NODE_ENV '${rawEnv}'. Allowed values: ${Array.from(ALLOWED_SERVER_ENVIRONMENTS).join(', ')}.`,
      { key: 'NODE_ENV', received: rawEnv },
    );
  }

  const env = rawEnv as ServerEnvironment;
  const rawDatabaseUrl = readTrimmed(source, 'DATABASE_URL');
  const database = rawDatabaseUrl ? parseDatabaseRuntimeConfig(rawDatabaseUrl, env, source) : null;
  const databaseUrl = database ? database.rawUrl : null;

  if (!databaseUrl && !MEMORY_PERMITTED_ENVIRONMENTS.has(env)) {
    throw new ConfigurationError(
      `DATABASE_URL is required when NODE_ENV='${env}'. Silent in-memory fallback is permitted only in development or test environments.`,
      { key: 'DATABASE_URL', env },
    );
  }

  const redisUrl = parseRedisUrl(source, env);
  const storageBackend: PersistenceBackend = databaseUrl ? 'postgres' : 'memory';
  const logLevel = env === ServerEnvironment.PRODUCTION ? LogLevel.INFO : LogLevel.DEBUG;
  const trustProxy = parseTrustProxy(source);
  const appBaseUrl = parseAppBaseUrl(source, env);
  const rawCookieSecure = readTrimmed(source, 'COOKIE_SECURE');
  const cookieSecureOverride =
    rawCookieSecure?.toLowerCase() === 'auto'
      ? null
      : (parseBooleanFlag(source, 'COOKIE_SECURE') ?? null);

  return Object.freeze({
    env,
    logLevel,
    databaseUrl,
    database,
    redisUrl,
    storageBackend,
    isProduction: env === ServerEnvironment.PRODUCTION,
    isStrictProduction: STRICT_TLS_ENVIRONMENTS.has(env),
    trustProxy,
    appBaseUrl,
    cookieSecureOverride,
  });
}
