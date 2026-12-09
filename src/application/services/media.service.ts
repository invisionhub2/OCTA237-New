import { Permission, assertCan, type AuthenticatedActor } from '../../domain/auth/rbac.ts';
import { NotFoundError, ValidationError } from '../../domain/errors/app-error.ts';
import { computeContentFingerprint } from '../../domain/extraction/layout-segmenter.ts';
import {
  MediaAssetStatus,
  assertAssetDeletable,
  buildResponsiveVariants,
  type MediaAsset,
  type ResponsiveMediaVariants,
} from '../../domain/media/entities.ts';
import type { CursorPage } from '../../domain/pagination/cursor.ts';
import type { AuditLogRepository } from '../ports/auth.repository.port.ts';
import type { EventBus } from '../ports/event-bus.port.ts';
import type { JobQueuePort, QueuedJobContext } from '../ports/job-queue.port.ts';
import type { Logger } from '../ports/logger.port.ts';
import type { CloudinaryMediaPort, MediaRepository } from '../ports/media.port.ts';
import type { SecurityCryptoPort } from '../ports/security.port.ts';

export interface MediaAssetWithVariants {
  readonly asset: MediaAsset;
  readonly variants: ResponsiveMediaVariants;
}

export interface MediaUploadQueuePayload {
  readonly assetId: string;
  readonly contentHash: string;
  readonly originalFilename: string;
  readonly mimeType: string;
  readonly base64Data?: string;
  readonly remoteUrl?: string;
  readonly correlationId: string;
}

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/svg+xml',
]);

export class MediaService {
  private readonly mediaRepo: MediaRepository;
  private readonly cloudinary: CloudinaryMediaPort;
  private readonly jobQueue: JobQueuePort;
  private readonly auditLogs: AuditLogRepository;
  private readonly eventBus: EventBus;
  private readonly crypto: SecurityCryptoPort;
  private readonly logger: Logger;

  constructor(deps: {
    readonly mediaRepo: MediaRepository;
    readonly cloudinary: CloudinaryMediaPort;
    readonly jobQueue: JobQueuePort;
    readonly auditLogs: AuditLogRepository;
    readonly eventBus: EventBus;
    readonly crypto: SecurityCryptoPort;
    readonly logger: Logger;
  }) {
    this.mediaRepo = deps.mediaRepo;
    this.cloudinary = deps.cloudinary;
    this.jobQueue = deps.jobQueue;
    this.auditLogs = deps.auditLogs;
    this.eventBus = deps.eventBus;
    this.crypto = deps.crypto;
    this.logger = deps.logger;
  }

  public registerWorker(): void {
    this.jobQueue.registerWorker<MediaUploadQueuePayload>('media-processing', 2, async (ctx) => {
      await this.processMediaUploadJob(ctx);
    });
  }

  public async listAssets(
    actor: AuthenticatedActor,
    params: {
      readonly cursor?: string;
      readonly limit?: number;
      readonly status?: MediaAssetStatus;
      readonly search?: string;
    },
    correlationId: string,
  ): Promise<CursorPage<MediaAssetWithVariants>> {
    assertCan(actor, Permission.MEDIA_READ, correlationId);
    const page = await this.mediaRepo.listPaginated({
      cursor: params.cursor,
      limit: params.limit ?? 24,
      status: params.status,
      search: params.search,
    });
    return {
      ...page,
      items: page.items.map((asset) => ({
        asset,
        variants: buildResponsiveVariants(asset),
      })),
    };
  }

  /**
   * Idempotent media ingestion: computes deterministic content hash, reuses
   * existing Cloudinary asset when already uploaded, or schedules async upload.
   */
  public async enqueueAssetUpload(
    actor: AuthenticatedActor,
    input: {
      readonly originalFilename: string;
      readonly mimeType: string;
      readonly base64Data?: string;
      readonly remoteUrl?: string;
    },
    correlationId: string,
  ): Promise<{
    readonly asset: MediaAsset;
    readonly variants: ResponsiveMediaVariants;
    readonly reused: boolean;
  }> {
    assertCan(actor, Permission.MEDIA_UPLOAD, correlationId);

    const mimeType = input.mimeType.trim().toLowerCase();
    if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
      throw new ValidationError(
        `Unsupported media MIME type '${mimeType}'. Allowed: PNG, JPEG, WebP, SVG.`,
        { field: 'mimeType' },
        correlationId,
      );
    }

    const sourcePayload = input.base64Data?.trim() || input.remoteUrl?.trim() || '';
    if (sourcePayload.length === 0) {
      throw new ValidationError(
        'Provide either an image file upload or a verified HTTPS image URL.',
        undefined,
        correlationId,
      );
    }

    if (input.remoteUrl) {
      this.assertSafeRemoteImageUrl(input.remoteUrl, correlationId);
    }

    const contentHash = computeContentFingerprint(`${mimeType}:${sourcePayload}`);
    const existing = await this.mediaRepo.findByContentHash(contentHash);
    if (existing !== null && existing.status === MediaAssetStatus.READY) {
      return {
        asset: existing,
        variants: buildResponsiveVariants(existing),
        reused: true,
      };
    }

    const sanitizedName =
      input.originalFilename.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 140) || 'diagram.png';
    const format = mimeType.split('/')[1]?.replace('+xml', '') ?? 'png';
    const estimatedBytes = input.base64Data
      ? Math.ceil((input.base64Data.replace(/^data:[^;]+;base64,/, '').length * 3) / 4)
      : 0;

    const { asset, reused } = await this.mediaRepo.createPendingOrGetByHash({
      cloudinaryPublicId: `pending/${contentHash}`,
      contentHash,
      originalFilename: sanitizedName,
      mimeType,
      format,
      width: null,
      height: null,
      bytes: estimatedBytes,
      secureUrl: input.remoteUrl ?? `pending://${contentHash}`,
      originalUrl: input.remoteUrl ?? `pending://${contentHash}`,
      status: MediaAssetStatus.PENDING_UPLOAD,
      createdBy: actor.id,
    });

    if (!reused || asset.status !== MediaAssetStatus.READY) {
      await this.jobQueue.enqueue<MediaUploadQueuePayload>(
        'media-processing',
        {
          assetId: asset.id,
          contentHash,
          originalFilename: sanitizedName,
          mimeType,
          base64Data: input.base64Data,
          remoteUrl: input.remoteUrl,
          correlationId,
        },
        {
          idempotencyKey: `media:${contentHash}`,
          attempts: 3,
          baseBackoffMs: 600,
          maxBackoffMs: 12_000,
        },
      );
    }

    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: reused ? 'media.asset_reused' : 'media.asset_queued',
      resourceType: 'media_asset',
      resourceId: asset.id,
      correlationId,
      metadata: {
        originalFilename: asset.originalFilename,
        contentHash,
        reused,
      },
    });

    const latest = (await this.mediaRepo.findById(asset.id)) ?? asset;
    return {
      asset: latest,
      variants: buildResponsiveVariants(latest),
      reused,
    };
  }

  public async deleteAsset(
    actor: AuthenticatedActor,
    assetId: string,
    correlationId: string,
  ): Promise<void> {
    assertCan(actor, Permission.MEDIA_DELETE, correlationId);

    const asset = await this.mediaRepo.findById(assetId);
    if (asset === null) {
      throw new NotFoundError('MediaAsset', assetId, correlationId);
    }

    const activeRefs = await this.mediaRepo.countActiveReferences(assetId);
    assertAssetDeletable(asset, activeRefs);

    if (
      asset.status === MediaAssetStatus.READY &&
      !asset.cloudinaryPublicId.startsWith('pending/')
    ) {
      await this.cloudinary.deleteAsset(asset.cloudinaryPublicId);
    }

    await this.mediaRepo.deleteIfUnreferenced(assetId);

    await this.auditLogs.append({
      actorId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'media.asset_deleted',
      resourceType: 'media_asset',
      resourceId: assetId,
      correlationId,
      metadata: { cloudinaryPublicId: asset.cloudinaryPublicId },
    });
  }

  public async processMediaUploadJob(
    ctx: QueuedJobContext<MediaUploadQueuePayload>,
  ): Promise<void> {
    const { payload } = ctx;
    const current = await this.mediaRepo.findById(payload.assetId);
    if (!current || current.status === MediaAssetStatus.READY) {
      return;
    }

    try {
      const uploaded = await this.cloudinary.uploadAsset({
        contentHash: payload.contentHash,
        originalFilename: payload.originalFilename,
        mimeType: payload.mimeType,
        base64Data: payload.base64Data,
        remoteUrl: payload.remoteUrl,
      });

      const ready = await this.mediaRepo.markReady({
        assetId: current.id,
        cloudinaryPublicId: uploaded.publicId,
        format: uploaded.format,
        width: uploaded.width,
        height: uploaded.height,
        bytes: uploaded.bytes,
        secureUrl: uploaded.secureUrl,
        originalUrl: uploaded.originalUrl,
      });

      await this.eventBus.publish({
        eventId: this.crypto.generateId(),
        eventType: 'media.asset_processed',
        occurredAt: new Date().toISOString(),
        correlationId: payload.correlationId,
        payload: {
          assetId: ready.id,
          cloudinaryPublicId: ready.cloudinaryPublicId,
          contentHash: ready.contentHash,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Cloudinary upload failed.';
      if (ctx.attemptNumber >= ctx.maxAttempts) {
        await this.mediaRepo.markFailed(current.id);
      }
      this.logger.warn('Media processing attempt failed', {
        assetId: current.id,
        attempt: ctx.attemptNumber,
        maxAttempts: ctx.maxAttempts,
        error: message,
      });
      throw error;
    }
  }

  private assertSafeRemoteImageUrl(rawUrl: string, correlationId: string): void {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new ValidationError('Invalid image URL.', { field: 'remoteUrl' }, correlationId);
    }
    if (parsed.protocol !== 'https:') {
      throw new ValidationError(
        'Only HTTPS URLs are permitted for media ingestion.',
        { field: 'remoteUrl' },
        correlationId,
      );
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host === '169.254.169.254' ||
      host.endsWith('.internal')
    ) {
      throw new ValidationError(
        'Private or loopback hostnames are not permitted.',
        { field: 'remoteUrl' },
        correlationId,
      );
    }
  }
}
