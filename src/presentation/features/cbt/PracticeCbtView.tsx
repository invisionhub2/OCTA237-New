import { CheckCircle2, Clock, Flag, Play, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

export default function PracticeCbtView() {
  const { workspaceGateway, offlineStorage, offlineSync } = useBrowserServices();
  const { user, openAuthModal } = useAuth();
  const [subjects, setSubjects] = useState<readonly SubjectWithVersionSummary[]>([]);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');
  const [configs, setConfigs] = useState<readonly ExamConfig[]>([]);
  const [sessions, setSessions] = useState<readonly ExamSession[]>([]);
  const [offlinePacks, setOfflinePacks] = useState<readonly OfflineExamPack[]>([]);
  const [activeDetail, setActiveDetail] = useState<ExamSessionDetail | null>(null);
  const [activePackSession, setActivePackSession] = useState<{
    pack: OfflineExamPack;
    answers: Record<string, OptionKey>;
    submitted: boolean;
  } | null>(null);

  const [currentIdx, setCurrentIdx] = useState(0);
  const [localAnswers, setLocalAnswers] = useState<
    Record<string, { selectedOption: OptionKey | null; isFlagged: boolean }>
  >({});
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [loading, setLoading] = useState(false);
  const [savingMsg, setSavingMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const questionEnterTsRef = useRef<number>(0);

  const loadLobby = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const packs = await offlineStorage.listExamPacks();
      setOfflinePacks(packs);
      const subjectPage = await workspaceGateway.listSubjects({ limit: 50 });
      setSubjects(subjectPage.items);
      if (user) {
        const [cfgs, hist] = await Promise.all([
          workspaceGateway.listCbtConfigs(selectedSubjectId || undefined),
          workspaceGateway.listCbtSessions(),
        ]);
        setConfigs(cfgs);
        setSessions(hist);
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
  }, [offlineStorage, selectedSubjectId, user, workspaceGateway]);

  useEffect(() => {
    let active = true;
    void Promise.all([offlineStorage.listExamPacks(), workspaceGateway.listSubjects({ limit: 50 })])
      .then(async ([packs, subjectPage]) => {
        if (!active) {
          return;
        }
        setOfflinePacks(packs);
        setSubjects(subjectPage.items);
        if (user) {
          const [cfgs, hist] = await Promise.all([
            workspaceGateway.listCbtConfigs(selectedSubjectId || undefined),
            workspaceGateway.listCbtSessions(),
          ]);
          if (active) {
            setConfigs(cfgs);
            setSessions(hist);
          }
        }
      })
      .catch((err) => {
        if (active) {
          setErrorMsg(
            err instanceof ClientGatewayError
              ? err.message
              : 'Loaded offline packs only — sign in or reconnect to start server-timed CBT mocks.',
          );
        }
      });
    return () => {
      active = false;
    };
  }, [offlineStorage, selectedSubjectId, user, workspaceGateway]);

  useEffect(() => {
    if (activeDetail?.session.status === 'IN_PROGRESS') {
      questionEnterTsRef.current = Date.now();
    }
  }, [activeDetail?.session.id, activeDetail?.session.status, currentIdx]);

  // Server-synchronized countdown tick while exam session is active
  useEffect(() => {
    if (!activeDetail || activeDetail.session.status !== 'IN_PROGRESS') {
      return;
    }
    const expiresMs = activeDetail.session.expiresAt
      ? new Date(activeDetail.session.expiresAt).getTime()
      : Date.now() + activeDetail.remainingSeconds * 1000;

    const timer = window.setInterval(() => {
      const left = Math.max(0, Math.floor((expiresMs - Date.now()) / 1000));
      setRemainingSeconds(left);
      if (left === 0 && navigator.onLine) {
        window.clearInterval(timer);
        void workspaceGateway
          .submitCbtSession(activeDetail.session.id)
          .then((graded) => {
            setActiveDetail(graded);
            void loadLobby();
          })
          .catch(() => {
            // Auto-submit handled gracefully
          });
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [activeDetail, loadLobby, workspaceGateway]);

  const handleStartExam = async (configId: string) => {
    if (!user) {
      openAuthModal();
      return;
    }
    setErrorMsg(null);
    setLoading(true);
    try {
      const detail = await workspaceGateway.startCbtSession({ configId, clientMode: 'online' });
      setActiveDetail(detail);
      setActivePackSession(null);
      setCurrentIdx(0);
      setRemainingSeconds(detail.remainingSeconds);
      const map: Record<string, { selectedOption: OptionKey | null; isFlagged: boolean }> = {};
      for (const a of detail.answers) {
        map[a.questionId] = { selectedOption: a.selectedOption, isFlagged: a.isFlagged };
      }
      setLocalAnswers(map);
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
      const detail = await workspaceGateway.getCbtSession(sessionId);
      setActiveDetail(detail);
      setActivePackSession(null);
      setCurrentIdx(0);
      setRemainingSeconds(detail.remainingSeconds);
      const map: Record<string, { selectedOption: OptionKey | null; isFlagged: boolean }> = {};
      for (const a of detail.answers) {
        map[a.questionId] = { selectedOption: a.selectedOption, isFlagged: a.isFlagged };
      }
      setLocalAnswers(map);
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
      const res = await workspaceGateway.saveCbtAnswer(activeDetail.session.id, {
        questionId,
        selectedOption,
        isFlagged,
        timeSpentSeconds: elapsed,
        idempotencyKey,
      });
      setRemainingSeconds(res.remainingSeconds);
      setSavingMsg(`Saved (${res.answeredCount}/${activeDetail.items.length})`);
    } catch (err) {
      if (err instanceof ClientGatewayError) {
        setErrorMsg(err.message);
        const refreshed = await workspaceGateway.getCbtSession(activeDetail.session.id);
        setActiveDetail(refreshed);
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
        setSavingMsg('Network interrupted — queued in outbox');
      }
    }
  };

  const handleSubmitExam = async () => {
    if (!activeDetail) {
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      if (!navigator.onLine) {
        await offlineSync.enqueueOperation({
          operationId: crypto.randomUUID(),
          operationType: 'CBT_SESSION_SUBMIT',
          entityId: activeDetail.session.id,
          baseVersion: activeDetail.session.lockVersion,
          clientTimestamp: new Date().toISOString(),
          payload: { sessionId: activeDetail.session.id },
        });
        setSavingMsg('Submission queued in offline outbox — will grade upon reconnect.');
        return;
      }
      const graded = await workspaceGateway.submitCbtSession(activeDetail.session.id);
      setActiveDetail(graded);
      setSavingMsg(null);
      void loadLobby();
    } catch (err) {
      setErrorMsg(err instanceof ClientGatewayError ? err.message : 'Failed to submit exam.');
    } finally {
      setLoading(false);
    }
  };

  const activeQuestion = activeDetail?.items[currentIdx] ?? null;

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
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => setActivePackSession(null)}>
              Back to CBT lobby
            </Button>
            {!activePackSession.submitted ? (
              <Button
                size="sm"
                onClick={() =>
                  setActivePackSession((prev) => (prev ? { ...prev, submitted: true } : null))
                }
              >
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
          <div className="rounded-[var(--radius-surface)] border border-rule bg-surface p-6 space-y-5">
            <div className="flex items-center justify-between text-xs text-muted">
              <span className="font-mono font-medium text-ink">
                Question {currentIdx + 1} of {activePackSession.pack.questions.length} ·{' '}
                {q.questionCode}
              </span>
              <span className="capitalize">{q.difficulty}</span>
            </div>
            <ContentBlockRenderer blocks={q.stemBlocks} />
            <div className="space-y-2.5">
              {q.options.map((opt) => {
                const chosen = activePackSession.answers[q.questionId] === opt.key;
                const isAnswer = activePackSession.submitted && opt.key === q.correctOption;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    disabled={activePackSession.submitted}
                    onClick={() =>
                      setActivePackSession((prev) =>
                        prev
                          ? { ...prev, answers: { ...prev.answers, [q.questionId]: opt.key } }
                          : null,
                      )
                    }
                    className={`flex w-full items-start gap-3 rounded-[var(--radius-control)] border px-4 py-3 text-left text-sm transition-colors ${
                      isAnswer
                        ? 'border-accent bg-accent-tint/60'
                        : chosen
                          ? 'border-ink bg-surface-subtle font-medium'
                          : 'border-rule bg-surface hover:bg-surface-subtle/60'
                    }`}
                  >
                    <span className="font-mono font-semibold text-ink">{opt.key}.</span>
                    <div className="min-w-0 flex-1">
                      <ContentBlockRenderer blocks={opt.blocks} inline />
                    </div>
                  </button>
                );
              })}
            </div>
            {activePackSession.submitted && q.explanationBlocks.length > 0 ? (
              <div className="rounded-[var(--radius-control)] border border-rule bg-surface-subtle p-4 space-y-2">
                <p className="text-xs font-semibold text-ink">Explanation</p>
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
                  setCurrentIdx((i) => Math.min(activePackSession.pack.questions.length - 1, i + 1))
                }
              >
                Next
              </Button>
            </div>
          </div>
        ) : null}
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
              {savingMsg ? ` · ${savingMsg}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div
              className={`flex items-center gap-2 rounded-[var(--radius-control)] border px-3 py-1.5 font-mono text-sm font-semibold tabular-nums ${
                remainingSeconds <= 120 && !isGraded
                  ? 'border-state-danger/40 bg-state-danger-tint text-state-danger'
                  : 'border-rule bg-surface text-ink'
              }`}
            >
              <Clock className="h-4 w-4" aria-hidden="true" />
              <span>{isGraded ? 'GRADED' : formatTimer(remainingSeconds)}</span>
            </div>
            {!isGraded ? (
              <Button size="sm" onClick={() => void handleSubmitExam()} disabled={loading}>
                Submit exam
              </Button>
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

        {errorMsg ? <InlineAlert tone="error" message={errorMsg} /> : null}

        {isGraded ? (
          <div className="grid gap-4 rounded-[var(--radius-surface)] border border-rule bg-surface p-5 sm:grid-cols-4">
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
              <p className="text-xs text-muted">UTME Scaled (100)</p>
              <p className="mt-1 font-mono text-2xl font-bold text-ink tabular-nums">
                {activeDetail.session.utmeScaledScore}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted">Mastery Pipeline</p>
              <p className="mt-1 text-sm font-medium text-accent">
                Updated via cbt.exam_graded event
              </p>
            </div>
          </div>
        ) : null}

        <div className="grid gap-6 lg:grid-cols-[1fr_240px]">
          <div className="rounded-[var(--radius-surface)] border border-rule bg-surface p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule pb-3 text-xs text-muted">
              <div className="flex items-center gap-2">
                <span className="font-mono font-semibold text-ink">
                  Q{activeQuestion.position} / {activeDetail.items.length}
                </span>
                <span>·</span>
                <span className="font-mono">{activeQuestion.questionCode}</span>
                {activeQuestion.topicTitle ? (
                  <>
                    <span>·</span>
                    <span>{activeQuestion.topicTitle}</span>
                  </>
                ) : null}
              </div>
              {!isGraded ? (
                <button
                  type="button"
                  onClick={() =>
                    void handleSelectOption(
                      activeQuestion.questionId,
                      currentAnswer.selectedOption,
                      !currentAnswer.isFlagged,
                    )
                  }
                  className={`inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs font-medium transition-colors ${
                    currentAnswer.isFlagged
                      ? 'bg-state-amber-tint text-state-amber'
                      : 'text-muted hover:bg-surface-subtle hover:text-ink'
                  }`}
                >
                  <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                  {currentAnswer.isFlagged ? 'Flagged' : 'Flag question'}
                </button>
              ) : null}
            </div>

            <ContentBlockRenderer blocks={activeQuestion.stemBlocks} />

            <div className="space-y-2.5">
              {activeQuestion.options.map((opt) => {
                const isSelected = currentAnswer.selectedOption === opt.key;
                const isCorrectOpt = isGraded && activeQuestion.correctOption === opt.key;
                const isWrongSelected =
                  isGraded && isSelected && activeQuestion.correctOption !== opt.key;

                return (
                  <button
                    key={opt.key}
                    type="button"
                    disabled={isGraded}
                    onClick={() =>
                      void handleSelectOption(
                        activeQuestion.questionId,
                        opt.key,
                        currentAnswer.isFlagged,
                      )
                    }
                    className={`flex w-full items-start gap-3 rounded-[var(--radius-control)] border px-4 py-3 text-left text-sm transition-colors ${
                      isCorrectOpt
                        ? 'border-accent bg-accent-tint/60'
                        : isWrongSelected
                          ? 'border-state-danger/50 bg-state-danger-tint'
                          : isSelected
                            ? 'border-ink bg-surface-subtle font-medium'
                            : 'border-rule bg-surface hover:bg-surface-subtle/60'
                    }`}
                  >
                    <span className="font-mono font-semibold text-ink">{opt.key}.</span>
                    <div className="min-w-0 flex-1">
                      <ContentBlockRenderer blocks={opt.blocks} inline />
                    </div>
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

          {/* Question Navigator Grid */}
          <aside className="rounded-[var(--radius-surface)] border border-rule bg-surface p-4 space-y-4 self-start">
            <p className="text-xs font-semibold text-ink-secondary">Question Navigator</p>
            <div className="grid grid-cols-5 gap-2">
              {activeDetail.items.map((item, idx) => {
                const ans = localAnswers[item.questionId];
                const isCurrent = idx === currentIdx;
                const isAnswered = Boolean(ans?.selectedOption);
                return (
                  <button
                    key={item.questionId}
                    type="button"
                    onClick={() => {
                      setCurrentIdx(idx);
                      questionEnterTsRef.current = Date.now();
                    }}
                    className={`flex h-9 items-center justify-center rounded-[var(--radius-control)] border font-mono text-xs font-medium tabular-nums transition-colors ${
                      isCurrent
                        ? 'border-accent bg-accent text-white'
                        : ans?.isFlagged
                          ? 'border-state-amber/50 bg-state-amber-tint text-state-amber'
                          : isAnswered
                            ? 'border-ink/30 bg-surface-subtle text-ink'
                            : 'border-rule bg-surface text-muted hover:bg-surface-subtle'
                    }`}
                  >
                    {item.position}
                  </button>
                );
              })}
            </div>
          </aside>
        </div>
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
        <div className="w-56">
          <Select
            aria-label="Filter exam configs by subject"
            value={selectedSubjectId}
            onChange={(e) => setSelectedSubjectId(e.target.value)}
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

      {errorMsg ? <InlineAlert tone="error" message={errorMsg} /> : null}

      {loading && configs.length === 0 ? (
        <SkeletonRows rows={4} columns={4} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {configs.map((cfg) => (
            <div
              key={cfg.id}
              className="flex flex-col justify-between rounded-[var(--radius-surface)] border border-rule bg-surface p-5 space-y-4"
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
                className="flex items-center justify-between gap-4 rounded-[var(--radius-surface)] border border-rule bg-surface p-4"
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
                    setActivePackSession({ pack, answers: {}, submitted: false });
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
          <div className="overflow-x-auto rounded-[var(--radius-surface)] border border-rule bg-surface">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-rule bg-surface-subtle text-xs text-ink-secondary">
                  <th className="px-4 py-2.5 font-medium">Started</th>
                  <th className="px-4 py-2.5 font-medium">State</th>
                  <th className="px-4 py-2.5 font-medium">Answered</th>
                  <th className="px-4 py-2.5 font-medium">Score</th>
                  <th className="px-4 py-2.5 font-medium text-right">Action</th>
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
