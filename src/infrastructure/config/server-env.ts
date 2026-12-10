import { LogLevel } from '../../application/ports/logger.port.ts';
import type { PersistenceBackend } from '../../application/ports/runtime.port.ts';
import { ConfigurationError } from '../../domain/errors/app-error.ts';

export enum ServerEnvironment {
  DEVELOPMENT = 'development',
  TEST = 'test',
  STAGING = 'staging',
  PRODUCTION = 'production',
}

export interface ServerRuntimeConfig {
  readonly env: ServerEnvironment;
  readonly logLevel: LogLevel;
  readonly databaseUrl: string | null;
  readonly redisUrl: string | null;
  readonly storageBackend: PersistenceBackend;
  readonly isProduction: boolean;
}

export type ServerRawEnvSource = Readonly<Record<string, string | undefined>>;

const ALLOWED_SERVER_ENVIRONMENTS = new Set<string>(Object.values(ServerEnvironment));
const MEMORY_PERMITTED_ENVIRONMENTS = new Set<ServerEnvironment>([
  ServerEnvironment.DEVELOPMENT,
  ServerEnvironment.TEST,
]);

function readTrimmed(source: ServerRawEnvSource, key: string): string | undefined {
  const value = source[key];
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function validatePostgresUrl(rawUrl: string): string {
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

  return rawUrl;
}

/**
 * Parses and validates server runtime configuration with fail-fast guarantees.
 * Production and staging require a valid PostgreSQL DATABASE_URL; silent in-memory fallback
 * is strictly restricted to development and test environments.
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
  const databaseUrl = rawDatabaseUrl ? validatePostgresUrl(rawDatabaseUrl) : null;

  if (!databaseUrl && !MEMORY_PERMITTED_ENVIRONMENTS.has(env)) {
    throw new ConfigurationError(
      `DATABASE_URL is required when NODE_ENV='${env}'. Silent in-memory fallback is permitted only in development or test environments.`,
      { key: 'DATABASE_URL', env },
    );
  }

  const redisUrl = readTrimmed(source, 'REDIS_URL') ?? null;
  const storageBackend: PersistenceBackend = databaseUrl ? 'postgres' : 'memory';
  const logLevel = env === ServerEnvironment.PRODUCTION ? LogLevel.INFO : LogLevel.DEBUG;

  return Object.freeze({
    env,
    logLevel,
    databaseUrl,
    redisUrl,
    storageBackend,
    isProduction: env === ServerEnvironment.PRODUCTION,
  });
}
