import './dom-env.ts';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ClientGatewayError } from '../../application/ports/browser-workspace.port.ts';
import { AuthModal } from '../features/auth/AuthModal.tsx';
import PersonalisationView from '../features/mastery/PersonalisationView.tsx';
import PredictionEngineView from '../features/predictions/PredictionEngineView.tsx';
import SubjectsView from '../features/subjects/SubjectsView.tsx';
import SyllabusExplorerView from '../features/syllabus/SyllabusExplorerView.tsx';
import {
  assertNoAxeViolations,
  createTestDependencies,
  renderWithProviders,
} from './test-helpers.ts';

afterEach(() => {
  cleanup();
});

describe('Student Experience — Subjects, Syllabus & Mastery Views', () => {
  it('filters subjects by category and search, supports error retry, and routes to syllabus/CBT', async () => {
    const user = userEvent.setup();
    let shouldFailFirst = true;
    const openedSyllabus: Array<{ subjectId: string; versionId?: string | null }> = [];
    const practicedSubjects: string[] = [];

    const deps = createTestDependencies({
      customCurriculum: {
        listSubjects: async ({ category, search }) => {
          if (shouldFailFirst) {
            shouldFailFirst = false;
            throw new ClientGatewayError(
              'Temporary subject gateway timeout',
              503,
              'SERVICE_UNAVAILABLE',
            );
          }
          const base = await createTestDependencies().curriculum.listSubjects({ category, search });
          return base;
        },
      },
    });

    const { container } = renderWithProviders(
      <SubjectsView
        onOpenSyllabus={(subjectId, versionId) => openedSyllabus.push({ subjectId, versionId })}
        onPracticeSubject={(subjectId) => practicedSubjects.push(subjectId)}
        isCreateOpen={false}
        onOpenCreate={() => {}}
        onCloseCreate={() => {}}
      />,
      deps,
    );

    // Wait for initial error alert and retry
    await waitFor(() => {
      assert.ok(screen.getByText('Temporary subject gateway timeout'));
    });
    await user.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      assert.ok(screen.getAllByText('Mathematics').length >= 1);
      assert.ok(screen.getAllByText('Use of English').length >= 1);
    });

    await assertNoAxeViolations(container);

    // Category filter updates aria-pressed and filters subjects
    const sciencesBtn = screen.getByRole('button', { name: 'Sciences' });
    await user.click(sciencesBtn);
    await waitFor(() => {
      assert.equal(sciencesBtn.getAttribute('aria-pressed'), 'true');
      assert.equal(screen.queryByText('Use of English'), null);
    });

    // Search filter yielding empty state + clear filters
    await user.type(screen.getByLabelText('Search subjects by code or name'), 'ZZZ');
    await waitFor(() => {
      assert.ok(screen.getByText('No matching subjects'));
    });
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => {
      assert.ok(screen.getAllByText('Use of English').length >= 1);
    });

    // Clicking Syllabus and Practice callbacks
    const syllabusBtns = screen.getAllByRole('button', { name: /Syllabus/i });
    await user.click(syllabusBtns[0]!);
    assert.equal(openedSyllabus[0]?.subjectId, 'subj-mth');

    const practiceBtns = screen.getAllByRole('button', { name: /Practice/i });
    await user.click(practiceBtns[0]!);
    assert.equal(practicedSubjects[0], 'subj-mth');
  });

  it('displays hierarchical syllabus tree, filters topics, supports keyboard navigation, and links to CBT', async () => {
    const user = userEvent.setup();
    const practiced: string[] = [];

    const { container } = renderWithProviders(
      <SyllabusExplorerView
        selectedSubjectId="subj-mth"
        selectedVersionId="ver-mth-1"
        onSelectContext={() => {}}
        onPracticeSubject={(id) => practiced.push(id)}
      />,
      createTestDependencies(),
    );

    await waitFor(() => {
      assert.ok(screen.getByRole('button', { name: /MTH-1\s*Number and Numeration/i }));
    });
    await assertNoAxeViolations(container);

    // Keyboard ArrowDown moves focus and inspects next topic
    const firstTopicBtn = screen.getByRole('button', { name: /MTH-1\s*Number and Numeration/i });
    firstTopicBtn.focus();
    await user.keyboard('{ArrowDown}');
    const subtopicBtn = screen.getByRole('button', { name: /MTH-1\.1\s*Indices and Logarithms/i });
    assert.equal(document.activeElement, subtopicBtn);

    await user.click(subtopicBtn);
    await waitFor(() => {
      assert.ok(screen.getByText('Solve exponential equations'));
      assert.ok(screen.getByText(/Subtopic of/i));
    });

    // Filter topics by keyword
    await user.type(screen.getByLabelText('Filter syllabus topics by code or title'), 'Calculus');
    assert.ok(screen.getByRole('button', { name: /MTH-2\s*Calculus and Differentiation/i }));
    assert.equal(screen.queryByRole('button', { name: /MTH-1\.1/i }), null);

    await user.click(
      screen.getByRole('button', { name: /Practice CBT questions for this subject/i }),
    );
    assert.deepEqual(practiced, ['subj-mth']);
  });

  it('shows empty state instead of infinite skeleton when subjects list is empty in PersonalisationView', async () => {
    const deps = createTestDependencies({
      customCurriculum: {
        listSubjects: async () => ({ items: [], nextCursor: null, hasMore: false }),
      },
    });
    const user = userEvent.setup();

    renderWithProviders(
      <>
        <PersonalisationView />
        <AuthModal />
      </>,
      deps,
    );
    assert.ok(screen.getByText('Sign in for personalized topic mastery'));

    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    const authDialog = screen.getByRole('dialog');
    await user.type(within(authDialog).getByLabelText(/^Email address/), 'adaeze@student.ng');
    await user.type(within(authDialog).getByLabelText(/^Password/), 'SecurePass123!');
    await user.click(within(authDialog).getByRole('button', { name: /^Sign in$/ }));

    await waitFor(() => {
      assert.ok(screen.getByText('No subjects available'));
      assert.equal(screen.queryByText('Loading topic mastery...'), null);
    });
  });

  it('labels insufficient-evidence prediction runs as Heuristic Score (Uncalibrated) instead of Calibrated Probability', async () => {
    const user = userEvent.setup();
    const deps = createTestDependencies({
      customPredictions: {
        getSubjectPredictions: async () => ({
          latest: {
            run: {
              id: 'run-1',
              subjectId: 'subj-mth',
              subjectCode: 'MTH',
              datasetId: 'ds-1',
              datasetVersion: 'ds-mth-v1',
              targetExamYear: 2026,
              strategyKey: 'calibrated_logistic_ensemble',
              modelVersion: 'calibrated-ensemble-v2.2',
              randomSeed: 42,
              backtestMetrics: {
                evaluationStatus: 'INSUFFICIENT_EVIDENCE',
                diagnosticReason:
                  'Rolling-origin backtesting requires at least 4 distinct observed exam years (found 2).',
                foldsEvaluated: 0,
                evaluationYears: [],
                brierScore: null,
                logLoss: null,
                meanAbsoluteError: null,
                top3HitRate: null,
                baselineBrierScore: null,
                calibrationCurve: [],
              },
              createdBy: 'admin-1',
              createdAt: '2026-01-01T00:00:00.000Z',
            },
            predictions: [
              {
                id: 'pred-1',
                runId: 'run-1',
                topicId: 'top-1',
                topicCode: 'MTH-1',
                topicTitle: 'Number and Numeration',
                rawScore: 0.72,
                calibratedProbability: 0.68,
                expectedQuestionSharePercent: 40,
                rankPosition: 1,
                evidence: {
                  observedYears: 2,
                  recencyWeightedSharePercent: 38,
                  syllabusWeightPercent: 25,
                  trendDirection: 'stable',
                  topDrivers: ['Syllabus weighting 25%'],
                },
              },
            ],
          },
          history: [],
        }),
      },
    });

    renderWithProviders(
      <>
        <PredictionEngineView initialSubjectId="subj-mth" />
        <AuthModal />
      </>,
      deps,
    );

    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    const authDialog = screen.getByRole('dialog');
    await user.type(within(authDialog).getByLabelText(/^Email address/), 'adaeze@student.ng');
    await user.type(within(authDialog).getByLabelText(/^Password/), 'SecurePass123!');
    await user.click(within(authDialog).getByRole('button', { name: /^Sign in$/ }));

    await waitFor(() => {
      assert.ok(screen.getByText(/Backtest Evidence Insufficient/i));
      assert.ok(screen.getByRole('columnheader', { name: 'Heuristic Score (Uncalibrated)' }));
      assert.equal(screen.queryByRole('columnheader', { name: 'Calibrated Probability' }), null);
      assert.ok(screen.getByText(/2 obs yr\(s\)/i));
    });
  });
});
