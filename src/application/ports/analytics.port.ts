import type {
  AnalyticsDataset,
  AnalyticsDatasetDetail,
  HistoricalExamObservationRow,
  TopicHistoricalMetric,
} from '../../domain/analytics/entities.ts';

export interface AnalyticsPipelineComputeRequest {
  readonly subjectId: string;
  readonly subjectCode: string;
  readonly subjectName: string;
  readonly minYear: number;
  readonly maxYear: number;
  readonly calculationVersion: string;
  readonly observations: readonly HistoricalExamObservationRow[];
  readonly topicCatalog: readonly {
    readonly topicId: string;
    readonly topicCode: string;
    readonly topicTitle: string;
  }[];
}

export interface AnalyticsPipelineComputeResult {
  readonly missingYears: readonly number[];
  readonly totalObservedQuestions: number;
  readonly sourceChecksum: string;
  readonly pipelineEngine: 'python_pandas' | 'sql_ts_fallback';
  readonly metrics: readonly Omit<TopicHistoricalMetric, 'id' | 'datasetId' | 'subjectId'>[];
}

export interface AnalyticsPipelinePort {
  computeHistoricalMetrics(
    request: AnalyticsPipelineComputeRequest,
  ): Promise<AnalyticsPipelineComputeResult>;
}

export interface AnalyticsRepository {
  listObservationsBySubject(subjectId: string): Promise<readonly HistoricalExamObservationRow[]>;
  findLatestDataset(subjectId: string): Promise<AnalyticsDatasetDetail | null>;
  findDatasetById(datasetId: string): Promise<AnalyticsDatasetDetail | null>;
  saveComputedDataset(params: {
    readonly dataset: Omit<AnalyticsDataset, 'id' | 'createdAt'>;
    readonly metrics: readonly Omit<TopicHistoricalMetric, 'id' | 'datasetId' | 'subjectId'>[];
  }): Promise<AnalyticsDatasetDetail>;
}
