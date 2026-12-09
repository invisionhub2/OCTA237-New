import { ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  SYLLABUS_STATUS_LABELS,
  SyllabusVersionStatus,
  type SubjectWithVersionSummary,
  type SyllabusVersion,
} from '../../../domain/curriculum/entities.ts';
import { ClientGatewayError } from '../../../application/ports/browser-workspace.port.ts';
import {
  Button,
  EmptyState,
  InlineAlert,
  Select,
  SkeletonRows,
} from '../../design-system/primitives.tsx';
import { useBrowserServices } from '../../context/BrowserServicesContext.tsx';
import { useAuth } from '../auth/AuthContext.tsx';

interface VersionHistoryViewProps {
  readonly selectedSubjectId: string | null;
  readonly onInspectVersion: (subjectId: string, versionId: string) => void;
}

const STATUS_COLOR: Readonly<Record<SyllabusVersionStatus, string>> = {
  [SyllabusVersionStatus.PUBLISHED]: 'text-state-published',
  [SyllabusVersionStatus.DRAFT]: 'text-state-draft',
  [SyllabusVersionStatus.ARCHIVED]: 'text-state-archived',
};

export default function VersionHistoryView({
  selectedSubjectId,
  onInspectVersion,
}: VersionHistoryViewProps) {
  const { workspaceGateway } = useBrowserServices();
  const { user } = useAuth();
  const [subjects, setSubjects] = useState<readonly SubjectWithVersionSummary[]>([]);
  const [subjectId, setSubjectId] = useState<string>(selectedSubjectId ?? '');
  const [versions, setVersions] = useState<readonly SyllabusVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const page = await workspaceGateway.listSubjects({ limit: 100 });
        setSubjects(page.items);
        if (!subjectId && page.items[0]) {
          setSubjectId(page.items[0].id);
        }
      } catch (err) {
        setError(err instanceof ClientGatewayError ? err.message : 'Unable to load subjects.');
        setLoading(false);
      }
    })();
  }, [workspaceGateway, subjectId, user?.id]);

  useEffect(() => {
    if (!subjectId) {
      return;
    }
    let active = true;
    void workspaceGateway
      .listSubjectVersions(subjectId)
      .then((resp) => {
        if (active) {
          setVersions(resp.versions);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setError(
            err instanceof ClientGatewayError ? err.message : 'Unable to load version history.',
          );
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [workspaceGateway, subjectId, user?.id]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">
            Syllabus Version History
          </h1>
          <p className="mt-1 text-sm text-muted">
            Historical version identifiers and deterministic checksums preserving question mappings.
          </p>
        </div>
        <div className="w-64">
          <Select
            aria-label="Filter version history by subject"
            value={subjectId}
            onChange={(e) => setSubjectId(e.target.value)}
          >
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} — {s.name}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {error ? <InlineAlert tone="error" message={error} /> : null}

      {loading ? (
        <SkeletonRows rows={4} columns={6} />
      ) : versions.length === 0 ? (
        <EmptyState
          title="No versions recorded"
          description="This subject does not have any published or draft syllabus versions yet."
        />
      ) : (
        <div className="overflow-x-auto rounded-[var(--radius-surface)] border border-rule bg-surface">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-rule bg-surface-subtle/60 text-xs font-medium text-muted">
                <th className="px-5 py-3 font-medium">Version</th>
                <th className="px-5 py-3 font-medium">Year</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium">Checksum</th>
                <th className="px-5 py-3 font-medium">Published</th>
                <th className="px-5 py-3 font-medium">Summary</th>
                <th className="px-5 py-3 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule">
              {versions.map((v) => (
                <tr key={v.id} className="hover:bg-surface-subtle/50">
                  <td className="px-5 py-3.5 font-mono text-xs font-medium tabular-nums text-ink">
                    v{v.versionLabel} <span className="text-muted">(#{v.versionNumber})</span>
                  </td>
                  <td className="px-5 py-3.5 font-mono text-xs tabular-nums text-ink-secondary">
                    {v.effectiveYear}
                  </td>
                  <td className={`px-5 py-3.5 text-xs font-medium ${STATUS_COLOR[v.status]}`}>
                    {SYLLABUS_STATUS_LABELS[v.status]}
                  </td>
                  <td className="px-5 py-3.5 font-mono text-xs text-muted">{v.checksum ?? '—'}</td>
                  <td className="px-5 py-3.5 font-mono text-xs tabular-nums text-muted whitespace-nowrap">
                    {v.publishedAt ? new Date(v.publishedAt).toLocaleDateString() : '—'}
                  </td>
                  <td className="max-w-xs truncate px-5 py-3.5 text-xs text-ink-secondary">
                    {v.changeSummary || 'No summary provided'}
                  </td>
                  <td className="px-5 py-3.5 text-right whitespace-nowrap">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onInspectVersion(subjectId, v.id)}
                    >
                      Inspect
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
