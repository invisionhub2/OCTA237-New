import { ConflictError } from '../errors/app-error.ts';

export enum MediaAssetStatus {
  PENDING_UPLOAD = 'pending_upload',
  READY = 'ready',
  FAILED = 'failed',
}

export interface MediaAsset {
  readonly id: string;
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
  readonly referenceCount: number;
  readonly lockVersion: number;
  readonly createdBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ResponsiveMediaVariants {
  readonly original: string;
  readonly thumbnail320: string;
  readonly card640: string;
  readonly detail1080: string;
  readonly srcSet: string;
}

/**
 * Generates responsive Cloudinary delivery URLs while preserving the authoritative original URL.
 * Only rewrites verified `res.cloudinary.com` HTTPS URLs; other safe URLs return unchanged.
 */
export function buildResponsiveVariants(
  asset: Pick<MediaAsset, 'secureUrl' | 'originalUrl'>,
): ResponsiveMediaVariants {
  const base = asset.secureUrl;
  const isCloudinary = /^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//.test(base);

  if (!isCloudinary) {
    return {
      original: asset.originalUrl,
      thumbnail320: base,
      card640: base,
      detail1080: base,
      srcSet: `${base} 1080w`,
    };
  }

  const injectTransform = (width: number): string =>
    base.replace('/image/upload/', `/image/upload/f_auto,q_auto,c_limit,w_${width}/`);

  const thumbnail320 = injectTransform(320);
  const card640 = injectTransform(640);
  const detail1080 = injectTransform(1080);

  return {
    original: asset.originalUrl,
    thumbnail320,
    card640,
    detail1080,
    srcSet: `${thumbnail320} 320w, ${card640} 640w, ${detail1080} 1080w`,
  };
}

/**
 * Enforces safe dependency checking before deleting a Cloudinary asset.
 * Referenced assets cannot be deleted without first unlinking or replacing references.
 */
export function assertAssetDeletable(asset: MediaAsset, activeReferenceCount: number): void {
  const effectiveRefs = Math.max(asset.referenceCount, activeReferenceCount);
  if (effectiveRefs > 0) {
    throw new ConflictError(
      `Media asset '${asset.originalFilename}' is referenced by ${effectiveRefs} question(s). Replace or remove those references before deleting.`,
      { assetId: asset.id, referenceCount: effectiveRefs },
    );
  }
}
