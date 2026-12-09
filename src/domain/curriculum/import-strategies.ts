import { ValidationError } from '../errors/app-error.ts';
import { err, ok, type Result } from '../errors/result.ts';
import { MAX_TOPIC_DEPTH } from './syllabus-tree.ts';

export type ImportFormat = 'json' | 'csv';

export interface ParsedTopicImportRow {
  readonly topicCode: string;
  readonly parentTopicCode: string | null;
  readonly title: string;
  readonly description: string;
  readonly objectives: readonly string[];
  readonly recommendedTexts: readonly string[];
  readonly examWeightPercent: number;
  readonly sortOrder: number;
  readonly depth: number;
}

export interface SyllabusImportStrategy {
  readonly format: ImportFormat;
  parse(rawContent: string): Result<readonly ParsedTopicImportRow[], ValidationError>;
}

const MAX_IMPORT_ROWS = 500;
const TOPIC_CODE_PATTERN = /^[A-Z0-9][A-Z0-9._-]{0,31}$/;

interface UnvalidatedRow {
  topicCode: string;
  parentTopicCode: string | null;
  title: string;
  description: string;
  objectives: string[];
  recommendedTexts: string[];
  examWeightPercent: number;
  sortOrder: number;
}

/**
 * Validates raw parsed rows, enforces uniqueness, checks parent references,
 * rejects cycles, caps hierarchy depth, and orders parents before children (topological order).
 */
function validateAndOrderRows(
  rows: readonly UnvalidatedRow[],
): Result<readonly ParsedTopicImportRow[], ValidationError> {
  if (rows.length === 0) {
    return err(new ValidationError('Import payload contains no topics.'));
  }

  if (rows.length > MAX_IMPORT_ROWS) {
    return err(
      new ValidationError(`Bulk import cannot exceed ${MAX_IMPORT_ROWS} topics per batch.`, {
        maxRows: MAX_IMPORT_ROWS,
        received: rows.length,
      }),
    );
  }

  const errors: string[] = [];
  const byCode = new Map<string, UnvalidatedRow>();

  rows.forEach((row, idx) => {
    const line = idx + 1;
    const code = row.topicCode.trim().toUpperCase();
    if (!TOPIC_CODE_PATTERN.test(code)) {
      errors.push(
        `Row ${line}: invalid topicCode '${row.topicCode}'. Use alphanumeric, '.', '-', or '_'.`,
      );
      return;
    }
    if (byCode.has(code)) {
      errors.push(`Row ${line}: duplicate topicCode '${code}'.`);
      return;
    }
    if (row.title.trim().length < 2 || row.title.trim().length > 200) {
      errors.push(`Row ${line} (${code}): title must be between 2 and 200 characters.`);
    }
    if (
      !Number.isInteger(row.examWeightPercent) ||
      row.examWeightPercent < 0 ||
      row.examWeightPercent > 100
    ) {
      errors.push(`Row ${line} (${code}): examWeightPercent must be an integer between 0 and 100.`);
    }
    if (!Number.isInteger(row.sortOrder) || row.sortOrder < 0) {
      errors.push(`Row ${line} (${code}): sortOrder must be a non-negative integer.`);
    }

    const parentCode =
      row.parentTopicCode !== null && row.parentTopicCode.trim().length > 0
        ? row.parentTopicCode.trim().toUpperCase()
        : null;

    if (parentCode === code) {
      errors.push(`Row ${line} (${code}): topic cannot be its own parent.`);
    }

    byCode.set(code, {
      ...row,
      topicCode: code,
      parentTopicCode: parentCode,
      title: row.title.trim(),
      description: row.description.trim().slice(0, 2000),
      objectives: row.objectives
        .map((o) => o.trim())
        .filter(Boolean)
        .slice(0, 25),
      recommendedTexts: row.recommendedTexts
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 15),
    });
  });

  for (const row of byCode.values()) {
    if (row.parentTopicCode !== null && !byCode.has(row.parentTopicCode)) {
      errors.push(
        `Topic '${row.topicCode}': parentTopicCode '${row.parentTopicCode}' does not exist in this import.`,
      );
    }
  }

  if (errors.length > 0) {
    return err(
      new ValidationError(errors[0] ?? 'Invalid import rows.', { errors: errors.slice(0, 15) }),
    );
  }

  // Compute depths & detect cycles via DFS coloring
  const depthMap = new Map<string, number>();
  const visiting = new Set<string>();

  const resolveDepth = (code: string): number | null => {
    const cached = depthMap.get(code);
    if (cached !== undefined) {
      return cached;
    }
    if (visiting.has(code)) {
      return null; // Cycle detected
    }
    visiting.add(code);
    const row = byCode.get(code);
    if (row === undefined || row.parentTopicCode === null) {
      visiting.delete(code);
      depthMap.set(code, 0);
      return 0;
    }
    const parentDepth = resolveDepth(row.parentTopicCode);
    visiting.delete(code);
    if (parentDepth === null) {
      return null;
    }
    const depth = parentDepth + 1;
    depthMap.set(code, depth);
    return depth;
  };

  let totalWeight = 0;
  for (const row of byCode.values()) {
    const depth = resolveDepth(row.topicCode);
    if (depth === null) {
      return err(
        new ValidationError(
          `Circular parent reference detected involving topic '${row.topicCode}'.`,
        ),
      );
    }
    if (depth > MAX_TOPIC_DEPTH) {
      return err(
        new ValidationError(
          `Topic '${row.topicCode}' exceeds maximum hierarchy depth of ${MAX_TOPIC_DEPTH}.`,
        ),
      );
    }
    totalWeight += row.examWeightPercent;
  }

  if (totalWeight > 100) {
    return err(
      new ValidationError(
        `Total examWeightPercent (${totalWeight}%) exceeds 100%. Adjust weights before importing.`,
        { totalWeight },
      ),
    );
  }

  const ordered: ParsedTopicImportRow[] = Array.from(byCode.values())
    .map((row) => ({
      ...row,
      depth: depthMap.get(row.topicCode) ?? 0,
    }))
    .sort((a, b) => {
      if (a.depth !== b.depth) {
        return a.depth - b.depth;
      }
      if (a.sortOrder !== b.sortOrder) {
        return a.sortOrder - b.sortOrder;
      }
      return a.topicCode.localeCompare(b.topicCode);
    });

  return ok(ordered);
}

/**
 * Strategy 1: Structured JSON array import.
 */
export class JsonSyllabusImportStrategy implements SyllabusImportStrategy {
  public readonly format: ImportFormat = 'json';

  public parse(rawContent: string): Result<readonly ParsedTopicImportRow[], ValidationError> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawContent);
    } catch {
      return err(
        new ValidationError('Malformed JSON payload. Expected an array of topic objects.'),
      );
    }

    if (!Array.isArray(parsed)) {
      return err(new ValidationError('JSON import must be a top-level array of topic objects.'));
    }

    const rows: UnvalidatedRow[] = [];
    for (let i = 0; i < parsed.length; i += 1) {
      const item = parsed[i];
      if (typeof item !== 'object' || item === null) {
        return err(new ValidationError(`Item at index ${i} must be an object.`));
      }
      const record = item as Record<string, unknown>;
      rows.push({
        topicCode: typeof record.topicCode === 'string' ? record.topicCode : '',
        parentTopicCode: typeof record.parentTopicCode === 'string' ? record.parentTopicCode : null,
        title: typeof record.title === 'string' ? record.title : '',
        description: typeof record.description === 'string' ? record.description : '',
        objectives: Array.isArray(record.objectives)
          ? record.objectives.filter((o): o is string => typeof o === 'string')
          : [],
        recommendedTexts: Array.isArray(record.recommendedTexts)
          ? record.recommendedTexts.filter((t): t is string => typeof t === 'string')
          : [],
        examWeightPercent:
          typeof record.examWeightPercent === 'number' ? record.examWeightPercent : 0,
        sortOrder: typeof record.sortOrder === 'number' ? record.sortOrder : i + 1,
      });
    }

    return validateAndOrderRows(rows);
  }
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

/**
 * Strategy 2: Tabular CSV import with pipe-delimited `objectives` and `recommendedTexts`.
 * Header columns: topicCode,parentTopicCode,title,description,objectives,examWeightPercent,sortOrder
 */
export class CsvSyllabusImportStrategy implements SyllabusImportStrategy {
  public readonly format: ImportFormat = 'csv';

  public parse(rawContent: string): Result<readonly ParsedTopicImportRow[], ValidationError> {
    const lines = rawContent
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    if (lines.length < 2) {
      return err(
        new ValidationError('CSV import must include a header row and at least one topic row.'),
      );
    }

    const headerLine = lines[0];
    if (headerLine === undefined) {
      return err(new ValidationError('Missing CSV header row.'));
    }

    const headers = parseCsvLine(headerLine).map((h) => h.toLowerCase());
    const idxCode = headers.indexOf('topiccode');
    const idxTitle = headers.indexOf('title');

    if (idxCode === -1 || idxTitle === -1) {
      return err(
        new ValidationError("CSV header must include at least 'topicCode' and 'title' columns."),
      );
    }

    const idxParent = headers.indexOf('parenttopiccode');
    const idxDesc = headers.indexOf('description');
    const idxObj = headers.indexOf('objectives');
    const idxTexts = headers.indexOf('recommendedtexts');
    const idxWeight = headers.indexOf('examweightpercent');
    const idxOrder = headers.indexOf('sortorder');

    const rows: UnvalidatedRow[] = [];
    for (let i = 1; i < lines.length; i += 1) {
      const line = lines[i];
      if (line === undefined) {
        continue;
      }
      const cols = parseCsvLine(line);
      const rawWeight = idxWeight >= 0 ? cols[idxWeight] : undefined;
      const rawOrder = idxOrder >= 0 ? cols[idxOrder] : undefined;
      const weight = rawWeight !== undefined && rawWeight !== '' ? Number(rawWeight) : 0;
      const order = rawOrder !== undefined && rawOrder !== '' ? Number(rawOrder) : i;

      rows.push({
        topicCode: cols[idxCode] ?? '',
        parentTopicCode: idxParent >= 0 ? (cols[idxParent] ?? null) : null,
        title: cols[idxTitle] ?? '',
        description: idxDesc >= 0 ? (cols[idxDesc] ?? '') : '',
        objectives: idxObj >= 0 && cols[idxObj] ? cols[idxObj].split('|').map((s) => s.trim()) : [],
        recommendedTexts:
          idxTexts >= 0 && cols[idxTexts] ? cols[idxTexts].split('|').map((s) => s.trim()) : [],
        examWeightPercent: weight,
        sortOrder: order,
      });
    }

    return validateAndOrderRows(rows);
  }
}

const STRATEGIES: Readonly<Record<ImportFormat, SyllabusImportStrategy>> = {
  json: new JsonSyllabusImportStrategy(),
  csv: new CsvSyllabusImportStrategy(),
};

export function getSyllabusImportStrategy(format: ImportFormat): SyllabusImportStrategy {
  return STRATEGIES[format];
}
