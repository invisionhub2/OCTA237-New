import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';
import { buildPgPoolConfig } from './src/db/index.ts';

const poolCfg = buildPgPoolConfig();

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: {
    url: poolCfg.connectionString!,
    ssl: poolCfg.ssl,
  },
  strict: true,
  verbose: true,
});
