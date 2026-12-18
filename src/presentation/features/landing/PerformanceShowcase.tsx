import { BarChart3, ChevronDown, ChevronUp, Clock, Target } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SAMPLE_SESSION_SUMMARY } from './landing-data.ts';
import { ThreeViewport, type ThreeSceneEnvironment } from './three/ThreeViewport.tsx';
import type { AnalyticsConstellationController } from './three/universe-scenes.ts';

export function PerformanceShowcase() {
  const [expandedTopicId, setExpandedTopicId] = useState<string | null>(
    SAMPLE_SESSION_SUMMARY.weakTopics[0]?.id ?? null,
  );
  const [selectedSubjectIdx, setSelectedSubjectIdx] = useState(0);
  const analyticsCtrlRef = useRef<AnalyticsConstellationController | null>(null);

  const [barsVisible, setBarsVisible] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.IntersectionObserver !== 'function') {
      return true;
    }
    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return true;
    }
    return false;
  });
  const barsContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    analyticsCtrlRef.current?.setSelectedBar(selectedSubjectIdx);
  }, [selectedSubjectIdx]);

  useEffect(() => {
    if (barsVisible || typeof window === 'undefined') {
      return;
    }
    const target = barsContainerRef.current;
    if (!target || typeof window.IntersectionObserver !== 'function') {
      return;
    }
    const observer = new window.IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setBarsVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.2 },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [barsVisible]);

  const analyticsMetrics = SAMPLE_SESSION_SUMMARY.subjectScores.map((s) => ({
    id: s.id,
    label: s.subject,
    percentage: Math.round((s.score / s.total) * 100),
  }));

  const mountScene = useCallback(
    async (container: HTMLElement, env: ThreeSceneEnvironment, onContextLost: () => void) => {
      const { mountAnalyticsConstellationScene } = await import('./three/universe-scenes.ts');
      const ctrl = mountAnalyticsConstellationScene({
        container,
        reducedMotion: env.reducedMotion,
        mobileSimplified: env.mobileSimplified,
        metrics: analyticsMetrics,
        initialSelected: selectedSubjectIdx,
        onSelectBar: (idx) => setSelectedSubjectIdx(idx),
        onContextLost,
      });
      analyticsCtrlRef.current = ctrl;
      return {
        setPaused: ctrl.setPaused,
        dispose: () => {
          analyticsCtrlRef.current = null;
          ctrl.dispose();
        },
      };
    },
    [],
  );

  const selectedSubjectRow =
    SAMPLE_SESSION_SUMMARY.subjectScores[selectedSubjectIdx] ??
    SAMPLE_SESSION_SUMMARY.subjectScores[0]!;

  const fallback3DColumns = (
    <div className="rounded-xl border border-white/15 bg-white/10 p-4 text-white">
      <div className="flex items-center justify-between text-xs font-bold text-[#A5F3FC]">
        <span>Subject Comparison Preview (2D Equivalent)</span>
        <span>Illustrative Sample</span>
      </div>
      <div className="mt-3 grid grid-cols-4 gap-2 text-center text-xs tabular-nums">
        {analyticsMetrics.map((m) => (
          <div key={m.id} className="rounded-lg border border-white/15 bg-white/5 p-2">
            <p className="font-bold text-white">{m.percentage}%</p>
            <p className="mt-0.5 text-[11px] text-[#CBD5E1]">{m.label.split(' ')[0]}</p>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <section
      id="analytics"
      aria-labelledby="analytics-heading"
      className="glow-dark-surface glow-grad-knowledge border-t border-white/15 py-16 text-white sm:py-24"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl">
          <p className="text-xs font-bold uppercase tracking-wider text-[#A5F3FC]">
            Analytics Intelligence · Illustrative Preview Data
          </p>
          <h2
            id="analytics-heading"
            className="mt-2 font-display text-2xl font-semibold tracking-tight text-white sm:text-4xl"
          >
            Understand your performance. Decide what to work on next.
          </h2>
          <p className="mt-4 text-base leading-relaxed text-[#E2E8F0] sm:text-lg">
            Compare subject accuracy, spot weak syllabus topics, and inspect practice history. All
            figures below are illustrative preview data showing the student analytics workspace.
          </p>
        </div>

        <div className="mt-10 grid gap-8 lg:grid-cols-12 lg:items-start">
          {/* Left: Solid Pure White Analytics Card inside Knowledge Band */}
          <div className="rounded-2xl border border-white/25 bg-surface p-6 text-ink shadow-[var(--shadow-elevated)] lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-rule pb-5">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-accent">
                  Illustrative Product Preview
                </span>
                <div className="mt-1 flex items-baseline gap-3">
                  <span className="font-display text-3xl font-bold text-ink tabular-nums">
                    {SAMPLE_SESSION_SUMMARY.score} / {SAMPLE_SESSION_SUMMARY.total}
                  </span>
                  <span className="rounded-md bg-accent-tint px-2.5 py-0.5 text-base font-bold text-accent tabular-nums">
                    {SAMPLE_SESSION_SUMMARY.percentage}%
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap gap-4 text-xs font-bold tabular-nums">
                <span className="text-state-published">
                  {SAMPLE_SESSION_SUMMARY.correct} Correct
                </span>
                <span className="text-state-danger">
                  {SAMPLE_SESSION_SUMMARY.incorrect} Incorrect
                </span>
                <span className="text-muted">{SAMPLE_SESSION_SUMMARY.unanswered} Unanswered</span>
              </div>
            </div>

            {/* Subject Score Bars */}
            <div ref={barsContainerRef} className="mt-6 space-y-4">
              <h3 className="text-sm font-bold text-ink">Subject-level performance</h3>
              <ul className="space-y-3">
                {SAMPLE_SESSION_SUMMARY.subjectScores.map((row, idx) => {
                  const pct = Math.round((row.score / row.total) * 100);
                  const isFocused = idx === selectedSubjectIdx;
                  return (
                    <li key={row.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedSubjectIdx(idx)}
                        className={`w-full rounded-lg p-1.5 text-left transition-colors ${
                          isFocused ? 'bg-accent-tint/60' : 'hover:bg-surface-subtle'
                        }`}
                      >
                        <div className="flex items-center justify-between text-sm">
                          <span className="font-semibold text-ink">{row.subject}</span>
                          <span className="font-mono text-xs font-semibold text-ink-secondary tabular-nums">
                            {row.score} / {row.total} ({pct}%)
                          </span>
                        </div>
                        <div
                          aria-hidden="true"
                          className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-surface-subtle"
                        >
                          <div
                            className={`h-full rounded-full transition-all duration-700 ${
                              pct >= 80
                                ? 'bg-state-published'
                                : pct >= 70
                                  ? 'glow-grad-knowledge'
                                  : 'bg-state-danger'
                            }`}
                            style={{ width: barsVisible ? `${pct}%` : '0%' }}
                          />
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>

            {/* Expandable Weak Topics */}
            <div className="mt-8 border-t border-rule pt-6">
              <h3 className="text-sm font-bold text-ink">Topic-level strengths and weaknesses</h3>
              <div className="mt-3 space-y-2.5">
                {SAMPLE_SESSION_SUMMARY.weakTopics.map((topic) => {
                  const isOpen = expandedTopicId === topic.id;
                  const panelId = `weak-topic-panel-${topic.id}`;
                  return (
                    <div
                      key={topic.id}
                      className="rounded-xl border border-rule bg-surface-subtle/60"
                    >
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        aria-controls={panelId}
                        onClick={() => setExpandedTopicId(isOpen ? null : topic.id)}
                        className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-3 text-left"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-ink">{topic.topic}</p>
                          <p className="text-xs text-muted tabular-nums">
                            {topic.subject} · {topic.accuracyPercent}% accuracy ·{' '}
                            {topic.missedQuestions} missed
                          </p>
                        </div>
                        {isOpen ? (
                          <ChevronUp className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                        )}
                      </button>

                      {isOpen ? (
                        <div
                          id={panelId}
                          className="rounded-b-xl border-t border-rule bg-white px-4 py-3 text-sm"
                        >
                          <p className="text-xs font-bold text-state-danger">
                            Sample missed questions
                          </p>
                          <p className="mt-1 text-ink">{topic.sampleReference}</p>
                          <p className="mt-2 text-xs font-semibold text-state-published">
                            Suggested focus: {topic.recommendation}
                          </p>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right: Interactive 3D Performance Columns + Practice History + Recovery Scenario */}
          <aside className="space-y-6 lg:col-span-5">
            <div className="rounded-2xl border border-white/25 bg-[var(--color-brand-navy)] p-5 text-white shadow-[var(--shadow-elevated)]">
              <div className="mb-2 flex items-center justify-between gap-2 text-xs font-bold text-[#A5F3FC]">
                <span className="inline-flex items-center gap-1.5">
                  <BarChart3 className="h-4 w-4" aria-hidden="true" />
                  <span>3D Subject Comparison Columns</span>
                </span>
                <span className="font-mono text-white">
                  {selectedSubjectRow.subject}:{' '}
                  {Math.round((selectedSubjectRow.score / selectedSubjectRow.total) * 100)}%
                </span>
              </div>

              <ThreeViewport
                label="3D comparative columns for Mathematics, Physics, Use of English, and Chemistry sample scores"
                heightClassName="h-[210px]"
                fallback={fallback3DColumns}
                mountScene={mountScene}
                footerHint="Illustrative sample values · Select any bar or subject row to compare"
                variant="dark"
              />
            </div>

            <div className="rounded-2xl border border-white/25 bg-surface p-6 text-ink shadow-[var(--shadow-elevated)]">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-accent">
                <Clock className="h-4 w-4" aria-hidden="true" />
                <span>Sample Practice History</span>
              </div>
              <ul className="mt-4 divide-y divide-rule text-sm">
                {SAMPLE_SESSION_SUMMARY.recentHistory.map((item) => (
                  <li key={item.label} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-ink">{item.label}</p>
                      <p className="text-xs text-muted">{item.subjects}</p>
                    </div>
                    <span className="shrink-0 rounded-md bg-state-published-tint px-2 py-1 font-mono text-xs font-bold text-state-published tabular-nums">
                      {item.score}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-2xl border border-white/25 bg-surface p-6 text-ink shadow-[var(--shadow-elevated)]">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-state-published">
                <Target className="h-4 w-4" aria-hidden="true" />
                <span>Suggested Next Step</span>
              </div>
              <h3 className="mt-2 font-display text-lg font-bold text-ink">
                Turn weak topics into focused gains
              </h3>

              <div className="mt-4 rounded-xl border border-rule bg-surface-subtle p-4">
                <svg
                  viewBox="0 0 360 185"
                  role="img"
                  aria-label="Illustrative practice progression showing a baseline score of 30 out of 40 rising to 38 out of 40 after targeted weak-topic drills"
                  className="h-auto w-full"
                >
                  <line x1="36" y1="30" x2="332" y2="30" stroke="#CBD5E1" strokeDasharray="3 4" />
                  <line x1="36" y1="80" x2="332" y2="80" stroke="#CBD5E1" strokeDasharray="3 4" />
                  <line x1="36" y1="130" x2="332" y2="130" stroke="#94A3B8" />

                  <text x="10" y="34" fill="#526075" fontSize="11" fontWeight="600">
                    40
                  </text>
                  <text x="10" y="84" fill="#526075" fontSize="11" fontWeight="600">
                    30
                  </text>
                  <text x="10" y="134" fill="#526075" fontSize="11" fontWeight="600">
                    20
                  </text>

                  <rect x="64" y="80" width="64" height="50" rx="6" fill="#B43B50" />
                  <text
                    x="96"
                    y="71"
                    textAnchor="middle"
                    fill="#172554"
                    fontSize="12"
                    fontWeight="700"
                  >
                    30 / 40
                  </text>
                  <text
                    x="96"
                    y="152"
                    textAnchor="middle"
                    fill="#334155"
                    fontSize="11"
                    fontWeight="600"
                  >
                    Initial Mock
                  </text>

                  <path
                    d="M142 92 C164 70, 192 58, 214 48"
                    fill="none"
                    stroke="#3730A3"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  />
                  <polygon points="212,42 222,45 215,54" fill="#3730A3" />
                  <text
                    x="178"
                    y="98"
                    textAnchor="middle"
                    fill="#3730A3"
                    fontSize="11"
                    fontWeight="700"
                  >
                    +8 via topic drills
                  </text>

                  <rect x="234" y="40" width="64" height="90" rx="6" fill="#16845B" />
                  <text
                    x="266"
                    y="31"
                    textAnchor="middle"
                    fill="#172554"
                    fontSize="12"
                    fontWeight="700"
                  >
                    38 / 40
                  </text>
                  <text
                    x="266"
                    y="152"
                    textAnchor="middle"
                    fill="#334155"
                    fontSize="11"
                    fontWeight="600"
                  >
                    After Review
                  </text>

                  <text x="184" y="174" textAnchor="middle" fill="#526075" fontSize="10">
                    Illustrative scenario only — not a guarantee of exam results
                  </text>
                </svg>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}
