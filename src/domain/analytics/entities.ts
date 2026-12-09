export type YearObservationStatus = 'OBSERVED' | 'MISSING_EXPLICIT';

export interface YearlyTopicObservation {
  readonly year: number;
  readonly status: YearObservationStatus;
  readonly questionCount: number;
  readonly avgDifficultyScore: number | null; // 1=easy, 2=medium, 3=hard
  readonly shareOfPaperPercent: number | null;
}

export interface TopicHistoricalMetric {
  readonly id: string;
  readonly datasetId: string;
  readonly subjectId: string;
  readonly topicId: string;
  readonly topicCode: string;
  readonly topicTitle: string;
  readonly observedYearsCount: number;
  readonly missingYearsCount: number;
  readonly totalQuestionCount: number;
  readonly meanQuestionsPerObservedYear: number;
  readonly stdDevQuestions: number;
  readonly shareOfTotalPercent: number;
  readonly linearTrendSlope: number;
  readonly easySharePercent: number;
  readonly mediumSharePercent: number;
  readonly hardSharePercent: number;
  readonly lastAppearedYear: number | null;
  readonly yearlySeries: readonly YearlyTopicObservation[];
}

export interface AnalyticsDataset {
  readonly id: string;
  readonly datasetVersion: string;
  readonly calculationVersion: string;
  readonly subjectId: string;
  readonly subjectCode: string;
  readonly subjectName: string;
  readonly minYear: number;
  readonly maxYear: number;
  readonly missingYears: readonly number[];
  readonly totalObservedQuestions: number;
  readonly sourceChecksum: string;
  readonly pipelineEngine: 'python_pandas' | 'sql_ts_fallback';
  readonly createdBy: string | null;
  readonly createdAt: string;
}

export interface AnalyticsDatasetDetail {
  readonly dataset: AnalyticsDataset;
  readonly topicMetrics: readonly TopicHistoricalMetric[];
}

export interface HistoricalExamObservationRow {
  readonly subjectId: string;
  readonly topicId: string;
  readonly topicCode: string;
  readonly topicTitle: string;
  readonly examYear: number;
  readonly difficulty: 'easy' | 'medium' | 'hard';
  readonly questionCount: number;
}
