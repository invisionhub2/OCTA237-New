import { ValidationError } from '../errors/app-error.ts';

export interface CursorPayload {
  readonly sortValue: string;
  readonly id: string;
}

export interface CursorPage<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
}

const DEFAULT_PAGE_LIMIT = 20;
const MAX_PAGE_LIMIT = 100;

export function clampPageLimit(limit?: number): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return DEFAULT_PAGE_LIMIT;
  }
  const integer = Math.trunc(limit);
  if (integer < 1) {
    return 1;
  }
  return Math.min(integer, MAX_PAGE_LIMIT);
}

/**
 * Encodes a keyset pagination tuple `(sortValue, id)` into an opaque base64url token.
 */
export function encodeCursor(payload: CursorPayload): string {
  const json = JSON.stringify({ s: payload.sortValue, i: payload.id });
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Decodes and validates an opaque cursor token.
 */
export function decodeCursor(cursor: string): CursorPayload {
  try {
    const padded = cursor
      .replace(/-/g, '+')
      .replace(/_/g, '/')
      .padEnd(Math.ceil(cursor.length / 4) * 4, '=');
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      typeof (parsed as { s?: unknown }).s !== 'string' ||
      typeof (parsed as { i?: unknown }).i !== 'string'
    ) {
      throw new Error('Malformed cursor structure');
    }
    return {
      sortValue: (parsed as { s: string }).s,
      id: (parsed as { i: string }).i,
    };
  } catch {
    throw new ValidationError('Invalid pagination cursor.');
  }
}
