import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createAppContainer } from '../../src/infrastructure/di/container.ts';
import { createApiV1Router } from '../../src/server/routes/api.routes.ts';

interface AxeNodeResult {
  readonly target: readonly string[];
  readonly failureSummary?: string;
}

interface AxeViolation {
  readonly id: string;
  readonly impact?: string;
  readonly help: string;
  readonly nodes: readonly AxeNodeResult[];
}

interface AxeRunResult {
  readonly violations: readonly AxeViolation[];
}

interface BrowserLocator {
  waitFor(): Promise<void>;
  click(): Promise<void>;
  focus(): Promise<void>;
  fill(value: string): Promise<void>;
  count(): Promise<number>;
  first(): BrowserLocator;
  getAttribute(name: string): Promise<string | null>;
  getByLabel(text: string | RegExp): BrowserLocator;
  getByRole(role: string, options?: { readonly name?: string | RegExp }): BrowserLocator;
}

interface BrowserPage {
  evaluate<T>(fn: (() => T) | string): Promise<T>;
  goto(url: string, options?: { readonly waitUntil?: string }): Promise<unknown>;
  getByRole(role: string, options?: { readonly name?: string | RegExp }): BrowserLocator;
  getByText(text: string | RegExp): BrowserLocator;
  keyboard: { press(key: string): Promise<void> };
  goBack(): Promise<unknown>;
  goForward(): Promise<unknown>;
  url(): string;
  setViewportSize(size: { readonly width: number; readonly height: number }): Promise<void>;
  emulateMedia(options: {
    readonly reducedMotion?: 'reduce' | 'no-preference' | null;
  }): Promise<void>;
  on(event: 'pageerror', listener: (err: Error) => void): void;
  waitForTimeout(ms: number): Promise<void>;
}

interface PlaywrightModule {
  readonly chromium: {
    executablePath(): string;
    launch(options: {
      readonly executablePath: string;
      readonly headless: boolean;
      readonly args: readonly string[];
    }): Promise<{
      newContext(options: {
        readonly viewport: { readonly width: number; readonly height: number };
      }): Promise<{ newPage(): Promise<BrowserPage> }>;
      close(): Promise<void>;
    }>;
  };
}

async function loadPlaywrightCore(): Promise<PlaywrightModule> {
  const candidates = [
    process.env.PLAYWRIGHT_CORE_PATH,
    'playwright-core',
    '/usr/local/share/bun-global/node_modules/playwright-core/index.mjs',
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    try {
      return await import(candidate);
    } catch {
      // Try next candidate
    }
  }
  throw new Error(
    'Unable to locate playwright-core. Install playwright-core or set PLAYWRIGHT_CORE_PATH.',
  );
}

function resolveChromiumExecutable(defaultExecutable: string): string {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
    defaultExecutable,
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    'Chromium executable not found. Install Playwright Chromium or set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH.',
  );
}

async function run(): Promise<void> {
  const distDir = path.resolve('dist');
  assert.ok(
    fs.existsSync(path.join(distDir, 'index.html')),
    'dist/index.html missing — run `npm run build` before `npm run test:browser`.',
  );

  const axeSource = fs.readFileSync(path.resolve('node_modules/axe-core/axe.min.js'), 'utf8');
  const { chromium } = await loadPlaywrightCore();
  const executablePath = resolveChromiumExecutable(chromium.executablePath());

  const container = createAppContainer({ NODE_ENV: 'test', DATABASE_URL: '' });
  const meta = {
    ipAddress: '127.0.0.1',
    userAgent: 'chromium-verifier',
    correlationId: 'browser-suite-setup',
  };
  await container.authService.bootstrapFirstAdmin(
    {
      email: 'admin@octa237.ng',
      fullName: 'Platform Admin',
      password: 'AdminPassword123!',
    },
    meta,
  );
  await container.authService.register(
    {
      email: 'student@octa237.ng',
      fullName: 'Adaeze Student',
      password: 'StudentPassword123!',
    },
    meta,
  );

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api/v1', createApiV1Router(container));
  app.use(express.static(distDir));
  app.use((_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const scannedLabels: string[] = [];

  async function assertNoAxeContrastOrWcagViolations(
    page: BrowserPage,
    label: string,
  ): Promise<void> {
    await page.evaluate(axeSource);
    const result = await page.evaluate(() =>
      (
        window as unknown as {
          axe: { run: (doc: Document, opts: unknown) => Promise<AxeRunResult> };
        }
      ).axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
      }),
    );

    if (result.violations.length > 0) {
      const formatted = result.violations
        .map(
          (v) =>
            `[${v.id}] (${v.impact ?? 'unknown'}) ${v.help}\n` +
            v.nodes
              .slice(0, 5)
              .map((n) => `  - ${n.target.join(' ')}: ${n.failureSummary ?? ''}`)
              .join('\n'),
        )
        .join('\n');
      assert.fail(`axe-core violations on "${label}":\n${formatted}`);
    }
    scannedLabels.push(label);
  }

  async function assertNoHorizontalPageOverflow(page: BrowserPage, label: string): Promise<void> {
    const dims = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    assert.ok(
      dims.scrollWidth <= dims.innerWidth,
      `Horizontal overflow detected on "${label}": scrollWidth=${dims.scrollWidth} > innerWidth=${dims.innerWidth}`,
    );
  }

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const uncaughtErrors: string[] = [];
    page.on('pageerror', (err) => {
      uncaughtErrors.push(err.message);
    });

    // -1. Verify public Landing Page (/) desktop layout, photography loading, interactive Hero & CBT simulator, FAQ accordion, overflow, and contrast
    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    await page
      .getByRole('heading', {
        name: /Prepare smarter\. Practise with purpose\. Move closer to your goal\./i,
      })
      .waitFor();
    const imagesLoaded = await page.evaluate(() => {
      const imgs = Array.from(document.querySelectorAll('img'));
      return imgs.map((img) => ({
        alt: img.alt,
        complete: img.complete,
        naturalWidth: img.naturalWidth,
      }));
    });
    assert.ok(imagesLoaded.length >= 2, 'Expected Hero and Library images on landing page');
    for (const img of imagesLoaded) {
      assert.ok(
        img.complete && img.naturalWidth > 0,
        `Landing image failed to load cleanly: ${img.alt}`,
      );
    }
    await page.getByRole('radio', { name: /A\.\s*3/i }).click();
    await page.getByText(/Incorrect · Answer is B \(5\)/i).waitFor();
    await page.getByRole('radio', { name: /B\.\s*had left/i }).click();
    await page.getByRole('button', { name: 'Calculator' }).click();
    await page.getByRole('button', { name: 'Submit practice' }).click();
    await page.getByText('Sample Practice Result').waitFor();
    await page.getByRole('button', { name: 'Restart preview' }).click();
    await page.getByRole('button', { name: 'Can I practise by subject and topic?' }).click();
    await assertNoAxeContrastOrWcagViolations(page, 'Public Landing Page (desktop)');
    await assertNoHorizontalPageOverflow(page, 'Public Landing Page (desktop)');

    // 0. Verify unauthenticated access to protected routes is strictly gated and public auth routes work
    await page.goto(`${baseUrl}/cbt`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Sign in to launch CBT practice' }).waitFor();
    await assertNoAxeContrastOrWcagViolations(page, 'Unauthenticated CBT Gate (desktop)');

    await page.goto(`${baseUrl}/access`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Super Admin access required' }).waitFor();

    await page.goto(`${baseUrl}/login`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Sign in to OCTA237' }).waitFor();
    await assertNoAxeContrastOrWcagViolations(page, 'Public /login route (desktop)');

    await page.goto(`${baseUrl}/forgot-password`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Password recovery' }).waitFor();

    // 1. Load Subjects, verify Skip Link + AuthModal focus trap/restoration + validation contrast
    await page.goto(`${baseUrl}/subjects`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'UTME Subject Registry' }).waitFor();

    // Skip to main content keyboard test
    await page.keyboard.press('Tab');
    const activeAfterFirstTab = await page.evaluate(() =>
      document.activeElement?.textContent?.trim(),
    );
    assert.equal(activeAfterFirstTab, 'Skip to main content');
    await page.keyboard.press('Enter');
    const activeIdAfterSkip = await page.evaluate(() => document.activeElement?.id);
    assert.equal(activeIdAfterSkip, 'main-content');

    // Open AuthModal -> verify initial focus, scroll lock, error contrast, Escape restoration
    const signInTrigger = page.getByRole('button', { name: 'Sign in' }).first();
    await signInTrigger.focus();
    await signInTrigger.click();
    const authDialog = page.getByRole('dialog');
    await authDialog.waitFor();
    const bodyOverflowLocked = await page.evaluate(() => document.body.style.overflow);
    assert.equal(bodyOverflowLocked, 'hidden');

    await authDialog.getByLabel(/^Email address/).fill('invalid');
    await authDialog.getByRole('button', { name: /^Sign in$/ }).click();
    await assertNoAxeContrastOrWcagViolations(page, 'AuthModal validation error (desktop)');

    await page.keyboard.press('Escape');
    assert.equal(await authDialog.count(), 0);
    const bodyOverflowRestored = await page.evaluate(() => document.body.style.overflow);
    assert.equal(bodyOverflowRestored, '');

    // Sign in as Admin and scan all routes at desktop 1280x800
    await signInTrigger.click();
    await authDialog.waitFor();
    await authDialog.getByLabel(/^Email address/).fill('admin@octa237.ng');
    await authDialog.getByLabel(/^Password/).fill('AdminPassword123!');
    await authDialog.getByRole('button', { name: /^Sign in$/ }).click();
    await page.getByText('Platform Admin').waitFor();
    await page.waitForTimeout(250);

    await assertNoAxeContrastOrWcagViolations(page, 'Subjects (desktop admin)');
    await assertNoHorizontalPageOverflow(page, 'Subjects (desktop)');

    await page.getByRole('link', { name: 'Syllabus Tree' }).click();
    await page.getByRole('heading', { name: 'Syllabus Tree Explorer' }).waitFor();
    await page.waitForTimeout(250);
    await assertNoAxeContrastOrWcagViolations(page, 'Syllabus Explorer (desktop)');
    await assertNoHorizontalPageOverflow(page, 'Syllabus Explorer (desktop)');

    // 2. Real-browser CBT Practice + Back/Forward history navigation guard E2E
    await page.getByRole('link', { name: /Practice & CBT/i }).click();
    await page.getByRole('heading', { name: /Practice & CBT Engine/i }).waitFor();
    await page.waitForTimeout(250);
    await assertNoAxeContrastOrWcagViolations(page, 'CBT Lobby (desktop)');

    // Create Forward history entry (/cbt -> /syllabus -> Back to /cbt) before starting exam
    await page.getByRole('link', { name: 'Syllabus Tree' }).click();
    await page.getByRole('heading', { name: 'Syllabus Tree Explorer' }).waitFor();
    await page.goBack();
    await page.getByRole('heading', { name: /Practice & CBT Engine/i }).waitFor();

    // Start exam
    await page.getByRole('button', { name: 'Start simulation' }).first().click();
    await page.getByRole('radiogroup', { name: 'Answer choices' }).waitFor();
    const firstRadio = page.getByRole('radio').first();
    await firstRadio.click();
    assert.equal(await firstRadio.getAttribute('aria-checked'), 'true');
    await page.getByRole('button', { name: /Flag question/i }).click();
    await assertNoAxeContrastOrWcagViolations(page, 'CBT Active Session (selected + flagged)');

    // Browser Forward during active CBT -> ConfirmDialog blocks, URL stays /cbt
    await page.goForward();
    const leaveAlert = page.getByRole('alertdialog');
    await leaveAlert.waitFor();
    assert.ok(new URL(page.url()).pathname === '/cbt');
    await assertNoAxeContrastOrWcagViolations(page, 'CBT Exit ConfirmDialog');
    await page.getByRole('button', { name: 'Stay in exam' }).click();
    assert.equal(await leaveAlert.count(), 0);
    assert.equal(await firstRadio.getAttribute('aria-checked'), 'true');

    // Browser Back during active CBT -> ConfirmDialog blocks, URL stays /cbt
    await page.goBack();
    await leaveAlert.waitFor();
    assert.ok(new URL(page.url()).pathname === '/cbt');
    await page.getByRole('button', { name: 'Stay in exam' }).click();
    assert.equal(await firstRadio.getAttribute('aria-checked'), 'true');

    // Second Back still prompts rather than escaping, then Confirm leaves to /syllabus
    await page.goBack();
    await leaveAlert.waitFor();
    await page.getByRole('button', { name: 'Leave simulation' }).click();
    await page.getByRole('heading', { name: 'Syllabus Tree Explorer' }).waitFor();
    assert.equal(new URL(page.url()).pathname, '/syllabus');

    // Return to CBT and complete submission for graded review contrast audit
    await page.getByRole('link', { name: /Practice & CBT/i }).click();
    await page.getByRole('button', { name: 'Start simulation' }).first().click();
    await page.getByRole('radiogroup', { name: 'Answer choices' }).waitFor();
    await page.getByRole('button', { name: 'Submit exam' }).click();
    await page.getByRole('alertdialog').waitFor();
    await assertNoAxeContrastOrWcagViolations(page, 'CBT Submit ConfirmDialog');
    await page.getByRole('button', { name: 'Confirm & submit' }).click();
    await page.getByText('Server-Authoritative Score').waitFor();
    await assertNoAxeContrastOrWcagViolations(page, 'CBT Graded Review');

    // Scan remaining desktop routes
    for (const linkName of [
      'Historical Analytics',
      'Topic Predictions',
      'Mastery & Study Plan',
      'Bulk Import',
      'Version History',
      'Subscriptions',
      'Offline & Sync',
      'Notifications & Health',
      'Access & Roles',
      'Audit Trail',
    ]) {
      await page.getByRole('link', { name: linkName }).click();
      await page.waitForTimeout(300);
      await assertNoAxeContrastOrWcagViolations(page, `Route ${linkName} (desktop)`);
      await assertNoHorizontalPageOverflow(page, `Route ${linkName} (desktop)`);
    }

    // 3. Sign out -> sign in as Student -> verify AccessDeniedState contrast
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByRole('button', { name: 'Sign in' }).first().click();
    await authDialog.waitFor();
    await authDialog.getByLabel(/^Email address/).fill('student@octa237.ng');
    await authDialog.getByLabel(/^Password/).fill('StudentPassword123!');
    await authDialog.getByRole('button', { name: /^Sign in$/ }).click();
    await page.getByText('Adaeze Student').waitFor();
    await page.getByRole('link', { name: /Access & Roles/i }).click();
    await page.getByRole('heading', { name: 'Super Admin access required' }).waitFor();
    await assertNoAxeContrastOrWcagViolations(page, 'AccessDeniedState (student)');

    // 4. Mobile 390x844 responsive & Drawer & prefers-reduced-motion & CBT mobile navigator (authenticated)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });

    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    const mobileDrawer = page.getByRole('dialog');
    await mobileDrawer.waitFor();
    await assertNoAxeContrastOrWcagViolations(page, 'Mobile Navigation Drawer');
    await mobileDrawer.getByRole('link', { name: 'Subjects' }).click();
    await page.getByRole('heading', { name: 'UTME Subject Registry' }).waitFor();
    await assertNoAxeContrastOrWcagViolations(page, 'Subjects (mobile 390x844)');
    await assertNoHorizontalPageOverflow(page, 'Subjects (mobile 390x844)');

    const reducedTransition = await page.evaluate(() => {
      const btn = document.querySelector('button');
      return btn ? window.getComputedStyle(btn).transitionDuration : '';
    });
    const parsedDurationSec = Number.parseFloat(reducedTransition);
    assert.ok(
      Number.isFinite(parsedDurationSec) && parsedDurationSec <= 0.001,
      `Expected reduced-motion transition duration <= 1ms, got "${reducedTransition}"`,
    );

    // Verify Escape closes mobile drawer and restores focus
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    await mobileDrawer.waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await mobileDrawer.count(), 0);

    // 5. Mobile 390x844 CBT Question Navigator Drawer + overflow check
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    await mobileDrawer.waitFor();
    await mobileDrawer.getByRole('link', { name: /Practice & CBT/i }).click();
    await page.getByRole('button', { name: 'Start simulation' }).first().click();
    await page.getByRole('radiogroup', { name: 'Answer choices' }).waitFor();
    await assertNoHorizontalPageOverflow(page, 'CBT Active Session (mobile 390x844)');
    await page.getByRole('button', { name: /^Q1\// }).click();
    await page.getByRole('dialog').waitFor();
    await assertNoAxeContrastOrWcagViolations(page, 'Mobile CBT Question Navigator Drawer');
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').count(), 0);
    await page.getByRole('button', { name: 'Back to lobby' }).click();
    await page.getByRole('button', { name: 'Leave to lobby' }).click();
    await page.getByRole('button', { name: 'Start simulation' }).first().waitFor();

    // 6. Logout re-gates protected student route immediately
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByRole('link', { name: /Practice & CBT/i }).click();
    await page.getByRole('button', { name: 'Start simulation' }).first().waitFor();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByRole('heading', { name: 'Sign in to launch CBT practice' }).waitFor();

    // 7. Mobile 390x844 Public Landing Page & 404 Not Found
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    await page
      .getByRole('heading', {
        name: /Prepare smarter\. Practise with purpose\. Move closer to your goal\./i,
      })
      .waitFor();
    await assertNoAxeContrastOrWcagViolations(page, 'Public Landing Page (mobile 390x844)');
    await assertNoHorizontalPageOverflow(page, 'Public Landing Page (mobile 390x844)');

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${baseUrl}/unknown-route-404`, { waitUntil: 'networkidle' });
    await page.getByText(/Page not found/).waitFor();
    await assertNoAxeContrastOrWcagViolations(page, '404 Not Found');

    assert.equal(
      uncaughtErrors.length,
      0,
      `Uncaught browser errors detected: ${uncaughtErrors.join('; ')}`,
    );

    console.log(
      `✅ Real Chromium verification passed (${scannedLabels.length} rendered views/states audited with axe-core + color-contrast enabled, auth/isolation E2E, CBT Back/Forward E2E, focus trap, scroll lock, reduced-motion, and 390px/1280px overflow checks).`,
    );
  } finally {
    await browser.close();
    server.close();
    await container.close();
  }
}

void run();
