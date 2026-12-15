import { sanitizePlainText, type ContentBlock } from '../questions/content-blocks.ts';

export interface LayoutSegment {
  readonly segmentIndex: number;
  readonly pageNumber: number;
  readonly boundingSummary: string;
  readonly rawText: string;
  readonly sourceBlocks: readonly ContentBlock[];
  readonly detectedQuestionNumber: string | null;
  readonly detectedOptions: Readonly<Record<'A' | 'B' | 'C' | 'D', string>>;
  readonly detectedLatex: readonly string[];
  readonly detectedFigures: readonly string[];
}

export interface SegmentationConfig {
  readonly chunkSize: number;
}

const PAGE_BREAK_PATTERN = /\f|^---\s*page\s+(\d+)\s*---$/i;
const RUNNING_HEADER_FOOTER_PATTERN =
  /^(?:utme|jamb)\s+\d{4}\s+past\s+questions?$|^page\s+\d+(?:\s+of\s+\d+)?$/i;
const QUESTION_BOUNDARY_PATTERN = /^(?:question\s+|q\s*)?(\d{1,3})[.)]\s+(.*)$/i;
const OPTION_LINE_PATTERN = /^\(?([A-D])[).:\]]\s+(.*)$/;
const INLINE_LATEX_PATTERN = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
const FIGURE_MARKER_PATTERN = /\[(?:fig(?:ure)?|diagram|image)\s*[:-]?\s*([^\]]+)\]/gi;

/**
 * Deterministic 64-bit FNV-1a content fingerprint for duplicate document detection.
 */
export function computeContentFingerprint(input: string): string {
  const normalized = input.replace(/\r\n/g, '\n').trim();
  let hash = BigInt('0xcbf29ce484222325');
  const prime = BigInt('0x100000001b3');
  const mask = BigInt('0xffffffffffffffff');

  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= BigInt(normalized.charCodeAt(i));
    hash = (hash * prime) & mask;
  }

  return hash.toString(16).padStart(16, '0');
}

/**
 * Streams a large text/markdown document incrementally in line-aligned chunks
 * without splitting mid-line.
 */
export async function* streamDocumentLines(
  rawDocument: string,
  chunkLineLimit = 120,
): AsyncGenerator<readonly string[]> {
  const normalized = rawDocument.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const step = Math.max(10, Math.trunc(chunkLineLimit));

  for (let offset = 0; offset < lines.length; offset += step) {
    yield lines.slice(offset, offset + step);
  }
}

function buildSourceBlocks(
  rawStem: string,
  latexList: readonly string[],
  figureList: readonly string[],
  segmentIndex: number,
): readonly ContentBlock[] {
  const blocks: ContentBlock[] = [];
  const cleanedText = sanitizePlainText(
    rawStem
      .replace(INLINE_LATEX_PATTERN, ' ')
      .replace(FIGURE_MARKER_PATTERN, ' ')
      .replace(/\s+/g, ' '),
    4000,
  );

  if (cleanedText.length > 0) {
    blocks.push({
      id: `src-txt-${segmentIndex + 1}`,
      type: 'text',
      text: cleanedText,
    });
  }

  latexList.forEach((latex, idx) => {
    blocks.push({
      id: `src-eq-${segmentIndex + 1}-${idx + 1}`,
      type: 'formula',
      latex,
      displayMode: true,
      fallbackText: latex,
    });
  });

  figureList.forEach((fig, idx) => {
    blocks.push({
      id: `src-fig-${segmentIndex + 1}-${idx + 1}`,
      type: 'callout',
      label: 'Source Figure Reference',
      body: fig,
    });
  });

  return blocks.length > 0
    ? blocks
    : [
        {
          id: `src-txt-${segmentIndex + 1}`,
          type: 'text',
          text: sanitizePlainText(rawStem, 4000) || 'Extracted segment',
        },
      ];
}

/**
 * Segments examination documents using structural layout cues (page markers,
 * running headers/footers, question numbering boundaries, option columns,
 * LaTeX blocks, and figure callouts) rather than naive character splitting.
 */
export async function segmentDocumentByLayout(
  rawDocument: string,
  config: SegmentationConfig = { chunkSize: 120 },
): Promise<readonly LayoutSegment[]> {
  const segments: LayoutSegment[] = [];
  let currentPage = 1;
  let startPageNumber = 1;
  let currentNumber: string | null = null;
  let currentLines: string[] = [];
  let currentOptions: Record<'A' | 'B' | 'C' | 'D', string> = {
    A: '',
    B: '',
    C: '',
    D: '',
  };
  let startLineNumber = 1;
  let globalLineNumber = 0;

  const flushSegment = (endLineNumber: number): void => {
    const rawText = currentLines.join('\n').trim();
    if (rawText.length === 0) {
      return;
    }

    const latexMatches: string[] = [];
    for (const match of rawText.matchAll(INLINE_LATEX_PATTERN)) {
      const expr = (match[1] ?? match[2] ?? '').trim();
      if (expr.length > 0) {
        latexMatches.push(expr);
      }
    }

    const figureMatches: string[] = [];
    for (const match of rawText.matchAll(FIGURE_MARKER_PATTERN)) {
      const label = (match[1] ?? '').trim();
      if (label.length > 0) {
        figureMatches.push(label);
      }
    }

    const stemOnly = currentLines
      .filter((line) => !OPTION_LINE_PATTERN.test(line.trim()))
      .join(' ')
      .trim();

    const index = segments.length;
    segments.push({
      segmentIndex: index,
      pageNumber: startPageNumber,
      boundingSummary: `Page ${startPageNumber} · Lines ${startLineNumber}–${endLineNumber}`,
      rawText,
      sourceBlocks: buildSourceBlocks(stemOnly || rawText, latexMatches, figureMatches, index),
      detectedQuestionNumber: currentNumber,
      detectedOptions: { ...currentOptions },
      detectedLatex: latexMatches,
      detectedFigures: figureMatches,
    });
  };

  for await (const chunk of streamDocumentLines(rawDocument, config.chunkSize)) {
    for (const rawLine of chunk) {
      globalLineNumber += 1;
      const trimmed = rawLine.trim();

      if (trimmed.length === 0) {
        continue;
      }

      const pageMatch = PAGE_BREAK_PATTERN.exec(trimmed);
      if (pageMatch) {
        currentPage = pageMatch[1] ? Number(pageMatch[1]) : currentPage + 1;
        continue;
      }

      if (RUNNING_HEADER_FOOTER_PATTERN.test(trimmed)) {
        continue;
      }

      const qMatch = QUESTION_BOUNDARY_PATTERN.exec(trimmed);
      if (qMatch) {
        flushSegment(globalLineNumber - 1);
        currentNumber = qMatch[1] ?? null;
        currentLines = [qMatch[2] ?? trimmed];
        currentOptions = { A: '', B: '', C: '', D: '' };
        startLineNumber = globalLineNumber;
        startPageNumber = currentPage;
        continue;
      }

      const optMatch = OPTION_LINE_PATTERN.exec(trimmed);
      if (optMatch && currentLines.length > 0) {
        const key = optMatch[1] as 'A' | 'B' | 'C' | 'D';
        currentOptions[key] = sanitizePlainText(optMatch[2] ?? '', 1000);
        currentLines.push(trimmed);
        continue;
      }

      if (currentLines.length === 0) {
        startLineNumber = globalLineNumber;
        startPageNumber = currentPage;
      }
      currentLines.push(trimmed);
    }
  }

  flushSegment(globalLineNumber);
  return segments;
}
