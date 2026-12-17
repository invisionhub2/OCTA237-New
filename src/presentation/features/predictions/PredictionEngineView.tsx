import { Play, TrendingUp } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ClientGatewayError } from '../../../application/ports/browser-workspace.port.ts';
import { Permission } from '../../../domain/auth/rbac.ts';
import type { SubjectWithVersionSummary } from '../../../domain/curriculum/entities.ts';
import type { PredictionRun, PredictionRunDetail } from '../../../domain/predictions/entities.ts';
import type { PredictionStrategyKey } from '../../../domain/predictions/strategies.ts';
import { useBrowserServices } from '../../context/BrowserServicesContext.tsx';
import {
  Button,
  EmptyState,
  InlineAlert,
  Select,
  SkeletonRows,
} from '../../design-system/primitives.tsx';
import { useAuth } from '../auth/AuthContext.tsx';

const STRATEGY_LABELS: Readonly<Record<PredictionStrategyKey, string>> = {
  calibrated_logistic_ensemble: 'Calibrated Logistic Ensemble (v2.1)',
  recency_weighted_trend: 'Recency-Weighted Trend (v1.2)',
  baseline_frequency: 'Rolling Frequency Baseline (v1.0)',
};

export default function PredictionEngineView({
  initialSubjectId = null,
}: {
  readonly initialSubjectId?: string | null;
}) {
  const { curriculum, predictions } = useBrowserServices();
  const { user, can, openAuthModal } = useAuth();
  const [subjects, setSubjects] = useState<readonly SubjectWithVersionSummary[]>([]);
  const [subjectId, setSubjectId] = useState<string>(initialSubjectId ?? '');
  const [strategyKey, setStrategyKey] = useState<PredictionStrategyKey>(
    'calibrated_logistic_ensemble',
  );
  const [latest, setLatest] = useState<PredictionRunDetail | null>(null);
  const [history, setHistory] = useState<readonly PredictionRun[]>([]);
  const [loadingSubjects, setLoadingSubjects] = useState(true);
  const [loadingPredictions, setLoadingPredictions] = useState(false);
  const [running, setRunning] = useState(false);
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

  const loadPredictions = useCallback(async () => {
    if (!user || !subjectId) {
      return;
    }
    setLoadingPredictions(true);
    setErrorMsg(null);
    try {
      const res = await predictions.getSubjectPredictions(subjectId);
      setLatest(res.latest);
      setHistory(res.history);
    } catch (err) {
      setErrorMsg(
        err instanceof ClientGatewayError ? err.message : 'Unable to load topic predictions.',
      );
    } finally {
      setLoadingPredictions(false);
    }
  }, [user, subjectId, predictions]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadPredictions();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadPredictions]);

  const handleRunModel = async () => {
    if (!subjectId) {
      return;
    }
    setRunning(true);
    setErrorMsg(null);
    try {
      const result = await predictions.runPredictionModel({
        subjectId,
        strategyKey,
        randomSeed: 42,
      });
      setLatest(result);
      const refreshed = await predictions.getSubjectPredictions(subjectId);
      setHistory(refreshed.history);
    } catch (err) {
      setErrorMsg(
        err instanceof ClientGatewayError ? err.message : 'Failed to execute prediction run.',
      );
    } finally {
      setRunning(false);
    }
  };

  if (!user) {
    return (
      <EmptyState
        title="Sign in to view UTME topic forecasts"
        description="Rolling-origin backtested topic forecasts, calibration metrics, and comparative strategies require an authenticated session."
        action={<Button onClick={openAuthModal}>Sign in</Button>}
      />
    );
  }

  const isUncalibrated =
    latest !== null && latest.run.backtestMetrics.evaluationStatus === 'INSUFFICIENT_EVIDENCE';
  const totalHoldoutSamples = latest
    ? latest.run.backtestMetrics.calibrationCurve.reduce((sum, bin) => sum + bin.count, 0)
    : 0;
  const isLimitedSample =
    latest !== null &&
    !isUncalibrated &&
    (latest.run.backtestMetrics.foldsEvaluated < 3 || totalHoldoutSamples < 15);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
            UTME Topic Prediction Engine
          </h1>
          <p className="mt-1 text-sm text-muted">
            Feature-normalized topic forecasts with anti-leakage rolling-origin backtesting and
            explicit sample-coverage reporting.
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
          <div className="w-64">
            <Select
              aria-label="Prediction strategy"
              value={strategyKey}
              onChange={(e) => setStrategyKey(e.target.value as PredictionStrategyKey)}
            >
              <option value="calibrated_logistic_ensemble">
                {STRATEGY_LABELS.calibrated_logistic_ensemble}
              </option>
              <option value="recency_weighted_trend">
                {STRATEGY_LABELS.recency_weighted_trend}
              </option>
              <option value="baseline_frequency">{STRATEGY_LABELS.baseline_frequency}</option>
            </Select>
          </div>
          {can(Permission.PREDICTION_RUN) ? (
            <Button
              size="sm"
              loading={running}
              onClick={() => void handleRunModel()}
              disabled={running || !subjectId}
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              {running ? 'Running…' : 'Run backtest & forecast'}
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
              <Button variant="secondary" size="sm" onClick={() => void loadPredictions()}>
                Retry
              </Button>
            ) : undefined
          }
        />
      ) : null}

      {loadingSubjects || loadingPredictions ? (
        <SkeletonRows rows={6} columns={4} label="Loading topic predictions..." />
      ) : subjects.length === 0 ? (
        <EmptyState
          title="No subjects available"
          description="Register subjects before generating topic prediction runs."
        />
      ) : !latest ? (
        <EmptyState
          title="No prediction runs recorded"
          description="Run a rolling-origin backtest and topic forecast for this subject to inspect coverage and scores."
        />
      ) : (
        <>
          {/* Backtesting & Calibration Status Banners */}
          {isUncalibrated ? (
            <InlineAlert
              tone="warning"
              message="Backtest Evidence Insufficient — Heuristic Scores Only"
              details={[
                latest.run.backtestMetrics.diagnosticReason ??
                  'Not enough multi-year observations exist to compute rolling-origin calibration error.',
                'Percentages shown below are uncalibrated heuristic rankings and should not be interpreted as empirically verified probabilities.',
              ]}
            />
          ) : isLimitedSample ? (
            <InlineAlert
              tone="info"
              message="Limited Historical Backtest Sample"
              details={[
                `Evaluated across ${latest.run.backtestMetrics.foldsEvaluated} rolling fold(s) (${totalHoldoutSamples} topic-year holdout pairs). Expand multi-year question history for tighter calibration confidence.`,
              ]}
            />
          ) : null}

          <div className="grid gap-4 rounded-[var(--radius-surface)] border border-rule bg-surface p-5 shadow-[var(--shadow-surface)] sm:grid-cols-5">
            <div>
              <p className="text-xs text-muted">Active Model</p>
              <p className="mt-1 font-mono text-xs font-semibold text-ink">
                {latest.run.modelVersion}
              </p>
              <p className="mt-0.5 text-xs text-muted">
                Status:{' '}
                {isUncalibrated
                  ? 'Heuristic (uncalibrated)'
                  : isLimitedSample
                    ? 'Limited-sample backtest'
                    : 'Backtested'}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted">Brier Score (vs Baseline)</p>
              <p className="mt-1 font-mono text-lg font-bold text-ink tabular-nums">
                {latest.run.backtestMetrics.brierScore !== null
                  ? latest.run.backtestMetrics.brierScore.toFixed(4)
                  : 'N/A'}
              </p>
              <p className="mt-0.5 font-mono text-xs text-muted tabular-nums">
                Baseline:{' '}
                {latest.run.backtestMetrics.baselineBrierScore !== null
                  ? latest.run.backtestMetrics.baselineBrierScore.toFixed(4)
                  : 'N/A'}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted">Log Loss</p>
              <p className="mt-1 font-mono text-lg font-bold text-ink tabular-nums">
                {latest.run.backtestMetrics.logLoss !== null
                  ? latest.run.backtestMetrics.logLoss.toFixed(4)
                  : 'N/A'}
              </p>
              <p className="mt-0.5 text-xs text-muted tabular-nums">
                MAE:{' '}
                {latest.run.backtestMetrics.meanAbsoluteError !== null
                  ? latest.run.backtestMetrics.meanAbsoluteError.toFixed(3)
                  : 'N/A'}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted">Top-3 Hit Rate</p>
              <p className="mt-1 font-mono text-lg font-bold text-accent tabular-nums">
                {latest.run.backtestMetrics.top3HitRate !== null
                  ? `${(latest.run.backtestMetrics.top3HitRate * 100).toFixed(1)}%`
                  : 'Insufficient history'}
              </p>
              <p className="mt-0.5 text-xs text-muted tabular-nums">
                {latest.run.backtestMetrics.foldsEvaluated} folds · {totalHoldoutSamples} holdout
                pairs
              </p>
            </div>
            <div>
              <p className="text-xs text-muted">Target Paper</p>
              <p className="mt-1 font-mono text-lg font-bold text-ink tabular-nums">
                UTME {latest.run.targetExamYear}
              </p>
              <p className="mt-0.5 font-mono text-xs text-muted">
                Dataset {latest.run.datasetVersion.slice(0, 14)} · Seed {latest.run.randomSeed}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto rounded-[var(--radius-surface)] border border-rule bg-surface shadow-[var(--shadow-surface)]">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-rule bg-surface-subtle text-xs text-ink-secondary">
                  <th scope="col" className="px-4 py-3 font-medium">
                    Rank
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Topic
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    {isUncalibrated ? 'Heuristic Score (Uncalibrated)' : 'Calibrated Probability'}
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Expected Share
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Evidence &amp; Drivers
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {latest.predictions.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-ink tabular-nums">
                      #{p.rankPosition}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-ink">{p.topicTitle}</p>
                      <p className="font-mono text-xs text-muted">
                        {p.topicCode} · {p.evidence.observedYears} obs yr(s) ·{' '}
                        {p.evidence.trendDirection}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="w-12 font-mono text-sm font-semibold text-accent tabular-nums">
                          {(p.calibratedProbability * 100).toFixed(1)}%
                        </span>
                        <div className="h-2 w-24 overflow-hidden rounded bg-surface-subtle">
                          <div
                            className="h-full bg-accent"
                            style={{ width: `${Math.round(p.calibratedProbability * 100)}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-ink tabular-nums">
                      {p.expectedQuestionSharePercent.toFixed(1)}%
                    </td>
                    <td className="px-4 py-3 text-xs text-ink-secondary">
                      {p.evidence.topDrivers.join(' · ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {latest.run.backtestMetrics.calibrationCurve.length > 0 ? (
            <section className="rounded-[var(--radius-surface)] border border-rule bg-surface p-5 space-y-3 shadow-[var(--shadow-surface)]">
              <div className="flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-accent" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-ink">
                  Probability Calibration Reliability Bins (Backtest)
                </h2>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                {latest.run.backtestMetrics.calibrationCurve.map((bin) => (
                  <div
                    key={bin.binLabel}
                    className="rounded-[var(--radius-control)] border border-rule bg-surface-subtle/50 p-3 text-xs"
                  >
                    <p className="font-mono font-semibold text-ink">Bin {bin.binLabel}</p>
                    <p className="mt-1 text-muted tabular-nums">
                      Predicted avg: {(bin.predictedAvgProbability * 100).toFixed(1)}% · Empirical:{' '}
                      {(bin.empiricalFrequency * 100).toFixed(1)}% ({bin.count} samples)
                    </p>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {history.length > 1 ? (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold text-ink">Recent Prediction Runs</h2>
              <div className="divide-y divide-rule rounded-[var(--radius-surface)] border border-rule bg-surface text-xs">
                {history.slice(0, 5).map((run) => (
                  <div key={run.id} className="flex items-center justify-between px-4 py-2.5">
                    <span className="font-mono text-ink">
                      {run.modelVersion} · {run.strategyKey}
                    </span>
                    <span className="font-mono text-muted tabular-nums">
                      Brier{' '}
                      {run.backtestMetrics.brierScore !== null
                        ? run.backtestMetrics.brierScore.toFixed(4)
                        : 'N/A'}{' '}
                      · {new Date(run.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
