import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

export type AppDatabase = NodePgDatabase<typeof schema>;

declare global {
  var _jambPgPool: Pool | undefined;
}

/**
 * Checks whether a Supabase / PostgreSQL connection string is configured.
 */
export function hasDatabaseUrl(): boolean {
  const url = process.env.DATABASE_URL;
  return typeof url === 'string' && url.trim().length > 0;
}

/**
 * Lazily initializes a singleton pg.Pool configured for Supabase PostgreSQL.
 * Never executes eager startup probes; connections open on demand.
 */
export function getDatabasePool(): Pool {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('DATABASE_URL is not configured.');
  }

  if (!globalThis._jambPgPool) {
    const useSsl = process.env.DATABASE_SSL !== 'false';
    globalThis._jambPgPool = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
      ssl: useSsl ? { rejectUnauthorized: false } : false,
    });

    globalThis._jambPgPool.on('error', (error: Error) => {
      console.error(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          level: 'error',
          message: 'Unexpected idle PostgreSQL pool error',
          error: error.message,
        }),
      );
    });
  }

  return globalThis._jambPgPool;
}

export function createDrizzleDb(): AppDatabase {
  return drizzle(getDatabasePool(), { schema });
}

export async function pingDatabase(): Promise<boolean> {
  if (!hasDatabaseUrl()) {
    return false;
  }
  const pool = getDatabasePool();
  await pool.query('SELECT 1');
  return true;
}

export async function closeDatabasePool(): Promise<void> {
  if (globalThis._jambPgPool) {
    const pool = globalThis._jambPgPool;
    globalThis._jambPgPool = undefined;
    await pool.end();
  }
}
