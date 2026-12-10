import { BarChart3, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ClientGatewayError } from '../../../application/ports/browser-workspace.port.ts';
import type { AnalyticsDatasetDetail } from '../../../domain/analytics/entities.ts';
import { Permission } from '../../../domain/auth/rbac.ts';
import type { SubjectWithVersionSummary } from '../../../domain/curriculum/entities.ts';
import { useBrowserServices } from '../../context/BrowserServicesContext.tsx';
import {
  Button,
  EmptyState,
  InlineAlert,
  Select,
  SkeletonRows,
} from '../../design-system/primitives.tsx';
import { useAuth } from '../auth/AuthContext.tsx';

export default function HistoricalAnalyticsView({
  initialSubjectId = null,
}: {
  readonly initialSubjectId?: string | null;
}) {
  const { curriculum, analytics } = useBrowserServices();
  const { user, can, openAuthModal } = useAuth();
  const [subjects, setSubjects] = useState<readonly SubjectWithVersionSummary[]>([]);
  const [subjectId, setSubjectId] = useState<string>(initialSubjectId ?? '');
  const [detail, setDetail] = useState<AnalyticsDatasetDetail | null>(null);
  const [loadingSubjects, setLoadingSubjects] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [recomputing, setRecomputing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoadingSubjects(true);
      void curriculum
        .listSubjects({ limit: 50 })
        .then((page) => {
          if (!active) {
            return;
          }
          setSubjects(page.items);
          if (page.items.length > 0) {
            setSubjectId((prev) => {
              if (prev && page.items.some((s) => s.id === prev)) {
                return prev;
              }
              if (initialSubjectId && page.items.some((s) => s.id === initialSubjectId)) {
                return initialSubjectId;
              }
              return page.items[0]!.id;
            });
          }
        })
        .catch((err) => {
          if (active) {
            setErrorMsg(
              err instanceof ClientGatewayError ? err.message : 'Unable to load subjects.',
            );
          }
        })
        .finally(() => {
          if (active) {
            setLoadingSubjects(false);
          }
        });
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [curriculum, initialSubjectId]);

  const loadAnalytics = useCallback(async () => {
    if (!user || !subjectId) {
      return;
    }
    setLoadingDetail(true);
    setErrorMsg(null);
    try {
      const res = await analytics.getSubjectAnalytics(subjectId);
      setDetail(res);
    } catch (err) {
      setErrorMsg(
        err instanceof ClientGatewayError ? err.message : 'Failed to load analytical dataset.',
      );
    } finally {
      setLoadingDetail(false);
    }
  }, [user, subjectId, analytics]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAnalytics();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadAnalytics]);

  const handleRecompute = async () => {
    if (!subjectId) {
      return;
    }
    setRecomputing(true);
    setErrorMsg(null);
    try {
      const recomputed = await analytics.recomputeSubjectAnalytics(subjectId);
      setDetail(recomputed);
    } catch (err) {
      setErrorMsg(err instanceof ClientGatewayError ? err.message : 'Recomputation failed.');
    } finally {
      setRecomputing(false);
    }
  };

  if (!user) {
    return (
      <EmptyState
        title="Sign in to inspect historical UTME analytics"
        description="Versioned multi-year topic frequencies, missing-year gap audits, and difficulty distributions require authentication."
        action={<Button onClick={openAuthModal}>Sign in</Button>}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
            Historical UTME Analytics
          </h1>
          <p className="mt-1 text-sm text-muted">
            Versioned group-by topic frequency, difficulty breakdown, and explicit missing-year
            handling.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="w-56">
            <Select
              aria-label="Subject for historical analytics"
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              disabled={subjects.length === 0}
            >
              {subjects.length === 0 ? (
                <option value="">No subjects</option>
              ) : (
                subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} — {s.name}
                  </option>
                ))
              )}
            </Select>
          </div>
          {can(Permission.ANALYTICS_COMPUTE) ? (
            <Button
              variant="secondary"
              size="sm"
              loading={recomputing}
              onClick={() => void handleRecompute()}
              disabled={recomputing || !subjectId}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Recompute dataset
            </Button>
          ) : null}
        </div>
      </div>

      {errorMsg ? (
        <InlineAlert
          tone="error"
          message={errorMsg}
          action={
            subjectId ? (
              <Button variant="secondary" size="sm" onClick={() => void loadAnalytics()}>
                Retry
              </Button>
            ) : undefined
          }
        />
      ) : null}

      {loadingSubjects || loadingDetail ? (
        <SkeletonRows rows={6} columns={5} label="Loading historical analytics..." />
      ) : subjects.length === 0 ? (
        <EmptyState
          title="No subjects available"
          description="Register subjects before inspecting historical UTME topic distributions."
        />
      ) : !detail ? (
        <EmptyState
          title="No historical dataset available"
          description="Select a subject or recompute its dataset to view multi-year topic distributions."
        />
      ) : (
        <>
          {/* Traceability Metadata Grid */}
          <div className="grid gap-4 rounded-[var(--radius-surface)] border border-rule bg-surface p-5 shadow-[var(--shadow-surface)] sm:grid-cols-4">
            <div>
              <p className="text-xs text-muted">Dataset Version</p>
              <p className="mt-1 font-mono text-xs font-semibold text-ink">
                {detail.dataset.datasetVersion}
              </p>
              <p className="mt-0.5 text-xs text-muted">
                Pipeline: {detail.dataset.calculationVersion}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted">Observed Span</p>
              <p className="mt-1 font-mono text-lg font-bold text-ink tabular-nums">
                {detail.dataset.minYear}–{detail.dataset.maxYear}
              </p>
              <p className="mt-0.5 text-xs text-muted tabular-nums">
                {detail.dataset.totalObservedQuestions} observed items
              </p>
            </div>
            <div>
              <p className="text-xs text-muted">Missing Years (Explicit)</p>
              <p className="mt-1 font-mono text-sm font-semibold text-state-amber tabular-nums">
                {detail.dataset.missingYears.length > 0
                  ? detail.dataset.missingYears.join(', ')
                  : 'None'}
              </p>
              <p className="mt-0.5 text-xs text-muted">Excluded from observed denominators</p>
            </div>
            <div>
              <p className="text-xs text-muted">Source Checksum</p>
              <p className="mt-1 truncate font-mono text-xs text-ink">
                {detail.dataset.sourceChecksum.slice(0, 16)}…
              </p>
              <p className="mt-0.5 text-xs text-muted">Engine: {detail.dataset.pipelineEngine}</p>
            </div>
          </div>

          <div className="overflow-x-auto rounded-[var(--radius-surface)] border border-rule bg-surface shadow-[var(--shadow-surface)]">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-rule bg-surface-subtle text-xs text-ink-secondary">
                  <th scope="col" className="px-4 py-3 font-medium">
                    Topic
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Share
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Mean / Observed Yr
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Slope
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Difficulty (E / M / H)
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Last Seen
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {[...detail.topicMetrics]
                  .sort((a, b) => b.shareOfTotalPercent - a.shareOfTotalPercent)
                  .map((m) => (
                    <tr key={m.topicId}>
                      <td className="px-4 py-3">
                        <p className="font-medium text-ink">{m.topicTitle}</p>
                        <p className="font-mono text-xs text-muted">
                          {m.topicCode} · {m.observedYearsCount} obs yrs ({m.missingYearsCount}{' '}
                          gaps)
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="w-12 font-mono text-xs font-semibold text-ink tabular-nums">
                            {m.shareOfTotalPercent.toFixed(1)}%
                          </span>
                          <div className="h-2 w-24 overflow-hidden rounded bg-surface-subtle">
                            <div
                              className="h-full bg-accent"
                              style={{ width: `${Math.min(100, m.shareOfTotalPercent * 2)}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-ink tabular-nums">
                        {m.meanQuestionsPerObservedYear.toFixed(2)} ± {m.stdDevQuestions.toFixed(2)}
                      </td>
                      <td
                        className={`px-4 py-3 font-mono text-xs font-medium tabular-nums ${
                          m.linearTrendSlope > 0.05
                            ? 'text-accent'
                            : m.linearTrendSlope < -0.05
                              ? 'text-state-amber'
                              : 'text-muted'
                        }`}
                      >
                        {m.linearTrendSlope >= 0 ? '+' : ''}
                        {m.linearTrendSlope.toFixed(3)}/yr
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-ink-secondary tabular-nums">
                        {m.easySharePercent.toFixed(0)}% / {m.mediumSharePercent.toFixed(0)}% /{' '}
                        {m.hardSharePercent.toFixed(0)}%
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-ink tabular-nums">
                        {m.lastAppearedYear ?? '—'}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-center gap-2 text-xs text-muted">
            <BarChart3 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Historical metrics are persisted as immutable dataset snapshots to prevent repeated
              dashboard full-table scans.
            </span>
          </div>
        </>
      )}
    </div>
  );
}
