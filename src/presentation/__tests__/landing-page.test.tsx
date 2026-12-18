import './dom-env.ts';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Role } from '../../domain/auth/rbac.ts';
import type { SubscriptionPlan } from '../../domain/billing/entities.ts';
import { WorkspaceShell } from '../layout/WorkspaceShell.tsx';
import { resetDomLocation } from './dom-env.ts';
import {
  assertNoAxeViolations,
  createTestDependencies,
  renderWithProviders,
} from './test-helpers.ts';

const TEST_PLANS: readonly SubscriptionPlan[] = [
  {
    id: 'plan-free',
    code: 'free',
    name: 'Standard Candidate',
    description: 'Core JAMB UTME timed practice with starter diagnostics.',
    priceNgnKobo: 0,
    billingIntervalDays: 30,
    maxOfflinePacks: 1,
    dailyCbtSessionLimit: 5,
    includesPredictions: true,
    includesMasteryEngine: true,
    offlineGraceDays: 7,
    isActive: true,
  },
  {
    id: 'plan-pro',
    code: 'utme_pro',
    name: 'UTME Pro Intelligence',
    description: 'High-volume daily timed mocks and six offline subject packs.',
    priceNgnKobo: 250000,
    billingIntervalDays: 30,
    maxOfflinePacks: 6,
    dailyCbtSessionLimit: 100,
    includesPredictions: true,
    includesMasteryEngine: true,
    offlineGraceDays: 14,
    isActive: true,
  },
  {
    id: 'plan-inst',
    code: 'institutional',
    name: 'School & Tutorial Centre',
    description: 'Extended daily simulation capacity for supervised preparation.',
    priceNgnKobo: 1500000,
    billingIntervalDays: 30,
    maxOfflinePacks: 20,
    dailyCbtSessionLimit: 500,
    includesPredictions: true,
    includesMasteryEngine: true,
    offlineGraceDays: 30,
    isActive: true,
  },
];

afterEach(() => {
  cleanup();
  resetDomLocation('/');
});

describe('Public Landing Page & Role-Aware Public Integration', () => {
  it('renders redesigned Learning Universe sections on /, loads live billing plans, marks WAEC/Post-UTME coming soon, and passes axe-core', async () => {
    resetDomLocation('/');
    const deps = createTestDependencies();
    deps.billing.listBillingPlans = async () => TEST_PLANS;

    const { container } = renderWithProviders(<WorkspaceShell />, deps);

    assert.ok(
      screen.getByRole('heading', {
        name: /Prepare smarter\. Practise with purpose\. Move closer to your goal\./i,
      }),
    );
    assert.ok(screen.getByText(/Build your preparation one question at a time\./i));
    assert.ok(screen.getByRole('link', { name: 'Explore the Learning Journey' }));
    assert.ok(
      screen.getByAltText(
        /Two Nigerian students reviewing notebooks and laptop practice questions at a quiet library table/i,
      ),
    );
    assert.ok(
      screen.getByRole('heading', {
        name: /A smarter way to prepare for JAMB\./i,
      }),
    );
    assert.ok(
      screen.getByRole('heading', {
        name: /Experience the examination before examination day\./i,
      }),
    );
    assert.ok(
      screen.getByRole('heading', {
        name: /Every subject opens a new path to understanding\./i,
      }),
    );
    assert.ok(
      screen.getByRole('heading', {
        name: /Every practice session moves you forward\./i,
      }),
    );
    assert.ok(
      screen.getByRole('heading', {
        name: /Understand your performance\. Decide what to work on next\./i,
      }),
    );
    assert.ok(
      screen.getByRole('heading', {
        name: /A clear journey from practice to progress\./i,
      }),
    );
    assert.ok(
      screen.getByRole('heading', {
        name: /Every preparation journey is different\./i,
      }),
    );
    assert.ok(
      screen.getByRole('heading', {
        name: /Questions about getting started\?/i,
      }),
    );
    assert.ok(screen.getByText(/WAEC SSCE — Coming soon/i));
    assert.ok(screen.getByText(/Post-UTME — Coming soon/i));
    assert.ok(screen.getAllByText('30 / 40').length >= 1);
    assert.ok(screen.getByText(/© 2026 OCTA237\. All rights reserved\./i));

    // Ensure authenticated workspace sidebar is NOT rendered on the public landing page
    assert.equal(screen.queryByRole('navigation', { name: 'Workspace navigation' }), null);

    await waitFor(() => {
      assert.ok(screen.getByText('Standard Candidate'));
      assert.ok(screen.getByText('₦2,500'));
      assert.ok(screen.getByText('₦15,000'));
    });

    await assertNoAxeViolations(container);
  });

  it('supports full 8-question CBT simulator flow, calculator, weak-topic expansion, and single-open FAQ accordion', async () => {
    const user = userEvent.setup();
    resetDomLocation('/');
    const deps = createTestDependencies();
    deps.billing.listBillingPlans = async () => {
      throw new Error('Billing service offline');
    };

    renderWithProviders(<WorkspaceShell />, deps);

    // Billing unavailable fallback renders honestly without fabricated pricing
    await waitFor(() => {
      assert.ok(screen.getByText('Subscription plans are temporarily unavailable.'));
    });

    // Multi-question CBT Simulator (#cbt-demo): answer Q1 (Mathematics: If 3x + 5 = 20...), check answer & explain
    const cbtRegion = screen.getByLabelText('Interactive JAMB UTME CBT practice demonstration');
    const optionB = within(cbtRegion).getByRole('radio', { name: /B\.\s*5/i });
    await user.click(optionB);
    assert.equal(optionB.getAttribute('aria-checked'), 'true');
    assert.ok(within(cbtRegion).getByText('1 of 8 answered'));

    await user.click(within(cbtRegion).getByRole('button', { name: 'Check answer & explain' }));
    assert.ok(within(cbtRegion).getByText(/Correct · Option B/i));

    // Switch subject tab to Use of English -> Question 2 of 8
    await user.click(within(cbtRegion).getByRole('tab', { name: 'Use of English' }));
    assert.ok(within(cbtRegion).getByText('Question 2 of 8'));

    // Jump via Question Palette back to Question 1
    await user.click(
      within(cbtRegion).getByRole('button', { name: /Question 1 \(Mathematics\), answered/i }),
    );
    assert.ok(within(cbtRegion).getByText('Question 1 of 8'));

    // Toggle inline CBT calculator and compute 7 * 6 = 42
    const calcBtn = within(cbtRegion).getByRole('button', { name: 'Calculator' });
    await user.click(calcBtn);
    assert.equal(calcBtn.getAttribute('aria-expanded'), 'true');
    await user.click(within(cbtRegion).getByRole('button', { name: '7' }));
    await user.click(within(cbtRegion).getByRole('button', { name: '*' }));
    await user.click(within(cbtRegion).getByRole('button', { name: '6' }));
    await user.click(within(cbtRegion).getByRole('button', { name: 'Calculate result' }));
    assert.ok(within(cbtRegion).getByText('42'));

    // Submit practice and inspect score summary + explanation
    await user.click(within(cbtRegion).getByRole('button', { name: 'Submit practice' }));
    assert.ok(within(cbtRegion).getByText('Sample Practice Result'));

    // Restart preview returns to Q1 cleanly
    await user.click(within(cbtRegion).getByRole('button', { name: 'Restart preview' }));
    assert.ok(within(cbtRegion).getByText('Question 1 of 8'));
    assert.ok(within(cbtRegion).getByText('0 of 8 answered'));

    // Expand another weak topic in Performance Showcase
    const mechButton = screen.getByRole('button', { name: /Mechanics — Motion & Vectors/i });
    assert.equal(mechButton.getAttribute('aria-expanded'), 'false');
    await user.click(mechButton);
    assert.equal(mechButton.getAttribute('aria-expanded'), 'true');
    assert.ok(screen.getByText(/PHY-Q03 & PHY-Q08/i));

    // FAQ single-open accordion
    const faqOne = screen.getByRole('button', { name: 'What is OCTA237?' });
    const faqTwo = screen.getByRole('button', { name: 'Can I practise by subject and topic?' });
    assert.equal(faqOne.getAttribute('aria-expanded'), 'true');
    assert.equal(faqTwo.getAttribute('aria-expanded'), 'false');
    await user.click(faqTwo);
    assert.equal(faqOne.getAttribute('aria-expanded'), 'false');
    assert.equal(faqTwo.getAttribute('aria-expanded'), 'true');
  });

  it('navigates cleanly to /login, /about, and redirects Student to /cbt and Super Admin to /access on sign-in', async () => {
    const user = userEvent.setup();
    resetDomLocation('/');
    const deps = createTestDependencies({ authenticatedRole: Role.STUDENT });
    deps.billing.listBillingPlans = async () => TEST_PLANS;

    const { unmount } = renderWithProviders(<WorkspaceShell />, deps);

    // Navigate to About from footer
    await user.click(screen.getByRole('link', { name: 'About' }));
    assert.equal(window.location.pathname, '/about');
    assert.ok(screen.getByRole('heading', { name: 'About OCTA237' }));

    // Return to landing home
    await user.click(screen.getByRole('link', { name: 'Back to OCTA237 home' }));
    assert.equal(window.location.pathname, '/');

    // Open mobile menu and close with Escape
    const mobileMenuTrigger = screen.getByRole('button', { name: 'Open navigation menu' });
    await user.click(mobileMenuTrigger);
    assert.equal(mobileMenuTrigger.getAttribute('aria-expanded'), 'true');
    await user.keyboard('{Escape}');
    assert.equal(mobileMenuTrigger.getAttribute('aria-expanded'), 'false');

    // Navigate to /login via top bar Log In link -> Sign in as Student -> redirects to /cbt
    await user.click(screen.getAllByRole('link', { name: 'Log In' })[0]!);
    assert.equal(window.location.pathname, '/login');
    await user.type(screen.getByLabelText(/^Email address/), 'adaeze@student.ng');
    await user.type(screen.getByLabelText(/^Password/), 'StudentPass123!');
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));

    await waitFor(() => {
      assert.equal(window.location.pathname, '/cbt');
      assert.ok(screen.getByRole('heading', { name: /Practice & CBT Engine/i }));
    });

    // Sign in as Super Admin on /login -> redirects to /access
    unmount();
    resetDomLocation('/login');
    const adminDeps = createTestDependencies({ authenticatedRole: Role.SUPER_ADMIN });
    renderWithProviders(<WorkspaceShell />, adminDeps);

    await user.type(screen.getByLabelText(/^Email address/), 'admin@octa237.ng');
    await user.type(screen.getByLabelText(/^Password/), 'AdminPass123!');
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));

    await waitFor(() => {
      assert.equal(window.location.pathname, '/access');
      assert.ok(screen.getByRole('heading', { name: /Access & Roles/i }));
    });
  });
});
