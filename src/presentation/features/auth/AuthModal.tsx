import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ClientGatewayError } from '../../../application/ports/browser-workspace.port.ts';
import { Button, Field, InlineAlert, Input, Modal } from '../../design-system/primitives.tsx';
import { useAuth } from './AuthContext.tsx';

type AuthMode = 'login' | 'register' | 'bootstrap';

export function AuthModal() {
  const { isAuthModalOpen, closeAuthModal, needsAdminBootstrap, login, register, bootstrapAdmin } =
    useAuth();

  const [selectedMode, setSelectedMode] = useState<AuthMode | null>(null);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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
    setError(null);
  };

  const handleClose = () => {
    setError(null);
    setPassword('');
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
      setError(err instanceof ClientGatewayError ? err.message : 'Authentication request failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const heading =
    mode === 'bootstrap'
      ? 'Set up initial administrator'
      : mode === 'register'
        ? 'Create student account'
        : 'Sign in';

  const subtitle =
    mode === 'bootstrap'
      ? 'No administrator account exists yet. This one-time setup locks automatically once claimed.'
      : mode === 'register'
        ? 'New accounts start with least-privilege Student access.'
        : 'Enter your credentials to manage syllabuses and platform roles.';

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
          const isSelected = mode === tabMode;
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
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {error ? <InlineAlert tone="error" message={error} /> : null}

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
      </div>
    </Modal>
  );
}
