/**
 * Dual-engine live folder synchronization controller, pure snapshot differ, and
 * non-disruptive active-resource staleness detector for CellStudio M10.5.
 *
 * - Engine A (`FileSystemObserver`, Desktop Chromium 133+): recursive directory watch,
 *   path-segment blacklist filtering (`WAVECAR`, `CHGCAR`, `.git`, etc.), `400ms` debounce
 *   coalescing, and automatic recovery rescan + fallback to Engine B on `errored`/`unknown`.
 * - Engine B (Cross-platform foreground fallback, Chrome Android & others): `window.focus`
 *   and `document.visibilitychange` listeners throttled to `3000ms` minimum interval,
 *   performing content-free metadata rescans.
 * - Universal manual `syncNow()` supporting both directory handles and mounted local `.zip`
 *   handles (re-reading Central Directory only when `size`/`lastModified` changes).
 * - Permission-loss guard: pauses watching and signals downgrade to `'prompt'` without
 *   clearing the existing project tree.
 *
 * Architecture invariant: zero React, Three.js, DOM globals, Node.js, or WASM dependencies.
 */
import {
  HandleStorageError,
  queryHandlePermission,
  type FileSystemDirectoryHandleLike,
  type FileSystemFileHandleLike,
  type FileSystemFileLike,
} from './handleStorage';
import {
  collectCalculationNodes,
  isBlacklistedDirSegment,
  isIgnoredLargeVaspFile,
  isIgnoredNoiseFile,
  scanDirectoryHandle,
  scanProjectFiles,
  type DirectoryScanProgress,
  type ScanDirectoryHandleOptions,
  type ScanDirectoryHandleResult,
} from './projectScanner';
import type {
  ProjectIndex,
  RawProjectFileInput,
  ZipEntryRecord,
  ZipIndexResult,
} from './types';
import { normalizeArchivePath, readZipIndex } from './zipReader';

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

export type FileSystemChangeType =
  | 'appeared'
  | 'disappeared'
  | 'errored'
  | 'modified'
  | 'moved'
  | 'unknown';

export interface FileSystemChangeRecordLike {
  readonly type: FileSystemChangeType | string;
  readonly relativePathComponents?: readonly string[];
  readonly relativePathMovedFrom?: readonly string[] | null;
}

export interface FileSystemObserverInstanceLike {
  observe(
    handle: FileSystemDirectoryHandleLike,
    options?: { readonly recursive?: boolean },
  ): Promise<void>;
  disconnect(): void;
}

export type FileSystemObserverCallbackLike = (
  records: readonly FileSystemChangeRecordLike[],
  observer: FileSystemObserverInstanceLike,
) => void;

export type FileSystemObserverConstructorLike = new (
  callback: FileSystemObserverCallbackLike,
) => FileSystemObserverInstanceLike;

export interface FileSystemObserverHostLike {
  readonly FileSystemObserver?: FileSystemObserverConstructorLike;
}

export interface FocusEventTargetLike {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface VisibilityEventTargetLike extends FocusEventTargetLike {
  readonly visibilityState?: string;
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

const DEFAULT_CLOCK: WatcherClockLike = {
  now: () => Date.now(),
  setTimeout: (cb, ms) => setTimeout(cb, ms),
  clearTimeout: (handle) => clearTimeout(handle),
};

const EMPTY_DIFF: ProjectSnapshotDiff = {
  addedPaths: [],
  removedPaths: [],
  modifiedPaths: [],
  hasTreeStructuralChange: false,
};

function getDefaultObserverHost(): FileSystemObserverHostLike | null {
  try {
    if (typeof self !== 'undefined') {
      return self as unknown as FileSystemObserverHostLike;
    }
    if (typeof globalThis !== 'undefined') {
      return globalThis as unknown as FileSystemObserverHostLike;
    }
    return null;
  } catch {
    return null;
  }
}

function getDefaultWindowTarget(): FocusEventTargetLike | null {
  try {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      return window as unknown as FocusEventTargetLike;
    }
    return null;
  } catch {
    return null;
  }
}

function getDefaultDocumentTarget(): VisibilityEventTargetLike | null {
  try {
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      return document as unknown as VisibilityEventTargetLike;
    }
    return null;
  } catch {
    return null;
  }
}

function stripZipExtension(name: string): string {
  const cleaned = name.trim().replace(/\.zip$/i, '').trim();
  return cleaned || 'Project';
}

/**
 * Detect whether `FileSystemObserver` is available in the current runtime.
 */
export function supportsFileSystemObserver(
  host?: FileSystemObserverHostLike | null,
): boolean {
  const target = host === undefined ? getDefaultObserverHost() : host;
  return Boolean(
    target &&
      'FileSystemObserver' in target &&
      typeof target.FileSystemObserver === 'function',
  );
}

/**
 * Detect permission-revocation errors thrown by File System Access API handles.
 */
export function isHandlePermissionError(err: unknown): boolean {
  if (err instanceof HandleStorageError) {
    return err.code === 'PERMISSION_DENIED';
  }
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return name === 'NotAllowedError' || name === 'SecurityError';
}

function isHandleNotFoundError(err: unknown): boolean {
  if (err instanceof HandleStorageError) {
    return err.code === 'ENTRY_NOT_FOUND';
  }
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: unknown }).name === 'NotFoundError';
}

type DirectFileProbeResult =
  | {
      readonly status: 'ok';
      readonly size: number;
      readonly lastModified?: number;
    }
  | { readonly status: 'not-found' }
  | { readonly status: 'error'; readonly error: unknown };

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

function buildRelativeToSourcePathMap(index: ProjectIndex | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!index) return map;
  for (const node of collectCalculationNodes(index.rootNodes)) {
    const bundle = node.calculation;
    if (!bundle) continue;
    for (const file of bundle.files) {
      if (!map.has(file.relativePath)) {
        map.set(file.relativePath, file.sourcePath);
      }
    }
  }
  return map;
}

function isIgnoredPathComponents(components: readonly string[] | null | undefined): boolean {
  if (!components || components.length === 0) return false;
  for (const segment of components) {
    if (isBlacklistedDirSegment(segment)) {
      return true;
    }
  }
  const leaf = components[components.length - 1];
  if (!leaf) return false;
  return isIgnoredNoiseFile(leaf) || isIgnoredLargeVaspFile(leaf);
}

/**
 * Return `true` when a `FileSystemObserver` change record refers exclusively to
 * blacklisted directories (`.git`, `node_modules`, `__MACOSX`), OS noise, or giant
 * VASP binary files (`WAVECAR`, `CHGCAR`, `AECCAR*`, etc.).
 */
export function isIgnoredObserverRecord(record: FileSystemChangeRecordLike): boolean {
  if (record.type === 'errored' || record.type === 'unknown') {
    return false;
  }
  const targetComponents = record.relativePathComponents;
  if (!targetComponents || targetComponents.length === 0) {
    return false;
  }
  const targetIgnored = isIgnoredPathComponents(targetComponents);
  if (!targetIgnored) return false;

  const movedFrom = record.relativePathMovedFrom;
  if (movedFrom && movedFrom.length > 0) {
    return isIgnoredPathComponents(movedFrom);
  }
  return true;
}

/**
 * Extract flat `(relativePath, size, sizeKnown, lastModified)` fingerprints from a `ProjectIndex`.
 */
export function collectProjectFileFingerprints(
  index: ProjectIndex | null | undefined,
): ProjectFileFingerprint[] {
  if (!index) return [];
  const fingerprints: ProjectFileFingerprint[] = [];
  const seen = new Set<string>();
  const calcNodes = collectCalculationNodes(index.rootNodes);

  for (const node of calcNodes) {
    const bundle = node.calculation;
    if (!bundle) continue;
    for (const file of bundle.files) {
      if (seen.has(file.relativePath)) continue;
      seen.add(file.relativePath);
      fingerprints.push({
        relativePath: file.relativePath,
        size: file.size,
        ...(file.sizeKnown !== undefined ? { sizeKnown: file.sizeKnown } : {}),
        ...(file.lastModified !== undefined ? { lastModified: file.lastModified } : {}),
      });
    }
  }

  return fingerprints;
}

function toFingerprintMap(
  input: ProjectSnapshotInput | null | undefined,
): Map<string, ProjectFileFingerprint> {
  const map = new Map<string, ProjectFileFingerprint>();
  if (!input) return map;

  const list: readonly ProjectFileFingerprint[] = Array.isArray(input)
    ? input
    : collectProjectFileFingerprints(input as ProjectIndex);

  for (const item of list) {
    const normalized = normalizeArchivePath(item.relativePath) ?? item.relativePath.trim();
    if (!normalized) continue;
    map.set(normalized, {
      relativePath: normalized,
      size: item.size,
      ...(item.sizeKnown !== undefined ? { sizeKnown: item.sizeKnown } : {}),
      ...(item.lastModified !== undefined ? { lastModified: item.lastModified } : {}),
    });
  }
  return map;
}

/**
 * Pure snapshot diff comparing two project file snapshots by `(relativePath, size, lastModified)`.
 * Entries with `sizeKnown === false` on either side are never flagged as modified, preventing
 * false positives between fast zero-`getFile()` scans and targeted metadata probes.
 */
export function diffProjectSnapshots(
  prevFiles: ProjectSnapshotInput | null | undefined,
  nextFiles: ProjectSnapshotInput | null | undefined,
): ProjectSnapshotDiff {
  const prevMap = toFingerprintMap(prevFiles);
  const nextMap = toFingerprintMap(nextFiles);

  const addedPaths: string[] = [];
  const removedPaths: string[] = [];
  const modifiedPaths: string[] = [];

  for (const [path, nextEntry] of nextMap.entries()) {
    const prevEntry = prevMap.get(path);
    if (!prevEntry) {
      addedPaths.push(path);
      continue;
    }
    if (prevEntry.sizeKnown === false || nextEntry.sizeKnown === false) {
      continue;
    }
    const sizeChanged = prevEntry.size !== nextEntry.size;
    const mtimeChanged =
      prevEntry.lastModified !== undefined &&
      nextEntry.lastModified !== undefined &&
      prevEntry.lastModified !== nextEntry.lastModified;
    if (sizeChanged || mtimeChanged) {
      modifiedPaths.push(path);
    }
  }

  for (const path of prevMap.keys()) {
    if (!nextMap.has(path)) {
      removedPaths.push(path);
    }
  }

  addedPaths.sort();
  removedPaths.sort();
  modifiedPaths.sort();

  return {
    addedPaths,
    removedPaths,
    modifiedPaths,
    hasTreeStructuralChange: addedPaths.length > 0 || removedPaths.length > 0,
  };
}

/**
 * Return `true` if a `ProjectSnapshotDiff` contains any added, removed, or modified paths.
 */
export function hasSnapshotDiffChanges(diff: ProjectSnapshotDiff): boolean {
  return (
    diff.addedPaths.length > 0 ||
    diff.removedPaths.length > 0 ||
    diff.modifiedPaths.length > 0
  );
}

/**
 * Non-disruptive active-resource staleness detector.
 *
 * Matches `modifiedPaths` and `removedPaths` against the focused 3D structure tab file
 * and the active electronic structure group's source paths. When both targets match
 * simultaneously, prioritizes the currently active view (`electronic` when
 * `activeView === 'electronic'`, otherwise `structure`).
 */
export function detectStaleActiveResource(
  diff: ProjectSnapshotDiff,
  context: ActiveResourceWatchContext,
): StaleActiveResource | null {
  if (diff.modifiedPaths.length === 0 && diff.removedPaths.length === 0) {
    return null;
  }

  const removedSet = new Set<string>(diff.removedPaths);
  const changedSet = new Set<string>([...diff.modifiedPaths, ...diff.removedPaths]);

  let structureHit: StaleActiveResource | null = null;
  if (context.structureFilePath) {
    const normalized =
      normalizeArchivePath(context.structureFilePath) ?? context.structureFilePath.trim();
    if (normalized && changedSet.has(normalized)) {
      structureHit = {
        target: 'structure',
        label:
          context.structureLabel && context.structureLabel.trim().length > 0
            ? context.structureLabel.trim()
            : normalized,
        paths: [normalized],
        isRemoved: removedSet.has(normalized),
      };
    }
  }

  let electronicHit: StaleActiveResource | null = null;
  if (context.electronicSourcePaths && context.electronicSourcePaths.length > 0) {
    const hitPaths: string[] = [];
    const seen = new Set<string>();
    for (const rawPath of context.electronicSourcePaths) {
      const normalized = normalizeArchivePath(rawPath) ?? rawPath.trim();
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      if (changedSet.has(normalized)) {
        hitPaths.push(normalized);
      }
    }
    if (hitPaths.length > 0) {
      hitPaths.sort();
      electronicHit = {
        target: 'electronic',
        label:
          context.electronicLabel && context.electronicLabel.trim().length > 0
            ? context.electronicLabel.trim()
            : hitPaths[0]!,
        paths: hitPaths,
        isRemoved: hitPaths.some((p) => removedSet.has(p)),
      };
    }
  }

  if (structureHit && electronicHit) {
    return context.activeView === 'electronic' ? electronicHit : structureHit;
  }
  return structureHit ?? electronicHit ?? null;
}

/**
 * Dual-engine live project synchronization controller (`FileSystemObserver` + foreground
 * focus/visibility throttled fallback + manual `syncNow()`).
 */
export class ProjectFolderWatcher {
  private readonly source: LiveFolderSource;
  private readonly projectName: string;
  private readonly projectId?: string;
  private readonly debounceMs: number;
  private readonly foregroundThrottleMs: number;
  private readonly observerHost: FileSystemObserverHostLike | null;
  private readonly windowTarget: FocusEventTargetLike | null;
  private readonly documentTarget: VisibilityEventTargetLike | null;
  private readonly clock: WatcherClockLike;
  private readonly scanDirectoryFn: (
    dirHandle: FileSystemDirectoryHandleLike,
    options?: ScanDirectoryHandleOptions,
  ) => Promise<ScanDirectoryHandleResult>;
  private readonly readZipFn: (file: FileSystemFileLike) => Promise<ZipIndexResult>;
  private readonly getActivePaths?: () => Iterable<string> | null | undefined;
  private readonly onSync: (event: LiveFolderSyncEvent) => void;
  private readonly onEngineModeChange?: (mode: LiveSyncEngineMode) => void;
  private readonly onPermissionLost?: (reason: 'not-allowed' | 'revoked') => void;
  private readonly onScanProgress?: (progress: DirectoryScanProgress) => void;
  private readonly onError?: (error: unknown) => void;

  private mode: LiveSyncEngineMode = 'inactive';
  private started = false;
  private stopped = false;
  private currentIndex: ProjectIndex | null;
  private lastZipSignature: ZipFileSignature | null;
  private readonly observedMetaByPath = new Map<
    string,
    { readonly size: number; readonly lastModified?: number }
  >();
  private readonly pendingObserverChangedPaths = new Set<string>();
  private observer: FileSystemObserverInstanceLike | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private foregroundListenersAttached = false;
  private lastForegroundCheckAt: number | null = null;
  private inFlightSync: Promise<LiveFolderSyncEvent | null> | null = null;
  private inFlightScope: LiveSyncScope | null = null;
  private pendingRequest: {
    readonly trigger: LiveSyncTrigger;
    readonly scope: LiveSyncScope;
    readonly force: boolean;
  } | null = null;

  private readonly boundFocusHandler: () => void;
  private readonly boundVisibilityHandler: () => void;

  constructor(options: ProjectFolderWatcherOptions) {
    this.source = options.source;
    this.projectName = options.projectName;
    this.projectId = options.projectId;
    this.currentIndex = options.initialIndex;
    this.lastZipSignature = options.initialZipSignature ?? null;
    this.debounceMs = Math.max(0, options.debounceMs ?? DEFAULT_OBSERVER_DEBOUNCE_MS);
    this.foregroundThrottleMs = Math.max(
      0,
      options.foregroundThrottleMs ?? DEFAULT_FOREGROUND_THROTTLE_MS,
    );
    this.observerHost =
      options.observerHost === undefined
        ? getDefaultObserverHost()
        : options.observerHost;
    this.windowTarget =
      options.windowTarget === undefined
        ? getDefaultWindowTarget()
        : options.windowTarget;
    this.documentTarget =
      options.documentTarget === undefined
        ? getDefaultDocumentTarget()
        : options.documentTarget;
    this.clock = options.clock ?? DEFAULT_CLOCK;
    this.scanDirectoryFn = options.scanDirectory ?? scanDirectoryHandle;
    this.readZipFn = options.readZip ?? readZipIndex;
    this.getActivePaths = options.getActivePaths ?? options.getProbePaths;
    this.onSync = options.onSync;
    this.onEngineModeChange = options.onEngineModeChange;
    this.onPermissionLost = options.onPermissionLost;
    this.onScanProgress = options.onScanProgress;
    this.onError = options.onError;

    this.boundFocusHandler = () => {
      this.handleForegroundTrigger();
    };
    this.boundVisibilityHandler = () => {
      if (this.documentTarget?.visibilityState === 'visible') {
        this.handleForegroundTrigger();
      }
    };
  }

  getMode(): LiveSyncEngineMode {
    return this.mode;
  }

  isRunning(): boolean {
    return this.started && !this.stopped && this.mode !== 'inactive';
  }

  updateBaseline(
    index: ProjectIndex,
    zipSignature?: ZipFileSignature | null,
  ): void {
    this.currentIndex = index;
    if (zipSignature !== undefined) {
      this.lastZipSignature = zipSignature;
    }
    const existingPaths = new Set<string>();
    for (const fp of collectProjectFileFingerprints(index)) {
      existingPaths.add(fp.relativePath);
      if (fp.sizeKnown !== false) {
        this.observedMetaByPath.set(fp.relativePath, {
          size: fp.size,
          ...(fp.lastModified !== undefined ? { lastModified: fp.lastModified } : {}),
        });
      }
    }
    for (const key of Array.from(this.observedMetaByPath.keys())) {
      if (!existingPaths.has(key)) {
        this.observedMetaByPath.delete(key);
      }
    }
  }

  /**
   * Record real `(size, lastModified)` baseline metadata observed when the workspace opens
   * an active structure or electronic file via its native handle, enabling immediate
   * modification detection on the very first foreground return with zero extra `getFile()`.
   */
  recordKnownFileStat(
    relativePath: string,
    size: number,
    lastModified?: number,
  ): void {
    const normalized = normalizeArchivePath(relativePath) ?? relativePath.trim();
    if (!normalized) return;
    const safeSize = Number.isFinite(size) && size >= 0 ? size : 0;
    const safeLastModified =
      typeof lastModified === 'number' &&
      Number.isFinite(lastModified) &&
      lastModified >= 0
        ? lastModified
        : undefined;
    this.observedMetaByPath.set(normalized, {
      size: safeSize,
      ...(safeLastModified !== undefined ? { lastModified: safeLastModified } : {}),
    });
  }

  /**
   * Backwards-compatible alias for `recordKnownFileStat`.
   */
  recordObservedFileMeta(
    relativePath: string,
    size: number,
    lastModified?: number,
  ): void {
    this.recordKnownFileStat(relativePath, size, lastModified);
  }

  private setMode(nextMode: LiveSyncEngineMode): void {
    if (this.mode === nextMode) return;
    this.mode = nextMode;
    this.onEngineModeChange?.(nextMode);
  }

  private clearDebounceTimer(): void {
    if (this.debounceTimer !== null) {
      this.clock.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private disconnectObserver(): void {
    if (this.observer) {
      try {
        this.observer.disconnect();
      } catch {
        // Ignore secondary disconnect failures
      }
      this.observer = null;
    }
  }

  private attachForegroundListeners(): LiveSyncEngineMode {
    if (!this.foregroundListenersAttached) {
      if (this.windowTarget) {
        this.windowTarget.addEventListener('focus', this.boundFocusHandler);
      }
      if (this.documentTarget) {
        this.documentTarget.addEventListener(
          'visibilitychange',
          this.boundVisibilityHandler,
        );
      }
      this.foregroundListenersAttached = Boolean(this.windowTarget || this.documentTarget);
    }
    const nextMode: LiveSyncEngineMode = this.foregroundListenersAttached
      ? 'foreground'
      : 'manual';
    this.setMode(nextMode);
    return nextMode;
  }

  private detachForegroundListeners(): void {
    if (!this.foregroundListenersAttached) return;
    if (this.windowTarget) {
      this.windowTarget.removeEventListener('focus', this.boundFocusHandler);
    }
    if (this.documentTarget) {
      this.documentTarget.removeEventListener(
        'visibilitychange',
        this.boundVisibilityHandler,
      );
    }
    this.foregroundListenersAttached = false;
  }

  private pauseForPermissionLoss(reason: 'not-allowed' | 'revoked'): void {
    this.stop();
    this.onPermissionLost?.(reason);
  }

  private handleForegroundTrigger(): void {
    if (!this.isRunning()) return;
    const now = this.clock.now();
    if (
      this.lastForegroundCheckAt !== null &&
      now - this.lastForegroundCheckAt < this.foregroundThrottleMs
    ) {
      return;
    }
    const scope: LiveSyncScope =
      this.source.kind === 'directory' ? 'active-only' : 'full';
    // Skip foreground active-only probe while a manual/observer full sync is already running
    if (scope === 'active-only' && this.inFlightScope === 'full') {
      return;
    }
    this.lastForegroundCheckAt = now;
    void this.syncNow({ trigger: 'foreground', scope });
  }

  private handleObserverRecords(records: readonly FileSystemChangeRecordLike[]): void {
    if (!this.isRunning() || records.length === 0) return;

    const hasErrorOrUnknown = records.some(
      (record) => record.type === 'errored' || record.type === 'unknown',
    );
    if (hasErrorOrUnknown) {
      this.clearDebounceTimer();
      this.disconnectObserver();
      this.lastForegroundCheckAt = this.clock.now();
      this.attachForegroundListeners();
      void this.syncNow({ trigger: 'observer-recovery', scope: 'full' });
      return;
    }

    let hasRelevantChange = false;
    for (const record of records) {
      if (isIgnoredObserverRecord(record)) {
        continue;
      }
      hasRelevantChange = true;
      if (record.relativePathComponents && record.relativePathComponents.length > 0) {
        const joined = record.relativePathComponents.join('/');
        const normalized = normalizeArchivePath(joined) ?? joined.trim();
        if (normalized) {
          this.pendingObserverChangedPaths.add(normalized);
        }
      }
      if (record.relativePathMovedFrom && record.relativePathMovedFrom.length > 0) {
        const movedJoined = record.relativePathMovedFrom.join('/');
        const movedNorm = normalizeArchivePath(movedJoined) ?? movedJoined.trim();
        if (movedNorm) {
          this.pendingObserverChangedPaths.add(movedNorm);
        }
      }
    }
    if (!hasRelevantChange) {
      return;
    }

    this.clearDebounceTimer();
    this.debounceTimer = this.clock.setTimeout(() => {
      this.debounceTimer = null;
      if (!this.isRunning()) return;
      void this.syncNow({ trigger: 'observer', scope: 'full' });
    }, this.debounceMs);
  }

  /**
   * Start watching using Engine A (`FileSystemObserver`) when available for granted
   * directory handles, or Engine B (foreground `focus`/`visibilitychange` fallback).
   * Initializes `lastForegroundCheckAt` to `clock.now()` so immediate post-picker
   * `focus`/`visibilitychange` bursts are throttled rather than triggering a duplicate scan.
   */
  async start(): Promise<LiveSyncEngineMode> {
    if (this.started && !this.stopped) {
      return this.mode;
    }
    this.started = true;
    this.stopped = false;

    const permission = await queryHandlePermission(this.source.handle);
    if (this.stopped) return this.mode;
    if (permission !== 'granted') {
      this.pauseForPermissionLoss('revoked');
      return this.mode;
    }

    this.lastForegroundCheckAt = this.clock.now();

    const ObserverCtor = this.observerHost?.FileSystemObserver;
    if (
      this.source.kind === 'directory' &&
      supportsFileSystemObserver(this.observerHost) &&
      ObserverCtor
    ) {
      try {
        const instance = new ObserverCtor((records) => {
          this.handleObserverRecords(records);
        });
        await instance.observe(this.source.handle, { recursive: true });
        if (this.stopped) {
          try {
            instance.disconnect();
          } catch {
            // Ignore cleanup errors
          }
          return this.mode;
        }
        this.observer = instance;
        this.setMode('observer');
        return this.mode;
      } catch (err) {
        if (this.stopped) return this.mode;
        if (isHandlePermissionError(err)) {
          this.pauseForPermissionLoss('not-allowed');
          return this.mode;
        }
        // Gracefully degrade to Engine B when observe() fails on unsupported filesystems
        return this.attachForegroundListeners();
      }
    }

    return this.attachForegroundListeners();
  }

  /**
   * Stop all timers, observers, and foreground listeners cleanly.
   */
  stop(): void {
    this.stopped = true;
    this.started = false;
    this.pendingRequest = null;
    this.pendingObserverChangedPaths.clear();
    this.clearDebounceTimer();
    this.disconnectObserver();
    this.detachForegroundListeners();
    this.setMode('inactive');
  }

  /**
   * Execute an immediate synchronization pass.
   *
   * - Manual `syncNow()` and Engine A (`observer` / `observer-recovery`) default to `'full'`.
   * - Engine B foreground triggers on `'directory'` handles run `'active-only'` probing
   *   without calling `scanDirectoryHandle`, while `'zip-file'` handles keep fingerprint sync.
   */
  async syncNow(options?: {
    readonly force?: boolean;
    readonly trigger?: LiveSyncTrigger;
    readonly scope?: LiveSyncScope;
  }): Promise<LiveFolderSyncEvent | null> {
    const trigger: LiveSyncTrigger = options?.trigger ?? 'manual';
    const scope: LiveSyncScope =
      options?.scope ??
      (trigger === 'foreground' && this.source.kind === 'directory'
        ? 'active-only'
        : 'full');
    const force = Boolean(options?.force);

    if (this.inFlightSync) {
      // Never queue a redundant foreground active-only probe while a full sync is running
      if (scope === 'active-only' && this.inFlightScope === 'full') {
        return this.inFlightSync;
      }
      if (
        !this.pendingRequest ||
        this.pendingRequest.scope !== 'full' ||
        scope === 'full'
      ) {
        this.pendingRequest = { trigger, scope, force };
      }
      return this.inFlightSync;
    }

    const run = async (): Promise<LiveFolderSyncEvent | null> => {
      try {
        this.inFlightScope = scope;
        let latestEvent = await this.performSingleSync(trigger, scope, force);
        while (this.pendingRequest !== null && !this.stopped) {
          const next = this.pendingRequest;
          this.pendingRequest = null;
          this.inFlightScope = next.scope;
          latestEvent = await this.performSingleSync(next.trigger, next.scope, next.force);
        }
        return latestEvent;
      } finally {
        this.inFlightSync = null;
        this.inFlightScope = null;
      }
    };

    this.inFlightSync = run();
    return this.inFlightSync;
  }

  private collectNormalizedActivePaths(): string[] {
    const rawIterable = this.getActivePaths?.();
    if (!rawIterable) return [];
    const seen = new Set<string>();
    const paths: string[] = [];
    for (const rawPath of rawIterable) {
      const normalized = normalizeArchivePath(rawPath) ?? rawPath.trim();
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      paths.push(normalized);
    }
    return paths;
  }

  /**
   * Lightweight Engine B foreground probe for `'directory'` handles:
   * - Never invokes `scanDirectoryHandle`.
   * - Exits immediately with 0 `getFile()` calls when active paths are empty.
   * - Directly resolves and probes only the 0-6 active files with concurrency bounded to 4.
   * - Preserves the existing project tree (`nextIndex = this.currentIndex`) and emits
   *   `modifiedPaths` / `removedPaths` only when known active files changed or disappeared.
   */
  private async performActiveOnlyDirectoryProbe(
    dirHandle: FileSystemDirectoryHandleLike,
    trigger: LiveSyncTrigger,
  ): Promise<LiveFolderSyncEvent | null> {
    const activePaths = this.collectNormalizedActivePaths();
    if (activePaths.length === 0) {
      return null;
    }

    const permission = await queryHandlePermission(dirHandle);
    if (this.stopped) return null;
    if (permission !== 'granted') {
      this.pauseForPermissionLoss('revoked');
      return null;
    }

    const syncedAt = this.clock.now();
    const relToSource = buildRelativeToSourcePathMap(this.currentIndex);
    const indexFingerprints = toFingerprintMap(this.currentIndex);

    const modifiedPaths: string[] = [];
    const removedPaths: string[] = [];
    let skippedErrorCount = 0;
    let permissionLost = false;
    let cursor = 0;

    const workerCount = Math.min(ACTIVE_PROBE_CONCURRENCY, activePaths.length);
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (cursor < activePaths.length && !permissionLost && !this.stopped) {
          const relativePath = activePaths[cursor++];
          if (!relativePath) continue;
          const sourcePath = relToSource.get(relativePath) ?? relativePath;
          try {
            const probed = await probeDirectoryFileStat(dirHandle, sourcePath);
            if (permissionLost || this.stopped) return;

            if (probed.status === 'not-found') {
              this.observedMetaByPath.delete(relativePath);
              removedPaths.push(relativePath);
              continue;
            }
            if (probed.status === 'error') {
              skippedErrorCount += 1;
              continue;
            }

            const prevObserved = this.observedMetaByPath.get(relativePath);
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
            this.observedMetaByPath.set(relativePath, {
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
      this.pauseForPermissionLoss('not-allowed');
      return null;
    }
    if (this.stopped) return null;

    modifiedPaths.sort();
    removedPaths.sort();

    if (modifiedPaths.length === 0 && removedPaths.length === 0) {
      return null;
    }
    if (!this.currentIndex) {
      return null;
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
      nextIndex: this.currentIndex,
      diff,
      hasChanges: true,
      syncedAt,
      skippedErrorCount,
    };
    this.onSync(event);
    return event;
  }

  private async performSingleSync(
    trigger: LiveSyncTrigger,
    scope: LiveSyncScope,
    force: boolean,
  ): Promise<LiveFolderSyncEvent | null> {
    if (this.stopped) {
      return null;
    }
    if (this.source.kind === 'directory' && scope === 'active-only') {
      return this.performActiveOnlyDirectoryProbe(this.source.handle, trigger);
    }

    const permission = await queryHandlePermission(this.source.handle);
    if (this.stopped) {
      return null;
    }
    if (permission !== 'granted') {
      this.pauseForPermissionLoss('revoked');
      return null;
    }

    const syncedAt = this.clock.now();

    if (this.source.kind === 'directory') {
      const probePaths = new Set<string>(this.collectNormalizedActivePaths());
      if (trigger === 'observer' || trigger === 'observer-recovery') {
        for (const changedPath of this.pendingObserverChangedPaths) {
          probePaths.add(changedPath);
        }
        this.pendingObserverChangedPaths.clear();
      }

      try {
        const scanned = await this.scanDirectoryFn(this.source.handle, {
          projectName: this.projectName || this.source.handle.name,
          projectId: this.currentIndex?.id ?? this.projectId,
          importedAt: this.currentIndex?.importedAt ?? syncedAt,
          ...(probePaths.size > 0 ? { probePaths } : {}),
          ...(this.onScanProgress ? { onProgress: this.onScanProgress } : {}),
        });
        if (this.stopped) return null;

        const prevFingerprints = collectProjectFileFingerprints(this.currentIndex).map(
          (fp) => {
            const observed = this.observedMetaByPath.get(fp.relativePath);
            if (!observed) return fp;
            return {
              relativePath: fp.relativePath,
              size: observed.size,
              sizeKnown: true,
              ...(observed.lastModified !== undefined
                ? { lastModified: observed.lastModified }
                : {}),
            };
          },
        );
        const nextFingerprints = collectProjectFileFingerprints(scanned.index);
        const diff = diffProjectSnapshots(prevFingerprints, nextFingerprints);
        const hasChanges = hasSnapshotDiffChanges(diff);

        // Keep observed metadata cache aligned with the latest scan
        const nextPathSet = new Set<string>();
        for (const fp of nextFingerprints) {
          nextPathSet.add(fp.relativePath);
          if (fp.sizeKnown !== false) {
            this.observedMetaByPath.set(fp.relativePath, {
              size: fp.size,
              ...(fp.lastModified !== undefined
                ? { lastModified: fp.lastModified }
                : {}),
            });
          }
        }
        for (const key of Array.from(this.observedMetaByPath.keys())) {
          if (!nextPathSet.has(key)) {
            this.observedMetaByPath.delete(key);
          }
        }

        this.currentIndex = scanned.index;

        const event: LiveFolderSyncEvent = {
          trigger,
          scope: 'full',
          nextIndex: scanned.index,
          diff,
          hasChanges,
          syncedAt,
          skippedErrorCount: scanned.skippedErrorCount,
        };
        this.onSync(event);
        return event;
      } catch (err) {
        if (this.stopped) return null;
        if (isHandlePermissionError(err)) {
          this.pauseForPermissionLoss('not-allowed');
          return null;
        }
        this.onError?.(err);
        return null;
      }
    }

    // Mounted local `.zip` file handle sync
    try {
      const file = await this.source.handle.getFile();
      if (this.stopped) return null;

      const nextSig: ZipFileSignature = {
        size: file.size,
        lastModified: file.lastModified,
      };
      const cachedIndex = this.currentIndex;
      const signatureUnchanged =
        !force &&
        cachedIndex !== null &&
        this.lastZipSignature !== null &&
        this.lastZipSignature.size === nextSig.size &&
        this.lastZipSignature.lastModified === nextSig.lastModified;

      if (signatureUnchanged) {
        const unchangedEvent: LiveFolderSyncEvent = {
          trigger,
          scope: 'full',
          nextIndex: cachedIndex,
          diff: EMPTY_DIFF,
          hasChanges: false,
          syncedAt,
          skippedErrorCount: 0,
          zipFile: file,
        };
        this.onSync(unchangedEvent);
        return unchangedEvent;
      }

      const zipIndex = await this.readZipFn(file);
      if (this.stopped) return null;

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
        projectName: this.projectName || stripZipExtension(file.name),
        sourceType: 'zip',
        projectId: this.currentIndex?.id ?? this.projectId,
        importedAt: this.currentIndex?.importedAt ?? syncedAt,
      });

      const diff = diffProjectSnapshots(this.currentIndex, nextIndex);
      const hasChanges = hasSnapshotDiffChanges(diff);
      this.currentIndex = nextIndex;
      this.lastZipSignature = nextSig;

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
      this.onSync(event);
      return event;
    } catch (err) {
      if (this.stopped) return null;
      if (isHandlePermissionError(err)) {
        this.pauseForPermissionLoss('not-allowed');
        return null;
      }
      this.onError?.(err);
      return null;
    }
  }
}
