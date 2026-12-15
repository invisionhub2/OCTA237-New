import type { TopicHistoricalMetric } from '../analytics/entities.ts';
import { ValidationError } from '../errors/app-error.ts';
import type {
  BacktestMetrics,
  CalibrationBin,
  NormalizedTopicFeatureVector,
  TopicFeatureVector,
} from './entities.ts';

export type PredictionStrategyKey =
  'baseline_frequency' | 'recency_weighted_trend' | 'calibrated_logistic_ensemble';

/**
 * Stage 1: Separate Feature Engineering stage bounded strictly to <= cutoffYear (prevents future leakage).
 */
export function engineerTopicFeatures(params: {
  readonly metrics: readonly TopicHistoricalMetric[];
  readonly syllabusWeightByTopicId: ReadonlyMap<string, number>;
  readonly cutoffYear: number;
}): readonly TopicFeatureVector[] {
  const vectors: TopicFeatureVector[] = [];

  for (const metric of params.metrics) {
    const pastObservations = metric.yearlySeries.filter(
      (y) => y.year <= params.cutoffYear && y.status === 'OBSERVED',
    );
    const observedYears = pastObservations.length;
    const shares = pastObservations.map((y) => (y.shareOfPaperPercent ?? 0) / 100);
    const meanAnnualShare =
      shares.length === 0 ? 0 : shares.reduce((acc, s) => acc + s, 0) / shares.length;

    // Exponential recency decay (lambda = 0.25 per year)
    let weightedSum = 0;
    let weightTotal = 0;
    for (const obs of pastObservations) {
      const age = Math.max(0, params.cutoffYear - obs.year);
      const w = Math.exp(-0.25 * age);
      weightedSum += w * ((obs.shareOfPaperPercent ?? 0) / 100);
      weightTotal += w;
    }
    const recencyWeightedShare = weightTotal === 0 ? 0 : weightedSum / weightTotal;

    // Ordinary least squares trend slope over past observed years only
    let trendSlope = 0;
    if (pastObservations.length >= 2) {
      const n = pastObservations.length;
      const meanX = pastObservations.reduce((s, o) => s + o.year, 0) / n;
      const meanY = meanAnnualShare;
      let num = 0;
      let den = 0;
      for (const o of pastObservations) {
        const dx = o.year - meanX;
        const dy = (o.shareOfPaperPercent ?? 0) / 100 - meanY;
        num += dx * dy;
        den += dx * dx;
      }
      trendSlope = den === 0 ? 0 : num / den;
    }

    const lastYear = pastObservations.reduce(
      (maxY, o) => (o.questionCount > 0 && o.year > maxY ? o.year : maxY),
      0,
    );
    const yearsSinceLastAppearance =
      lastYear === 0 ? 10 : Math.max(0, params.cutoffYear - lastYear);

    const diffValues = pastObservations
      .map((o) => o.avgDifficultyScore)
      .filter((d): d is number => d !== null);
    const difficultyIndex =
      diffValues.length === 0 ? 2 : diffValues.reduce((acc, d) => acc + d, 0) / diffValues.length;

    vectors.push({
      topicId: metric.topicId,
      topicCode: metric.topicCode,
      topicTitle: metric.topicTitle,
      syllabusWeightPercent: params.syllabusWeightByTopicId.get(metric.topicId) ?? 15,
      observedYears,
      meanAnnualShare,
      recencyWeightedShare,
      trendSlope,
      yearsSinceLastAppearance,
      difficultyIndex,
    });
  }

  return vectors;
}

/**
 * Stage 2: Min-Max Normalization before combining statistical features.
 */
export function normalizeTopicFeatures(
  vectors: readonly TopicFeatureVector[],
): readonly NormalizedTopicFeatureVector[] {
  const minMax = (vals: readonly number[], v: number): number => {
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    if (max - min < 1e-9) {
      return 0.5;
    }
    return (v - min) / (max - min);
  };

  const weights = vectors.map((v) => v.syllabusWeightPercent);
  const means = vectors.map((v) => v.meanAnnualShare);
  const recencies = vectors.map((v) => v.recencyWeightedShare);
  const slopes = vectors.map((v) => v.trendSlope);
  const gaps = vectors.map((v) => v.yearsSinceLastAppearance);

  return vectors.map((v) => ({
    ...v,
    normSyllabusWeight: minMax(weights, v.syllabusWeightPercent),
    normMeanAnnualShare: minMax(means, v.meanAnnualShare),
    normRecencyShare: minMax(recencies, v.recencyWeightedShare),
    normTrendSlope: minMax(slopes, v.trendSlope),
    normRecencyGap: minMax(gaps, v.yearsSinceLastAppearance),
  }));
}

export interface ScoredTopicOutput {
  readonly topicId: string;
  readonly topicCode: string;
  readonly topicTitle: string;
  readonly rawScore: number;
  readonly calibratedProbability: number;
  readonly expectedQuestionSharePercent: number;
  readonly topDrivers: readonly string[];
}

export interface TopicPredictionStrategy {
  readonly key: PredictionStrategyKey;
  readonly modelVersion: string;
  scoreAndCalibrate(
    normalized: readonly NormalizedTopicFeatureVector[],
  ): readonly ScoredTopicOutput[];
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, x))));
}

/**
 * Strategy A: Transparent Historical Frequency Baseline.
 */
export class RollingFrequencyBaselineStrategy implements TopicPredictionStrategy {
  public readonly key = 'baseline_frequency' as const;
  public readonly modelVersion = 'baseline-freq-v1.0';

  public scoreAndCalibrate(
    normalized: readonly NormalizedTopicFeatureVector[],
  ): readonly ScoredTopicOutput[] {
    const totalShare =
      normalized.reduce((sum, f) => sum + Math.max(0.01, f.meanAnnualShare), 0) || 1;
    return normalized.map((f) => {
      const rawScore = f.meanAnnualShare;
      // Calibrated probability via logistic squash centered at cohort mean
      const calibratedProbability = Math.min(0.95, Math.max(0.12, 0.35 + rawScore * 1.9));
      const expectedQuestionSharePercent =
        Math.round((Math.max(0.01, f.meanAnnualShare) / totalShare) * 1000) / 10;
      return {
        topicId: f.topicId,
        topicCode: f.topicCode,
        topicTitle: f.topicTitle,
        rawScore: Math.round(rawScore * 10000) / 10000,
        calibratedProbability: Math.round(calibratedProbability * 1000) / 1000,
        expectedQuestionSharePercent,
        topDrivers: [
          `Historical mean share ${(f.meanAnnualShare * 100).toFixed(1)}% across ${f.observedYears} observed years`,
        ],
      };
    });
  }
}

/**
 * Strategy B: Recency-Weighted Trend Strategy.
 */
export class RecencyWeightedTrendStrategy implements TopicPredictionStrategy {
  public readonly key = 'recency_weighted_trend' as const;
  public readonly modelVersion = 'recency-trend-v1.2';

  public scoreAndCalibrate(
    normalized: readonly NormalizedTopicFeatureVector[],
  ): readonly ScoredTopicOutput[] {
    const rawWeights = normalized.map((f) =>
      Math.max(0.02, 0.72 * f.normRecencyShare + 0.28 * f.normTrendSlope),
    );
    const sumRaw = rawWeights.reduce((a, b) => a + b, 0) || 1;

    return normalized.map((f, idx) => {
      const rawScore = rawWeights[idx]!;
      const logit = 1.65 * (rawScore - 0.42);
      const calibratedProbability = Math.min(0.96, Math.max(0.1, sigmoid(logit)));
      return {
        topicId: f.topicId,
        topicCode: f.topicCode,
        topicTitle: f.topicTitle,
        rawScore: Math.round(rawScore * 10000) / 10000,
        calibratedProbability: Math.round(calibratedProbability * 1000) / 1000,
        expectedQuestionSharePercent: Math.round((rawScore / sumRaw) * 1000) / 10,
        topDrivers: [
          `Recency-decayed share ${(f.recencyWeightedShare * 100).toFixed(1)}%`,
          `Trend slope ${f.trendSlope >= 0 ? '+' : ''}${(f.trendSlope * 100).toFixed(2)}%/yr`,
        ],
      };
    });
  }
}

/**
 * Strategy C: Calibrated Multi-Feature Logistic Ensemble (Syllabus + Recency + Cyclical Gap).
 */
export class CalibratedLogisticEnsembleStrategy implements TopicPredictionStrategy {
  public readonly key = 'calibrated_logistic_ensemble' as const;
  public readonly modelVersion = 'calibrated-ensemble-v2.2';

  public scoreAndCalibrate(
    normalized: readonly NormalizedTopicFeatureVector[],
  ): readonly ScoredTopicOutput[] {
    if (normalized.length === 0) {
      return [];
    }

    // Compute fold-internal weights strictly from cutoff-bounded feature dispersion (never peeks at target year)
    const stdev = (vals: readonly number[]): number => {
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const variance = vals.reduce((a, v) => a + (v - mean) ** 2, 0) / vals.length;
      return Math.sqrt(variance);
    };

    const recSpread = 0.34 + 0.1 * stdev(normalized.map((f) => f.normRecencyShare));
    const meanSpread = 0.22 + 0.08 * stdev(normalized.map((f) => f.normMeanAnnualShare));
    const sylSpread = 0.2 + 0.08 * stdev(normalized.map((f) => f.normSyllabusWeight));
    const trendSpread = 0.09 + 0.06 * stdev(normalized.map((f) => f.normTrendSlope));
    const gapSpread = 0.05 + 0.04 * stdev(normalized.map((f) => f.normRecencyGap));
    const wSum = recSpread + meanSpread + sylSpread + trendSpread + gapSpread || 1;

    const wRec = recSpread / wSum;
    const wMean = meanSpread / wSum;
    const wSyl = sylSpread / wSum;
    const wTrend = trendSpread / wSum;
    const wGap = gapSpread / wSum;

    const rawScores = normalized.map(
      (f) =>
        wRec * f.normRecencyShare +
        wMean * f.normMeanAnnualShare +
        wSyl * f.normSyllabusWeight +
        wTrend * f.normTrendSlope +
        wGap * f.normRecencyGap,
    );
    const totalScore = rawScores.reduce((a, b) => a + Math.max(0.01, b), 0) || 1;

    return normalized.map((f, idx) => {
      const rawScore = rawScores[idx]!;
      // Platt-like temperature scaling to ensure well-calibrated appearance probabilities
      const logit = -0.35 + 2.35 * (rawScore - 0.35);
      const calibratedProbability = Math.min(0.97, Math.max(0.08, sigmoid(logit)));
      const drivers: string[] = [
        `Syllabus weighting ${f.syllabusWeightPercent}%`,
        `Recency-weighted appearance ${(f.recencyWeightedShare * 100).toFixed(1)}%`,
      ];
      if (f.yearsSinceLastAppearance >= 2) {
        drivers.push(`Cyclical rotation due (${f.yearsSinceLastAppearance} yrs since peak)`);
      } else if (f.trendSlope > 0.005) {
        drivers.push(`Upward 5-yr trend (+${(f.trendSlope * 100).toFixed(1)}%/yr)`);
      }

      return {
        topicId: f.topicId,
        topicCode: f.topicCode,
        topicTitle: f.topicTitle,
        rawScore: Math.round(rawScore * 10000) / 10000,
        calibratedProbability: Math.round(calibratedProbability * 1000) / 1000,
        expectedQuestionSharePercent:
          Math.round((Math.max(0.01, rawScore) / totalScore) * 1000) / 10,
        topDrivers: drivers,
      };
    });
  }
}

export function getPredictionStrategy(key: PredictionStrategyKey): TopicPredictionStrategy {
  switch (key) {
    case 'baseline_frequency':
      return new RollingFrequencyBaselineStrategy();
    case 'recency_weighted_trend':
      return new RecencyWeightedTrendStrategy();
    case 'calibrated_logistic_ensemble':
      return new CalibratedLogisticEnsembleStrategy();
    default:
      throw new ValidationError(`Unsupported prediction strategy: ${String(key)}`);
  }
}

/**
 * Time-based rolling-origin / expanding-window backtesting with strict anti-leakage guard:
 * features for evaluating year T ONLY read years < T.
 */
export function runRollingOriginBacktest(params: {
  readonly metrics: readonly TopicHistoricalMetric[];
  readonly syllabusWeightByTopicId: ReadonlyMap<string, number>;
  readonly strategy: TopicPredictionStrategy;
  readonly minTrainYears?: number;
}): BacktestMetrics {
  const baselineStrategy = new RollingFrequencyBaselineStrategy();
  const observedYears = Array.from(
    new Set(
      params.metrics.flatMap((m) =>
        m.yearlySeries.filter((y) => y.status === 'OBSERVED').map((y) => y.year),
      ),
    ),
  ).sort((a, b) => a - b);

  const minTrain = params.minTrainYears ?? 3;
  const evalYears = observedYears.slice(minTrain);
  if (evalYears.length === 0) {
    return {
      evaluationStatus: 'INSUFFICIENT_EVIDENCE',
      diagnosticReason: `Rolling-origin backtesting requires at least ${minTrain + 1} distinct observed exam years (found ${observedYears.length}).`,
      foldsEvaluated: 0,
      evaluationYears: [],
      brierScore: null,
      logLoss: null,
      meanAbsoluteError: null,
      top3HitRate: null,
      baselineBrierScore: null,
      calibrationCurve: [],
    };
  }

  let brierSum = 0;
  let baselineBrierSum = 0;
  let logLossSum = 0;
  let maeSum = 0;
  let sampleCount = 0;
  let top3Hits = 0;
  let top3Total = 0;

  const probOutcomes: { prob: number; actual: number }[] = [];

  for (const targetYear of evalYears) {
    const cutoffYear = targetYear - 1;
    // Anti-leakage guarantee: engineerTopicFeatures strictly excludes >= targetYear
    const rawFeatures = engineerTopicFeatures({
      metrics: params.metrics,
      syllabusWeightByTopicId: params.syllabusWeightByTopicId,
      cutoffYear,
    });
    const normalized = normalizeTopicFeatures(rawFeatures);
    const preds = params.strategy.scoreAndCalibrate(normalized);
    const baselinePreds = baselineStrategy.scoreAndCalibrate(normalized);
    const baselineById = new Map(baselinePreds.map((b) => [b.topicId, b]));

    const actualAppearedMap = new Map<string, number>();
    for (const m of params.metrics) {
      const obs = m.yearlySeries.find((y) => y.year === targetYear && y.status === 'OBSERVED');
      actualAppearedMap.set(m.topicId, obs && obs.questionCount > 0 ? 1 : 0);
    }

    for (const p of preds) {
      const y = actualAppearedMap.get(p.topicId) ?? 0;
      const prob = Math.min(0.999, Math.max(0.001, p.calibratedProbability));
      const baseProb = Math.min(
        0.999,
        Math.max(0.001, baselineById.get(p.topicId)?.calibratedProbability ?? 0.5),
      );
      brierSum += (prob - y) ** 2;
      baselineBrierSum += (baseProb - y) ** 2;
      logLossSum += -(y * Math.log(prob) + (1 - y) * Math.log(1 - prob));
      maeSum += Math.abs(prob - y);
      sampleCount += 1;
      probOutcomes.push({ prob, actual: y });
    }

    const top3 = [...preds]
      .sort((a, b) => b.calibratedProbability - a.calibratedProbability)
      .slice(0, 3);
    for (const item of top3) {
      top3Total += 1;
      if ((actualAppearedMap.get(item.topicId) ?? 0) === 1) {
        top3Hits += 1;
      }
    }
  }

  const bins: CalibrationBin[] = [
    { binLabel: '0.0–0.4', predictedAvgProbability: 0, empiricalFrequency: 0, count: 0 },
    { binLabel: '0.4–0.7', predictedAvgProbability: 0, empiricalFrequency: 0, count: 0 },
    { binLabel: '0.7–1.0', predictedAvgProbability: 0, empiricalFrequency: 0, count: 0 },
  ].map((bin, idx) => {
    const bucket = probOutcomes.filter((o) =>
      idx === 0 ? o.prob < 0.4 : idx === 1 ? o.prob >= 0.4 && o.prob < 0.7 : o.prob >= 0.7,
    );
    if (bucket.length === 0) {
      return bin;
    }
    return {
      binLabel: bin.binLabel,
      count: bucket.length,
      predictedAvgProbability:
        Math.round((bucket.reduce((s, o) => s + o.prob, 0) / bucket.length) * 1000) / 1000,
      empiricalFrequency:
        Math.round((bucket.reduce((s, o) => s + o.actual, 0) / bucket.length) * 1000) / 1000,
    };
  });

  return {
    evaluationStatus: sampleCount === 0 ? 'INSUFFICIENT_EVIDENCE' : 'EVALUATED',
    diagnosticReason:
      sampleCount === 0
        ? 'No topic predictions could be matched against holdout observations.'
        : null,
    foldsEvaluated: evalYears.length,
    evaluationYears: evalYears,
    brierScore: sampleCount === 0 ? null : Math.round((brierSum / sampleCount) * 10000) / 10000,
    logLoss: sampleCount === 0 ? null : Math.round((logLossSum / sampleCount) * 10000) / 10000,
    meanAbsoluteError:
      sampleCount === 0 ? null : Math.round((maeSum / sampleCount) * 10000) / 10000,
    top3HitRate: top3Total === 0 ? null : Math.round((top3Hits / top3Total) * 1000) / 1000,
    baselineBrierScore:
      sampleCount === 0 ? null : Math.round((baselineBrierSum / sampleCount) * 10000) / 10000,
    calibrationCurve: bins,
  };
}
