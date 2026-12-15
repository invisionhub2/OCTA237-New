export interface DomainEvent<TType extends string = string, TPayload = unknown> {
  readonly eventId: string;
  readonly eventType: TType;
  readonly occurredAt: string;
  readonly correlationId?: string;
  readonly payload: TPayload;
}

export type SubjectCreatedEvent = DomainEvent<
  'curriculum.subject_created',
  {
    readonly subjectId: string;
    readonly code: string;
    readonly name: string;
    readonly actorId: string;
  }
>;

export type SyllabusVersionPublishedEvent = DomainEvent<
  'curriculum.syllabus_version_published',
  {
    readonly subjectId: string;
    readonly subjectCode: string;
    readonly syllabusVersionId: string;
    readonly versionNumber: number;
    readonly versionLabel: string;
    readonly checksum: string;
    readonly topicCount: number;
    readonly actorId: string;
  }
>;

export type BulkTopicsImportedEvent = DomainEvent<
  'curriculum.bulk_topics_imported',
  {
    readonly syllabusVersionId: string;
    readonly format: 'json' | 'csv';
    readonly importedCount: number;
    readonly actorId: string;
  }
>;

export type UserRoleChangedEvent = DomainEvent<
  'auth.user_role_changed',
  {
    readonly targetUserId: string;
    readonly previousRole: string;
    readonly newRole: string;
    readonly actorId: string;
  }
>;

export type QuestionPublishedEvent = DomainEvent<
  'questions.question_version_published',
  {
    readonly questionId: string;
    readonly questionCode: string;
    readonly questionVersionId: string;
    readonly subjectId: string;
    readonly topicId: string | null;
    readonly checksum: string;
    readonly actorId: string;
  }
>;

export type ExtractionJobTransitionedEvent = DomainEvent<
  'extraction.job_transitioned',
  {
    readonly jobId: string;
    readonly previousStatus: string;
    readonly nextStatus: string;
    readonly processedSegments: number;
    readonly totalSegments: number;
  }
>;

export type MediaAssetProcessedEvent = DomainEvent<
  'media.asset_processed',
  {
    readonly assetId: string;
    readonly cloudinaryPublicId: string;
    readonly contentHash: string;
  }
>;

export type ExamGradedEvent = DomainEvent<
  'cbt.exam_graded',
  {
    readonly sessionId: string;
    readonly studentId: string;
    readonly subjectId: string;
    readonly scorePercent: number;
    readonly totalQuestions: number;
    readonly correctCount: number;
    readonly topicOutcomes: readonly {
      readonly topicId: string | null;
      readonly isCorrect: boolean;
      readonly timeSpentSeconds: number;
    }[];
  }
>;

export type AnalyticsDatasetComputedEvent = DomainEvent<
  'analytics.dataset_computed',
  {
    readonly datasetId: string;
    readonly datasetVersion: string;
    readonly subjectId: string;
    readonly actorId: string;
  }
>;

export type PredictionRunCompletedEvent = DomainEvent<
  'predictions.run_completed',
  {
    readonly runId: string;
    readonly subjectId: string;
    readonly strategyKey: string;
    readonly modelVersion: string;
    readonly brierScore: number | null;
    readonly actorId: string;
  }
>;

export type MasteryUpdatedEvent = DomainEvent<
  'mastery.student_updated',
  {
    readonly studentId: string;
    readonly subjectId: string;
    readonly updatedTopicsCount: number;
  }
>;

export type SubscriptionActivatedEvent = DomainEvent<
  'billing.subscription_activated',
  {
    readonly subscriptionId: string;
    readonly userId: string;
    readonly planCode: string;
    readonly provider: string;
    readonly reference: string;
  }
>;

export type OfflineSyncAppliedEvent = DomainEvent<
  'sync.batch_applied',
  {
    readonly userId: string;
    readonly acceptedCount: number;
    readonly duplicateCount: number;
    readonly conflictCount: number;
  }
>;

export type PlatformDomainEvent =
  | SubjectCreatedEvent
  | SyllabusVersionPublishedEvent
  | BulkTopicsImportedEvent
  | UserRoleChangedEvent
  | QuestionPublishedEvent
  | ExtractionJobTransitionedEvent
  | MediaAssetProcessedEvent
  | ExamGradedEvent
  | AnalyticsDatasetComputedEvent
  | PredictionRunCompletedEvent
  | MasteryUpdatedEvent
  | SubscriptionActivatedEvent
  | OfflineSyncAppliedEvent;
