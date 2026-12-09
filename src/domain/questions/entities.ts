import type { ContentBlock } from './content-blocks.ts';

export enum QuestionDifficulty {
  EASY = 'easy',
  MEDIUM = 'medium',
  HARD = 'hard',
}

export enum QuestionVersionStatus {
  DRAFT = 'draft',
  PUBLISHED = 'published',
  ARCHIVED = 'archived',
}

export type OptionKey = 'A' | 'B' | 'C' | 'D';

export const OPTION_KEYS: readonly OptionKey[] = ['A', 'B', 'C', 'D'];

export const DIFFICULTY_LABELS: Readonly<Record<QuestionDifficulty, string>> = {
  [QuestionDifficulty.EASY]: 'Easy',
  [QuestionDifficulty.MEDIUM]: 'Medium',
  [QuestionDifficulty.HARD]: 'Hard',
};

export interface QuestionOption {
  readonly key: OptionKey;
  readonly blocks: readonly ContentBlock[];
}

export interface Question {
  readonly id: string;
  readonly questionCode: string;
  readonly subjectId: string;
  readonly syllabusVersionId: string | null;
  readonly topicId: string | null;
  readonly examYear: number;
  readonly paperType: string;
  readonly difficulty: QuestionDifficulty;
  readonly sourceProvenance: string;
  readonly isActive: boolean;
  readonly lockVersion: number;
  readonly createdBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface QuestionVersion {
  readonly id: string;
  readonly questionId: string;
  readonly versionNumber: number;
  readonly versionLabel: string;
  readonly status: QuestionVersionStatus;
  /** Preserved raw/original source blocks kept distinct from reconstructed stemBlocks. */
  readonly sourceBlocks: readonly ContentBlock[];
  /** Corrected / reconstructed structured stem blocks rendered to candidates. */
  readonly stemBlocks: readonly ContentBlock[];
  readonly options: readonly QuestionOption[];
  readonly correctOption: OptionKey;
  readonly explanationBlocks: readonly ContentBlock[];
  readonly searchableText: string;
  readonly checksum: string | null;
  readonly publishedAt: string | null;
  readonly publishedBy: string | null;
  readonly lockVersion: number;
  readonly createdBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface QuestionWithActiveVersion {
  readonly question: Question;
  readonly subjectCode: string;
  readonly subjectName: string;
  readonly topicCode: string | null;
  readonly topicTitle: string | null;
  readonly activeVersion: QuestionVersion;
  readonly versionCount: number;
  readonly hasDraft: boolean;
  readonly draftVersionId: string | null;
  readonly publishedVersionId: string | null;
}
