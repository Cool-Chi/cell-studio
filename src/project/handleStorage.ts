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
  HandleStorageError,
  isAbortError,
  isHandlePermissionError,
} from '../platform/handleErrors';
import type {
  FileSystemDirectoryHandleLike,
  FileSystemFileHandleLike,
  FileSystemFileLike,
  FileSystemFileSliceLike,
  FileSystemHandleLike,
  FileSystemPermissionState,
  FileSystemPickerHost,
  HandlePermissionState,
  HandleStorageErrorCode,
  PersistedHandleKind,
  PersistedProjectHandleRecord,
  PickedZipFileHandle,
} from '../platform/handleTypes';
import {
  pickWebDirectoryHandle,
  pickWebZipArchiveHandle,
} from '../platform/webPlatform';
import {
  supportsDirectoryHandlePicker,
  supportsFileHandlePicker,
} from '../platform/webTypes';
import {
  deletePersistedProjectHandle,
  listPersistedProjectHandles,
  loadPersistedProjectHandle,
  PROJECT_CACHE_HANDLE_KEY,
  savePersistedProjectHandle,
  type ProjectCacheWarningCode,
  type ProjectStorageOptions,
} from './projectStorage';
import type { ZipEntryRecord } from './types';
import {
  extractZipEntryHeadText,
  extractZipEntryStream,
  extractZipEntryTailText,
  extractZipEntryText,
  normalizeArchivePath,
  readZipIndex,
} from './zipReader';

export type {
  FileSystemDirectoryHandleLike,
  FileSystemFileHandleLike,
  FileSystemFileLike,
  FileSystemFileSliceLike,
  FileSystemHandleLike,
  FileSystemPermissionState,
  FileSystemPickerHost,
  HandlePermissionState,
  HandleStorageErrorCode,
  PersistedHandleKind,
  PersistedProjectHandleRecord,
  PickedZipFileHandle,
};

export {
  HandleStorageError,
  isAbortError,
  isHandlePermissionError,
  supportsDirectoryHandlePicker,
  supportsFileHandlePicker,
};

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

export interface HandleConcurrencyLimiter {
  readonly maxConcurrency: number;
  run<T>(task: () => Promise<T>): Promise<T>;
}

export interface RestorePersistedHandleResult {
  readonly record: PersistedProjectHandleRecord | null;
  readonly permission: HandlePermissionState;
  readonly warning: ProjectCacheWarningCode | null;
}

export const DEFAULT_HANDLE_HEAD_BYTES = 128 * 1024;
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

/**
 * Prompt the user to mount a local VASP project directory with read-only access.
 * Returns `null` if the user cancels the picker.
 */
export function pickProjectDirectoryHandle(
  host?: FileSystemPickerHost | null,
  options?: { readonly id?: string },
): Promise<FileSystemDirectoryHandleLike | null> {
  return pickWebDirectoryHandle(host, options);
}

/**
 * Prompt the user to select a local `.zip` archive handle without any extension filter
 * (strict ADR-002 compliance), verifying ZIP validity via header magic bytes and returning
 * both the handle and the already-fetched `File` snapshot so callers avoid a second
 * `fileHandle.getFile()` IPC call. Returns `null` if the user cancels the picker.
 */
export function pickProjectZipFileWithHandle(
  host?: FileSystemPickerHost | null,
  options?: { readonly id?: string },
): Promise<PickedZipFileHandle | null> {
  return pickWebZipArchiveHandle(host, options);
}

/**
 * Prompt the user to select a local `.zip` archive handle without any extension filter
 * (strict ADR-002 compliance), verifying ZIP validity via header magic bytes.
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
 * Persist a directory or `.zip` file handle into the IndexedDB `handles` store,
 * scoped by `options.projectId` (or falling back to `'active'` for legacy single-project callers).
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
  const projectId = options?.projectId;
  const record: PersistedProjectHandleRecord = {
    key: projectId ?? PROJECT_CACHE_HANDLE_KEY,
    ...(projectId ? { projectId } : {}),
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
 * Restore the persisted handle (for `options.projectId` or active project) and probe
 * its current permission state.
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
 * Remove a persisted handle for `projectId` (or active project).
 */
export async function removePersistedProjectHandle(
  projectId?: string,
  options?: ProjectStorageOptions,
): Promise<void> {
  await deletePersistedProjectHandle({
    ...options,
    ...(projectId ? { projectId } : {}),
  });
}

/**
 * Compare an incoming native handle against all persisted handles of the same `kind`
 * using `FileSystemHandle.isSameEntry()` to deduplicate re-mounts of the same directory.
 * Returns the existing `projectId` on match, or `null` if none match or unsupported.
 */
export async function findMatchingPersistedHandleProjectId(
  handle: FileSystemHandleLike,
  kind: PersistedHandleKind,
  options?: ProjectStorageOptions,
): Promise<string | null> {
  if (typeof handle.isSameEntry !== 'function') {
    return null;
  }
  const candidates = await listPersistedProjectHandles(options);
  for (const candidate of candidates) {
    if (candidate.kind !== kind) continue;
    const candidateProjectId =
      candidate.projectId ??
      (candidate.key && candidate.key !== PROJECT_CACHE_HANDLE_KEY ? candidate.key : null);
    if (!candidateProjectId) continue;
    try {
      const same = await handle.isSameEntry(candidate.handle);
      if (same) {
        return candidateProjectId;
      }
    } catch {
      // Ignore cross-origin or revoked handle comparison errors
    }
  }
  return null;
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
    if (isHandlePermissionError(err)) {
      throw new HandleStorageError(
        'PERMISSION_DENIED',
        `Permission denied while resolving "${normalized}" inside directory "${dirHandle.name}": ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    throw new HandleStorageError(
      'ENTRY_NOT_FOUND',
      `Unable to resolve "${normalized}" inside directory "${dirHandle.name}": ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
}

/**
 * Open a single `File` handle directly from a mounted `FileSystemDirectoryHandle`
 * along a safe normalized relative path. Classifies permission revocations as
 * `PERMISSION_DENIED` and missing entries as `ENTRY_NOT_FOUND`.
 */
export async function openHandleFile(
  dirHandle: FileSystemDirectoryHandleLike,
  relativePath: string,
): Promise<FileSystemFileLike> {
  const fileHandle = await resolveFileHandleByRelativePath(dirHandle, relativePath);
  try {
    return await fileHandle.getFile();
  } catch (err) {
    if (err instanceof HandleStorageError) throw err;
    if (isHandlePermissionError(err)) {
      throw new HandleStorageError(
        'PERMISSION_DENIED',
        `Permission denied while opening "${relativePath}" inside directory "${dirHandle.name}": ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    throw new HandleStorageError(
      'ENTRY_NOT_FOUND',
      `Unable to open "${relativePath}" inside directory "${dirHandle.name}": ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
}

function stripLeadingBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function decodeHeadUtf8(bytes: Uint8Array, mayBeTruncated: boolean): string {
  let endOffset = bytes.length;
  if (mayBeTruncated && endOffset > 0) {
    let leadIndex = endOffset - 1;
    let continuationCount = 0;
    while (leadIndex >= 0 && (bytes[leadIndex]! & 0xc0) === 0x80 && continuationCount < 3) {
      leadIndex -= 1;
      continuationCount += 1;
    }
    if (leadIndex >= 0) {
      const lead = bytes[leadIndex]!;
      let expectedLength = 1;
      if ((lead & 0xe0) === 0xc0) expectedLength = 2;
      else if ((lead & 0xf0) === 0xe0) expectedLength = 3;
      else if ((lead & 0xf8) === 0xf0) expectedLength = 4;
      if (expectedLength > 1 && endOffset - leadIndex < expectedLength) {
        endOffset = leadIndex;
      }
    }
  }
  const slice = endOffset < bytes.length ? bytes.subarray(0, endOffset) : bytes;
  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(slice);
  return stripLeadingBom(decoded);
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

/**
 * Resolve the backing `File` snapshot and `ZipEntryRecord` for a mounted local `.zip`
 * handle, retrying once with a fresh `handle.getFile()` when a cached snapshot is stale.
 */
export async function resolveHandleZipEntry(
  source: Extract<HandleFileSource, { readonly kind: 'zip-file' }>,
  relativePath: string,
): Promise<{ readonly file: FileSystemFileLike; readonly entry: ZipEntryRecord }> {
  try {
    return await resolveZipEntryFromHandle(source, relativePath, false);
  } catch (err) {
    if (isHandlePermissionError(err)) {
      throw new HandleStorageError(
        'PERMISSION_DENIED',
        `Permission denied while reading "${relativePath}" from "${source.handle.name}": ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    if (!source.cachedFile || err instanceof HandleStorageError) {
      throw err;
    }
    return await resolveZipEntryFromHandle(source, relativePath, true);
  }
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
    if (!source.cachedFile || isHandlePermissionError(err)) {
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
      if (!source.cachedFile || isHandlePermissionError(err)) {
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
      if (!source.cachedFile || isHandlePermissionError(err)) {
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

export interface HandleFilePreviewOptions {
  readonly fullLimitBytes: number;
  readonly headBytes: number;
  readonly tailBytes: number;
  readonly sliceMode: 'head' | 'tail';
}

export interface HandleFilePreviewWithMetaResult {
  readonly text: string;
  readonly size: number;
  readonly lastModified?: number;
  readonly mode: 'full' | 'head' | 'tail';
  readonly isTruncated: boolean;
  readonly displayedBytes: number;
}

/**
 * Single-IPC tiered preview reader for a mounted directory handle or `.zip` handle.
 * Inspects true file size from the single `getFile()` / ZIP entry lookup and reads:
 * - full UTF-8 text when `size <= fullLimitBytes`
 * - leading `headBytes` slice when `size > fullLimitBytes && sliceMode === 'head'`
 * - trailing `tailBytes` slice when `size > fullLimitBytes && sliceMode === 'tail'`
 */
export async function readHandleFilePreviewWithMeta(
  source: HandleFileSource,
  relativePath: string,
  options: HandleFilePreviewOptions,
): Promise<HandleFilePreviewWithMetaResult> {
  const fullLimit = Math.max(1, Math.floor(options.fullLimitBytes));
  const maxHead = Math.max(1, Math.floor(options.headBytes));
  const maxTail = Math.max(1, Math.floor(options.tailBytes));

  if (source.kind === 'zip-file') {
    const readZipPreview = async (
      forceRefresh: boolean,
    ): Promise<HandleFilePreviewWithMetaResult> => {
      const { file, entry } = await resolveZipEntryFromHandle(
        source,
        relativePath,
        forceRefresh,
      );
      const totalSize = Math.max(0, entry.uncompressedSize);
      const safeLastModified =
        Number.isFinite(file.lastModified) && file.lastModified >= 0
          ? file.lastModified
          : undefined;

      if (totalSize === 0) {
        return {
          text: '',
          size: 0,
          ...(safeLastModified !== undefined ? { lastModified: safeLastModified } : {}),
          mode: 'full',
          isTruncated: false,
          displayedBytes: 0,
        };
      }

      if (totalSize <= fullLimit) {
        const text = await extractZipEntryText(file, entry, fullLimit);
        return {
          text,
          size: totalSize,
          ...(safeLastModified !== undefined ? { lastModified: safeLastModified } : {}),
          mode: 'full',
          isTruncated: false,
          displayedBytes: totalSize,
        };
      }

      if (options.sliceMode === 'tail') {
        const displayedBytes = Math.min(totalSize, maxTail);
        const text = await extractZipEntryTailText(file, entry, maxTail);
        return {
          text,
          size: totalSize,
          ...(safeLastModified !== undefined ? { lastModified: safeLastModified } : {}),
          mode: 'tail',
          isTruncated: displayedBytes < totalSize,
          displayedBytes,
        };
      }

      const displayedBytes = Math.min(totalSize, maxHead);
      const text = await extractZipEntryHeadText(file, entry, maxHead);
      return {
        text,
        size: totalSize,
        ...(safeLastModified !== undefined ? { lastModified: safeLastModified } : {}),
        mode: 'head',
        isTruncated: displayedBytes < totalSize,
        displayedBytes,
      };
    };

    try {
      return await readZipPreview(false);
    } catch (err) {
      if (!source.cachedFile || isHandlePermissionError(err)) {
        throw err;
      }
      return await readZipPreview(true);
    }
  }

  const fileHandle = await resolveFileHandleByRelativePath(source.handle, relativePath);
  const file = await fileHandle.getFile();
  const safeSize = Number.isFinite(file.size) && file.size >= 0 ? file.size : 0;
  const safeLastModified =
    Number.isFinite(file.lastModified) && file.lastModified >= 0
      ? file.lastModified
      : undefined;

  if (safeSize === 0) {
    return {
      text: '',
      size: 0,
      ...(safeLastModified !== undefined ? { lastModified: safeLastModified } : {}),
      mode: 'full',
      isTruncated: false,
      displayedBytes: 0,
    };
  }

  if (safeSize <= fullLimit) {
    const text = stripLeadingBom(await file.text());
    return {
      text,
      size: safeSize,
      ...(safeLastModified !== undefined ? { lastModified: safeLastModified } : {}),
      mode: 'full',
      isTruncated: false,
      displayedBytes: safeSize,
    };
  }

  if (options.sliceMode === 'tail') {
    const start = Math.max(0, safeSize - maxTail);
    const buf = await file.slice(start, safeSize).arrayBuffer();
    const bytes = new Uint8Array(buf);
    return {
      text: decodeTailUtf8(bytes, start > 0),
      size: safeSize,
      ...(safeLastModified !== undefined ? { lastModified: safeLastModified } : {}),
      mode: 'tail',
      isTruncated: start > 0,
      displayedBytes: bytes.byteLength,
    };
  }

  const end = Math.min(safeSize, maxHead);
  const buf = await file.slice(0, end).arrayBuffer();
  const bytes = new Uint8Array(buf);
  return {
    text: decodeHeadUtf8(bytes, end < safeSize),
    size: safeSize,
    ...(safeLastModified !== undefined ? { lastModified: safeLastModified } : {}),
    mode: 'head',
    isTruncated: end < safeSize,
    displayedBytes: bytes.byteLength,
  };
}
