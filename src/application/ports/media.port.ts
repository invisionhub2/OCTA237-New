import type { MediaAsset, MediaAssetStatus } from '../../domain/media/entities.ts';
import type { CursorPage } from '../../domain/pagination/cursor.ts';

export interface CloudinaryUploadRequest {
  readonly contentHash: string;
  readonly originalFilename: string;
  readonly mimeType: string;
  readonly base64Data?: string;
  readonly remoteUrl?: string;
}

export interface CloudinaryUploadResult {
  readonly publicId: string;
  readonly secureUrl: string;
  readonly originalUrl: string;
  readonly format: string;
  readonly width: number | null;
  readonly height: number | null;
  readonly bytes: number;
}

export interface CloudinaryMediaPort {
  readonly providerName: string;
  uploadAsset(request: CloudinaryUploadRequest): Promise<CloudinaryUploadResult>;
  deleteAsset(publicId: string): Promise<void>;
}

export interface CreateMediaAssetInput {
  readonly cloudinaryPublicId: string;
  readonly contentHash: string;
  readonly originalFilename: string;
  readonly mimeType: string;
  readonly format: string;
  readonly width: number | null;
  readonly height: number | null;
  readonly bytes: number;
  readonly secureUrl: string;
  readonly originalUrl: string;
  readonly status: MediaAssetStatus;
  readonly createdBy: string;
}

export interface MediaRepository {
  findById(id: string): Promise<MediaAsset | null>;
  findByIds(ids: readonly string[]): Promise<readonly MediaAsset[]>;
  findByContentHash(contentHash: string): Promise<MediaAsset | null>;
  createPendingOrGetByHash(input: CreateMediaAssetInput): Promise<{
    readonly asset: MediaAsset;
    readonly reused: boolean;
  }>;
  markReady(params: {
    readonly assetId: string;
    readonly cloudinaryPublicId: string;
    readonly format: string;
    readonly width: number | null;
    readonly height: number | null;
    readonly bytes: number;
    readonly secureUrl: string;
    readonly originalUrl: string;
  }): Promise<MediaAsset>;
  markFailed(assetId: string): Promise<MediaAsset>;
  listPaginated(params: {
    readonly cursor?: string;
    readonly limit: number;
    readonly status?: MediaAssetStatus;
    readonly search?: string;
  }): Promise<CursorPage<MediaAsset>>;
  syncQuestionAssetLinksAtomically(questionId: string, assetIds: readonly string[]): Promise<void>;
  countActiveReferences(assetId: string): Promise<number>;
  deleteIfUnreferenced(assetId: string): Promise<MediaAsset>;
}
