import crypto from 'node:crypto';
import type {
  CloudinaryMediaPort,
  CloudinaryUploadRequest,
  CloudinaryUploadResult,
} from '../../application/ports/media.port.ts';
import { ConfigurationError, ExternalServiceError } from '../../domain/errors/app-error.ts';

interface CloudinaryCredentials {
  readonly cloudName: string;
  readonly apiKey: string;
  readonly apiSecret: string;
  readonly folder: string;
}

function signCloudinaryParams(params: Record<string, string | number>, apiSecret: string): string {
  const canonical = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return crypto.createHash('sha1').update(`${canonical}${apiSecret}`).digest('hex');
}

/**
 * Adapter Pattern isolating Cloudinary-specific signed REST operations
 * from domain and application layers.
 */
export class CloudinaryMediaAdapter implements CloudinaryMediaPort {
  public readonly providerName = 'cloudinary-rest-v1';

  private readCredentials(): CloudinaryCredentials {
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
    const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
    const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
    const folder = process.env.CLOUDINARY_FOLDER?.trim() || 'jamb-intelligence';

    if (!cloudName || !apiKey || !apiSecret) {
      throw new ConfigurationError(
        'Cloudinary credentials (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET) are required for media uploads.',
        { missing: 'CLOUDINARY_*' },
      );
    }

    return { cloudName, apiKey, apiSecret, folder };
  }

  public async uploadAsset(request: CloudinaryUploadRequest): Promise<CloudinaryUploadResult> {
    const creds = this.readCredentials();
    const timestamp = Math.floor(Date.now() / 1000);
    const publicId = `qasset_${request.contentHash}`;

    const signPayload: Record<string, string | number> = {
      folder: creds.folder,
      overwrite: 'false',
      public_id: publicId,
      timestamp,
      unique_filename: 'false',
    };
    const signature = signCloudinaryParams(signPayload, creds.apiSecret);

    const fileField = request.base64Data
      ? request.base64Data.startsWith('data:')
        ? request.base64Data
        : `data:${request.mimeType};base64,${request.base64Data}`
      : (request.remoteUrl ?? '');

    const form = new FormData();
    form.append('file', fileField);
    form.append('api_key', creds.apiKey);
    form.append('timestamp', String(timestamp));
    form.append('folder', creds.folder);
    form.append('public_id', publicId);
    form.append('overwrite', 'false');
    form.append('unique_filename', 'false');
    form.append('signature', signature);

    const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(creds.cloudName)}/image/upload`;

    let response: Response;
    try {
      response = await fetch(endpoint, { method: 'POST', body: form });
    } catch (error) {
      throw new ExternalServiceError(
        `Cloudinary upload network error: ${error instanceof Error ? error.message : 'unknown error'}`,
        this.providerName,
        error,
      );
    }

    const bodyText = await response.text();
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(bodyText) as Record<string, unknown>;
    } catch {
      throw new ExternalServiceError(
        'Unexpected non-JSON response from Cloudinary.',
        this.providerName,
      );
    }

    if (!response.ok) {
      const errMsg =
        typeof (parsed.error as { message?: unknown } | undefined)?.message === 'string'
          ? (parsed.error as { message: string }).message
          : `Cloudinary returned status ${response.status}.`;
      throw new ExternalServiceError(errMsg, this.providerName);
    }

    const authoritativePublicId =
      typeof parsed.public_id === 'string' ? parsed.public_id : `${creds.folder}/${publicId}`;
    const secureUrl = typeof parsed.secure_url === 'string' ? parsed.secure_url : '';
    const format = typeof parsed.format === 'string' ? parsed.format : 'png';

    return {
      publicId: authoritativePublicId,
      secureUrl,
      originalUrl: secureUrl,
      format,
      width: typeof parsed.width === 'number' ? parsed.width : null,
      height: typeof parsed.height === 'number' ? parsed.height : null,
      bytes: typeof parsed.bytes === 'number' ? parsed.bytes : 0,
    };
  }

  public async deleteAsset(publicId: string): Promise<void> {
    const creds = this.readCredentials();
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = signCloudinaryParams({ public_id: publicId, timestamp }, creds.apiSecret);

    const form = new FormData();
    form.append('public_id', publicId);
    form.append('api_key', creds.apiKey);
    form.append('timestamp', String(timestamp));
    form.append('signature', signature);

    const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(creds.cloudName)}/image/destroy`;
    const response = await fetch(endpoint, { method: 'POST', body: form });
    if (!response.ok) {
      throw new ExternalServiceError(
        `Cloudinary destroy failed with status ${response.status}.`,
        this.providerName,
      );
    }
  }
}
