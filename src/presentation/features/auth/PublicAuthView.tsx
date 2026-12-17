import { useState, type FormEvent } from 'react';
import { ClientGatewayError } from '../../../application/ports/browser-workspace.port.ts';
import { Button, Field, InlineAlert, Input } from '../../design-system/primitives.tsx';
import type { PublicAuthViewKind } from '../../routing/workspace-routes.ts';
import { useAuth } from './AuthContext.tsx';

interface PublicAuthViewProps {
  readonly view: PublicAuthViewKind;
  readonly initialToken: string | null;
  readonly onNavigateAuth: (nextView: PublicAuthViewKind, token?: string | null) => void;
  readonly onSuccessRedirect: () => void;
}

export function PublicAuthView({
  view,
  initialToken,
  onNavigateAuth,
  onSuccessRedirect,
}: PublicAuthViewProps) {
  const {
    user,
    needsAdminBootstrap,
    login,
    register,
    bootstrapAdmin,
    requestPasswordReset,
    confirmPasswordReset,
    requestEmailVerification,
    confirmEmailVerification,
  } = useAuth();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [resetToken, setResetToken] = useState(initialToken ?? '');
  const [verifyToken, setVerifyToken] = useState(initialToken ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sandboxTokenHint, setSandboxTokenHint] = useState<string | null>(null);

  const clearFeedback = () => {
    setError(null);
    setNotice(null);
  };

  const handleLoginOrRegister = async (event: FormEvent) => {
    event.preventDefault();
    clearFeedback();
    setSubmitting(true);
    try {
      if (view === 'register') {
        await register(fullName, email, password);
      } else if (needsAdminBootstrap && fullName.trim().length > 0) {
        await bootstrapAdmin(fullName, email, password);
      } else {
        await login(email, password);
      }
      setPassword('');
      onSuccessRedirect();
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
    clearFeedback();
    setSandboxTokenHint(null);
    setSubmitting(true);
    try {
      const res = await requestPasswordReset(email);
      setNotice(res.message);
      if (res.deliveryMode === 'sandbox' && res.resetToken) {
        setResetToken(res.resetToken);
        setSandboxTokenHint(res.resetToken);
      }
    } catch (err) {
      setError(err instanceof ClientGatewayError ? err.message : 'Unable to issue reset request.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmReset = async (event: FormEvent) => {
    event.preventDefault();
    clearFeedback();
    setSubmitting(true);
    try {
      await confirmPasswordReset(resetToken, password);
      setPassword('');
      setResetToken('');
      setSandboxTokenHint(null);
      setNotice('Password updated. Sign in with your new password.');
    } catch (err) {
      setError(err instanceof ClientGatewayError ? err.message : 'Password reset failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestVerify = async () => {
    clearFeedback();
    setSandboxTokenHint(null);
    setSubmitting(true);
    try {
      const res = await requestEmailVerification();
      if (res.status === 'ALREADY_VERIFIED') {
        setNotice('Your email address is already verified.');
      } else if (res.deliveryMode === 'sandbox' && res.verificationToken) {
        setVerifyToken(res.verificationToken);
        setSandboxTokenHint(res.verificationToken);
        setNotice('Verification token issued in sandbox preview mode.');
      } else {
        setNotice('Verification instructions sent to your email address.');
      }
    } catch (err) {
      setError(
        err instanceof ClientGatewayError ? err.message : 'Failed to request email verification.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmVerify = async (event: FormEvent) => {
    event.preventDefault();
    clearFeedback();
    setSubmitting(true);
    try {
      await confirmEmailVerification(verifyToken);
      setNotice('Email address verified successfully.');
      setVerifyToken('');
      setSandboxTokenHint(null);
    } catch (err) {
      setError(
        err instanceof ClientGatewayError ? err.message : 'Email verification token invalid.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const title =
    view === 'register'
      ? 'Create student account'
      : view === 'forgot-password'
        ? 'Password recovery'
        : view === 'verify-email'
          ? 'Email verification'
          : 'Sign in to OCTA237';

  const subtitle =
    view === 'register'
      ? 'Register for least-privilege Student CBT practice, mastery tracking, and subscriptions.'
      : view === 'forgot-password'
        ? 'Request a time-limited recovery token and reset your password.'
        : view === 'verify-email'
          ? 'Confirm ownership of your institutional or personal email address.'
          : 'Authenticate with your Student or Administrator credentials.';

  return (
    <div className="mx-auto max-w-md rounded-[var(--radius-surface)] border border-rule bg-surface p-6 shadow-[var(--shadow-surface)]">
      <div className="mb-5 space-y-1">
        <h1 className="font-display text-xl font-bold tracking-tight text-ink">{title}</h1>
        <p className="text-sm text-muted">{subtitle}</p>
      </div>

      {error ? (
        <div className="mb-4">
          <InlineAlert tone="error" message={error} />
        </div>
      ) : null}
      {notice ? (
        <div className="mb-4">
          <InlineAlert
            tone="success"
            message={notice}
            details={sandboxTokenHint ? [`Sandbox preview token: ${sandboxTokenHint}`] : undefined}
          />
        </div>
      ) : null}

      {view === 'login' || view === 'register' ? (
        <form onSubmit={(e) => void handleLoginOrRegister(e)} className="space-y-4">
          {view === 'register' ? (
            <Field label="Full name" htmlFor="public-auth-fullname" required>
              <Input
                id="public-auth-fullname"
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

          <Field label="Email address" htmlFor="public-auth-email" required>
            <Input
              id="public-auth-email"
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
            htmlFor="public-auth-password"
            required
            hint={view === 'register' ? 'Minimum 8 characters.' : undefined}
          >
            <Input
              id="public-auth-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={view === 'login' ? 'current-password' : 'new-password'}
              required
              minLength={8}
              maxLength={128}
            />
          </Field>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <Button type="submit" loading={submitting} className="w-full">
              {view === 'register' ? 'Create student account' : 'Sign in'}
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-4 text-xs">
            {view === 'login' ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    onNavigateAuth('register');
                  }}
                  className="font-medium text-accent hover:underline"
                >
                  Create student account
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    onNavigateAuth('forgot-password');
                  }}
                  className="text-muted hover:text-ink hover:underline"
                >
                  Forgot password?
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  clearFeedback();
                  onNavigateAuth('login');
                }}
                className="font-medium text-accent hover:underline"
              >
                Already registered? Sign in
              </button>
            )}
          </div>
        </form>
      ) : view === 'forgot-password' ? (
        <div className="space-y-5">
          <form onSubmit={(e) => void handleRequestReset(e)} className="space-y-3">
            <Field label="Account email address" htmlFor="recovery-email" required>
              <Input
                id="recovery-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@institution.edu.ng"
                required
              />
            </Field>
            <Button type="submit" variant="secondary" loading={submitting} className="w-full">
              Send reset instructions
            </Button>
          </form>

          <form
            onSubmit={(e) => void handleConfirmReset(e)}
            className="space-y-3 border-t border-rule pt-4"
          >
            <Field label="Reset token" htmlFor="recovery-token" required>
              <Input
                id="recovery-token"
                value={resetToken}
                onChange={(e) => setResetToken(e.target.value)}
                placeholder="Paste reset token"
                required
                minLength={16}
              />
            </Field>
            <Field label="New password" htmlFor="recovery-new-password" required>
              <Input
                id="recovery-new-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                required
                minLength={8}
                maxLength={128}
              />
            </Field>
            <Button type="submit" loading={submitting} className="w-full">
              Confirm password reset
            </Button>
          </form>

          <div className="border-t border-rule pt-3 text-xs">
            <button
              type="button"
              onClick={() => {
                clearFeedback();
                onNavigateAuth('login');
              }}
              className="font-medium text-accent hover:underline"
            >
              Return to sign in
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {user ? (
            <div className="space-y-2 rounded-[var(--radius-control)] border border-rule bg-surface-subtle p-3 text-xs">
              <p className="text-ink-secondary">
                Signed in as <span className="font-medium text-ink">{user.email}</span> (
                {user.emailVerified ? 'Verified' : 'Unverified'})
              </p>
              {!user.emailVerified ? (
                <Button
                  variant="secondary"
                  size="sm"
                  loading={submitting}
                  onClick={() => void handleRequestVerify()}
                >
                  Request verification email
                </Button>
              ) : null}
            </div>
          ) : null}

          <form onSubmit={(e) => void handleConfirmVerify(e)} className="space-y-3">
            <Field label="Verification token" htmlFor="verify-email-token" required>
              <Input
                id="verify-email-token"
                value={verifyToken}
                onChange={(e) => setVerifyToken(e.target.value)}
                placeholder="Paste email verification token"
                required
                minLength={16}
              />
            </Field>
            <Button type="submit" loading={submitting} className="w-full">
              Verify email address
            </Button>
          </form>

          <div className="border-t border-rule pt-3 text-xs">
            <button
              type="button"
              onClick={() => {
                clearFeedback();
                onNavigateAuth('login');
              }}
              className="font-medium text-accent hover:underline"
            >
              Go to sign in
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
