import type { FlatTreeRow, SyllabusTopic, SyllabusTopicNode } from './entities.ts';

export const MAX_TOPIC_DEPTH = 5;

/**
 * Builds a deterministic hierarchical topic tree from flat adjacency-list rows in O(n log n) time.
 * Uses a Map for O(1) parent lookup instead of repeated linear scans.
 */
export function buildTopicTree(topics: readonly SyllabusTopic[]): readonly SyllabusTopicNode[] {
  const byParent = new Map<string | null, SyllabusTopic[]>();
  const idSet = new Set<string>();

  for (const topic of topics) {
    idSet.add(topic.id);
  }

  for (const topic of topics) {
    const parentKey =
      topic.parentTopicId !== null && idSet.has(topic.parentTopicId) ? topic.parentTopicId : null;
    const siblings = byParent.get(parentKey);
    if (siblings === undefined) {
      byParent.set(parentKey, [topic]);
    } else {
      siblings.push(topic);
    }
  }

  const visited = new Set<string>();

  const buildBranch = (parentId: string | null, depth: number): readonly SyllabusTopicNode[] => {
    const siblings = byParent.get(parentId);
    if (siblings === undefined) {
      return [];
    }

    siblings.sort((a, b) => {
      if (a.sortOrder !== b.sortOrder) {
        return a.sortOrder - b.sortOrder;
      }
      return a.topicCode.localeCompare(b.topicCode, undefined, { numeric: true });
    });

    const result: SyllabusTopicNode[] = [];
    for (const topic of siblings) {
      if (visited.has(topic.id)) {
        continue;
      }
      visited.add(topic.id);

      const children = buildBranch(topic.id, depth + 1);
      let subtreeTopicCount = 1;
      let subtreeWeightPercent = topic.examWeightPercent;
      for (const child of children) {
        subtreeTopicCount += child.subtreeTopicCount;
        subtreeWeightPercent += child.subtreeWeightPercent;
      }

      result.push({
        ...topic,
        depth,
        children,
        subtreeTopicCount,
        subtreeWeightPercent,
      });
    }

    return result;
  };

  return buildBranch(null, 0);
}

/**
 * Flattens only expanded branches for efficient rendering and optional list virtualization.
 */
export function flattenVisibleTree(
  roots: readonly SyllabusTopicNode[],
  expandedIds: ReadonlySet<string>,
): readonly FlatTreeRow[] {
  const rows: FlatTreeRow[] = [];

  const visit = (nodes: readonly SyllabusTopicNode[]): void => {
    for (const node of nodes) {
      const hasChildren = node.children.length > 0;
      const isExpanded = hasChildren && expandedIds.has(node.id);
      rows.push({ node, hasChildren, isExpanded });
      if (isExpanded) {
        visit(node.children);
      }
    }
  };

  visit(roots);
  return rows;
}

/**
 * Detects whether assigning `proposedParentId` to `topicId` would introduce a cycle.
 * Runs in O(depth) time using an indexed lookup map.
 */
export function wouldCreateCycle(
  topics: readonly Pick<SyllabusTopic, 'id' | 'parentTopicId'>[],
  topicId: string,
  proposedParentId: string | null,
): boolean {
  if (proposedParentId === null) {
    return false;
  }
  if (topicId === proposedParentId) {
    return true;
  }

  const parentMap = new Map<string, string | null>();
  for (const topic of topics) {
    parentMap.set(topic.id, topic.parentTopicId);
  }

  const seen = new Set<string>([topicId]);
  let cursor: string | null = proposedParentId;
  while (cursor !== null) {
    if (seen.has(cursor)) {
      return true;
    }
    seen.add(cursor);
    cursor = parentMap.get(cursor) ?? null;
  }
  return false;
}

/**
 * Computes depth of a proposed parent chain. Returns 0 for root topics.
 */
export function computeDepthForParent(
  topics: readonly Pick<SyllabusTopic, 'id' | 'parentTopicId'>[],
  parentTopicId: string | null,
): number {
  if (parentTopicId === null) {
    return 0;
  }
  const parentMap = new Map<string, string | null>();
  for (const topic of topics) {
    parentMap.set(topic.id, topic.parentTopicId);
  }

  let depth = 0;
  let cursor: string | null = parentTopicId;
  const visited = new Set<string>();
  while (cursor !== null && !visited.has(cursor)) {
    visited.add(cursor);
    depth += 1;
    cursor = parentMap.get(cursor) ?? null;
  }
  return depth;
}

/**
 * Computes total declared exam weight across all topics in a syllabus version.
 */
export function computeTotalExamWeight(
  topics: readonly Pick<SyllabusTopic, 'examWeightPercent'>[],
): number {
  let total = 0;
  for (const topic of topics) {
    total += topic.examWeightPercent;
  }
  return total;
}

/**
 * Pure, deterministic FNV-1a 64-bit hex fingerprint for published syllabus snapshots.
 * Keeps the domain layer free of Node/Web Crypto dependencies while ensuring any
 * structural or content change alters the version checksum.
 */
export function computeSyllabusChecksum(topics: readonly SyllabusTopic[]): string {
  const canonical = [...topics]
    .sort((a, b) => a.topicCode.localeCompare(b.topicCode))
    .map((t) => ({
      code: t.topicCode,
      parent: t.parentTopicId,
      title: t.title,
      desc: t.description,
      obj: t.objectives,
      txt: t.recommendedTexts,
      weight: t.examWeightPercent,
      order: t.sortOrder,
    }));

  const payload = JSON.stringify(canonical);
  let hash = BigInt('0xcbf29ce484222325');
  const prime = BigInt('0x100000001b3');
  const mask = BigInt('0xffffffffffffffff');

  for (let i = 0; i < payload.length; i += 1) {
    hash ^= BigInt(payload.charCodeAt(i));
    hash = (hash * prime) & mask;
  }

  return hash.toString(16).padStart(16, '0');
}
