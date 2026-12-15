import type { CursorPage } from '../../domain/pagination/cursor.ts';
import type { ContentBlock } from '../../domain/questions/content-blocks.ts';
import type {
  OptionKey,
  Question,
  QuestionDifficulty,
  QuestionOption,
  QuestionVersion,
  QuestionVersionStatus,
  QuestionWithActiveVersion,
} from '../../domain/questions/entities.ts';

export interface CreateQuestionInput {
  readonly questionCode: string;
  readonly subjectId: string;
  readonly syllabusVersionId: string | null;
  readonly topicId: string | null;
  readonly examYear: number;
  readonly paperType: string;
  readonly difficulty: QuestionDifficulty;
  readonly sourceProvenance: string;
  readonly createdBy: string;
  readonly versionLabel: string;
  readonly sourceBlocks: readonly ContentBlock[];
  readonly stemBlocks: readonly ContentBlock[];
  readonly options: readonly QuestionOption[];
  readonly correctOption: OptionKey;
  readonly explanationBlocks: readonly ContentBlock[];
  readonly searchableText: string;
  readonly referencedAssetIds: readonly string[];
  readonly publishImmediately?: boolean;
  readonly checksum?: string | null;
}

export interface UpdateDraftQuestionVersionInput {
  readonly topicId?: string | null;
  readonly difficulty?: QuestionDifficulty;
  readonly versionLabel?: string;
  readonly sourceBlocks: readonly ContentBlock[];
  readonly stemBlocks: readonly ContentBlock[];
  readonly options: readonly QuestionOption[];
  readonly correctOption: OptionKey;
  readonly explanationBlocks: readonly ContentBlock[];
  readonly searchableText: string;
  readonly referencedAssetIds: readonly string[];
  readonly expectedLockVersion: number;
}

export interface QuestionFilterParams {
  readonly cursor?: string;
  readonly limit: number;
  readonly subjectId?: string;
  readonly topicId?: string;
  readonly difficulty?: QuestionDifficulty;
  readonly status?: QuestionVersionStatus;
  readonly search?: string;
  readonly includeDrafts: boolean;
}

export interface QuestionRepository {
  findById(id: string): Promise<Question | null>;
  findByCode(questionCode: string): Promise<Question | null>;
  findDetailById(id: string, includeDrafts: boolean): Promise<QuestionWithActiveVersion | null>;
  listPaginated(params: QuestionFilterParams): Promise<CursorPage<QuestionWithActiveVersion>>;
  listAllPublishedForSubject(
    subjectId: string,
    topicFilterIds?: readonly string[],
  ): Promise<readonly QuestionWithActiveVersion[]>;
  listVersions(questionId: string, includeDrafts: boolean): Promise<readonly QuestionVersion[]>;
  findVersionById(versionId: string): Promise<QuestionVersion | null>;
  findDraftVersion(questionId: string): Promise<QuestionVersion | null>;
  createWithInitialVersion(input: CreateQuestionInput): Promise<QuestionWithActiveVersion>;
  createDraftVersion(params: {
    readonly questionId: string;
    readonly versionLabel: string;
    readonly cloneFromVersionId: string | null;
    readonly createdBy: string;
  }): Promise<QuestionVersion>;
  updateDraftVersionAtomically(
    versionId: string,
    input: UpdateDraftQuestionVersionInput,
  ): Promise<QuestionVersion>;
  publishVersionAtomically(params: {
    readonly questionId: string;
    readonly versionId: string;
    readonly checksum: string;
    readonly publishedBy: string;
    readonly expectedLockVersion: number;
    readonly referencedAssetIds: readonly string[];
  }): Promise<QuestionVersion>;
  countByStatus(): Promise<Readonly<Record<QuestionVersionStatus, number>>>;
}
