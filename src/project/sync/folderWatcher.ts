/**
 * Dual-engine live project synchronization coordinator (`ProjectFolderWatcher`):
 * - Engine A (`FileSystemObserver`): recursive watch with `400ms` debounce coalescing
 *   and automatic recovery rescan + fallback to Engine B on `errored`/`unknown`.
 * - Engine B (`focus`/`visibilitychange`): cross-platform `3000ms` throttled foreground
 *   fallback running `'active-only'` probes on directory handles and yielding when a full
 *   sync is already in flight.
 * - Permission-loss guard: stops watching and signals downgrade to `'prompt'` without
 *   clearing the existing project tree.
 * - `DW-05` strict stop gate: cancels queued and in-flight syncs on `stop()` with zero
 *   post-stop state mutation or `onSync` emission.
 */
import type {
  FileSystemDirectoryHandleLike,
  FileSystemFileLike,
} from '../../platform/handleTypes';
import {
  getDefaultDocumentTarget,
  getDefaultObserverHost,
  getDefaultWindowTarget,
  supportsFileSystemObserver,
  type FileSystemChangeRecordLike,
  type FileSystemObserverHostLike,
  type FileSystemObserverInstanceLike,
  type FocusEventTargetLike,
  type VisibilityEventTargetLike,
} from '../../platform/webTypes';
import { isHandlePermissionError, queryHandlePermission } from '../handleStorage';
import {
  scanDirectoryHandle,
  type DirectoryScanProgress,
  type ScanDirectoryHandleOptions,
  type ScanDirectoryHandleResult,
} from '../projectScanner';
import type { ProjectIndex, ZipIndexResult } from '../types';
import { normalizeArchivePath, readZipIndex } from '../zipReader';
import {
  executeActiveOnlyDirectoryProbe,
  executeFullDirectorySync,
  executeZipHandleSync,
  type SyncExecutionOutcome,
} from './activeProbe';
import {
  classifyObserverRecords,
  collectProjectFileFingerprints,
  normalizeActivePaths,
} from './diffEngine';
import {
  DEFAULT_CLOCK,
  DEFAULT_FOREGROUND_THROTTLE_MS,
  DEFAULT_OBSERVER_DEBOUNCE_MS,
  type LiveFolderSource,
  type LiveFolderSyncEvent,
  type LiveSyncEngineMode,
  type LiveSyncScope,
  type LiveSyncTrigger,
  type ObservedFileMeta,
  type ProjectFolderWatcherOptions,
  type WatcherClockLike,
  type ZipFileSignature,
} from './syncTypes';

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
  private readonly observedMetaByPath = new Map<string, ObservedFileMeta>();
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

    const batch = classifyObserverRecords(records);
    if (batch.hasErrorOrUnknown) {
      this.clearDebounceTimer();
      this.disconnectObserver();
      this.lastForegroundCheckAt = this.clock.now();
      this.attachForegroundListeners();
      void this.syncNow({ trigger: 'observer-recovery', scope: 'full' });
      return;
    }

    if (!batch.hasRelevantChange) {
      return;
    }
    for (const changedPath of batch.changedPaths) {
      this.pendingObserverChangedPaths.add(changedPath);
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

  private applySyncOutcome(outcome: SyncExecutionOutcome): LiveFolderSyncEvent | null {
    if (this.stopped || outcome.kind === 'stopped' || outcome.kind === 'none') {
      return null;
    }
    if (outcome.kind === 'permission-lost') {
      this.pauseForPermissionLoss(outcome.reason);
      return null;
    }
    if (outcome.kind === 'error') {
      this.onError?.(outcome.error);
      return null;
    }
    if (outcome.nextIndex !== undefined) {
      this.currentIndex = outcome.nextIndex;
    }
    if (outcome.nextZipSignature !== undefined) {
      this.lastZipSignature = outcome.nextZipSignature;
    }
    this.onSync(outcome.event);
    return outcome.event;
  }

  private async performSingleSync(
    trigger: LiveSyncTrigger,
    scope: LiveSyncScope,
    force: boolean,
  ): Promise<LiveFolderSyncEvent | null> {
    if (this.stopped) {
      return null;
    }
    const isStopped = () => this.stopped;

    if (this.source.kind === 'directory' && scope === 'active-only') {
      const activePaths = normalizeActivePaths(this.getActivePaths?.());
      const outcome = await executeActiveOnlyDirectoryProbe({
        dirHandle: this.source.handle,
        trigger,
        activePaths,
        currentIndex: this.currentIndex,
        observedMetaByPath: this.observedMetaByPath,
        syncedAt: () => this.clock.now(),
        isStopped,
      });
      return this.applySyncOutcome(outcome);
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
      const probePaths = new Set<string>(normalizeActivePaths(this.getActivePaths?.()));
      const observerChangedPaths = new Set<string>();
      if (trigger === 'observer' || trigger === 'observer-recovery') {
        for (const changedPath of this.pendingObserverChangedPaths) {
          probePaths.add(changedPath);
          observerChangedPaths.add(changedPath);
        }
        this.pendingObserverChangedPaths.clear();
      }

      const outcome = await executeFullDirectorySync({
        dirHandle: this.source.handle,
        trigger,
        projectName: this.projectName,
        projectId: this.projectId,
        syncedAt,
        currentIndex: this.currentIndex,
        probePaths,
        ...(observerChangedPaths.size > 0 ? { observerChangedPaths } : {}),
        observedMetaByPath: this.observedMetaByPath,
        scanDirectoryFn: this.scanDirectoryFn,
        onScanProgress: this.onScanProgress,
        isStopped,
      });
      return this.applySyncOutcome(outcome);
    }

    const outcome = await executeZipHandleSync({
      fileHandle: this.source.handle,
      trigger,
      force,
      projectName: this.projectName,
      projectId: this.projectId,
      syncedAt,
      currentIndex: this.currentIndex,
      lastZipSignature: this.lastZipSignature,
      readZipFn: this.readZipFn,
      isStopped,
    });
    return this.applySyncOutcome(outcome);
  }
}
