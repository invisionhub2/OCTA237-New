import {
  Calculator,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Delete,
  Lightbulb,
  RotateCcw,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { PublicAuthViewKind } from '../../routing/workspace-routes.ts';
import {
  CBT_DEMO_QUESTIONS,
  CBT_DEMO_SUBJECTS,
  type DemoOption,
  type DemoSubjectKey,
} from './landing-data.ts';
import { ThreeViewport, type ThreeSceneEnvironment } from './three/ThreeViewport.tsx';
import type { CbtStationController, CbtStationFeedbackState } from './three/universe-scenes.ts';

interface HeroCbtPreviewProps {
  readonly onNavigateAuth?: (authView: PublicAuthViewKind) => void;
}

const INITIAL_TIMER_SECONDS = 45 * 60;

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return [hrs, mins, secs].map((unit) => String(unit).padStart(2, '0')).join(':');
}

function evaluateSimpleExpression(expr: string): string {
  const sanitized = expr.replace(/[^0-9+\-*/().]/g, '');
  if (!sanitized) {
    return '0';
  }
  try {
    const tokens = sanitized.match(/(\d+(?:\.\d+)?|[+\-*/()])/g);
    if (!tokens || tokens.length === 0) {
      return 'Error';
    }
    let idx = 0;

    const parseExpression = (): number => {
      let left = parseTerm();
      while (idx < tokens.length && (tokens[idx] === '+' || tokens[idx] === '-')) {
        const op = tokens[idx]!;
        idx += 1;
        const right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    };

    const parseTerm = (): number => {
      let left = parseFactor();
      while (idx < tokens.length && (tokens[idx] === '*' || tokens[idx] === '/')) {
        const op = tokens[idx]!;
        idx += 1;
        const right = parseFactor();
        if (op === '/' && right === 0) {
          throw new Error('Division by zero');
        }
        left = op === '*' ? left * right : left / right;
      }
      return left;
    };

    const parseFactor = (): number => {
      const tok = tokens[idx];
      if (!tok) {
        throw new Error('Unexpected end');
      }
      if (tok === '(') {
        idx += 1;
        const val = parseExpression();
        if (tokens[idx] === ')') {
          idx += 1;
        }
        return val;
      }
      if (tok === '-') {
        idx += 1;
        return -parseFactor();
      }
      idx += 1;
      const num = Number(tok);
      if (!Number.isFinite(num)) {
        throw new Error('Invalid number');
      }
      return num;
    };

    const result = parseExpression();
    if (!Number.isFinite(result)) {
      return 'Error';
    }
    return Number.isInteger(result) ? String(result) : Number(result.toFixed(6)).toString();
  } catch {
    return 'Error';
  }
}

export function HeroCbtPreview({ onNavigateAuth }: HeroCbtPreviewProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Readonly<Record<string, DemoOption['key']>>>({});
  const [checkedQuestions, setCheckedQuestions] = useState<Readonly<Record<string, boolean>>>({});
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(INITIAL_TIMER_SECONDS);
  const [calcOpen, setCalcOpen] = useState(false);
  const [calcDisplay, setCalcDisplay] = useState('0');
  const calcPanelId = useId();
  const stationCtrlRef = useRef<CbtStationController | null>(null);

  const currentQuestion = CBT_DEMO_QUESTIONS[currentIndex]!;
  const totalQuestions = CBT_DEMO_QUESTIONS.length;
  const answeredCount = Object.keys(answers).length;
  const selectedForCurrent = answers[currentQuestion.id] ?? null;
  const isCurrentChecked = Boolean(checkedQuestions[currentQuestion.id]) || isSubmitted;
  const isCurrentCorrect = selectedForCurrent === currentQuestion.correctKey;

  const feedbackState: CbtStationFeedbackState = isCurrentChecked
    ? isCurrentCorrect
      ? 'correct'
      : 'review'
    : selectedForCurrent
      ? 'selected'
      : 'idle';

  useEffect(() => {
    stationCtrlRef.current?.setFeedbackState(feedbackState);
  }, [feedbackState]);

  useEffect(() => {
    if (isSubmitted) {
      return;
    }
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isSubmitted]);

  const mountStation = useCallback(
    async (container: HTMLElement, env: ThreeSceneEnvironment, onContextLost: () => void) => {
      const { mountCbtStationScene } = await import('./three/universe-scenes.ts');
      const ctrl = mountCbtStationScene({
        container,
        reducedMotion: env.reducedMotion,
        mobileSimplified: env.mobileSimplified,
        initialState: feedbackState,
        onContextLost,
      });
      stationCtrlRef.current = ctrl;
      return {
        setPaused: ctrl.setPaused,
        dispose: () => {
          stationCtrlRef.current = null;
          ctrl.dispose();
        },
      };
    },
    [],
  );

  const handleSelectOption = (key: DemoOption['key']) => {
    if (isSubmitted) {
      return;
    }
    setAnswers((prev) => ({
      ...prev,
      [currentQuestion.id]: key,
    }));
  };

  const handleCheckCurrentAnswer = () => {
    if (!selectedForCurrent) {
      return;
    }
    setCheckedQuestions((prev) => ({
      ...prev,
      [currentQuestion.id]: true,
    }));
  };

  const handleSubjectTab = (subject: DemoSubjectKey) => {
    const firstIdx = CBT_DEMO_QUESTIONS.findIndex((q) => q.subject === subject);
    if (firstIdx !== -1) {
      setCurrentIndex(firstIdx);
    }
  };

  const handleResetDemo = () => {
    setAnswers({});
    setCheckedQuestions({});
    setCurrentIndex(0);
    setIsSubmitted(false);
    setSecondsLeft(INITIAL_TIMER_SECONDS);
    setCalcOpen(false);
    setCalcDisplay('0');
  };

  const handleCalcPress = (value: string) => {
    if (value === 'C') {
      setCalcDisplay('0');
      return;
    }
    if (value === 'DEL') {
      setCalcDisplay((prev) => (prev.length <= 1 || prev === 'Error' ? '0' : prev.slice(0, -1)));
      return;
    }
    if (value === '=') {
      setCalcDisplay((prev) => evaluateSimpleExpression(prev));
      return;
    }
    setCalcDisplay((prev) => {
      if (prev === '0' && !['+', '-', '*', '/', '.'].includes(value)) {
        return value;
      }
      if (prev === 'Error') {
        return value;
      }
      if (prev.length >= 20) {
        return prev;
      }
      return `${prev}${value}`;
    });
  };

  const scoreCount = CBT_DEMO_QUESTIONS.reduce(
    (acc, q) => (answers[q.id] === q.correctKey ? acc + 1 : acc),
    0,
  );
  const incorrectCount = CBT_DEMO_QUESTIONS.reduce(
    (acc, q) => (answers[q.id] && answers[q.id] !== q.correctKey ? acc + 1 : acc),
    0,
  );
  const unansweredCount = totalQuestions - answeredCount;

  const stationFallback2D = (
    <div className="rounded-xl border border-white/15 bg-white/10 p-4 text-center text-white">
      <Sparkles className="mx-auto h-6 w-6 text-[var(--color-brand-cyan)]" aria-hidden="true" />
      <p className="mt-2 font-display text-sm font-bold text-white">
        {feedbackState === 'correct'
          ? 'Clarity Confirmed'
          : feedbackState === 'review'
            ? 'Review Explanation Step'
            : feedbackState === 'selected'
              ? 'Option Selected — Ready to Check'
              : 'Station Ready'}
      </p>
      <p className="mt-1 text-xs text-[#CBD5E1]">
        Every interaction connects practice selection to immediate explanation feedback.
      </p>
    </div>
  );

  return (
    <div
      aria-label="Interactive JAMB UTME CBT practice demonstration"
      className="glow-gradient-frame overflow-hidden rounded-2xl shadow-[var(--shadow-elevated)]"
    >
      <div className="overflow-hidden rounded-[15px] bg-surface text-ink">
        {/* Glossy Brand Gradient Simulator Header */}
        <div className="glow-dark-surface glow-grad-brand flex flex-wrap items-center justify-between gap-4 border-b border-white/15 px-5 py-4 text-white sm:px-6">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#A5F3FC]">
              Local Browser CBT Preview · No data saved to production
            </p>
            <h3 className="mt-0.5 text-base font-bold text-white sm:text-lg">
              JAMB UTME Sample CBT Station
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div
              aria-label="Preview countdown timer"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white tabular-nums"
            >
              <Clock className="h-3.5 w-3.5 text-[var(--color-brand-amber)]" aria-hidden="true" />
              <span>{formatClock(secondsLeft)}</span>
            </div>

            <button
              type="button"
              aria-expanded={calcOpen}
              aria-controls={calcPanelId}
              onClick={() => setCalcOpen((prev) => !prev)}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                calcOpen
                  ? 'border-[var(--color-brand-amber)] bg-[var(--color-brand-amber)] text-[var(--color-brand-navy)] font-bold'
                  : 'border-white/25 bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Calculator</span>
            </button>

            {!isSubmitted ? (
              <button
                type="button"
                onClick={() => setIsSubmitted(true)}
                className="glow-grad-achievement inline-flex min-h-[38px] items-center justify-center rounded-lg px-4 py-1.5 text-xs font-bold text-[var(--color-brand-navy)] whitespace-nowrap transition-all hover:brightness-105"
              >
                Submit practice
              </button>
            ) : (
              <button
                type="button"
                onClick={handleResetDemo}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-3.5 py-1.5 text-xs font-semibold text-white whitespace-nowrap hover:bg-white/20"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Restart preview</span>
              </button>
            )}
          </div>
        </div>

        {/* Clean Subject Tabs */}
        {!isSubmitted ? (
          <div
            role="tablist"
            aria-label="Sample CBT subjects"
            className="flex items-center gap-1.5 overflow-x-auto border-b border-rule bg-surface-subtle px-4 py-2.5 sm:px-6"
          >
            {CBT_DEMO_SUBJECTS.map((subject) => {
              const active = currentQuestion.subject === subject;
              return (
                <button
                  key={subject}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleSubjectTab(subject)}
                  className={`min-h-[36px] rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-accent text-white shadow-[var(--shadow-surface)]'
                      : 'text-ink-secondary hover:bg-white hover:text-ink'
                  }`}
                >
                  {subject}
                </button>
              );
            })}
          </div>
        ) : null}

        {/* Inline Calculator Panel */}
        {calcOpen ? (
          <div
            id={calcPanelId}
            aria-label="CBT built-in calculator"
            className="border-b border-rule bg-surface-subtle px-5 py-4 sm:px-6"
          >
            <div className="mx-auto max-w-xs rounded-xl border border-rule bg-white p-3.5 shadow-[var(--shadow-surface)]">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink-secondary">
                  Built-in Calculator
                </span>
                <button
                  type="button"
                  onClick={() => setCalcOpen(false)}
                  aria-label="Close calculator"
                  className="rounded p-1 text-muted hover:bg-surface-subtle hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
              <div
                aria-live="polite"
                className="mb-2 rounded-lg border border-rule bg-surface-subtle px-3 py-2 text-right font-mono text-base font-bold text-ink tabular-nums"
              >
                {calcDisplay}
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {[
                  '7',
                  '8',
                  '9',
                  '/',
                  '4',
                  '5',
                  '6',
                  '*',
                  '1',
                  '2',
                  '3',
                  '-',
                  '0',
                  '.',
                  'C',
                  '+',
                ].map((btn) => (
                  <button
                    key={btn}
                    type="button"
                    onClick={() => handleCalcPress(btn)}
                    className="min-h-[34px] rounded-md border border-rule bg-white text-xs font-semibold text-ink hover:border-accent hover:bg-surface-subtle"
                  >
                    {btn}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => handleCalcPress('DEL')}
                  aria-label="Delete last character"
                  className="col-span-2 inline-flex min-h-[34px] items-center justify-center gap-1 rounded-md border border-rule bg-surface-subtle text-xs font-semibold text-ink-secondary hover:text-ink"
                >
                  <Delete className="h-3.5 w-3.5" aria-hidden="true" />
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => handleCalcPress('=')}
                  aria-label="Calculate result"
                  className="col-span-2 min-h-[34px] rounded-md bg-accent text-xs font-bold text-white hover:bg-accent-hover"
                >
                  =
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {/* Main Solid Pure White Examination Area OR Result Summary */}
        {isSubmitted ? (
          <div
            className="bg-surface p-5 sm:p-8"
            role="region"
            aria-label="Sample CBT result summary"
          >
            <div className="flex flex-col justify-between gap-6 border-b border-rule pb-6 md:flex-row md:items-center">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-accent">
                  Sample Practice Result
                </p>
                <h4 className="mt-1 font-display text-3xl font-bold text-ink tabular-nums">
                  {scoreCount} / {totalQuestions} ({Math.round((scoreCount / totalQuestions) * 100)}
                  %)
                </h4>
                <div className="mt-2 flex flex-wrap gap-4 text-xs font-semibold tabular-nums">
                  <span className="text-state-published">{scoreCount} Correct</span>
                  <span className="text-state-danger">{incorrectCount} Incorrect</span>
                  <span className="text-muted">{unansweredCount} Unanswered</span>
                </div>
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={handleResetDemo}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-rule-strong bg-white px-4 py-2 text-xs font-semibold text-ink hover:bg-surface-subtle"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Try again</span>
                </button>
                {onNavigateAuth ? (
                  <button
                    type="button"
                    onClick={() => onNavigateAuth('register')}
                    className="glow-grad-learning inline-flex min-h-[42px] items-center justify-center rounded-lg px-4 py-2 text-xs font-bold text-white shadow-[var(--shadow-gloss)] hover:brightness-110"
                  >
                    Start Practising Free
                  </button>
                ) : null}
              </div>
            </div>

            {/* Solid Pure White Question-by-question Explanations */}
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              {CBT_DEMO_QUESTIONS.map((q, idx) => {
                const userChoice = answers[q.id];
                const correct = userChoice === q.correctKey;
                return (
                  <div
                    key={q.id}
                    className={`rounded-xl border p-4 text-xs ${
                      correct
                        ? 'border-state-published/30 bg-state-published-tint/40'
                        : 'border-rule bg-surface'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-muted tabular-nums">
                        Q{idx + 1} · {q.subject} ({q.topic})
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 font-bold ${
                          correct ? 'text-state-published' : 'text-state-danger'
                        }`}
                      >
                        {correct ? (
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {correct
                            ? 'Correct'
                            : userChoice
                              ? `Selected ${userChoice} (Ans: ${q.correctKey})`
                              : `Unanswered (Ans: ${q.correctKey})`}
                        </span>
                      </span>
                    </div>
                    <p className="mt-2 font-semibold text-ink">{q.stem}</p>
                    <p className="mt-1.5 leading-relaxed text-ink-secondary">{q.explanation}</p>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="grid bg-surface lg:grid-cols-12">
            {/* Left: Crisp Pure White Question & Radio Options (HTML First!) */}
            <div className="bg-surface p-5 sm:p-8 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-accent tabular-nums">
                  Question {currentIndex + 1} of {totalQuestions}
                </span>
                <span className="rounded-md bg-surface-subtle px-2.5 py-1 font-medium text-ink-secondary">
                  {currentQuestion.subject} · {currentQuestion.topic}
                </span>
              </div>

              <p className="mt-4 text-base leading-relaxed font-semibold text-ink sm:text-lg">
                {currentQuestion.stem}
              </p>

              <div
                role="radiogroup"
                aria-label="Sample CBT answer choices"
                className="mt-5 space-y-2.5"
              >
                {currentQuestion.options.map((opt) => {
                  const isSelected = selectedForCurrent === opt.key;
                  const showCorrect = isCurrentChecked && opt.key === currentQuestion.correctKey;
                  const showMissed =
                    isCurrentChecked && isSelected && opt.key !== currentQuestion.correctKey;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      aria-label={`${opt.key}. ${opt.text}`}
                      onClick={() => handleSelectOption(opt.key)}
                      className={`flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors ${
                        showCorrect
                          ? 'border-state-published bg-state-published-tint'
                          : showMissed
                            ? 'border-[#D97706] bg-[#FEF3C7]/70'
                            : isSelected
                              ? 'border-accent bg-accent-tint shadow-[var(--shadow-surface)]'
                              : 'border-rule bg-surface hover:border-accent/50 hover:bg-surface-subtle/60'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <span
                          className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border text-xs font-bold ${
                            showCorrect
                              ? 'border-state-published bg-state-published text-white'
                              : isSelected
                                ? 'border-accent bg-accent text-white'
                                : 'border-rule-strong bg-surface-subtle text-ink'
                          }`}
                        >
                          {opt.key}
                        </span>
                        <span className="text-sm font-medium text-ink">{opt.text}</span>
                      </span>
                      {showCorrect ? (
                        <span className="text-xs font-bold text-state-published">Correct</span>
                      ) : showMissed ? (
                        <span className="text-xs font-bold text-[#92400E]">Review option</span>
                      ) : isSelected ? (
                        <span className="text-xs font-bold text-accent">Selected</span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              {/* Instant Check Answer + Learning Explanation Sequence */}
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={!selectedForCurrent}
                  onClick={handleCheckCurrentAnswer}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-accent bg-accent-tint px-4 py-2 text-xs font-bold text-accent hover:bg-accent hover:text-white disabled:opacity-45"
                >
                  <Lightbulb className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Check answer &amp; explain</span>
                </button>
              </div>

              {isCurrentChecked ? (
                <div
                  role="status"
                  className={`mt-4 rounded-xl border p-4 text-xs ${
                    isCurrentCorrect
                      ? 'border-state-published/35 bg-state-published-tint/55'
                      : 'border-[#D97706]/40 bg-[#FFFBEB]'
                  }`}
                >
                  <p
                    className={`font-bold ${
                      isCurrentCorrect ? 'text-state-published' : 'text-[#92400E]'
                    }`}
                  >
                    {isCurrentCorrect
                      ? `Correct · Option ${currentQuestion.correctKey}`
                      : `Review Note · Correct Option is ${currentQuestion.correctKey}`}
                  </p>
                  <p className="mt-1.5 leading-relaxed text-ink">{currentQuestion.explanation}</p>
                </div>
              ) : null}

              {/* Previous / Next Navigation Bar */}
              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-5">
                <button
                  type="button"
                  disabled={currentIndex === 0}
                  onClick={() => setCurrentIndex((prev) => Math.max(0, prev - 1))}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-rule-strong bg-surface px-4 py-2 text-xs font-semibold text-ink hover:bg-surface-subtle disabled:opacity-45"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Previous</span>
                </button>

                <span className="text-xs font-medium text-muted tabular-nums">
                  {answeredCount} of {totalQuestions} answered
                </span>

                {currentIndex < totalQuestions - 1 ? (
                  <button
                    type="button"
                    onClick={() =>
                      setCurrentIndex((prev) => Math.min(totalQuestions - 1, prev + 1))
                    }
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-bold text-white hover:bg-accent-hover"
                  >
                    <span>Next question</span>
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsSubmitted(true)}
                    className="glow-grad-learning inline-flex min-h-[42px] items-center justify-center rounded-lg px-4 py-2 text-xs font-bold text-white hover:brightness-110"
                  >
                    Finish &amp; view score
                  </button>
                )}
              </div>
            </div>

            {/* Right: 3D Feedback Plinth + Crisp Question Palette Navigator */}
            <aside
              aria-label="3D learning station feedback and question navigator"
              className="border-t border-rule bg-[var(--color-brand-navy)] p-5 text-white sm:p-6 lg:col-span-5 lg:border-t-0 lg:border-l"
            >
              <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#A5F3FC]">
                3D Learning Station · Feedback Sequence
              </p>

              <div className="mt-2">
                <ThreeViewport
                  label="3D Learning Station prism reflecting question selection, correct insight, or gentle review feedback"
                  heightClassName="h-[190px] sm:h-[210px]"
                  fallback={stationFallback2D}
                  mountScene={mountStation}
                  variant="dark"
                />
              </div>

              {/* Part 6 Visual Learning Sequence: Question -> Selected -> Feedback -> Explanation */}
              <ol
                aria-label="Learning feedback stages"
                className="mt-3 grid grid-cols-4 gap-1.5 text-center text-[11px]"
              >
                {[
                  { label: '1. Question', active: true },
                  { label: '2. Selected', active: Boolean(selectedForCurrent) },
                  { label: '3. Feedback', active: isCurrentChecked },
                  { label: '4. Insight', active: isCurrentChecked },
                ].map((stage) => (
                  <li
                    key={stage.label}
                    className={`rounded-lg border px-1.5 py-1.5 font-semibold ${
                      stage.active
                        ? 'border-[var(--color-brand-cyan)] bg-white/15 text-white'
                        : 'border-white/15 bg-white/5 text-[#CBD5E1]'
                    }`}
                  >
                    {stage.label}
                  </li>
                ))}
              </ol>

              <div className="mt-5 border-t border-white/15 pt-4">
                <h4 className="text-xs font-bold uppercase tracking-wider text-[#E2E8F0]">
                  Question Palette
                </h4>
                <div className="mt-3 grid grid-cols-4 gap-2">
                  {CBT_DEMO_QUESTIONS.map((q, idx) => {
                    const isCurrent = idx === currentIndex;
                    const hasAnswer = Boolean(answers[q.id]);
                    return (
                      <button
                        key={q.id}
                        type="button"
                        aria-current={isCurrent ? 'step' : undefined}
                        aria-label={`Question ${idx + 1} (${q.subject})${hasAnswer ? ', answered' : ''}`}
                        onClick={() => setCurrentIndex(idx)}
                        className={`min-h-[40px] rounded-lg border text-xs font-bold tabular-nums transition-colors ${
                          isCurrent
                            ? 'border-[var(--color-brand-amber)] bg-[var(--color-brand-amber)] text-[var(--color-brand-navy)]'
                            : hasAnswer
                              ? 'border-[var(--color-brand-cyan)] bg-white/20 text-white'
                              : 'border-white/25 bg-white/5 text-[#E2E8F0] hover:border-white/50'
                        }`}
                      >
                        {idx + 1}
                      </button>
                    );
                  })}
                </div>
              </div>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
