import fs from 'node:fs';
import path from 'node:path';
import type { ConnectionOptions } from 'node:tls';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';
import { ConfigurationError } from '../domain/errors/app-error.ts';
import {
  normalizePemCertificate,
  parseDatabaseRuntimeConfig,
  ServerEnvironment,
  type DatabaseRuntimeConfig,
  type ServerRawEnvSource,
} from '../infrastructure/config/server-env.ts';
import * as schema from './schema.ts';

export type AppDatabase = NodePgDatabase<typeof schema>;

declare global {
  var _jambPgPool: Pool | undefined;
}

/**
 * Checks whether a PostgreSQL connection string is configured.
 */
export function hasDatabaseUrl(source: ServerRawEnvSource = process.env): boolean {
  const url = source.DATABASE_URL;
  return typeof url === 'string' && url.trim().length > 0;
}

function resolveSslCaCertificate(dbConfig: DatabaseRuntimeConfig): string | undefined {
  if (dbConfig.tls.inlineCaPem) {
    return dbConfig.tls.inlineCaPem;
  }
  if (!dbConfig.tls.caFilePath) {
    return undefined;
  }

  const resolvedPath = path.isAbsolute(dbConfig.tls.caFilePath)
    ? dbConfig.tls.caFilePath
    : path.resolve(process.cwd(), dbConfig.tls.caFilePath);

  if (!fs.existsSync(resolvedPath)) {
    throw new ConfigurationError(`DATABASE_SSL_CA_PATH does not exist at '${resolvedPath}'.`, {
      key: 'DATABASE_SSL_CA_PATH',
      resolvedPath,
    });
  }

  let fileContent: string;
  try {
    fileContent = fs.readFileSync(resolvedPath, 'utf8');
  } catch (error) {
    throw new ConfigurationError(
      `Unable to read DATABASE_SSL_CA_PATH at '${resolvedPath}': ${error instanceof Error ? error.message : String(error)}`,
      { key: 'DATABASE_SSL_CA_PATH', resolvedPath },
    );
  }

  return normalizePemCertificate(fileContent);
}

/**
 * Builds an explicit, verified pg.PoolConfig honoring strict TLS certificate
 * verification (`rejectUnauthorized: true`) and bounded connection/statement timeouts.
 */
export function buildPgPoolConfig(source: ServerRawEnvSource = process.env): PoolConfig {
  const connectionString = source.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new ConfigurationError('DATABASE_URL is not configured.', { key: 'DATABASE_URL' });
  }

  const rawEnv = source.NODE_ENV?.trim() || ServerEnvironment.DEVELOPMENT;
  const env = (Object.values(ServerEnvironment) as string[]).includes(rawEnv)
    ? (rawEnv as ServerEnvironment)
    : ServerEnvironment.DEVELOPMENT;

  const dbConfig = parseDatabaseRuntimeConfig(connectionString, env, source);
  const sslOptions: false | ConnectionOptions = dbConfig.tls.enabled
    ? (() => {
        const ca = resolveSslCaCertificate(dbConfig);
        return {
          rejectUnauthorized: true,
          ...(ca ? { ca } : {}),
        };
      })()
    : false;

  return {
    connectionString: dbConfig.sanitizedConnectionString,
    max: dbConfig.pool.max,
    min: dbConfig.pool.min,
    idleTimeoutMillis: dbConfig.pool.idleTimeoutMillis,
    connectionTimeoutMillis: dbConfig.pool.connectionTimeoutMillis,
    ...(dbConfig.pool.statementTimeoutMs > 0
      ? { statement_timeout: dbConfig.pool.statementTimeoutMs }
      : {}),
    ssl: sslOptions,
  };
}

export interface PgErrorDiagnostics {
  readonly code?: string;
  readonly errno?: string | number;
  readonly syscall?: string;
  readonly address?: string;
  readonly port?: number;
  readonly constraint?: string;
  readonly table?: string;
  readonly schema?: string;
  readonly column?: string;
  readonly detail?: string;
  readonly message: string;
}

/**
 * Redacts embedded credentials in PostgreSQL URLs, query parameters, and key=value strings
 * so diagnostic logs never expose secrets.
 */
export function redactDatabaseCredentials(raw: string): string {
  return raw
    .replace(/postgres(?:ql)?:\/\/([^:@\s]+):([^@\s]+)@/gi, 'postgresql://***:***@')
    .replace(/(password|passwd|secret|token)\s*=\s*([^\s;,&]+)/gi, '$1=***');
}

/**
 * Safely extracts PostgreSQL, node:tls, and socket error diagnostics (unwrapping `.cause`)
 * with embedded secrets redacted.
 */
export function extractPgErrorDiagnostics(error: unknown): PgErrorDiagnostics {
  const candidates: Record<string, unknown>[] = [];
  let current: unknown = error;
  const seen = new Set<unknown>();
  while (typeof current === 'object' && current !== null && !seen.has(current)) {
    seen.add(current);
    candidates.push(current as Record<string, unknown>);
    current = (current as { cause?: unknown }).cause;
  }

  const deepestFirst = [...candidates].reverse();
  const pickString = (key: string): string | undefined => {
    for (const c of deepestFirst) {
      const val = c[key];
      if (typeof val === 'string' && val.trim().length > 0) {
        return redactDatabaseCredentials(val.trim());
      }
    }
    return undefined;
  };

  const pickNumber = (key: string): number | undefined => {
    for (const c of deepestFirst) {
      const val = c[key];
      if (typeof val === 'number' && Number.isFinite(val)) {
        return val;
      }
    }
    return undefined;
  };

  const rawMessages = candidates
    .map((c) => (typeof c.message === 'string' ? c.message.trim() : ''))
    .filter((m) => m.length > 0);
  const message =
    rawMessages.length > 0
      ? redactDatabaseCredentials(rawMessages.join(' | '))
      : redactDatabaseCredentials(String(error ?? 'Unknown database error'));

  const errnoRaw = deepestFirst
    .map((c) => c.errno)
    .find((v) => typeof v === 'string' || typeof v === 'number');

  return {
    ...(pickString('code') ? { code: pickString('code') } : {}),
    ...(errnoRaw !== undefined ? { errno: errnoRaw } : {}),
    ...(pickString('syscall') ? { syscall: pickString('syscall') } : {}),
    ...(pickString('address') ? { address: pickString('address') } : {}),
    ...(pickNumber('port') !== undefined ? { port: pickNumber('port') } : {}),
    ...(pickString('constraint') ? { constraint: pickString('constraint') } : {}),
    ...(pickString('table') ? { table: pickString('table') } : {}),
    ...(pickString('schema') ? { schema: pickString('schema') } : {}),
    ...(pickString('column') ? { column: pickString('column') } : {}),
    ...(pickString('detail') ? { detail: pickString('detail') } : {}),
    message: message.slice(0, 500),
  };
}

/**
 * Creates a standalone pg.Pool from an explicit env source (useful for isolated tests
 * and CLI scripts that must avoid polluting global process-wide singleton state).
 */
export function createPgPool(source: ServerRawEnvSource = process.env): Pool {
  const pool = new Pool(buildPgPoolConfig(source));
  pool.on('error', (error: Error) => {
    const { message: causeMessage, ...restDiag } = extractPgErrorDiagnostics(error);
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'error',
        message: 'Unexpected idle PostgreSQL pool error',
        causeMessage,
        ...restDiag,
      }),
    );
  });
  return pool;
}

/**
 * Lazily initializes a singleton pg.Pool configured for PostgreSQL.
 * Never executes eager startup probes; validates TLS and pool options up front.
 */
export function getDatabasePool(source: ServerRawEnvSource = process.env): Pool {
  if (!globalThis._jambPgPool) {
    globalThis._jambPgPool = createPgPool(source);
  }
  return globalThis._jambPgPool;
}

export function createDrizzleDb(source: ServerRawEnvSource = process.env): AppDatabase {
  return drizzle(getDatabasePool(source), { schema });
}

export async function pingDatabase(source: ServerRawEnvSource = process.env): Promise<boolean> {
  if (!hasDatabaseUrl(source)) {
    return false;
  }
  const pool = getDatabasePool(source);
  try {
    await pool.query('SELECT 1');
    return true;
  } catch (error) {
    const { message: causeMessage, ...restDiag } = extractPgErrorDiagnostics(error);
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'error',
        message: 'PostgreSQL health ping failed',
        causeMessage,
        ...restDiag,
      }),
    );
    throw error;
  }
}

export async function closeDatabasePool(): Promise<void> {
  if (globalThis._jambPgPool) {
    const pool = globalThis._jambPgPool;
    globalThis._jambPgPool = undefined;
    await pool.end();
  }
}
