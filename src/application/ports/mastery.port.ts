import type { StudentTopicMastery } from '../../domain/mastery/entities.ts';
import type { MasteryStrategyKey } from '../../domain/mastery/strategies.ts';

export interface MasteryRepository {
  listStudentSubjectMastery(
    studentId: string,
    subjectId: string,
  ): Promise<readonly StudentTopicMastery[]>;
  upsertTopicMasteryIncrementally(params: {
    readonly studentId: string;
    readonly subjectId: string;
    readonly topicId: string;
    readonly deltaAttempts: number;
    readonly deltaCorrect: number;
    readonly totalTimeSecondsDelta: number;
    readonly strategyKey: MasteryStrategyKey;
    readonly computeFn: (
      attempts: number,
      correct: number,
    ) => {
      readonly rawAccuracy: number;
      readonly masteryScore: number;
      readonly confidenceLower: number;
      readonly confidenceUpper: number;
      readonly uncertaintyWidth: number;
      readonly confidenceLevel: StudentTopicMastery['confidenceLevel'];
    };
  }): Promise<StudentTopicMastery>;
}
