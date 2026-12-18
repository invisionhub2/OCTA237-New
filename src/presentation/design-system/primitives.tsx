import { Lock, X } from 'lucide-react';
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type RefObject,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';

/* ----------------------------------------------------------------------------
 * Global Accessible Dialog Stack & Focus Management
 * -------------------------------------------------------------------------- */
interface DialogStackEntry {
  readonly token: symbol;
  readonly depth: number;
  readonly order: number;
}

const dialogStack: DialogStackEntry[] = [];
let dialogOrderSeq = 0;
let previousBodyOverflow: string | null = null;
const DialogDepthContext = createContext<number>(0);

function getTopDialogToken(): symbol | null {
  if (dialogStack.length === 0) {
    return null;
  }
  let top = dialogStack[0]!;
  for (let i = 1; i < dialogStack.length; i += 1) {
    const candidate = dialogStack[i]!;
    if (
      candidate.depth > top.depth ||
      (candidate.depth === top.depth && candidate.order > top.order)
    ) {
      top = candidate;
    }
  }
  return top.token;
}

function pushDialogToStack(token: symbol, depth: number): void {
  if (dialogStack.length === 0 && typeof document !== 'undefined') {
    previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  if (!dialogStack.some((entry) => entry.token === token)) {
    dialogOrderSeq += 1;
    dialogStack.push({ token, depth, order: dialogOrderSeq });
  }
}

function removeDialogFromStack(token: symbol): void {
  const index = dialogStack.findIndex((entry) => entry.token === token);
  if (index !== -1) {
    dialogStack.splice(index, 1);
  }
  if (dialogStack.length === 0 && typeof document !== 'undefined') {
    document.body.style.overflow = previousBodyOverflow ?? '';
    previousBodyOverflow = null;
  }
}

function isTopDialog(token: symbol): boolean {
  return getTopDialogToken() === token;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"]):not([disabled])',
].join(', ');

function isElementVisibleForFocus(element: HTMLElement): boolean {
  if (element.hasAttribute('disabled') || element.getAttribute('aria-hidden') === 'true') {
    return false;
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
  }
  return true;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    isElementVisibleForFocus,
  );
}

function useAccessibleDialogLayer({
  open,
  depth,
  onClose,
  containerRef,
  initialFocusRef,
  dismissible = true,
}: {
  readonly open: boolean;
  readonly depth: number;
  readonly onClose: () => void;
  readonly containerRef: RefObject<HTMLDivElement | null>;
  readonly initialFocusRef?: RefObject<HTMLElement | null>;
  readonly dismissible?: boolean;
}) {
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const token = Symbol('accessible-dialog');
    const previouslyFocused =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    pushDialogToStack(token, depth);

    const container = containerRef.current;
    if (container && isTopDialog(token)) {
      const target = initialFocusRef?.current;
      if (target && isElementVisibleForFocus(target)) {
        target.focus();
      } else {
        const focusables = getFocusableElements(container);
        const nonCloseTarget = focusables.find((el) => el.dataset.dialogClose !== 'true');
        const initialTarget = nonCloseTarget ?? focusables[0] ?? container;
        initialTarget.focus();
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isTopDialog(token)) {
        return;
      }
      if (event.key === 'Escape') {
        if (dismissible) {
          event.preventDefault();
          event.stopPropagation();
          onCloseRef.current();
        }
        return;
      }
      if (event.key === 'Tab') {
        const panel = containerRef.current;
        if (!panel) {
          return;
        }
        const focusables = getFocusableElements(panel);
        if (focusables.length === 0) {
          event.preventDefault();
          panel.focus();
          return;
        }
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const active = document.activeElement;

        if (event.shiftKey) {
          if (active === first || !panel.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !panel.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      removeDialogFromStack(token);
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, [open, depth, containerRef, initialFocusRef, dismissible]);
}

/* ----------------------------------------------------------------------------
 * Button (with Scholar Glow gradient & achievement variants)
 * -------------------------------------------------------------------------- */
type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'gradient' | 'amber';
type ButtonSize = 'sm' | 'md';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly ref?: Ref<HTMLButtonElement>;
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly loading?: boolean;
}

const VARIANT_CLASSES: Readonly<Record<ButtonVariant, string>> = {
  primary:
    'bg-accent text-white hover:bg-accent-hover shadow-[var(--shadow-surface)] disabled:opacity-55 border border-transparent',
  gradient:
    'glow-grad-learning text-white shadow-[var(--shadow-gloss)] hover:brightness-110 active:translate-y-px disabled:opacity-55 border border-white/15',
  amber:
    'glow-grad-achievement text-[var(--color-brand-navy)] font-bold shadow-[var(--shadow-surface)] hover:brightness-105 active:translate-y-px disabled:opacity-55 border border-[#D99B38]/40',
  secondary:
    'bg-surface text-ink border border-rule-strong hover:bg-surface-subtle hover:border-accent/40 disabled:opacity-55',
  ghost:
    'bg-transparent text-ink-secondary hover:bg-surface-subtle hover:text-ink border border-transparent disabled:opacity-55',
  danger:
    'bg-state-danger text-white hover:opacity-90 border border-transparent disabled:opacity-55',
};

const SIZE_CLASSES: Readonly<Record<ButtonSize, string>> = {
  sm: 'px-3 py-1.5 text-xs min-h-[36px]',
  md: 'px-4 py-2 text-sm min-h-[40px]',
};

export function Button({
  ref,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  className = '',
  type = 'button',
  children,
  ...props
}: ButtonProps) {
  const isDisabled = Boolean(disabled || loading);
  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center gap-2 rounded-[var(--radius-control)] font-semibold whitespace-nowrap shrink-0 transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...props}
    >
      {loading ? (
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
        />
      ) : null}
      {children}
    </button>
  );
}

/* ----------------------------------------------------------------------------
 * Scholar Glow Surface & Feedback Components
 * -------------------------------------------------------------------------- */
export function GlossyCard({
  tone = 'light',
  className = '',
  children,
}: {
  readonly tone?: 'light' | 'dark' | 'gradient';
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const surfaceClass =
    tone === 'dark'
      ? 'glow-glass-dark text-white'
      : tone === 'gradient'
        ? 'glow-grad-learning text-white border border-white/15 shadow-[var(--shadow-gloss-dark)]'
        : 'glow-glass-light text-ink';
  return (
    <div className={`rounded-[var(--radius-surface)] ${surfaceClass} ${className}`}>{children}</div>
  );
}

export function StatusBadge({
  tone = 'neutral',
  children,
  className = '',
}: {
  readonly tone?: 'neutral' | 'indigo' | 'success' | 'warning' | 'danger';
  readonly children: ReactNode;
  readonly className?: string;
}) {
  const classes =
    tone === 'indigo'
      ? 'border-accent/25 bg-accent-tint text-accent'
      : tone === 'success'
        ? 'border-state-published/25 bg-state-published-tint text-state-published'
        : tone === 'warning'
          ? 'border-state-amber/30 bg-state-amber-tint text-state-amber'
          : tone === 'danger'
            ? 'border-state-danger/30 bg-state-danger-tint text-state-danger'
            : 'border-rule bg-surface-subtle text-ink-secondary';

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${classes} ${className}`}
    >
      {children}
    </span>
  );
}

export function ProgressBar({
  value,
  max = 100,
  label,
  tone = 'knowledge',
}: {
  readonly value: number;
  readonly max?: number;
  readonly label?: string;
  readonly tone?: 'knowledge' | 'success' | 'warning';
}) {
  const pct = Math.max(0, Math.min(100, Math.round((value / Math.max(1, max)) * 100)));
  const fillClass =
    tone === 'success'
      ? 'bg-state-published'
      : tone === 'warning'
        ? 'bg-state-danger'
        : 'glow-grad-knowledge';

  return (
    <div
      role="progressbar"
      aria-label={label ?? 'Progress'}
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      className="h-2 w-full overflow-hidden rounded-full bg-surface-subtle"
    >
      <div
        className={`h-full rounded-full transition-all duration-500 ${fillClass}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

/* ----------------------------------------------------------------------------
 * Form Field & Inputs (automatic aria-invalid + aria-describedby association)
 * -------------------------------------------------------------------------- */
interface FieldContextValue {
  readonly hasError: boolean;
  readonly describedBy: string | undefined;
}

const FieldContext = createContext<FieldContextValue | null>(null);

interface FieldWrapperProps {
  readonly label: string;
  readonly htmlFor: string;
  readonly hint?: string;
  readonly error?: string;
  readonly required?: boolean;
  readonly children: ReactNode;
}

export function Field({ label, htmlFor, hint, error, required, children }: FieldWrapperProps) {
  const hintId = hint ? `${htmlFor}-hint` : undefined;
  const errorId = error ? `${htmlFor}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;

  return (
    <FieldContext.Provider value={{ hasError: Boolean(error), describedBy }}>
      <div className="space-y-1.5">
        <label htmlFor={htmlFor} className="block text-xs font-semibold text-ink-secondary">
          {label}
          {required ? (
            <span className="ml-0.5 text-state-danger" aria-hidden="true">
              *
            </span>
          ) : null}
        </label>
        {children}
        {error ? (
          <p id={errorId} className="text-xs font-medium text-state-danger" role="alert">
            {error}
          </p>
        ) : null}
        {hint ? (
          <p id={hintId} className="text-xs text-muted">
            {hint}
          </p>
        ) : null}
      </div>
    </FieldContext.Provider>
  );
}

function mergeDescribedBy(a?: string, b?: string): string | undefined {
  const merged = [a, b].filter(Boolean).join(' ').trim();
  return merged.length > 0 ? merged : undefined;
}

const INPUT_BASE =
  'w-full rounded-[var(--radius-control)] border bg-surface px-3 py-2 text-sm text-ink placeholder:text-muted transition-colors duration-150 focus:outline-2 focus:outline-offset-0 disabled:bg-surface-subtle disabled:text-muted';
const INPUT_VALID_BORDER = 'border-rule-strong focus:border-accent focus:outline-accent/20';
const INPUT_ERROR_BORDER =
  'border-state-danger focus:border-state-danger focus:outline-state-danger/20';

export function Input({
  className = '',
  hasError,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { readonly hasError?: boolean }) {
  const fieldCtx = useContext(FieldContext);
  const invalid = Boolean(hasError ?? ariaInvalid ?? fieldCtx?.hasError);
  const describedBy = mergeDescribedBy(ariaDescribedBy, fieldCtx?.describedBy);
  return (
    <input
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      className={`${INPUT_BASE} ${invalid ? INPUT_ERROR_BORDER : INPUT_VALID_BORDER} min-h-[40px] ${className}`}
      {...props}
    />
  );
}

export function Select({
  className = '',
  hasError,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { readonly hasError?: boolean }) {
  const fieldCtx = useContext(FieldContext);
  const invalid = Boolean(hasError ?? ariaInvalid ?? fieldCtx?.hasError);
  const describedBy = mergeDescribedBy(ariaDescribedBy, fieldCtx?.describedBy);
  return (
    <select
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      className={`${INPUT_BASE} ${invalid ? INPUT_ERROR_BORDER : INPUT_VALID_BORDER} min-h-[40px] ${className}`}
      {...props}
    />
  );
}

export function Textarea({
  className = '',
  hasError,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { readonly hasError?: boolean }) {
  const fieldCtx = useContext(FieldContext);
  const invalid = Boolean(hasError ?? ariaInvalid ?? fieldCtx?.hasError);
  const describedBy = mergeDescribedBy(ariaDescribedBy, fieldCtx?.describedBy);
  return (
    <textarea
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      className={`${INPUT_BASE} ${invalid ? INPUT_ERROR_BORDER : INPUT_VALID_BORDER} py-2.5 ${className}`}
      {...props}
    />
  );
}

/* ----------------------------------------------------------------------------
 * Accessible Modal
 * -------------------------------------------------------------------------- */
interface ModalProps {
  readonly open: boolean;
  readonly title: string;
  readonly description?: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly maxWidthClass?: string;
  readonly initialFocusRef?: RefObject<HTMLElement | null>;
  readonly closeOnBackdropClick?: boolean;
  readonly dismissible?: boolean;
  readonly role?: 'dialog' | 'alertdialog';
}

export function Modal({
  open,
  title,
  description,
  onClose,
  children,
  maxWidthClass = 'max-w-lg',
  initialFocusRef,
  closeOnBackdropClick = true,
  dismissible = true,
  role = 'dialog',
}: ModalProps) {
  const depth = useContext(DialogDepthContext);
  const headingId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useAccessibleDialogLayer({
    open,
    depth,
    onClose,
    containerRef: panelRef,
    initialFocusRef,
    dismissible,
  });

  if (!open) {
    return null;
  }

  return (
    <DialogDepthContext.Provider value={depth + 1}>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-[2px]"
        onMouseDown={(event) => {
          if (dismissible && closeOnBackdropClick && event.target === event.currentTarget) {
            onClose();
          }
        }}
      >
        <span className="sr-only" role="status" aria-live="polite">
          {`${title} dialog opened`}
        </span>
        <div
          ref={panelRef}
          role={role}
          aria-modal="true"
          aria-labelledby={headingId}
          aria-describedby={description ? descriptionId : undefined}
          tabIndex={-1}
          className={`w-full ${maxWidthClass} max-h-[90vh] overflow-y-auto rounded-[var(--radius-modal)] border border-rule bg-surface p-6 shadow-[var(--shadow-elevated)] focus:outline-none`}
        >
          <div className="flex items-start justify-between gap-4 border-b border-rule pb-4">
            <div className="min-w-0">
              <h2 id={headingId} className="text-lg font-bold tracking-tight text-ink">
                {title}
              </h2>
              {description ? (
                <p id={descriptionId} className="mt-1 text-sm text-muted">
                  {description}
                </p>
              ) : null}
            </div>
            {dismissible ? (
              <button
                type="button"
                data-dialog-close="true"
                onClick={onClose}
                aria-label="Close dialog"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-control)] text-muted transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
          </div>
          <div className="mt-5">{children}</div>
        </div>
      </div>
    </DialogDepthContext.Provider>
  );
}

/* ----------------------------------------------------------------------------
 * Accessible Drawer
 * -------------------------------------------------------------------------- */
interface DrawerProps {
  readonly open: boolean;
  readonly id?: string;
  readonly title: string;
  readonly onClose: () => void;
  readonly side?: 'left' | 'right';
  readonly children: ReactNode;
  readonly footer?: ReactNode;
  readonly className?: string;
  readonly tone?: 'light' | 'navy';
}

export function Drawer({
  open,
  id,
  title,
  onClose,
  side = 'left',
  children,
  footer,
  className = '',
  tone = 'light',
}: DrawerProps) {
  const depth = useContext(DialogDepthContext);
  const headingId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useAccessibleDialogLayer({
    open,
    depth,
    onClose,
    containerRef: panelRef,
    dismissible: true,
  });

  if (!open) {
    return null;
  }

  const isNavy = tone === 'navy';

  return (
    <DialogDepthContext.Provider value={depth + 1}>
      <div
        className={`fixed inset-0 z-50 flex ${side === 'right' ? 'justify-end' : 'justify-start'} ${className}`}
      >
        <div
          className="fixed inset-0 bg-ink/50 backdrop-blur-[2px]"
          onClick={onClose}
          aria-hidden="true"
        />
        <div
          ref={panelRef}
          id={id}
          role="dialog"
          aria-modal="true"
          aria-labelledby={headingId}
          tabIndex={-1}
          className={`relative z-10 flex h-full w-[min(300px,88vw)] flex-col shadow-[var(--shadow-elevated)] focus:outline-none ${
            isNavy
              ? 'glow-dark-surface bg-[var(--color-brand-navy)] text-white'
              : 'bg-surface text-ink'
          } ${
            side === 'right'
              ? `border-l ${isNavy ? 'border-white/15' : 'border-rule'}`
              : `border-r ${isNavy ? 'border-white/15' : 'border-rule'}`
          }`}
        >
          <div
            className={`flex h-16 shrink-0 items-center justify-between border-b px-4 ${
              isNavy ? 'border-white/15' : 'border-rule'
            }`}
          >
            <h2
              id={headingId}
              className={`font-display text-base font-bold tracking-tight ${
                isNavy ? 'text-white' : 'text-ink'
              }`}
            >
              {title}
            </h2>
            <button
              type="button"
              data-dialog-close="true"
              onClick={onClose}
              aria-label={`Close ${title}`}
              className={`flex h-9 w-9 items-center justify-center rounded-[var(--radius-control)] transition-colors ${
                isNavy
                  ? 'text-[#CBD5E1] hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brand-cyan)]'
                  : 'text-muted hover:bg-surface-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'
              }`}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto">{children}</div>
          {footer ? (
            <div className={`shrink-0 border-t p-4 ${isNavy ? 'border-white/15' : 'border-rule'}`}>
              {footer}
            </div>
          ) : null}
        </div>
      </div>
    </DialogDepthContext.Provider>
  );
}

/* ----------------------------------------------------------------------------
 * Confirmation Dialog
 * -------------------------------------------------------------------------- */
interface ConfirmDialogProps {
  readonly open: boolean;
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  readonly confirmVariant?: 'primary' | 'danger';
  readonly loading?: boolean;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
  readonly children?: ReactNode;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  confirmVariant = 'primary',
  loading = false,
  onConfirm,
  onClose,
  children,
}: ConfirmDialogProps) {
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  return (
    <Modal
      open={open}
      role="alertdialog"
      title={title}
      description={description}
      onClose={onClose}
      dismissible={!loading}
      initialFocusRef={cancelBtnRef}
    >
      <div className="space-y-5">
        {children}
        <div className="flex flex-wrap justify-end gap-3">
          <Button
            ref={cancelBtnRef as RefObject<HTMLButtonElement>}
            variant="secondary"
            onClick={onClose}
            disabled={loading}
          >
            {cancelLabel}
          </Button>
          <Button variant={confirmVariant} onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/* ----------------------------------------------------------------------------
 * Alerts, Empty & Access-Denied States, Skeletons
 * -------------------------------------------------------------------------- */
interface InlineAlertProps {
  readonly tone: 'error' | 'success' | 'info' | 'warning';
  readonly message: string;
  readonly details?: readonly string[];
  readonly action?: ReactNode;
}

export function InlineAlert({ tone, message, details, action }: InlineAlertProps) {
  const toneClasses =
    tone === 'error'
      ? 'border-state-danger/35 bg-state-danger-tint text-state-danger'
      : tone === 'success'
        ? 'border-state-published/30 bg-state-published-tint text-state-published'
        : tone === 'warning'
          ? 'border-state-amber/35 bg-state-amber-tint text-state-amber'
          : 'border-rule bg-surface-subtle text-ink-secondary';

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`rounded-[var(--radius-control)] border px-4 py-3 text-sm ${toneClasses}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-medium">{message}</p>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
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
    <div className="flex flex-col items-center justify-center rounded-[var(--radius-surface)] border border-rule bg-surface px-6 py-14 text-center shadow-[var(--shadow-surface)]">
      <h2 className="text-base font-semibold text-ink">{title}</h2>
      <p className="mt-1.5 max-w-md text-sm text-muted">{description}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

interface AccessDeniedStateProps {
  readonly title: string;
  readonly description: string;
  readonly isAuthenticated: boolean;
  readonly onSignIn: () => void;
  readonly onGoHome?: () => void;
}

export function AccessDeniedState({
  title,
  description,
  isAuthenticated,
  onSignIn,
  onGoHome,
}: AccessDeniedStateProps) {
  return (
    <div
      role="region"
      aria-label="Access restriction"
      className="glow-glass-light flex flex-col items-center justify-center rounded-[var(--radius-surface)] px-6 py-14 text-center"
    >
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-[var(--radius-control)] border border-accent/20 bg-accent-tint text-accent">
        <Lock className="h-4 w-4" aria-hidden="true" />
      </div>
      <h1 className="text-lg font-bold text-ink">{title}</h1>
      <p className="mt-1.5 max-w-md text-sm text-muted">{description}</p>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
        {!isAuthenticated ? (
          <Button variant="gradient" onClick={onSignIn}>
            Sign in to continue
          </Button>
        ) : null}
        {onGoHome ? (
          <Button variant={isAuthenticated ? 'primary' : 'secondary'} onClick={onGoHome}>
            Browse subjects
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function SkeletonRows({
  rows = 5,
  columns = 5,
  label = 'Loading content...',
}: {
  readonly rows?: number;
  readonly columns?: number;
  readonly label?: string;
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className="overflow-hidden rounded-[var(--radius-surface)] border border-rule bg-surface"
    >
      <span className="sr-only">{label}</span>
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
