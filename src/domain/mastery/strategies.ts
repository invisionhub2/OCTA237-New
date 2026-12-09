import type { MasteryConfidenceLevel, TopicRecommendation } from './entities.ts';

export type MasteryStrategyKey = 'confidence_weighted' | 'bayesian_bkt';

export interface MasteryCalculationInput {
  readonly attemptsCount: number;
  readonly correctCount: number;
  readonly recentCorrectSequence?: readonly boolean[];
}

export interface MasteryCalculationOutput {
  readonly rawAccuracy: number;
  readonly masteryScore: number;
  readonly confidenceLower: number;
  readonly confidenceUpper: number;
  readonly uncertaintyWidth: number;
  readonly confidenceLevel: MasteryConfidenceLevel;
}

export interface MasteryScoringStrategy {
  readonly key: MasteryStrategyKey;
  compute(input: MasteryCalculationInput): MasteryCalculationOutput;
}

function wilsonConfidenceInterval(
  attempts: number,
  correct: number,
  z = 1.645, // 90% interval for study-planning uncertainty without claiming certainty
): { lower: number; upper: number } {
  if (attempts === 0) {
    return { lower: 0.05, upper: 0.95 };
  }
  const p = correct / attempts;
  const z2 = z * z;
  const denom = 1 + z2 / attempts;
  const center = (p + z2 / (2 * attempts)) / denom;
  const radius = (z * Math.sqrt((p * (1 - p)) / attempts + z2 / (4 * attempts * attempts))) / denom;
  return {
    lower: Math.max(0, Math.round((center - radius) * 1000) / 1000),
    upper: Math.min(1, Math.round((center + radius) * 1000) / 1000),
  };
}

function classifyConfidence(attemptsCount: number): MasteryConfidenceLevel {
  if (attemptsCount < 3) {
    return 'INSUFFICIENT_DATA';
  }
  if (attemptsCount < 8) {
    return 'LOW';
  }
  if (attemptsCount < 20) {
    return 'MODERATE';
  }
  return 'ESTABLISHED';
}

/**
 * Strategy 1: Confidence-Adjusted Empirical Bayes Weighting (Beta(2, 2) shrinkage prior).
 * Prevents small sample sizes (e.g. 1/1 = 100%) from claiming mastery certainty.
 */
export class ConfidenceAdjustedWeightedStrategy implements MasteryScoringStrategy {
  public readonly key = 'confidence_weighted' as const;
  private readonly priorAlpha = 2;
  private readonly priorBeta = 2;

  public compute(input: MasteryCalculationInput): MasteryCalculationOutput {
    const rawAccuracy =
      input.attemptsCount === 0
        ? 0
        : Math.round((input.correctCount / input.attemptsCount) * 1000) / 1000;
    const posteriorMean =
      (input.correctCount + this.priorAlpha) /
      (input.attemptsCount + this.priorAlpha + this.priorBeta);
    const interval = wilsonConfidenceInterval(input.attemptsCount, input.correctCount);
    return {
      rawAccuracy,
      masteryScore: Math.round(posteriorMean * 1000) / 1000,
      confidenceLower: interval.lower,
      confidenceUpper: interval.upper,
      uncertaintyWidth: Math.round((interval.upper - interval.lower) * 1000) / 1000,
      confidenceLevel: classifyConfidence(input.attemptsCount),
    };
  }
}

/**
 * Strategy 2: Bayesian Knowledge Tracing (BKT) sequential belief update.
 */
export class BayesianKnowledgeTracingStrategy implements MasteryScoringStrategy {
  public readonly key = 'bayesian_bkt' as const;
  private readonly pInit = 0.25;
  private readonly pTransit = 0.14;
  private readonly pSlip = 0.12;
  private readonly pGuess = 0.25;

  public compute(input: MasteryCalculationInput): MasteryCalculationOutput {
    const sequence =
      input.recentCorrectSequence && input.recentCorrectSequence.length > 0
        ? input.recentCorrectSequence
        : [
            ...Array.from({ length: input.correctCount }, () => true),
            ...Array.from(
              { length: Math.max(0, input.attemptsCount - input.correctCount) },
              () => false,
            ),
          ];

    let pKnown = this.pInit;
    for (const isCorrect of sequence) {
      const posterior = isCorrect
        ? (pKnown * (1 - this.pSlip)) / (pKnown * (1 - this.pSlip) + (1 - pKnown) * this.pGuess)
        : (pKnown * this.pSlip) / (pKnown * this.pSlip + (1 - pKnown) * (1 - this.pGuess));
      pKnown = posterior + (1 - posterior) * this.pTransit;
    }

    const rawAccuracy =
      input.attemptsCount === 0
        ? 0
        : Math.round((input.correctCount / input.attemptsCount) * 1000) / 1000;
    const interval = wilsonConfidenceInterval(input.attemptsCount, input.correctCount);

    return {
      rawAccuracy,
      masteryScore: Math.round(pKnown * 1000) / 1000,
      confidenceLower: interval.lower,
      confidenceUpper: interval.upper,
      uncertaintyWidth: Math.round((interval.upper - interval.lower) * 1000) / 1000,
      confidenceLevel: classifyConfidence(input.attemptsCount),
    };
  }
}

export function getMasteryStrategy(key: MasteryStrategyKey): MasteryScoringStrategy {
  return key === 'bayesian_bkt'
    ? new BayesianKnowledgeTracingStrategy()
    : new ConfidenceAdjustedWeightedStrategy();
}

/**
 * Combines SEPARATED Student Features (mastery deficit + uncertainty) with Historical Features
 * (syllabus weight + calibrated UTME topic probability) to rank high-leverage study priorities.
 */
export function rankTopicRecommendations(params: {
  readonly items: readonly {
    readonly topicId: string;
    readonly topicCode: string;
    readonly topicTitle: string;
    readonly studentMasteryScore: number;
    readonly studentUncertaintyWidth: number;
    readonly confidenceLevel: MasteryConfidenceLevel;
    readonly attemptsCount: number;
    readonly historicalExamProbability: number;
    readonly syllabusWeightPercent: number;
  }[];
}): readonly TopicRecommendation[] {
  const ranked = params.items.map((item) => {
    const masteryGap = Math.max(0, 1 - item.studentMasteryScore);
    const normalizedSyllabusWeight = Math.min(1, item.syllabusWeightPercent / 40);
    // High-exam-probability + low-mastery + high-uncertainty yields highest priority
    const priorityScore =
      0.42 * masteryGap * (0.4 + 0.6 * item.historicalExamProbability) +
      0.28 * item.historicalExamProbability +
      0.18 * normalizedSyllabusWeight +
      0.12 * item.studentUncertaintyWidth;

    const recommendedQuestionCount = item.attemptsCount < 3 ? 10 : masteryGap > 0.45 ? 12 : 6;

    const rationale =
      item.attemptsCount < 3
        ? `Insufficient local attempts (${item.attemptsCount}); diagnostic drill recommended for ${(item.historicalExamProbability * 100).toFixed(0)}% exam probability topic.`
        : `Mastery ${(item.studentMasteryScore * 100).toFixed(0)}% (±${((item.studentUncertaintyWidth / 2) * 100).toFixed(0)}%) paired with ${(item.historicalExamProbability * 100).toFixed(0)}% historical UTME frequency.`;

    return {
      topicId: item.topicId,
      topicCode: item.topicCode,
      topicTitle: item.topicTitle,
      priorityScore: Math.round(priorityScore * 1000) / 1000,
      masteryScore: item.studentMasteryScore,
      confidenceLevel: item.confidenceLevel,
      examProbability: item.historicalExamProbability,
      syllabusWeightPercent: item.syllabusWeightPercent,
      recommendedQuestionCount,
      rationale,
    };
  });

  return ranked.sort((a, b) => b.priorityScore - a.priorityScore);
}
