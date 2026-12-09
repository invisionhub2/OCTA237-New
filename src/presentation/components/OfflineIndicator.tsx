import { RefreshCw, WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { offlineDb } from '../../infrastructure/offline/indexed-db.ts';
import { flushOfflineOutbox } from '../../infrastructure/offline/outbox-sync.ts';

export function OfflineIndicator({ onSyncComplete }: { readonly onSyncComplete?: () => void }) {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [pendingCount, setPendingCount] = useState<number>(0);

  useEffect(() => {
    let active = true;
    const refreshQueue = () => {
      void offlineDb.listOutbox().then((items) => {
        if (active) {
          setPendingCount(items.length);
        }
      });
    };

    const handleOnline = () => {
      setIsOnline(true);
      void flushOfflineOutbox().then(() => {
        refreshQueue();
        onSyncComplete?.();
      });
    };
    const handleOffline = () => {
      setIsOnline(false);
      refreshQueue();
    };

    refreshQueue();
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    const interval = window.setInterval(refreshQueue, 8000);

    return () => {
      active = false;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.clearInterval(interval);
    };
  }, [onSyncComplete]);

  if (isOnline && pendingCount === 0) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`inline-flex items-center gap-2 rounded-[var(--radius-control)] border px-2.5 py-1 text-xs font-medium ${
        !isOnline
          ? 'border-state-amber/40 bg-state-amber-tint text-state-amber'
          : 'border-rule bg-surface-subtle text-ink-secondary'
      }`}
    >
      {!isOnline ? (
        <>
          <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Offline mode</span>
        </>
      ) : (
        <>
          <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="tabular-nums">{pendingCount} queued</span>
        </>
      )}
    </div>
  );
}
