import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ConflictError, ValidationError } from '../../errors/app-error.ts';
import { SyllabusVersionStatus, type SyllabusTopic, type SyllabusVersion } from '../entities.ts';
import {
  buildTopicTree,
  computeSyllabusChecksum,
  flattenVisibleTree,
  wouldCreateCycle,
} from '../syllabus-tree.ts';
import { assertVersionEditable, validateVersionForPublish } from '../syllabus-version.service.ts';

function makeTopic(
  overrides: Partial<SyllabusTopic> & Pick<SyllabusTopic, 'id' | 'topicCode' | 'title'>,
): SyllabusTopic {
  return {
    syllabusVersionId: 'ver-1',
    parentTopicId: null,
    description: '',
    objectives: [],
    recommendedTexts: [],
    examWeightPercent: 0,
    sortOrder: 1,
    depth: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeVersion(status: SyllabusVersionStatus): SyllabusVersion {
  return {
    id: 'ver-1',
    subjectId: 'subj-1',
    versionNumber: 1,
    versionLabel: '2026.1',
    effectiveYear: 2026,
    status,
    changeSummary: '',
    checksum: null,
    publishedAt: null,
    publishedBy: null,
    lockVersion: 1,
    createdBy: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('Syllabus tree algorithms', () => {
  it('builds nested hierarchy with subtree counts and rolled-up weights', () => {
    const topics: SyllabusTopic[] = [
      makeTopic({
        id: 'child-b',
        parentTopicId: 'root',
        topicCode: 'MTH-1.2',
        title: 'Surds',
        examWeightPercent: 12,
        sortOrder: 2,
      }),
      makeTopic({
        id: 'root',
        parentTopicId: null,
        topicCode: 'MTH-1',
        title: 'Number',
        examWeightPercent: 0,
        sortOrder: 1,
      }),
      makeTopic({
        id: 'child-a',
        parentTopicId: 'root',
        topicCode: 'MTH-1.1',
        title: 'Bases',
        examWeightPercent: 8,
        sortOrder: 1,
      }),
    ];

    const tree = buildTopicTree(topics);
    assert.equal(tree.length, 1);
    const root = tree[0]!;
    assert.equal(root.subtreeTopicCount, 3);
    assert.equal(root.subtreeWeightPercent, 20);
    assert.equal(root.children[0]?.topicCode, 'MTH-1.1');
    assert.equal(root.children[1]?.topicCode, 'MTH-1.2');

    const collapsed = flattenVisibleTree(tree, new Set());
    assert.equal(collapsed.length, 1);
    const expanded = flattenVisibleTree(tree, new Set(['root']));
    assert.equal(expanded.length, 3);
  });

  it('detects direct self-loops and ancestor cycles', () => {
    const topics = [
      { id: 'a', parentTopicId: null },
      { id: 'b', parentTopicId: 'a' },
      { id: 'c', parentTopicId: 'b' },
    ];
    assert.equal(wouldCreateCycle(topics, 'a', 'a'), true);
    assert.equal(wouldCreateCycle(topics, 'a', 'c'), true);
    assert.equal(wouldCreateCycle(topics, 'c', 'a'), false);
    assert.equal(wouldCreateCycle(topics, 'b', null), false);
  });

  it('produces deterministic checksums sensitive to topic changes', () => {
    const base = [
      makeTopic({ id: '1', topicCode: 'PHY-1', title: 'Mechanics', examWeightPercent: 30 }),
      makeTopic({ id: '2', topicCode: 'PHY-2', title: 'Optics', examWeightPercent: 20 }),
    ];
    const reordered = [base[1]!, base[0]!];
    assert.equal(computeSyllabusChecksum(base), computeSyllabusChecksum(reordered));

    const modified = [
      base[0]!,
      makeTopic({ id: '2', topicCode: 'PHY-2', title: 'Optics', examWeightPercent: 25 }),
    ];
    assert.notEqual(computeSyllabusChecksum(base), computeSyllabusChecksum(modified));
  });

  it('enforces immutable published versions and publish-readiness invariants', () => {
    assert.throws(
      () => assertVersionEditable(makeVersion(SyllabusVersionStatus.PUBLISHED)),
      (err: unknown) => err instanceof ConflictError,
    );
    assert.throws(
      () => validateVersionForPublish(makeVersion(SyllabusVersionStatus.DRAFT), []),
      (err: unknown) => err instanceof ValidationError,
    );
    assert.throws(
      () =>
        validateVersionForPublish(makeVersion(SyllabusVersionStatus.DRAFT), [
          makeTopic({ id: '1', topicCode: 'A', title: 'Overweight A', examWeightPercent: 60 }),
          makeTopic({ id: '2', topicCode: 'B', title: 'Overweight B', examWeightPercent: 50 }),
        ]),
      (err: unknown) => err instanceof ValidationError,
    );
  });
});
