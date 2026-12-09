import type {
  Subject,
  SubjectCategory,
  SubjectWithVersionSummary,
  SyllabusTopic,
  SyllabusVersion,
  SyllabusVersionStatus,
} from '../../domain/curriculum/entities.ts';
import type { ParsedTopicImportRow } from '../../domain/curriculum/import-strategies.ts';
import type { CursorPage } from '../../domain/pagination/cursor.ts';

export interface CreateSubjectInput {
  readonly code: string;
  readonly name: string;
  readonly category: SubjectCategory;
  readonly description: string;
  readonly createdBy: string;
}

export interface UpdateSubjectInput {
  readonly name?: string;
  readonly category?: SubjectCategory;
  readonly description?: string;
  readonly isActive?: boolean;
  readonly expectedLockVersion: number;
}

export interface SubjectRepository {
  findById(id: string): Promise<Subject | null>;
  findByCode(code: string): Promise<Subject | null>;
  create(input: CreateSubjectInput): Promise<Subject>;
  update(id: string, input: UpdateSubjectInput): Promise<Subject | null>;
  listPaginated(params: {
    readonly cursor?: string;
    readonly limit: number;
    readonly category?: SubjectCategory;
    readonly search?: string;
    readonly includeInactive?: boolean;
  }): Promise<CursorPage<SubjectWithVersionSummary>>;
}

export interface CreateTopicInput {
  readonly syllabusVersionId: string;
  readonly parentTopicId: string | null;
  readonly topicCode: string;
  readonly title: string;
  readonly description: string;
  readonly objectives: readonly string[];
  readonly recommendedTexts: readonly string[];
  readonly examWeightPercent: number;
  readonly sortOrder: number;
  readonly depth: number;
}

export interface UpdateTopicInput {
  readonly parentTopicId?: string | null;
  readonly title?: string;
  readonly description?: string;
  readonly objectives?: readonly string[];
  readonly recommendedTexts?: readonly string[];
  readonly examWeightPercent?: number;
  readonly sortOrder?: number;
  readonly depth?: number;
}

export interface SyllabusRepository {
  findVersionById(id: string): Promise<SyllabusVersion | null>;
  listVersionsBySubject(
    subjectId: string,
    includeDrafts: boolean,
  ): Promise<readonly SyllabusVersion[]>;
  findPublishedVersion(subjectId: string): Promise<SyllabusVersion | null>;
  findDraftVersion(subjectId: string): Promise<SyllabusVersion | null>;
  createDraftVersion(params: {
    readonly subjectId: string;
    readonly versionLabel: string;
    readonly effectiveYear: number;
    readonly changeSummary: string;
    readonly cloneFromVersionId: string | null;
    readonly createdBy: string;
  }): Promise<SyllabusVersion>;
  publishVersionAtomically(params: {
    readonly versionId: string;
    readonly subjectId: string;
    readonly checksum: string;
    readonly publishedBy: string;
    readonly expectedLockVersion: number;
  }): Promise<SyllabusVersion>;
  listTopicsByVersion(versionId: string): Promise<readonly SyllabusTopic[]>;
  findTopicById(topicId: string): Promise<SyllabusTopic | null>;
  createTopic(input: CreateTopicInput): Promise<SyllabusTopic>;
  updateTopic(topicId: string, input: UpdateTopicInput): Promise<SyllabusTopic | null>;
  deleteTopic(topicId: string): Promise<boolean>;
  replaceTopicsBulkAtomically(params: {
    readonly versionId: string;
    readonly rows: readonly ParsedTopicImportRow[];
    readonly mode: 'replace' | 'append';
  }): Promise<readonly SyllabusTopic[]>;
  countVersionsByStatus(): Promise<Readonly<Record<SyllabusVersionStatus, number>>>;
}
