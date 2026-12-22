/**
 * Execution routines for live folder synchronization:
 * - Engine B `'active-only'` foreground lightweight file stat probing (`ACTIVE_PROBE_CONCURRENCY = 4`,
 *   0-6 active files, zero `scanDirectoryHandle` invocations)
 * - Full directory handle rescan execution with observed-metadata alignment
 * - Mounted local `.zip` file handle fingerprint & Central Directory rescan execution
 *
 * Every async boundary checks `isStopped()` to uphold ADR-065 `DW-05`.
 */
import type {
  FileSystemDirectoryHandleLike,
  FileSystemFileHandleLike,
  FileSystemFileLike,
} from '../../platform/handleTypes';
import {
  HandleStorageError,
  isHandlePermissionError,
  queryHandlePermission,
} from '../handleStorage';
import {
  scanProjectFiles,
  stripZipExtension,
  type DirectoryScanProgress,
  type ScanDirectoryHandleOptions,
  type ScanDirectoryHandleResult,
} from '../projectScanner';
import type {
  ProjectIndex,
  RawProjectFileInput,
  ZipEntryRecord,
  ZipIndexResult,
} from '../types';
import { normalizeArchivePath } from '../zipReader';
import {
  buildRelativeToSourcePathMap,
  collectProjectFileFingerprints,
  diffProjectSnapshots,
  hasSnapshotDiffChanges,
  mergeObserverWavecarChanges,
  toFingerprintMap,
} from './diffEngine';
import {
  ACTIVE_PROBE_CONCURRENCY,
  EMPTY_DIFF,
  type LiveFolderSyncEvent,
  type LiveSyncTrigger,
  type ObservedFileMeta,
  type ProjectSnapshotDiff,
  type ZipFileSignature,
} from './syncTypes';

export type SyncExecutionOutcome =
  | { readonly kind: 'none' }
  | { readonly kind: 'stopped' }
  | { readonly kind: 'permission-lost'; readonly reason: 'not-allowed' | 'revoked' }
  | { readonly kind: 'error'; readonly error: unknown }
  | {
      readonly kind: 'synced';
      readonly event: LiveFolderSyncEvent;
      readonly nextIndex?: ProjectIndex;
      readonly nextZipSignature?: ZipFileSignature;
    };

type DirectFileProbeResult =
  | {
      readonly status: 'ok';
      readonly size: number;
      readonly lastModified?: number;
    }
  | { readonly status: 'not-found' }
  | { readonly status: 'error'; readonly error: unknown };

function isHandleNotFoundError(err: unknown): boolean {
  if (err instanceof HandleStorageError) {
    return err.code === 'ENTRY_NOT_FOUND';
  }
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: unknown }).name === 'NotFoundError';
}

async function probeDirectoryFileStat(
  dirHandle: FileSystemDirectoryHandleLike,
  sourcePath: string,
): Promise<DirectFileProbeResult> {
  const normalized = normalizeArchivePath(sourcePath);
  if (!normalized) {
    return { status: 'not-found' };
  }
  const segments = normalized.split('/');
  let currentDir = dirHandle;
  try {
    for (let i = 0; i < segments.length - 1; i++) {
      currentDir = await currentDir.getDirectoryHandle(segments[i]!);
    }
    const fileHandle = await currentDir.getFileHandle(segments[segments.length - 1]!);
    const file = await fileHandle.getFile();
    const safeSize = Number.isFinite(file.size) && file.size >= 0 ? file.size : 0;
    const safeLastModified =
      Number.isFinite(file.lastModified) && file.lastModified >= 0
        ? file.lastModified
        : undefined;
    return {
      status: 'ok',
      size: safeSize,
      ...(safeLastModified !== undefined ? { lastModified: safeLastModified } : {}),
    };
  } catch (err) {
    if (isHandlePermissionError(err)) {
      throw err;
    }
    if (isHandleNotFoundError(err)) {
      return { status: 'not-found' };
    }
    return { status: 'error', error: err };
  }
}

export interface ActiveOnlyProbeParams {
  readonly dirHandle: FileSystemDirectoryHandleLike;
  readonly trigger: LiveSyncTrigger;
  readonly activePaths: readonly string[];
  readonly currentIndex: ProjectIndex | null;
  readonly observedMetaByPath: Map<string, ObservedFileMeta>;
  readonly syncedAt: () => number;
  readonly isStopped: () => boolean;
}

/**
 * Lightweight Engine B foreground probe for `'directory'` handles:
 * - Never invokes `scanDirectoryHandle`.
 * - Exits immediately with 0 `getFile()` calls when active paths are empty.
 * - Directly resolves and probes only the 0-6 active files with concurrency bounded to 4.
 * - Preserves the existing project tree (`nextIndex = currentIndex`) and emits
 *   `modifiedPaths` / `removedPaths` only when known active files changed or disappeared.
 */
export async function executeActiveOnlyDirectoryProbe(
  params: ActiveOnlyProbeParams,
): Promise<SyncExecutionOutcome> {
  const {
    dirHandle,
    trigger,
    activePaths,
    currentIndex,
    observedMetaByPath,
    syncedAt: getNow,
    isStopped,
  } = params;

  if (activePaths.length === 0) {
    return { kind: 'none' };
  }

  const permission = await queryHandlePermission(dirHandle);
  if (isStopped()) return { kind: 'stopped' };
  if (permission !== 'granted') {
    return { kind: 'permission-lost', reason: 'revoked' };
  }

  const syncedAt = getNow();
  const relToSource = buildRelativeToSourcePathMap(currentIndex);
  const indexFingerprints = toFingerprintMap(currentIndex);

  const modifiedPaths: string[] = [];
  const removedPaths: string[] = [];
  let skippedErrorCount = 0;
  let permissionLost = false;
  let cursor = 0;

  const workerCount = Math.min(ACTIVE_PROBE_CONCURRENCY, activePaths.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < activePaths.length && !permissionLost && !isStopped()) {
        const relativePath = activePaths[cursor++];
        if (!relativePath) continue;
        const sourcePath = relToSource.get(relativePath) ?? relativePath;
        try {
          const probed = await probeDirectoryFileStat(dirHandle, sourcePath);
          if (permissionLost || isStopped()) return;

          if (probed.status === 'not-found') {
            observedMetaByPath.delete(relativePath);
            removedPaths.push(relativePath);
            continue;
          }
          if (probed.status === 'error') {
            skippedErrorCount += 1;
            continue;
          }

          const prevObserved = observedMetaByPath.get(relativePath);
          const prevIndexFp = indexFingerprints.get(relativePath);
          const knownBaseline = prevObserved
            ? prevObserved
            : prevIndexFp && prevIndexFp.sizeKnown !== false
              ? {
                  size: prevIndexFp.size,
                  ...(prevIndexFp.lastModified !== undefined
                    ? { lastModified: prevIndexFp.lastModified }
                    : {}),
                }
              : null;

          // Always update baseline stat with the freshly observed metadata
          observedMetaByPath.set(relativePath, {
            size: probed.size,
            ...(probed.lastModified !== undefined
              ? { lastModified: probed.lastModified }
              : {}),
          });

          if (!knownBaseline) {
            // Silent baseline hydration for previously unprobed (`sizeKnown === false`) entries
            continue;
          }

          const sizeChanged = knownBaseline.size !== probed.size;
          const mtimeChanged =
            knownBaseline.lastModified !== undefined &&
            probed.lastModified !== undefined &&
            knownBaseline.lastModified !== probed.lastModified;

          if (sizeChanged || mtimeChanged) {
            modifiedPaths.push(relativePath);
          }
        } catch (err) {
          if (isHandlePermissionError(err)) {
            permissionLost = true;
            return;
          }
          skippedErrorCount += 1;
        }
      }
    }),
  );

  if (permissionLost) {
    return { kind: 'permission-lost', reason: 'not-allowed' };
  }
  if (isStopped()) return { kind: 'stopped' };

  modifiedPaths.sort();
  removedPaths.sort();

  if (modifiedPaths.length === 0 && removedPaths.length === 0) {
    return { kind: 'none' };
  }
  if (!currentIndex) {
    return { kind: 'none' };
  }

  const diff: ProjectSnapshotDiff = {
    addedPaths: [],
    removedPaths,
    modifiedPaths,
    hasTreeStructuralChange: false,
  };
  const event: LiveFolderSyncEvent = {
    trigger,
    scope: 'active-only',
    nextIndex: currentIndex,
    diff,
    hasChanges: true,
    syncedAt,
    skippedErrorCount,
  };
  return { kind: 'synced', event };
}

export interface FullDirectorySyncParams {
  readonly dirHandle: FileSystemDirectoryHandleLike;
  readonly trigger: LiveSyncTrigger;
  readonly projectName: string;
  readonly projectId?: string;
  readonly syncedAt: number;
  readonly currentIndex: ProjectIndex | null;
  readonly probePaths: ReadonlySet<string>;
  readonly observerChangedPaths?: ReadonlySet<string>;
  readonly observedMetaByPath: Map<string, ObservedFileMeta>;
  readonly scanDirectoryFn: (
    dirHandle: FileSystemDirectoryHandleLike,
    options?: ScanDirectoryHandleOptions,
  ) => Promise<ScanDirectoryHandleResult>;
  readonly onScanProgress?: (progress: DirectoryScanProgress) => void;
  readonly isStopped: () => boolean;
}

/**
 * Perform a full directory handle rescan, aligning observed metadata and computing
 * the snapshot diff against the prior index baseline.
 */
export async function executeFullDirectorySync(
  params: FullDirectorySyncParams,
): Promise<SyncExecutionOutcome> {
  const {
    dirHandle,
    trigger,
    projectName,
    projectId,
    syncedAt,
    currentIndex,
    probePaths,
    observerChangedPaths,
    observedMetaByPath,
    scanDirectoryFn,
    onScanProgress,
    isStopped,
  } = params;

  try {
    const scanned = await scanDirectoryFn(dirHandle, {
      projectName: projectName || dirHandle.name,
      projectId: currentIndex?.id ?? projectId,
      importedAt: currentIndex?.importedAt ?? syncedAt,
      ...(probePaths.size > 0 ? { probePaths } : {}),
      ...(onScanProgress ? { onProgress: onScanProgress } : {}),
    });
    if (isStopped()) return { kind: 'stopped' };

    const prevFingerprints = collectProjectFileFingerprints(currentIndex).map((fp) => {
      const observed = observedMetaByPath.get(fp.relativePath);
      if (!observed) return fp;
      return {
        relativePath: fp.relativePath,
        size: observed.size,
        sizeKnown: true,
        ...(observed.lastModified !== undefined
          ? { lastModified: observed.lastModified }
          : {}),
      };
    });
    const nextFingerprints = collectProjectFileFingerprints(scanned.index);
    const baseDiff = diffProjectSnapshots(prevFingerprints, nextFingerprints);
    const diff = mergeObserverWavecarChanges(
      baseDiff,
      observerChangedPaths,
      scanned.index,
    );
    const hasChanges = hasSnapshotDiffChanges(diff);

    // Keep observed metadata cache aligned with the latest scan
    const nextPathSet = new Set<string>();
    for (const fp of nextFingerprints) {
      nextPathSet.add(fp.relativePath);
      if (fp.sizeKnown !== false) {
        observedMetaByPath.set(fp.relativePath, {
          size: fp.size,
          ...(fp.lastModified !== undefined ? { lastModified: fp.lastModified } : {}),
        });
      }
    }
    for (const key of Array.from(observedMetaByPath.keys())) {
      if (!nextPathSet.has(key)) {
        observedMetaByPath.delete(key);
      }
    }

    const event: LiveFolderSyncEvent = {
      trigger,
      scope: 'full',
      nextIndex: scanned.index,
      diff,
      hasChanges,
      syncedAt,
      skippedErrorCount: scanned.skippedErrorCount,
    };
    return { kind: 'synced', event, nextIndex: scanned.index };
  } catch (err) {
    if (isStopped()) return { kind: 'stopped' };
    if (isHandlePermissionError(err)) {
      return { kind: 'permission-lost', reason: 'not-allowed' };
    }
    return { kind: 'error', error: err };
  }
}

export interface ZipHandleSyncParams {
  readonly fileHandle: FileSystemFileHandleLike;
  readonly trigger: LiveSyncTrigger;
  readonly force: boolean;
  readonly projectName: string;
  readonly projectId?: string;
  readonly syncedAt: number;
  readonly currentIndex: ProjectIndex | null;
  readonly lastZipSignature: ZipFileSignature | null;
  readonly readZipFn: (file: FileSystemFileLike) => Promise<ZipIndexResult>;
  readonly isStopped: () => boolean;
}

/**
 * Perform a mounted local `.zip` file handle sync, re-reading the Central Directory
 * only when `(size, lastModified)` changed or `force` is set.
 */
export async function executeZipHandleSync(
  params: ZipHandleSyncParams,
): Promise<SyncExecutionOutcome> {
  const {
    fileHandle,
    trigger,
    force,
    projectName,
    projectId,
    syncedAt,
    currentIndex,
    lastZipSignature,
    readZipFn,
    isStopped,
  } = params;

  try {
    const file = await fileHandle.getFile();
    if (isStopped()) return { kind: 'stopped' };

    const nextSig: ZipFileSignature = {
      size: file.size,
      lastModified: file.lastModified,
    };
    const signatureUnchanged =
      !force &&
      currentIndex !== null &&
      lastZipSignature !== null &&
      lastZipSignature.size === nextSig.size &&
      lastZipSignature.lastModified === nextSig.lastModified;

    if (signatureUnchanged) {
      const unchangedEvent: LiveFolderSyncEvent = {
        trigger,
        scope: 'full',
        nextIndex: currentIndex,
        diff: EMPTY_DIFF,
        hasChanges: false,
        syncedAt,
        skippedErrorCount: 0,
        zipFile: file,
      };
      return { kind: 'synced', event: unchangedEvent };
    }

    const zipIndex = await readZipFn(file);
    if (isStopped()) return { kind: 'stopped' };

    const entryBySourcePath = new Map<string, ZipEntryRecord>();
    const rawInputs: RawProjectFileInput[] = [];
    for (const entry of zipIndex.entries) {
      entryBySourcePath.set(entry.path, entry);
      rawInputs.push({
        path: entry.path,
        size: entry.uncompressedSize,
        lastModified: nextSig.lastModified,
      });
    }

    const nextIndex = scanProjectFiles(rawInputs, {
      projectName: projectName || stripZipExtension(file.name),
      sourceType: 'zip',
      projectId: currentIndex?.id ?? projectId,
      importedAt: currentIndex?.importedAt ?? syncedAt,
    });

    const diff = diffProjectSnapshots(currentIndex, nextIndex);
    const hasChanges = hasSnapshotDiffChanges(diff);

    const event: LiveFolderSyncEvent = {
      trigger,
      scope: 'full',
      nextIndex,
      diff,
      hasChanges,
      syncedAt,
      skippedErrorCount: zipIndex.skippedUnsafePathCount,
      zipFile: file,
      zipEntriesByPath: entryBySourcePath,
    };
    return { kind: 'synced', event, nextIndex, nextZipSignature: nextSig };
  } catch (err) {
    if (isStopped()) return { kind: 'stopped' };
    if (isHandlePermissionError(err)) {
      return { kind: 'permission-lost', reason: 'not-allowed' };
    }
    return { kind: 'error', error: err };
  }
}
