import { GoogleGenAI } from '@google/genai';
import type {
  OcrExtractionInput,
  OcrProviderPort,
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

export class LayoutOcrAdapter implements OcrProviderPort {
  public readonly providerName = 'layout-ocr-gemini';

  public async extractAndSegment(input: OcrExtractionInput): Promise<readonly LayoutSegment[]> {
    if (input.rawTextContent && input.rawTextContent.trim().length > 0) {
      return await segmentDocumentByLayout(input.rawTextContent, { chunkSize: input.chunkSize });
    }

    if (
      (input.contentType === 'image/png' || input.contentType === 'image/jpeg') &&
      input.base64ImagePayload
    ) {
      const transcribed = await this.transcribeScannedImage(
        input.base64ImagePayload,
        input.contentType,
      );
      return await segmentDocumentByLayout(transcribed, { chunkSize: input.chunkSize });
    }

    throw new ValidationError('No readable text or image payload provided for OCR segmentation.');
  }

  private async transcribeScannedImage(
    base64Payload: string,
    mimeType: 'image/png' | 'image/jpeg',
  ): Promise<string> {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new ConfigurationError(
        'GEMINI_API_KEY is required to transcribe scanned examination page images.',
        { key: 'GEMINI_API_KEY' },
      );
    }

    const cleanBase64 = base64Payload.replace(/^data:[^;]+;base64,/, '').trim();
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    try {
      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: [
          {
            inlineData: {
              mimeType,
              data: cleanBase64,
            },
          },
          {
            text: 'Transcribe all examination questions verbatim preserving question numbers (1., 2., ...), options A-D on separate lines, page markers, and wrapping math expressions in $...$ or $$...$$ LaTeX.',
          },
        ],
      });

      const text = response.text?.trim();
      if (!text) {
        throw new ExternalServiceError(
          this.providerName,
          'OCR transcription returned empty text for scanned page.',
        );
      }
      return text;
    } catch (error) {
      if (error instanceof ConfigurationError || error instanceof ExternalServiceError) {
        throw error;
      }
      throw new ExternalServiceError(
        this.providerName,
        `Scanned image OCR failed: ${error instanceof Error ? error.message : 'unknown error'}`,
        error,
      );
    }
  }
}
