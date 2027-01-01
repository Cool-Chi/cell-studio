/**
 * Layer 1 headless read-only project file preview reader.
 *
 * Design invariants:
 * - Strictly ZERO React / DOM / Three.js imports (verified by automated guards).
 * - Strictly ZERO writes to IndexedDB or in-memory text cache (pure read-only).
 * - Tiered reading strategy:
 *   - `<= 2 MB`: full UTF-8 text
 *   - `> 2 MB`: leading `128 KB` (`head`) or trailing `256 KB` (`tail`) slice
 *   - `OUTCAR` / `OSZICAR` (or `preferredPreviewMode === 'tail'`): defaults to `tail`
 * - Protects against rapid file/mode switching races via `AbortSignal` + internal
 *   monotonic generation sequence guard.
 * - Returns structured `'permission-required'` when a persisted native handle is in
 *   `'prompt'` state and the file is absent from read-only caches.
 */
import {
  extractZipEntryHeadText,
  extractZipEntryTailText,
  extractZipEntryText,
  isHandlePermissionError,
  loadCachedProjectFile,
  readHandleFilePreviewWithMeta,
  type ProjectFileEntry,
} from '../../project';
import { stripUtf8Bom } from './projectWorkspaceHelpers';
import type {
  ProjectFilePreviewErrorCode,
  ProjectFilePreviewMode,
  ProjectFilePreviewRequestMode,
  ProjectFilePreviewResult,
  ProjectFilePreviewSourceKind,
  ProjectLiveSyncController,
  ProjectWorkspaceRuntimeContext,
  ReadProjectFilePreviewOptions,
} from './projectWorkspaceTypes';

export type {
  ProjectFilePreviewErrorCode,
  ProjectFilePreviewMode,
  ProjectFilePreviewRequestMode,
  ProjectFilePreviewResult,
  ProjectFilePreviewSourceKind,
  ReadProjectFilePreviewOptions,
};

export const FILE_VIEWER_FULL_LIMIT_BYTES = 2 * 1024 * 1024;
export const FILE_VIEWER_HEAD_BYTES = 128 * 1024;
export const FILE_VIEWER_TAIL_BYTES = 256 * 1024;

export interface ProjectFileReaderController {
  readonly readProjectFilePreview: (
    fileEntry: ProjectFileEntry,
    options?: ReadProjectFilePreviewOptions,
  ) => Promise<ProjectFilePreviewResult>;
}

const TAIL_DEFAULT_BASENAMES = new Set(['OUTCAR', 'OSZICAR']);
const utf8Encoder = new TextEncoder();

/**
 * Determine the default slice mode (`'head'` or `'tail'`) for large files (> 2 MB).
 * `OUTCAR`, `OSZICAR` (including suffixed variants like `OUTCAR.old`), and entries
 * marked `preferredPreviewMode === 'tail'` default to `'tail'`.
 */
export function resolveDefaultPreviewMode(
  fileEntry: Pick<ProjectFileEntry, 'name' | 'preferredPreviewMode'>,
): 'head' | 'tail' {
  if (fileEntry.preferredPreviewMode === 'tail') {
    return 'tail';
  }
  const upper = fileEntry.name.trim().toUpperCase();
  if (
    TAIL_DEFAULT_BASENAMES.has(upper) ||
    upper.startsWith('OUTCAR.') ||
    upper.startsWith('OUTCAR_') ||
    upper.startsWith('OSZICAR.') ||
    upper.startsWith('OSZICAR_')
  ) {
    return 'tail';
  }
  return 'head';
}

/**
 * Decode leading bytes of a sliced UTF-8 buffer, dropping any trailing incomplete
 * multi-byte UTF-8 sequence when the slice truncated mid-character.
 */
export function decodeUtf8HeadBytes(
  bytes: Uint8Array,
  mayBeTruncated: boolean,
): string {
  let endOffset = bytes.length;
  if (mayBeTruncated && endOffset > 0) {
    let leadIndex = endOffset - 1;
    let continuationCount = 0;
    while (
      leadIndex >= 0 &&
      (bytes[leadIndex]! & 0xc0) === 0x80 &&
      continuationCount < 3
    ) {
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
  const view = endOffset < bytes.length ? bytes.subarray(0, endOffset) : bytes;
  return stripUtf8Bom(new TextDecoder('utf-8', { fatal: false }).decode(view));
}

/**
 * Decode trailing bytes of a sliced UTF-8 buffer, skipping any leading UTF-8
 * continuation bytes (`10xxxxxx`) produced by a mid-character byte cut.
 */
export function decodeUtf8TailBytes(
  bytes: Uint8Array,
  mayBeTruncated: boolean,
): string {
  let startOffset = 0;
  if (mayBeTruncated) {
    while (
      startOffset < bytes.length &&
      (bytes[startOffset]! & 0xc0) === 0x80
    ) {
      startOffset += 1;
    }
  }
  const view = startOffset > 0 ? bytes.subarray(startOffset) : bytes;
  return stripUtf8Bom(new TextDecoder('utf-8', { fatal: false }).decode(view));
}

/**
 * Trim partial lines at slice boundaries for cleaner display:
 * - `tail` truncated slice: drops leading partial line up to the first `\n`.
 * - `head` truncated slice: drops trailing partial line after the last `\n`.
 * Preserves content untouched if the slice contains no internal newline boundary.
 */
export function trimPreviewSliceLines(
  text: string,
  mode: ProjectFilePreviewMode,
  isTruncated: boolean,
): {
  readonly text: string;
  readonly trimmedStartLine: boolean;
  readonly trimmedEndLine: boolean;
} {
  if (!isTruncated || mode === 'full' || text.length === 0) {
    return {
      text,
      trimmedStartLine: false,
      trimmedEndLine: false,
    };
  }

  if (mode === 'tail') {
    const firstNewline = text.indexOf('\n');
    if (firstNewline >= 0 && firstNewline < text.length - 1) {
      return {
        text: text.slice(firstNewline + 1),
        trimmedStartLine: true,
        trimmedEndLine: false,
      };
    }
    return { text, trimmedStartLine: false, trimmedEndLine: false };
  }

  // mode === 'head'
  if (text.endsWith('\n')) {
    return { text, trimmedStartLine: false, trimmedEndLine: false };
  }
  const lastNewline = text.lastIndexOf('\n');
  if (lastNewline > 0) {
    return {
      text: text.slice(0, lastNewline + 1),
      trimmedStartLine: false,
      trimmedEndLine: true,
    };
  }
  return { text, trimmedStartLine: false, trimmedEndLine: false };
}

function sliceCachedTextPreview(
  rawText: string,
  sliceMode: 'head' | 'tail',
  fullLimitBytes: number,
  headBytes: number,
  tailBytes: number,
): {
  readonly text: string;
  readonly totalBytes: number;
  readonly mode: ProjectFilePreviewMode;
  readonly isTruncated: boolean;
  readonly displayedBytes: number;
} {
  const bytes = utf8Encoder.encode(rawText);
  const totalBytes = bytes.byteLength;

  if (totalBytes <= fullLimitBytes) {
    return {
      text: stripUtf8Bom(rawText),
      totalBytes,
      mode: 'full',
      isTruncated: false,
      displayedBytes: totalBytes,
    };
  }

  if (sliceMode === 'tail') {
    const start = Math.max(0, totalBytes - tailBytes);
    const sub = bytes.subarray(start, totalBytes);
    return {
      text: decodeUtf8TailBytes(sub, start > 0),
      totalBytes,
      mode: 'tail',
      isTruncated: start > 0,
      displayedBytes: sub.byteLength,
    };
  }

  const end = Math.min(totalBytes, headBytes);
  const sub = bytes.subarray(0, end);
  return {
    text: decodeUtf8HeadBytes(sub, end < totalBytes),
    totalBytes,
    mode: 'head',
    isTruncated: end < totalBytes,
    displayedBytes: sub.byteLength,
  };
}

function buildOkResult(params: {
  readonly rawText: string;
  readonly totalBytes: number;
  readonly sizeKnown: boolean;
  readonly lastModified?: number;
  readonly mode: ProjectFilePreviewMode;
  readonly isTruncated: boolean;
  readonly displayedBytes: number;
  readonly sourceKind: ProjectFilePreviewSourceKind;
}): ProjectFilePreviewResult {
  const trimmed = trimPreviewSliceLines(
    params.rawText,
    params.mode,
    params.isTruncated,
  );
  return {
    status: 'ok',
    text: trimmed.text,
    totalBytes: params.totalBytes,
    sizeKnown: params.sizeKnown,
    ...(params.lastModified !== undefined
      ? { lastModified: params.lastModified }
      : {}),
    mode: params.mode,
    isTruncated: params.isTruncated,
    displayedBytes: params.displayedBytes,
    trimmedStartLine: trimmed.trimmedStartLine,
    trimmedEndLine: trimmed.trimmedEndLine,
    sourceKind: params.sourceKind,
  };
}

/**
 * Pure TypeScript read-only file preview reader controller bound to the
 * `useProjectWorkspace` ref-only runtime context.
 */
export function createProjectFileReaderController(
  ctx: Pick<ProjectWorkspaceRuntimeContext, 'refs'>,
  liveSync: Pick<ProjectLiveSyncController, 'handlePermissionDowngradeToPrompt'>,
): ProjectFileReaderController {
  const { refs } = ctx;
  let readSeq = 0;

  const getScopedStorageOptions = () => {
    const activeId =
      refs.activeProjectIdRef.current ?? refs.projectIndexRef.current?.id;
    return activeId
      ? { ...refs.storageOptionsRef.current, projectId: activeId }
      : refs.storageOptionsRef.current;
  };

  const readProjectFilePreview = async (
    fileEntry: ProjectFileEntry,
    options?: ReadProjectFilePreviewOptions,
  ): Promise<ProjectFilePreviewResult> => {
    const signal = options?.signal;
    if (signal?.aborted) {
      return { status: 'aborted' };
    }

    const seq = ++readSeq;
    const isCancelled = (): boolean =>
      Boolean(signal?.aborted) || seq !== readSeq || !refs.isMountedRef.current;

    const index = refs.projectIndexRef.current;
    if (!index) {
      return {
        status: 'error',
        code: 'no-project',
        message: refs.tRef.current('runtime.projectNoActive'),
      };
    }

    const fullLimitBytes = Math.max(
      1,
      Math.floor(options?.fullLimitBytes ?? FILE_VIEWER_FULL_LIMIT_BYTES),
    );
    const headBytes = Math.max(
      1,
      Math.floor(options?.headBytes ?? FILE_VIEWER_HEAD_BYTES),
    );
    const tailBytes = Math.max(
      1,
      Math.floor(options?.tailBytes ?? FILE_VIEWER_TAIL_BYTES),
    );
    const requestedMode = options?.mode ?? 'auto';
    const sliceMode: 'head' | 'tail' =
      requestedMode === 'auto'
        ? resolveDefaultPreviewMode(fileEntry)
        : requestedMode;

    let permissionDowngraded = false;

    // 1. Live mounted native File System Access handle (single-IPC size probe + slice, ZERO IDB writes)
    const handleSource = refs.activeHandleSourceRef.current;
    if (handleSource) {
      try {
        const preview = await refs.handleReadLimiterRef.current.run(() =>
          readHandleFilePreviewWithMeta(handleSource, fileEntry.sourcePath, {
            fullLimitBytes,
            headBytes,
            tailBytes,
            sliceMode,
          }),
        );
        if (isCancelled()) return { status: 'aborted' };

        refs.watcherRef.current?.recordKnownFileStat(
          fileEntry.relativePath,
          preview.size,
          preview.lastModified,
        );
        return buildOkResult({
          rawText: preview.text,
          totalBytes: preview.size,
          sizeKnown: true,
          lastModified: preview.lastModified ?? fileEntry.lastModified,
          mode: preview.mode,
          isTruncated: preview.isTruncated,
          displayedBytes: preview.displayedBytes,
          sourceKind: 'handle',
        });
      } catch (err) {
        if (isCancelled()) return { status: 'aborted' };
        if (isHandlePermissionError(err)) {
          permissionDowngraded = true;
          liveSync.handlePermissionDowngradeToPrompt();
        } else {
          return {
            status: 'error',
            code: 'read-failed',
            message:
              err instanceof Error
                ? err.message
                : refs.tRef.current('runtime.fileViewerReadFailed', {
                    name: fileEntry.name,
                  }),
          };
        }
      }
    }

    if (isCancelled()) return { status: 'aborted' };

    // 2. Read-only in-memory session text cache lookup (never writes back)
    const fromMemory = refs.memoryTextCacheRef.current.get(fileEntry.relativePath);
    if (fromMemory !== undefined) {
      const sliced = sliceCachedTextPreview(
        fromMemory,
        sliceMode,
        fullLimitBytes,
        headBytes,
        tailBytes,
      );
      return buildOkResult({
        rawText: sliced.text,
        totalBytes: sliced.totalBytes,
        sizeKnown: true,
        lastModified: fileEntry.lastModified,
        mode: sliced.mode,
        isTruncated: sliced.isTruncated,
        displayedBytes: sliced.displayedBytes,
        sourceKind: 'memory',
      });
    }

    // 3. Current session folder File object (slices directly without loading whole file into RAM)
    const sessionFolderFile = refs.folderFilesBySourcePathRef.current.get(
      fileEntry.sourcePath,
    );
    if (sessionFolderFile) {
      try {
        const safeSize =
          Number.isFinite(sessionFolderFile.size) && sessionFolderFile.size >= 0
            ? sessionFolderFile.size
            : 0;
        const safeLastModified =
          Number.isFinite(sessionFolderFile.lastModified) &&
          sessionFolderFile.lastModified >= 0
            ? sessionFolderFile.lastModified
            : fileEntry.lastModified;

        if (safeSize === 0) {
          return buildOkResult({
            rawText: '',
            totalBytes: 0,
            sizeKnown: true,
            lastModified: safeLastModified,
            mode: 'full',
            isTruncated: false,
            displayedBytes: 0,
            sourceKind: 'session-folder',
          });
        }

        if (safeSize <= fullLimitBytes) {
          const text = stripUtf8Bom(await sessionFolderFile.text());
          if (isCancelled()) return { status: 'aborted' };
          return buildOkResult({
            rawText: text,
            totalBytes: safeSize,
            sizeKnown: true,
            lastModified: safeLastModified,
            mode: 'full',
            isTruncated: false,
            displayedBytes: safeSize,
            sourceKind: 'session-folder',
          });
        }

        if (sliceMode === 'tail') {
          const start = Math.max(0, safeSize - tailBytes);
          const buf = await sessionFolderFile.slice(start, safeSize).arrayBuffer();
          if (isCancelled()) return { status: 'aborted' };
          const bytes = new Uint8Array(buf);
          return buildOkResult({
            rawText: decodeUtf8TailBytes(bytes, start > 0),
            totalBytes: safeSize,
            sizeKnown: true,
            lastModified: safeLastModified,
            mode: 'tail',
            isTruncated: start > 0,
            displayedBytes: bytes.byteLength,
            sourceKind: 'session-folder',
          });
        }

        const end = Math.min(safeSize, headBytes);
        const buf = await sessionFolderFile.slice(0, end).arrayBuffer();
        if (isCancelled()) return { status: 'aborted' };
        const bytes = new Uint8Array(buf);
        return buildOkResult({
          rawText: decodeUtf8HeadBytes(bytes, end < safeSize),
          totalBytes: safeSize,
          sizeKnown: true,
          lastModified: safeLastModified,
          mode: 'head',
          isTruncated: end < safeSize,
          displayedBytes: bytes.byteLength,
          sourceKind: 'session-folder',
        });
      } catch (err) {
        if (isCancelled()) return { status: 'aborted' };
        return {
          status: 'error',
          code: 'read-failed',
          message:
            err instanceof Error
              ? err.message
              : refs.tRef.current('runtime.fileViewerReadFailed', {
                  name: fileEntry.name,
                }),
        };
      }
    }

    // 4. Current session ZIP archive Blob (lazy full / head / tail extraction)
    const zipSession = refs.activeZipSessionRef.current;
    const zipEntry = zipSession?.entryBySourcePath.get(fileEntry.sourcePath);
    if (zipSession && zipEntry) {
      try {
        const totalSize = Math.max(0, zipEntry.uncompressedSize);
        const safeLastModified =
          Number.isFinite(zipSession.file.lastModified) &&
          zipSession.file.lastModified >= 0
            ? zipSession.file.lastModified
            : fileEntry.lastModified;

        if (totalSize === 0) {
          return buildOkResult({
            rawText: '',
            totalBytes: 0,
            sizeKnown: true,
            lastModified: safeLastModified,
            mode: 'full',
            isTruncated: false,
            displayedBytes: 0,
            sourceKind: 'session-zip',
          });
        }

        if (totalSize <= fullLimitBytes) {
          const text = await extractZipEntryText(
            zipSession.file,
            zipEntry,
            fullLimitBytes,
          );
          if (isCancelled()) return { status: 'aborted' };
          return buildOkResult({
            rawText: text,
            totalBytes: totalSize,
            sizeKnown: true,
            lastModified: safeLastModified,
            mode: 'full',
            isTruncated: false,
            displayedBytes: totalSize,
            sourceKind: 'session-zip',
          });
        }

        if (sliceMode === 'tail') {
          const text = await extractZipEntryTailText(
            zipSession.file,
            zipEntry,
            tailBytes,
          );
          if (isCancelled()) return { status: 'aborted' };
          const displayedBytes = Math.min(totalSize, tailBytes);
          return buildOkResult({
            rawText: text,
            totalBytes: totalSize,
            sizeKnown: true,
            lastModified: safeLastModified,
            mode: 'tail',
            isTruncated: displayedBytes < totalSize,
            displayedBytes,
            sourceKind: 'session-zip',
          });
        }

        const text = await extractZipEntryHeadText(
          zipSession.file,
          zipEntry,
          headBytes,
        );
        if (isCancelled()) return { status: 'aborted' };
        const displayedBytes = Math.min(totalSize, headBytes);
        return buildOkResult({
          rawText: text,
          totalBytes: totalSize,
          sizeKnown: true,
          lastModified: safeLastModified,
          mode: 'head',
          isTruncated: displayedBytes < totalSize,
          displayedBytes,
          sourceKind: 'session-zip',
        });
      } catch (err) {
        if (isCancelled()) return { status: 'aborted' };
        return {
          status: 'error',
          code: 'read-failed',
          message:
            err instanceof Error
              ? err.message
              : refs.tRef.current('runtime.fileViewerReadFailed', {
                  name: fileEntry.name,
                }),
        };
      }
    }

    // 5. Read-only IndexedDB persistent file cache lookup (STRICTLY zero writes; skipped for ephemeral sessions)
    const fromDb = refs.isEphemeralProjectRef?.current
      ? null
      : await loadCachedProjectFile(
          fileEntry.relativePath,
          getScopedStorageOptions(),
        );
    if (isCancelled()) return { status: 'aborted' };

    if (fromDb !== null) {
      const sliced = sliceCachedTextPreview(
        fromDb,
        sliceMode,
        fullLimitBytes,
        headBytes,
        tailBytes,
      );
      return buildOkResult({
        rawText: sliced.text,
        totalBytes: sliced.totalBytes,
        sizeKnown: true,
        lastModified: fileEntry.lastModified,
        mode: sliced.mode,
        isTruncated: sliced.isTruncated,
        displayedBytes: sliced.displayedBytes,
        sourceKind: 'idb-cache',
      });
    }

    // 6. Persisted handle awaiting user re-authorization (`'prompt'`)
    if (
      permissionDowngraded ||
      refs.handlePermissionRef.current === 'prompt' ||
      (refs.persistedHandleRecordRef.current !== null &&
        refs.activeHandleSourceRef.current === null &&
        refs.handlePermissionRef.current !== 'denied')
    ) {
      return {
        status: 'permission-required',
        message: refs.tRef.current('runtime.fileViewerPermissionRequired', {
          name: fileEntry.name,
        }),
      };
    }

    return {
      status: 'error',
      code: 'uncached',
      message: refs.tRef.current('runtime.fileViewerUncached', {
        path: fileEntry.relativePath,
      }),
    };
  };

  return {
    readProjectFilePreview,
  };
}
