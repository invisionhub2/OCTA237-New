import { Menu, X } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { Permission } from '../../../domain/auth/rbac.ts';
import type { SubjectWithVersionSummary } from '../../../domain/curriculum/entities.ts';
import { useBrowserServices } from '../../context/BrowserServicesContext.tsx';
import type { PublicAuthViewKind, WorkspaceRoute } from '../../routing/workspace-routes.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { HeroComposition } from './HeroComposition.tsx';
import { LandingSections } from './LandingSections.tsx';
import {
  FALLBACK_JAMB_SUBJECTS,
  type FallbackSubjectSummary,
  type PublicInfoKind,
} from './landing-data.ts';

interface LandingPageProps {
  readonly defaultDashboardRoute: WorkspaceRoute;
  readonly onNavigateWorkspace: (
    route: WorkspaceRoute,
    context?: { readonly subjectId?: string | null },
  ) => void;
  readonly onNavigateAuth: (authView: PublicAuthViewKind) => void;
  readonly onNavigateInfo: (info: PublicInfoKind) => void;
  readonly onLogout: () => Promise<void>;
}

const HEADER_ANCHORS = [
  { label: 'How It Works', href: '#how-it-works' },
  { label: 'Features', href: '#features' },
  { label: 'Subjects', href: '#subjects' },
  { label: 'Pricing', href: '#pricing' },
] as const;

export function LandingPage({
  defaultDashboardRoute,
  onNavigateWorkspace,
  onNavigateAuth,
  onNavigateInfo,
  onLogout,
}: LandingPageProps) {
  const { user, can } = useAuth();
  const { curriculum } = useBrowserServices();
  const prefersReducedMotion = useReducedMotion();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mobileMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const mainRef = useRef<HTMLElement>(null);

  const [subjects, setSubjects] =
    useState<readonly FallbackSubjectSummary[]>(FALLBACK_JAMB_SUBJECTS);
  const [subjectsLoading, setSubjectsLoading] = useState(true);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>(
    FALLBACK_JAMB_SUBJECTS[0]?.id ?? 'subj-eng',
  );

  const canPractice = can(Permission.EXAM_PRACTICE);
  const canBilling = can(Permission.BILLING_READ_OWN);

  useEffect(() => {
    let cancelled = false;
    void curriculum
      .listSubjects({ limit: 20 })
      .then((page) => {
        if (cancelled) {
          return;
        }
        const activeItems = page.items.filter((item: SubjectWithVersionSummary) => item.isActive);
        if (activeItems.length > 0) {
          const mapped: FallbackSubjectSummary[] = activeItems.map((item) => ({
            id: item.id,
            code: item.code,
            name: item.name,
            description: item.description,
            publishedTopicCount: item.publishedTopicCount,
            publishedVersionId: item.publishedVersionId ?? null,
          }));
          setSubjects(mapped);
          setSelectedSubjectId((prevId) => {
            if (mapped.some((m) => m.id === prevId)) {
              return prevId;
            }
            const prevFallback = FALLBACK_JAMB_SUBJECTS.find((f) => f.id === prevId);
            const codeMatch = prevFallback
              ? mapped.find((m) => m.code === prevFallback.code)
              : undefined;
            return codeMatch?.id ?? mapped[0]!.id;
          });
        }
      })
      .catch(() => {
        // Retain honest 6 seeded JAMB subjects as fallback when backend is offline
      })
      .finally(() => {
        if (!cancelled) {
          setSubjectsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [curriculum]);

  useEffect(() => {
    if (!mobileNavOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileNavOpen(false);
        mobileMenuTriggerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileNavOpen]);

  return (
    <div className="min-h-screen overflow-x-clip bg-canvas text-ink">
      <a
        href="#main-content"
        onClick={(e) => {
          e.preventDefault();
          mainRef.current?.focus();
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-[var(--color-brand-amber)] focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-[var(--color-brand-navy)]"
      >
        Skip to main content
      </a>

      {/* STICKY TRANSLUCENT NAVY GLASS HEADER */}
      <header className="glow-dark-surface sticky top-0 z-30 border-b border-white/15 bg-[var(--color-brand-navy)]/92 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
          <a
            href="/"
            className="font-display text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            OCTA237
          </a>

          <nav aria-label="Primary navigation" className="hidden items-center gap-6 md:flex">
            {HEADER_ANCHORS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="text-sm font-medium text-[#CBD5E1] whitespace-nowrap shrink-0 transition-colors hover:text-white"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="hidden items-center gap-3 shrink-0 md:flex">
            {user ? (
              <>
                <button
                  type="button"
                  onClick={() => onNavigateWorkspace(defaultDashboardRoute)}
                  className="glow-grad-achievement inline-flex min-h-[40px] items-center justify-center rounded-lg px-4 py-2 text-sm font-bold text-[var(--color-brand-navy)] whitespace-nowrap shrink-0 transition-all hover:brightness-105"
                >
                  Open dashboard
                </button>
                <button
                  type="button"
                  onClick={() => void onLogout()}
                  className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-white/25 px-3.5 py-2 text-sm font-semibold text-white whitespace-nowrap shrink-0 hover:bg-white/10"
                >
                  Sign out
                </button>
              </>
            ) : (
              <>
                <a
                  href="/login"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigateAuth('login');
                  }}
                  className="inline-flex min-h-[40px] items-center justify-center px-3 py-2 text-sm font-semibold text-white whitespace-nowrap shrink-0 hover:text-[var(--color-brand-amber)]"
                >
                  Log In
                </a>
                <a
                  href="/signup"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigateAuth('register');
                  }}
                  className="glow-grad-achievement inline-flex min-h-[40px] items-center justify-center rounded-lg px-4 py-2 text-sm font-bold text-[var(--color-brand-navy)] whitespace-nowrap shrink-0 transition-all hover:brightness-105"
                >
                  Start Practising Free
                </a>
              </>
            )}
          </div>

          <button
            ref={mobileMenuTriggerRef}
            type="button"
            aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileNavOpen}
            aria-controls="landing-mobile-menu"
            onClick={() => setMobileNavOpen((prev) => !prev)}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-white/25 text-white md:hidden"
          >
            {mobileNavOpen ? (
              <X className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Menu className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
        </div>

        {/* Mobile Drawer Menu */}
        {mobileNavOpen ? (
          <div
            id="landing-mobile-menu"
            className="border-t border-white/15 bg-[var(--color-brand-navy)] px-4 py-4 md:hidden"
          >
            <nav aria-label="Mobile navigation" className="flex flex-col gap-1">
              {HEADER_ANCHORS.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileNavOpen(false)}
                  className="flex min-h-[44px] items-center rounded-lg px-3 text-sm font-medium text-white hover:bg-white/10"
                >
                  {item.label}
                </a>
              ))}
            </nav>
            <div className="mt-4 flex flex-col gap-2.5 border-t border-white/15 pt-4">
              {user ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileNavOpen(false);
                      onNavigateWorkspace(defaultDashboardRoute);
                    }}
                    className="glow-grad-achievement inline-flex min-h-[44px] w-full items-center justify-center rounded-lg px-4 py-2 text-sm font-bold text-[var(--color-brand-navy)]"
                  >
                    Open dashboard
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileNavOpen(false);
                      void onLogout();
                    }}
                    className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg border border-white/25 px-4 py-2 text-sm font-semibold text-white"
                  >
                    Sign out
                  </button>
                </>
              ) : (
                <>
                  <a
                    href="/login"
                    onClick={(e) => {
                      e.preventDefault();
                      setMobileNavOpen(false);
                      onNavigateAuth('login');
                    }}
                    className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg border border-white/25 px-4 py-2 text-sm font-semibold text-white"
                  >
                    Log In
                  </a>
                  <a
                    href="/signup"
                    onClick={(e) => {
                      e.preventDefault();
                      setMobileNavOpen(false);
                      onNavigateAuth('register');
                    }}
                    className="glow-grad-achievement inline-flex min-h-[44px] w-full items-center justify-center rounded-lg px-4 py-2 text-sm font-bold text-[var(--color-brand-navy)]"
                  >
                    Start Practising Free
                  </a>
                </>
              )}
            </div>
          </div>
        ) : null}
      </header>

      <main id="main-content" ref={mainRef} tabIndex={-1} className="focus:outline-none">
        {/* SECTION 1 — SCHOLAR GLOW BRAND GRADIENT HERO */}
        <section
          aria-labelledby="hero-heading"
          className="glow-dark-surface glow-grad-brand relative overflow-hidden py-12 text-white sm:py-16 lg:py-20"
        >
          {/* Ambient Blurred Radial Orbs (purely decorative background depth) */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -left-24 h-72 w-72 rounded-full bg-[var(--color-brand-violet)]/25 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-20 bottom-0 h-80 w-80 rounded-full bg-[var(--color-brand-cyan)]/20 blur-3xl"
          />

          <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:gap-12 lg:px-8">
            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-6"
            >
              <h1
                id="hero-heading"
                className="font-display text-[2rem] leading-[1.15] font-bold tracking-tight text-white sm:text-[2.6rem] lg:text-[2.9rem]"
              >
                Prepare smarter.{' '}
                <span className="whitespace-nowrap">
                  <span className="relative inline">
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 240 14"
                      fill="none"
                      preserveAspectRatio="none"
                      className="pointer-events-none absolute -bottom-1.5 left-0 h-3 w-full"
                    >
                      <motion.path
                        d="M3 10.5C64 4.2 158 2.8 237 8.5"
                        stroke="#22D3EE"
                        strokeWidth="3.5"
                        strokeLinecap="round"
                        initial={prefersReducedMotion ? false : { pathLength: 0, opacity: 0 }}
                        animate={{ pathLength: 1, opacity: 1 }}
                        transition={{ duration: 0.65, delay: 0.15, ease: [0.16, 1, 0.3, 1] }}
                      />
                    </svg>
                    Practise with purpose
                  </span>
                  .
                </span>{' '}
                Move closer to your goal.
              </h1>

              <p className="mt-6 max-w-xl text-base leading-relaxed text-[#E2E8F0] sm:text-[1.0625rem]">
                Your JAMB preparation should be more than answering questions. Practise by subject
                and topic, understand your performance and discover where to focus your attention
                next.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3.5">
                <a
                  href={user && canPractice ? '/cbt' : '/signup'}
                  onClick={(e) => {
                    e.preventDefault();
                    if (user && canPractice) {
                      onNavigateWorkspace('cbt');
                    } else {
                      onNavigateAuth('register');
                    }
                  }}
                  className="glow-grad-achievement inline-flex min-h-[48px] items-center justify-center rounded-lg px-6 py-3 text-sm font-bold text-[var(--color-brand-navy)] shadow-[var(--shadow-gloss-dark)] whitespace-nowrap transition-all hover:brightness-105 active:translate-y-px"
                >
                  {user && canPractice ? 'Open Practice & CBT' : 'Start Practising Free'}
                </a>
                <a
                  href="#subjects"
                  className="inline-flex min-h-[48px] items-center justify-center rounded-lg border border-white/25 bg-white/10 px-5 py-3 text-sm font-semibold text-white whitespace-nowrap backdrop-blur-sm transition-colors hover:bg-white/20"
                >
                  Explore the Learning Journey
                </a>
              </div>

              <p className="mt-4 text-xs font-medium text-[#CBD5E1]">
                Build your preparation one question at a time.
              </p>
            </motion.div>

            <div className="lg:col-span-6">
              <HeroComposition
                subjects={subjects}
                selectedSubjectId={selectedSubjectId}
                onSelectSubjectId={setSelectedSubjectId}
                onExploreSubject={setSelectedSubjectId}
              />
            </div>
          </div>
        </section>

        {/* SECTIONS 2 THROUGH FOOTER */}
        <LandingSections
          subjects={subjects}
          subjectsLoading={subjectsLoading}
          activeSubjectId={selectedSubjectId}
          onSelectSubjectId={setSelectedSubjectId}
          isAuthenticated={user !== null}
          canPractice={canPractice}
          canBilling={canBilling}
          onNavigateWorkspace={onNavigateWorkspace}
          onNavigateAuth={onNavigateAuth}
          onNavigateInfo={onNavigateInfo}
        />
      </main>
    </div>
  );
}
