import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  DocumentStoragePort,
  ExtractionSupportedContentType,
} from '../../application/ports/extraction.ports.ts';
import { ValidationError } from '../../domain/errors/app-error.ts';

function sanitizeStorageKey(rawKey: string): string {
  const cleaned = rawKey.replace(/[^a-zA-Z0-9._/-]/g, '_').replace(/\.+/g, '.');
  if (!cleaned || cleaned.startsWith('/') || cleaned.includes('..')) {
    throw new ValidationError('Invalid document storage key.');
  }
  return cleaned;
}

export class FilesystemDocumentStorageAdapter implements DocumentStoragePort {
  private readonly rootDir: string;

  constructor(
    rootDir = process.env.EXTRACTION_STORAGE_DIR?.trim() ||
      path.resolve(process.cwd(), '.octa-storage/extraction'),
  ) {
    this.rootDir = path.resolve(rootDir);
  }

  public async saveSourceDocument(params: {
    readonly storageKey: string;
    readonly contentType: ExtractionSupportedContentType;
    readonly data: Uint8Array;
  }): Promise<{ readonly storageKey: string; readonly byteSize: number; readonly sha256: string }> {
    const safeKey = sanitizeStorageKey(params.storageKey);
    const targetPath = path.resolve(this.rootDir, safeKey);
    if (!targetPath.startsWith(`${this.rootDir}${path.sep}`)) {
      throw new ValidationError(
        'Resolved document storage path escapes configured root directory.',
      );
    }

    await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.promises.writeFile(targetPath, params.data);

    const sha256 = crypto.createHash('sha256').update(params.data).digest('hex');
    return {
      storageKey: safeKey,
      byteSize: params.data.byteLength,
      sha256,
    };
  }

  public async readSourceDocument(storageKey: string): Promise<Uint8Array | null> {
    const safeKey = sanitizeStorageKey(storageKey);
    const targetPath = path.resolve(this.rootDir, safeKey);
    if (!targetPath.startsWith(`${this.rootDir}${path.sep}`)) {
      return null;
    }
    try {
      const buf = await fs.promises.readFile(targetPath);
      return new Uint8Array(buf);
    } catch {
      return null;
    }
  }
}

export class InMemoryDocumentStorageAdapter implements DocumentStoragePort {
  private readonly objects = new Map<string, Uint8Array>();

  public async saveSourceDocument(params: {
    readonly storageKey: string;
    readonly contentType: ExtractionSupportedContentType;
    readonly data: Uint8Array;
  }): Promise<{ readonly storageKey: string; readonly byteSize: number; readonly sha256: string }> {
    const safeKey = sanitizeStorageKey(params.storageKey);
    const copy = new Uint8Array(params.data);
    this.objects.set(safeKey, copy);
    const sha256 = crypto.createHash('sha256').update(copy).digest('hex');
    return {
      storageKey: safeKey,
      byteSize: copy.byteLength,
      sha256,
    };
  }

  public async readSourceDocument(storageKey: string): Promise<Uint8Array | null> {
    const safeKey = sanitizeStorageKey(storageKey);
    const existing = this.objects.get(safeKey);
    return existing ? new Uint8Array(existing) : null;
  }
}
