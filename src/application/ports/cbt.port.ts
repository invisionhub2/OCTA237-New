import type {
  ExamAnswerRecord,
  ExamConfig,
  ExamSession,
  ExamSessionQuestionItem,
  ServerGradingResult,
} from '../../domain/cbt/entities.ts';
import type { ExamSessionStatus } from '../../domain/cbt/state-machine.ts';
import type { OptionKey } from '../../domain/questions/entities.ts';

export interface CbtRepository {
  listConfigs(subjectId?: string): Promise<readonly ExamConfig[]>;
  findConfigById(configId: string): Promise<ExamConfig | null>;
  createSessionWithItems(params: {
    readonly configId: string;
    readonly studentId: string;
    readonly subjectId: string;
    readonly selectionSeed: string;
    readonly durationSeconds: number;
    readonly clientMode: 'online' | 'offline';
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
}
