import './dom-env.ts';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Role } from '../../domain/auth/rbac.ts';
import { WorkspaceShell } from '../layout/WorkspaceShell.tsx';
import { buildWorkspaceUrl, parseWorkspaceLocation } from '../routing/workspace-routes.ts';
import { resetDomLocation } from './dom-env.ts';
import {
  assertNoAxeViolations,
  createTestDependencies,
  renderWithProviders,
} from './test-helpers.ts';

afterEach(() => {
  cleanup();
  resetDomLocation('/subjects');
});

describe('URL Routing & WorkspaceShell Navigation', () => {
  it('parses deep links, root route, query parameters, and unknown routes cleanly', () => {
    assert.deepEqual(parseWorkspaceLocation('/', ''), {
      kind: 'landing',
      subjectId: null,
      versionId: null,
    });

    assert.deepEqual(parseWorkspaceLocation('/subjects', ''), {
      kind: 'matched',
      route: 'subjects',
      subjectId: null,
      versionId: null,
    });

    assert.deepEqual(parseWorkspaceLocation('/about', ''), {
      kind: 'info',
      infoPage: 'about',
      subjectId: null,
      versionId: null,
    });

    assert.deepEqual(parseWorkspaceLocation('/syllabus/', '?subjectId=subj-mth&versionId=ver-1'), {
      kind: 'matched',
      route: 'syllabus',
      subjectId: 'subj-mth',
      versionId: 'ver-1',
    });

    assert.deepEqual(parseWorkspaceLocation('/unknown/section', ''), {
      kind: 'not-found',
      requestedPath: '/unknown/section',
      subjectId: null,
      versionId: null,
    });

    assert.equal(
      buildWorkspaceUrl('syllabus', { subjectId: 'subj-mth', versionId: 'ver-1' }),
      '/syllabus?subjectId=subj-mth&versionId=ver-1',
    );
    assert.equal(
      buildWorkspaceUrl('cbt', { subjectId: 'subj-mth', versionId: 'ver-1' }),
      '/cbt?subjectId=subj-mth',
    );
  });

  it('supports deep links, browser back/forward popstate, and refresh persistence', async () => {
    const user = userEvent.setup();
    resetDomLocation('/syllabus?subjectId=subj-mth&versionId=ver-mth-1');

    const { unmount } = renderWithProviders(<WorkspaceShell />, createTestDependencies());

    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: 'Syllabus Tree Explorer' }));
    });
    assert.ok(document.title.includes('Syllabus Tree'));

    // Click Subjects in sidebar
    await user.click(screen.getByRole('link', { name: 'Subjects' }));
    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: 'UTME Subject Registry' }));
    });
    assert.equal(window.location.pathname, '/subjects');

    // Simulate browser Back button (popstate)
    window.history.replaceState(null, '', '/syllabus?subjectId=subj-mth&versionId=ver-mth-1');
    window.dispatchEvent(new window.PopStateEvent('popstate'));

    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: 'Syllabus Tree Explorer' }));
    });

    // Simulate page refresh at /versions
    unmount();
    resetDomLocation('/versions');
    renderWithProviders(<WorkspaceShell />, createTestDependencies());
    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: 'Syllabus Version History' }));
    });
  });

  it('renders a clear 404 fallback for unknown routes and allows returning to Subjects', async () => {
    const user = userEvent.setup();
    resetDomLocation('/non-existent-workspace-page');

    const { container } = renderWithProviders(<WorkspaceShell />, createTestDependencies());

    assert.ok(screen.getByText(/Page not found \(\/non-existent-workspace-page\)/));
    await assertNoAxeViolations(container);

    await user.click(screen.getByRole('button', { name: 'Browse subjects' }));
    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: 'UTME Subject Registry' }));
    });
    assert.equal(window.location.pathname, '/subjects');
  });

  it('enforces permission-aware navigation and consistent AccessDeniedState for locked routes', async () => {
    const user = userEvent.setup();
    resetDomLocation('/subjects');
    const deps = createTestDependencies({ authenticatedRole: Role.STUDENT });

    const { container } = renderWithProviders(<WorkspaceShell />, deps);
    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: 'UTME Subject Registry' }));
    });

    // Unauthenticated user clicking locked CBT route sees consistent AccessDeniedState
    await user.click(screen.getByRole('link', { name: /Practice & CBT/i }));
    assert.ok(screen.getByRole('region', { name: 'Access restriction' }));
    assert.ok(screen.getByRole('heading', { name: 'Sign in to launch CBT practice' }));
    await assertNoAxeViolations(container);

    // Sign in via AuthModal as student
    await user.click(screen.getByRole('button', { name: 'Sign in to continue' }));
    const authDialog = screen.getByRole('dialog');
    await user.type(within(authDialog).getByLabelText(/^Email address/), 'adaeze@student.ng');
    await user.type(within(authDialog).getByLabelText(/^Password/), 'SecurePass123!');
    await user.click(within(authDialog).getByRole('button', { name: /^Sign in$/ }));

    // Student permission unlocks /cbt immediately
    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: /Practice & CBT Engine/i }));
    });

    // Navigating to Super Admin /access still shows AccessDeniedState without Sign in button
    await user.click(screen.getByRole('link', { name: /Access & Roles/i }));
    assert.ok(screen.getByRole('heading', { name: 'Super Admin access required' }));
    assert.equal(screen.queryByRole('button', { name: 'Sign in to continue' }), null);
  });

  it('controls mobile navigation drawer via aria-expanded, Escape, and focus restoration', async () => {
    const user = userEvent.setup();
    resetDomLocation('/subjects');
    const { container } = renderWithProviders(<WorkspaceShell />, createTestDependencies());

    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: 'UTME Subject Registry' }));
    });

    const menuButton = screen.getByRole('button', { name: 'Open navigation menu' });
    assert.equal(menuButton.getAttribute('aria-expanded'), 'false');
    assert.equal(menuButton.getAttribute('aria-controls'), 'mobile-workspace-nav');

    await user.click(menuButton);
    assert.equal(menuButton.getAttribute('aria-expanded'), 'true');
    const drawer = screen.getByRole('dialog');
    assert.equal(drawer.id, 'mobile-workspace-nav');
    await assertNoAxeViolations(container);

    await user.keyboard('{Escape}');
    assert.equal(screen.queryByRole('dialog'), null);
    assert.equal(menuButton.getAttribute('aria-expanded'), 'false');
    assert.equal(document.activeElement, menuButton);
  });

  it('guards browser Back and Forward history navigation during an active CBT session without losing state', async () => {
    const user = userEvent.setup();
    resetDomLocation('/subjects');
    const deps = createTestDependencies({ authenticatedRole: Role.STUDENT });

    renderWithProviders(<WorkspaceShell />, deps);
    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: 'UTME Subject Registry' }));
    });

    // Navigate to CBT and sign in as student
    await user.click(screen.getByRole('link', { name: /Practice & CBT/i }));
    await user.click(screen.getByRole('button', { name: 'Sign in to continue' }));
    const authDialog = screen.getByRole('dialog');
    await user.type(within(authDialog).getByLabelText(/^Email address/), 'adaeze@student.ng');
    await user.type(within(authDialog).getByLabelText(/^Password/), 'SecurePass123!');
    await user.click(within(authDialog).getByRole('button', { name: /^Sign in$/ }));

    await waitFor(() => {
      assert.ok(screen.getByText('UTME Mathematics Full Timed Mock'));
    });

    // Start active CBT simulation
    await user.click(screen.getByRole('button', { name: 'Start simulation' }));
    await waitFor(() => {
      assert.ok(screen.getByText('MTH-2025-Q01'));
    });
    assert.equal(window.location.pathname, '/cbt');

    // Select option B before attempting Back navigation
    const optB = screen.getByRole('radio', { name: /B\.\s*32/i });
    await user.click(optB);
    assert.equal(optB.getAttribute('aria-checked'), 'true');

    // 1. Trigger real browser Back navigation -> ConfirmDialog must block exit and keep /cbt URL
    window.history.back();
    await waitFor(() => {
      assert.ok(screen.getByRole('alertdialog'));
    });
    assert.ok(screen.getByText('Leave active CBT simulation?'));
    assert.equal(window.location.pathname, '/cbt');

    // 2. Cancel ("Stay in exam") -> preserves active CBT session, selected answer, and /cbt URL
    await user.click(screen.getByRole('button', { name: 'Stay in exam' }));
    assert.equal(screen.queryByRole('alertdialog'), null);
    assert.equal(window.location.pathname, '/cbt');
    assert.ok(screen.getByText('MTH-2025-Q01'));
    assert.equal(
      screen.getByRole('radio', { name: /B\.\s*32/i }).getAttribute('aria-checked'),
      'true',
    );

    // 3. Repeated Back after canceling must still prompt rather than silently escaping
    window.history.back();
    await waitFor(() => {
      assert.ok(screen.getByRole('alertdialog'));
    });
    assert.equal(window.location.pathname, '/cbt');

    // 4. Confirm ("Leave simulation") -> navigates cleanly to /subjects
    await user.click(screen.getByRole('button', { name: 'Leave simulation' }));
    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: 'UTME Subject Registry' }));
    });
    assert.equal(window.location.pathname, '/subjects');
  });

  it('guards browser Forward navigation during an active CBT session and supports multi-step history when inactive', async () => {
    const user = userEvent.setup();
    // Build a multi-step history stack: /subjects -> /cbt -> /syllabus, then Back to /cbt
    resetDomLocation('/subjects');
    const deps = createTestDependencies({ authenticatedRole: Role.STUDENT });

    renderWithProviders(<WorkspaceShell />, deps);
    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: 'UTME Subject Registry' }));
    });

    // Multi-step navigation without active CBT session: /subjects -> /syllabus -> /versions
    await user.click(screen.getByRole('link', { name: 'Syllabus Tree' }));
    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: 'Syllabus Tree Explorer' }));
    });
    await user.click(screen.getByRole('link', { name: 'Version History' }));
    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: 'Syllabus Version History' }));
    });

    // Multi-step Back and Forward without active CBT works without confirmation dialogs
    window.history.back();
    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: 'Syllabus Tree Explorer' }));
    });
    assert.equal(screen.queryByRole('alertdialog'), null);

    window.history.forward();
    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: 'Syllabus Version History' }));
    });
    assert.equal(screen.queryByRole('alertdialog'), null);

    // Navigate to CBT, then to /syllabus, then Back to /cbt so Forward points to /syllabus
    await user.click(screen.getByRole('link', { name: /Practice & CBT/i }));
    await user.click(screen.getByRole('button', { name: 'Sign in to continue' }));
    const authDialog = screen.getByRole('dialog');
    await user.type(within(authDialog).getByLabelText(/^Email address/), 'adaeze@student.ng');
    await user.type(within(authDialog).getByLabelText(/^Password/), 'SecurePass123!');
    await user.click(within(authDialog).getByRole('button', { name: /^Sign in$/ }));

    await waitFor(() => {
      assert.ok(screen.getByText('UTME Mathematics Full Timed Mock'));
    });

    await user.click(screen.getByRole('link', { name: 'Syllabus Tree' }));
    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: 'Syllabus Tree Explorer' }));
    });

    // Go Back to /cbt (inactive lobby -> no confirmation)
    window.history.back();
    await waitFor(() => {
      assert.ok(screen.getByText('UTME Mathematics Full Timed Mock'));
    });

    // Start active CBT session on /cbt while /syllabus sits in Forward history
    await user.click(screen.getByRole('button', { name: 'Start simulation' }));
    await waitFor(() => {
      assert.ok(screen.getByText('MTH-2025-Q01'));
    });

    // Trigger browser Forward navigation -> blocked by ConfirmDialog, URL stays /cbt
    window.history.forward();
    await waitFor(() => {
      assert.ok(screen.getByRole('alertdialog'));
    });
    assert.equal(window.location.pathname, '/cbt');

    // Cancel keeps exam open
    await user.click(screen.getByRole('button', { name: 'Stay in exam' }));
    assert.ok(screen.getByText('MTH-2025-Q01'));
    assert.equal(window.location.pathname, '/cbt');

    // Simulate Forward popstate to /syllabus and confirm exit -> arrives at Syllabus Tree Explorer
    window.history.replaceState(null, '', '/syllabus');
    window.dispatchEvent(new window.PopStateEvent('popstate'));
    await waitFor(() => {
      assert.ok(screen.getByRole('alertdialog'));
    });
    await user.click(screen.getByRole('button', { name: 'Leave simulation' }));
    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: 'Syllabus Tree Explorer' }));
    });
    assert.equal(window.location.pathname, '/syllabus');
  });

  it('parses public auth routes cleanly, gates protected routes during session restoration, and resets access on logout', async () => {
    const user = userEvent.setup();

    assert.deepEqual(parseWorkspaceLocation('/login', ''), {
      kind: 'auth',
      authView: 'login',
      token: null,
      subjectId: null,
      versionId: null,
    });
    assert.deepEqual(parseWorkspaceLocation('/signup', ''), {
      kind: 'auth',
      authView: 'register',
      token: null,
      subjectId: null,
      versionId: null,
    });
    assert.deepEqual(parseWorkspaceLocation('/forgot-password', ''), {
      kind: 'auth',
      authView: 'forgot-password',
      token: null,
      subjectId: null,
      versionId: null,
    });
    assert.deepEqual(parseWorkspaceLocation('/verify-email', '?token=verify-123'), {
      kind: 'auth',
      authView: 'verify-email',
      token: 'verify-123',
      subjectId: null,
      versionId: null,
    });

    // 1. Render public /login route unauthenticated without triggering AccessDeniedState
    resetDomLocation('/login');
    const deps = createTestDependencies({ authenticatedRole: Role.STUDENT });
    let resolveRestore: (value: null) => void = () => {};
    deps.auth.restoreSession = () =>
      new Promise<null>((resolve) => {
        resolveRestore = resolve;
      });

    const { unmount } = renderWithProviders(<WorkspaceShell />, deps);
    assert.ok(screen.getByRole('heading', { name: 'Sign in to OCTA237' }));
    assert.equal(screen.queryByRole('region', { name: 'Access restriction' }), null);
    resolveRestore(null);

    // 2. Navigate to protected /cbt while session restore is pending -> shows Verifying session... skeleton first
    unmount();
    resetDomLocation('/cbt');
    let resolveProtectedRestore: (value: null) => void = () => {};
    const delayedDeps = createTestDependencies({ authenticatedRole: Role.STUDENT });
    delayedDeps.auth.restoreSession = () =>
      new Promise<null>((resolve) => {
        resolveProtectedRestore = resolve;
      });

    renderWithProviders(<WorkspaceShell />, delayedDeps);
    assert.ok(screen.getByLabelText('Verifying session...'));
    assert.equal(screen.queryByRole('region', { name: 'Access restriction' }), null);

    // Once restore resolves to null -> AccessDeniedState renders
    resolveProtectedRestore(null);
    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: 'Sign in to launch CBT practice' }));
    });

    // Sign in -> unlocks CBT; signing out re-locks /cbt immediately
    await user.click(screen.getByRole('button', { name: 'Sign in to continue' }));
    const authDialog = screen.getByRole('dialog');
    await user.type(within(authDialog).getByLabelText(/^Email address/), 'adaeze@student.ng');
    await user.type(within(authDialog).getByLabelText(/^Password/), 'SecurePass123!');
    await user.click(within(authDialog).getByRole('button', { name: /^Sign in$/ }));

    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: /Practice & CBT Engine/i }));
    });

    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: 'Sign in to launch CBT practice' }));
    });
  });
});
