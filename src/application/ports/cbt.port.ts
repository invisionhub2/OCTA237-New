import type {
  ExamAnswerRecord,
  ExamConfig,
  ExamMode,
  ExamSession,
  ExamSessionQuestionItem,
  ServerGradingResult,
} from '../../domain/cbt/entities.ts';
import type { ExamSessionStatus } from '../../domain/cbt/state-machine.ts';
import type { OptionKey } from '../../domain/questions/entities.ts';

export interface OfflinePackDownloadRecord {
  readonly id: string;
  readonly userId: string;
  readonly subjectId: string;
  readonly packVersion: string;
  readonly questionCount: number;
  readonly downloadedAt: string;
  readonly revokedAt: string | null;
}

export interface CreateExamConfigInput {
  readonly slug: string;
  readonly title: string;
  readonly subjectId: string;
  readonly mode: ExamMode;
  readonly durationSeconds: number;
  readonly questionCount: number;
  readonly passMarkPercent: number;
  readonly topicFilterIds: readonly string[];
  readonly isDeterministicSeeded: boolean;
  readonly isActive: boolean;
}

export interface UpdateExamConfigInput {
  readonly title?: string;
  readonly mode?: ExamMode;
  readonly durationSeconds?: number;
  readonly questionCount?: number;
  readonly passMarkPercent?: number;
  readonly topicFilterIds?: readonly string[];
  readonly isDeterministicSeeded?: boolean;
  readonly isActive?: boolean;
}

export interface CbtRepository {
  listConfigs(subjectId?: string, includeInactive?: boolean): Promise<readonly ExamConfig[]>;
  findConfigById(configId: string): Promise<ExamConfig | null>;
  findConfigBySlug(slug: string): Promise<ExamConfig | null>;
  createConfig(input: CreateExamConfigInput): Promise<ExamConfig>;
  updateConfig(configId: string, input: UpdateExamConfigInput): Promise<ExamConfig | null>;
  createSessionWithItems(params: {
    readonly configId: string;
    readonly studentId: string;
    readonly subjectId: string;
    readonly selectionSeed: string;
    readonly durationSeconds: number;
    readonly clientMode: 'online' | 'offline';
    readonly dailySessionLimit?: number;
    readonly quotaExceededMessage?: string;
    readonly items: readonly {
      readonly questionId: string;
      readonly questionVersionId: string;
      readonly position: number;
    }[];
  }): Promise<ExamSession>;
  findSessionById(sessionId: string): Promise<ExamSession | null>;
  listStudentSessions(studentId: string, limit?: number): Promise<readonly ExamSession[]>;
  countStudentSessionsToday(studentId: string): Promise<number>;
  listSessionItems(
    sessionId: string,
    includeSolutions: boolean,
  ): Promise<readonly ExamSessionQuestionItem[]>;
  listSessionAnswers(sessionId: string): Promise<readonly ExamAnswerRecord[]>;
  upsertAnswerIdempotent(params: {
    readonly sessionId: string;
    readonly questionId: string;
    readonly selectedOption: OptionKey | null;
    readonly isFlagged: boolean;
    readonly timeSpentSeconds: number;
    readonly idempotencyKey: string;
  }): Promise<{ readonly answer: ExamAnswerRecord; readonly answeredCount: number }>;
  finalizeAndGradeAtomically(params: {
    readonly sessionId: string;
    readonly expectedLockVersion: number;
    readonly targetSubmitStatus: ExamSessionStatus.SUBMITTED | ExamSessionStatus.EXPIRED;
    readonly grading: ServerGradingResult;
  }): Promise<ExamSession>;
  countActiveOfflinePacks(userId: string): Promise<number>;
  hasActiveOfflinePack(userId: string, subjectId: string): Promise<boolean>;
  listActiveOfflinePacks(userId: string): Promise<readonly OfflinePackDownloadRecord[]>;
  recordOfflinePackDownload(params: {
    readonly userId: string;
    readonly subjectId: string;
    readonly packVersion: string;
    readonly questionCount: number;
  }): Promise<OfflinePackDownloadRecord>;
  revokeOfflinePackDownload(userId: string, subjectId: string): Promise<boolean>;
}
