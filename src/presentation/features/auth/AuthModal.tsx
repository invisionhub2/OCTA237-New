import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ClientGatewayError } from '../../../application/ports/browser-workspace.port.ts';
import { Button, Field, InlineAlert, Input, Modal } from '../../design-system/primitives.tsx';
import { useAuth } from './AuthContext.tsx';

type AuthMode = 'login' | 'register' | 'bootstrap';

export function AuthModal() {
  const {
    isAuthModalOpen,
    closeAuthModal,
    needsAdminBootstrap,
    login,
    register,
    bootstrapAdmin,
    requestPasswordReset,
    confirmPasswordReset,
  } = useAuth();

  const [selectedMode, setSelectedMode] = useState<AuthMode | null>(null);
  const [isRecoveryOpen, setIsRecoveryOpen] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const [sandboxTokenHint, setSandboxTokenHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const tabPanelId = useId();
  const tabRefs = useRef<Map<AuthMode, HTMLButtonElement>>(new Map());

  const mode: AuthMode =
    selectedMode === 'bootstrap' && !needsAdminBootstrap
      ? 'login'
      : (selectedMode ?? (needsAdminBootstrap ? 'bootstrap' : 'login'));

  const availableModes: readonly AuthMode[] = needsAdminBootstrap
    ? ['bootstrap', 'login', 'register']
    : ['login', 'register'];

  const setMode = (next: AuthMode) => {
    setSelectedMode(next);
    setIsRecoveryOpen(false);
    setError(null);
    setRecoveryNotice(null);
  };

  const handleClose = () => {
    setError(null);
    setRecoveryNotice(null);
    setSandboxTokenHint(null);
    setPassword('');
    setResetToken('');
    setIsRecoveryOpen(false);
    setSelectedMode(null);
    closeAuthModal();
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
    let targetIdx: number | null = null;
    if (event.key === 'ArrowRight') {
      targetIdx = (currentIdx + 1) % availableModes.length;
    } else if (event.key === 'ArrowLeft') {
      targetIdx = (currentIdx - 1 + availableModes.length) % availableModes.length;
    } else if (event.key === 'Home') {
      targetIdx = 0;
    } else if (event.key === 'End') {
      targetIdx = availableModes.length - 1;
    }
    if (targetIdx !== null) {
      event.preventDefault();
      const nextMode = availableModes[targetIdx]!;
      setMode(nextMode);
      tabRefs.current.get(nextMode)?.focus();
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'bootstrap') {
        await bootstrapAdmin(fullName, email, password);
      } else if (mode === 'register') {
        await register(fullName, email, password);
      } else {
        await login(email, password);
      }
      setFullName('');
      setEmail('');
      setPassword('');
    } catch (err) {
      if (err instanceof ClientGatewayError) {
        const ref = err.correlationId ? ` (Ref: ${err.correlationId})` : '';
        setError(`${err.message}${ref}`);
      } else {
        setError('Authentication request failed.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestReset = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setRecoveryNotice(null);
    setSandboxTokenHint(null);
    setSubmitting(true);
    try {
      const res = await requestPasswordReset(email);
      setRecoveryNotice(res.message);
      if (res.deliveryMode === 'sandbox' && res.resetToken) {
        setResetToken(res.resetToken);
        setSandboxTokenHint(res.resetToken);
      }
    } catch (err) {
      setError(err instanceof ClientGatewayError ? err.message : 'Unable to send reset request.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmReset = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await confirmPasswordReset(resetToken, password);
      setPassword('');
      setResetToken('');
      setSandboxTokenHint(null);
      setIsRecoveryOpen(false);
      setRecoveryNotice('Password updated. You can now sign in with your new password.');
    } catch (err) {
      setError(err instanceof ClientGatewayError ? err.message : 'Password reset failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const heading = isRecoveryOpen
    ? 'Recover password'
    : mode === 'bootstrap'
      ? 'Set up initial administrator'
      : mode === 'register'
        ? 'Create student account'
        : 'Sign in';

  const subtitle = isRecoveryOpen
    ? 'Request a time-limited reset token and set a new password.'
    : mode === 'bootstrap'
      ? 'No administrator account exists yet. This one-time setup locks automatically once claimed.'
      : mode === 'register'
        ? 'New accounts start with least-privilege Student access.'
        : 'Enter your credentials to access your Student or Administrator workspace.';

  const tabLabel = (m: AuthMode) =>
    m === 'bootstrap' ? 'Admin setup' : m === 'register' ? 'Register' : 'Sign in';

  return (
    <Modal open={isAuthModalOpen} title={heading} description={subtitle} onClose={handleClose}>
      <div
        role="tablist"
        aria-label="Authentication mode"
        className="mb-5 flex items-center gap-1 rounded-[var(--radius-control)] bg-surface-subtle p-1"
      >
        {availableModes.map((tabMode, idx) => {
          const isSelected = !isRecoveryOpen && mode === tabMode;
          return (
            <button
              key={tabMode}
              ref={(el) => {
                if (el) {
                  tabRefs.current.set(tabMode, el);
                } else {
                  tabRefs.current.delete(tabMode);
                }
              }}
              id={`auth-tab-${tabMode}`}
              type="button"
              role="tab"
              tabIndex={isSelected ? 0 : -1}
              aria-selected={isSelected}
              aria-controls={tabPanelId}
              onClick={() => setMode(tabMode)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              className={`min-h-[34px] flex-1 rounded-[4px] px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                isSelected
                  ? 'border border-rule bg-surface text-ink shadow-[var(--shadow-surface)]'
                  : 'text-muted hover:text-ink'
              }`}
            >
              {tabLabel(tabMode)}
            </button>
          );
        })}
      </div>

      <div id={tabPanelId} role="tabpanel" aria-labelledby={`auth-tab-${mode}`}>
        {error ? (
          <div className="mb-4">
            <InlineAlert tone="error" message={error} />
          </div>
        ) : null}
        {recoveryNotice ? (
          <div className="mb-4">
            <InlineAlert
              tone="success"
              message={recoveryNotice}
              details={sandboxTokenHint ? [`Sandbox reset token: ${sandboxTokenHint}`] : undefined}
            />
          </div>
        ) : null}

        {isRecoveryOpen ? (
          <div className="space-y-4">
            <form onSubmit={(e) => void handleRequestReset(e)} className="space-y-3">
              <Field label="Account email" htmlFor="modal-recovery-email" required>
                <Input
                  id="modal-recovery-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@institution.edu.ng"
                  required
                />
              </Field>
              <Button type="submit" variant="secondary" size="sm" loading={submitting}>
                Send reset token
              </Button>
            </form>

            <form
              onSubmit={(e) => void handleConfirmReset(e)}
              className="space-y-3 border-t border-rule pt-3"
            >
              <Field label="Reset token" htmlFor="modal-recovery-token" required>
                <Input
                  id="modal-recovery-token"
                  value={resetToken}
                  onChange={(e) => setResetToken(e.target.value)}
                  required
                  minLength={16}
                />
              </Field>
              <Field label="New password" htmlFor="modal-recovery-password" required>
                <Input
                  id="modal-recovery-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  required
                  minLength={8}
                  maxLength={128}
                />
              </Field>
              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setIsRecoveryOpen(false);
                    setError(null);
                  }}
                  className="text-xs font-medium text-accent hover:underline"
                >
                  Back to sign in
                </button>
                <Button type="submit" loading={submitting}>
                  Reset password
                </Button>
              </div>
            </form>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            {mode !== 'login' ? (
              <Field label="Full name" htmlFor="auth-fullname" required>
                <Input
                  id="auth-fullname"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Adaeze Okafor"
                  autoComplete="name"
                  required
                  minLength={2}
                  maxLength={160}
                />
              </Field>
            ) : null}

            <Field label="Email address" htmlFor="auth-email" required>
              <Input
                id="auth-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@institution.edu.ng"
                autoComplete="email"
                required
              />
            </Field>

            <Field
              label="Password"
              htmlFor="auth-password"
              required
              hint={
                mode !== 'login'
                  ? 'Minimum 8 characters. Hashed on the server with scrypt.'
                  : undefined
              }
            >
              <Input
                id="auth-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                required
                minLength={8}
                maxLength={128}
              />
            </Field>

            {mode === 'login' ? (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setRecoveryNotice(null);
                    setIsRecoveryOpen(true);
                  }}
                  className="text-xs text-muted hover:text-ink hover:underline"
                >
                  Forgot password?
                </button>
              </div>
            ) : null}

            <div className="flex items-center justify-end gap-3 pt-2">
              <Button variant="secondary" onClick={handleClose} disabled={submitting}>
                Cancel
              </Button>
              <Button type="submit" loading={submitting}>
                {mode === 'bootstrap'
                  ? 'Claim admin account'
                  : mode === 'register'
                    ? 'Create account'
                    : 'Sign in'}
              </Button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
