import type { SyncOperationOutcomeStatus } from '../../domain/sync/conflict.ts';

export interface OfflineSyncReceiptRecord {
  readonly id: string;
  readonly userId: string;
  readonly operationId: string;
  readonly operationType: string;
  readonly entityId: string;
  readonly status: SyncOperationOutcomeStatus;
  readonly serverVersion: number | null;
  readonly processedAt: string;
}

export interface OfflineSyncRepository {
  findReceipt(userId: string, operationId: string): Promise<OfflineSyncReceiptRecord | null>;
  saveReceipt(params: {
    readonly userId: string;
    readonly operationId: string;
    readonly operationType: string;
    readonly entityId: string;
    readonly status: SyncOperationOutcomeStatus;
    readonly serverVersion: number | null;
  }): Promise<OfflineSyncReceiptRecord>;
}
