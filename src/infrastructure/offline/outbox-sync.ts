import type {
  BrowserOfflineSyncPort,
  OutboxQueueEntry,
  SyncFlushSummary,
} from '../../application/ports/browser-workspace.port.ts';
import {
  MAX_OFFLINE_SYNC_BATCH_SIZE,
  type OfflineOutboxOperation,
  type SyncOperationOutcome,
} from '../../domain/sync/conflict.ts';
import { apiClient, getAuthToken } from '../http/api-client.ts';
import { offlineDb } from './indexed-db.ts';

export type { SyncFlushSummary };

export async function enqueueOfflineOperation(operation: OfflineOutboxOperation): Promise<void> {
  const entry: OutboxQueueEntry = {
    operation,
    status: 'PENDING',
    createdAt: new Date().toISOString(),
  };
  await offlineDb.enqueueOutbox(entry);

  // Register Background Sync if browser supports ServiceWorkerRegistration.sync
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.ready;
      const syncReg = reg as ServiceWorkerRegistration & {
        sync?: { register: (tag: string) => Promise<void> };
      };
      if (syncReg.sync) {
        await syncReg.sync.register('jamb-outbox-sync');
      }
    } catch {
      // Background sync registration is progressive enhancement; online listener handles fallback
    }
  }
}

let cookieSessionActive = false;

export function setOfflineSyncSessionActive(active: boolean): void {
  cookieSessionActive = active;
}

/**
 * Flushes pending outbox operations in bounded batches with deterministic conflict resolution.
 */
export async function flushOfflineOutbox(): Promise<SyncFlushSummary> {
  const allEntries = await offlineDb.listOutbox();
  const pending = allEntries.filter((e) => e.status === 'PENDING');
  if (
    pending.length === 0 ||
    (!getAuthToken() && !cookieSessionActive) ||
    (typeof navigator !== 'undefined' && !navigator.onLine)
  ) {
    return {
      syncedCount: 0,
      duplicateCount: 0,
      conflictCount: allEntries.filter((e) => e.status === 'CONFLICT').length,
      remainingCount: pending.length,
      outcomes: [],
    };
  }

  let syncedCount = 0;
  let duplicateCount = 0;
  let conflictCount = 0;
  const allOutcomes: SyncOperationOutcome[] = [];

  for (let i = 0; i < pending.length; i += MAX_OFFLINE_SYNC_BATCH_SIZE) {
    const chunk = pending.slice(i, i + MAX_OFFLINE_SYNC_BATCH_SIZE);
    const response = await apiClient.syncOfflineBatch(chunk.map((c) => c.operation));
    await offlineDb.saveEntitlementSnapshot(response.serverEntitlements);

    for (const outcome of response.outcomes) {
      allOutcomes.push(outcome);
      if (outcome.status === 'ACCEPTED') {
        syncedCount += 1;
        await offlineDb.removeOutboxOp(outcome.operationId);
      } else if (outcome.status === 'DUPLICATE') {
        duplicateCount += 1;
        await offlineDb.removeOutboxOp(outcome.operationId);
      } else if (outcome.status === 'CONFLICT') {
        conflictCount += 1;
        const original = chunk.find((c) => c.operation.operationId === outcome.operationId);
        if (original) {
          await offlineDb.enqueueOutbox({
            ...original,
            status: 'CONFLICT',
            conflictReason: outcome.conflictReason,
            serverRecord: outcome.serverRecord ?? null,
          });
        }
      }
    }
  }

  const after = await offlineDb.listOutbox();
  return {
    syncedCount,
    duplicateCount,
    conflictCount,
    remainingCount: after.filter((e) => e.status === 'PENDING').length,
    outcomes: allOutcomes,
  };
}

export const offlineSyncAdapter: BrowserOfflineSyncPort = {
  setSessionActive: setOfflineSyncSessionActive,
  enqueueOperation: enqueueOfflineOperation,
  flushOutbox: flushOfflineOutbox,
  listStudyNotes: () => apiClient.listStudyNotes(),
};
