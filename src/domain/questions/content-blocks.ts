import { ValidationError } from '../errors/app-error.ts';

/**
 * Discriminated union for structured JAMB examination content blocks.
 * Preserves pure domain representation independent of React or KaTeX.
 */
export interface TextContentBlock {
  readonly id: string;
  readonly type: 'text';
  readonly text: string;
  readonly emphasis?: 'normal' | 'lead' | 'blockquote';
}

export interface FormulaContentBlock {
  readonly id: string;
  readonly type: 'formula';
  readonly latex: string;
  readonly displayMode: boolean;
  readonly fallbackText?: string;
}

export interface ImageContentBlock {
  readonly id: string;
  readonly type: 'image';
  readonly assetId: string;
  readonly alt: string;
  readonly caption?: string;
  readonly preferredWidth?: number;
}

export interface TableContentBlock {
  readonly id: string;
  readonly type: 'table';
  readonly caption?: string;
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

export interface CalloutContentBlock {
  readonly id: string;
  readonly type: 'callout';
  readonly label: string;
  readonly body: string;
}

export type ContentBlock =
  | TextContentBlock
  | FormulaContentBlock
  | ImageContentBlock
  | TableContentBlock
  | CalloutContentBlock;

export type ContentBlockType = ContentBlock['type'];

const MAX_BLOCKS_PER_SECTION = 40;
const MAX_TEXT_LENGTH = 8000;
const MAX_LATEX_LENGTH = 2000;
const MAX_TABLE_ROWS = 50;
const MAX_TABLE_COLS = 12;

const HTML_TAG_PATTERN = /<[^>]*>/g;
const DANGEROUS_URI_PATTERN = /(javascript|vbscript|data):/gi;

/**
 * Strips raw HTML tags and dangerous URI schemes from untrusted imported text.
 */
export function sanitizePlainText(input: string, maxLength = MAX_TEXT_LENGTH): string {
  return input
    .replace(HTML_TAG_PATTERN, '')
    .replace(DANGEROUS_URI_PATTERN, '')
    .replaceAll('\u0000', '')
    .trim()
    .slice(0, maxLength);
}

/**
 * Sanitizes LaTeX formula strings while preserving mathematical operators (<, >, etc.)
 * and removing unsafe TeX macros or script injections.
 */
export function sanitizeLatex(input: string): string {
  return input
    .replace(/<\/?script[^>]*>/gi, '')
    .replace(/\\(href|url|htmlData|htmlStyle|htmlClass|htmlId)\b/gi, '')
    .replaceAll('\u0000', '')
    .trim()
    .slice(0, MAX_LATEX_LENGTH);
}

/**
 * Validates and sanitizes an array of typed ContentBlocks.
 * Rejects embedded base64/data image binaries—images must reference an authoritative assetId.
 */
export function sanitizeContentBlocks(
  blocks: readonly ContentBlock[],
  sectionName = 'content',
): readonly ContentBlock[] {
  if (blocks.length > MAX_BLOCKS_PER_SECTION) {
    throw new ValidationError(
      `${sectionName} cannot exceed ${MAX_BLOCKS_PER_SECTION} content blocks.`,
    );
  }

  const sanitized: ContentBlock[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (!block) {
      continue;
    }
    const blockId = sanitizePlainText(block.id || `blk-${i + 1}`, 64) || `blk-${i + 1}`;

    switch (block.type) {
      case 'text': {
        const text = sanitizePlainText(block.text, MAX_TEXT_LENGTH);
        if (text.length === 0) {
          throw new ValidationError(`${sectionName} text block '${blockId}' cannot be empty.`);
        }
        sanitized.push({
          id: blockId,
          type: 'text',
          text,
          ...(block.emphasis ? { emphasis: block.emphasis } : {}),
        });
        break;
      }
      case 'formula': {
        const latex = sanitizeLatex(block.latex);
        if (latex.length === 0) {
          throw new ValidationError(`${sectionName} formula block '${blockId}' requires LaTeX.`);
        }
        sanitized.push({
          id: blockId,
          type: 'formula',
          latex,
          displayMode: Boolean(block.displayMode),
          ...(block.fallbackText
            ? { fallbackText: sanitizePlainText(block.fallbackText, 1000) }
            : {}),
        });
        break;
      }
      case 'image': {
        const assetId = sanitizePlainText(block.assetId, 128);
        if (!assetId || assetId.startsWith('data:')) {
          throw new ValidationError(
            `${sectionName} image block '${blockId}' must reference a valid media assetId (embedded binaries are not permitted).`,
          );
        }
        const alt = sanitizePlainText(block.alt, 300) || 'Examination diagram';
        sanitized.push({
          id: blockId,
          type: 'image',
          assetId,
          alt,
          ...(block.caption ? { caption: sanitizePlainText(block.caption, 400) } : {}),
          ...(typeof block.preferredWidth === 'number' &&
          Number.isFinite(block.preferredWidth) &&
          block.preferredWidth >= 120 &&
          block.preferredWidth <= 1600
            ? { preferredWidth: Math.trunc(block.preferredWidth) }
            : {}),
        });
        break;
      }
      case 'table': {
        if (block.headers.length === 0 || block.headers.length > MAX_TABLE_COLS) {
          throw new ValidationError(
            `${sectionName} table block '${blockId}' must have 1–${MAX_TABLE_COLS} columns.`,
          );
        }
        if (block.rows.length > MAX_TABLE_ROWS) {
          throw new ValidationError(
            `${sectionName} table block '${blockId}' cannot exceed ${MAX_TABLE_ROWS} rows.`,
          );
        }
        const headers = block.headers.map((h) => sanitizePlainText(h, 200));
        const rows = block.rows.map((row) =>
          headers.map((_, colIdx) => sanitizePlainText(row[colIdx] ?? '', 500)),
        );
        sanitized.push({
          id: blockId,
          type: 'table',
          ...(block.caption ? { caption: sanitizePlainText(block.caption, 300) } : {}),
          headers,
          rows,
        });
        break;
      }
      case 'callout': {
        const label = sanitizePlainText(block.label, 80) || 'Note';
        const body = sanitizePlainText(block.body, 2000);
        if (body.length === 0) {
          throw new ValidationError(`${sectionName} callout block '${blockId}' cannot be empty.`);
        }
        sanitized.push({
          id: blockId,
          type: 'callout',
          label,
          body,
        });
        break;
      }
    }
  }

  return sanitized;
}

/**
 * Extracts a searchable plain-text representation from ContentBlocks for indexed search.
 */
export function extractSearchableText(blocks: readonly ContentBlock[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    switch (block.type) {
      case 'text':
        parts.push(block.text);
        break;
      case 'formula':
        parts.push(block.fallbackText || block.latex);
        break;
      case 'image':
        parts.push(block.alt);
        if (block.caption) {
          parts.push(block.caption);
        }
        break;
      case 'table':
        parts.push(...block.headers);
        for (const row of block.rows) {
          parts.push(...row);
        }
        break;
      case 'callout':
        parts.push(block.label, block.body);
        break;
    }
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Extracts all distinct MediaAsset IDs referenced inside a set of ContentBlocks.
 */
export function collectReferencedAssetIds(blocks: readonly ContentBlock[]): readonly string[] {
  const ids = new Set<string>();
  for (const block of blocks) {
    if (block.type === 'image') {
      ids.add(block.assetId);
    }
  }
  return Array.from(ids);
}
