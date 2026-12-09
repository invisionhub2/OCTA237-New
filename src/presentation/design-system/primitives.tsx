import { X } from 'lucide-react';
import {
  useEffect,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
}

const VARIANT_CLASSES: Readonly<Record<ButtonVariant, string>> = {
  primary:
    'bg-accent text-white hover:bg-accent-hover disabled:opacity-50 border border-transparent',
  secondary:
    'bg-surface text-ink border border-rule-strong hover:bg-surface-subtle disabled:opacity-50',
  ghost:
    'bg-transparent text-ink-secondary hover:bg-surface-subtle hover:text-ink border border-transparent disabled:opacity-50',
  danger:
    'bg-state-danger text-white hover:opacity-90 border border-transparent disabled:opacity-50',
};

const SIZE_CLASSES: Readonly<Record<ButtonSize, string>> = {
  sm: 'px-3 py-1.5 text-xs min-h-[34px]',
  md: 'px-4 py-2 text-sm min-h-[40px]',
};

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-2 rounded-[var(--radius-control)] font-medium whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...props}
    />
  );
}

interface FieldWrapperProps {
  readonly label: string;
  readonly htmlFor: string;
  readonly hint?: string;
  readonly error?: string;
  readonly required?: boolean;
  readonly children: ReactNode;
}

export function Field({ label, htmlFor, hint, error, required, children }: FieldWrapperProps) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-xs font-medium text-ink-secondary">
        {label}
        {required ? <span className="ml-0.5 text-state-danger">*</span> : null}
      </label>
      {children}
      {error ? (
        <p className="text-xs text-state-danger" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-muted">{hint}</p>
      ) : null}
    </div>
  );
}

const INPUT_BASE =
  'w-full rounded-[var(--radius-control)] border border-rule-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-muted/70 transition-colors duration-150 focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent/20 disabled:bg-surface-subtle disabled:text-muted';

export function Input({ className = '', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`${INPUT_BASE} min-h-[40px] ${className}`} {...props} />;
}

export function Select({ className = '', ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={`${INPUT_BASE} min-h-[40px] ${className}`} {...props} />;
}

export function Textarea({
  className = '',
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`${INPUT_BASE} py-2.5 ${className}`} {...props} />;
}

interface ModalProps {
  readonly open: boolean;
  readonly title: string;
  readonly description?: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly maxWidthClass?: string;
}

export function Modal({
  open,
  title,
  description,
  onClose,
  children,
  maxWidthClass = 'max-w-lg',
}: ModalProps) {
  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-heading"
    >
      <div
        className={`w-full ${maxWidthClass} max-h-[90vh] overflow-y-auto rounded-[var(--radius-surface)] border border-rule bg-surface p-6`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-rule pb-4">
          <div>
            <h2 id="modal-heading" className="text-lg font-semibold tracking-tight text-ink">
              {title}
            </h2>
            {description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-control)] text-muted transition-colors hover:bg-surface-subtle hover:text-ink"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="mt-5">{children}</div>
      </div>
    </div>
  );
}

interface InlineAlertProps {
  readonly tone: 'error' | 'success' | 'info';
  readonly message: string;
  readonly details?: readonly string[];
}

export function InlineAlert({ tone, message, details }: InlineAlertProps) {
  const toneClasses =
    tone === 'error'
      ? 'border-state-danger/30 bg-state-danger-tint text-state-danger'
      : tone === 'success'
        ? 'border-accent/25 bg-accent-tint text-accent'
        : 'border-rule bg-surface-subtle text-ink-secondary';

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`rounded-[var(--radius-control)] border px-4 py-3 text-sm ${toneClasses}`}
    >
      <p className="font-medium">{message}</p>
      {details && details.length > 0 ? (
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
          {details.map((item, idx) => (
            <li key={idx}>{item}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

interface EmptyStateProps {
  readonly title: string;
  readonly description: string;
  readonly action?: ReactNode;
}

export function EmptyState({ title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[var(--radius-surface)] border border-rule bg-surface px-6 py-16 text-center">
      <h3 className="text-base font-semibold text-ink">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm text-muted">{description}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function SkeletonRows({
  rows = 5,
  columns = 5,
}: {
  readonly rows?: number;
  readonly columns?: number;
}) {
  return (
    <div className="overflow-hidden rounded-[var(--radius-surface)] border border-rule bg-surface">
      <div className="divide-y divide-rule">
        {Array.from({ length: rows }).map((_, rIdx) => (
          <div
            key={rIdx}
            className="grid gap-4 px-5 py-3.5"
            style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
          >
            {Array.from({ length: columns }).map((__, cIdx) => (
              <div key={cIdx} className="h-4 animate-pulse rounded bg-surface-subtle" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
