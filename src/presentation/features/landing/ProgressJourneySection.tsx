import { CheckCircle2, Milestone, TrendingUp } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PROGRESS_MILESTONES } from './landing-data.ts';
import { ThreeViewport, type ThreeSceneEnvironment } from './three/ThreeViewport.tsx';
import type { ProgressPathwayController } from './three/universe-scenes.ts';

export function ProgressJourneySection() {
  const [activeIndex, setActiveIndex] = useState(2);
  const controllerRef = useRef<ProgressPathwayController | null>(null);
  const activeMilestone = PROGRESS_MILESTONES[activeIndex] ?? PROGRESS_MILESTONES[0]!;

  useEffect(() => {
    controllerRef.current?.setActiveMilestone(activeIndex);
  }, [activeIndex]);

  const mountScene = useCallback(
    async (container: HTMLElement, env: ThreeSceneEnvironment, onContextLost: () => void) => {
      const { mountProgressPathwayScene } = await import('./three/universe-scenes.ts');
      const ctrl = mountProgressPathwayScene({
        container,
        reducedMotion: env.reducedMotion,
        mobileSimplified: env.mobileSimplified,
        milestoneCount: PROGRESS_MILESTONES.length,
        initialMilestone: activeIndex,
        onSelectMilestone: (idx) => setActiveIndex(idx),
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

  const fallbackView = (
    <div className="rounded-2xl border border-rule bg-surface p-6 shadow-[var(--shadow-surface)]">
      <div className="flex items-center justify-between text-xs font-bold text-accent">
        <span>Illustrative Progress Pathway</span>
        <span className="tabular-nums">{activeMilestone.progressPercent}% Readiness Path</span>
      </div>
      <div className="mt-4 grid grid-cols-4 gap-2">
        {PROGRESS_MILESTONES.map((step, idx) => (
          <div
            key={step.id}
            className={`rounded-xl border p-3 text-center text-xs ${
              idx <= activeIndex
                ? 'border-accent bg-accent-tint font-bold text-accent'
                : 'border-rule bg-surface-subtle text-muted'
            }`}
          >
            {step.stepNumber}
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <section
      id="progress-journey"
      aria-labelledby="progress-journey-heading"
      className="border-t border-rule bg-surface py-16 text-ink sm:py-24"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl">
          <p className="text-xs font-bold uppercase tracking-wider text-accent">
            Progress Journey · Illustrative Preview
          </p>
          <h2
            id="progress-journey-heading"
            className="mt-2 font-display text-2xl font-bold tracking-tight text-ink sm:text-4xl"
          >
            Every practice session moves you forward.
          </h2>
          <p className="mt-4 text-base leading-relaxed text-ink-secondary sm:text-lg">
            Track your preparation, recognise your strengths and identify the topics that need more
            attention.
          </p>
        </div>

        <div className="mt-10 grid gap-8 lg:grid-cols-12 lg:items-center">
          <div className="rounded-2xl border border-white/20 bg-[var(--color-brand-navy)] p-4 text-white shadow-[var(--shadow-elevated)] lg:col-span-7">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
              <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-[#A5F3FC]">
                <Milestone className="h-3.5 w-3.5" aria-hidden="true" />
                <span>3D Progress Staircase · Select a milestone platform</span>
              </span>
              <span className="font-mono text-xs font-bold text-[var(--color-brand-amber)] tabular-nums">
                {activeMilestone.stepNumber} · {activeMilestone.progressPercent}%
              </span>
            </div>

            <ThreeViewport
              label="Rising 3D platforms illustrating progressive readiness through repeated JAMB practice sessions"
              heightClassName="h-[270px] sm:h-[320px]"
              fallback={fallbackView}
              mountScene={mountScene}
              footerHint="Illustrative journey only — completion never guarantees an examination outcome"
              variant="dark"
            />
          </div>

          <div className="space-y-4 lg:col-span-5">
            <div className="rounded-2xl border border-rule bg-surface-subtle/60 p-5">
              <div className="flex items-center justify-between gap-2 text-xs font-bold">
                <span className="inline-flex items-center gap-1.5 text-accent">
                  <TrendingUp className="h-4 w-4" aria-hidden="true" />
                  <span>{activeMilestone.stepNumber}</span>
                </span>
                <span className="font-mono text-state-published tabular-nums">
                  {activeMilestone.progressPercent}% Milestone
                </span>
              </div>

              {/* Accessible progress indicator */}
              <div
                role="progressbar"
                aria-label="Illustrative preparation progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={activeMilestone.progressPercent}
                className="mt-3 h-2.5 overflow-hidden rounded-full bg-surface"
              >
                <div
                  className="glow-grad-learning h-full rounded-full transition-all duration-300"
                  style={{ width: `${activeMilestone.progressPercent}%` }}
                />
              </div>

              <h3 className="mt-4 font-display text-lg font-bold text-ink">
                {activeMilestone.title}
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
                {activeMilestone.summary}
              </p>
              <p className="mt-3 inline-flex items-start gap-1.5 rounded-lg border border-rule bg-white px-3 py-2 text-xs font-medium text-ink-secondary">
                <CheckCircle2
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-state-published"
                  aria-hidden="true"
                />
                <span>{activeMilestone.note}</span>
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5" role="group" aria-label="Progress milestones">
              {PROGRESS_MILESTONES.map((step, idx) => {
                const selected = idx === activeIndex;
                return (
                  <button
                    key={step.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setActiveIndex(idx)}
                    className={`min-h-[48px] rounded-xl border px-3.5 py-2.5 text-left text-xs transition-colors ${
                      selected
                        ? 'border-accent bg-accent text-white shadow-[var(--shadow-surface)]'
                        : 'border-rule-strong bg-white text-ink hover:border-accent hover:bg-surface-subtle'
                    }`}
                  >
                    <span className="block font-mono text-[11px] opacity-85">
                      {step.stepNumber}
                    </span>
                    <span className="mt-0.5 block font-bold">{step.title}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
