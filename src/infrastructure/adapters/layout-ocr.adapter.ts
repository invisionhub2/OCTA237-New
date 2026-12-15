import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { GoogleGenAI } from '@google/genai';
import type {
  ExtractionSupportedContentType,
  OcrExtractionInput,
  OcrExtractionResult,
  OcrProviderPort,
  OcrSourceInspection,
} from '../../application/ports/extraction.ports.ts';
import {
  ConfigurationError,
  ExternalServiceError,
  ValidationError,
} from '../../domain/errors/app-error.ts';
import {
  segmentDocumentByLayout,
  type LayoutSegment,
} from '../../domain/extraction/layout-segmenter.ts';

const GEMINI_MODEL = 'gemini-4-hydrogen';
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function decodeStrictBase64(
  rawPayload: string,
  contentType: ExtractionSupportedContentType,
): Buffer {
  const stripped = rawPayload.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  if (
    stripped.length === 0 ||
    stripped.length % 4 === 1 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(stripped)
  ) {
    throw new ValidationError(
      `Corrupt or invalid base64 payload for '${contentType}' document upload.`,
      { contentType },
    );
  }
  const buffer = Buffer.from(stripped, 'base64');
  if (buffer.byteLength === 0) {
    throw new ValidationError(`Uploaded '${contentType}' file is empty.`);
  }
  return buffer;
}

function countPdfPages(pdfLatin1: string): number {
  const matches = pdfLatin1.match(/\/Type\s*\/Page\b(?![A-Za-z])/g);
  return matches && matches.length > 0 ? matches.length : 1;
}

function unescapePdfLiteralString(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = raw[i + 1];
    if (next === undefined) {
      break;
    }
    i += 1;
    switch (next) {
      case 'n':
        out += '\n';
        break;
      case 'r':
        out += '\n';
        break;
      case 't':
        out += ' ';
        break;
      case 'b':
      case 'f':
        break;
      case '(':
      case ')':
      case '\\':
        out += next;
        break;
      case '\r':
        if (raw[i + 1] === '\n') {
          i += 1;
        }
        break;
      case '\n':
        break;
      default: {
        if (next >= '0' && next <= '7') {
          let octal = next;
          for (let j = 0; j < 2; j += 1) {
            const peek = raw[i + 1];
            if (peek !== undefined && peek >= '0' && peek <= '7') {
              octal += peek;
              i += 1;
            } else {
              break;
            }
          }
          out += String.fromCharCode(Number.parseInt(octal, 8));
        } else {
          out += next;
        }
      }
    }
  }
  return out;
}

function decodePdfHexString(hexRaw: string): string {
  const clean = hexRaw.replace(/\s+/g, '');
  if (clean.length === 0) {
    return '';
  }
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  const bytes = Buffer.from(padded, 'hex');
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let utf16 = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      utf16 += String.fromCharCode((bytes[i]! << 8) | bytes[i + 1]!);
    }
    return utf16;
  }
  return bytes.toString('latin1');
}

function parsePdfLiteralAt(
  input: string,
  openParenIdx: number,
): { value: string; nextIdx: number } {
  let depth = 1;
  let i = openParenIdx + 1;
  let escaped = false;
  while (i < input.length && depth > 0) {
    const ch = input[i]!;
    if (escaped) {
      escaped = false;
    } else if (ch === '\\') {
      escaped = true;
    } else if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        return {
          value: unescapePdfLiteralString(input.slice(openParenIdx + 1, i)),
          nextIdx: i + 1,
        };
      }
    }
    i += 1;
  }
  return {
    value: unescapePdfLiteralString(input.slice(openParenIdx + 1)),
    nextIdx: input.length,
  };
}

function extractTextFromContentStream(streamText: string): string {
  const lines: string[] = [];
  const btRegex = /BT\b([\s\S]*?)\bET\b/g;
  let btMatch: RegExpExecArray | null;

  while ((btMatch = btRegex.exec(streamText)) !== null) {
    const block = btMatch[1] ?? '';
    let currentLine = '';
    let idx = 0;

    while (idx < block.length) {
      const ch = block[idx]!;

      if (ch === '(') {
        const parsed = parsePdfLiteralAt(block, idx);
        const afterWs = block.slice(parsed.nextIdx).match(/^\s*(Tj|'|")/);
        if (afterWs) {
          if (afterWs[1] === "'" || afterWs[1] === '"') {
            if (currentLine.trim()) {
              lines.push(currentLine.trim());
            }
            currentLine = parsed.value;
          } else {
            currentLine += parsed.value;
          }
          idx = parsed.nextIdx + afterWs[0].length;
          continue;
        }
        idx = parsed.nextIdx;
        continue;
      }

      if (ch === '<' && block[idx + 1] !== '<') {
        const endHex = block.indexOf('>', idx + 1);
        if (endHex !== -1) {
          const decoded = decodePdfHexString(block.slice(idx + 1, endHex));
          const afterWs = block.slice(endHex + 1).match(/^\s*(Tj|')/);
          if (afterWs) {
            currentLine += decoded;
            idx = endHex + 1 + afterWs[0].length;
            continue;
          }
          idx = endHex + 1;
          continue;
        }
      }

      if (ch === '[') {
        const closeBracket = block.indexOf(']', idx + 1);
        if (closeBracket !== -1) {
          const afterArr = block.slice(closeBracket + 1).match(/^\s*TJ\b/);
          if (afterArr) {
            const inner = block.slice(idx + 1, closeBracket);
            let arrIdx = 0;
            while (arrIdx < inner.length) {
              const ic = inner[arrIdx]!;
              if (ic === '(') {
                const parsed = parsePdfLiteralAt(inner, arrIdx);
                currentLine += parsed.value;
                arrIdx = parsed.nextIdx;
              } else if (ic === '<') {
                const endHex = inner.indexOf('>', arrIdx + 1);
                if (endHex !== -1) {
                  currentLine += decodePdfHexString(inner.slice(arrIdx + 1, endHex));
                  arrIdx = endHex + 1;
                } else {
                  arrIdx += 1;
                }
              } else if (ic === '-' || (ic >= '0' && ic <= '9')) {
                const numMatch = inner.slice(arrIdx).match(/^-?\d+(?:\.\d+)?/);
                if (numMatch) {
                  const kern = Number.parseFloat(numMatch[0]);
                  if (kern < -120 && !currentLine.endsWith(' ')) {
                    currentLine += ' ';
                  }
                  arrIdx += numMatch[0].length;
                } else {
                  arrIdx += 1;
                }
              } else {
                arrIdx += 1;
              }
            }
            idx = closeBracket + 1 + afterArr[0].length;
            continue;
          }
        }
      }

      if (
        (block.startsWith('T*', idx) ||
          block.startsWith('Td', idx) ||
          block.startsWith('TD', idx)) &&
        (idx === 0 || /\s/.test(block[idx - 1]!))
      ) {
        if (currentLine.trim()) {
          lines.push(currentLine.trim());
          currentLine = '';
        }
        idx += 2;
        continue;
      }

      idx += 1;
    }

    if (currentLine.trim()) {
      lines.push(currentLine.trim());
    }
  }

  return lines.join('\n').trim();
}

export function extractTextFromPdfBuffer(pdfBuffer: Buffer): {
  readonly text: string;
  readonly pageCount: number;
} {
  const latin1 = pdfBuffer.toString('latin1');
  const headerIdx = latin1.slice(0, 1024).indexOf('%PDF-');
  if (headerIdx === -1) {
    throw new ValidationError('Invalid PDF document: missing %PDF- file signature.');
  }

  const pageCount = countPdfPages(latin1);
  const pageTextChunks: string[] = [];

  const streamRegex = /stream\r?\n([\s\S]*?)endstream/g;
  let match: RegExpExecArray | null;

  while ((match = streamRegex.exec(latin1)) !== null) {
    const dictWindowStart = Math.max(0, match.index - 400);
    const dictSnippet = latin1.slice(dictWindowStart, match.index);
    const rawStreamBytes = Buffer.from(match[1] ?? '', 'latin1');

    if (rawStreamBytes.length === 0) {
      continue;
    }

    // Skip embedded raster image / XRef streams safely
    if (/\/Subtype\s*\/Image\b|\/Type\s*\/XRef\b/i.test(dictSnippet)) {
      continue;
    }

    let decodedStream = rawStreamBytes;
    if (/\/FlateDecode\b|\/Fl\b/.test(dictSnippet)) {
      try {
        decodedStream = zlib.inflateSync(rawStreamBytes);
      } catch {
        continue;
      }
    }

    const contentText = decodedStream.toString('latin1');
    if (!contentText.includes('BT')) {
      continue;
    }

    const extracted = extractTextFromContentStream(contentText);
    if (extracted.trim().length > 0) {
      pageTextChunks.push(extracted);
    }
  }

  if (pageTextChunks.length === 0 && /\/Encrypt\b/.test(latin1)) {
    throw new ValidationError(
      'Encrypted or password-protected PDF files cannot be processed. Upload an unlocked PDF.',
    );
  }

  if (pageTextChunks.length === 0) {
    return { text: '', pageCount };
  }

  const annotated = pageTextChunks
    .map((chunk, idx) => `--- page ${Math.min(idx + 1, pageCount)} ---\n${chunk}`)
    .join('\n');

  return {
    text: annotated,
    pageCount,
  };
}

export class LayoutOcrAdapter implements OcrProviderPort {
  public readonly providerName = 'layout-ocr-gemini';

  public inspectSource(input: {
    readonly sourceFilename: string;
    readonly contentType: ExtractionSupportedContentType;
    readonly rawTextContent?: string;
    readonly base64ImagePayload?: string;
  }): OcrSourceInspection {
    if (input.contentType === 'text/plain' || input.contentType === 'text/markdown') {
      const text = input.rawTextContent?.trim() ?? '';
      if (text.length < 5) {
        throw new ValidationError(
          `Document '${input.sourceFilename}' contains insufficient text for extraction.`,
        );
      }
      const bytes = Buffer.from(text, 'utf8');
      const pageMatches = text.match(/^---\s*page\s+\d+\s*---$/gim);
      const ffMatches = text.match(/\f/g);
      const pageCount = Math.max(1, (pageMatches?.length ?? 0) || (ffMatches?.length ?? 0) + 1);
      return {
        contentType: input.contentType,
        byteSize: bytes.byteLength,
        pageCount,
        sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
        binaryBytes: bytes,
      };
    }

    if (input.base64ImagePayload && input.base64ImagePayload.trim().length > 0) {
      const buffer = decodeStrictBase64(input.base64ImagePayload, input.contentType);

      if (input.contentType === 'application/pdf') {
        const headerWindow = buffer.subarray(0, 1024).toString('latin1');
        if (!headerWindow.includes('%PDF-')) {
          throw new ValidationError(
            `Uploaded PDF '${input.sourceFilename}' failed magic-byte validation (%PDF- signature missing).`,
          );
        }
        const latin1 = buffer.toString('latin1');
        const pageCount = countPdfPages(latin1);
        const pdfParsed = extractTextFromPdfBuffer(buffer);
        if (pdfParsed.text.trim().length === 0 && /\/Encrypt\b/.test(latin1)) {
          throw new ValidationError(
            `Uploaded PDF '${input.sourceFilename}' is encrypted or password-protected.`,
          );
        }
        return {
          contentType: input.contentType,
          byteSize: buffer.byteLength,
          pageCount,
          sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
          binaryBytes: buffer,
        };
      }

      if (input.contentType === 'image/png') {
        if (buffer.byteLength < 8 || !buffer.subarray(0, 8).equals(PNG_MAGIC)) {
          throw new ValidationError(
            `Uploaded PNG '${input.sourceFilename}' failed magic-byte header validation.`,
          );
        }
        return {
          contentType: input.contentType,
          byteSize: buffer.byteLength,
          pageCount: 1,
          sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
          binaryBytes: buffer,
        };
      }

      if (input.contentType === 'image/jpeg') {
        if (
          buffer.byteLength < 3 ||
          buffer[0] !== 0xff ||
          buffer[1] !== 0xd8 ||
          buffer[2] !== 0xff
        ) {
          throw new ValidationError(
            `Uploaded JPEG '${input.sourceFilename}' failed magic-byte header validation.`,
          );
        }
        return {
          contentType: input.contentType,
          byteSize: buffer.byteLength,
          pageCount: 1,
          sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
          binaryBytes: buffer,
        };
      }
    }

    if (input.rawTextContent && input.rawTextContent.trim().length >= 5) {
      const bytes = Buffer.from(input.rawTextContent.trim(), 'utf8');
      return {
        contentType: input.contentType,
        byteSize: bytes.byteLength,
        pageCount: 1,
        sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
        binaryBytes: bytes,
      };
    }

    throw new ValidationError(
      `Document '${input.sourceFilename}' requires binary file payload or text content for '${input.contentType}'.`,
    );
  }

  public async extractDocument(input: OcrExtractionInput): Promise<OcrExtractionResult> {
    if (input.contentType === 'application/pdf') {
      const binaryBuf = input.sourceBytes
        ? Buffer.from(input.sourceBytes)
        : input.base64ImagePayload
          ? decodeStrictBase64(input.base64ImagePayload, 'application/pdf')
          : null;

      if (binaryBuf && binaryBuf.byteLength > 0) {
        const extracted = extractTextFromPdfBuffer(binaryBuf);
        if (extracted.text.replace(/\s+/g, '').length >= 20) {
          const segments = await segmentDocumentByLayout(extracted.text, {
            chunkSize: input.chunkSize,
          });
          return {
            pageCount: Math.max(
              extracted.pageCount,
              segments[segments.length - 1]?.pageNumber ?? 1,
            ),
            segments,
          };
        }

        // Fallback to pre-extracted text if caller sent both PDF + extracted text, else Gemini multimodal OCR
        if (input.rawTextContent && input.rawTextContent.trim().length >= 20) {
          const segments = await segmentDocumentByLayout(input.rawTextContent, {
            chunkSize: input.chunkSize,
          });
          return {
            pageCount: Math.max(
              extracted.pageCount,
              segments[segments.length - 1]?.pageNumber ?? 1,
            ),
            segments,
          };
        }

        const transcribed = await this.transcribeBinaryWithGemini(
          binaryBuf.toString('base64'),
          'application/pdf',
        );
        const segments = await segmentDocumentByLayout(transcribed, { chunkSize: input.chunkSize });
        return {
          pageCount: Math.max(extracted.pageCount, segments[segments.length - 1]?.pageNumber ?? 1),
          segments,
        };
      }

      if (input.rawTextContent && input.rawTextContent.trim().length > 0) {
        const segments = await segmentDocumentByLayout(input.rawTextContent, {
          chunkSize: input.chunkSize,
        });
        return {
          pageCount: Math.max(1, segments[segments.length - 1]?.pageNumber ?? 1),
          segments,
        };
      }

      throw new ValidationError('Uploaded PDF contains no readable text or binary payload.');
    }

    if (input.contentType === 'image/png' || input.contentType === 'image/jpeg') {
      const binaryBuf = input.sourceBytes
        ? Buffer.from(input.sourceBytes)
        : input.base64ImagePayload
          ? decodeStrictBase64(input.base64ImagePayload, input.contentType)
          : null;

      if (binaryBuf && binaryBuf.byteLength > 0) {
        if (
          input.contentType === 'image/png' &&
          (binaryBuf.byteLength < 8 || !binaryBuf.subarray(0, 8).equals(PNG_MAGIC))
        ) {
          throw new ValidationError('Corrupted PNG image header.');
        }
        if (
          input.contentType === 'image/jpeg' &&
          (binaryBuf.byteLength < 3 ||
            binaryBuf[0] !== 0xff ||
            binaryBuf[1] !== 0xd8 ||
            binaryBuf[2] !== 0xff)
        ) {
          throw new ValidationError('Corrupted JPEG image header.');
        }
        const transcribed = await this.transcribeBinaryWithGemini(
          binaryBuf.toString('base64'),
          input.contentType,
        );
        const segments = await segmentDocumentByLayout(transcribed, { chunkSize: input.chunkSize });
        return {
          pageCount: Math.max(1, segments[segments.length - 1]?.pageNumber ?? 1),
          segments,
        };
      }
    }

    if (input.rawTextContent && input.rawTextContent.trim().length > 0) {
      const segments = await segmentDocumentByLayout(input.rawTextContent, {
        chunkSize: input.chunkSize,
      });
      return {
        pageCount: Math.max(1, segments[segments.length - 1]?.pageNumber ?? 1),
        segments,
      };
    }

    throw new ValidationError(
      'No readable text, PDF, or image payload provided for OCR segmentation.',
    );
  }

  public async extractAndSegment(input: OcrExtractionInput): Promise<readonly LayoutSegment[]> {
    const result = await this.extractDocument(input);
    return result.segments;
  }

  private async transcribeBinaryWithGemini(
    cleanBase64: string,
    mimeType: 'application/pdf' | 'image/png' | 'image/jpeg',
  ): Promise<string> {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new ConfigurationError(
        `GEMINI_API_KEY is required to extract text from scanned '${mimeType}' documents.`,
        { key: 'GEMINI_API_KEY', mimeType },
      );
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    try {
      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: cleanBase64,
              },
            },
            {
              text: 'Transcribe all examination questions verbatim preserving question numbers (1., 2., ...), options A-D on separate lines, page markers as `--- page N ---`, and wrapping mathematical expressions in $...$ or $$...$$ LaTeX.',
            },
          ],
        },
      });

      const text = response.text?.trim();
      if (!text) {
        throw new ExternalServiceError(
          this.providerName,
          `OCR transcription returned empty text for '${mimeType}' document.`,
        );
      }
      return text;
    } catch (error) {
      if (error instanceof ConfigurationError || error instanceof ExternalServiceError) {
        throw error;
      }
      throw new ExternalServiceError(
        this.providerName,
        `Multimodal OCR failed for '${mimeType}': ${error instanceof Error ? error.message : 'unknown error'}`,
        error,
      );
    }
  }
}
