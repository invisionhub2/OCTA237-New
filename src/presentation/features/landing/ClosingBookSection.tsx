import { BookOpen } from 'lucide-react';
import { useCallback, useRef } from 'react';
import type { HeroBookController } from './three/hero-book-scene.ts';
import { ThreeViewport, type ThreeSceneEnvironment } from './three/ThreeViewport.tsx';
import { FALLBACK_JAMB_SUBJECTS, type FallbackSubjectSummary } from './landing-data.ts';

interface ClosingBookSectionProps {
  readonly subjects?: readonly FallbackSubjectSummary[];
}

export function ClosingBookSection({ subjects }: ClosingBookSectionProps) {
  const activeSubjects = subjects && subjects.length > 0 ? subjects : FALLBACK_JAMB_SUBJECTS;
  const subjectNames = activeSubjects.map((s) => s.name);
  const controllerRef = useRef<HeroBookController | null>(null);

  const mountScene = useCallback(
    async (container: HTMLElement, env: ThreeSceneEnvironment, onContextLost: () => void) => {
      const { mountHeroBookScene } = await import('./three/hero-book-scene.ts');
      const ctrl = mountHeroBookScene({
        container,
        reducedMotion: env.reducedMotion,
        mobileSimplified: env.mobileSimplified,
        subjects: subjectNames,
        initialOpen: false,
        initialSubject: activeSubjects[0]?.name ?? 'Use of English',
        mode: 'closing',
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

  const fallback2D = (
    <div className="mx-auto flex max-w-sm flex-col items-center justify-center rounded-2xl border border-white/20 bg-[var(--color-brand-navy)]/80 p-8 text-center text-white">
      <BookOpen className="h-10 w-10 text-[var(--color-brand-amber)]" aria-hidden="true" />
      <p className="mt-3 font-display text-lg font-bold text-white">OCTA237 · Ready to Begin</p>
      <p className="mt-1 text-xs text-[#CBD5E1]">
        Your preparation journey starts with one question.
      </p>
    </div>
  );

  return (
    <div
      aria-label="Closing 3D Knowledge Book convergence visual"
      className="mx-auto max-w-md pt-6"
    >
      <div className="rounded-2xl border border-white/20 bg-[var(--color-brand-navy)]/75 p-3 shadow-[var(--shadow-elevated)] sm:p-4">
        <ThreeViewport
          label="Closing 3D Knowledge Book resting in ready-to-begin pose"
          heightClassName="h-[240px] sm:h-[270px]"
          fallback={fallback2D}
          mountScene={mountScene}
          footerHint="Drag gently to rotate · Ready for your first question"
          variant="dark"
        />
      </div>
    </div>
  );
}
