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
import type { OfflinePackDownloadRecord } from './cbt.port.ts';
import type { StudyNoteRecord } from './sync.port.ts';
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
import type { SessionAuthResult } from '../services/auth.service.ts';
import type { SyllabusTreeResponse } from '../services/curriculum.service.ts';
import type { MediaAssetWithVariants } from '../services/media.service.ts';

export type { SyllabusTreeResponse };
import type { AuditLogRecord, PublicUser } from './auth.repository.port.ts';
import type { DeadLetterJobRecord } from './job-queue.port.ts';
import type { Logger } from './logger.port.ts';
import type { ErrorMonitorRecord, MetricsSnapshot } from './notifications.port.ts';

/**
 * Application-facing client gateway error abstraction so presentation modules can handle
 * failed remote operations without depending on concrete HTTP infrastructure classes.
 */
export class ClientGatewayError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: Readonly<Record<string, unknown>>;
  public readonly correlationId?: string;

  constructor(
    message: string,
    statusCode: number,
    code: string,
    details?: Readonly<Record<string, unknown>>,
    correlationId?: string,
  ) {
    super(message);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.correlationId = correlationId;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export interface OfflineExamPackQuestion {
  readonly questionId: string;
  readonly questionVersionId: string;
  readonly questionCode: string;
  readonly topicId: string | null;
  readonly difficulty: string;
  readonly stemBlocks: readonly ContentBlock[];
  readonly options: readonly QuestionOption[];
  readonly correctOption: OptionKey;
  readonly explanationBlocks: readonly ContentBlock[];
}

export interface OfflineExamPack {
  readonly subjectId: string;
  readonly subjectCode: string;
  readonly subjectName: string;
  readonly packVersion: string;
  readonly exportedAt: string;
  readonly entitlementExpiresAt: string;
  readonly questions: readonly OfflineExamPackQuestion[];
}

export interface OutboxQueueEntry {
  readonly operation: OfflineOutboxOperation;
  readonly status: 'PENDING' | 'CONFLICT' | 'FAILED';
  readonly conflictReason?: string | null;
  readonly serverRecord?: Readonly<Record<string, unknown>> | null;
  readonly createdAt: string;
}

export interface StorageHealthInfo {
  readonly supported: boolean;
  readonly quotaBytes: number | null;
  readonly usageBytes: number | null;
}

export interface SyncFlushSummary {
  readonly syncedCount: number;
  readonly duplicateCount: number;
  readonly conflictCount: number;
  readonly remainingCount: number;
  readonly outcomes: readonly SyncOperationOutcome[];
}

export interface MonitoringSnapshot {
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
}

export interface BrowserAuthGateway {
  setBearerToken(token: string | null): void;
  getBearerToken(): string | null;
  getBootstrapStatus(): Promise<{ readonly needsAdminBootstrap: boolean }>;
  bootstrapAdmin(body: {
    email: string;
    fullName: string;
    password: string;
  }): Promise<SessionAuthResult>;
  register(body: { email: string; fullName: string; password: string }): Promise<SessionAuthResult>;
  login(body: { email: string; password: string }): Promise<SessionAuthResult>;
  logout(): Promise<void>;
  requestEmailVerification(): Promise<{
    readonly status: 'SENT' | 'ALREADY_VERIFIED' | 'SANDBOX_PREVIEW';
    readonly deliveryMode: 'live' | 'sandbox';
    readonly verificationToken?: string;
  }>;
  confirmEmailVerification(token: string): Promise<{ readonly user: PublicUser }>;
  requestPasswordReset(email: string): Promise<{
    readonly accepted: true;
    readonly message: string;
    readonly deliveryMode?: 'live' | 'sandbox';
    readonly resetToken?: string;
  }>;
  confirmPasswordReset(
    token: string,
    newPassword: string,
  ): Promise<{ readonly resetCompleted: true }>;
  getMe(): Promise<{
    readonly user: PublicUser;
    readonly permissions: readonly Permission[];
  }>;
}

export interface BrowserAuthUseCases {
  getBootstrapStatus(): Promise<{ readonly needsAdminBootstrap: boolean }>;
  restoreSession(): Promise<{
    readonly user: PublicUser;
    readonly permissions: readonly Permission[];
  } | null>;
  login(email: string, password: string): Promise<SessionAuthResult>;
  register(fullName: string, email: string, password: string): Promise<SessionAuthResult>;
  bootstrapAdmin(fullName: string, email: string, password: string): Promise<SessionAuthResult>;
  requestEmailVerification(): Promise<{
    readonly status: 'SENT' | 'ALREADY_VERIFIED' | 'SANDBOX_PREVIEW';
    readonly deliveryMode: 'live' | 'sandbox';
    readonly verificationToken?: string;
  }>;
  confirmEmailVerification(token: string): Promise<{ readonly user: PublicUser }>;
  requestPasswordReset(email: string): Promise<{
    readonly accepted: true;
    readonly message: string;
    readonly deliveryMode?: 'live' | 'sandbox';
    readonly resetToken?: string;
  }>;
  confirmPasswordReset(
    token: string,
    newPassword: string,
  ): Promise<{ readonly resetCompleted: true }>;
  logout(): Promise<void>;
}

export interface BrowserUserGateway {
  listUsers(params: {
    cursor?: string;
    limit?: number;
    role?: Role;
    search?: string;
  }): Promise<CursorPage<PublicUser>>;
  updateUserRole(
    userId: string,
    body: { role: Role; expectedLockVersion: number },
  ): Promise<PublicUser>;
  updateUserStatus(
    userId: string,
    body: { isActive: boolean; expectedLockVersion: number },
  ): Promise<PublicUser>;
  listAuditLogs(params: {
    cursor?: string;
    limit?: number;
    resourceType?: string;
    action?: string;
  }): Promise<CursorPage<AuditLogRecord>>;
}

export interface BrowserCurriculumGateway {
  getOverview(): Promise<{
    readonly versionCounts: Readonly<Record<SyllabusVersionStatus, number>>;
    readonly questionCounts: Readonly<Record<QuestionVersionStatus, number>>;
  }>;
  listSubjects(params: {
    cursor?: string;
    limit?: number;
    category?: SubjectCategory;
    search?: string;
    includeInactive?: boolean;
  }): Promise<CursorPage<SubjectWithVersionSummary>>;
  createSubject(body: {
    code: string;
    name: string;
    category: SubjectCategory;
    description: string;
  }): Promise<Subject>;
  updateSubject(
    subjectId: string,
    body: {
      name?: string;
      category?: SubjectCategory;
      description?: string;
      isActive?: boolean;
      expectedLockVersion: number;
    },
  ): Promise<Subject>;
  listSubjectVersions(
    subjectId: string,
  ): Promise<{ readonly subject: Subject; readonly versions: readonly SyllabusVersion[] }>;
  createDraftVersion(
    subjectId: string,
    body: {
      versionLabel: string;
      effectiveYear: number;
      changeSummary: string;
      cloneFromPublished: boolean;
    },
  ): Promise<SyllabusVersion>;
  getVersionTree(versionId: string): Promise<SyllabusTreeResponse>;
  createTopic(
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
  ): Promise<SyllabusTopic>;
  updateTopic(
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
  ): Promise<SyllabusTopic>;
  deleteTopic(topicId: string): Promise<void>;
  bulkImportTopics(
    versionId: string,
    body: { format: ImportFormat; content: string; mode: 'replace' | 'append' },
  ): Promise<{ readonly importedCount: number; readonly totalWeightPercent: number }>;
  publishVersion(versionId: string, expectedLockVersion: number): Promise<SyllabusVersion>;
}

export interface BrowserQuestionGateway {
  listQuestions(params: {
    cursor?: string;
    limit?: number;
    subjectId?: string;
    topicId?: string;
    difficulty?: QuestionDifficulty;
    status?: QuestionVersionStatus;
    search?: string;
  }): Promise<CursorPage<QuestionWithActiveVersion>>;
  getQuestionDetail(questionId: string): Promise<{
    readonly detail: QuestionWithActiveVersion;
    readonly versions: readonly QuestionVersion[];
    readonly assets: readonly MediaAsset[];
  }>;
  createQuestion(body: {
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
  }): Promise<QuestionWithActiveVersion>;
  createQuestionDraft(
    questionId: string,
    body: { versionLabel: string; cloneFromVersionId: string | null },
  ): Promise<QuestionVersion>;
  updateQuestionDraft(
    versionId: string,
    body: {
      topicId?: string | null;
      difficulty?: QuestionDifficulty;
      versionLabel?: string;
      sourceBlocks?: readonly ContentBlock[];
      stemBlocks?: readonly ContentBlock[];
      options?: readonly QuestionOption[];
      correctOption?: OptionKey;
      explanationBlocks?: readonly ContentBlock[];
      expectedLockVersion: number;
    },
  ): Promise<QuestionVersion>;
  publishQuestionVersion(versionId: string, expectedLockVersion: number): Promise<QuestionVersion>;
}

export interface BrowserExtractionGateway {
  listExtractionJobs(params: {
    cursor?: string;
    limit?: number;
    subjectId?: string;
    status?: ExtractionJobStatus;
  }): Promise<CursorPage<ExtractionJob>>;
  listDeadLetters(): Promise<readonly DeadLetterJobRecord[]>;
  getExtractionJobDetail(jobId: string): Promise<{
    readonly job: ExtractionJob;
    readonly segments: readonly ExtractionSegmentRecord[];
  }>;
  submitExtractionJob(body: {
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
  }): Promise<{ readonly job: ExtractionJob; readonly deduplicated: boolean }>;
  retryExtractionJob(jobId: string): Promise<ExtractionJob>;
  reviewExtractionSegment(
    segmentId: string,
    body: {
      decision: 'approve' | 'reject';
      reconstructedBlocks?: readonly ContentBlock[];
      proposedOptions?: readonly QuestionOption[];
      proposedCorrectOption?: OptionKey;
      matchedTopicId?: string | null;
      difficulty?: QuestionDifficulty;
    },
  ): Promise<ExtractionSegmentRecord>;
  promoteExtractionSegment(
    segmentId: string,
    body: {
      questionCode?: string;
      topicId?: string | null;
      difficulty?: QuestionDifficulty;
      publishImmediately?: boolean;
    },
  ): Promise<{
    readonly segment: ExtractionSegmentRecord;
    readonly question: QuestionWithActiveVersion;
  }>;
}

export interface BrowserMediaGateway {
  listMediaAssets(params: {
    cursor?: string;
    limit?: number;
    status?: MediaAssetStatus;
    search?: string;
  }): Promise<CursorPage<MediaAssetWithVariants>>;
  uploadMediaAsset(body: {
    originalFilename: string;
    mimeType: string;
    base64Data?: string;
    remoteUrl?: string;
  }): Promise<{
    readonly asset: MediaAsset;
    readonly variants: ResponsiveMediaVariants;
    readonly reused: boolean;
  }>;
  deleteMediaAsset(assetId: string): Promise<void>;
}

export interface BrowserCbtGateway {
  listCbtConfigs(subjectId?: string): Promise<readonly ExamConfig[]>;
  listCbtSessions(): Promise<readonly ExamSession[]>;
  startCbtSession(body: {
    configId: string;
    selectionSeed?: string;
    clientMode?: 'online' | 'offline';
  }): Promise<ExamSessionDetail>;
  getCbtSession(sessionId: string): Promise<ExamSessionDetail>;
  saveCbtAnswer(
    sessionId: string,
    body: {
      questionId: string;
      selectedOption: OptionKey | null;
      isFlagged: boolean;
      timeSpentSeconds: number;
      idempotencyKey: string;
    },
  ): Promise<{
    readonly sessionStatus: ExamSessionStatus;
    readonly answeredCount: number;
    readonly remainingSeconds: number;
    readonly lockVersion: number;
  }>;
  submitCbtSession(sessionId: string): Promise<ExamSessionDetail>;
  listOfflinePacks(): Promise<readonly OfflinePackDownloadRecord[]>;
  downloadOfflinePack(subjectId: string): Promise<{
    readonly subjectId: string;
    readonly packVersion: string;
    readonly exportedAt: string;
    readonly entitlementExpiresAt: string;
    readonly questions: readonly OfflineExamPackQuestion[];
  }>;
  revokeOfflinePack(subjectId: string): Promise<void>;
}

export interface BrowserAnalyticsGateway {
  getSubjectAnalytics(subjectId: string): Promise<AnalyticsDatasetDetail>;
  recomputeSubjectAnalytics(subjectId: string): Promise<AnalyticsDatasetDetail>;
}

export interface BrowserPredictionGateway {
  getSubjectPredictions(subjectId: string): Promise<{
    readonly latest: PredictionRunDetail;
    readonly history: readonly PredictionRun[];
  }>;
  runPredictionModel(body: {
    subjectId: string;
    strategyKey: PredictionStrategyKey;
    targetExamYear?: number;
    randomSeed?: number;
  }): Promise<PredictionRunDetail>;
}

export interface BrowserMasteryGateway {
  getStudentMastery(
    subjectId: string,
    strategy?: MasteryStrategyKey,
  ): Promise<StudentMasteryOverview>;
}

export interface BrowserBillingGateway {
  listBillingPlans(): Promise<readonly SubscriptionPlan[]>;
  getBillingOverview(): Promise<{
    readonly plans: readonly SubscriptionPlan[];
    readonly subscription: SubscriptionRecord | null;
    readonly entitlements: EntitlementSnapshot;
    readonly transactions: readonly PaymentTransactionRecord[];
  }>;
  initializeCheckout(body: {
    planCode: Exclude<PlanCode, 'free'>;
    provider: PaymentProviderKey;
    idempotencyKey: string;
  }): Promise<{
    readonly transaction: PaymentTransactionRecord;
    readonly providerMode: 'live' | 'sandbox';
  }>;
  confirmSandboxWebhook(body: {
    provider: PaymentProviderKey;
    providerReference: string;
  }): Promise<{ readonly status: string; readonly subscriptionId: string | null }>;
  cancelSubscription(): Promise<SubscriptionRecord>;
}

export interface BrowserOfflineStorePort {
  saveExamPack(pack: OfflineExamPack): Promise<void>;
  listExamPacks(): Promise<readonly OfflineExamPack[]>;
  removeExamPack(subjectId: string): Promise<void>;
  enqueueOutbox(entry: OutboxQueueEntry): Promise<void>;
  listOutbox(): Promise<readonly OutboxQueueEntry[]>;
  removeOutboxOp(operationId: string): Promise<void>;
  saveEntitlementSnapshot(snapshot: EntitlementSnapshot): Promise<void>;
  getEntitlementSnapshot(userId: string): Promise<EntitlementSnapshot | null>;
  getStorageHealth(): Promise<StorageHealthInfo>;
}

export interface BrowserOfflineSyncGateway {
  syncOfflineBatch(operations: readonly OfflineOutboxOperation[]): Promise<{
    readonly outcomes: readonly SyncOperationOutcome[];
    readonly serverEntitlements: EntitlementSnapshot;
  }>;
  listStudyNotes(): Promise<readonly StudyNoteRecord[]>;
}

export interface BrowserOfflineSyncPort {
  setSessionActive?(active: boolean): void;
  enqueueOperation(operation: OfflineOutboxOperation): Promise<void>;
  flushOutbox(): Promise<SyncFlushSummary>;
  listStudyNotes?(): Promise<readonly StudyNoteRecord[]>;
}

export interface BrowserNotificationGateway {
  listNotifications(): Promise<{
    readonly items: readonly NotificationRecord[];
    readonly unreadCount: number;
  }>;
  markNotificationRead(notificationId: string): Promise<NotificationRecord>;
  flushNotificationOutbox(): Promise<{
    readonly processedCount: number;
    readonly pendingRemaining: number;
  }>;
  retryNotificationDeadLetter(deadLetterId: string): Promise<{ readonly requeued: boolean }>;
}

export interface BrowserMonitoringGateway {
  getMonitoringSnapshot(): Promise<MonitoringSnapshot>;
}

export interface BrowserAppDependencies {
  readonly logger: Logger;
  readonly auth: BrowserAuthUseCases;
  readonly users: BrowserUserGateway;
  readonly curriculum: BrowserCurriculumGateway;
  readonly questions: BrowserQuestionGateway;
  readonly extraction: BrowserExtractionGateway;
  readonly media: BrowserMediaGateway;
  readonly cbt: BrowserCbtGateway;
  readonly analytics: BrowserAnalyticsGateway;
  readonly predictions: BrowserPredictionGateway;
  readonly mastery: BrowserMasteryGateway;
  readonly billing: BrowserBillingGateway;
  readonly offlineStorage: BrowserOfflineStorePort;
  readonly offlineSync: BrowserOfflineSyncPort;
  readonly notifications: BrowserNotificationGateway;
  readonly monitoring: BrowserMonitoringGateway;
}
