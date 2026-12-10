import {
  Check,
  CheckCircle2,
  Clock,
  Flag,
  LayoutGrid,
  Play,
  RotateCcw,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  ClientGatewayError,
  type OfflineExamPack,
} from '../../../application/ports/browser-workspace.port.ts';
import type { ExamConfig, ExamSession, ExamSessionDetail } from '../../../domain/cbt/entities.ts';
import type { SubjectWithVersionSummary } from '../../../domain/curriculum/entities.ts';
import type { OptionKey } from '../../../domain/questions/entities.ts';
import { useBrowserServices } from '../../context/BrowserServicesContext.tsx';
import {
  Button,
  ConfirmDialog,
  Drawer,
  EmptyState,
  InlineAlert,
  Select,
  SkeletonRows,
} from '../../design-system/primitives.tsx';
import { useAuth } from '../auth/AuthContext.tsx';
import { ContentBlockRenderer } from '../questions/ContentBlockRenderer.tsx';

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Isolated 1-second timer component so countdown ticks never re-render the
 * active question stem, KaTeX formulas, or answer navigator.
 */
const ExamTimer = memo(function ExamTimer({
  expiresAt,
  initialRemainingSeconds,
  serverDeadlineMs,
  isGraded,
  onExpire,
}: {
  readonly expiresAt: string | null;
  readonly initialRemainingSeconds: number;
  readonly serverDeadlineMs?: number | null;
  readonly isGraded: boolean;
  readonly onExpire: () => void;
}) {
  const [remainingSeconds, setRemainingSeconds] = useState<number>(initialRemainingSeconds);
  const [announcement, setAnnouncement] = useState<string>('');
  const announcedMilestonesRef = useRef<Set<number>>(new Set());
  const expiredTriggeredRef = useRef(false);
  const onExpireRef = useRef(onExpire);

  useEffect(() => {
    onExpireRef.current = onExpire;
  }, [onExpire]);

  useEffect(() => {
    if (isGraded) {
      return;
    }
    const effectiveExpiresMs =
      serverDeadlineMs ??
      (expiresAt ? new Date(expiresAt).getTime() : Date.now() + initialRemainingSeconds * 1000);

    const tick = () => {
      const left = Math.max(0, Math.floor((effectiveExpiresMs - Date.now()) / 1000));
      setRemainingSeconds(left);

      for (const milestone of [300, 120, 60]) {
        if (
          left <= milestone &&
          left > milestone - 5 &&
          !announcedMilestonesRef.current.has(milestone)
        ) {
          announcedMilestonesRef.current.add(milestone);
          const mins = milestone / 60;
          setAnnouncement(`${mins} minute${mins === 1 ? '' : 's'} remaining in exam`);
        }
      }

      if (left === 0 && !expiredTriggeredRef.current) {
        expiredTriggeredRef.current = true;
        setAnnouncement('Exam time has expired. Submitting answers.');
        onExpireRef.current();
      }
    };

    const syncTimer = window.setTimeout(tick, 0);
    const interval = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(syncTimer);
      window.clearInterval(interval);
    };
  }, [expiresAt, initialRemainingSeconds, serverDeadlineMs, isGraded]);

  const isUrgent = !isGraded && remainingSeconds <= 120;

  return (
    <>
      <span className="sr-only" role="status" aria-live="polite">
        {announcement}
      </span>
      <div
        aria-label={isGraded ? 'Exam graded' : `Time remaining ${formatTimer(remainingSeconds)}`}
        className={`flex items-center gap-2 rounded-[var(--radius-control)] border px-3 py-1.5 font-mono text-sm font-semibold tabular-nums ${
          isUrgent
            ? 'border-state-danger/45 bg-state-danger-tint text-state-danger'
            : 'border-rule bg-surface text-ink'
        }`}
      >
        <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{isGraded ? 'GRADED' : formatTimer(remainingSeconds)}</span>
      </div>
    </>
  );
});

export default function PracticeCbtView({
  initialSubjectId = null,
  onActiveSessionChange,
}: {
  readonly initialSubjectId?: string | null;
  readonly onActiveSessionChange?: (active: boolean) => void;
}) {
  const { curriculum, cbt, offlineStorage, offlineSync } = useBrowserServices();
  const { user, openAuthModal } = useAuth();
  const [subjects, setSubjects] = useState<readonly SubjectWithVersionSummary[]>([]);
  const [manualSubjectId, setManualSubjectId] = useState<string | null>(null);
  const selectedSubjectId = manualSubjectId ?? initialSubjectId ?? '';
  const [configs, setConfigs] = useState<readonly ExamConfig[]>([]);
  const [sessions, setSessions] = useState<readonly ExamSession[]>([]);
  const [offlinePacks, setOfflinePacks] = useState<readonly OfflineExamPack[]>([]);
  const [activeDetail, setActiveDetail] = useState<ExamSessionDetail | null>(null);
  const [activePackSession, setActivePackSession] = useState<{
    pack: OfflineExamPack;
    answers: Record<string, OptionKey>;
    flagged: Record<string, boolean>;
    submitted: boolean;
  } | null>(null);

  const [currentIdx, setCurrentIdx] = useState(0);
  const [localAnswers, setLocalAnswers] = useState<
    Record<string, { selectedOption: OptionKey | null; isFlagged: boolean }>
  >({});
  const [serverDeadlineMs, setServerDeadlineMs] = useState<number | null>(null);

  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [savingMsg, setSavingMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expiredSubmitFailed, setExpiredSubmitFailed] = useState(false);

  // Modals & mobile navigator drawer
  const [submitConfirmOpen, setSubmitConfirmOpen] = useState(false);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const [packSubmitConfirmOpen, setPackSubmitConfirmOpen] = useState(false);
  const [packExitConfirmOpen, setPackExitConfirmOpen] = useState(false);
  const [mobileNavDrawerOpen, setMobileNavDrawerOpen] = useState(false);

  const questionEnterTsRef = useRef<number>(0);
  const optionRefs = useRef<Map<OptionKey, HTMLButtonElement>>(new Map());

  const isOnlineExamInProgress = Boolean(
    activeDetail && activeDetail.session.status === 'IN_PROGRESS',
  );
  const isOfflinePackInProgress = Boolean(activePackSession && !activePackSession.submitted);
  const hasUnsavedPractice = isOnlineExamInProgress || isOfflinePackInProgress;

  useEffect(() => {
    onActiveSessionChange?.(hasUnsavedPractice);
    return () => {
      onActiveSessionChange?.(false);
    };
  }, [hasUnsavedPractice, onActiveSessionChange]);

  useEffect(() => {
    if (!hasUnsavedPractice) {
      return;
    }
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedPractice]);

  const loadLobby = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [packs, subjectPage] = await Promise.all([
        offlineStorage.listExamPacks(),
        curriculum.listSubjects({ limit: 50 }),
      ]);
      setOfflinePacks(packs);
      setSubjects(subjectPage.items);

      if (user) {
        const [cfgs, hist] = await Promise.all([
          cbt.listCbtConfigs(selectedSubjectId || undefined),
          cbt.listCbtSessions(),
        ]);
        setConfigs(cfgs);
        setSessions(hist);
      } else {
        setConfigs([]);
        setSessions([]);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof ClientGatewayError
          ? err.message
          : 'Loaded offline packs only — sign in or reconnect to start server-timed CBT mocks.',
      );
    } finally {
      setLoading(false);
    }
  }, [offlineStorage, selectedSubjectId, user, curriculum, cbt]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadLobby();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadLobby]);

  useEffect(() => {
    if (activeDetail?.session.status === 'IN_PROGRESS') {
      questionEnterTsRef.current = Date.now();
    }
  }, [activeDetail?.session.id, activeDetail?.session.status, currentIdx]);

  const hydrateDetail = useCallback((detail: ExamSessionDetail) => {
    setActiveDetail(detail);
    setActivePackSession(null);
    setCurrentIdx(0);
    setExpiredSubmitFailed(false);
    setServerDeadlineMs(null);
    const map: Record<string, { selectedOption: OptionKey | null; isFlagged: boolean }> = {};
    for (const a of detail.answers) {
      map[a.questionId] = { selectedOption: a.selectedOption, isFlagged: a.isFlagged };
    }
    setLocalAnswers(map);
  }, []);

  const handleStartExam = async (configId: string) => {
    if (!user) {
      openAuthModal();
      return;
    }
    setErrorMsg(null);
    setLoading(true);
    try {
      const detail = await cbt.startCbtSession({ configId, clientMode: 'online' });
      hydrateDetail(detail);
    } catch (err) {
      setErrorMsg(
        err instanceof ClientGatewayError ? err.message : 'Unable to start exam session.',
      );
    } finally {
      setLoading(false);
    }
  };

  const handleResumeSession = async (sessionId: string) => {
    setErrorMsg(null);
    setLoading(true);
    try {
      const detail = await cbt.getCbtSession(sessionId);
      hydrateDetail(detail);
    } catch (err) {
      setErrorMsg(err instanceof ClientGatewayError ? err.message : 'Unable to load session.');
    } finally {
      setLoading(false);
    }
  };

  const handleSelectOption = async (
    questionId: string,
    selectedOption: OptionKey | null,
    isFlagged: boolean,
  ) => {
    if (!activeDetail || activeDetail.session.status !== 'IN_PROGRESS') {
      return;
    }
    setLocalAnswers((prev) => ({
      ...prev,
      [questionId]: { selectedOption, isFlagged },
    }));

    const elapsed =
      questionEnterTsRef.current > 0
        ? Math.max(1, Math.round((Date.now() - questionEnterTsRef.current) / 1000))
        : 5;
    const idempotencyKey = crypto.randomUUID();
    const existingAnswer = activeDetail.answers.find((a) => a.questionId === questionId);

    if (!navigator.onLine) {
      await offlineSync.enqueueOperation({
        operationId: idempotencyKey,
        operationType: 'CBT_ANSWER_UPSERT',
        entityId: `${activeDetail.session.id}:${questionId}`,
        baseVersion: existingAnswer?.lockVersion ?? 0,
        clientTimestamp: new Date().toISOString(),
        payload: {
          sessionId: activeDetail.session.id,
          questionId,
          selectedOption,
          isFlagged,
          timeSpentSeconds: elapsed,
        },
      });
      setSavingMsg('Queued offline in IndexedDB outbox');
      return;
    }

    try {
      setSavingMsg('Autosaving...');
      const res = await cbt.saveCbtAnswer(activeDetail.session.id, {
        questionId,
        selectedOption,
        isFlagged,
        timeSpentSeconds: elapsed,
        idempotencyKey,
      });
      setServerDeadlineMs(Date.now() + res.remainingSeconds * 1000);
      setSavingMsg(`Saved (${res.answeredCount}/${activeDetail.items.length})`);
    } catch (err) {
      if (err instanceof ClientGatewayError) {
        setErrorMsg(err.message);
        try {
          const refreshed = await cbt.getCbtSession(activeDetail.session.id);
          setActiveDetail(refreshed);
        } catch {
          // Preserve visible error banner without masking original error
        }
      } else {
        await offlineSync.enqueueOperation({
          operationId: idempotencyKey,
          operationType: 'CBT_ANSWER_UPSERT',
          entityId: `${activeDetail.session.id}:${questionId}`,
          baseVersion: existingAnswer?.lockVersion ?? 0,
          clientTimestamp: new Date().toISOString(),
          payload: {
            sessionId: activeDetail.session.id,
            questionId,
            selectedOption,
            isFlagged,
            timeSpentSeconds: elapsed,
          },
        });
        setSavingMsg('Network interrupted — answer queued offline');
      }
    }
  };

  const queueOfflineSubmission = async (session: ExamSession) => {
    await offlineSync.enqueueOperation({
      operationId: crypto.randomUUID(),
      operationType: 'CBT_SESSION_SUBMIT',
      entityId: session.id,
      baseVersion: session.lockVersion,
      clientTimestamp: new Date().toISOString(),
      payload: { sessionId: session.id },
    });
    setSavingMsg('Submission queued in offline outbox — will grade upon reconnect.');
    setExpiredSubmitFailed(false);
  };

  const handleSubmitExam = useCallback(
    async (triggeredByExpiry = false) => {
      if (!activeDetail) {
        return;
      }
      setSubmitting(true);
      setErrorMsg(null);
      setExpiredSubmitFailed(false);
      try {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          await offlineSync.enqueueOperation({
            operationId: crypto.randomUUID(),
            operationType: 'CBT_SESSION_SUBMIT',
            entityId: activeDetail.session.id,
            baseVersion: activeDetail.session.lockVersion,
            clientTimestamp: new Date().toISOString(),
            payload: { sessionId: activeDetail.session.id },
          });
          setSavingMsg('Submission queued in offline outbox — will grade upon reconnect.');
          setSubmitConfirmOpen(false);
          return;
        }
        const graded = await cbt.submitCbtSession(activeDetail.session.id);
        setActiveDetail(graded);
        setSubmitConfirmOpen(false);
        setSavingMsg(null);
        void loadLobby();
      } catch (err) {
        setErrorMsg(
          err instanceof ClientGatewayError
            ? err.message
            : 'Unable to submit exam to server. You can retry or queue offline.',
        );
        if (triggeredByExpiry) {
          setExpiredSubmitFailed(true);
        }
      } finally {
        setSubmitting(false);
      }
    },
    [activeDetail, cbt, loadLobby, offlineSync],
  );

  const activeQuestion = activeDetail?.items[currentIdx] ?? null;

  const sessionStats = useMemo(() => {
    if (!activeDetail) {
      return { total: 0, answered: 0, unanswered: 0, flagged: 0 };
    }
    let answered = 0;
    let flagged = 0;
    for (const item of activeDetail.items) {
      const ans = localAnswers[item.questionId];
      if (ans?.selectedOption) {
        answered += 1;
      }
      if (ans?.isFlagged) {
        flagged += 1;
      }
    }
    const total = activeDetail.items.length;
    return {
      total,
      answered,
      unanswered: total - answered,
      flagged,
    };
  }, [activeDetail, localAnswers]);

  const packStats = useMemo(() => {
    if (!activePackSession) {
      return { total: 0, answered: 0, unanswered: 0, flagged: 0 };
    }
    let answered = 0;
    let flagged = 0;
    for (const q of activePackSession.pack.questions) {
      if (activePackSession.answers[q.questionId]) {
        answered += 1;
      }
      if (activePackSession.flagged[q.questionId]) {
        flagged += 1;
      }
    }
    const total = activePackSession.pack.questions.length;
    return {
      total,
      answered,
      unanswered: total - answered,
      flagged,
    };
  }, [activePackSession]);

  const packScore = useMemo(() => {
    if (!activePackSession?.submitted) {
      return null;
    }
    let correct = 0;
    for (const q of activePackSession.pack.questions) {
      if (activePackSession.answers[q.questionId] === q.correctOption) {
        correct += 1;
      }
    }
    return {
      correct,
      total: activePackSession.pack.questions.length,
    };
  }, [activePackSession]);

  const handleRadioKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    options: readonly { readonly key: OptionKey }[],
    optIdx: number,
    onSelect: (key: OptionKey) => void,
  ) => {
    let nextIdx: number | null = null;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      nextIdx = (optIdx + 1) % options.length;
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      nextIdx = (optIdx - 1 + options.length) % options.length;
    }
    if (nextIdx !== null) {
      event.preventDefault();
      const targetKey = options[nextIdx]!.key;
      onSelect(targetKey);
      optionRefs.current.get(targetKey)?.focus();
    }
  };

  if (!user) {
    return (
      <EmptyState
        title="Sign in to launch CBT simulations"
        description="Server-timed UTME simulations, deterministic question sets, and automated mastery tracking require an authenticated session."
        action={<Button onClick={openAuthModal}>Sign in to practice</Button>}
      />
    );
  }

  // Offline Downloaded Pack Local Drill Mode
  if (activePackSession) {
    const q = activePackSession.pack.questions[currentIdx];
    const renderPackNavigatorGrid = (onSelectIdx?: () => void) => (
      <div className="space-y-3">
        <div className="grid grid-cols-5 gap-2">
          {activePackSession.pack.questions.map((item, idx) => {
            const isCurrent = idx === currentIdx;
            const isAnswered = Boolean(activePackSession.answers[item.questionId]);
            const isFlagged = Boolean(activePackSession.flagged[item.questionId]);
            const statusText = [
              `Question ${idx + 1}`,
              isCurrent ? 'current' : '',
              isAnswered ? 'answered' : 'unanswered',
              isFlagged ? 'flagged' : '',
            ]
              .filter(Boolean)
              .join(', ');
            return (
              <button
                key={item.questionId}
                type="button"
                aria-label={statusText}
                aria-current={isCurrent ? 'step' : undefined}
                onClick={() => {
                  setCurrentIdx(idx);
                  onSelectIdx?.();
                }}
                className={`relative flex h-10 items-center justify-center rounded-[var(--radius-control)] border font-mono text-xs font-medium tabular-nums transition-colors ${
                  isCurrent
                    ? 'border-accent bg-accent text-white'
                    : isFlagged
                      ? 'border-state-amber/60 bg-state-amber-tint text-state-amber'
                      : isAnswered
                        ? 'border-ink/40 bg-surface-subtle text-ink'
                        : 'border-rule bg-surface text-muted hover:bg-surface-subtle'
                }`}
              >
                {idx + 1}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-muted tabular-nums">
          {packStats.answered} answered · {packStats.unanswered} unanswered · {packStats.flagged}{' '}
          flagged
        </p>
      </div>
    );

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-rule pb-4">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
              {activePackSession.pack.subjectName} — Offline Pack Drill
            </h1>
            <p className="mt-1 text-xs text-muted">
              Pack {activePackSession.pack.packVersion} · {activePackSession.pack.questions.length}{' '}
              questions · Cached in IndexedDB
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              className="lg:hidden"
              onClick={() => setMobileNavDrawerOpen(true)}
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />Q{currentIdx + 1}/
              {activePackSession.pack.questions.length}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                if (activePackSession.submitted) {
                  setActivePackSession(null);
                } else {
                  setPackExitConfirmOpen(true);
                }
              }}
            >
              Back to CBT lobby
            </Button>
            {!activePackSession.submitted ? (
              <Button size="sm" onClick={() => setPackSubmitConfirmOpen(true)}>
                Check answers
              </Button>
            ) : null}
          </div>
        </div>

        {packScore ? (
          <InlineAlert
            tone="success"
            message={`Offline pack check complete: ${packScore.correct} of ${packScore.total} correct (${Math.round((packScore.correct / Math.max(1, packScore.total)) * 100)}%).`}
          />
        ) : null}

        {q ? (
          <div className="grid gap-6 lg:grid-cols-[1fr_248px]">
            <div className="rounded-[var(--radius-surface)] border border-rule bg-surface p-6 shadow-[var(--shadow-surface)] space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule pb-3 text-xs text-muted">
                <div>
                  <span className="font-mono font-semibold text-ink">
                    Question {currentIdx + 1} of {activePackSession.pack.questions.length}
                  </span>
                  <span className="mx-2" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-mono">{q.questionCode}</span>
                  <span className="mx-2" aria-hidden="true">
                    ·
                  </span>
                  <span className="capitalize">{q.difficulty}</span>
                </div>

                {!activePackSession.submitted ? (
                  <button
                    type="button"
                    aria-pressed={Boolean(activePackSession.flagged[q.questionId])}
                    onClick={() =>
                      setActivePackSession((prev) =>
                        prev
                          ? {
                              ...prev,
                              flagged: {
                                ...prev.flagged,
                                [q.questionId]: !prev.flagged[q.questionId],
                              },
                            }
                          : null,
                      )
                    }
                    className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-[var(--radius-control)] border px-2.5 py-1 text-xs font-medium transition-colors ${
                      activePackSession.flagged[q.questionId]
                        ? 'border-state-amber/50 bg-state-amber-tint text-state-amber'
                        : 'border-transparent text-muted hover:bg-surface-subtle hover:text-ink'
                    }`}
                  >
                    <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                    {activePackSession.flagged[q.questionId] ? 'Flagged' : 'Flag question'}
                  </button>
                ) : null}
              </div>

              <ContentBlockRenderer blocks={q.stemBlocks} />

              <div role="radiogroup" aria-label="Answer choices" className="space-y-2.5">
                {q.options.map((opt, optIdx) => {
                  const chosen = activePackSession.answers[q.questionId] === opt.key;
                  const isAnswer = activePackSession.submitted && opt.key === q.correctOption;
                  const isWrongChosen =
                    activePackSession.submitted && chosen && opt.key !== q.correctOption;
                  return (
                    <button
                      key={opt.key}
                      ref={(el) => {
                        if (el) {
                          optionRefs.current.set(opt.key, el);
                        } else {
                          optionRefs.current.delete(opt.key);
                        }
                      }}
                      type="button"
                      role="radio"
                      aria-checked={chosen}
                      disabled={activePackSession.submitted}
                      onClick={() =>
                        setActivePackSession((prev) =>
                          prev
                            ? { ...prev, answers: { ...prev.answers, [q.questionId]: opt.key } }
                            : null,
                        )
                      }
                      onKeyDown={(e) => {
                        if (activePackSession.submitted) {
                          return;
                        }
                        handleRadioKeyDown(e, q.options, optIdx, (key) =>
                          setActivePackSession((prev) =>
                            prev
                              ? { ...prev, answers: { ...prev.answers, [q.questionId]: key } }
                              : null,
                          ),
                        );
                      }}
                      className={`flex w-full items-start justify-between gap-3 rounded-[var(--radius-control)] border px-4 py-3 text-left text-sm transition-colors ${
                        isAnswer
                          ? 'border-accent bg-accent-tint/70'
                          : isWrongChosen
                            ? 'border-state-danger/50 bg-state-danger-tint'
                            : chosen
                              ? 'border-accent bg-accent-tint/45 font-medium'
                              : 'border-rule bg-surface hover:bg-surface-subtle/60'
                      }`}
                    >
                      <span className="flex min-w-0 flex-1 items-start gap-3">
                        <span className="font-mono font-semibold text-ink">{opt.key}.</span>
                        <span className="min-w-0 flex-1">
                          <ContentBlockRenderer blocks={opt.blocks} inline />
                        </span>
                      </span>
                      {isAnswer ? (
                        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-accent">
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          Correct
                        </span>
                      ) : isWrongChosen ? (
                        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-state-danger">
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          Incorrect
                        </span>
                      ) : chosen ? (
                        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-accent">
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          Selected
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              {activePackSession.submitted && q.explanationBlocks.length > 0 ? (
                <div className="rounded-[var(--radius-control)] border border-rule bg-surface-subtle p-4 space-y-2">
                  <p className="text-xs font-semibold text-ink">
                    Explanation · Correct Option {q.correctOption}
                  </p>
                  <ContentBlockRenderer blocks={q.explanationBlocks} />
                </div>
              ) : null}

              <div className="flex items-center justify-between pt-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={currentIdx === 0}
                  onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={currentIdx >= activePackSession.pack.questions.length - 1}
                  onClick={() =>
                    setCurrentIdx((i) =>
                      Math.min(activePackSession.pack.questions.length - 1, i + 1),
                    )
                  }
                >
                  Next
                </Button>
              </div>
            </div>

            <aside
              aria-label="Offline question navigator"
              className="hidden self-start rounded-[var(--radius-surface)] border border-rule bg-surface p-4 shadow-[var(--shadow-surface)] space-y-4 lg:block"
            >
              <p className="text-xs font-semibold text-ink-secondary">Question Navigator</p>
              {renderPackNavigatorGrid()}
            </aside>
          </div>
        ) : (
          <EmptyState
            title="Offline pack has no questions"
            description="Download another subject pack or return to the CBT lobby."
            action={
              <Button variant="secondary" onClick={() => setActivePackSession(null)}>
                Back to CBT lobby
              </Button>
            }
          />
        )}

        <Drawer
          open={mobileNavDrawerOpen}
          title="Question Navigator"
          side="right"
          onClose={() => setMobileNavDrawerOpen(false)}
        >
          <div className="p-4">{renderPackNavigatorGrid(() => setMobileNavDrawerOpen(false))}</div>
        </Drawer>

        <ConfirmDialog
          open={packSubmitConfirmOpen}
          title="Check offline pack answers?"
          description="Reveals official answers and explanations for this local drill."
          confirmLabel="Reveal answers"
          cancelLabel="Continue practice"
          onConfirm={() => {
            setPackSubmitConfirmOpen(false);
            setActivePackSession((prev) => (prev ? { ...prev, submitted: true } : null));
          }}
          onClose={() => setPackSubmitConfirmOpen(false)}
        >
          <div className="grid grid-cols-3 gap-3 rounded-[var(--radius-control)] border border-rule bg-surface-subtle p-3 text-center text-xs">
            <div>
              <p className="text-muted">Answered</p>
              <p className="mt-1 font-mono text-base font-semibold text-ink tabular-nums">
                {packStats.answered}
              </p>
            </div>
            <div>
              <p className="text-muted">Unanswered</p>
              <p className="mt-1 font-mono text-base font-semibold text-state-amber tabular-nums">
                {packStats.unanswered}
              </p>
            </div>
            <div>
              <p className="text-muted">Flagged</p>
              <p className="mt-1 font-mono text-base font-semibold text-ink tabular-nums">
                {packStats.flagged}
              </p>
            </div>
          </div>
        </ConfirmDialog>

        <ConfirmDialog
          open={packExitConfirmOpen}
          title="Exit offline drill?"
          description="Local selections from this offline pack drill are kept in memory only and will be cleared when returning to the lobby."
          confirmLabel="Exit drill"
          confirmVariant="danger"
          onConfirm={() => {
            setPackExitConfirmOpen(false);
            setActivePackSession(null);
          }}
          onClose={() => setPackExitConfirmOpen(false)}
        />
      </div>
    );
  }

  // Active Server-Timed CBT Session View
  if (activeDetail && activeQuestion) {
    const isGraded = activeDetail.session.status === 'GRADED';
    const currentAnswer = localAnswers[activeQuestion.questionId] ?? {
      selectedOption: null,
      isFlagged: false,
    };

    const renderSessionNavigator = (onPick?: () => void) => (
      <div className="space-y-4">
        <div className="grid grid-cols-5 gap-2">
          {activeDetail.items.map((item, idx) => {
            const ans = localAnswers[item.questionId];
            const isCurrent = idx === currentIdx;
            const isAnswered = Boolean(ans?.selectedOption);
            const isFlagged = Boolean(ans?.isFlagged);
            const ariaDesc = [
              `Question ${item.position}`,
              isCurrent ? 'current' : '',
              isAnswered ? `answered ${ans?.selectedOption}` : 'unanswered',
              isFlagged ? 'flagged for review' : '',
            ]
              .filter(Boolean)
              .join(', ');

            return (
              <button
                key={item.questionId}
                type="button"
                aria-label={ariaDesc}
                aria-current={isCurrent ? 'step' : undefined}
                onClick={() => {
                  setCurrentIdx(idx);
                  questionEnterTsRef.current = Date.now();
                  onPick?.();
                }}
                className={`relative flex h-10 items-center justify-center rounded-[var(--radius-control)] border font-mono text-xs font-medium tabular-nums transition-colors ${
                  isCurrent
                    ? 'border-accent bg-accent text-white'
                    : isFlagged
                      ? 'border-state-amber/60 bg-state-amber-tint text-state-amber'
                      : isAnswered
                        ? 'border-ink/40 bg-surface-subtle text-ink'
                        : 'border-rule bg-surface text-muted hover:bg-surface-subtle'
                }`}
              >
                <span>{item.position}</span>
                {isFlagged && !isCurrent ? (
                  <Flag
                    className="absolute top-0.5 right-0.5 h-2.5 w-2.5 text-state-amber"
                    aria-hidden="true"
                  />
                ) : null}
              </button>
            );
          })}
        </div>

        <dl className="space-y-1 border-t border-rule pt-3 text-xs text-ink-secondary tabular-nums">
          <div className="flex items-center justify-between">
            <dt>Answered</dt>
            <dd className="font-mono font-semibold text-ink">
              {sessionStats.answered} / {sessionStats.total}
            </dd>
          </div>
          <div className="flex items-center justify-between">
            <dt>Unanswered</dt>
            <dd className="font-mono font-semibold text-ink">{sessionStats.unanswered}</dd>
          </div>
          <div className="flex items-center justify-between">
            <dt>Flagged for review</dt>
            <dd className="font-mono font-semibold text-state-amber">{sessionStats.flagged}</dd>
          </div>
        </dl>
      </div>
    );

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-rule pb-4">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
              {activeDetail.config.title}
            </h1>
            <p className="mt-1 text-xs text-muted">
              Seed <span className="font-mono">{activeDetail.session.selectionSeed}</span> · State{' '}
              <span className="font-mono font-medium text-ink">{activeDetail.session.status}</span>
              {savingMsg ? (
                <span aria-live="polite" className="ml-1">
                  · {savingMsg}
                </span>
              ) : null}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <ExamTimer
              key={`${activeDetail.session.id}-${activeDetail.session.status}-${activeDetail.session.expiresAt ?? ''}`}
              expiresAt={activeDetail.session.expiresAt}
              initialRemainingSeconds={activeDetail.remainingSeconds}
              serverDeadlineMs={serverDeadlineMs}
              isGraded={isGraded}
              onExpire={() => void handleSubmitExam(true)}
            />
            <Button
              variant="secondary"
              size="sm"
              className="lg:hidden"
              onClick={() => setMobileNavDrawerOpen(true)}
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />Q{activeQuestion.position}/
              {activeDetail.items.length}
            </Button>
            {!isGraded ? (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setLeaveConfirmOpen(true)}
                  disabled={submitting}
                >
                  Back to lobby
                </Button>
                <Button size="sm" onClick={() => setSubmitConfirmOpen(true)} disabled={submitting}>
                  Submit exam
                </Button>
              </>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setActiveDetail(null);
                  void loadLobby();
                }}
              >
                Exit review
              </Button>
            )}
          </div>
        </div>

        {errorMsg ? (
          <InlineAlert
            tone="error"
            message={errorMsg}
            action={
              expiredSubmitFailed ? (
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={submitting}
                    onClick={() => void handleSubmitExam(true)}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Retry submit
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void queueOfflineSubmission(activeDetail.session)}
                  >
                    Queue offline
                  </Button>
                </div>
              ) : undefined
            }
          />
        ) : null}

        {isGraded ? (
          <div className="grid gap-4 rounded-[var(--radius-surface)] border border-rule bg-surface p-5 shadow-[var(--shadow-surface)] sm:grid-cols-4">
            <div>
              <p className="text-xs text-muted">Server-Authoritative Score</p>
              <p className="mt-1 font-mono text-2xl font-bold text-ink tabular-nums">
                {activeDetail.session.scorePercent?.toFixed(1)}%
              </p>
            </div>
            <div>
              <p className="text-xs text-muted">Correct Answers</p>
              <p className="mt-1 font-mono text-2xl font-bold text-accent tabular-nums">
                {activeDetail.session.correctCount} / {activeDetail.session.totalQuestions}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted">Subject UTME Scale (/100)</p>
              <p className="mt-1 font-mono text-2xl font-bold text-ink tabular-nums">
                {activeDetail.session.utmeScaledScore} / 100
              </p>
            </div>
            <div>
              <p className="text-xs text-muted">Mastery Pipeline</p>
              <p className="mt-1 text-sm font-medium text-accent">Updated from graded submission</p>
            </div>
          </div>
        ) : null}

        <div className="grid gap-6 lg:grid-cols-[1fr_248px]">
          <div className="rounded-[var(--radius-surface)] border border-rule bg-surface p-6 shadow-[var(--shadow-surface)] space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule pb-3 text-xs text-muted">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono font-semibold text-ink">
                  Q{activeQuestion.position} / {activeDetail.items.length}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{activeQuestion.questionCode}</span>
                {activeQuestion.topicTitle ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{activeQuestion.topicTitle}</span>
                  </>
                ) : null}
              </div>
              {!isGraded ? (
                <div className="flex items-center gap-2">
                  {currentAnswer.selectedOption !== null ? (
                    <button
                      type="button"
                      onClick={() =>
                        void handleSelectOption(
                          activeQuestion.questionId,
                          null,
                          currentAnswer.isFlagged,
                        )
                      }
                      className="min-h-[34px] rounded-[var(--radius-control)] px-2.5 py-1 text-xs font-medium text-muted hover:bg-surface-subtle hover:text-ink"
                    >
                      Clear choice
                    </button>
                  ) : null}
                  <button
                    type="button"
                    aria-pressed={currentAnswer.isFlagged}
                    onClick={() =>
                      void handleSelectOption(
                        activeQuestion.questionId,
                        currentAnswer.selectedOption,
                        !currentAnswer.isFlagged,
                      )
                    }
                    className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-[var(--radius-control)] border px-2.5 py-1 text-xs font-medium transition-colors ${
                      currentAnswer.isFlagged
                        ? 'border-state-amber/50 bg-state-amber-tint text-state-amber'
                        : 'border-transparent text-muted hover:bg-surface-subtle hover:text-ink'
                    }`}
                  >
                    <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                    {currentAnswer.isFlagged ? 'Flagged' : 'Flag question'}
                  </button>
                </div>
              ) : null}
            </div>

            <ContentBlockRenderer blocks={activeQuestion.stemBlocks} />

            <div role="radiogroup" aria-label="Answer choices" className="space-y-2.5">
              {activeQuestion.options.map((opt, optIdx) => {
                const isSelected = currentAnswer.selectedOption === opt.key;
                const isCorrectOpt = isGraded && activeQuestion.correctOption === opt.key;
                const isWrongSelected =
                  isGraded && isSelected && activeQuestion.correctOption !== opt.key;

                return (
                  <button
                    key={opt.key}
                    ref={(el) => {
                      if (el) {
                        optionRefs.current.set(opt.key, el);
                      } else {
                        optionRefs.current.delete(opt.key);
                      }
                    }}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    disabled={isGraded}
                    onClick={() =>
                      void handleSelectOption(
                        activeQuestion.questionId,
                        opt.key,
                        currentAnswer.isFlagged,
                      )
                    }
                    onKeyDown={(e) => {
                      if (isGraded) {
                        return;
                      }
                      handleRadioKeyDown(
                        e,
                        activeQuestion.options,
                        optIdx,
                        (key) =>
                          void handleSelectOption(
                            activeQuestion.questionId,
                            key,
                            currentAnswer.isFlagged,
                          ),
                      );
                    }}
                    className={`flex w-full items-start justify-between gap-3 rounded-[var(--radius-control)] border px-4 py-3 text-left text-sm transition-colors ${
                      isCorrectOpt
                        ? 'border-accent bg-accent-tint/70'
                        : isWrongSelected
                          ? 'border-state-danger/55 bg-state-danger-tint'
                          : isSelected
                            ? 'border-accent bg-accent-tint/45 font-medium'
                            : 'border-rule bg-surface hover:bg-surface-subtle/60'
                    }`}
                  >
                    <span className="flex min-w-0 flex-1 items-start gap-3">
                      <span className="font-mono font-semibold text-ink">{opt.key}.</span>
                      <span className="min-w-0 flex-1">
                        <ContentBlockRenderer blocks={opt.blocks} inline />
                      </span>
                    </span>
                    {isCorrectOpt ? (
                      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-accent">
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        Correct
                      </span>
                    ) : isWrongSelected ? (
                      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-state-danger">
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        Your choice
                      </span>
                    ) : isSelected ? (
                      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-accent">
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        Selected
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            {isGraded &&
            activeQuestion.explanationBlocks &&
            activeQuestion.explanationBlocks.length > 0 ? (
              <div className="rounded-[var(--radius-control)] border border-rule bg-surface-subtle p-4 space-y-2">
                <p className="text-xs font-semibold text-ink">
                  Official Solution · Correct Option {activeQuestion.correctOption}
                </p>
                <ContentBlockRenderer blocks={activeQuestion.explanationBlocks} />
              </div>
            ) : null}

            <div className="flex items-center justify-between pt-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={currentIdx === 0}
                onClick={() => {
                  setCurrentIdx((i) => Math.max(0, i - 1));
                  questionEnterTsRef.current = Date.now();
                }}
              >
                Previous
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={currentIdx >= activeDetail.items.length - 1}
                onClick={() => {
                  setCurrentIdx((i) => Math.min(activeDetail.items.length - 1, i + 1));
                  questionEnterTsRef.current = Date.now();
                }}
              >
                Next question
              </Button>
            </div>
          </div>

          {/* Desktop Question Navigator Grid */}
          <aside
            aria-label="Question navigator"
            className="hidden self-start rounded-[var(--radius-surface)] border border-rule bg-surface p-4 shadow-[var(--shadow-surface)] space-y-4 lg:block"
          >
            <p className="text-xs font-semibold text-ink-secondary">Question Navigator</p>
            {renderSessionNavigator()}
          </aside>
        </div>

        {/* Mobile Question Navigator Drawer */}
        <Drawer
          open={mobileNavDrawerOpen}
          title="Question Navigator"
          side="right"
          onClose={() => setMobileNavDrawerOpen(false)}
        >
          <div className="p-4">{renderSessionNavigator(() => setMobileNavDrawerOpen(false))}</div>
        </Drawer>

        {/* Submit Exam Confirmation Dialog */}
        <ConfirmDialog
          open={submitConfirmOpen}
          title="Submit CBT exam for grading?"
          description="Once submitted, your answers are locked and graded by the server."
          confirmLabel="Confirm & submit"
          cancelLabel="Return to exam"
          loading={submitting}
          onConfirm={() => void handleSubmitExam(false)}
          onClose={() => setSubmitConfirmOpen(false)}
        >
          <div className="grid grid-cols-3 gap-3 rounded-[var(--radius-control)] border border-rule bg-surface-subtle p-3 text-center text-xs">
            <div>
              <p className="text-muted">Answered</p>
              <p className="mt-1 font-mono text-base font-semibold text-accent tabular-nums">
                {sessionStats.answered}
              </p>
            </div>
            <div>
              <p className="text-muted">Unanswered</p>
              <p
                className={`mt-1 font-mono text-base font-semibold tabular-nums ${
                  sessionStats.unanswered > 0 ? 'text-state-amber' : 'text-ink'
                }`}
              >
                {sessionStats.unanswered}
              </p>
            </div>
            <div>
              <p className="text-muted">Flagged</p>
              <p
                className={`mt-1 font-mono text-base font-semibold tabular-nums ${
                  sessionStats.flagged > 0 ? 'text-state-amber' : 'text-ink'
                }`}
              >
                {sessionStats.flagged}
              </p>
            </div>
          </div>
        </ConfirmDialog>

        {/* Return to Lobby Confirmation Dialog */}
        <ConfirmDialog
          open={leaveConfirmOpen}
          title="Return to CBT lobby?"
          description="Your autosaved answers remain saved, and you can resume this session from Recent CBT Sessions while the server timer is still active."
          confirmLabel="Leave to lobby"
          cancelLabel="Stay in exam"
          onConfirm={() => {
            setLeaveConfirmOpen(false);
            setActiveDetail(null);
            void loadLobby();
          }}
          onClose={() => setLeaveConfirmOpen(false)}
        />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
            Practice &amp; CBT Engine
          </h1>
          <p className="mt-1 text-sm text-muted">
            Deterministic seeded UTME papers, server-authoritative timers, and idempotent autosave.
          </p>
        </div>
        <div className="w-full sm:w-56">
          <Select
            aria-label="Filter exam configs by subject"
            value={selectedSubjectId}
            onChange={(e) => setManualSubjectId(e.target.value)}
          >
            <option value="">All subjects</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} — {s.name}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {errorMsg ? (
        <InlineAlert
          tone="error"
          message={errorMsg}
          action={
            <Button variant="secondary" size="sm" onClick={() => void loadLobby()}>
              Retry
            </Button>
          }
        />
      ) : null}

      {loading && configs.length === 0 ? (
        <SkeletonRows rows={4} columns={4} label="Loading CBT simulations..." />
      ) : configs.length === 0 ? (
        <EmptyState
          title="No CBT simulations match this subject filter"
          description="Select All subjects to view all active UTME practice papers, or practice using a downloaded offline pack below."
          action={
            selectedSubjectId ? (
              <Button variant="secondary" onClick={() => setManualSubjectId('')}>
                Show all subjects
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {configs.map((cfg) => (
            <div
              key={cfg.id}
              className="flex flex-col justify-between rounded-[var(--radius-surface)] border border-rule bg-surface p-5 shadow-[var(--shadow-surface)] space-y-4"
            >
              <div>
                <p className="font-mono text-xs font-medium text-accent">{cfg.subjectCode}</p>
                <h2 className="mt-1 text-base font-semibold text-ink">{cfg.title}</h2>
                <p className="mt-1.5 text-xs text-muted tabular-nums">
                  {Math.round(cfg.durationSeconds / 60)} min · Up to {cfg.questionCount} questions ·
                  Pass {cfg.passMarkPercent}%
                </p>
              </div>
              <Button size="sm" onClick={() => void handleStartExam(cfg.id)} disabled={loading}>
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                Start simulation
              </Button>
            </div>
          ))}
        </div>
      )}

      {offlinePacks.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-ink">Downloaded Offline Packs</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {offlinePacks.map((pack) => (
              <div
                key={pack.subjectId}
                className="flex items-center justify-between gap-4 rounded-[var(--radius-surface)] border border-rule bg-surface p-4 shadow-[var(--shadow-surface)]"
              >
                <div>
                  <p className="text-sm font-semibold text-ink">
                    {pack.subjectCode} — {pack.subjectName}
                  </p>
                  <p className="text-xs text-muted tabular-nums">
                    {pack.questions.length} questions · Pack {pack.packVersion}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setCurrentIdx(0);
                    setActivePackSession({
                      pack,
                      answers: {},
                      flagged: {},
                      submitted: false,
                    });
                  }}
                >
                  <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                  Practice offline
                </Button>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {sessions.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-ink">Recent CBT Sessions</h2>
          <div className="overflow-x-auto rounded-[var(--radius-surface)] border border-rule bg-surface shadow-[var(--shadow-surface)]">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-rule bg-surface-subtle text-xs text-ink-secondary">
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Started
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    State
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Answered
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Score
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-medium text-right">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {sessions.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-3 text-xs text-ink-secondary tabular-nums">
                      {new Date(s.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs font-medium text-ink">{s.status}</td>
                    <td className="px-4 py-3 font-mono text-xs text-ink tabular-nums">
                      {s.answeredCount}/{s.totalQuestions}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-ink tabular-nums">
                      {s.scorePercent !== null ? `${s.scorePercent.toFixed(1)}%` : '—'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleResumeSession(s.id)}
                      >
                        {s.status === 'GRADED' ? (
                          <>
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Review
                          </>
                        ) : (
                          'Resume'
                        )}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
