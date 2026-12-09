import type { ContentBlock } from '../questions/content-blocks.ts';
import type { OptionKey, QuestionDifficulty, QuestionOption } from '../questions/entities.ts';
import type { ExamSessionStatus } from './state-machine.ts';

export enum ExamMode {
  TIMED_MOCK = 'timed_mock',
  TOPIC_DRILL = 'topic_drill',
  DIAGNOSTIC = 'diagnostic',
}

export interface ExamConfig {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly subjectId: string;
  readonly subjectCode: string;
  readonly mode: ExamMode;
  readonly durationSeconds: number;
  readonly questionCount: number;
  readonly passMarkPercent: number;
  readonly topicFilterIds: readonly string[];
  readonly difficultyMix: Readonly<Record<QuestionDifficulty, number>> | null;
  readonly isDeterministicSeeded: boolean;
  readonly isActive: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ExamSession {
  readonly id: string;
  readonly configId: string;
  readonly studentId: string;
  readonly subjectId: string;
  readonly status: ExamSessionStatus;
  readonly selectionSeed: string;
  readonly durationSeconds: number;
  readonly startedAt: string | null;
  readonly expiresAt: string | null;
  readonly submittedAt: string | null;
  readonly gradedAt: string | null;
  readonly totalQuestions: number;
  readonly answeredCount: number;
  readonly correctCount: number | null;
  readonly scorePercent: number | null;
  readonly utmeScaledScore: number | null;
  readonly lockVersion: number;
  readonly clientMode: 'online' | 'offline';
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ExamSessionQuestionItem {
  readonly id: string;
  readonly sessionId: string;
  readonly questionId: string;
  readonly questionVersionId: string;
  readonly questionCode: string;
  readonly topicId: string | null;
  readonly topicCode: string | null;
  readonly topicTitle: string | null;
  readonly difficulty: QuestionDifficulty;
  readonly position: number;
  readonly stemBlocks: readonly ContentBlock[];
  readonly options: readonly QuestionOption[];
  // Hidden until graded on server response
  readonly correctOption?: OptionKey;
  readonly explanationBlocks?: readonly ContentBlock[];
}

export interface ExamAnswerRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly questionId: string;
  readonly selectedOption: OptionKey | null;
  readonly isFlagged: boolean;
  readonly timeSpentSeconds: number;
  readonly idempotencyKey: string;
  readonly isCorrect: boolean | null;
  readonly answeredAt: string;
  readonly lockVersion: number;
}

export interface ExamSessionDetail {
  readonly session: ExamSession;
  readonly config: ExamConfig;
  readonly items: readonly ExamSessionQuestionItem[];
  readonly answers: readonly ExamAnswerRecord[];
  readonly serverNow: string;
  readonly remainingSeconds: number;
}

export function computeRemainingSeconds(
  expiresAtIso: string | null,
  status: ExamSessionStatus,
  durationSeconds: number,
  nowMs: number = Date.now(),
): number {
  if (!expiresAtIso) {
    return durationSeconds;
  }
  if (status === 'SUBMITTED' || status === 'EXPIRED' || status === 'GRADED') {
    return 0;
  }
  const expiresMs = new Date(expiresAtIso).getTime();
  return Math.max(0, Math.floor((expiresMs - nowMs) / 1000));
}

export function isExamClockExpired(
  expiresAtIso: string | null,
  nowMs: number = Date.now(),
): boolean {
  if (!expiresAtIso) {
    return false;
  }
  // Allow a tiny 2-second network transit grace window on final auto-submit
  return nowMs > new Date(expiresAtIso).getTime() + 2000;
}

export interface GradedTopicSummary {
  readonly topicId: string | null;
  readonly topicCode: string | null;
  readonly topicTitle: string | null;
  readonly total: number;
  readonly correct: number;
  readonly accuracyPercent: number;
}

export interface ServerGradingResult {
  readonly totalQuestions: number;
  readonly answeredCount: number;
  readonly correctCount: number;
  readonly scorePercent: number;
  readonly utmeScaledScore: number;
  readonly topicBreakdown: readonly GradedTopicSummary[];
  readonly gradedAnswers: readonly {
    readonly questionId: string;
    readonly selectedOption: OptionKey | null;
    readonly correctOption: OptionKey;
    readonly isCorrect: boolean;
  }[];
}

export function gradeExamAnswers(params: {
  readonly items: readonly {
    readonly questionId: string;
    readonly topicId: string | null;
    readonly topicCode: string | null;
    readonly topicTitle: string | null;
    readonly correctOption: OptionKey;
  }[];
  readonly answers: readonly ExamAnswerRecord[];
}): ServerGradingResult {
  const answerMap = new Map(params.answers.map((a) => [a.questionId, a]));
  let answeredCount = 0;
  let correctCount = 0;

  const topicStats = new Map<
    string,
    {
      topicId: string | null;
      topicCode: string | null;
      topicTitle: string | null;
      total: number;
      correct: number;
    }
  >();

  const gradedAnswers = params.items.map((item) => {
    const answer = answerMap.get(item.questionId);
    const selectedOption = answer?.selectedOption ?? null;
    if (selectedOption !== null) {
      answeredCount += 1;
    }
    const isCorrect = selectedOption !== null && selectedOption === item.correctOption;
    if (isCorrect) {
      correctCount += 1;
    }

    const topicKey = item.topicId ?? '__uncategorized__';
    const existingStat = topicStats.get(topicKey) ?? {
      topicId: item.topicId,
      topicCode: item.topicCode,
      topicTitle: item.topicTitle,
      total: 0,
      correct: 0,
    };
    existingStat.total += 1;
    if (isCorrect) {
      existingStat.correct += 1;
    }
    topicStats.set(topicKey, existingStat);

    return {
      questionId: item.questionId,
      selectedOption,
      correctOption: item.correctOption,
      isCorrect,
    };
  });

  const totalQuestions = params.items.length;
  const scorePercent =
    totalQuestions === 0 ? 0 : Math.round((correctCount / totalQuestions) * 1000) / 10;
  // UTME scales subject score out of 100 (or 400 across 4 papers)
  const utmeScaledScore = Math.round(scorePercent);

  const topicBreakdown: GradedTopicSummary[] = Array.from(topicStats.values()).map((stat) => ({
    topicId: stat.topicId,
    topicCode: stat.topicCode,
    topicTitle: stat.topicTitle,
    total: stat.total,
    correct: stat.correct,
    accuracyPercent: stat.total === 0 ? 0 : Math.round((stat.correct / stat.total) * 1000) / 10,
  }));

  return {
    totalQuestions,
    answeredCount,
    correctCount,
    scorePercent,
    utmeScaledScore,
    topicBreakdown,
    gradedAnswers,
  };
}
