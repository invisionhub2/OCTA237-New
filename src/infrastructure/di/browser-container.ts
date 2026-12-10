import type { BrowserAppDependencies } from '../../application/ports/browser-workspace.port.ts';
import { BrowserAuthFacade } from '../../application/services/browser-auth.facade.ts';
import { getClientConfig } from '../config/env.ts';
import { apiClient } from '../http/api-client.ts';
import { ConsoleLogger } from '../logging/console-logger.ts';
import { offlineDb } from '../offline/indexed-db.ts';
import { offlineSyncAdapter } from '../offline/outbox-sync.ts';

/**
 * Authoritative Browser Composition Root.
 * Wires client environment config, structured logger, in-memory HTTP gateway,
 * IndexedDB offline store, outbox synchronizer, and authentication application facade.
 */
export function createBrowserContainer(): BrowserAppDependencies {
  const config = getClientConfig();
  const logger = new ConsoleLogger(config.logLevel, {
    service: 'web',
    env: config.env,
  });
  const auth = new BrowserAuthFacade(apiClient);

  return {
    logger,
    auth,
    users: apiClient,
    curriculum: apiClient,
    questions: apiClient,
    extraction: apiClient,
    media: apiClient,
    cbt: apiClient,
    analytics: apiClient,
    predictions: apiClient,
    mastery: apiClient,
    billing: apiClient,
    offlineStorage: offlineDb,
    offlineSync: offlineSyncAdapter,
    notifications: apiClient,
    monitoring: apiClient,
  };
}
