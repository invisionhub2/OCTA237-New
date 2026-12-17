import type { AuditLogRecord, PublicUser } from '../../application/ports/auth.repository.port.ts';
import {
  ClientGatewayError,
  type BrowserAuthGateway,
  type BrowserUserGateway,
  type BrowserCurriculumGateway,
  type BrowserQuestionGateway,
  type BrowserExtractionGateway,
  type BrowserMediaGateway,
  type BrowserCbtGateway,
  type BrowserAnalyticsGateway,
  type BrowserPredictionGateway,
  type BrowserMasteryGateway,
  type BrowserBillingGateway,
  type BrowserNotificationGateway,
  type BrowserMonitoringGateway,
  type BrowserOfflineSyncGateway,
} from '../../application/ports/browser-workspace.port.ts';
import type { OfflinePackDownloadRecord } from '../../application/ports/cbt.port.ts';
import type { DeadLetterJobRecord } from '../../application/ports/job-queue.port.ts';
import type {
  ErrorMonitorRecord,
  MetricsSnapshot,
} from '../../application/ports/notifications.port.ts';
import type { StudyNoteRecord } from '../../application/ports/sync.port.ts';
import type { SessionAuthResult } from '../../application/services/auth.service.ts';
import type { SyllabusTreeResponse } from '../../application/services/curriculum.service.ts';
import type { MediaAssetWithVariants } from '../../application/services/media.service.ts';
import type { AnalyticsDatasetDetail } from '../../domain/analytics/entities.ts';
import type { Permission, Role } from '../../domain/auth/rbac.ts';
import type {
  EntitlementSnapshot,
  PaymentProviderKey,
  PaymentTransactionRecord,
  PlanCode,
  SubscriptionPlan,
  SubscriptionRecord,
} from '../../domain/billing/entities.ts';
import type { ExamConfig, ExamSession, ExamSessionDetail } from '../../domain/cbt/entities.ts';
import type { ExamSessionStatus } from '../../domain/cbt/state-machine.ts';
import type {
  Subject,
  SubjectCategory,
  SubjectWithVersionSummary,
  SyllabusTopic,
  SyllabusVersion,
  SyllabusVersionStatus,
} from '../../domain/curriculum/entities.ts';
import type { ImportFormat } from '../../domain/curriculum/import-strategies.ts';
import type { ExtractionJob, ExtractionSegmentRecord } from '../../domain/extraction/entities.ts';
import type { ExtractionJobStatus } from '../../domain/extraction/state-machine.ts';
import type { StudentMasteryOverview } from '../../domain/mastery/entities.ts';
import type { MasteryStrategyKey } from '../../domain/mastery/strategies.ts';
import type {
  MediaAsset,
  MediaAssetStatus,
  ResponsiveMediaVariants,
} from '../../domain/media/entities.ts';
import type { NotificationRecord } from '../../domain/notifications/entities.ts';
import type { CursorPage } from '../../domain/pagination/cursor.ts';
import type { PredictionRun, PredictionRunDetail } from '../../domain/predictions/entities.ts';
import type { PredictionStrategyKey } from '../../domain/predictions/strategies.ts';
import type { ContentBlock } from '../../domain/questions/content-blocks.ts';
import type {
  OptionKey,
  QuestionDifficulty,
  QuestionOption,
  QuestionVersion,
  QuestionVersionStatus,
  QuestionWithActiveVersion,
} from '../../domain/questions/entities.ts';
import type { OfflineOutboxOperation, SyncOperationOutcome } from '../../domain/sync/conflict.ts';
import { getClientConfig } from '../config/env.ts';

export class ApiClientError extends ClientGatewayError {
  constructor(
    message: string,
    statusCode: number,
    code: string,
    details?: Readonly<Record<string, unknown>>,
    correlationId?: string,
  ) {
    super(message, statusCode, code, details, correlationId);
    this.name = 'ApiClientError';
  }
}

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

/**
 * In-memory bearer token holder. Intentionally NEVER persisted to localStorage
 * or sessionStorage to protect against cross-site script token exfiltration.
 */
let memoryBearerToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryBearerToken = token;
}

export function getAuthToken(): string | null {
  return memoryBearerToken;
}

function resolveApiUrl(path: string): string {
  const base = getClientConfig().apiBaseUrl;
  const v1Base = base.endsWith('/v1') ? base : `${base}/v1`;
  return `${v1Base}${path.startsWith('/') ? path : `/${path}`}`;
}

async function request<T>(
  path: string,
  options: {
    readonly method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    readonly body?: unknown;
    readonly signal?: AbortSignal;
    readonly timeoutMs?: number;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'octa237',
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (memoryBearerToken !== null) {
    headers.Authorization = `Bearer ${memoryBearerToken}`;
  }

  const timeoutController = new AbortController();
  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
  const externalSignal = options.signal;
  const abortHandler = () => timeoutController.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      timeoutController.abort();
    } else {
      externalSignal.addEventListener('abort', abortHandler, { once: true });
    }
  }

  let response: Response;
  try {
    response = await fetch(resolveApiUrl(path), {
      method: options.method ?? 'GET',
      headers,
      credentials: 'include',
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: timeoutController.signal,
    });
  } catch (error) {
    const isTimeout =
      error instanceof Error && error.name === 'AbortError' && !externalSignal?.aborted;
    throw new ApiClientError(
      isTimeout
        ? 'The request timed out while waiting for the server.'
        : 'Unable to reach the server. Check your network connection and try again.',
      0,
      isTimeout ? 'REQUEST_TIMEOUT' : 'NETWORK_ERROR',
    );
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', abortHandler);
    }
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const headerCorrelationId = response.headers.get('X-Correlation-Id') ?? undefined;
  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    throw new ApiClientError(
      'Unexpected response format from server.',
      response.status,
      'PARSE_ERROR',
      undefined,
      headerCorrelationId,
    );
  }

  if (!response.ok) {
    const errObj =
      typeof parsed === 'object' && parsed !== null
        ? (parsed as { error?: Record<string, unknown> }).error
        : undefined;
    const message =
      typeof errObj?.message === 'string' ? errObj.message : 'Request could not be completed.';
    const code = typeof errObj?.code === 'string' ? errObj.code : 'REQUEST_FAILED';
    const details =
      typeof errObj?.details === 'object' && errObj.details !== null
        ? (errObj.details as Record<string, unknown>)
        : undefined;
    const correlationId =
      typeof errObj?.correlationId === 'string' ? errObj.correlationId : headerCorrelationId;
    throw new ApiClientError(message, response.status, code, details, correlationId);
  }

  if (typeof parsed !== 'object' || parsed === null || !('data' in parsed)) {
    throw new ApiClientError(
      'Server returned an incomplete response envelope.',
      response.status,
      'INVALID_ENVELOPE',
      undefined,
      headerCorrelationId,
    );
  }

  return (parsed as { data: T }).data;
}

function buildQuery(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export const apiClient: BrowserAuthGateway &
  BrowserUserGateway &
  BrowserCurriculumGateway &
  BrowserQuestionGateway &
  BrowserExtractionGateway &
  BrowserMediaGateway &
  BrowserCbtGateway &
  BrowserAnalyticsGateway &
  BrowserPredictionGateway &
  BrowserMasteryGateway &
  BrowserBillingGateway &
  BrowserOfflineSyncGateway &
  BrowserNotificationGateway &
  BrowserMonitoringGateway = {
  // Token holder (strictly in-memory)
  setBearerToken: setAuthToken,
  getBearerToken: getAuthToken,

  // Auth
  getBootstrapStatus: () =>
    request<{ readonly needsAdminBootstrap: boolean }>('/auth/bootstrap-status'),
  bootstrapAdmin: (body: { email: string; fullName: string; password: string }) =>
    request<SessionAuthResult>('/auth/bootstrap-admin', { method: 'POST', body }),
  register: (body: { email: string; fullName: string; password: string }) =>
    request<SessionAuthResult>('/auth/register', { method: 'POST', body }),
  login: (body: { email: string; password: string }) =>
    request<SessionAuthResult>('/auth/login', { method: 'POST', body }),
  logout: () => request<void>('/auth/logout', { method: 'POST' }),
  requestEmailVerification: () =>
    request<{
      readonly status: 'SENT' | 'ALREADY_VERIFIED' | 'SANDBOX_PREVIEW';
      readonly deliveryMode: 'live' | 'sandbox';
      readonly verificationToken?: string;
    }>('/auth/verify-email/request', { method: 'POST' }),
  confirmEmailVerification: (token: string) =>
    request<{ readonly user: PublicUser }>('/auth/verify-email/confirm', {
      method: 'POST',
      body: { token },
    }),
  requestPasswordReset: (email: string) =>
    request<{
      readonly accepted: true;
      readonly message: string;
      readonly deliveryMode?: 'live' | 'sandbox';
      readonly resetToken?: string;
    }>('/auth/password-reset/request', {
      method: 'POST',
      body: { email },
    }),
  confirmPasswordReset: (token: string, newPassword: string) =>
    request<{ readonly resetCompleted: true }>('/auth/password-reset/confirm', {
      method: 'POST',
      body: { token, newPassword },
    }),
  getMe: () =>
    request<{
      readonly user: PublicUser;
      readonly permissions: readonly Permission[];
    }>('/auth/me'),

  // Users & Audit
  listUsers: (params: { cursor?: string; limit?: number; role?: Role; search?: string }) =>
    request<CursorPage<PublicUser>>(`/users${buildQuery(params)}`),
  updateUserRole: (userId: string, body: { role: Role; expectedLockVersion: number }) =>
    request<PublicUser>(`/users/${userId}/role`, { method: 'PATCH', body }),
  updateUserStatus: (userId: string, body: { isActive: boolean; expectedLockVersion: number }) =>
    request<PublicUser>(`/users/${userId}/status`, { method: 'PATCH', body }),
  listAuditLogs: (params: {
    cursor?: string;
    limit?: number;
    resourceType?: string;
    action?: string;
  }) => request<CursorPage<AuditLogRecord>>(`/audit-logs${buildQuery(params)}`),

  // Overview & Subjects
  getOverview: () =>
    request<{
      readonly versionCounts: Readonly<Record<SyllabusVersionStatus, number>>;
      readonly questionCounts: Readonly<Record<QuestionVersionStatus, number>>;
    }>('/overview'),
  listSubjects: (params: {
    cursor?: string;
    limit?: number;
    category?: SubjectCategory;
    search?: string;
    includeInactive?: boolean;
  }) => request<CursorPage<SubjectWithVersionSummary>>(`/subjects${buildQuery(params)}`),
  createSubject: (body: {
    code: string;
    name: string;
    category: SubjectCategory;
    description: string;
  }) => request<Subject>('/subjects', { method: 'POST', body }),
  updateSubject: (
    subjectId: string,
    body: {
      name?: string;
      category?: SubjectCategory;
      description?: string;
      isActive?: boolean;
      expectedLockVersion: number;
    },
  ) => request<Subject>(`/subjects/${subjectId}`, { method: 'PATCH', body }),

  // Syllabus Versions & Topics
  listSubjectVersions: (subjectId: string) =>
    request<{ readonly subject: Subject; readonly versions: readonly SyllabusVersion[] }>(
      `/subjects/${subjectId}/versions`,
    ),
  createDraftVersion: (
    subjectId: string,
    body: {
      versionLabel: string;
      effectiveYear: number;
      changeSummary: string;
      cloneFromPublished: boolean;
    },
  ) => request<SyllabusVersion>(`/subjects/${subjectId}/versions`, { method: 'POST', body }),
  getVersionTree: (versionId: string) =>
    request<SyllabusTreeResponse>(`/syllabus-versions/${versionId}/tree`),
  createTopic: (
    versionId: string,
    body: {
      parentTopicId: string | null;
      topicCode: string;
      title: string;
      description: string;
      objectives: string[];
      recommendedTexts: string[];
      examWeightPercent: number;
      sortOrder: number;
    },
  ) => request<SyllabusTopic>(`/syllabus-versions/${versionId}/topics`, { method: 'POST', body }),
  updateTopic: (
    topicId: string,
    body: {
      parentTopicId?: string | null;
      title?: string;
      description?: string;
      objectives?: string[];
      recommendedTexts?: string[];
      examWeightPercent?: number;
      sortOrder?: number;
    },
  ) => request<SyllabusTopic>(`/syllabus-topics/${topicId}`, { method: 'PATCH', body }),
  deleteTopic: (topicId: string) =>
    request<void>(`/syllabus-topics/${topicId}`, { method: 'DELETE' }),
  bulkImportTopics: (
    versionId: string,
    body: { format: ImportFormat; content: string; mode: 'replace' | 'append' },
  ) =>
    request<{ readonly importedCount: number; readonly totalWeightPercent: number }>(
      `/syllabus-versions/${versionId}/import`,
      { method: 'POST', body },
    ),
  publishVersion: (versionId: string, expectedLockVersion: number) =>
    request<SyllabusVersion>(`/syllabus-versions/${versionId}/publish`, {
      method: 'POST',
      body: { expectedLockVersion },
    }),

  // Question Bank (Phase 6)
  listQuestions: (params: {
    cursor?: string;
    limit?: number;
    subjectId?: string;
    topicId?: string;
    difficulty?: QuestionDifficulty;
    status?: QuestionVersionStatus;
    search?: string;
  }) => request<CursorPage<QuestionWithActiveVersion>>(`/questions${buildQuery(params)}`),
  getQuestionDetail: (questionId: string) =>
    request<{
      readonly detail: QuestionWithActiveVersion;
      readonly versions: readonly QuestionVersion[];
      readonly assets: readonly MediaAsset[];
    }>(`/questions/${questionId}`),
  createQuestion: (body: {
    questionCode: string;
    subjectId: string;
    syllabusVersionId: string | null;
    topicId: string | null;
    examYear: number;
    paperType: string;
    difficulty: QuestionDifficulty;
    sourceProvenance: string;
    versionLabel: string;
    sourceBlocks: readonly ContentBlock[];
    stemBlocks: readonly ContentBlock[];
    options: readonly QuestionOption[];
    correctOption: OptionKey;
    explanationBlocks: readonly ContentBlock[];
  }) => request<QuestionWithActiveVersion>('/questions', { method: 'POST', body }),
  createQuestionDraft: (
    questionId: string,
    body: { versionLabel: string; cloneFromVersionId: string | null },
  ) => request<QuestionVersion>(`/questions/${questionId}/versions`, { method: 'POST', body }),
  updateQuestionDraft: (
    versionId: string,
    body: {
      topicId?: string | null;
      difficulty?: QuestionDifficulty;
      versionLabel?: string;
      sourceBlocks: readonly ContentBlock[];
      stemBlocks: readonly ContentBlock[];
      options: readonly QuestionOption[];
      correctOption: OptionKey;
      explanationBlocks: readonly ContentBlock[];
      expectedLockVersion: number;
    },
  ) => request<QuestionVersion>(`/question-versions/${versionId}`, { method: 'PATCH', body }),
  publishQuestionVersion: (versionId: string, expectedLockVersion: number) =>
    request<QuestionVersion>(`/question-versions/${versionId}/publish`, {
      method: 'POST',
      body: { expectedLockVersion },
    }),

  // Extraction Pipeline (Phase 7)
  listExtractionJobs: (params: {
    cursor?: string;
    limit?: number;
    subjectId?: string;
    status?: ExtractionJobStatus;
  }) => request<CursorPage<ExtractionJob>>(`/extraction-jobs${buildQuery(params)}`),
  listDeadLetters: () => request<readonly DeadLetterJobRecord[]>('/extraction-jobs/dead-letters'),
  getExtractionJobDetail: (jobId: string) =>
    request<{
      readonly job: ExtractionJob;
      readonly segments: readonly ExtractionSegmentRecord[];
    }>(`/extraction-jobs/${jobId}`),
  submitExtractionJob: (body: {
    subjectId: string;
    syllabusVersionId?: string | null;
    sourceFilename: string;
    contentType: 'text/plain' | 'text/markdown' | 'application/pdf' | 'image/png' | 'image/jpeg';
    rawTextContent?: string;
    base64ImagePayload?: string;
    examYear: number;
    idempotencyKey?: string;
    chunkSize?: number;
    concurrencyLimit?: number;
  }) =>
    request<{ readonly job: ExtractionJob; readonly deduplicated: boolean }>('/extraction-jobs', {
      method: 'POST',
      body,
    }),
  retryExtractionJob: (jobId: string) =>
    request<ExtractionJob>(`/extraction-jobs/${jobId}/retry`, { method: 'POST' }),
  reviewExtractionSegment: (
    segmentId: string,
    body: {
      decision: 'approve' | 'reject';
      reconstructedBlocks?: readonly ContentBlock[];
      proposedOptions?: readonly QuestionOption[];
      proposedCorrectOption?: OptionKey;
      matchedTopicId?: string | null;
      difficulty?: QuestionDifficulty;
    },
  ) =>
    request<ExtractionSegmentRecord>(`/extraction-segments/${segmentId}/review`, {
      method: 'PATCH',
      body,
    }),
  promoteExtractionSegment: (
    segmentId: string,
    body: {
      questionCode?: string;
      topicId?: string | null;
      difficulty?: QuestionDifficulty;
      publishImmediately?: boolean;
    },
  ) =>
    request<{
      readonly segment: ExtractionSegmentRecord;
      readonly question: QuestionWithActiveVersion;
    }>(`/extraction-segments/${segmentId}/promote`, { method: 'POST', body }),

  // Media Library (Phase 8)
  listMediaAssets: (params: {
    cursor?: string;
    limit?: number;
    status?: MediaAssetStatus;
    search?: string;
  }) => request<CursorPage<MediaAssetWithVariants>>(`/media-assets${buildQuery(params)}`),
  uploadMediaAsset: (body: {
    originalFilename: string;
    mimeType: string;
    base64Data?: string;
    remoteUrl?: string;
  }) =>
    request<{
      readonly asset: MediaAsset;
      readonly variants: ResponsiveMediaVariants;
      readonly reused: boolean;
    }>('/media-assets', { method: 'POST', body }),
  deleteMediaAsset: (assetId: string) =>
    request<void>(`/media-assets/${assetId}`, { method: 'DELETE' }),

  // Practice & CBT Engine (Phase 9)
  listCbtConfigs: (subjectId?: string) =>
    request<readonly ExamConfig[]>(`/cbt/configs${buildQuery({ subjectId })}`),
  listCbtSessions: () => request<readonly ExamSession[]>('/cbt/sessions'),
  startCbtSession: (body: {
    configId: string;
    selectionSeed?: string;
    clientMode?: 'online' | 'offline';
  }) => request<ExamSessionDetail>('/cbt/sessions', { method: 'POST', body }),
  getCbtSession: (sessionId: string) => request<ExamSessionDetail>(`/cbt/sessions/${sessionId}`),
  saveCbtAnswer: (
    sessionId: string,
    body: {
      questionId: string;
      selectedOption: OptionKey | null;
      isFlagged: boolean;
      timeSpentSeconds: number;
      idempotencyKey: string;
    },
  ) =>
    request<{
      readonly sessionStatus: ExamSessionStatus;
      readonly answeredCount: number;
      readonly remainingSeconds: number;
      readonly lockVersion: number;
    }>(`/cbt/sessions/${sessionId}/answers`, { method: 'PUT', body }),
  submitCbtSession: (sessionId: string) =>
    request<ExamSessionDetail>(`/cbt/sessions/${sessionId}/submit`, { method: 'POST' }),
  listOfflinePacks: () => request<readonly OfflinePackDownloadRecord[]>('/cbt/offline-packs'),
  downloadOfflinePack: (subjectId: string) =>
    request<{
      readonly subjectId: string;
      readonly packVersion: string;
      readonly exportedAt: string;
      readonly entitlementExpiresAt: string;
      readonly questions: readonly {
        readonly questionId: string;
        readonly questionVersionId: string;
        readonly questionCode: string;
        readonly topicId: string | null;
        readonly difficulty: string;
        readonly stemBlocks: readonly ContentBlock[];
        readonly options: readonly QuestionOption[];
        readonly correctOption: OptionKey;
        readonly explanationBlocks: readonly ContentBlock[];
      }[];
    }>(`/cbt/offline-packs/${subjectId}`),
  revokeOfflinePack: (subjectId: string) =>
    request<void>(`/cbt/offline-packs/${subjectId}`, { method: 'DELETE' }),

  // Historical Analytics (Phase 10)
  getSubjectAnalytics: (subjectId: string) =>
    request<AnalyticsDatasetDetail>(`/analytics/subjects/${subjectId}`),
  recomputeSubjectAnalytics: (subjectId: string) =>
    request<AnalyticsDatasetDetail>(`/analytics/subjects/${subjectId}/recompute`, {
      method: 'POST',
    }),

  // Prediction Engine (Phase 11)
  getSubjectPredictions: (subjectId: string) =>
    request<{
      readonly latest: PredictionRunDetail;
      readonly history: readonly PredictionRun[];
    }>(`/predictions/subjects/${subjectId}`),
  runPredictionModel: (body: {
    subjectId: string;
    strategyKey: PredictionStrategyKey;
    targetExamYear?: number;
    randomSeed?: number;
  }) => request<PredictionRunDetail>('/predictions/run', { method: 'POST', body }),

  // Personalisation & Mastery (Phase 12)
  getStudentMastery: (subjectId: string, strategy: MasteryStrategyKey = 'confidence_weighted') =>
    request<StudentMasteryOverview>(`/mastery/subjects/${subjectId}${buildQuery({ strategy })}`),

  // Subscriptions & Payments (Phase 13)
  listBillingPlans: () => request<readonly SubscriptionPlan[]>('/billing/plans'),
  getBillingOverview: () =>
    request<{
      readonly plans: readonly SubscriptionPlan[];
      readonly subscription: SubscriptionRecord | null;
      readonly entitlements: EntitlementSnapshot;
      readonly transactions: readonly PaymentTransactionRecord[];
    }>('/billing/overview'),
  initializeCheckout: (body: {
    planCode: Exclude<PlanCode, 'free'>;
    provider: PaymentProviderKey;
    idempotencyKey: string;
  }) =>
    request<{
      readonly transaction: PaymentTransactionRecord;
      readonly providerMode: 'live' | 'sandbox';
    }>('/billing/checkout', { method: 'POST', body }),
  confirmSandboxWebhook: (body: { provider: PaymentProviderKey; providerReference: string }) =>
    request<{ readonly status: string; readonly subscriptionId: string | null }>(
      '/billing/sandbox/confirm-webhook',
      { method: 'POST', body },
    ),
  cancelSubscription: () =>
    request<SubscriptionRecord>('/billing/subscription/cancel', { method: 'POST' }),

  // Offline Outbox Sync (Phase 14)
  syncOfflineBatch: (operations: readonly OfflineOutboxOperation[]) =>
    request<{
      readonly outcomes: readonly SyncOperationOutcome[];
      readonly serverEntitlements: EntitlementSnapshot;
    }>('/sync/batch', { method: 'POST', body: { operations } }),
  listStudyNotes: () => request<readonly StudyNoteRecord[]>('/sync/notes'),

  // Notifications & Monitoring (Phase 15)
  listNotifications: () =>
    request<{
      readonly items: readonly NotificationRecord[];
      readonly unreadCount: number;
    }>('/notifications'),
  markNotificationRead: (notificationId: string) =>
    request<NotificationRecord>(`/notifications/${notificationId}/read`, { method: 'POST' }),
  getMonitoringSnapshot: () =>
    request<{
      readonly storageBackend: 'postgres' | 'memory';
      readonly queue: {
        readonly backend: 'bullmq' | 'in-process';
        readonly activeWorkers: number;
        readonly deadLetterCount: number;
      };
      readonly metrics: MetricsSnapshot;
      readonly recentErrors: readonly ErrorMonitorRecord[];
      readonly totalCapturedErrors: number;
      readonly pendingOutboxCount: number;
      readonly recentDeliveries: readonly NotificationRecord[];
      readonly notificationDeadLetters: readonly DeadLetterJobRecord[];
    }>('/monitoring/metrics'),
  flushNotificationOutbox: () =>
    request<{ readonly processedCount: number; readonly pendingRemaining: number }>(
      '/monitoring/outbox/flush',
      { method: 'POST' },
    ),
  retryNotificationDeadLetter: (deadLetterId: string) =>
    request<{ readonly requeued: boolean }>(`/monitoring/dlq/${deadLetterId}/retry`, {
      method: 'POST',
    }),
};
