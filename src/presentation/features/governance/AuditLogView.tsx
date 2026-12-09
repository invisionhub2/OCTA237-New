import { Search } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { AuditLogRecord } from '../../../application/ports/auth.repository.port.ts';
import { Permission, ROLE_LABELS } from '../../../domain/auth/rbac.ts';
import { ClientGatewayError } from '../../../application/ports/browser-workspace.port.ts';
import {
  Button,
  EmptyState,
  InlineAlert,
  Input,
  Select,
  SkeletonRows,
} from '../../design-system/primitives.tsx';
import { useBrowserServices } from '../../context/BrowserServicesContext.tsx';
import { useAuth } from '../auth/AuthContext.tsx';

export default function AuditLogView() {
  const { workspaceGateway } = useBrowserServices();
  const { user, can, openAuthModal } = useAuth();
  const canReadAudit = can(Permission.AUDIT_READ);

  const [entries, setEntries] = useState<readonly AuditLogRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [resourceType, setResourceType] = useState('');
  const [actionSearch, setActionSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(
    async (cursor?: string) => {
      if (!canReadAudit) {
        setLoading(false);
        return;
      }
      if (!cursor) {
        setLoading(true);
      }
      setError(null);
      try {
        const page = await workspaceGateway.listAuditLogs({
          cursor,
          limit: 25,
          resourceType: resourceType || undefined,
          action: actionSearch.trim() || undefined,
        });
        setEntries((prev) => (cursor ? [...prev, ...page.items] : page.items));
        setNextCursor(page.nextCursor);
        setHasMore(page.hasMore);
      } catch (err) {
        setError(err instanceof ClientGatewayError ? err.message : 'Unable to load audit logs.');
      } finally {
        setLoading(false);
      }
    },
    [workspaceGateway, canReadAudit, resourceType, actionSearch],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadLogs();
    }, 140);
    return () => window.clearTimeout(timer);
  }, [loadLogs]);

  if (!canReadAudit) {
    return (
      <EmptyState
        title="Reviewer or administrator access required"
        description="The append-only audit trail records all privileged curriculum publishing, bulk imports, and role updates."
        action={user === null ? <Button onClick={openAuthModal}>Sign in</Button> : undefined}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Audit Trail</h1>
        <p className="mt-1 text-sm text-muted">
          Immutable log of privileged operations with actor identity, correlation ID, and metadata.
        </p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="w-52">
          <Select
            aria-label="Filter by resource type"
            value={resourceType}
            onChange={(e) => setResourceType(e.target.value)}
          >
            <option value="">All resource types</option>
            <option value="subject">Subject</option>
            <option value="syllabus_version">Syllabus version</option>
            <option value="syllabus_topic">Syllabus topic</option>
            <option value="user">User</option>
          </Select>
        </div>
        <div className="relative w-full sm:w-64">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted"
            aria-hidden="true"
          />
          <Input
            aria-label="Filter by action name"
            value={actionSearch}
            onChange={(e) => setActionSearch(e.target.value)}
            placeholder="Filter action (e.g. published)..."
            className="pl-9"
          />
        </div>
      </div>

      {error ? <InlineAlert tone="error" message={error} /> : null}

      {loading ? (
        <SkeletonRows rows={6} columns={5} />
      ) : entries.length === 0 ? (
        <EmptyState
          title="No audit events yet"
          description="Privileged actions such as publishing syllabuses, importing topics, or changing roles appear here automatically."
        />
      ) : (
        <div className="overflow-x-auto rounded-[var(--radius-surface)] border border-rule bg-surface">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-rule bg-surface-subtle/60 text-xs font-medium text-muted">
                <th className="px-5 py-3 font-medium">Timestamp</th>
                <th className="px-5 py-3 font-medium">Actor</th>
                <th className="px-5 py-3 font-medium">Action</th>
                <th className="px-5 py-3 font-medium">Resource</th>
                <th className="px-5 py-3 font-medium">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule">
              {entries.map((entry) => (
                <tr key={entry.id} className="hover:bg-surface-subtle/50">
                  <td className="px-5 py-3 font-mono text-xs tabular-nums text-muted whitespace-nowrap">
                    {new Date(entry.createdAt).toLocaleString()}
                  </td>
                  <td className="px-5 py-3 text-xs">
                    <span className="font-medium text-ink">{entry.actorEmail}</span>
                    <span className="ml-1.5 text-muted">· {ROLE_LABELS[entry.actorRole]}</span>
                  </td>
                  <td className="px-5 py-3 font-mono text-xs text-ink whitespace-nowrap">
                    {entry.action}
                  </td>
                  <td className="px-5 py-3 text-xs text-ink-secondary whitespace-nowrap">
                    {entry.resourceType}
                  </td>
                  <td className="max-w-xs truncate px-5 py-3 font-mono text-xs text-muted">
                    {JSON.stringify(entry.metadata)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {hasMore && nextCursor ? (
        <div className="flex justify-center">
          <Button variant="secondary" onClick={() => void loadLogs(nextCursor)}>
            Load older events
          </Button>
        </div>
      ) : null}
    </div>
  );
}
