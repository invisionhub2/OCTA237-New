export type MasteryConfidenceLevel = 'INSUFFICIENT_DATA' | 'LOW' | 'MODERATE' | 'ESTABLISHED';

export interface StudentTopicMastery {
  readonly id: string;
  readonly studentId: string;
  readonly subjectId: string;
  readonly topicId: string;
  readonly topicCode: string;
  readonly topicTitle: string;
  readonly attemptsCount: number;
  readonly correctCount: number;
  readonly avgTimeSeconds: number;
  readonly rawAccuracy: number;
  readonly masteryScore: number; // 0..1 calibrated Bayesian/weighted posterior
  readonly confidenceLower: number; // Wilson/Beta lower bound
  readonly confidenceUpper: number; // Wilson/Beta upper bound
  readonly uncertaintyWidth: number;
  readonly confidenceLevel: MasteryConfidenceLevel;
  readonly scoringStrategyKey: 'confidence_weighted' | 'bayesian_bkt';
  readonly lastPracticedAt: string | null;
  readonly updatedAt: string;
}

export interface TopicRecommendation {
  readonly topicId: string;
  readonly topicCode: string;
  readonly topicTitle: string;
  readonly priorityScore: number;
  readonly masteryScore: number;
  readonly confidenceLevel: MasteryConfidenceLevel;
  readonly examProbability: number;
  readonly syllabusWeightPercent: number;
  readonly recommendedQuestionCount: number;
  readonly rationale: string;
}

export interface StudentMasteryOverview {
  readonly subjectId: string;
  readonly subjectCode: string;
  readonly strategyKey: 'confidence_weighted' | 'bayesian_bkt';
  readonly recommendationVersion: string;
  readonly topics: readonly StudentTopicMastery[];
  readonly recommendations: readonly TopicRecommendation[];
}
