import { ConflictError, ValidationError } from '../errors/app-error.ts';
import {
  collectReferencedAssetIds,
  extractSearchableText,
  sanitizeContentBlocks,
  type ContentBlock,
} from './content-blocks.ts';
import {
  OPTION_KEYS,
  QuestionVersionStatus,
  type OptionKey,
  type QuestionOption,
  type QuestionVersion,
} from './entities.ts';

/**
 * Domain invariant: published and archived question versions are immutable
 * so historical exam attempts and analytics scores never drift.
 */
export function assertQuestionVersionEditable(version: QuestionVersion): void {
  if (version.status !== QuestionVersionStatus.DRAFT) {
    throw new ConflictError(
      `Question version '${version.versionLabel}' is ${version.status} and immutable. Create a new draft version to revise it.`,
      { questionVersionId: version.id, status: version.status },
    );
  }
}

export function sanitizeQuestionContent(params: {
  readonly sourceBlocks: readonly ContentBlock[];
  readonly stemBlocks: readonly ContentBlock[];
  readonly options: readonly QuestionOption[];
  readonly correctOption: OptionKey;
  readonly explanationBlocks: readonly ContentBlock[];
}): {
  readonly sourceBlocks: readonly ContentBlock[];
  readonly stemBlocks: readonly ContentBlock[];
  readonly options: readonly QuestionOption[];
  readonly correctOption: OptionKey;
  readonly explanationBlocks: readonly ContentBlock[];
  readonly searchableText: string;
  readonly referencedAssetIds: readonly string[];
} {
  const stemBlocks = sanitizeContentBlocks(params.stemBlocks, 'Question stem');
  if (stemBlocks.length === 0) {
    throw new ValidationError('Question stem must contain at least one content block.');
  }

  const sourceBlocks =
    params.sourceBlocks.length > 0
      ? sanitizeContentBlocks(params.sourceBlocks, 'Original source')
      : stemBlocks;

  if (params.options.length !== OPTION_KEYS.length) {
    throw new ValidationError('Questions must provide exactly four options (A, B, C, D).');
  }

  const optionByKey = new Map<OptionKey, readonly ContentBlock[]>();
  for (const option of params.options) {
    if (!OPTION_KEYS.includes(option.key)) {
      throw new ValidationError(`Invalid option key '${option.key}'.`);
    }
    if (optionByKey.has(option.key)) {
      throw new ValidationError(`Duplicate option key '${option.key}'.`);
    }
    const cleaned = sanitizeContentBlocks(option.blocks, `Option ${option.key}`);
    if (cleaned.length === 0) {
      throw new ValidationError(`Option ${option.key} must contain at least one content block.`);
    }
    optionByKey.set(option.key, cleaned);
  }

  const normalizedOptions: QuestionOption[] = OPTION_KEYS.map((key) => ({
    key,
    blocks: optionByKey.get(key) ?? [],
  }));

  if (!OPTION_KEYS.includes(params.correctOption)) {
    throw new ValidationError(`Invalid correctOption '${params.correctOption}'.`);
  }

  const explanationBlocks = sanitizeContentBlocks(params.explanationBlocks, 'Explanation');

  const allBlocks: ContentBlock[] = [
    ...stemBlocks,
    ...normalizedOptions.flatMap((o) => o.blocks),
    ...explanationBlocks,
  ];
  const searchableText = extractSearchableText(allBlocks);
  const referencedAssetIds = collectReferencedAssetIds([...sourceBlocks, ...allBlocks]);

  return {
    sourceBlocks,
    stemBlocks,
    options: normalizedOptions,
    correctOption: params.correctOption,
    explanationBlocks,
    searchableText,
    referencedAssetIds,
  };
}

/**
 * Deterministic 64-bit FNV-1a checksum over canonical question content.
 */
export function computeQuestionChecksum(
  version: Pick<
    QuestionVersion,
    'sourceBlocks' | 'stemBlocks' | 'options' | 'correctOption' | 'explanationBlocks'
  >,
): string {
  const payload = JSON.stringify({
    sourceBlocks: version.sourceBlocks,
    stemBlocks: version.stemBlocks,
    options: version.options,
    correctOption: version.correctOption,
    explanationBlocks: version.explanationBlocks,
  });

  let hash = BigInt('0xcbf29ce484222325');
  const prime = BigInt('0x100000001b3');
  const mask = BigInt('0xffffffffffffffff');

  for (let i = 0; i < payload.length; i += 1) {
    hash ^= BigInt(payload.charCodeAt(i));
    hash = (hash * prime) & mask;
  }

  return hash.toString(16).padStart(16, '0');
}

export function validateQuestionForPublish(version: QuestionVersion): string {
  assertQuestionVersionEditable(version);
  sanitizeQuestionContent({
    sourceBlocks: version.sourceBlocks,
    stemBlocks: version.stemBlocks,
    options: version.options,
    correctOption: version.correctOption,
    explanationBlocks: version.explanationBlocks,
  });
  return computeQuestionChecksum(version);
}
