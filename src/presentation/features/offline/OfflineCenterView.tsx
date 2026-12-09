import { Download, HardDrive, RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  ClientGatewayError,
  type OfflineExamPack,
  type OutboxQueueEntry,
  type StorageHealthInfo,
} from '../../../application/ports/browser-workspace.port.ts';
import type { EntitlementSnapshot } from '../../../domain/billing/entities.ts';
import type { SubjectWithVersionSummary } from '../../../domain/curriculum/entities.ts';
import { useBrowserServices } from '../../context/BrowserServicesContext.tsx';
import { Button, EmptyState, InlineAlert, Select } from '../../design-system/primitives.tsx';
import { useAuth } from '../auth/AuthContext.tsx';

function formatBytes(bytes: number | null): string {
  if (bytes === null) {
    return '—';
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function OfflineCenterView() {
  const { workspaceGateway, offlineStorage, offlineSync } = useBrowserServices();
  const { user, openAuthModal } = useAuth();
  const [subjects, setSubjects] = useState<readonly SubjectWithVersionSummary[]>([]);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');
  const [packs, setPacks] = useState<readonly OfflineExamPack[]>([]);
  const [outbox, setOutbox] = useState<readonly OutboxQueueEntry[]>([]);
  const [storage, setStorage] = useState<StorageHealthInfo>({
    supported: false,
    quotaBytes: null,
    usageBytes: null,
  });
  const [entitlement, setEntitlement] = useState<EntitlementSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const refreshLocalState = useCallback(async () => {
    const [p, q, st] = await Promise.all([
      offlineStorage.listExamPacks(),
      offlineStorage.listOutbox(),
      offlineStorage.getStorageHealth(),
    ]);
    setPacks(p);
    setOutbox(q);
    setStorage(st);
    if (user) {
      const cachedEnt = await offlineStorage.getEntitlementSnapshot(user.id);
      setEntitlement(cachedEnt);
    }
  }, [offlineStorage, user]);

  useEffect(() => {
    let active = true;
    void Promise.all([
      offlineStorage.listExamPacks(),
      offlineStorage.listOutbox(),
      offlineStorage.getStorageHealth(),
      user ? offlineStorage.getEntitlementSnapshot(user.id) : Promise.resolve(null),
    ]).then(([p, q, st, cachedEnt]) => {
      if (!active) {
        return;
      }
      setPacks(p);
      setOutbox(q);
      setStorage(st);
      if (user) {
        setEntitlement(cachedEnt);
      }
    });
    void workspaceGateway
      .listSubjects({ limit: 50 })
      .then((page) => {
        if (!active) {
          return;
        }
        setSubjects(page.items);
        if (page.items.length > 0) {
          setSelectedSubjectId((prev) => prev || page.items[0]!.id);
        }
      })
      .catch(() => {
        // Offline gracefully skips network subject list
      });
    return () => {
      active = false;
    };
  }, [offlineStorage, user, workspaceGateway]);

  const handleDownloadPack = async () => {
    if (!user) {
      openAuthModal();
      return;
    }
    const subject = subjects.find((s) => s.id === selectedSubjectId);
    if (!subject) {
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const alreadyStoredForSubject = packs.some((p) => p.subjectId === subject.id);
      const countForQuota = alreadyStoredForSubject ? Math.max(0, packs.length - 1) : packs.length;
      const exported = await workspaceGateway.downloadOfflinePack(subject.id, countForQuota);
      await offlineStorage.saveExamPack({
        subjectId: subject.id,
        subjectCode: subject.code,
        subjectName: subject.name,
        packVersion: exported.packVersion,
        exportedAt: exported.exportedAt,
        entitlementExpiresAt: exported.entitlementExpiresAt,
        questions: exported.questions,
      });
      setStatusMsg(
        `Saved ${exported.questions.length} published questions for ${subject.code} to IndexedDB.`,
      );
      await refreshLocalState();
    } catch (err) {
      setErrorMsg(
        err instanceof ClientGatewayError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Failed to download offline pack.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRemovePack = async (subjectId: string) => {
    await offlineStorage.removeExamPack(subjectId);
    await refreshLocalState();
  };

  const handleFlushSync = async () => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const summary = await offlineSync.flushOutbox();
      setStatusMsg(
        `Sync complete: ${summary.syncedCount} accepted, ${summary.duplicateCount} deduplicated, ${summary.conflictCount} conflicts.`,
      );
      await refreshLocalState();
    } catch (err) {
      setErrorMsg(err instanceof ClientGatewayError ? err.message : 'Sync batch failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDiscardOutboxOp = async (operationId: string) => {
    await offlineStorage.removeOutboxOp(operationId);
    await refreshLocalState();
  };

  if (!user) {
    return (
      <EmptyState
        title="Sign in to manage offline packs & sync"
        description="Download entitled UTME subject packs into IndexedDB and reconcile offline CBT outbox mutations."
        action={<Button onClick={openAuthModal}>Sign in</Button>}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
            Offline Packs &amp; Sync Outbox
          </h1>
          <p className="mt-1 text-sm text-muted">
            Structured IndexedDB exam storage, bounded idempotent batch sync, and conflict-safe
            reconciliation.
          </p>
        </div>

        <Button
          size="sm"
          variant="secondary"
          onClick={() => void handleFlushSync()}
          disabled={busy}
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Sync outbox now
        </Button>
      </div>

      {errorMsg ? <InlineAlert tone="error" message={errorMsg} /> : null}
      {statusMsg ? <InlineAlert tone="success" message={statusMsg} /> : null}

      <div className="grid gap-4 rounded-[var(--radius-surface)] border border-rule bg-surface p-5 sm:grid-cols-3">
        <div>
          <p className="text-xs text-muted">IndexedDB Storage Usage</p>
          <p className="mt-1 flex items-center gap-2 font-mono text-base font-semibold text-ink tabular-nums">
            <HardDrive className="h-4 w-4 text-accent" aria-hidden="true" />
            {formatBytes(storage.usageBytes)} / {formatBytes(storage.quotaBytes)}
          </p>
        </div>
        <div>
          <p className="text-xs text-muted">Downloaded Subject Packs</p>
          <p className="mt-1 font-mono text-base font-semibold text-ink tabular-nums">
            {packs.length} {entitlement ? `/ ${entitlement.maxOfflinePacks} allowed` : ''}
          </p>
        </div>
        <div>
          <p className="text-xs text-muted">Pending Outbox Operations</p>
          <p className="mt-1 font-mono text-base font-semibold text-ink tabular-nums">
            {outbox.length}
          </p>
        </div>
      </div>

      {/* Download Subject Pack */}
      <section className="rounded-[var(--radius-surface)] border border-rule bg-surface p-5 space-y-4">
        <h2 className="text-sm font-semibold text-ink">Download Subject Pack for Offline CBT</h2>
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-64">
            <Select
              aria-label="Subject to download offline"
              value={selectedSubjectId}
              onChange={(e) => setSelectedSubjectId(e.target.value)}
            >
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} — {s.name}
                </option>
              ))}
            </Select>
          </div>
          <Button
            size="sm"
            onClick={() => void handleDownloadPack()}
            disabled={busy || !selectedSubjectId}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Save pack to IndexedDB
          </Button>
        </div>

        {packs.length > 0 ? (
          <div className="divide-y divide-rule rounded-[var(--radius-control)] border border-rule">
            {packs.map((pack) => (
              <div key={pack.subjectId} className="flex items-center justify-between px-4 py-3">
                <div>
                  <p className="text-sm font-semibold text-ink">
                    {pack.subjectCode} — {pack.subjectName}
                  </p>
                  <p className="font-mono text-xs text-muted tabular-nums">
                    {pack.questions.length} questions · {pack.packVersion} · Valid until{' '}
                    {new Date(pack.entitlementExpiresAt).toLocaleDateString()}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void handleRemovePack(pack.subjectId)}
                  aria-label={`Remove ${pack.subjectCode} offline pack`}
                >
                  <Trash2 className="h-3.5 w-3.5 text-state-danger" aria-hidden="true" />
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted">
            No offline subject packs cached locally yet. Download a pack above to practice without
            connectivity.
          </p>
        )}
      </section>

      {/* Outbox Queue Inspector & Conflict Resolution */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-ink">Local Outbox &amp; Conflict Queue</h2>
        {outbox.length === 0 ? (
          <div className="rounded-[var(--radius-surface)] border border-rule bg-surface p-5 text-xs text-muted">
            Outbox is clean — all local practice answers and submissions are synchronized with the
            server.
          </div>
        ) : (
          <div className="divide-y divide-rule rounded-[var(--radius-surface)] border border-rule bg-surface">
            {outbox.map((entry) => (
              <div
                key={entry.operation.operationId}
                className="flex flex-wrap items-center justify-between gap-4 p-4"
              >
                <div className="space-y-1">
                  <p className="font-mono text-xs font-semibold text-ink">
                    {entry.operation.operationType} · {entry.status} (v{entry.operation.baseVersion}
                    )
                  </p>
                  <p className="text-xs text-muted">
                    Op {entry.operation.operationId.slice(0, 12)}… ·{' '}
                    {new Date(entry.createdAt).toLocaleString()}
                  </p>
                  {entry.conflictReason ? (
                    <p className="text-xs text-state-danger">{entry.conflictReason}</p>
                  ) : null}
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleDiscardOutboxOp(entry.operation.operationId)}
                >
                  Accept server state &amp; discard
                </Button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
