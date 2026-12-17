import assert from 'node:assert/strict';
import { render, type RenderResult } from '@testing-library/react';
import axe from 'axe-core';
import { createElement, type ReactElement } from 'react';
import type { BrowserAppDependencies } from '../../application/ports/browser-workspace.port.ts';
import { getPermissionsForRole, Role } from '../../domain/auth/rbac.ts';
import { ExamMode } from '../../domain/cbt/entities.ts';
import { ExamSessionStatus } from '../../domain/cbt/state-machine.ts';
import {
  SubjectCategory,
  SyllabusVersionStatus,
  type SubjectWithVersionSummary,
  type SyllabusTopic,
  type SyllabusTopicNode,
  type SyllabusVersion,
} from '../../domain/curriculum/entities.ts';
import { QuestionDifficulty } from '../../domain/questions/entities.ts';
import { BrowserServicesProvider } from '../context/BrowserServicesContext.tsx';
import { AuthProvider } from '../features/auth/AuthContext.tsx';

export const TEST_SUBJECTS: readonly SubjectWithVersionSummary[] = [
  {
    id: 'subj-mth',
    code: 'MTH',
    name: 'Mathematics',
    category: SubjectCategory.SCIENCE,
    description: 'Algebra, calculus, geometry, and statistics for UTME.',
    isActive: true,
    lockVersion: 1,
    createdBy: 'admin-1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    publishedVersionId: 'ver-mth-1',
    publishedVersionLabel: '2026.1',
    hasDraft: false,
    draftVersionId: null,
    publishedTopicCount: 3,
    versionCount: 1,
  },
  {
    id: 'subj-eng',
    code: 'ENG',
    name: 'Use of English',
    category: SubjectCategory.CORE,
    description: 'Comprehension passages, lexis, structure, and oral forms.',
    isActive: true,
    lockVersion: 1,
    createdBy: 'admin-1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    publishedVersionId: 'ver-eng-1',
    publishedVersionLabel: '2026.1',
    hasDraft: true,
    draftVersionId: 'ver-eng-2',
    publishedTopicCount: 4,
    versionCount: 2,
  },
];

export const TEST_VERSION: SyllabusVersion = {
  id: 'ver-mth-1',
  subjectId: 'subj-mth',
  versionNumber: 1,
  versionLabel: '2026.1',
  status: SyllabusVersionStatus.PUBLISHED,
  effectiveYear: 2026,
  changeSummary: 'Initial published UTME mathematics syllabus',
  checksum: 'fnv1a-test-01',
  publishedAt: '2026-01-05T00:00:00.000Z',
  publishedBy: 'admin-1',
  lockVersion: 1,
  createdBy: 'admin-1',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-05T00:00:00.000Z',
};

export const TEST_TOPICS_FLAT: readonly SyllabusTopic[] = [
  {
    id: 'top-1',
    syllabusVersionId: 'ver-mth-1',
    parentTopicId: null,
    topicCode: 'MTH-1',
    title: 'Number and Numeration',
    description: 'Number bases, fractions, decimals, and logarithms.',
    objectives: ['Convert between bases', 'Apply laws of logarithms'],
    recommendedTexts: ['New General Mathematics for SSS'],
    examWeightPercent: 25,
    sortOrder: 1,
    depth: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'top-1-1',
    syllabusVersionId: 'ver-mth-1',
    parentTopicId: 'top-1',
    topicCode: 'MTH-1.1',
    title: 'Indices and Logarithms',
    description: 'Laws of indices and logarithmic equations.',
    objectives: ['Solve exponential equations'],
    recommendedTexts: ['Hidden Facts in Mathematics'],
    examWeightPercent: 15,
    sortOrder: 1,
    depth: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'top-2',
    syllabusVersionId: 'ver-mth-1',
    parentTopicId: null,
    topicCode: 'MTH-2',
    title: 'Calculus and Differentiation',
    description: 'Limits, derivatives, and rates of change.',
    objectives: ['Differentiate polynomials from first principles'],
    recommendedTexts: ['Additional Mathematics for West Africa'],
    examWeightPercent: 30,
    sortOrder: 2,
    depth: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

export const TEST_TOPICS_TREE: readonly SyllabusTopicNode[] = [
  {
    ...TEST_TOPICS_FLAT[0]!,
    subtreeTopicCount: 2,
    subtreeWeightPercent: 40,
    children: [
      {
        ...TEST_TOPICS_FLAT[1]!,
        subtreeTopicCount: 1,
        subtreeWeightPercent: 15,
        children: [],
      },
    ],
  },
  {
    ...TEST_TOPICS_FLAT[2]!,
    subtreeTopicCount: 1,
    subtreeWeightPercent: 30,
    children: [],
  },
];

export function createTestDependencies(overrides?: {
  readonly authenticatedRole?: Role | null;
  readonly customCbt?: Partial<BrowserAppDependencies['cbt']>;
  readonly customCurriculum?: Partial<BrowserAppDependencies['curriculum']>;
  readonly customOfflineSync?: Partial<BrowserAppDependencies['offlineSync']>;
  readonly customMastery?: Partial<BrowserAppDependencies['mastery']>;
  readonly customPredictions?: Partial<BrowserAppDependencies['predictions']>;
}): BrowserAppDependencies {
  const role = overrides?.authenticatedRole ?? null;
  const studentUser = {
    id: 'user-1',
    email: 'adaeze@student.ng',
    fullName: 'Adaeze Okafor',
    role: role ?? Role.STUDENT,
    isActive: true,
    lockVersion: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };

  const noop = async () => undefined;

  return {
    logger: {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
      child: function () {
        return this;
      },
    },
    auth: {
      getBootstrapStatus: async () => ({ needsAdminBootstrap: false }),
      restoreSession: async () => null,
      login: async () => ({
        user: { ...studentUser, emailVerified: false },
        permissions: getPermissionsForRole(studentUser.role),
        token: 'test-token',
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      }),
      register: async (fullName, email) => ({
        user: { ...studentUser, fullName, email, role: Role.STUDENT, emailVerified: false },
        permissions: getPermissionsForRole(Role.STUDENT),
        token: 'test-token',
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      }),
      bootstrapAdmin: async (fullName, email) => ({
        user: { ...studentUser, fullName, email, role: Role.SUPER_ADMIN, emailVerified: false },
        permissions: getPermissionsForRole(Role.SUPER_ADMIN),
        token: 'test-token',
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      }),
      requestEmailVerification: async () => ({
        status: 'SANDBOX_PREVIEW' as const,
        deliveryMode: 'sandbox' as const,
        verificationToken: 'verify-tok-1',
      }),
      confirmEmailVerification: async () => ({
        user: { ...studentUser, emailVerified: true },
      }),
      requestPasswordReset: async () => ({
        accepted: true as const,
        message: 'If an account matches this email, reset instructions have been issued.',
        deliveryMode: 'sandbox' as const,
        resetToken: 'reset-tok-1',
      }),
      confirmPasswordReset: async () => ({ resetCompleted: true as const }),
      logout: noop,
    },
    users: {
      listUsers: async () => ({ items: [], nextCursor: null, hasMore: false }),
      updateUserRole: async () => {
        throw new Error('Not mocked');
      },
      updateUserStatus: async () => {
        throw new Error('Not mocked');
      },
      listAuditLogs: async () => ({ items: [], nextCursor: null, hasMore: false }),
    },
    curriculum: {
      getOverview: async () => ({
        versionCounts: {
          [SyllabusVersionStatus.PUBLISHED]: 2,
          [SyllabusVersionStatus.DRAFT]: 1,
          [SyllabusVersionStatus.ARCHIVED]: 0,
        },
        questionCounts: {
          draft: 0,
          in_review: 0,
          published: 12,
          archived: 0,
        },
      }),
      listSubjects: async ({ category, search }) => {
        const filtered = TEST_SUBJECTS.filter((s) => {
          if (category && s.category !== category) {
            return false;
          }
          if (search) {
            const q = search.toLowerCase();
            return s.code.toLowerCase().includes(q) || s.name.toLowerCase().includes(q);
          }
          return true;
        });
        return { items: filtered, nextCursor: null, hasMore: false };
      },
      createSubject: async () => {
        throw new Error('Not mocked');
      },
      updateSubject: async () => {
        throw new Error('Not mocked');
      },
      listSubjectVersions: async () => ({
        subject: TEST_SUBJECTS[0]!,
        versions: [TEST_VERSION],
      }),
      createDraftVersion: async () => {
        throw new Error('Not mocked');
      },
      getVersionTree: async () => ({
        subject: TEST_SUBJECTS[0]!,
        version: TEST_VERSION,
        tree: TEST_TOPICS_TREE,
        flatTopics: TEST_TOPICS_FLAT,
        totalTopics: TEST_TOPICS_FLAT.length,
        totalWeightPercent: 70,
        cacheVersion: 1,
      }),
      createTopic: async () => {
        throw new Error('Not mocked');
      },
      updateTopic: async () => {
        throw new Error('Not mocked');
      },
      deleteTopic: noop,
      bulkImportTopics: async () => ({ importedCount: 0, totalWeightPercent: 0 }),
      publishVersion: async () => TEST_VERSION,
      ...overrides?.customCurriculum,
    },
    questions: {
      listQuestions: async () => ({ items: [], nextCursor: null, hasMore: false }),
      getQuestionDetail: async () => {
        throw new Error('Not mocked');
      },
      createQuestion: async () => {
        throw new Error('Not mocked');
      },
      createQuestionDraft: async () => {
        throw new Error('Not mocked');
      },
      updateQuestionDraft: async () => {
        throw new Error('Not mocked');
      },
      publishQuestionVersion: async () => {
        throw new Error('Not mocked');
      },
    },
    extraction: {
      listExtractionJobs: async () => ({ items: [], nextCursor: null, hasMore: false }),
      listDeadLetters: async () => [],
      getExtractionJobDetail: async () => {
        throw new Error('Not mocked');
      },
      submitExtractionJob: async () => {
        throw new Error('Not mocked');
      },
      retryExtractionJob: async () => {
        throw new Error('Not mocked');
      },
      reviewExtractionSegment: async () => {
        throw new Error('Not mocked');
      },
      promoteExtractionSegment: async () => {
        throw new Error('Not mocked');
      },
    },
    media: {
      listMediaAssets: async () => ({ items: [], nextCursor: null, hasMore: false }),
      uploadMediaAsset: async () => {
        throw new Error('Not mocked');
      },
      deleteMediaAsset: noop,
    },
    cbt: {
      listCbtConfigs: async (subjectId) => {
        const all = [
          {
            id: 'cfg-mth-1',
            slug: 'utme-mth-mock-1',
            title: 'UTME Mathematics Full Timed Mock',
            subjectId: 'subj-mth',
            subjectCode: 'MTH',
            mode: ExamMode.TIMED_MOCK,
            durationSeconds: 1800,
            questionCount: 2,
            passMarkPercent: 50,
            topicFilterIds: [],
            difficultyMix: null,
            isDeterministicSeeded: true,
            isActive: true,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        ];
        return subjectId ? all.filter((c) => c.subjectId === subjectId) : all;
      },
      listCbtSessions: async () => [],
      startCbtSession: async () => ({
        session: {
          id: 'sess-1',
          configId: 'cfg-mth-1',
          studentId: 'user-1',
          subjectId: 'subj-mth',
          status: ExamSessionStatus.IN_PROGRESS,
          selectionSeed: 'utme-mth-mock-1:user-1',
          durationSeconds: 1800,
          startedAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 1800_000).toISOString(),
          submittedAt: null,
          gradedAt: null,
          totalQuestions: 2,
          answeredCount: 0,
          correctCount: null,
          scorePercent: null,
          utmeScaledScore: null,
          lockVersion: 1,
          clientMode: 'online',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        config: {
          id: 'cfg-mth-1',
          slug: 'utme-mth-mock-1',
          title: 'UTME Mathematics Full Timed Mock',
          subjectId: 'subj-mth',
          subjectCode: 'MTH',
          mode: ExamMode.TIMED_MOCK,
          durationSeconds: 1800,
          questionCount: 2,
          passMarkPercent: 50,
          topicFilterIds: [],
          difficultyMix: null,
          isDeterministicSeeded: true,
          isActive: true,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        items: [
          {
            id: 'item-1',
            sessionId: 'sess-1',
            questionId: 'q-1',
            questionVersionId: 'qv-1',
            questionCode: 'MTH-2025-Q01',
            topicId: 'top-1',
            topicCode: 'MTH-1',
            topicTitle: 'Number and Numeration',
            difficulty: QuestionDifficulty.MEDIUM,
            position: 1,
            stemBlocks: [
              { id: 'b1', type: 'text', text: 'Evaluate the expression below:' },
              {
                id: 'b2',
                type: 'formula',
                latex: '2^3 \\times 2^2',
                displayMode: true,
                fallbackText: '2^3 * 2^2',
              },
            ],
            options: [
              { key: 'A', blocks: [{ id: 'o1', type: 'text', text: '16' }] },
              { key: 'B', blocks: [{ id: 'o2', type: 'text', text: '32' }] },
              { key: 'C', blocks: [{ id: 'o3', type: 'text', text: '64' }] },
              { key: 'D', blocks: [{ id: 'o4', type: 'text', text: '8' }] },
            ],
          },
          {
            id: 'item-2',
            sessionId: 'sess-1',
            questionId: 'q-2',
            questionVersionId: 'qv-2',
            questionCode: 'MTH-2025-Q02',
            topicId: 'top-2',
            topicCode: 'MTH-2',
            topicTitle: 'Calculus and Differentiation',
            difficulty: QuestionDifficulty.HARD,
            position: 2,
            stemBlocks: [{ id: 'b3', type: 'text', text: 'Find dy/dx for y = x^3.' }],
            options: [
              { key: 'A', blocks: [{ id: 'o5', type: 'text', text: '3x^2' }] },
              { key: 'B', blocks: [{ id: 'o6', type: 'text', text: 'x^2' }] },
              { key: 'C', blocks: [{ id: 'o7', type: 'text', text: '3x' }] },
              { key: 'D', blocks: [{ id: 'o8', type: 'text', text: '6x' }] },
            ],
          },
        ],
        answers: [],
        serverNow: new Date().toISOString(),
        remainingSeconds: 1800,
      }),
      getCbtSession: async () => {
        throw new Error('Not mocked');
      },
      saveCbtAnswer: async () => ({
        sessionStatus: ExamSessionStatus.IN_PROGRESS,
        answeredCount: 1,
        remainingSeconds: 1795,
        lockVersion: 2,
      }),
      submitCbtSession: async () => {
        throw new Error('Not mocked');
      },
      listOfflinePacks: async () => [],
      downloadOfflinePack: async () => {
        throw new Error('Not mocked');
      },
      revokeOfflinePack: noop,
      ...overrides?.customCbt,
    },
    analytics: {
      getSubjectAnalytics: async () => {
        throw new Error('Not mocked');
      },
      recomputeSubjectAnalytics: async () => {
        throw new Error('Not mocked');
      },
    },
    predictions: {
      getSubjectPredictions: async () => {
        throw new Error('Not mocked');
      },
      runPredictionModel: async () => {
        throw new Error('Not mocked');
      },
      ...overrides?.customPredictions,
    },
    mastery: {
      getStudentMastery: async () => ({
        subjectId: 'subj-mth',
        subjectCode: 'MTH',
        strategyKey: 'confidence_weighted',
        recommendationVersion: 'v1',
        topics: [],
        recommendations: [],
      }),
      ...overrides?.customMastery,
    },
    billing: {
      listBillingPlans: async () => [],
      getBillingOverview: async () => {
        throw new Error('Not mocked');
      },
      initializeCheckout: async () => {
        throw new Error('Not mocked');
      },
      confirmSandboxWebhook: async () => ({ status: 'verified', subscriptionId: null }),
      cancelSubscription: async () => {
        throw new Error('Not mocked');
      },
    },
    offlineStorage: {
      saveExamPack: noop,
      listExamPacks: async () => [],
      removeExamPack: noop,
      enqueueOutbox: noop,
      listOutbox: async () => [],
      removeOutboxOp: noop,
      saveEntitlementSnapshot: noop,
      getEntitlementSnapshot: async () => null,
      getStorageHealth: async () => ({ supported: false, quotaBytes: null, usageBytes: null }),
    },
    offlineSync: {
      setSessionActive: () => {},
      enqueueOperation: noop,
      flushOutbox: async () => ({
        syncedCount: 0,
        duplicateCount: 0,
        conflictCount: 0,
        remainingCount: 0,
        outcomes: [],
      }),
      listStudyNotes: async () => [],
      ...overrides?.customOfflineSync,
    },
    notifications: {
      listNotifications: async () => ({ items: [], unreadCount: 0 }),
      markNotificationRead: async () => {
        throw new Error('Not mocked');
      },
      flushNotificationOutbox: async () => ({ processedCount: 0, pendingRemaining: 0 }),
      retryNotificationDeadLetter: async () => ({ requeued: false }),
    },
    monitoring: {
      getMonitoringSnapshot: async () => {
        throw new Error('Not mocked');
      },
    },
  };
}

export function renderWithProviders(
  ui: ReactElement,
  dependencies: BrowserAppDependencies = createTestDependencies(),
): RenderResult {
  return render(
    createElement(BrowserServicesProvider, {
      dependencies,
      children: createElement(AuthProvider, { children: ui }),
    }),
  );
}

/**
 * Structural WCAG 2.2 accessibility audit under JSDOM.
 * Note: JSDOM does not resolve compiled Tailwind v4 stylesheets or compute visual pixel styles,
 * so `color-contrast` cannot be evaluated accurately here and is verified separately with
 * `color-contrast` enabled in real headless Chromium (`npm run test:browser`).
 */
export async function assertNoAxeViolations(container: HTMLElement): Promise<void> {
  const results = await axe.run(container, {
    rules: {
      'color-contrast': { enabled: false },
    },
  });
  assert.equal(
    results.violations.length,
    0,
    `Expected zero axe-core accessibility violations, found:\n${results.violations
      .map((v) => `- [${v.id}] ${v.help} (${v.nodes.length} node(s))`)
      .join('\n')}`,
  );
}
