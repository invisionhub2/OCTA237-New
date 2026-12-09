import { useState, type FormEvent } from 'react';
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

  const mode: AuthMode =
    selectedMode === 'bootstrap' && !needsAdminBootstrap
      ? 'login'
      : (selectedMode ?? (needsAdminBootstrap ? 'bootstrap' : 'login'));

  const setMode = (next: AuthMode) => setSelectedMode(next);

  const handleClose = () => {
    setError(null);
    setPassword('');
    setSelectedMode(null);
    closeAuthModal();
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

  return (
    <Modal open={isAuthModalOpen} title={heading} description={subtitle} onClose={handleClose}>
      <div
        role="tablist"
        aria-label="Authentication mode"
        className="mb-5 flex items-center gap-1 rounded-[var(--radius-control)] bg-surface-subtle p-1"
      >
        {needsAdminBootstrap ? (
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'bootstrap'}
            onClick={() => {
              setMode('bootstrap');
              setError(null);
            }}
            className={`flex-1 rounded-[4px] px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              mode === 'bootstrap'
                ? 'bg-surface text-ink border border-rule'
                : 'text-muted hover:text-ink'
            }`}
          >
            Admin setup
          </button>
        ) : null}
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'login'}
          onClick={() => {
            setMode('login');
            setError(null);
          }}
          className={`flex-1 rounded-[4px] px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
            mode === 'login'
              ? 'bg-surface text-ink border border-rule'
              : 'text-muted hover:text-ink'
          }`}
        >
          Sign in
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'register'}
          onClick={() => {
            setMode('register');
            setError(null);
          }}
          className={`flex-1 rounded-[4px] px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
            mode === 'register'
              ? 'bg-surface text-ink border border-rule'
              : 'text-muted hover:text-ink'
          }`}
        >
          Register
        </button>
      </div>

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
            mode !== 'login' ? 'Minimum 8 characters. Hashed on the server with scrypt.' : undefined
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
          <Button variant="secondary" onClick={closeAuthModal} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" disabled={submitting}>
            {submitting
              ? 'Submitting...'
              : mode === 'bootstrap'
                ? 'Claim admin account'
                : mode === 'register'
                  ? 'Create account'
                  : 'Sign in'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
