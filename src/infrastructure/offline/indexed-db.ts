import type { EntitlementSnapshot } from '../../domain/billing/entities.ts';
import type { ContentBlock } from '../../domain/questions/content-blocks.ts';
import type { OptionKey, QuestionOption } from '../../domain/questions/entities.ts';
import type { OfflineOutboxOperation } from '../../domain/sync/conflict.ts';

const DB_NAME = 'jamb_intel_offline_db';
const DB_VERSION = 1;

export interface OfflineExamPack {
  readonly subjectId: string;
  readonly subjectCode: string;
  readonly subjectName: string;
  readonly packVersion: string;
  readonly exportedAt: string;
  readonly entitlementExpiresAt: string;
  readonly questions: readonly {
    readonly questionId: string;
    readonly questionVersionId: string;
    readonly questionCode: string;
    readonly topicId: string | null;
    readonly difficulty: string;
    readonly stemBlocks: readonly ContentBlock[];
    readonly options: readonly QuestionOption[];
    readonly correctOption: OptionKey;
    readonly explanationBlocks: readonly ContentBlock[];
  }[];
}

export interface OutboxQueueEntry {
  readonly operation: OfflineOutboxOperation;
  readonly status: 'PENDING' | 'CONFLICT' | 'FAILED';
  readonly conflictReason?: string | null;
  readonly serverRecord?: Readonly<Record<string, unknown>> | null;
  readonly createdAt: string;
}

export interface StorageHealthInfo {
  readonly supported: boolean;
  readonly quotaBytes: number | null;
  readonly usageBytes: number | null;
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this runtime.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('exam_packs')) {
        db.createObjectStore('exam_packs', { keyPath: 'subjectId' });
      }
      if (!db.objectStoreNames.contains('outbox_ops')) {
        db.createObjectStore('outbox_ops', { keyPath: 'operation.operationId' });
      }
      if (!db.objectStoreNames.contains('entitlements')) {
        db.createObjectStore('entitlements', { keyPath: 'userId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open offline IndexedDB.'));
  });
}

function runTx<T>(
  storeName: 'exam_packs' | 'outbox_ops' | 'entitlements',
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openOfflineDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = fn(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          const err = req.error;
          if (err && err.name === 'QuotaExceededError') {
            reject(
              new Error(
                'Browser offline storage quota exceeded. Remove older subject packs to free space.',
              ),
            );
            return;
          }
          reject(err ?? new Error('IndexedDB transaction failed.'));
        };
      }),
  );
}

export const offlineDb = {
  async saveExamPack(pack: OfflineExamPack): Promise<void> {
    await runTx('exam_packs', 'readwrite', (store) => store.put(pack));
  },
  async listExamPacks(): Promise<readonly OfflineExamPack[]> {
    try {
      return await runTx<OfflineExamPack[]>('exam_packs', 'readonly', (store) => store.getAll());
    } catch {
      return [];
    }
  },
  async removeExamPack(subjectId: string): Promise<void> {
    await runTx('exam_packs', 'readwrite', (store) => store.delete(subjectId));
  },
  async enqueueOutbox(entry: OutboxQueueEntry): Promise<void> {
    await runTx('outbox_ops', 'readwrite', (store) => store.put(entry));
  },
  async listOutbox(): Promise<readonly OutboxQueueEntry[]> {
    try {
      const items = await runTx<OutboxQueueEntry[]>('outbox_ops', 'readonly', (store) =>
        store.getAll(),
      );
      return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    } catch {
      return [];
    }
  },
  async removeOutboxOp(operationId: string): Promise<void> {
    await runTx('outbox_ops', 'readwrite', (store) => store.delete(operationId));
  },
  async saveEntitlementSnapshot(snapshot: EntitlementSnapshot): Promise<void> {
    await runTx('entitlements', 'readwrite', (store) => store.put(snapshot));
  },
  async getEntitlementSnapshot(userId: string): Promise<EntitlementSnapshot | null> {
    try {
      const item = await runTx<EntitlementSnapshot | undefined>(
        'entitlements',
        'readonly',
        (store) => store.get(userId),
      );
      return item ?? null;
    } catch {
      return null;
    }
  },
  async getStorageHealth(): Promise<StorageHealthInfo> {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
      return { supported: false, quotaBytes: null, usageBytes: null };
    }
    try {
      const estimate = await navigator.storage.estimate();
      return {
        supported: true,
        quotaBytes: estimate.quota ?? null,
        usageBytes: estimate.usage ?? null,
      };
    } catch {
      return { supported: false, quotaBytes: null, usageBytes: null };
    }
  },
};
