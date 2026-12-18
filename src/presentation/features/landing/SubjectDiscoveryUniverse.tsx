import { ArrowRight, BookOpen, Compass, HelpCircle } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SyllabusTopicNode } from '../../../domain/curriculum/entities.ts';
import { useBrowserServices } from '../../context/BrowserServicesContext.tsx';
import type { WorkspaceRoute } from '../../routing/workspace-routes.ts';
import {
  FALLBACK_JAMB_SUBJECTS,
  SUBJECT_PATHWAY_TOPICS,
  type FallbackSubjectSummary,
  type TopicPathwayNode,
} from './landing-data.ts';
import { ThreeViewport, type ThreeSceneEnvironment } from './three/ThreeViewport.tsx';
import type { SubjectPathwaysController } from './three/universe-scenes.ts';

interface SubjectDiscoveryUniverseProps {
  readonly subjects: readonly FallbackSubjectSummary[];
  readonly subjectsLoading: boolean;
  readonly activeSubjectId: string;
  readonly onSelectSubjectId: (subjectId: string) => void;
  readonly canPractice: boolean;
  readonly onNavigateWorkspace: (
    route: WorkspaceRoute,
    context?: { readonly subjectId?: string | null },
  ) => void;
}

export function SubjectDiscoveryUniverse({
  subjects,
  subjectsLoading,
  activeSubjectId,
  onSelectSubjectId,
  canPractice,
  onNavigateWorkspace,
}: SubjectDiscoveryUniverseProps) {
  const { curriculum } = useBrowserServices();
  const displaySubjects = subjects.length > 0 ? subjects : FALLBACK_JAMB_SUBJECTS;

  const activeSubjectIndex = Math.max(
    0,
    displaySubjects.findIndex((s) => s.id === activeSubjectId),
  );
  const activeSubject = displaySubjects[activeSubjectIndex] ?? displaySubjects[0]!;

  const [liveTopicsBySubject, setLiveTopicsBySubject] = useState<
    Readonly<Record<string, readonly TopicPathwayNode[]>>
  >({});
  const [selectedTopicIndex, setSelectedTopicIndex] = useState(0);
  const controllerRef = useRef<SubjectPathwaysController | null>(null);

  // Load real syllabus topics from published version when configured on the server
  useEffect(() => {
    const versionId = activeSubject.publishedVersionId;
    if (!versionId || liveTopicsBySubject[activeSubject.id]) {
      return;
    }
    let cancelled = false;
    void curriculum
      .getVersionTree(versionId)
      .then((res) => {
        if (cancelled || !res.tree || res.tree.length === 0) {
          return;
        }
        const localExamples = SUBJECT_PATHWAY_TOPICS[activeSubject.code] ?? [];
        const mapped: TopicPathwayNode[] = res.tree
          .slice(0, 3)
          .map((t: SyllabusTopicNode, i: number) => ({
            id: t.id,
            title: t.title,
            summary: t.description || `Core UTME syllabus focus in ${activeSubject.name}.`,
            samplePrompt:
              localExamples[i]?.samplePrompt ??
              `Practice curated UTME questions aligned to ${t.title}.`,
            sampleAnswer:
              localExamples[i]?.sampleAnswer ??
              'Sign in to drill full syllabus-aligned questions and explanations.',
          }));
        setLiveTopicsBySubject((prev) => ({
          ...prev,
          [activeSubject.id]: mapped,
        }));
      })
      .catch(() => {
        // Silently retain fallback seeded syllabus topics for the subject
      });
    return () => {
      cancelled = true;
    };
  }, [
    activeSubject.id,
    activeSubject.code,
    activeSubject.name,
    activeSubject.publishedVersionId,
    curriculum,
    liveTopicsBySubject,
  ]);

  const activeTopics: readonly TopicPathwayNode[] = useMemo(() => {
    const fromLive = liveTopicsBySubject[activeSubject.id];
    if (fromLive && fromLive.length > 0) {
      return fromLive;
    }
    return (
      SUBJECT_PATHWAY_TOPICS[activeSubject.code] ?? [
        {
          id: `${activeSubject.id}-core`,
          title: `${activeSubject.name} Core Syllabus`,
          summary: activeSubject.description,
          samplePrompt: `Explore published ${activeSubject.name} syllabus objectives inside OCTA237.`,
          sampleAnswer: 'Start Practising Free to launch topic-specific drills.',
        },
      ]
    );
  }, [activeSubject, liveTopicsBySubject]);

  const safeTopicIndex = Math.min(selectedTopicIndex, Math.max(0, activeTopics.length - 1));
  const activeTopic = activeTopics[safeTopicIndex] ?? activeTopics[0]!;

  useEffect(() => {
    controllerRef.current?.setSelection(activeSubjectIndex, safeTopicIndex);
  }, [activeSubjectIndex, safeTopicIndex]);

  const mountScene = useCallback(
    async (container: HTMLElement, env: ThreeSceneEnvironment, onContextLost: () => void) => {
      const { mountSubjectPathwaysScene } = await import('./three/universe-scenes.ts');
      const ctrl = mountSubjectPathwaysScene({
        container,
        reducedMotion: env.reducedMotion,
        mobileSimplified: env.mobileSimplified,
        subjectCount: displaySubjects.length,
        topicCount: 3,
        initialSubjectIndex: activeSubjectIndex,
        initialTopicIndex: safeTopicIndex,
        onSelectSubject: (idx) => {
          const picked = displaySubjects[idx];
          if (picked) {
            onSelectSubjectId(picked.id);
            setSelectedTopicIndex(0);
          }
        },
        onSelectTopic: (idx) => setSelectedTopicIndex(idx),
        onContextLost,
      });
      controllerRef.current = ctrl;
      return {
        setPaused: ctrl.setPaused,
        dispose: () => {
          controllerRef.current = null;
          ctrl.dispose();
        },
      };
    },
    [],
  );

  const pathwayFallback2D = (
    <div className="rounded-2xl border border-rule bg-surface p-6 shadow-[var(--shadow-surface)]">
      <p className="text-xs font-bold uppercase tracking-wider text-accent">
        Pathway Structure · Subject to Topic to Question
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-accent bg-accent-tint/60 p-4">
          <p className="text-xs font-bold text-accent">1. Active Subject</p>
          <p className="mt-1 font-display text-base font-bold text-ink">{activeSubject.name}</p>
        </div>
        <div className="rounded-xl border border-rule-strong bg-surface-subtle p-4">
          <p className="text-xs font-bold text-accent">2. Selected Topic</p>
          <p className="mt-1 font-display text-base font-bold text-ink">{activeTopic.title}</p>
        </div>
        <div className="rounded-xl border border-state-published/40 bg-state-published-tint/50 p-4">
          <p className="text-xs font-bold text-state-published">3. Practice Question</p>
          <p className="mt-1 text-xs font-semibold text-ink">{activeTopic.samplePrompt}</p>
        </div>
      </div>
    </div>
  );

  return (
    <section
      id="subjects"
      aria-labelledby="subjects-heading"
      className="glow-grad-atmospheric border-t border-rule py-16 text-ink sm:py-24"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl">
          <p className="text-xs font-bold uppercase tracking-wider text-accent">
            Subject Discovery · Learning Pathways
          </p>
          <h2
            id="subjects-heading"
            className="mt-2 font-display text-2xl font-bold tracking-tight text-ink sm:text-4xl"
          >
            Every subject opens a new path to understanding.
          </h2>
          <p className="mt-4 text-base leading-relaxed text-ink-secondary sm:text-lg">
            Choose a subject, explore its topics and focus your preparation where it matters.
          </p>
        </div>

        {/* 3D Spatial Pathway Viewport + Interactive Explorer */}
        <div className="mt-10 grid gap-8 lg:grid-cols-12 lg:items-start">
          <div className="rounded-2xl border border-white/20 bg-[var(--color-brand-navy)] p-4 text-white shadow-[var(--shadow-elevated)] lg:col-span-7">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
              <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-[#A5F3FC]">
                <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                <span>3D Learning Pathways · Click a plinth or button to focus</span>
              </span>
              <span className="font-mono text-xs text-[#CBD5E1]">
                {activeSubject.code} → {activeTopic.title}
              </span>
            </div>

            <ThreeViewport
              label="Interactive 3D map of supported JAMB subjects connected to syllabus topics and a sample question"
              heightClassName="h-[290px] sm:h-[340px]"
              fallback={pathwayFallback2D}
              mountScene={mountScene}
              footerHint="Selected subject rises forward while topic nodes illuminate the path"
              variant="dark"
            />
          </div>

          {/* Interactive Subject -> Topic -> Question Panel */}
          <div className="rounded-2xl border border-rule bg-surface p-6 shadow-[var(--shadow-gloss)] lg:col-span-5">
            <p className="text-xs font-bold uppercase tracking-wider text-accent">
              1. Select Supported Subject
            </p>
            <div
              aria-busy={subjectsLoading}
              className="mt-3 flex flex-wrap gap-2"
              role="group"
              aria-label="Supported JAMB subjects"
            >
              {displaySubjects.map((subject) => {
                const selected = subject.id === activeSubject.id;
                return (
                  <button
                    key={subject.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      onSelectSubjectId(subject.id);
                      setSelectedTopicIndex(0);
                    }}
                    className={`min-h-[38px] rounded-lg border px-3 py-1.5 text-xs font-bold whitespace-nowrap transition-colors ${
                      selected
                        ? 'border-accent bg-accent text-white shadow-[var(--shadow-surface)]'
                        : 'border-rule-strong bg-surface-subtle text-ink hover:border-accent'
                    }`}
                  >
                    {subject.name}
                  </button>
                );
              })}
            </div>

            <div className="mt-6 border-t border-rule pt-5">
              <p className="text-xs font-bold uppercase tracking-wider text-accent">
                2. Connected Topics in {activeSubject.name}
              </p>
              <div className="mt-3 space-y-2">
                {activeTopics.map((topic, idx) => {
                  const isTopicActive = idx === safeTopicIndex;
                  return (
                    <button
                      key={topic.id}
                      type="button"
                      aria-pressed={isTopicActive}
                      onClick={() => setSelectedTopicIndex(idx)}
                      className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left text-xs transition-colors ${
                        isTopicActive
                          ? 'border-accent bg-accent-tint font-bold text-ink'
                          : 'border-rule bg-surface-subtle/60 font-medium text-ink-secondary hover:border-accent/50 hover:text-ink'
                      }`}
                    >
                      <span>{topic.title}</span>
                      <span className="shrink-0 font-mono text-[11px] text-accent">
                        Node 0{idx + 1}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-6 rounded-xl border border-state-published/30 bg-state-published-tint/45 p-4 text-xs">
              <div className="flex items-center gap-1.5 font-bold text-state-published">
                <HelpCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>3. Topic Sample Question</span>
              </div>
              <p className="mt-2 font-bold text-ink">{activeTopic.samplePrompt}</p>
              <p className="mt-1.5 leading-relaxed text-ink-secondary">
                Key insight: {activeTopic.sampleAnswer}
              </p>
            </div>
          </div>
        </div>

        {/* Full Grid of Active Supported JAMB Subjects */}
        <div aria-busy={subjectsLoading} className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {displaySubjects.map((subject) => (
            <article
              key={subject.id}
              className={`flex flex-col justify-between rounded-2xl border p-5 transition-all hover:-translate-y-0.5 hover:shadow-[var(--shadow-gloss)] ${
                subject.id === activeSubject.id
                  ? 'border-accent bg-surface shadow-[var(--shadow-gloss)]'
                  : 'border-rule bg-surface shadow-[var(--shadow-surface)]'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="rounded-md bg-accent-tint px-2 py-0.5 font-mono font-bold text-accent">
                    {subject.code} · JAMB UTME
                  </span>
                  <span className="font-medium text-muted tabular-nums">
                    {subject.publishedTopicCount}{' '}
                    {subject.publishedTopicCount === 1 ? 'topic' : 'topics'}
                  </span>
                </div>
                <h3 className="mt-3 font-display text-lg font-bold text-ink">{subject.name}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
                  {subject.description}
                </p>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-4 border-t border-rule pt-4 text-xs font-bold">
                <a
                  href={`/syllabus?subjectId=${encodeURIComponent(subject.id)}`}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
                      return;
                    }
                    e.preventDefault();
                    onNavigateWorkspace('syllabus', { subjectId: subject.id });
                  }}
                  className="inline-flex items-center gap-1 text-accent hover:underline"
                >
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Explore syllabus</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
                {canPractice ? (
                  <a
                    href={`/cbt?subjectId=${encodeURIComponent(subject.id)}`}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
                        return;
                      }
                      e.preventDefault();
                      onNavigateWorkspace('cbt', { subjectId: subject.id });
                    }}
                    className="text-state-published hover:underline"
                  >
                    Launch CBT
                  </a>
                ) : null}
              </div>
            </article>
          ))}
        </div>

        {/* Honest Upcoming Tracks Notice */}
        <div className="glow-glass-light mt-8 rounded-2xl p-5">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div>
              <p className="text-sm font-bold text-ink">Additional Nigerian Examination Tracks</p>
              <p className="mt-1 text-sm text-ink-secondary">
                JAMB UTME is active today. Syllabi and mock tracks for WAEC SSCE and Post-UTME are
                planned and not yet active.
              </p>
            </div>
            <div className="flex flex-wrap gap-3 text-xs font-semibold text-ink">
              <span className="rounded-lg border border-rule-strong bg-white px-3 py-1.5">
                WAEC SSCE — Coming soon
              </span>
              <span className="rounded-lg border border-rule-strong bg-white px-3 py-1.5">
                Post-UTME — Coming soon
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
