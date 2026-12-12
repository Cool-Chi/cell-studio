/**
 * Shared constants, default clock, empty diff sentinel, and TypeScript contracts
 * for the CellStudio live folder synchronization subsystem.
 */
import type {
  FileSystemDirectoryHandleLike,
  FileSystemFileHandleLike,
  FileSystemFileLike,
} from '../../platform/handleTypes';
import type {
  FileSystemObserverHostLike,
  FocusEventTargetLike,
  VisibilityEventTargetLike,
} from '../../platform/webTypes';
import type {
  DirectoryScanProgress,
  ScanDirectoryHandleOptions,
  ScanDirectoryHandleResult,
} from '../projectScanner';
import type {
  ProjectIndex,
  ZipEntryRecord,
  ZipIndexResult,
} from '../types';

export const DEFAULT_OBSERVER_DEBOUNCE_MS = 400;
export const DEFAULT_FOREGROUND_THROTTLE_MS = 3000;
export const ACTIVE_PROBE_CONCURRENCY = 4;

export type LiveSyncEngineMode = 'observer' | 'foreground' | 'manual' | 'inactive';

export type LiveSyncScope = 'full' | 'active-only';

export type LiveSyncTrigger =
  | 'observer'
  | 'observer-recovery'
  | 'foreground'
  | 'manual';

export type StaleActiveResourceTarget = 'structure' | 'electronic';

export interface ObservedFileMeta {
  readonly size: number;
  readonly lastModified?: number;
}

export interface ProjectFileFingerprint {
  readonly relativePath: string;
  readonly size: number;
  /** `false` when size/mtime were skipped during a fast zero-`getFile()` scan. */
  readonly sizeKnown?: boolean;
  readonly lastModified?: number;
}

export type ProjectSnapshotInput = readonly ProjectFileFingerprint[] | ProjectIndex;

export interface ProjectSnapshotDiff {
  readonly addedPaths: readonly string[];
  readonly removedPaths: readonly string[];
  readonly modifiedPaths: readonly string[];
  readonly hasTreeStructuralChange: boolean;
}

export interface StaleActiveResource {
  readonly target: StaleActiveResourceTarget;
  readonly label: string;
  readonly paths: readonly string[];
  readonly isRemoved: boolean;
}

export interface ActiveResourceWatchContext {
  readonly activeView?: StaleActiveResourceTarget;
  readonly structureFilePath?: string | null;
  readonly structureLabel?: string | null;
  readonly electronicSourcePaths?: readonly string[];
  readonly electronicLabel?: string | null;
}

export interface WatcherClockLike {
  now(): number;
  setTimeout(callback: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimeout(handle: ReturnType<typeof setTimeout>): void;
}

export type LiveFolderSource =
  | {
      readonly kind: 'directory';
      readonly handle: FileSystemDirectoryHandleLike;
    }
  | {
      readonly kind: 'zip-file';
      readonly handle: FileSystemFileHandleLike;
    };

export interface ZipFileSignature {
  readonly size: number;
  readonly lastModified: number;
}

export interface LiveFolderSyncEvent {
  readonly trigger: LiveSyncTrigger;
  readonly scope: LiveSyncScope;
  readonly nextIndex: ProjectIndex;
  readonly diff: ProjectSnapshotDiff;
  readonly hasChanges: boolean;
  readonly syncedAt: number;
  readonly skippedErrorCount: number;
  readonly zipFile?: FileSystemFileLike;
  readonly zipEntriesByPath?: ReadonlyMap<string, ZipEntryRecord>;
}

export interface ProjectFolderWatcherOptions {
  readonly source: LiveFolderSource;
  readonly projectName: string;
  readonly projectId?: string;
  readonly initialIndex: ProjectIndex | null;
  readonly initialZipSignature?: ZipFileSignature | null;
  readonly debounceMs?: number;
  readonly foregroundThrottleMs?: number;
  readonly observerHost?: FileSystemObserverHostLike | null;
  readonly windowTarget?: FocusEventTargetLike | null;
  readonly documentTarget?: VisibilityEventTargetLike | null;
  readonly clock?: WatcherClockLike;
  readonly scanDirectory?: (
    dirHandle: FileSystemDirectoryHandleLike,
    options?: ScanDirectoryHandleOptions,
  ) => Promise<ScanDirectoryHandleResult>;
  readonly readZip?: (file: FileSystemFileLike) => Promise<ZipIndexResult>;
  /**
   * Dynamic provider returning currently active project-relative (or source) file paths
   * (typically 0-6 files) used by Engine B `'active-only'` foreground probing and `'full'`
   * directory rescans.
   */
  readonly getActivePaths?: () => Iterable<string> | null | undefined;
  /**
   * Backwards-compatible alias for `getActivePaths`.
   */
  readonly getProbePaths?: () => Iterable<string> | null | undefined;
  readonly onSync: (event: LiveFolderSyncEvent) => void;
  readonly onEngineModeChange?: (mode: LiveSyncEngineMode) => void;
  readonly onPermissionLost?: (reason: 'not-allowed' | 'revoked') => void;
  readonly onScanProgress?: (progress: DirectoryScanProgress) => void;
  readonly onError?: (error: unknown) => void;
}

export const DEFAULT_CLOCK: WatcherClockLike = {
  now: () => Date.now(),
  setTimeout: (cb, ms) => setTimeout(cb, ms),
  clearTimeout: (handle) => clearTimeout(handle),
};

export const EMPTY_DIFF: ProjectSnapshotDiff = {
  addedPaths: [],
  removedPaths: [],
  modifiedPaths: [],
  hasTreeStructuralChange: false,
};
