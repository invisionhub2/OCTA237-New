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
});
