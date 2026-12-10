import './dom-env.ts';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ClientGatewayError } from '../../application/ports/browser-workspace.port.ts';
import { ExamSessionStatus } from '../../domain/cbt/state-machine.ts';
import { MediaAssetStatus, type MediaAsset } from '../../domain/media/entities.ts';
import type { ContentBlock } from '../../domain/questions/content-blocks.ts';
import type { OptionKey } from '../../domain/questions/entities.ts';
import { AuthModal } from '../features/auth/AuthModal.tsx';
import PracticeCbtView from '../features/cbt/PracticeCbtView.tsx';
import { ContentBlockRenderer } from '../features/questions/ContentBlockRenderer.tsx';
import { resetDomLocation } from './dom-env.ts';
import {
  assertNoAxeViolations,
  createTestDependencies,
  renderWithProviders,
} from './test-helpers.ts';

afterEach(() => {
  cleanup();
  resetDomLocation('/cbt');
});

describe('Question Content Rendering & CBT Practice Experience', () => {
  it('renders text passages, KaTeX math, tables, callouts, and degrades gracefully on missing or broken images', async () => {
    const blocks: readonly ContentBlock[] = [
      { id: 't1', type: 'text', emphasis: 'lead', text: 'Line one.\nLine two of the passage.' },
      {
        id: 'f1',
        type: 'formula',
        latex: 'E = mc^2',
        displayMode: true,
        fallbackText: 'E equals m c squared',
      },
      {
        id: 'img-ready',
        type: 'image',
        assetId: 'asset-1',
        alt: 'Velocity-time graph',
        caption: 'Figure 1',
      },
      {
        id: 'img-missing',
        type: 'image',
        assetId: 'asset-missing',
        alt: 'Missing circuit diagram',
      },
      {
        id: 'tbl-1',
        type: 'table',
        caption: 'Experimental readings',
        headers: ['Time (s)', 'Velocity (m/s)'],
        rows: [
          ['0', '0'],
          ['5', '20'],
        ],
      },
      { id: 'c1', type: 'callout', label: 'Note', body: 'Use g = 10 m/s^2.' },
    ];

    const assets: readonly MediaAsset[] = [
      {
        id: 'asset-1',
        cloudinaryPublicId: 'octa/graph-1',
        contentHash: 'abc123',
        originalFilename: 'graph.png',
        mimeType: 'image/png',
        format: 'png',
        width: 640,
        height: 400,
        bytes: 2048,
        secureUrl: 'https://res.cloudinary.com/demo/image/upload/v1/graph.png',
        originalUrl: 'https://res.cloudinary.com/demo/image/upload/v1/graph.png',
        status: MediaAssetStatus.READY,
        referenceCount: 1,
        lockVersion: 1,
        createdBy: 'admin-1',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    const { container } = renderWithProviders(
      <ContentBlockRenderer blocks={blocks} assets={assets} />,
    );

    assert.ok(screen.getByText(/Line one\./));
    assert.ok(screen.getByText('E equals m c squared'));
    assert.ok(screen.getByText('Diagram unavailable'));
    assert.ok(screen.getByText('Missing circuit diagram'));
    assert.ok(screen.getByRole('region', { name: 'Experimental readings' }));
    assert.ok(screen.getByText('Use g = 10 m/s^2.'));

    await assertNoAxeViolations(container);

    // Simulate broken image load error -> neutral fallback without inventing diagram
    const img = screen.getByAltText('Velocity-time graph');
    fireEvent.error(img);
    await waitFor(() => {
      assert.ok(screen.getByText('Diagram could not be loaded'));
    });
  });

  it('completes full CBT workflow: start, answer radio selection, flag, navigator jump, confirmation modal, and server grading', async () => {
    const user = userEvent.setup();
    const savedCalls: Array<{
      questionId: string;
      selectedOption: OptionKey | null;
      isFlagged: boolean;
    }> = [];

    const deps = createTestDependencies({
      customCbt: {
        saveCbtAnswer: async (_sessionId, body) => {
          savedCalls.push({
            questionId: body.questionId,
            selectedOption: body.selectedOption,
            isFlagged: body.isFlagged,
          });
          return {
            sessionStatus: ExamSessionStatus.IN_PROGRESS,
            answeredCount: savedCalls.filter((c) => c.selectedOption !== null).length,
            remainingSeconds: 1790,
            lockVersion: 2,
          };
        },
        submitCbtSession: async () => {
          const started = await createTestDependencies().cbt.startCbtSession({
            configId: 'cfg-mth-1',
          });
          return {
            ...started,
            session: {
              ...started.session,
              status: ExamSessionStatus.GRADED,
              answeredCount: 1,
              correctCount: 1,
              scorePercent: 50,
              utmeScaledScore: 50,
            },
            items: started.items.map((item, i) => ({
              ...item,
              correctOption: i === 0 ? 'B' : 'A',
              explanationBlocks: [
                { id: `exp-${i}`, type: 'text', text: 'Laws of indices: add exponents.' },
              ],
            })),
          };
        },
      },
    });

    const { container } = renderWithProviders(
      <>
        <PracticeCbtView />
        <AuthModal />
      </>,
      deps,
    );

    // Sign in from CBT empty state
    await user.click(screen.getByRole('button', { name: 'Sign in to practice' }));
    const authDialog = screen.getByRole('dialog');
    await user.type(within(authDialog).getByLabelText(/^Email address/), 'adaeze@student.ng');
    await user.type(within(authDialog).getByLabelText(/^Password/), 'SecurePass123!');
    await user.click(within(authDialog).getByRole('button', { name: /^Sign in$/ }));

    await waitFor(() => {
      assert.ok(screen.getByText('UTME Mathematics Full Timed Mock'));
    });

    // Start exam
    await user.click(screen.getByRole('button', { name: 'Start simulation' }));
    await waitFor(() => {
      assert.ok(screen.getByText('MTH-2025-Q01'));
    });

    await assertNoAxeViolations(container);

    // Select option B via radio button
    const optB = screen.getByRole('radio', { name: /B\.\s*32/i });
    await user.click(optB);
    assert.equal(optB.getAttribute('aria-checked'), 'true');
    assert.ok(savedCalls.some((c) => c.questionId === 'q-1' && c.selectedOption === 'B'));

    // Flag question for review
    const flagBtn = screen.getByRole('button', { name: /Flag question/i });
    await user.click(flagBtn);
    assert.equal(
      screen.getByRole('button', { name: /^Flagged$/i }).getAttribute('aria-pressed'),
      'true',
    );

    // Jump to question 2 via Question Navigator
    const q2NavBtn = screen.getAllByRole('button', { name: /Question 2, unanswered/i })[0]!;
    await user.click(q2NavBtn);
    await waitFor(() => {
      assert.ok(screen.getByText('MTH-2025-Q02'));
    });

    // Open Submission Confirmation Modal and verify counts before confirming
    await user.click(screen.getByRole('button', { name: 'Submit exam' }));
    const confirmDialog = screen.getByRole('alertdialog');
    assert.ok(confirmDialog);
    assert.ok(screen.getByText('Submit CBT exam for grading?'));

    await user.click(screen.getByRole('button', { name: 'Confirm & submit' }));
    await waitFor(() => {
      assert.ok(screen.getByText('50.0%'));
      assert.ok(screen.getByText('50 / 100'));
    });
    await assertNoAxeViolations(container);
  });

  it('queues answers into offline outbox when network fails during CBT practice and surfaces auto-submit recovery', async () => {
    const user = userEvent.setup();
    const enqueuedOps: string[] = [];

    const deps = createTestDependencies({
      customCbt: {
        saveCbtAnswer: async () => {
          throw new TypeError('Failed to fetch');
        },
        submitCbtSession: async () => {
          throw new ClientGatewayError('Submission gateway timeout', 504, 'GATEWAY_TIMEOUT');
        },
      },
      customOfflineSync: {
        enqueueOperation: async (op) => {
          enqueuedOps.push(op.operationType);
        },
      },
    });

    renderWithProviders(
      <>
        <PracticeCbtView />
        <AuthModal />
      </>,
      deps,
    );

    await user.click(screen.getByRole('button', { name: 'Sign in to practice' }));
    const authDialog = screen.getByRole('dialog');
    await user.type(within(authDialog).getByLabelText(/^Email address/), 'adaeze@student.ng');
    await user.type(within(authDialog).getByLabelText(/^Password/), 'SecurePass123!');
    await user.click(within(authDialog).getByRole('button', { name: /^Sign in$/ }));

    await waitFor(() => {
      assert.ok(screen.getByRole('button', { name: 'Start simulation' }));
    });
    await user.click(screen.getByRole('button', { name: 'Start simulation' }));
    await waitFor(() => {
      assert.ok(screen.getByText('MTH-2025-Q01'));
    });

    await user.click(screen.getByRole('radio', { name: /A\.\s*16/i }));
    await waitFor(() => {
      assert.ok(enqueuedOps.includes('CBT_ANSWER_UPSERT'));
      assert.ok(screen.getByText(/Network interrupted — answer queued offline/i));
    });

    // Attempt submission -> surfaces actionable error instead of swallowing silently
    await user.click(screen.getByRole('button', { name: 'Submit exam' }));
    await user.click(screen.getByRole('button', { name: 'Confirm & submit' }));
    await waitFor(() => {
      assert.ok(screen.getByText('Submission gateway timeout'));
    });
  });

  it('renders wide KaTeX formulas, wide tables, and long multi-paragraph passages inside keyboard-scrollable containers', async () => {
    const longParagraph = Array.from(
      { length: 8 },
      (_, idx) =>
        `Paragraph ${idx + 1}: In Nigerian agricultural economics, mechanized cooperative farming raises yield per hectare across savanna zones.`,
    ).join('\n');

    const blocks: readonly ContentBlock[] = [
      { id: 'long-1', type: 'text', text: longParagraph },
      {
        id: 'wide-formula',
        type: 'formula',
        latex:
          '\\sum_{k=1}^{n} \\binom{n}{k} x^k y^{n-k} = \\int_{0}^{\\infty} e^{-st} \\left(\\frac{a_1 x^4 + a_2 x^3 + a_3 x^2 + a_4 x + a_5}{b_1 y^3 + b_2 y^2 + b_3 y + b_4}\\right) dt',
        displayMode: true,
        fallbackText: 'Binomial expansion and Laplace integral identity',
      },
      {
        id: 'wide-table',
        type: 'table',
        caption: 'Multi-column UTME laboratory measurements',
        headers: ['Trial', 'Mass (g)', 'Volume (cm3)', 'Temp (K)', 'Pressure (kPa)', 'Density'],
        rows: [
          ['1', '12.4', '4.0', '298', '101.3', '3.10'],
          ['2', '18.6', '6.0', '300', '101.5', '3.10'],
        ],
      },
    ];

    const { container } = renderWithProviders(<ContentBlockRenderer blocks={blocks} />);

    const formulaRegion = screen.getByRole('region', {
      name: /Formula: Binomial expansion and Laplace integral identity/,
    });
    assert.equal(formulaRegion.getAttribute('tabindex'), '0');
    assert.ok(formulaRegion.className.includes('overflow-x-auto'));

    const tableRegion = screen.getByRole('region', {
      name: 'Multi-column UTME laboratory measurements',
    });
    assert.equal(tableRegion.getAttribute('tabindex'), '0');
    assert.ok(tableRegion.className.includes('overflow-x-auto'));
    assert.ok(screen.getByText(/Paragraph 8:/));

    await assertNoAxeViolations(container);
  });

  it('isolates 1-second CBT countdown timer ticks so question stems, KaTeX math, and choices do not mutate', async () => {
    const user = userEvent.setup();
    const deps = createTestDependencies();
    const originalNow = Date.now;
    const baseNow = 1_760_000_000_000;
    let fakeNow = baseNow;

    const capturedIntervals: Array<() => void> = [];
    const origSetInterval = window.setInterval;
    const origClearInterval = window.clearInterval;

    Date.now = () => fakeNow;
    window.setInterval = ((handler: TimerHandler, timeout?: number) => {
      if (timeout === 1000 && typeof handler === 'function') {
        capturedIntervals.push(handler as () => void);
        return capturedIntervals.length as unknown as number;
      }
      return origSetInterval(handler, timeout);
    }) as typeof window.setInterval;
    window.clearInterval = ((id?: number) => {
      if (typeof id === 'number' && id <= capturedIntervals.length) {
        return;
      }
      origClearInterval(id);
    }) as typeof window.clearInterval;

    try {
      renderWithProviders(
        <>
          <PracticeCbtView />
          <AuthModal />
        </>,
        deps,
      );

      await user.click(screen.getByRole('button', { name: 'Sign in to practice' }));
      const authDialog = screen.getByRole('dialog');
      await user.type(within(authDialog).getByLabelText(/^Email address/), 'adaeze@student.ng');
      await user.type(within(authDialog).getByLabelText(/^Password/), 'SecurePass123!');
      await user.click(within(authDialog).getByRole('button', { name: /^Sign in$/ }));

      await waitFor(() => {
        assert.ok(screen.getByRole('button', { name: 'Start simulation' }));
      });
      await user.click(screen.getByRole('button', { name: 'Start simulation' }));
      await waitFor(() => {
        assert.ok(screen.getByText('MTH-2025-Q01'));
      });

      const stemNode = screen.getByText('Evaluate the expression below:');
      const radiogroup = screen.getByRole('radiogroup', { name: 'Answer choices' });
      const questionCard = radiogroup.parentElement!;

      let questionCardMutations = 0;
      const observer = new window.MutationObserver(() => {
        questionCardMutations += 1;
      });
      observer.observe(questionCard, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });

      // Advance 5 seconds via ExamTimer's 1000ms interval callback
      assert.ok(capturedIntervals.length >= 1, 'Expected ExamTimer 1000ms interval');
      const timerTick = capturedIntervals[capturedIntervals.length - 1]!;
      for (let sec = 1; sec <= 5; sec += 1) {
        fakeNow = baseNow + sec * 1000;
        timerTick();
      }

      await waitFor(() => {
        assert.ok(screen.getByLabelText('Time remaining 29:55'));
      });

      observer.disconnect();
      assert.equal(questionCardMutations, 0);
      assert.equal(screen.getByText('Evaluate the expression below:'), stemNode);
    } finally {
      Date.now = originalNow;
      window.setInterval = origSetInterval;
      window.clearInterval = origClearInterval;
    }
  });
});
