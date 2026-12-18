import { ArrowLeft } from 'lucide-react';
import { PUBLIC_INFO_PAGES, type PublicInfoKind } from './landing-data.ts';

interface PublicInfoViewProps {
  readonly kind: PublicInfoKind;
  readonly onBackHome: () => void;
}

export function PublicInfoView({ kind, onBackHome }: PublicInfoViewProps) {
  const page = PUBLIC_INFO_PAGES[kind];

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
      <a
        href="/"
        onClick={(e) => {
          e.preventDefault();
          onBackHome();
        }}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent hover:underline"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <span>Back to OCTA237 home</span>
      </a>

      <div className="mt-6 rounded-2xl border border-rule bg-surface p-6 shadow-[var(--shadow-gloss)] sm:p-8">
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">
          {page.title}
        </h1>
        <p className="mt-3 text-base leading-relaxed text-muted">{page.subtitle}</p>

        <div className="mt-8 space-y-6 border-t border-rule pt-6">
          {page.sections.map((section) => (
            <section key={section.heading}>
              <h2 className="font-display text-lg font-semibold text-ink">{section.heading}</h2>
              <p className="mt-2 text-sm leading-relaxed text-ink-secondary">{section.body}</p>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
