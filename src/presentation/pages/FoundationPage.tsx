import { BookOpen, Layers, ShieldCheck, Terminal } from 'lucide-react';
import type { ComponentType } from 'react';

interface FoundationPillar {
  readonly code: string;
  readonly title: string;
  readonly summary: string;
  readonly reference: string;
  readonly icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
}

const FOUNDATION_PILLARS: readonly FoundationPillar[] = [
  {
    code: '01',
    title: 'Layered Clean Architecture',
    summary:
      'Strict unidirectional boundaries across domain, application, infrastructure, and presentation layers enforced by automated import rules.',
    reference: 'src/{domain,application,infrastructure,presentation}',
    icon: Layers,
  },
  {
    code: '02',
    title: 'Typed Errors & Result Contracts',
    summary:
      'Centralized AppError hierarchy with HTTP mapping, automatic redaction of non-operational faults, Result<T, E> utilities, and a root React boundary.',
    reference: 'src/domain/errors/',
    icon: ShieldCheck,
  },
  {
    code: '03',
    title: 'Strict Type Safety & Code Quality',
    summary:
      'TypeScript strict mode with unchecked index protection, ESLint flat config with React hooks rules, and Prettier formatting standards.',
    reference: 'tsconfig.json · eslint.config.js · .prettierrc',
    icon: Terminal,
  },
  {
    code: '04',
    title: 'Decisions, Conventions & Tests',
    summary:
      'Recorded architecture decisions, fail-fast environment configuration, Git commit standards, and zero-dependency native unit testing.',
    reference: 'ARCHITECTURE_DECISIONS.md · docs/CODING_CONVENTIONS.md',
    icon: BookOpen,
  },
];

interface FoundationPageProps {
  readonly appName: string;
}

export function FoundationPage({ appName }: FoundationPageProps) {
  return (
    <div className="min-h-screen bg-canvas text-ink">
      <header className="border-b border-rule">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-5 sm:px-10">
          <div className="flex items-center gap-3">
            <span
              aria-hidden={true}
              className="flex h-8 w-8 items-center justify-center bg-forest font-serif text-base font-semibold text-white"
            >
              J
            </span>
            <span className="text-sm font-medium tracking-tight text-ink">{appName}</span>
          </div>
          <span className="font-mono text-xs tracking-wider text-muted">PHASE 0 · FOUNDATION</span>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-16 sm:px-10 sm:py-24">
        <section aria-labelledby="foundation-heading" className="max-w-3xl">
          <p className="font-mono text-xs uppercase tracking-[0.18em] text-gold">
            Engineering Foundation
          </p>
          <h1
            id="foundation-heading"
            className="mt-4 font-serif text-4xl leading-[1.12] font-medium tracking-tight text-ink sm:text-5xl"
          >
            Built for rigorous examination analytics and adaptive preparation.
          </h1>
          <p className="mt-6 text-base leading-relaxed text-muted sm:text-lg">
            The core repository architecture, strict static analysis, fail-fast configuration, error
            contracts, and automated unit testing harness are established and ready for Phase 1
            domain modules.
          </p>
        </section>

        <section
          aria-label="Established engineering pillars"
          className="mt-16 grid grid-cols-1 gap-px border-y border-rule bg-rule md:grid-cols-2"
        >
          {FOUNDATION_PILLARS.map((pillar) => {
            const Icon = pillar.icon;
            return (
              <article key={pillar.code} className="bg-canvas p-8 sm:p-10">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs text-muted">{pillar.code}</span>
                  <Icon className="h-4 w-4 text-forest" aria-hidden={true} />
                </div>
                <h2 className="mt-5 font-serif text-2xl font-medium tracking-tight text-ink">
                  {pillar.title}
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-muted">{pillar.summary}</p>
                <p className="mt-6 font-mono text-xs text-forest">{pillar.reference}</p>
              </article>
            );
          })}
        </section>
      </main>
    </div>
  );
}
