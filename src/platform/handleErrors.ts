/**
 * Acyclic leaf error class and error-classification guards for File System Access
 * handle pickers, scanners, and live folder watchers.
 *
 * Architecture invariant:
 * - Depends exclusively on type-only imports from `./handleTypes`.
 * - Zero imports from `src/project/`, React, Three.js, DOM globals, Node.js, or WASM.
 */
import type { HandleStorageErrorCode } from './handleTypes';

export class HandleStorageError extends Error {
  readonly code: HandleStorageErrorCode;

  constructor(code: HandleStorageErrorCode, message: string) {
    super(message);
    this.name = 'HandleStorageError';
    this.code = code;
  }
}

/**
 * Detect user-cancellation or AbortSignal `AbortError` instances.
 */
export function isAbortError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      (err as { name?: unknown }).name === 'AbortError',
  );
}

/**
 * Detect permission-revocation errors thrown by File System Access API handles
 * or wrapped in `HandleStorageError('PERMISSION_DENIED')`.
 */
export function isHandlePermissionError(err: unknown): boolean {
  if (err instanceof HandleStorageError) {
    return err.code === 'PERMISSION_DENIED';
  }
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return name === 'NotAllowedError' || name === 'SecurityError';
}
