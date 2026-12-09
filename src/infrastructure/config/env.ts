import { LogLevel } from '../../application/ports/logger.port.ts';
import { ConfigurationError } from '../../domain/errors/app-error.ts';

export enum AppEnvironment {
  DEVELOPMENT = 'development',
  STAGING = 'staging',
  TEST = 'test',
  PRODUCTION = 'production',
}

export interface ClientConfig {
  readonly env: AppEnvironment;
  readonly appName: string;
  readonly apiBaseUrl: string;
  readonly logLevel: LogLevel;
  readonly isProduction: boolean;
  readonly isDevelopment: boolean;
}

export type RawEnvSource = Readonly<Record<string, string | boolean | undefined>>;

const ALLOWED_ENVIRONMENTS = new Set<string>(Object.values(AppEnvironment));
const ALLOWED_LOG_LEVELS = new Set<string>(Object.values(LogLevel));

const DEFAULT_APP_NAME = 'JAMB Examination Intelligence Platform';
const DEFAULT_API_BASE_URL = '/api';

function readString(source: RawEnvSource, key: string): string | undefined {
  const raw = source[key];
  if (typeof raw !== 'string') {
    return undefined;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function validateApiBaseUrl(value: string): string {
  if (value.startsWith('//')) {
    throw new ConfigurationError(
      `Invalid VITE_API_BASE_URL '${value}'. Protocol-relative URLs are not permitted.`,
      { key: 'VITE_API_BASE_URL' },
    );
  }

  if (value.startsWith('/')) {
    return value.endsWith('/') && value.length > 1 ? value.slice(0, -1) : value;
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new ConfigurationError(
      `Invalid VITE_API_BASE_URL '${value}'. Expected a relative path starting with '/' or an http(s) URL.`,
      { key: 'VITE_API_BASE_URL' },
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ConfigurationError(
      `Invalid VITE_API_BASE_URL protocol '${parsed.protocol}'. Only http: and https: are permitted.`,
      { key: 'VITE_API_BASE_URL' },
    );
  }

  return parsed.toString().replace(/\/+$/, '');
}

/**
 * Parses and validates client environment variables with fail-fast guarantees.
 * Pure function so it can be unit-tested deterministically without mutating globals.
 */
export function parseClientEnv(source: RawEnvSource): ClientConfig {
  const rawEnv = readString(source, 'VITE_APP_ENV') ?? readString(source, 'MODE') ?? 'development';

  if (!ALLOWED_ENVIRONMENTS.has(rawEnv)) {
    throw new ConfigurationError(
      `Invalid VITE_APP_ENV '${rawEnv}'. Allowed values: ${Array.from(ALLOWED_ENVIRONMENTS).join(', ')}.`,
      { key: 'VITE_APP_ENV', received: rawEnv },
    );
  }

  const env = rawEnv as AppEnvironment;
  const defaultLogLevel = env === AppEnvironment.PRODUCTION ? LogLevel.WARN : LogLevel.INFO;
  const rawLogLevel = readString(source, 'VITE_LOG_LEVEL') ?? defaultLogLevel;

  if (!ALLOWED_LOG_LEVELS.has(rawLogLevel)) {
    throw new ConfigurationError(
      `Invalid VITE_LOG_LEVEL '${rawLogLevel}'. Allowed values: ${Array.from(ALLOWED_LOG_LEVELS).join(', ')}.`,
      { key: 'VITE_LOG_LEVEL', received: rawLogLevel },
    );
  }

  const appName = readString(source, 'VITE_APP_NAME') ?? DEFAULT_APP_NAME;
  const rawApiBaseUrl = readString(source, 'VITE_API_BASE_URL') ?? DEFAULT_API_BASE_URL;
  const apiBaseUrl = validateApiBaseUrl(rawApiBaseUrl);

  return Object.freeze({
    env,
    appName,
    apiBaseUrl,
    logLevel: rawLogLevel as LogLevel,
    isProduction: env === AppEnvironment.PRODUCTION,
    isDevelopment: env === AppEnvironment.DEVELOPMENT,
  });
}

let cachedConfig: ClientConfig | null = null;

/**
 * Returns the validated, immutable client configuration for the current Vite runtime.
 */
export function getClientConfig(): ClientConfig {
  if (cachedConfig === null) {
    const metaEnv = (import.meta as { env?: RawEnvSource }).env ?? {};
    cachedConfig = parseClientEnv(metaEnv);
  }
  return cachedConfig;
}
