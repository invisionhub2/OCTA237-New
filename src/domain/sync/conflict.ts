export const MAX_OFFLINE_SYNC_BATCH_SIZE = 50;

export type OfflineOperationType = 'CBT_ANSWER_UPSERT' | 'CBT_SESSION_SUBMIT' | 'STUDY_NOTE_UPSERT';

export interface OfflineOutboxOperation {
  readonly operationId: string;
  readonly operationType: OfflineOperationType;
  readonly entityId: string;
  readonly baseVersion: number;
  readonly clientTimestamp: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

export type SyncOperationOutcomeStatus = 'ACCEPTED' | 'DUPLICATE' | 'CONFLICT' | 'REJECTED';

export interface SyncOperationOutcome {
  readonly operationId: string;
  readonly entityId: string;
  readonly status: SyncOperationOutcomeStatus;
  readonly serverVersion: number | null;
  readonly conflictReason: string | null;
  readonly serverRecord?: Readonly<Record<string, unknown>> | null;
}

/**
 * Deterministic version conflict check:
 * Never silently overwrite newer server state when baseVersion < currentServerVersion.
 */
export function evaluateVersionConflict(params: {
  readonly baseVersion: number;
  readonly currentServerVersion: number | null;
  readonly isImmutableOnServer: boolean;
}): { readonly hasConflict: boolean; readonly reason: string | null } {
  if (params.isImmutableOnServer) {
    return {
      hasConflict: true,
      reason: 'Server record is already finalized/graded and immutable.',
    };
  }
  if (params.currentServerVersion !== null && params.baseVersion < params.currentServerVersion) {
    return {
      hasConflict: true,
      reason: `Stale client baseVersion (${params.baseVersion}) behind serverVersion (${params.currentServerVersion}).`,
    };
  }
  return { hasConflict: false, reason: null };
}
