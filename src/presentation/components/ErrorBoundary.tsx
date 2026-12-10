import { Component, type ErrorInfo, type ReactNode } from 'react';
import type { Logger } from '../../application/ports/logger.port.ts';
import { normalizeError } from '../../domain/errors/app-error.ts';

interface ErrorBoundaryProps {
  readonly children: ReactNode;
  readonly logger: Logger;
  readonly fallback?: ReactNode;
}

interface ErrorBoundaryState {
  readonly hasError: boolean;
  readonly message: string;
}

/**
 * Top-level React error boundary providing consistent, non-leaky recovery UI
 * when an unexpected render failure occurs.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public override state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const normalized = normalizeError(error);
    const payload = normalized.toSafePayload();
    return {
      hasError: true,
      message: payload.message,
    };
  }

  public override componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    const normalized = normalizeError(error);
    this.props.logger.error('Unhandled presentation error', {
      code: normalized.code,
      componentStack: errorInfo.componentStack,
    });
  }

  private readonly handleReset = (): void => {
    this.setState({ hasError: false, message: '' });
  };

  public override render(): ReactNode {
    if (this.state.hasError) {
      if (this.props.fallback !== undefined) {
        return this.props.fallback;
      }

      return (
        <main className="min-h-screen bg-canvas px-6 py-24 text-ink">
          <div className="mx-auto max-w-lg border-t-2 border-accent pt-8">
            <p className="font-mono text-xs font-medium text-muted">Application Recovery</p>
            <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-ink">
              Something interrupted this view
            </h1>
            <p className="mt-4 text-sm leading-relaxed text-muted">{this.state.message}</p>
            <div className="mt-8 flex items-center gap-4">
              <button
                type="button"
                onClick={this.handleReset}
                className="rounded-[var(--radius-control)] bg-accent px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Try again
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded-[var(--radius-control)] border border-rule-strong bg-surface px-5 py-2.5 text-sm font-medium text-ink transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Reload page
              </button>
            </div>
          </div>
        </main>
      );
    }

    return this.props.children;
  }
}
