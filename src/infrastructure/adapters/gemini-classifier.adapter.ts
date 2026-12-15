import { GoogleGenAI, Type } from '@google/genai';
import { z } from 'zod';
import type {
  AiClassificationTopicContext,
  AiClassifierPort,
} from '../../application/ports/extraction.ports.ts';
import { ConfigurationError, ExternalServiceError } from '../../domain/errors/app-error.ts';
import type { AiClassificationProposal } from '../../domain/extraction/entities.ts';
import type { LayoutSegment } from '../../domain/extraction/layout-segmenter.ts';
import { QuestionDifficulty } from '../../domain/questions/entities.ts';

const GEMINI_MODEL = 'gemini-4-hydrogen';
const MAX_TRANSIENT_RETRIES = 2;

const aiClassificationSchema = z.object({
  suggestedTopicCode: z.string().trim().min(1).max(32),
  confidence: z.number().min(0).max(1),
  difficulty: z.nativeEnum(QuestionDifficulty),
  rationale: z.string().trim().min(1).max(1200),
  reconstructedStem: z.string().trim().min(1).max(4000),
  extractedLatex: z.array(z.string().trim().max(1000)).max(10).default([]),
  options: z.object({
    A: z.string().trim().min(1).max(1000),
    B: z.string().trim().min(1).max(1000),
    C: z.string().trim().min(1).max(1000),
    D: z.string().trim().min(1).max(1000),
  }),
  suggestedCorrectOption: z.enum(['A', 'B', 'C', 'D']),
});

function isRetryableGeminiError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return /429|RESOURCE_EXHAUSTED|500|502|503|504|ETIMEDOUT|ECONNRESET|fetch failed/i.test(msg);
}

export class GeminiClassifierAdapter implements AiClassifierPort {
  public readonly providerName = 'gemini-4-hydrogen';
  private client: GoogleGenAI | null = null;

  private getClient(): GoogleGenAI {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new ConfigurationError(
        'GEMINI_API_KEY is required for AI syllabus classification. Configure it in Secrets.',
        { key: 'GEMINI_API_KEY' },
      );
    }
    if (!this.client) {
      this.client = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
    }
    return this.client;
  }

  public async classifySegment(params: {
    readonly subjectCode: string;
    readonly subjectName: string;
    readonly segment: LayoutSegment;
    readonly topics: readonly AiClassificationTopicContext[];
  }): Promise<AiClassificationProposal> {
    const ai = this.getClient();

    const syllabusSummary =
      params.topics.length > 0
        ? params.topics
            .map(
              (t) =>
                `- ${t.topicCode}: ${t.title}${t.objectives.length > 0 ? ` (${t.objectives.slice(0, 2).join('; ')})` : ''}`,
            )
            .join('\n')
        : 'No syllabus topics provided; return UNMAPPED if uncertain.';

    const prompt = [
      `You are an examination content structuring and syllabus classification engine for JAMB UTME (${params.subjectCode} - ${params.subjectName}).`,
      'Analyze the segmented past-question excerpt below, reconstruct clean mathematical LaTeX where formulas appear, normalize options A-D, and map to ONE topicCode from the verified syllabus list.',
      'Be conservative with confidence (0.0 to 1.0): only return >= 0.85 if the syllabus topic match and options are unambiguous.',
      '',
      'VERIFIED SYLLABUS TOPICS:',
      syllabusSummary,
      '',
      `SEGMENT METADATA: ${params.segment.boundingSummary}`,
      'RAW SEGMENT TEXT:',
      params.segment.rawText,
      '',
      'PRE-DETECTED OPTIONS:',
      JSON.stringify(params.segment.detectedOptions),
    ].join('\n');

    let lastError: unknown;
    for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt += 1) {
      try {
        const response = await ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                suggestedTopicCode: { type: Type.STRING },
                confidence: { type: Type.NUMBER },
                difficulty: { type: Type.STRING, enum: ['easy', 'medium', 'hard'] },
                rationale: { type: Type.STRING },
                reconstructedStem: { type: Type.STRING },
                extractedLatex: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                options: {
                  type: Type.OBJECT,
                  properties: {
                    A: { type: Type.STRING },
                    B: { type: Type.STRING },
                    C: { type: Type.STRING },
                    D: { type: Type.STRING },
                  },
                  required: ['A', 'B', 'C', 'D'],
                },
                suggestedCorrectOption: { type: Type.STRING, enum: ['A', 'B', 'C', 'D'] },
              },
              required: [
                'suggestedTopicCode',
                'confidence',
                'difficulty',
                'rationale',
                'reconstructedStem',
                'extractedLatex',
                'options',
                'suggestedCorrectOption',
              ],
            },
          },
        });

        const rawText = response.text?.trim();
        if (!rawText) {
          throw new ExternalServiceError(
            this.providerName,
            'Gemini classification returned an empty response.',
          );
        }

        const parsedJson: unknown = JSON.parse(rawText);
        const validated = aiClassificationSchema.safeParse(parsedJson);
        if (!validated.success) {
          throw new ExternalServiceError(
            this.providerName,
            `Gemini output failed structured schema validation: ${validated.error.issues[0]?.message ?? 'invalid schema'}`,
          );
        }

        return validated.data;
      } catch (error) {
        if (error instanceof ConfigurationError) {
          throw error;
        }
        lastError = error;
        if (attempt < MAX_TRANSIENT_RETRIES && isRetryableGeminiError(error)) {
          const delayMs = 250 * 2 ** attempt;
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          continue;
        }
        if (error instanceof ExternalServiceError) {
          throw error;
        }
        throw new ExternalServiceError(
          this.providerName,
          `Gemini classification failed: ${error instanceof Error ? error.message : 'unknown error'}`,
          error,
        );
      }
    }

    throw new ExternalServiceError(
      this.providerName,
      `Gemini classification failed after retries: ${lastError instanceof Error ? lastError.message : 'unknown error'}`,
      lastError,
    );
  }
}
