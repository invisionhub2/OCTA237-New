import { ConflictError } from '../errors/app-error.ts';

export enum ExamSessionStatus {
  CREATED = 'CREATED',
  IN_PROGRESS = 'IN_PROGRESS',
  SUBMITTED = 'SUBMITTED',
  EXPIRED = 'EXPIRED',
  GRADED = 'GRADED',
}

const ALLOWED_EXAM_TRANSITIONS: Readonly<
  Record<ExamSessionStatus, ReadonlySet<ExamSessionStatus>>
> = {
  [ExamSessionStatus.CREATED]: new Set([ExamSessionStatus.IN_PROGRESS, ExamSessionStatus.EXPIRED]),
  [ExamSessionStatus.IN_PROGRESS]: new Set([
    ExamSessionStatus.SUBMITTED,
    ExamSessionStatus.EXPIRED,
  ]),
  [ExamSessionStatus.SUBMITTED]: new Set([ExamSessionStatus.GRADED]),
  [ExamSessionStatus.EXPIRED]: new Set([ExamSessionStatus.GRADED]),
  [ExamSessionStatus.GRADED]: new Set(),
};

export function canTransitionExamStatus(from: ExamSessionStatus, to: ExamSessionStatus): boolean {
  return ALLOWED_EXAM_TRANSITIONS[from].has(to);
}

export function assertExamTransition(
  sessionId: string,
  from: ExamSessionStatus,
  to: ExamSessionStatus,
): void {
  if (!canTransitionExamStatus(from, to)) {
    throw new ConflictError(
      `Invalid exam session transition from '${from}' to '${to}' for session '${sessionId}'.`,
    );
  }
}

export function isTerminalOrSubmitted(status: ExamSessionStatus): boolean {
  return (
    status === ExamSessionStatus.SUBMITTED ||
    status === ExamSessionStatus.EXPIRED ||
    status === ExamSessionStatus.GRADED
  );
}
