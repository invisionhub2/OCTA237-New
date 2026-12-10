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
      kind: 'matched',
      route: 'subjects',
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
});
