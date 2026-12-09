import { ConflictError, ValidationError } from '../errors/app-error.ts';
import { SyllabusVersionStatus, type SyllabusTopic, type SyllabusVersion } from './entities.ts';
import { MAX_TOPIC_DEPTH, computeSyllabusChecksum } from './syllabus-tree.ts';

/**
 * Domain invariant: published and archived syllabus versions are strictly immutable
 * so historical exam-question mappings remain reproducible.
 */
export function assertVersionEditable(version: SyllabusVersion): void {
  if (version.status !== SyllabusVersionStatus.DRAFT) {
    throw new ConflictError(
      `Syllabus version '${version.versionLabel}' is ${version.status} and immutable. Create a new draft version to make changes.`,
      { syllabusVersionId: version.id, status: version.status },
    );
  }
}

export interface PublishValidationResult {
  readonly checksum: string;
  readonly topicCount: number;
  readonly totalWeightPercent: number;
}

/**
 * Validates that a draft syllabus version satisfies all publishing invariants.
 */
export function validateVersionForPublish(
  version: SyllabusVersion,
  topics: readonly SyllabusTopic[],
): PublishValidationResult {
  assertVersionEditable(version);

  if (topics.length === 0) {
    throw new ValidationError(
      'Cannot publish an empty syllabus version. Add or import at least one topic first.',
      { syllabusVersionId: version.id },
    );
  }

  const idSet = new Set(topics.map((t) => t.id));
  let totalWeightPercent = 0;

  for (const topic of topics) {
    if (topic.parentTopicId !== null && !idSet.has(topic.parentTopicId)) {
      throw new ValidationError(`Topic '${topic.topicCode}' references a missing parent topic.`, {
        topicCode: topic.topicCode,
      });
    }
    if (topic.depth > MAX_TOPIC_DEPTH) {
      throw new ValidationError(
        `Topic '${topic.topicCode}' exceeds maximum allowed hierarchy depth of ${MAX_TOPIC_DEPTH}.`,
        { topicCode: topic.topicCode, depth: topic.depth },
      );
    }
    if (topic.examWeightPercent < 0 || topic.examWeightPercent > 100) {
      throw new ValidationError(
        `Topic '${topic.topicCode}' has an invalid exam weight (${topic.examWeightPercent}%).`,
        { topicCode: topic.topicCode },
      );
    }
    totalWeightPercent += topic.examWeightPercent;
  }

  if (totalWeightPercent > 100) {
    throw new ValidationError(
      `Combined topic exam weight (${totalWeightPercent}%) cannot exceed 100%.`,
      { totalWeightPercent },
    );
  }

  return {
    checksum: computeSyllabusChecksum(topics),
    topicCount: topics.length,
    totalWeightPercent,
  };
}
