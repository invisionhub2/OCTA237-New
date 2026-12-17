import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  DocumentStoragePort,
  ExtractionSupportedContentType,
} from '../../application/ports/extraction.ports.ts';
import { InternalError, ValidationError } from '../../domain/errors/app-error.ts';

function sanitizeStorageKey(rawKey: string): string {
  if (!rawKey || rawKey.startsWith('/') || rawKey.includes('\\') || rawKey.includes('..')) {
    throw new ValidationError('Invalid document storage key.');
  }
  const cleaned = rawKey.replace(/[^a-zA-Z0-9._/-]/g, '_');
  if (!cleaned || cleaned.startsWith('/') || cleaned.includes('..')) {
    throw new ValidationError('Invalid document storage key.');
  }
  const segments = cleaned.split('/').filter((s) => s.length > 0);
  if (segments.length === 0 || segments.some((s) => s === '.' || s === '..')) {
    throw new ValidationError('Invalid document storage key.');
  }
  return segments.join('/');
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

    const parentDir = path.dirname(targetPath);
    await fs.promises.mkdir(parentDir, { recursive: true });
    const tempPath = path.join(
      parentDir,
      `.tmp-${path.basename(targetPath)}-${crypto.randomUUID()}`,
    );

    try {
      const handle = await fs.promises.open(tempPath, 'w', 0o640);
      try {
        await handle.writeFile(params.data);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.promises.rename(tempPath, targetPath);
    } catch (error) {
      await fs.promises.rm(tempPath, { force: true }).catch(() => undefined);
      throw error;
    }

    const sha256 = crypto.createHash('sha256').update(params.data).digest('hex');
    return {
      storageKey: safeKey,
      byteSize: params.data.byteLength,
      sha256,
    };
  }

  public async readSourceDocument(
    storageKey: string,
    expectedSha256?: string,
  ): Promise<Uint8Array | null> {
    const safeKey = sanitizeStorageKey(storageKey);
    const targetPath = path.resolve(this.rootDir, safeKey);
    if (!targetPath.startsWith(`${this.rootDir}${path.sep}`)) {
      return null;
    }
    let buf: Buffer;
    try {
      buf = await fs.promises.readFile(targetPath);
    } catch {
      return null;
    }

    const bytes = new Uint8Array(buf);
    if (expectedSha256) {
      const actualSha256 = crypto.createHash('sha256').update(bytes).digest('hex');
      if (actualSha256 !== expectedSha256) {
        throw new InternalError(
          `Persisted extraction document '${safeKey}' failed SHA-256 integrity verification (expected ${expectedSha256.slice(0, 12)}, got ${actualSha256.slice(0, 12)}).`,
        );
      }
    }
    return bytes;
  }

  public async deleteSourceDocument(storageKey: string): Promise<boolean> {
    const safeKey = sanitizeStorageKey(storageKey);
    const targetPath = path.resolve(this.rootDir, safeKey);
    if (!targetPath.startsWith(`${this.rootDir}${path.sep}`)) {
      return false;
    }
    try {
      await fs.promises.unlink(targetPath);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return false;
      }
      throw error;
    }
  }

  public async listStorageKeys(): Promise<readonly string[]> {
    if (!fs.existsSync(this.rootDir)) {
      return [];
    }
    const keys: string[] = [];
    const walk = async (dir: string) => {
      const entries = await fs.promises.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.tmp-')) {
          continue;
        }
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile()) {
          keys.push(path.relative(this.rootDir, full).replace(/\\/g, '/'));
        }
      }
    };
    await walk(this.rootDir);
    return keys.sort();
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

  public async readSourceDocument(
    storageKey: string,
    expectedSha256?: string,
  ): Promise<Uint8Array | null> {
    const safeKey = sanitizeStorageKey(storageKey);
    const existing = this.objects.get(safeKey);
    if (!existing) {
      return null;
    }
    const copy = new Uint8Array(existing);
    if (expectedSha256) {
      const actualSha256 = crypto.createHash('sha256').update(copy).digest('hex');
      if (actualSha256 !== expectedSha256) {
        throw new InternalError(
          `Persisted extraction document '${safeKey}' failed SHA-256 integrity verification.`,
        );
      }
    }
    return copy;
  }

  public async deleteSourceDocument(storageKey: string): Promise<boolean> {
    const safeKey = sanitizeStorageKey(storageKey);
    return this.objects.delete(safeKey);
  }

  public async listStorageKeys(): Promise<readonly string[]> {
    return Array.from(this.objects.keys()).sort();
  }
}
