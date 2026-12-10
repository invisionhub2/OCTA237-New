import './dom-env.ts';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ClientGatewayError } from '../../application/ports/browser-workspace.port.ts';
import { AuthModal } from '../features/auth/AuthModal.tsx';
import PersonalisationView from '../features/mastery/PersonalisationView.tsx';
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
});
