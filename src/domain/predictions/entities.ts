export interface TopicFeatureVector {
  readonly topicId: string;
  readonly topicCode: string;
  readonly topicTitle: string;
  readonly syllabusWeightPercent: number;
  readonly observedYears: number;
  readonly meanAnnualShare: number;
  readonly recencyWeightedShare: number;
  readonly trendSlope: number;
  readonly yearsSinceLastAppearance: number;
  readonly difficultyIndex: number;
}

export interface NormalizedTopicFeatureVector extends TopicFeatureVector {
  readonly normSyllabusWeight: number;
  readonly normMeanAnnualShare: number;
  readonly normRecencyShare: number;
  readonly normTrendSlope: number;
  readonly normRecencyGap: number;
}

export interface TopicPredictionItem {
  readonly id: string;
  readonly runId: string;
  readonly topicId: string;
  readonly topicCode: string;
  readonly topicTitle: string;
  readonly rawScore: number;
  readonly calibratedProbability: number;
  readonly expectedQuestionSharePercent: number;
  readonly rankPosition: number;
  readonly evidence: {
    readonly observedYears: number;
    readonly recencyWeightedSharePercent: number;
    readonly syllabusWeightPercent: number;
    readonly trendDirection: 'rising' | 'stable' | 'declining';
    readonly topDrivers: readonly string[];
  };
}

export interface CalibrationBin {
  readonly binLabel: string;
  readonly predictedAvgProbability: number;
  readonly empiricalFrequency: number;
  readonly count: number;
}

export interface BacktestMetrics {
  readonly evaluationStatus: 'EVALUATED' | 'INSUFFICIENT_EVIDENCE';
  readonly diagnosticReason: string | null;
  readonly foldsEvaluated: number;
  readonly evaluationYears: readonly number[];
  readonly brierScore: number | null;
  readonly logLoss: number | null;
  readonly meanAbsoluteError: number | null;
  readonly top3HitRate: number | null;
  readonly baselineBrierScore: number | null;
  readonly calibrationCurve: readonly CalibrationBin[];
}

export interface PredictionRun {
  readonly id: string;
  readonly subjectId: string;
  readonly subjectCode: string;
  readonly datasetId: string;
  readonly datasetVersion: string;
  readonly targetExamYear: number;
  readonly strategyKey:
    'baseline_frequency' | 'recency_weighted_trend' | 'calibrated_logistic_ensemble';
  readonly modelVersion: string;
  readonly randomSeed: number;
  readonly backtestMetrics: BacktestMetrics;
  readonly createdBy: string | null;
  readonly createdAt: string;
}

export interface PredictionRunDetail {
  readonly run: PredictionRun;
  readonly predictions: readonly TopicPredictionItem[];
}
