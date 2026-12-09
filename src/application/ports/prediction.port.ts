import type {
  PredictionRun,
  PredictionRunDetail,
  TopicPredictionItem,
} from '../../domain/predictions/entities.ts';

export interface PredictionRepository {
  findLatestRun(subjectId: string): Promise<PredictionRunDetail | null>;
  listRunsBySubject(subjectId: string, limit?: number): Promise<readonly PredictionRun[]>;
  saveRunWithPredictions(params: {
    readonly run: Omit<PredictionRun, 'id' | 'createdAt'>;
    readonly predictions: readonly Omit<TopicPredictionItem, 'id' | 'runId'>[];
  }): Promise<PredictionRunDetail>;
}
