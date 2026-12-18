import { BookOpen, ChevronRight, LockOpen } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { HeroBookController } from './three/hero-book-scene.ts';
import { ThreeViewport, type ThreeSceneEnvironment } from './three/ThreeViewport.tsx';
import { FALLBACK_JAMB_SUBJECTS, type FallbackSubjectSummary } from './landing-data.ts';

interface HeroCompositionProps {
  readonly subjects?: readonly FallbackSubjectSummary[];
  readonly selectedSubjectId?: string;
  readonly onSelectSubjectId?: (subjectId: string) => void;
  readonly onExploreSubject?: (subjectId: string) => void;
}

export function HeroComposition({
  subjects,
  selectedSubjectId,
  onSelectSubjectId,
  onExploreSubject,
}: HeroCompositionProps) {
  const activeSubjects = subjects && subjects.length > 0 ? subjects : FALLBACK_JAMB_SUBJECTS;
  const subjectNames = activeSubjects.map((s) => s.name);

  const [bookOpen, setBookOpen] = useState(true);
  const [localSubjectId, setLocalSubjectId] = useState(activeSubjects[0]?.id ?? 'subj-eng');
  const controllerRef = useRef<HeroBookController | null>(null);

  const resolvedSubjectId = selectedSubjectId ?? localSubjectId;
  const selectedSubject =
    activeSubjects.find((s) => s.id === resolvedSubjectId) ?? activeSubjects[0]!;
  const selectedSubjectName = selectedSubject.name;

  const handleSelectSubject = (subj: FallbackSubjectSummary) => {
    setLocalSubjectId(subj.id);
    onSelectSubjectId?.(subj.id);
  };

  useEffect(() => {
    controllerRef.current?.setOpen(bookOpen);
  }, [bookOpen]);

  useEffect(() => {
    controllerRef.current?.setSelectedSubject(selectedSubjectName);
  }, [selectedSubjectName]);

  const mountScene = useCallback(
    async (container: HTMLElement, env: ThreeSceneEnvironment, onContextLost: () => void) => {
      const { mountHeroBookScene } = await import('./three/hero-book-scene.ts');
      const ctrl = mountHeroBookScene({
        container,
        reducedMotion: env.reducedMotion,
        mobileSimplified: env.mobileSimplified,
        subjects: subjectNames,
        initialOpen: bookOpen,
        initialSubject: selectedSubjectName,
        mode: 'hero',
        onToggleOpen: (nextOpen) => setBookOpen(nextOpen),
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
    // Intentionally stable mount callback; dynamic updates flow via controllerRef
    [],
  );

  const fallbackBookView = (
    <div className="glow-glass-dark rounded-2xl p-5 text-white">
      <div className="flex items-center justify-between gap-3 border-b border-white/15 pb-3">
        <div className="flex items-center gap-2">
          <BookOpen className="h-5 w-5 text-[var(--color-brand-cyan)]" aria-hidden="true" />
          <span className="font-display text-sm font-bold text-white">
            The Knowledge Book · 2D Study Index
          </span>
        </div>
        <span className="font-mono text-xs font-semibold text-[#A5F3FC]">
          {bookOpen ? 'Open' : 'Closed'}
        </span>
      </div>

      {bookOpen ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-white/15 bg-white/10 p-4">
            <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#A5F3FC]">
              Syllabus Architecture
            </p>
            <p className="mt-1.5 text-sm font-bold text-white">
              Subject to Topic to Question to Explanation
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[#E2E8F0]">
              Structured JAMB preparation built for steady daily mastery.
            </p>
          </div>
          <div className="rounded-xl border border-white/15 bg-white/10 p-4">
            <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#A5F3FC]">
              Active UTME Track
            </p>
            <p className="mt-1.5 text-sm font-bold text-white">{selectedSubject.name}</p>
            <p className="mt-1 text-xs leading-relaxed text-[#E2E8F0]">
              {selectedSubject.description}
            </p>
          </div>
        </div>
      ) : (
        <div className="mt-4 flex flex-col items-center justify-center rounded-xl border border-white/15 bg-[var(--color-brand-navy)]/80 px-6 py-10 text-center">
          <BookOpen className="h-9 w-9 text-[var(--color-brand-amber)]" aria-hidden="true" />
          <p className="mt-2 font-display text-lg font-bold text-white">
            OCTA237 · The Learning Universe
          </p>
          <p className="mt-1 text-xs text-[#CBD5E1]">
            Open the book to inspect supported JAMB UTME subjects.
          </p>
        </div>
      )}
    </div>
  );

  return (
    <div
      aria-label="Interactive 3D OCTA237 Knowledge Book showcasing supported JAMB subjects"
      className="relative mx-auto w-full max-w-xl lg:max-w-none"
    >
      <div className="rounded-2xl border border-white/20 bg-[var(--color-brand-navy)]/75 p-3 shadow-[var(--shadow-elevated)] sm:p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
          <p className="font-mono text-xs font-semibold text-[#A5F3FC]">
            Interactive 3D Book · Drag to rotate, click to {bookOpen ? 'close' : 'open'}
          </p>
          <button
            type="button"
            aria-pressed={bookOpen}
            onClick={() => setBookOpen((prev) => !prev)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/25 bg-white/12 px-3 py-1.5 text-xs font-bold text-white whitespace-nowrap transition-colors hover:bg-white/20"
          >
            <LockOpen className="h-3.5 w-3.5 text-[var(--color-brand-cyan)]" aria-hidden="true" />
            <span>{bookOpen ? 'Close Knowledge Book' : 'Open Knowledge Book'}</span>
          </button>
        </div>

        <ThreeViewport
          label="3D Knowledge Book illustrating OCTA237 JAMB UTME subjects and curriculum"
          heightClassName="h-[290px] sm:h-[330px]"
          fallback={fallbackBookView}
          mountScene={mountScene}
          footerHint="Drag gently to rotate · Click the book or toggle button to open"
          variant="dark"
        />

        {/* Revealed JAMB Subject Selector when Book is Open */}
        {bookOpen ? (
          <div className="mt-3 rounded-xl border border-white/15 bg-white/10 p-3.5 text-white">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#A5F3FC]">
                Supported JAMB Subjects Inside Book
              </span>
              <a
                href="#subjects"
                onClick={(e) => {
                  if (onExploreSubject) {
                    e.preventDefault();
                    onExploreSubject(selectedSubject.id);
                    const reduced =
                      typeof window !== 'undefined' &&
                      typeof window.matchMedia === 'function' &&
                      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                    document
                      .getElementById('subjects')
                      ?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
                  }
                }}
                className="inline-flex items-center gap-1 text-xs font-bold text-[var(--color-brand-amber)] hover:underline whitespace-nowrap"
              >
                <span>Explore {selectedSubject.code} pathways</span>
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </div>

            <div
              className="mt-2.5 flex flex-wrap gap-1.5"
              role="group"
              aria-label="Subjects inside Knowledge Book"
            >
              {activeSubjects.slice(0, 6).map((subj) => {
                const isActive = subj.id === selectedSubject.id;
                return (
                  <button
                    key={subj.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => handleSelectSubject(subj)}
                    className={`min-h-[36px] rounded-lg border px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
                      isActive
                        ? 'border-[var(--color-brand-cyan)] bg-[var(--color-brand-cyan)] text-[var(--color-brand-navy)] font-bold'
                        : 'border-white/20 bg-[var(--color-brand-navy)]/70 text-[#E2E8F0] hover:border-white/45 hover:text-white'
                    }`}
                  >
                    {subj.name}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
