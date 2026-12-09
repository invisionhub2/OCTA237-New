import crypto from 'node:crypto';
import type {
  AnalyticsPipelineComputeRequest,
  AnalyticsPipelineComputeResult,
  AnalyticsPipelinePort,
} from '../../application/ports/analytics.port.ts';
import type { Logger } from '../../application/ports/logger.port.ts';
import type {
  TopicHistoricalMetric,
  YearlyTopicObservation,
} from '../../domain/analytics/entities.ts';

const DIFFICULTY_WEIGHT: Readonly<Record<'easy' | 'medium' | 'hard', number>> = {
  easy: 1,
  medium: 2,
  hard: 3,
};

/**
 * Adapter that delegates analytical computations to the independently deployable Python
 * Pandas/NumPy service when ANALYTICS_SERVICE_URL is configured, and falls back deterministically
 * to identical group-by statistical aggregation locally when unset.
 */
export class PythonAnalyticsHttpAdapter implements AnalyticsPipelinePort {
  private readonly serviceUrl: string | undefined;
  private readonly logger: Logger;

  constructor(logger: Logger) {
    this.serviceUrl = process.env.ANALYTICS_SERVICE_URL?.trim() || undefined;
    this.logger = logger;
  }

  public async computeHistoricalMetrics(
    request: AnalyticsPipelineComputeRequest,
  ): Promise<AnalyticsPipelineComputeResult> {
    if (this.serviceUrl) {
      try {
        const res = await fetch(`${this.serviceUrl.replace(/\/$/, '')}/v1/analytics/compute`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request),
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
          return (await res.json()) as AnalyticsPipelineComputeResult;
        }
        this.logger.warn('Python analytics service returned non-OK status; falling back locally', {
          status: res.status,
        });
      } catch (err) {
        this.logger.warn('Python analytics service unreachable; using local group-by pipeline', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return computeMetricsInProcess(request);
  }
}

export function computeMetricsInProcess(
  request: AnalyticsPipelineComputeRequest,
): AnalyticsPipelineComputeResult {
  const allYears: number[] = [];
  for (let y = request.minYear; y <= request.maxYear; y += 1) {
    allYears.push(y);
  }

  const canonical = JSON.stringify(
    [...request.observations].sort(
      (a, b) =>
        a.topicCode.localeCompare(b.topicCode) ||
        a.examYear - b.examYear ||
        a.difficulty.localeCompare(b.difficulty),
    ),
  );
  const sourceChecksum = crypto.createHash('sha256').update(canonical).digest('hex');

  const observedYearsSet = new Set(request.observations.map((o) => o.examYear));
  const missingYears = allYears.filter((y) => !observedYearsSet.has(y));

  const yearlyTotals = new Map<number, number>();
  let totalObservedQuestions = 0;

  // Group-by (topicId, examYear) single-pass aggregation
  const grouped = new Map<
    string,
    {
      questionCount: number;
      difficultySum: number;
    }
  >();
  const diffByTopic = new Map<string, { easy: number; medium: number; hard: number }>();

  for (const obs of request.observations) {
    totalObservedQuestions += obs.questionCount;
    yearlyTotals.set(obs.examYear, (yearlyTotals.get(obs.examYear) ?? 0) + obs.questionCount);

    const key = `${obs.topicId}::${obs.examYear}`;
    const bucket = grouped.get(key) ?? { questionCount: 0, difficultySum: 0 };
    bucket.questionCount += obs.questionCount;
    bucket.difficultySum += DIFFICULTY_WEIGHT[obs.difficulty] * obs.questionCount;
    grouped.set(key, bucket);

    const dBucket = diffByTopic.get(obs.topicId) ?? { easy: 0, medium: 0, hard: 0 };
    dBucket[obs.difficulty] += obs.questionCount;
    diffByTopic.set(obs.topicId, dBucket);
  }

  const metrics: Omit<TopicHistoricalMetric, 'id' | 'datasetId' | 'subjectId'>[] =
    request.topicCatalog.map((topic) => {
      const yearlySeries: YearlyTopicObservation[] = [];
      const observedCounts: number[] = [];
      const observedX: number[] = [];

      for (const year of allYears) {
        if (!observedYearsSet.has(year)) {
          yearlySeries.push({
            year,
            status: 'MISSING_EXPLICIT',
            questionCount: 0,
            avgDifficultyScore: null,
            shareOfPaperPercent: null,
          });
          continue;
        }

        const bucket = grouped.get(`${topic.topicId}::${year}`);
        const qCount = bucket?.questionCount ?? 0;
        const avgDiff =
          bucket && qCount > 0 ? Math.round((bucket.difficultySum / qCount) * 100) / 100 : null;
        const paperTotal = yearlyTotals.get(year) ?? 0;
        const sharePct = paperTotal > 0 ? Math.round((qCount / paperTotal) * 1000) / 10 : 0;

        observedCounts.push(qCount);
        observedX.push(year);
        yearlySeries.push({
          year,
          status: 'OBSERVED',
          questionCount: qCount,
          avgDifficultyScore: avgDiff,
          shareOfPaperPercent: sharePct,
        });
      }

      const n = observedCounts.length;
      const totalQ = observedCounts.reduce((s, c) => s + c, 0);
      const meanQ = n === 0 ? 0 : totalQ / n;
      const variance = n === 0 ? 0 : observedCounts.reduce((s, c) => s + (c - meanQ) ** 2, 0) / n;
      const stdQ = Math.sqrt(variance);

      let slope = 0;
      if (n >= 2) {
        const meanX = observedX.reduce((s, x) => s + x, 0) / n;
        let num = 0;
        let den = 0;
        for (let i = 0; i < n; i += 1) {
          const dx = observedX[i]! - meanX;
          num += dx * (observedCounts[i]! - meanQ);
          den += dx * dx;
        }
        slope = den === 0 ? 0 : num / den;
      }

      const dBucket = diffByTopic.get(topic.topicId) ?? { easy: 0, medium: 0, hard: 0 };
      const lastAppearedYear =
        yearlySeries
          .filter((y) => y.status === 'OBSERVED' && y.questionCount > 0)
          .reduce((maxY, y) => (y.year > maxY ? y.year : maxY), 0) || null;

      return {
        topicId: topic.topicId,
        topicCode: topic.topicCode,
        topicTitle: topic.topicTitle,
        observedYearsCount: n,
        missingYearsCount: missingYears.length,
        totalQuestionCount: totalQ,
        meanQuestionsPerObservedYear: Math.round(meanQ * 1000) / 1000,
        stdDevQuestions: Math.round(stdQ * 1000) / 1000,
        shareOfTotalPercent:
          totalObservedQuestions > 0
            ? Math.round((totalQ / totalObservedQuestions) * 10000) / 100
            : 0,
        linearTrendSlope: Math.round(slope * 10000) / 10000,
        easySharePercent: totalQ > 0 ? Math.round((dBucket.easy / totalQ) * 1000) / 10 : 0,
        mediumSharePercent: totalQ > 0 ? Math.round((dBucket.medium / totalQ) * 1000) / 10 : 0,
        hardSharePercent: totalQ > 0 ? Math.round((dBucket.hard / totalQ) * 1000) / 10 : 0,
        lastAppearedYear,
        yearlySeries,
      };
    });

  return {
    missingYears,
    totalObservedQuestions,
    sourceChecksum,
    pipelineEngine: 'sql_ts_fallback',
    metrics,
  };
}
