/**
 * Native File System Access API handle persistence, permission state machine,
 * and zero-copy streaming file readers for CellStudio M10.5.
 *
 * Supports both mounted local directories (`FileSystemDirectoryHandle`) and
 * local `.zip` archives (`FileSystemFileHandle`) with zero extension restrictions
 * (validating `.zip` via magic bytes) and tail-only `256 KB` reading for `OUTCAR`.
 *
 * Architecture invariant: zero React, Three.js, Node.js, or WASM dependencies.
 */
import {
  clearPersistedProjectHandle,
  loadPersistedProjectHandle,
  savePersistedProjectHandle,
  type ProjectCacheWarningCode,
  type ProjectStorageOptions,
} from './projectStorage';
import type { ZipBlobLike, ZipEntryRecord } from './types';
import {
  extractZipEntryStream,
  extractZipEntryTailText,
  extractZipEntryText,
  isZipSignature,
  normalizeArchivePath,
  readZipIndex,
} from './zipReader';

export type FileSystemPermissionState = 'granted' | 'denied' | 'prompt';

export type HandlePermissionState = 'none' | 'granted' | 'prompt' | 'denied';

export type PersistedHandleKind = 'directory' | 'zip-file';

export type HandleStorageErrorCode =
  | 'UNSUPPORTED'
  | 'INVALID_ZIP'
  | 'INVALID_PATH'
  | 'ENTRY_NOT_FOUND'
  | 'PERMISSION_DENIED';

export class HandleStorageError extends Error {
  readonly code: HandleStorageErrorCode;

  constructor(code: HandleStorageErrorCode, message: string) {
    super(message);
    this.name = 'HandleStorageError';
    this.code = code;
  }
}

export interface FileSystemFileSliceLike {
  arrayBuffer(): Promise<ArrayBuffer>;
  text?: () => Promise<string>;
  stream?: () => ReadableStream<Uint8Array>;
}

export interface FileSystemFileLike extends ZipBlobLike {
  readonly name: string;
  readonly size: number;
  readonly lastModified: number;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
  slice(start?: number, end?: number): FileSystemFileSliceLike;
  stream?: () => ReadableStream<Uint8Array>;
}

export interface FileSystemHandleLike {
  readonly kind: 'file' | 'directory';
  readonly name: string;
  queryPermission?: (descriptor?: {
    mode?: 'read' | 'readwrite';
  }) => Promise<FileSystemPermissionState>;
  requestPermission?: (descriptor?: {
    mode?: 'read' | 'readwrite';
  }) => Promise<FileSystemPermissionState>;
}

export interface FileSystemFileHandleLike extends FileSystemHandleLike {
  readonly kind: 'file';
  getFile(): Promise<FileSystemFileLike>;
}

export interface FileSystemDirectoryHandleLike extends FileSystemHandleLike {
  readonly kind: 'directory';
  entries(): AsyncIterable<[string, FileSystemHandleLike]>;
  getDirectoryHandle(name: string): Promise<FileSystemDirectoryHandleLike>;
  getFileHandle(name: string): Promise<FileSystemFileHandleLike>;
}

export interface PersistedProjectHandleRecord {
  readonly key: 'active';
  readonly kind: PersistedHandleKind;
  readonly handle: FileSystemDirectoryHandleLike | FileSystemFileHandleLike;
  readonly name: string;
  readonly savedAt: number;
}

export type HandleFileSource =
  | {
      readonly kind: 'directory';
      readonly handle: FileSystemDirectoryHandleLike;
    }
  | {
      readonly kind: 'zip-file';
      readonly handle: FileSystemFileHandleLike;
      /** Optional pre-fetched File snapshot reused across reads until sync/reconnect/error. */
      readonly cachedFile?: FileSystemFileLike;
      /** Optional pre-indexed map of normalized ZIP path -> ZipEntryRecord. */
      readonly zipEntriesByPath?: ReadonlyMap<string, ZipEntryRecord>;
    };

export interface PickedZipFileHandle {
  readonly handle: FileSystemFileHandleLike;
  readonly file: FileSystemFileLike;
}

export interface HandleConcurrencyLimiter {
  readonly maxConcurrency: number;
  run<T>(task: () => Promise<T>): Promise<T>;
}

export interface FileSystemPickerHost {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: 'read' | 'readwrite';
  }) => Promise<FileSystemDirectoryHandleLike>;
  showOpenFilePicker?: (options?: {
    id?: string;
    multiple?: boolean;
  }) => Promise<readonly FileSystemFileHandleLike[]>;
}

export interface RestorePersistedHandleResult {
  readonly record: PersistedProjectHandleRecord | null;
  readonly permission: HandlePermissionState;
  readonly warning: ProjectCacheWarningCode | null;
}

export const DEFAULT_HANDLE_TAIL_BYTES = 256 * 1024;
export const DEFAULT_HANDLE_STREAM_CHUNK_BYTES = 256 * 1024;
export const DEFAULT_HANDLE_READ_CONCURRENCY = 4;

/**
 * Lightweight FIFO async semaphore that bounds concurrent File System Access handle
 * I/O operations (preventing Android SAF Binder contention during batch reads).
 */
export function createHandleConcurrencyLimiter(
  maxConcurrency: number = DEFAULT_HANDLE_READ_CONCURRENCY,
): HandleConcurrencyLimiter {
  const limit = Math.max(1, Math.floor(maxConcurrency));
  let activeCount = 0;
  const queue: Array<() => void> = [];

  const acquire = (): Promise<void> => {
    if (activeCount < limit) {
      activeCount += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      queue.push(() => {
        activeCount += 1;
        resolve();
      });
    });
  };

  const release = (): void => {
    activeCount = Math.max(0, activeCount - 1);
    const next = queue.shift();
    if (next) {
      next();
    }
  };

  return {
    maxConcurrency: limit,
    async run<T>(task: () => Promise<T>): Promise<T> {
      await acquire();
      try {
        return await task();
      } finally {
        release();
      }
    },
  };
}

function getDefaultPickerHost(): FileSystemPickerHost | null {
  try {
    if (typeof globalThis === 'undefined') return null;
    return globalThis as unknown as FileSystemPickerHost;
  } catch {
    return null;
  }
}

/**
 * Detect support for `window.showDirectoryPicker` (Desktop Chromium 86+ and Chrome Android 132+).
 */
export function supportsDirectoryHandlePicker(host?: FileSystemPickerHost | null): boolean {
  const target = host === undefined ? getDefaultPickerHost() : host;
  return Boolean(
    target &&
      'showDirectoryPicker' in target &&
      typeof target.showDirectoryPicker === 'function',
  );
}

/**
 * Detect support for `window.showOpenFilePicker`.
 */
export function supportsFileHandlePicker(host?: FileSystemPickerHost | null): boolean {
  const target = host === undefined ? getDefaultPickerHost() : host;
  return Boolean(
    target &&
      'showOpenFilePicker' in target &&
      typeof target.showOpenFilePicker === 'function',
  );
}

function isAbortError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { name?: unknown }).name === 'AbortError');
}

/**
 * Prompt the user to mount a local VASP project directory with read-only access.
 * Returns `null` if the user cancels the picker.
 */
export async function pickProjectDirectoryHandle(
  host?: FileSystemPickerHost | null,
): Promise<FileSystemDirectoryHandleLike | null> {
  const target = host === undefined ? getDefaultPickerHost() : host;
  if (!supportsDirectoryHandlePicker(target)) {
    throw new HandleStorageError(
      'UNSUPPORTED',
      'Directory handle picker is not supported in this browser.',
    );
  }
  try {
    return await target!.showDirectoryPicker!({
      id: 'cellstudio-project',
      mode: 'read',
    });
  } catch (err) {
    if (isAbortError(err)) return null;
    throw err;
  }
}

/**
 * Prompt the user to select a local `.zip` archive handle without any extension filter
 * (strict ADR-02 compliance), verifying ZIP validity via header magic bytes and returning
 * both the handle and the already-fetched `File` snapshot so callers avoid a second
 * `fileHandle.getFile()` IPC call. Returns `null` if the user cancels the picker.
 */
export async function pickProjectZipFileWithHandle(
  host?: FileSystemPickerHost | null,
): Promise<PickedZipFileHandle | null> {
  const target = host === undefined ? getDefaultPickerHost() : host;
  if (!supportsFileHandlePicker(target)) {
    throw new HandleStorageError(
      'UNSUPPORTED',
      'File handle picker is not supported in this browser.',
    );
  }
  let picked: readonly FileSystemFileHandleLike[];
  try {
    picked = await target!.showOpenFilePicker!({
      id: 'cellstudio-project-zip',
      multiple: false,
    });
  } catch (err) {
    if (isAbortError(err)) return null;
    throw err;
  }

  const fileHandle = picked[0];
  if (!fileHandle) return null;

  const file = await fileHandle.getFile();
  const validZip = await isZipSignature(file);
  if (!validZip) {
    throw new HandleStorageError(
      'INVALID_ZIP',
      `Selected file "${fileHandle.name}" is not a valid ZIP archive.`,
    );
  }
  return { handle: fileHandle, file };
}

/**
 * Prompt the user to select a local `.zip` archive handle without any extension filter
 * (strict ADR-02 compliance), verifying ZIP validity via header magic bytes.
 * Returns `null` if the user cancels the picker.
 */
export async function pickProjectZipFileHandle(
  host?: FileSystemPickerHost | null,
): Promise<FileSystemFileHandleLike | null> {
  const picked = await pickProjectZipFileWithHandle(host);
  return picked ? picked.handle : null;
}

function mapPermissionState(raw: unknown): HandlePermissionState {
  if (raw === 'granted' || raw === 'prompt' || raw === 'denied') {
    return raw;
  }
  return 'denied';
}

/**
 * Query current read permission for a persisted handle without triggering a user prompt.
 */
export async function queryHandlePermission(
  handle: FileSystemHandleLike | null | undefined,
): Promise<HandlePermissionState> {
  if (!handle) return 'none';
  if (typeof handle.queryPermission !== 'function') {
    return 'granted';
  }
  try {
    const state = await handle.queryPermission({ mode: 'read' });
    return mapPermissionState(state);
  } catch {
    return 'denied';
  }
}

/**
 * Request read permission for a persisted handle inside a user gesture handler.
 */
export async function requestHandlePermission(
  handle: FileSystemHandleLike | null | undefined,
): Promise<HandlePermissionState> {
  if (!handle) return 'none';
  if (typeof handle.requestPermission !== 'function') {
    return queryHandlePermission(handle);
  }
  try {
    const state = await handle.requestPermission({ mode: 'read' });
    return mapPermissionState(state);
  } catch {
    return 'denied';
  }
}

/**
 * Persist an active directory or `.zip` file handle into IndexedDB `handles` store.
 */
export async function persistActiveProjectHandle(
  kind: PersistedHandleKind,
  handle: FileSystemDirectoryHandleLike | FileSystemFileHandleLike,
  options?: ProjectStorageOptions & { readonly savedAt?: number },
): Promise<{
  readonly saved: boolean;
  readonly record: PersistedProjectHandleRecord;
  readonly warning: ProjectCacheWarningCode | null;
}> {
  const record: PersistedProjectHandleRecord = {
    key: 'active',
    kind,
    handle,
    name: handle.name,
    savedAt: options?.savedAt ?? Date.now(),
  };
  const result = await savePersistedProjectHandle(record, options);
  return {
    saved: result.saved,
    record,
    warning: result.warning,
  };
}

/**
 * Restore the persisted active handle and probe its current permission state.
 */
export async function restorePersistedProjectHandle(
  options?: ProjectStorageOptions,
): Promise<RestorePersistedHandleResult> {
  const loaded = await loadPersistedProjectHandle(options);
  if (!loaded.record) {
    return {
      record: null,
      permission: 'none',
      warning: loaded.warning,
    };
  }
  const permission = await queryHandlePermission(loaded.record.handle);
  return {
    record: loaded.record,
    permission,
    warning: loaded.warning,
  };
}

/**
 * Clear the active persisted project handle from IndexedDB.
 */
export async function removePersistedProjectHandle(
  options?: ProjectStorageOptions,
): Promise<void> {
  await clearPersistedProjectHandle(options);
}

/**
 * Resolve a nested `FileSystemFileHandle` along a safe normalized relative path.
 */
export async function resolveFileHandleByRelativePath(
  dirHandle: FileSystemDirectoryHandleLike,
  relativePath: string,
): Promise<FileSystemFileHandleLike> {
  const normalized = normalizeArchivePath(relativePath);
  if (!normalized) {
    throw new HandleStorageError(
      'INVALID_PATH',
      `Invalid or unsafe relative path "${relativePath}".`,
    );
  }

  const segments = normalized.split('/');
  let currentDir = dirHandle;

  try {
    for (let i = 0; i < segments.length - 1; i++) {
      currentDir = await currentDir.getDirectoryHandle(segments[i]!);
    }
    return await currentDir.getFileHandle(segments[segments.length - 1]!);
  } catch (err) {
    if (err instanceof HandleStorageError) throw err;
    throw new HandleStorageError(
      'ENTRY_NOT_FOUND',
      `Unable to resolve "${normalized}" inside directory "${dirHandle.name}": ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
}

function stripLeadingBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function decodeTailUtf8(bytes: Uint8Array, mayBeMidChar: boolean): string {
  let startOffset = 0;
  if (mayBeMidChar) {
    // Skip leading UTF-8 continuation bytes (10xxxxxx) if slice fell mid-codepoint
    while (startOffset < bytes.length && (bytes[startOffset]! & 0xc0) === 0x80) {
      startOffset += 1;
    }
  }
  const slice = startOffset > 0 ? bytes.subarray(startOffset) : bytes;
  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(slice);
  return stripLeadingBom(decoded);
}

function isLikelyPermissionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return name === 'NotAllowedError' || name === 'SecurityError';
}

async function resolveZipEntryFromHandle(
  source: Extract<HandleFileSource, { readonly kind: 'zip-file' }>,
  relativePath: string,
  forceRefreshFile: boolean = false,
): Promise<{ readonly file: FileSystemFileLike; readonly entry: ZipEntryRecord }> {
  const normalized = normalizeArchivePath(relativePath);
  if (!normalized) {
    throw new HandleStorageError(
      'INVALID_PATH',
      `Invalid or unsafe relative path "${relativePath}".`,
    );
  }

  const file =
    !forceRefreshFile && source.cachedFile
      ? source.cachedFile
      : await source.handle.getFile();

  let entry = !forceRefreshFile ? source.zipEntriesByPath?.get(normalized) : undefined;
  if (!entry) {
    const zipIndex = await readZipIndex(file);
    entry = zipIndex.entries.find((item) => item.path === normalized);
  }
  if (!entry) {
    throw new HandleStorageError(
      'ENTRY_NOT_FOUND',
      `ZIP entry "${normalized}" not found in "${source.handle.name}".`,
    );
  }

  return { file, entry };
}

export interface HandleTextReadWithMetaResult {
  readonly text: string;
  readonly size: number;
  readonly lastModified?: number;
}

/**
 * Read a file as UTF-8 text directly from a mounted directory handle or `.zip` handle,
 * returning the observed `(size, lastModified)` metadata from the same `getFile()` call.
 */
export async function readHandleFileTextWithMeta(
  source: HandleFileSource,
  relativePath: string,
): Promise<HandleTextReadWithMetaResult> {
  if (source.kind === 'directory') {
    const fileHandle = await resolveFileHandleByRelativePath(source.handle, relativePath);
    const file = await fileHandle.getFile();
    const safeSize = Number.isFinite(file.size) && file.size >= 0 ? file.size : 0;
    const safeLastModified =
      Number.isFinite(file.lastModified) && file.lastModified >= 0
        ? file.lastModified
        : undefined;
    return {
      text: stripLeadingBom(await file.text()),
      size: safeSize,
      ...(safeLastModified !== undefined ? { lastModified: safeLastModified } : {}),
    };
  }

  try {
    const { file, entry } = await resolveZipEntryFromHandle(source, relativePath, false);
    const text = await extractZipEntryText(file, entry);
    return {
      text,
      size: entry.uncompressedSize,
      ...(Number.isFinite(file.lastModified) && file.lastModified >= 0
        ? { lastModified: file.lastModified }
        : {}),
    };
  } catch (err) {
    if (!source.cachedFile || isLikelyPermissionError(err)) {
      throw err;
    }
    const { file, entry } = await resolveZipEntryFromHandle(source, relativePath, true);
    const text = await extractZipEntryText(file, entry);
    return {
      text,
      size: entry.uncompressedSize,
      ...(Number.isFinite(file.lastModified) && file.lastModified >= 0
        ? { lastModified: file.lastModified }
        : {}),
    };
  }
}

/**
 * Read a file as UTF-8 text directly from a mounted directory handle or `.zip` handle.
 * When reading a `.zip` handle with a cached `File` snapshot, automatically retries once
 * with a fresh `handle.getFile()` if a non-permission read error occurs.
 */
export async function readHandleFileText(
  source: HandleFileSource,
  relativePath: string,
): Promise<string> {
  const result = await readHandleFileTextWithMeta(source, relativePath);
  return result.text;
}

export interface HandleStreamWithMetaResult {
  readonly stream: AsyncIterable<Uint8Array>;
  readonly totalBytes: number | null;
  readonly lastModified?: number;
}

async function* streamFileObject(
  file: FileSystemFileLike,
  safeChunkSize: number,
): AsyncIterable<Uint8Array> {
  if (file.size <= 0) return;

  if (typeof file.stream === 'function') {
    const reader = file.stream().getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          yield value;
        }
      }
    } finally {
      try {
        await reader.cancel();
      } catch {
        // Ignore secondary cancel failures when stream already closed
      }
      reader.releaseLock();
    }
    return;
  }

  // Fallback for minimal File doubles lacking `.stream()`
  let cursor = 0;
  while (cursor < file.size) {
    const next = Math.min(file.size, cursor + safeChunkSize);
    const buf = await file.slice(cursor, next).arrayBuffer();
    cursor = next;
    if (buf.byteLength > 0) {
      yield new Uint8Array(buf);
    }
  }
}

/**
 * Open a zero-copy async byte stream from a mounted directory or `.zip` handle in a single
 * resolution pass, returning the true `totalBytes` (`file.size` or ZIP `uncompressedSize`)
 * and optional `lastModified` timestamp alongside the stream.
 */
export async function openHandleFileStreamWithMeta(
  source: HandleFileSource,
  relativePath: string,
  chunkSize: number = DEFAULT_HANDLE_STREAM_CHUNK_BYTES,
): Promise<HandleStreamWithMetaResult> {
  const safeChunkSize = Math.max(1024, Math.floor(chunkSize));

  if (source.kind === 'zip-file') {
    let resolved: { readonly file: FileSystemFileLike; readonly entry: ZipEntryRecord };
    try {
      resolved = await resolveZipEntryFromHandle(source, relativePath, false);
    } catch (err) {
      if (!source.cachedFile || isLikelyPermissionError(err)) {
        throw err;
      }
      resolved = await resolveZipEntryFromHandle(source, relativePath, true);
    }
    const safeSize =
      Number.isFinite(resolved.entry.uncompressedSize) && resolved.entry.uncompressedSize > 0
        ? resolved.entry.uncompressedSize
        : null;
    const safeLastModified =
      Number.isFinite(resolved.file.lastModified) && resolved.file.lastModified >= 0
        ? resolved.file.lastModified
        : undefined;
    return {
      stream: extractZipEntryStream(resolved.file, resolved.entry, safeChunkSize),
      totalBytes: safeSize,
      ...(safeLastModified !== undefined ? { lastModified: safeLastModified } : {}),
    };
  }

  const fileHandle = await resolveFileHandleByRelativePath(source.handle, relativePath);
  const file = await fileHandle.getFile();
  const safeSize = Number.isFinite(file.size) && file.size > 0 ? file.size : null;
  const safeLastModified =
    Number.isFinite(file.lastModified) && file.lastModified >= 0
      ? file.lastModified
      : undefined;

  return {
    stream: streamFileObject(file, safeChunkSize),
    totalBytes: safeSize,
    ...(safeLastModified !== undefined ? { lastModified: safeLastModified } : {}),
  };
}

/**
 * Zero-copy async byte stream reader for large files (such as `PROCAR`) backed by either
 * a directory handle (`file.stream()`) or a mounted `.zip` file handle (`extractZipEntryStream`).
 */
export async function* readHandleFileStream(
  source: HandleFileSource,
  relativePath: string,
  chunkSize: number = DEFAULT_HANDLE_STREAM_CHUNK_BYTES,
): AsyncIterable<Uint8Array> {
  const opened = await openHandleFileStreamWithMeta(source, relativePath, chunkSize);
  yield* opened.stream;
}

/**
 * Read only the trailing `tailBytes` (default `256 KB`) of a file as UTF-8 text,
 * returning observed `(size, lastModified)` metadata from the same `getFile()` call.
 */
export async function readHandleFileTailTextWithMeta(
  source: HandleFileSource,
  relativePath: string,
  tailBytes: number = DEFAULT_HANDLE_TAIL_BYTES,
): Promise<HandleTextReadWithMetaResult> {
  const maxTail = Math.max(1, Math.floor(tailBytes));

  if (source.kind === 'zip-file') {
    try {
      const { file, entry } = await resolveZipEntryFromHandle(source, relativePath, false);
      const text = await extractZipEntryTailText(file, entry, maxTail);
      return {
        text,
        size: entry.uncompressedSize,
        ...(Number.isFinite(file.lastModified) && file.lastModified >= 0
          ? { lastModified: file.lastModified }
          : {}),
      };
    } catch (err) {
      if (!source.cachedFile || isLikelyPermissionError(err)) {
        throw err;
      }
      const { file, entry } = await resolveZipEntryFromHandle(source, relativePath, true);
      const text = await extractZipEntryTailText(file, entry, maxTail);
      return {
        text,
        size: entry.uncompressedSize,
        ...(Number.isFinite(file.lastModified) && file.lastModified >= 0
          ? { lastModified: file.lastModified }
          : {}),
      };
    }
  }

  const fileHandle = await resolveFileHandleByRelativePath(source.handle, relativePath);
  const file = await fileHandle.getFile();
  const safeSize = Number.isFinite(file.size) && file.size >= 0 ? file.size : 0;
  const safeLastModified =
    Number.isFinite(file.lastModified) && file.lastModified >= 0
      ? file.lastModified
      : undefined;
  if (safeSize <= 0) {
    return {
      text: '',
      size: 0,
      ...(safeLastModified !== undefined ? { lastModified: safeLastModified } : {}),
    };
  }

  const start = Math.max(0, safeSize - maxTail);
  const buf = await file.slice(start, safeSize).arrayBuffer();
  return {
    text: decodeTailUtf8(new Uint8Array(buf), start > 0),
    size: safeSize,
    ...(safeLastModified !== undefined ? { lastModified: safeLastModified } : {}),
  };
}

/**
 * Read only the trailing `tailBytes` (default `256 KB`) of a file as UTF-8 text.
 * Designed for large VASP `OUTCAR` files so only the tail window is touched on disk.
 */
export async function readHandleFileTailText(
  source: HandleFileSource,
  relativePath: string,
  tailBytes: number = DEFAULT_HANDLE_TAIL_BYTES,
): Promise<string> {
  const result = await readHandleFileTailTextWithMeta(source, relativePath, tailBytes);
  return result.text;
}
