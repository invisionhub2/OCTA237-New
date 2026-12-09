export enum SubjectCategory {
  CORE = 'core',
  SCIENCE = 'science',
  ARTS = 'arts',
  COMMERCIAL = 'commercial',
}

export enum SyllabusVersionStatus {
  DRAFT = 'draft',
  PUBLISHED = 'published',
  ARCHIVED = 'archived',
}

export const SUBJECT_CATEGORY_LABELS: Readonly<Record<SubjectCategory, string>> = {
  [SubjectCategory.CORE]: 'Core',
  [SubjectCategory.SCIENCE]: 'Sciences',
  [SubjectCategory.ARTS]: 'Arts & Humanities',
  [SubjectCategory.COMMERCIAL]: 'Commercial & Social Sciences',
};

export const SYLLABUS_STATUS_LABELS: Readonly<Record<SyllabusVersionStatus, string>> = {
  [SyllabusVersionStatus.DRAFT]: 'Draft',
  [SyllabusVersionStatus.PUBLISHED]: 'Published',
  [SyllabusVersionStatus.ARCHIVED]: 'Archived',
};

export interface Subject {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly category: SubjectCategory;
  readonly description: string;
  readonly isActive: boolean;
  readonly lockVersion: number;
  readonly createdBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SubjectWithVersionSummary extends Subject {
  readonly publishedVersionLabel: string | null;
  readonly publishedVersionId: string | null;
  readonly publishedTopicCount: number;
  readonly hasDraft: boolean;
  readonly draftVersionId: string | null;
  readonly versionCount: number;
}

export interface SyllabusVersion {
  readonly id: string;
  readonly subjectId: string;
  readonly versionNumber: number;
  readonly versionLabel: string;
  readonly effectiveYear: number;
  readonly status: SyllabusVersionStatus;
  readonly changeSummary: string;
  readonly checksum: string | null;
  readonly publishedAt: string | null;
  readonly publishedBy: string | null;
  readonly lockVersion: number;
  readonly createdBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SyllabusTopic {
  readonly id: string;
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
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SyllabusTopicNode extends SyllabusTopic {
  readonly children: readonly SyllabusTopicNode[];
  readonly subtreeTopicCount: number;
  readonly subtreeWeightPercent: number;
}

export interface FlatTreeRow {
  readonly node: SyllabusTopicNode;
  readonly hasChildren: boolean;
  readonly isExpanded: boolean;
}
