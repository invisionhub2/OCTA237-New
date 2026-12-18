import {
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Layers,
  ShieldCheck,
  Target,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { SubscriptionPlan } from '../../../domain/billing/entities.ts';
import { useBrowserServices } from '../../context/BrowserServicesContext.tsx';
import type { PublicAuthViewKind, WorkspaceRoute } from '../../routing/workspace-routes.ts';
import { ClosingBookSection } from './ClosingBookSection.tsx';
import { HeroCbtPreview } from './HeroCbtPreview.tsx';
import { PerformanceShowcase } from './PerformanceShowcase.tsx';
import { ProgressJourneySection } from './ProgressJourneySection.tsx';
import { SubjectDiscoveryUniverse } from './SubjectDiscoveryUniverse.tsx';
import {
  FALLBACK_JAMB_SUBJECTS,
  HOW_IT_WORKS_STEPS,
  LANDING_FAQS,
  type FallbackSubjectSummary,
  type PublicInfoKind,
} from './landing-data.ts';

interface LandingSectionsProps {
  readonly subjects: readonly FallbackSubjectSummary[];
  readonly subjectsLoading: boolean;
  readonly activeSubjectId: string;
  readonly onSelectSubjectId: (subjectId: string) => void;
  readonly isAuthenticated: boolean;
  readonly canPractice: boolean;
  readonly canBilling: boolean;
  readonly onNavigateWorkspace: (
    route: WorkspaceRoute,
    context?: { readonly subjectId?: string | null },
  ) => void;
  readonly onNavigateAuth: (authView: PublicAuthViewKind) => void;
  readonly onNavigateInfo: (info: PublicInfoKind) => void;
}

const HERO_STUDENT_IMAGE = '/src/assets/images/hero_nigerian_student_1797509227839.jpg';
const LIBRARY_IMAGE_SRC = '/src/assets/images/study_library_session_1797509227762.jpg';

function formatNairaPrice(priceNgnKobo: number): string {
  if (priceNgnKobo <= 0) {
    return '₦0';
  }
  const naira = Math.round(priceNgnKobo / 100);
  return `₦${naira.toLocaleString('en-NG')}`;
}

export function LandingSections({
  subjects,
  subjectsLoading,
  activeSubjectId,
  onSelectSubjectId,
  isAuthenticated,
  canPractice,
  canBilling,
  onNavigateWorkspace,
  onNavigateAuth,
  onNavigateInfo,
}: LandingSectionsProps) {
  const { billing } = useBrowserServices();

  const [plans, setPlans] = useState<readonly SubscriptionPlan[] | null>(null);
  const [plansLoading, setPlansLoading] = useState(true);
  const [plansError, setPlansError] = useState<string | null>(null);

  const [openFaqId, setOpenFaqId] = useState<string | null>(LANDING_FAQS[0]?.id ?? null);
  const [libraryImgFailed, setLibraryImgFailed] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const loadPlans = useCallback(() => {
    setPlansLoading(true);
    setPlansError(null);
    void billing
      .listBillingPlans()
      .then((items) => {
        setPlans(items.filter((p) => p.isActive));
      })
      .catch(() => {
        setPlans(null);
        setPlansError('Subscription plans are temporarily unavailable.');
      })
      .finally(() => {
        setPlansLoading(false);
      });
  }, [billing]);

  useEffect(() => {
    let cancelled = false;
    void billing
      .listBillingPlans()
      .then((items) => {
        if (!cancelled) {
          setPlans(items.filter((p) => p.isActive));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPlans(null);
          setPlansError('Subscription plans are temporarily unavailable.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setPlansLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [billing]);

  const handlePlanAction = () => {
    if (isAuthenticated && canBilling) {
      onNavigateWorkspace('billing');
      return;
    }
    onNavigateAuth('register');
  };

  const activeSubjectsList = subjects.length > 0 ? subjects : FALLBACK_JAMB_SUBJECTS;

  return (
    <>
      {/* SECTION 2 — PRODUCT VALUE PROPOSITION (ATMOSPHERIC GRADIENT BAND) */}
      <section
        aria-labelledby="value-prop-heading"
        className="glow-grad-atmospheric border-t border-rule py-16 text-ink sm:py-24"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-3xl text-center">
            <h2
              id="value-prop-heading"
              className="font-display text-2xl font-bold tracking-tight text-ink sm:text-4xl"
            >
              A smarter way to prepare for JAMB.
            </h2>
            <p className="mt-4 text-base leading-relaxed text-ink-secondary sm:text-lg">
              Move beyond random past-question cramming. OCTA237 connects timed CBT practice,
              syllabus objectives, explanations, and topic analytics into one focused study rhythm.
            </p>
          </div>

          <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="glow-glass-light rounded-2xl p-6">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-tint text-accent">
                <Layers className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="mt-4 font-display text-base font-bold text-ink">
                Syllabus-Aligned Structure
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
                Every question maps cleanly to official UTME subjects, topics, and difficulty
                levels.
              </p>
            </div>

            <div className="glow-glass-light rounded-2xl p-6">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-tint text-accent">
                <Clock className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="mt-4 font-display text-base font-bold text-ink">
                Realistic CBT Pacing
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
                Practise under authentic timed conditions with question grids, flagging, and
                calculator tools.
              </p>
            </div>

            <div className="glow-glass-light rounded-2xl p-6">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-state-published-tint text-state-published">
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="mt-4 font-display text-base font-bold text-ink">
                Clear Answer Explanations
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
                Understand the formula, rule, or reasoning behind each option right after you
                submit.
              </p>
            </div>

            <div className="glow-glass-light rounded-2xl p-6">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-tint text-accent">
                <Target className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="mt-4 font-display text-base font-bold text-ink">
                Focused Topic Mastery
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
                Pinpoint low-accuracy topics immediately so evening study hours go where they count.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 3 — INTERACTIVE CBT PRACTICE DEMONSTRATION & PARTS 5 & 6 (PURE WHITE BAND) */}
      <section
        id="cbt-demo"
        aria-labelledby="cbt-demo-heading"
        className="border-t border-rule bg-surface py-16 text-ink sm:py-24"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-3xl text-center">
            <p className="text-xs font-bold uppercase tracking-wider text-accent">
              Interactive CBT Preview
            </p>
            <h2
              id="cbt-demo-heading"
              className="mt-2 font-display text-2xl font-bold tracking-tight text-ink sm:text-4xl"
            >
              Experience the examination before examination day.
            </h2>
            <p className="mt-4 text-base leading-relaxed text-ink-secondary sm:text-lg">
              Explore the way OCTA237 helps you practise, manage your time and understand your
              answers.
            </p>
          </div>

          <div className="mt-10">
            <HeroCbtPreview onNavigateAuth={onNavigateAuth} />
          </div>

          {/* Part 6 Dedicated Sub-Band */}
          <div className="mt-12 rounded-2xl border border-rule bg-surface-subtle/70 p-6 sm:p-8">
            <div className="max-w-3xl">
              <p className="text-xs font-bold uppercase tracking-wider text-state-published">
                Part 6 · Immediate Learning Feedback
              </p>
              <h3 className="mt-1 font-display text-xl font-bold text-ink sm:text-2xl">
                Every answer teaches you something.
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-secondary sm:text-base">
                Whether you choose correctly or need to review an option, OCTA237 instantly breaks
                down formulas, grammar rules, and step-by-step reasoning so gaps are closed
                permanently.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 4 — SUBJECT & CURRICULUM DISCOVERY UNIVERSE (PART 4) */}
      <SubjectDiscoveryUniverse
        subjects={subjects}
        subjectsLoading={subjectsLoading}
        activeSubjectId={activeSubjectId}
        onSelectSubjectId={onSelectSubjectId}
        canPractice={canPractice}
        onNavigateWorkspace={onNavigateWorkspace}
      />

      {/* SECTION 5 — PROGRESS JOURNEY SECTION (PART 7) */}
      <ProgressJourneySection />

      {/* SECTION 6 — ANALYTICS & WEAK TOPIC SHOWCASE (PART 8) */}
      <PerformanceShowcase />

      {/* SECTION 7 — HOW OCTA237 WORKS & PART 9 ("A clear journey from practice to progress.") */}
      <section
        id="how-it-works"
        aria-labelledby="how-it-works-heading"
        className="glow-dark-surface glow-grad-brand border-t border-white/15 py-16 text-white sm:py-24"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl">
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--color-brand-amber)]">
              Part 9 · Structured Workflow
            </p>
            <h2
              id="how-it-works-heading"
              className="mt-2 font-display text-2xl font-bold tracking-tight text-white sm:text-4xl"
            >
              A clear journey from practice to progress.
            </h2>
            <p className="mt-4 text-base leading-relaxed text-[#E2E8F0] sm:text-lg">
              Four structured stages connect your daily practice to clearer understanding before
              examination day.
            </p>
          </div>

          <div className="mt-12 grid gap-10 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-7">
              <ol className="grid gap-5 sm:grid-cols-2">
                {HOW_IT_WORKS_STEPS.map((step) => (
                  <li key={step.number} className="glow-glass-dark rounded-2xl p-5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-xl font-bold text-[var(--color-brand-amber)] tabular-nums">
                        {step.number}
                      </span>
                      <span className="text-xs font-medium text-[#CBD5E1]">
                        {step.previewLabel}
                      </span>
                    </div>
                    <h3 className="mt-2 font-display text-lg font-bold text-white">{step.title}</h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-[#E2E8F0]">
                      {step.description}
                    </p>
                    <p className="mt-3 border-t border-white/15 pt-2.5 font-mono text-xs text-[#A5F3FC]">
                      {step.previewDetail}
                    </p>
                  </li>
                ))}
              </ol>
            </div>

            <div className="lg:col-span-5">
              <div className="glow-glass-dark overflow-hidden rounded-2xl">
                {!libraryImgFailed ? (
                  <img
                    src={LIBRARY_IMAGE_SRC}
                    alt="Two Nigerian students reviewing notebooks and laptop practice questions at a quiet library table"
                    referrerPolicy="no-referrer"
                    width={800}
                    height={600}
                    onError={() => setLibraryImgFailed(true)}
                    className="aspect-[4/3] w-full object-cover"
                  />
                ) : (
                  <div className="flex aspect-[4/3] w-full flex-col items-center justify-center bg-[var(--color-brand-navy)] p-8 text-center">
                    <BookOpen
                      className="h-10 w-10 text-[var(--color-brand-amber)]"
                      aria-hidden="true"
                    />
                    <p className="mt-3 font-display text-base font-semibold text-white">
                      Structured Examination Study
                    </p>
                  </div>
                )}
                <div className="border-t border-white/15 p-5">
                  <p className="text-sm font-bold text-white">
                    Built for consistent solo and group revision
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-[#CBD5E1]">
                    Review syllabus objectives, drill weak areas, and pick up from your previous
                    session on desktop or mobile.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 8 — PART 10 FEATURES & STORYTELLING + TRUST */}
      <section
        id="features"
        aria-labelledby="features-heading"
        className="glow-grad-atmospheric border-t border-rule py-16 text-ink sm:py-24"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="grid items-center gap-10 lg:grid-cols-12">
            <div className="lg:col-span-6">
              <p className="text-xs font-bold uppercase tracking-wider text-accent">
                Part 10 · Student-Focused Visual Identity
              </p>
              <h2
                id="features-heading"
                className="mt-2 font-display text-2xl font-bold tracking-tight text-ink sm:text-4xl"
              >
                Designed for real Nigerian UTME candidates.
              </h2>
              <p className="mt-4 text-base leading-relaxed text-ink-secondary">
                OCTA237 combines Pass.ng&apos;s relatable student photography and examination
                context with Magoosh&apos;s clean product hierarchy and purposeful learning design.
              </p>
            </div>

            <div className="overflow-hidden rounded-2xl border border-rule bg-surface p-2 shadow-[var(--shadow-elevated)] lg:col-span-6">
              {!heroImgFailed ? (
                <img
                  src={HERO_STUDENT_IMAGE}
                  alt="Focused Nigerian student writing notes at a desk beside a laptop under a warm study lamp"
                  referrerPolicy="no-referrer"
                  width={960}
                  height={720}
                  onError={() => setHeroImgFailed(true)}
                  className="aspect-[4/3] w-full rounded-xl object-cover"
                />
              ) : (
                <div className="flex aspect-[4/3] w-full flex-col items-center justify-center rounded-xl bg-accent-tint p-8 text-center text-accent">
                  <BookOpen className="h-10 w-10" aria-hidden="true" />
                  <p className="mt-3 font-display text-base font-bold">Focused Study Environment</p>
                </div>
              )}
            </div>
          </div>

          <div className="mt-12 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            <div className="glow-glass-light rounded-2xl p-6">
              <h3 className="font-display text-lg font-bold text-ink">Structured Practice</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
                Drill questions by subject, syllabus topic, and difficulty level.
              </p>
            </div>
            <div className="glow-glass-light rounded-2xl p-6">
              <h3 className="font-display text-lg font-bold text-ink">Clear Explanations</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
                Read step-by-step solutions right after submitting each answer.
              </p>
            </div>
            <div className="glow-glass-light rounded-2xl p-6">
              <h3 className="font-display text-lg font-bold text-ink">Performance Analytics</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
                Track your accuracy and identify low-scoring topics instantly.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* CANDIDATE TRUST COMMITMENT */}
      <section
        aria-labelledby="testimonials-heading"
        className="border-t border-rule bg-surface py-16 text-ink sm:py-20"
      >
        <div className="mx-auto max-w-4xl px-4 text-center sm:px-6 lg:px-8">
          <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-accent">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            <span>Candidate Feedback Commitment</span>
          </div>
          <h2
            id="testimonials-heading"
            className="mt-2 font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl"
          >
            Every preparation journey is different.
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-ink-secondary">
            Verified student feedback and UTME candidate reflections will be published here once
            submitted and verified through completed examination cycles. OCTA237 never publishes
            fabricated scores, unverified quotes, or synthetic ratings.
          </p>
        </div>
      </section>

      {/* SECTION 9 — PRICING SECTION */}
      <section
        id="pricing"
        aria-labelledby="pricing-heading"
        className="glow-grad-atmospheric border-t border-rule py-16 text-ink sm:py-24"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-wider text-accent">
              Subscription Plans
            </p>
            <h2
              id="pricing-heading"
              className="mt-2 font-display text-2xl font-bold tracking-tight text-ink sm:text-4xl"
            >
              Start with the plan that fits your preparation.
            </h2>
            <p className="mt-4 text-base leading-relaxed text-ink-secondary sm:text-lg">
              Begin with daily CBT practice and core topic mastery. All plans below are loaded
              directly from OCTA237&apos;s active subscription catalogue.
            </p>
          </div>

          {plansLoading ? (
            <div
              role="status"
              aria-label="Loading subscription plans"
              className="mt-10 grid gap-6 lg:grid-cols-3"
            >
              {[1, 2, 3].map((slot) => (
                <div key={slot} className="h-64 rounded-2xl border border-rule bg-surface p-6">
                  <div className="h-5 w-32 rounded bg-surface-subtle" />
                  <div className="mt-4 h-8 w-24 rounded bg-surface-subtle" />
                  <div className="mt-4 h-4 w-full rounded bg-surface-subtle" />
                </div>
              ))}
            </div>
          ) : plansError || !plans || plans.length === 0 ? (
            <div className="mt-10 rounded-2xl border border-rule bg-surface p-6 shadow-[var(--shadow-surface)]">
              <p className="text-base font-bold text-ink">
                {plansError ?? 'Subscription plans are currently unconfigured.'}
              </p>
              <p className="mt-2 text-sm text-ink-secondary">
                Create a free student account to start exploring public subjects and view available
                plans inside the application.
              </p>
              <div className="mt-4 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={loadPlans}
                  className="inline-flex min-h-[42px] items-center justify-center rounded-lg border border-rule-strong bg-white px-4 py-2 text-sm font-semibold text-ink hover:bg-surface-subtle"
                >
                  Retry loading plans
                </button>
                <a
                  href="/signup"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigateAuth('register');
                  }}
                  className="glow-grad-achievement inline-flex min-h-[42px] items-center justify-center rounded-lg px-4 py-2 text-sm font-bold text-[var(--color-brand-navy)] hover:brightness-105"
                >
                  Start Practising Free
                </a>
              </div>
            </div>
          ) : (
            <div className="mt-10 grid gap-6 lg:grid-cols-3">
              {plans.map((plan) => {
                const isRecommended = plan.code === 'utme_pro';
                return (
                  <article
                    key={plan.id}
                    className={`flex flex-col justify-between rounded-2xl p-6 ${
                      isRecommended
                        ? 'glow-dark-surface glow-grad-learning border border-white/20 text-white shadow-[var(--shadow-elevated)]'
                        : 'border border-rule bg-surface text-ink shadow-[var(--shadow-surface)]'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <h3
                          className={`font-display text-lg font-bold ${
                            isRecommended ? 'text-white' : 'text-ink'
                          }`}
                        >
                          {plan.name}
                        </h3>
                        {isRecommended ? (
                          <span className="rounded-md bg-[var(--color-brand-amber)] px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[var(--color-brand-navy)]">
                            Most popular
                          </span>
                        ) : null}
                      </div>

                      <div className="mt-4 flex items-baseline gap-2">
                        <span
                          className={`font-display text-3xl font-bold tabular-nums ${
                            isRecommended ? 'text-white' : 'text-ink'
                          }`}
                        >
                          {formatNairaPrice(plan.priceNgnKobo)}
                        </span>
                        <span
                          className={`text-xs ${isRecommended ? 'text-white/80' : 'text-muted'}`}
                        >
                          / {plan.billingIntervalDays} days
                        </span>
                      </div>

                      <p
                        className={`mt-3 text-sm leading-relaxed ${
                          isRecommended ? 'text-white/90' : 'text-ink-secondary'
                        }`}
                      >
                        {plan.description}
                      </p>

                      <ul
                        className={`mt-6 space-y-2.5 border-t pt-5 text-sm ${
                          isRecommended
                            ? 'border-white/15 text-white'
                            : 'border-rule text-ink-secondary'
                        }`}
                      >
                        <li className="flex items-start gap-2">
                          <Check
                            className={`mt-0.5 h-4 w-4 shrink-0 ${
                              isRecommended
                                ? 'text-[var(--color-brand-cyan)]'
                                : 'text-state-published'
                            }`}
                            aria-hidden="true"
                          />
                          <span className="tabular-nums">
                            {plan.dailyCbtSessionLimit} daily CBT practice sessions
                          </span>
                        </li>
                        <li className="flex items-start gap-2">
                          <Check
                            className={`mt-0.5 h-4 w-4 shrink-0 ${
                              isRecommended
                                ? 'text-[var(--color-brand-cyan)]'
                                : 'text-state-published'
                            }`}
                            aria-hidden="true"
                          />
                          <span className="tabular-nums">
                            Up to {plan.maxOfflinePacks} offline subject{' '}
                            {plan.maxOfflinePacks === 1 ? 'pack' : 'packs'}
                          </span>
                        </li>
                        {plan.includesMasteryEngine ? (
                          <li className="flex items-start gap-2">
                            <Check
                              className={`mt-0.5 h-4 w-4 shrink-0 ${
                                isRecommended
                                  ? 'text-[var(--color-brand-cyan)]'
                                  : 'text-state-published'
                              }`}
                              aria-hidden="true"
                            />
                            <span>Weak-topic mastery tracking</span>
                          </li>
                        ) : null}
                        {plan.includesPredictions ? (
                          <li className="flex items-start gap-2">
                            <Check
                              className={`mt-0.5 h-4 w-4 shrink-0 ${
                                isRecommended
                                  ? 'text-[var(--color-brand-cyan)]'
                                  : 'text-state-published'
                              }`}
                              aria-hidden="true"
                            />
                            <span>Historical topic pattern insights</span>
                          </li>
                        ) : null}
                      </ul>
                    </div>

                    <div className="mt-6 pt-2">
                      <button
                        type="button"
                        onClick={handlePlanAction}
                        className={`inline-flex min-h-[44px] w-full items-center justify-center rounded-lg px-4 py-2.5 text-sm font-bold transition-all ${
                          isRecommended
                            ? 'glow-grad-achievement text-[var(--color-brand-navy)] hover:brightness-105'
                            : 'border border-rule-strong bg-surface-subtle text-ink hover:border-accent hover:bg-accent-tint'
                        }`}
                      >
                        {isAuthenticated && canBilling
                          ? `Manage ${plan.name}`
                          : plan.priceNgnKobo === 0
                            ? 'Start Practising Free'
                            : `Choose ${plan.name}`}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* SECTION 10 — FAQ ACCORDION */}
      <section
        id="faq"
        aria-labelledby="faq-heading"
        className="border-t border-rule bg-surface py-16 text-ink sm:py-24"
      >
        <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-wider text-accent">
              Common Questions
            </p>
            <h2
              id="faq-heading"
              className="mt-2 font-display text-2xl font-bold tracking-tight text-ink sm:text-4xl"
            >
              Questions about getting started?
            </h2>
          </div>

          <div className="mt-10 space-y-3">
            {LANDING_FAQS.map((item) => {
              const isOpen = openFaqId === item.id;
              const panelId = `faq-panel-${item.id}`;
              return (
                <div
                  key={item.id}
                  className="rounded-xl border border-rule bg-surface-subtle/50 transition-colors"
                >
                  <h3>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={panelId}
                      onClick={() => setOpenFaqId(isOpen ? null : item.id)}
                      className="flex min-h-[56px] w-full items-center justify-between gap-4 px-5 py-4 text-left text-base font-bold text-ink"
                    >
                      <span>{item.question}</span>
                      {isOpen ? (
                        <ChevronUp className="h-5 w-5 shrink-0 text-accent" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
                      )}
                    </button>
                  </h3>
                  {isOpen ? (
                    <div
                      id={panelId}
                      className="rounded-b-xl border-t border-rule bg-white px-5 py-4 text-sm leading-relaxed text-ink-secondary"
                    >
                      {item.answer}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* SECTION 11 — FINAL CONVERSION SECTION & CLOSING 3D KNOWLEDGE BOOK (PART 11) */}
      <section
        aria-labelledby="closing-cta-heading"
        className="glow-dark-surface glow-grad-brand border-t border-white/15 py-16 text-white sm:py-24"
      >
        <div className="mx-auto max-w-4xl px-4 text-center sm:px-6 lg:px-8">
          <p className="font-mono text-xs font-semibold text-[#A5F3FC]">
            Part 11 · The Learning Universe Convergence
          </p>
          <h2
            id="closing-cta-heading"
            className="mt-2 font-display text-2xl font-bold tracking-tight text-white sm:text-4xl"
          >
            Your preparation journey starts with one question.
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-[#E2E8F0]">
            Take the first step. Start practising, understand your progress and make every study
            session count.
          </p>

          <ClosingBookSection subjects={activeSubjectsList} />

          <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
            <a
              href={isAuthenticated && canPractice ? '/cbt' : '/signup'}
              onClick={(e) => {
                e.preventDefault();
                if (isAuthenticated && canPractice) {
                  onNavigateWorkspace('cbt');
                } else {
                  onNavigateAuth('register');
                }
              }}
              className="glow-grad-achievement inline-flex min-h-[48px] items-center justify-center rounded-lg px-6 py-3 text-sm font-bold text-[var(--color-brand-navy)] whitespace-nowrap shadow-[var(--shadow-gloss-dark)] transition-all hover:brightness-105"
            >
              {isAuthenticated && canPractice ? 'Open Practice & CBT' : 'Start Practising Free'}
            </a>
            {!isAuthenticated ? (
              <a
                href="/login"
                onClick={(e) => {
                  e.preventDefault();
                  onNavigateAuth('login');
                }}
                className="inline-flex min-h-[48px] items-center justify-center rounded-lg border border-white/25 bg-white/10 px-6 py-3 text-sm font-semibold text-white whitespace-nowrap backdrop-blur-sm transition-colors hover:bg-white/20"
              >
                Log In
              </a>
            ) : null}
          </div>
        </div>
      </section>

      {/* QUIET FOOTER (MIDNIGHT NAVY) */}
      <footer className="glow-dark-surface border-t border-white/15 bg-[var(--color-brand-navy)] py-12 text-white">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <p className="font-display text-lg font-bold tracking-tight text-white">OCTA237</p>
              <p className="mt-2 text-sm leading-relaxed text-[#CBD5E1]">
                JAMB Examination Intelligence and structured CBT preparation built for clarity and
                steady progress.
              </p>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-white">Prepare</h3>
              <ul className="mt-3 space-y-2 text-sm text-[#CBD5E1]">
                <li>
                  <a href="/#cbt-demo" className="hover:text-white">
                    CBT Preview
                  </a>
                </li>
                <li>
                  <a
                    href="/subjects"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigateWorkspace('subjects');
                    }}
                    className="hover:text-white"
                  >
                    Subjects &amp; Syllabi
                  </a>
                </li>
                <li>
                  <a href="/#analytics" className="hover:text-white">
                    Analytics Preview
                  </a>
                </li>
                <li>
                  <a href="/#pricing" className="hover:text-white">
                    Pricing
                  </a>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
                Platform
              </h3>
              <ul className="mt-3 space-y-2 text-sm text-[#CBD5E1]">
                <li>
                  <a href="/#how-it-works" className="hover:text-white">
                    How It Works
                  </a>
                </li>
                <li>
                  <a href="/#features" className="hover:text-white">
                    Features
                  </a>
                </li>
                <li>
                  <a href="/#faq" className="hover:text-white">
                    FAQ
                  </a>
                </li>
                <li>
                  <a
                    href="/login"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigateAuth('login');
                    }}
                    className="hover:text-white"
                  >
                    Log In
                  </a>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-white">Company</h3>
              <ul className="mt-3 space-y-2 text-sm text-[#CBD5E1]">
                <li>
                  <a
                    href="/about"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigateInfo('about');
                    }}
                    className="hover:text-white"
                  >
                    About
                  </a>
                </li>
                <li>
                  <a
                    href="/contact"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigateInfo('contact');
                    }}
                    className="hover:text-white"
                  >
                    Contact
                  </a>
                </li>
                <li>
                  <a
                    href="/privacy"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigateInfo('privacy');
                    }}
                    className="hover:text-white"
                  >
                    Privacy
                  </a>
                </li>
                <li>
                  <a
                    href="/terms"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigateInfo('terms');
                    }}
                    className="hover:text-white"
                  >
                    Terms
                  </a>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-10 border-t border-white/15 pt-6 text-xs text-[#CBD5E1]">
            <p>© 2026 OCTA237. All rights reserved.</p>
          </div>
        </div>
      </footer>
    </>
  );
}
