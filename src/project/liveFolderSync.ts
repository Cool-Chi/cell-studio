/**
 * Lightweight aggregation facade for CellStudio dual-engine live folder
 * synchronization, pure snapshot diffing, and non-disruptive active-resource
 * staleness detection.
 *
 * Delegates types/constants, pure headless diffing, foreground `'active-only'` /
 * full rescan executors, and the `ProjectFolderWatcher` state machine to dedicated
 * single-responsibility submodules under `./sync/`.
 */
export type {
  FileSystemChangeRecordLike,
  FileSystemChangeType,
  FileSystemObserverCallbackLike,
  FileSystemObserverConstructorLike,
  FileSystemObserverHostLike,
  FileSystemObserverInstanceLike,
  FocusEventTargetLike,
  VisibilityEventTargetLike,
} from '../platform/webTypes';

export {
  DEFAULT_FOREGROUND_THROTTLE_MS,
  DEFAULT_OBSERVER_DEBOUNCE_MS,
  type ActiveResourceWatchContext,
  type LiveFolderSource,
  type LiveFolderSyncEvent,
  type LiveSyncEngineMode,
  type LiveSyncScope,
  type LiveSyncTrigger,
  type ProjectFileFingerprint,
  type ProjectFolderWatcherOptions,
  type ProjectSnapshotDiff,
  type ProjectSnapshotInput,
  type StaleActiveResource,
  type StaleActiveResourceTarget,
  type WatcherClockLike,
  type ZipFileSignature,
} from './sync/syncTypes';

export {
  detectStaleActiveResource,
  diffProjectSnapshots,
  isIgnoredObserverRecord,
} from './sync/diffEngine';

export { ProjectFolderWatcher } from './sync/folderWatcher';
