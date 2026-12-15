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

export interface StudyNoteRecord {
  readonly id: string;
  readonly userId: string;
  readonly noteKey: string;
  readonly subjectId: string | null;
  readonly topicId: string | null;
  readonly title: string;
  readonly content: string;
  readonly lockVersion: number;
  readonly createdAt: string;
  readonly updatedAt: string;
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
  findStudyNote(userId: string, noteKey: string): Promise<StudyNoteRecord | null>;
  listStudyNotes(userId: string, limit?: number): Promise<readonly StudyNoteRecord[]>;
  upsertStudyNote(params: {
    readonly userId: string;
    readonly noteKey: string;
    readonly subjectId: string | null;
    readonly topicId: string | null;
    readonly title: string;
    readonly content: string;
  }): Promise<StudyNoteRecord>;
}
