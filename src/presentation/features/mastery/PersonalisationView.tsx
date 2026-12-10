import { ClipboardCheck, Target } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ClientGatewayError } from '../../../application/ports/browser-workspace.port.ts';
import type { SubjectWithVersionSummary } from '../../../domain/curriculum/entities.ts';
import type { StudentMasteryOverview } from '../../../domain/mastery/entities.ts';
import type { MasteryStrategyKey } from '../../../domain/mastery/strategies.ts';
import { useBrowserServices } from '../../context/BrowserServicesContext.tsx';
import {
  Button,
  EmptyState,
  InlineAlert,
  Select,
  SkeletonRows,
} from '../../design-system/primitives.tsx';
import { useAuth } from '../auth/AuthContext.tsx';

export default function PersonalisationView({
  initialSubjectId = null,
  onPracticeSubject,
}: {
  readonly initialSubjectId?: string | null;
  readonly onPracticeSubject?: (subjectId: string) => void;
}) {
  const { curriculum, mastery } = useBrowserServices();
  const { user, openAuthModal } = useAuth();
  const [subjects, setSubjects] = useState<readonly SubjectWithVersionSummary[]>([]);
  const [subjectId, setSubjectId] = useState<string>(initialSubjectId ?? '');
  const [strategy, setStrategy] = useState<MasteryStrategyKey>('confidence_weighted');
  const [overview, setOverview] = useState<StudentMasteryOverview | null>(null);
  const [loadingSubjects, setLoadingSubjects] = useState(true);
  const [loadingMastery, setLoadingMastery] = useState(false);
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

  const loadMastery = useCallback(async () => {
    if (!user || !subjectId) {
      return;
    }
    setLoadingMastery(true);
    setErrorMsg(null);
    try {
      const res = await mastery.getStudentMastery(subjectId, strategy);
      setOverview(res);
    } catch (err) {
      setErrorMsg(
        err instanceof ClientGatewayError ? err.message : 'Unable to load mastery overview.',
      );
    } finally {
      setLoadingMastery(false);
    }
  }, [user, subjectId, strategy, mastery]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadMastery();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadMastery]);

  if (!user) {
    return (
      <EmptyState
        title="Sign in for personalized topic mastery"
        description="Track confidence-weighted topic proficiency and recommended UTME study priorities based on your CBT practice history."
        action={<Button onClick={openAuthModal}>Sign in</Button>}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
            Mastery &amp; Adaptive Study Plan
          </h1>
          <p className="mt-1 text-sm text-muted">
            Confidence-adjusted topic proficiency with explicit attempt uncertainty and prioritized
            study recommendations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="w-48">
            <Select
              aria-label="Subject"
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
          <div className="w-60">
            <Select
              aria-label="Mastery scoring strategy"
              value={strategy}
              onChange={(e) => setStrategy(e.target.value as MasteryStrategyKey)}
            >
              <option value="confidence_weighted">Confidence-Adjusted Empirical Bayes</option>
              <option value="bayesian_bkt">Bayesian Knowledge Tracing (BKT)</option>
            </Select>
          </div>
          {onPracticeSubject && subjectId ? (
            <Button size="sm" onClick={() => onPracticeSubject(subjectId)}>
              <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Practice subject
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
              <Button variant="secondary" size="sm" onClick={() => void loadMastery()}>
                Retry
              </Button>
            ) : undefined
          }
        />
      ) : null}

      {loadingSubjects || loadingMastery ? (
        <SkeletonRows rows={6} columns={5} label="Loading topic mastery..." />
      ) : subjects.length === 0 ? (
        <EmptyState
          title="No subjects available"
          description="Subjects must be registered before mastery metrics can be computed."
        />
      ) : !overview ? (
        <EmptyState
          title="No mastery data loaded"
          description="Select a subject and complete CBT practice simulations to measure topic mastery."
        />
      ) : (
        <>
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Target className="h-4 w-4 text-accent" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-ink">
                  Prioritized Topic Study Recommendations
                </h2>
              </div>
              <span className="font-mono text-xs text-muted">
                Cache {overview.recommendationVersion}
              </span>
            </div>

            {overview.recommendations.length === 0 ? (
              <EmptyState
                title="No topic recommendations yet"
                description="Complete a CBT practice session in this subject to generate prioritized study targets."
              />
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {overview.recommendations.slice(0, 4).map((rec, idx) => (
                  <div
                    key={rec.topicId}
                    className="rounded-[var(--radius-surface)] border border-rule bg-surface p-4 space-y-2 shadow-[var(--shadow-surface)]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-mono text-xs text-accent">
                          Priority #{idx + 1} · {rec.topicCode}
                        </p>
                        <h3 className="text-sm font-semibold text-ink">{rec.topicTitle}</h3>
                      </div>
                      <span className="font-mono text-xs font-semibold text-ink tabular-nums">
                        Score {rec.priorityScore.toFixed(2)}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-ink-secondary">{rec.rationale}</p>
                    <p className="font-mono text-xs text-muted tabular-nums">
                      Recommended drill: {rec.recommendedQuestionCount} questions · Exam weight{' '}
                      {rec.syllabusWeightPercent}%
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-ink">
              Topic Mastery &amp; 90% Confidence Intervals
            </h2>
            {overview.topics.length === 0 ? (
              <EmptyState
                title="No topic mastery records yet"
                description="Attempt CBT practice questions to record real topic performance."
              />
            ) : (
              <div className="overflow-x-auto rounded-[var(--radius-surface)] border border-rule bg-surface shadow-[var(--shadow-surface)]">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-rule bg-surface-subtle text-xs text-ink-secondary">
                      <th scope="col" className="px-4 py-3 font-medium">
                        Topic
                      </th>
                      <th scope="col" className="px-4 py-3 font-medium">
                        Attempts
                      </th>
                      <th scope="col" className="px-4 py-3 font-medium">
                        Posterior Mastery
                      </th>
                      <th scope="col" className="px-4 py-3 font-medium">
                        90% Uncertainty Band
                      </th>
                      <th scope="col" className="px-4 py-3 font-medium">
                        Confidence Tier
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rule">
                    {overview.topics.map((t) => (
                      <tr key={t.topicId}>
                        <td className="px-4 py-3">
                          <p className="font-medium text-ink">{t.topicTitle}</p>
                          <p className="font-mono text-xs text-muted">{t.topicCode}</p>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-ink tabular-nums">
                          {t.correctCount}/{t.attemptsCount}
                        </td>
                        <td className="px-4 py-3 font-mono text-sm font-semibold text-ink tabular-nums">
                          {(t.masteryScore * 100).toFixed(1)}%
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-ink-secondary tabular-nums">
                          [{(t.confidenceLower * 100).toFixed(0)}% –{' '}
                          {(t.confidenceUpper * 100).toFixed(0)}%]
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-muted">
                          {t.confidenceLevel}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
