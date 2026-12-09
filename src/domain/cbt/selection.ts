import type { QuestionWithActiveVersion } from '../questions/entities.ts';

function fnv1aHash32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Deterministic Mulberry32 PRNG for reproducible exam question ordering.
 */
export function createSeededRng(seedKey: string): () => number {
  let state = fnv1aHash32(seedKey) || 1;
  return (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function selectDeterministicQuestions(params: {
  readonly candidates: readonly QuestionWithActiveVersion[];
  readonly count: number;
  readonly seedKey: string;
  readonly topicFilterIds?: readonly string[];
}): readonly QuestionWithActiveVersion[] {
  const topicFilter =
    params.topicFilterIds && params.topicFilterIds.length > 0
      ? new Set(params.topicFilterIds)
      : null;

  const filtered = params.candidates.filter((item) => {
    if (item.activeVersion.status !== 'published') {
      return false;
    }
    if (
      topicFilter !== null &&
      (!item.question.topicId || !topicFilter.has(item.question.topicId))
    ) {
      return false;
    }
    return true;
  });

  // Stable canonical sort before Fisher-Yates shuffle ensures identical selection order across runtimes
  const pool = [...filtered].sort((a, b) =>
    a.question.questionCode.localeCompare(b.question.questionCode),
  );
  const rng = createSeededRng(params.seedKey);

  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const current = pool[i]!;
    const target = pool[j]!;
    pool[i] = target;
    pool[j] = current;
  }

  return pool.slice(0, Math.min(params.count, pool.length));
}
