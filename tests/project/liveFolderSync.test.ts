import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FOREGROUND_THROTTLE_MS,
  DEFAULT_OBSERVER_DEBOUNCE_MS,
  ProjectFolderWatcher,
  createMemoryProjectStorage,
  detectStaleActiveResource,
  diffProjectSnapshots,
  isIgnoredObserverRecord,
  loadCachedProjectFile,
  loadPersistedProject,
  mergeObserverWavecarChanges,
  savePersistedProject,
  scanProjectFiles,
  updatePersistedProjectUiState,
  type FileSystemChangeRecordLike,
  type FileSystemDirectoryHandleLike,
  type FileSystemFileHandleLike,
  type FileSystemFileLike,
  type FileSystemObserverCallbackLike,
  type FileSystemObserverHostLike,
  type FileSystemObserverInstanceLike,
  type FileSystemPermissionState,
  type FocusEventTargetLike,
  type LiveFolderSyncEvent,
  type LiveSyncEngineMode,
  type ProjectIndex,
  type VisibilityEventTargetLike,
  type WatcherClockLike,
  type ZipIndexResult,
} from '../../src/project';

class FakeClock implements WatcherClockLike {
  private currentMs: number;
  private nextId = 1;
  private readonly timers = new Map<number, { fireAt: number; cb: () => void }>();

  constructor(startMs = 10_000) {
    this.currentMs = startMs;
  }

  now(): number {
    return this.currentMs;
  }

  setTimeout(callback: () => void, ms: number): ReturnType<typeof setTimeout> {
    const id = this.nextId++;
    this.timers.set(id, { fireAt: this.currentMs + ms, cb: callback });
    return id as unknown as ReturnType<typeof setTimeout>;
  }

  clearTimeout(handle: ReturnType<typeof setTimeout>): void {
    this.timers.delete(handle as unknown as number);
  }

  advanceBy(ms: number): void {
    this.currentMs += ms;
    const due: Array<{ id: number; cb: () => void }> = [];
    for (const [id, entry] of this.timers.entries()) {
      if (entry.fireAt <= this.currentMs) {
        due.push({ id, cb: entry.cb });
      }
    }
    for (const item of due) {
      this.timers.delete(item.id);
      item.cb();
    }
  }

  pendingCount(): number {
    return this.timers.size;
  }
}

class FakeEventTarget implements FocusEventTargetLike, VisibilityEventTargetLike {
  visibilityState: string = 'visible';
  private readonly listeners = new Map<string, Set<() => void>>();

  addEventListener(type: string, listener: () => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const fn of Array.from(set)) {
      fn();
    }
  }
}

function makeFakeDirHandle(
  name: string,
  getPermission: () => FileSystemPermissionState = () => 'granted',
): FileSystemDirectoryHandleLike {
  return {
    kind: 'directory',
    name,
    async queryPermission() {
      return getPermission();
    },
    async requestPermission() {
      return getPermission();
    },
    async *entries() {
      // Directory scan is injected in watcher tests for deterministic snapshots
    },
    async getDirectoryHandle() {
      throw new Error('Not found');
    },
    async getFileHandle() {
      throw new Error('Not found');
    },
  };
}

interface VirtualFileMeta {
  size: number;
  lastModified: number;
}

function makeNotFoundError(path: string): Error {
  const err = new Error(`Not found: ${path}`);
  err.name = 'NotFoundError';
  return err;
}

function makeVirtualDirHandle(
  name: string,
  files: Record<string, VirtualFileMeta>,
  options: {
    getPermission?: () => FileSystemPermissionState;
    onGetFile?: (path: string) => void;
  } = {},
): FileSystemDirectoryHandleLike {
  const getPermission = options.getPermission ?? (() => 'granted');

  const buildDir = (prefix: string): FileSystemDirectoryHandleLike => ({
    kind: 'directory',
    name: prefix ? prefix.split('/').pop()! : name,
    async queryPermission() {
      return getPermission();
    },
    async requestPermission() {
      return getPermission();
    },
    async *entries() {
      // Directory scan is injected in watcher tests for deterministic snapshots
    },
    async getDirectoryHandle(segment: string) {
      const nextPrefix = prefix ? `${prefix}/${segment}` : segment;
      const prefixWithSlash = `${nextPrefix}/`;
      const hasChild = Object.keys(files).some((k) => k.startsWith(prefixWithSlash));
      if (!hasChild) {
        throw makeNotFoundError(nextPrefix);
      }
      return buildDir(nextPrefix);
    },
    async getFileHandle(fileName: string) {
      const fullPath = prefix ? `${prefix}/${fileName}` : fileName;
      if (!(fullPath in files)) {
        throw makeNotFoundError(fullPath);
      }
      return {
        kind: 'file',
        name: fileName,
        async queryPermission() {
          return getPermission();
        },
        async requestPermission() {
          return getPermission();
        },
        async getFile(): Promise<FileSystemFileLike> {
          if (getPermission() !== 'granted') {
            const err = new Error('Permission denied');
            err.name = 'NotAllowedError';
            throw err;
          }
          const meta = files[fullPath];
          if (!meta) {
            throw makeNotFoundError(fullPath);
          }
          options.onGetFile?.(fullPath);
          return {
            name: fileName,
            size: meta.size,
            lastModified: meta.lastModified,
            async text() {
              return '';
            },
            async arrayBuffer() {
              return new ArrayBuffer(0);
            },
            slice() {
              return {
                async arrayBuffer() {
                  return new ArrayBuffer(0);
                },
              };
            },
          };
        },
      };
    },
  });

  return buildDir('');
}

function makeFakeZipFileHandle(
  name: string,
  state: { size: number; lastModified: number; permission: FileSystemPermissionState },
): FileSystemFileHandleLike {
  return {
    kind: 'file',
    name,
    async queryPermission() {
      return state.permission;
    },
    async requestPermission() {
      return state.permission;
    },
    async getFile(): Promise<FileSystemFileLike> {
      const bytes = new Uint8Array(Math.min(64, Math.max(4, state.size)));
      return {
        name,
        size: state.size,
        lastModified: state.lastModified,
        async text() {
          return '';
        },
        async arrayBuffer() {
          return bytes.buffer;
        },
        slice(start = 0, end = bytes.byteLength) {
          const view = bytes.subarray(start, end);
          return {
            async arrayBuffer() {
              return view.slice().buffer;
            },
          };
        },
      };
    },
  };
}

async function flushMicrotasks(rounds = 24): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

function buildSnapshotIndex(
  files: ReadonlyArray<{ path: string; size: number; lastModified?: number }>,
): ProjectIndex {
  return scanProjectFiles(files, {
    projectName: 'VASP_CsPbBr3',
    sourceType: 'folder',
    projectId: 'proj-fixed',
    importedAt: 1000,
  });
}

describe('liveFolderSync', () => {
  it('detects added, removed, size-changed, and lastModified-changed entries via diffProjectSnapshots', () => {
    const prev = buildSnapshotIndex([
      { path: 'Sn/relax/CONTCAR', size: 1200, lastModified: 100 },
      { path: 'Sn/dos/DOSCAR', size: 54000, lastModified: 100 },
      { path: 'Sn/band/EIGENVAL', size: 12000, lastModified: 100 },
      { path: 'K/relax/CONTCAR', size: 1100, lastModified: 100 },
    ]);

    const nextModifyOnly = buildSnapshotIndex([
      { path: 'Sn/relax/CONTCAR', size: 1250, lastModified: 100 }, // size changed
      { path: 'Sn/dos/DOSCAR', size: 54000, lastModified: 250 }, // lastModified changed
      { path: 'Sn/band/EIGENVAL', size: 12000, lastModified: 100 }, // unchanged
      { path: 'K/relax/CONTCAR', size: 1100, lastModified: 100 }, // unchanged
    ]);

    const modifyDiff = diffProjectSnapshots(prev, nextModifyOnly);
    expect(modifyDiff.addedPaths).toEqual([]);
    expect(modifyDiff.removedPaths).toEqual([]);
    expect(modifyDiff.modifiedPaths).toEqual(['Sn/dos/DOSCAR', 'Sn/relax/CONTCAR']);
    expect(modifyDiff.hasTreeStructuralChange).toBe(false);

    const nextStructural = buildSnapshotIndex([
      { path: 'Sn/relax/CONTCAR', size: 1250, lastModified: 100 },
      { path: 'Sn/dos/DOSCAR', size: 54000, lastModified: 250 },
      { path: 'Sn/band/EIGENVAL', size: 12000, lastModified: 100 },
      { path: 'Rb/relax/CONTCAR', size: 1180, lastModified: 300 }, // added
    ]);

    const structDiff = diffProjectSnapshots(nextModifyOnly, nextStructural);
    expect(structDiff.addedPaths).toEqual(['Rb/relax/CONTCAR']);
    expect(structDiff.removedPaths).toEqual(['K/relax/CONTCAR']);
    expect(structDiff.modifiedPaths).toEqual([]);
    expect(structDiff.hasTreeStructuralChange).toBe(true);
  });

  it('filters blacklisted observer records and coalesces valid burst changes with 400ms debounce', async () => {
    // WAVECAR is intentionally allowed through observer filtering so disk overwrites invalidate unfolding cache
    expect(isIgnoredObserverRecord({ type: 'modified', relativePathComponents: ['Sn', 'scf', 'WAVECAR'] })).toBe(false);
    expect(isIgnoredObserverRecord({ type: 'modified', relativePathComponents: ['Sn', 'scf', 'CHGCAR'] })).toBe(true);
    expect(isIgnoredObserverRecord({ type: 'modified', relativePathComponents: ['Sn', 'scf', 'LOCPOT'] })).toBe(true);
    expect(isIgnoredObserverRecord({ type: 'modified', relativePathComponents: ['Sn', 'scf', 'AECCAR0'] })).toBe(true);
    expect(isIgnoredObserverRecord({ type: 'modified', relativePathComponents: ['.git', 'HEAD'] })).toBe(true);
    expect(isIgnoredObserverRecord({ type: 'modified', relativePathComponents: ['node_modules', 'a', 'b.js'] })).toBe(true);
    expect(isIgnoredObserverRecord({ type: 'modified', relativePathComponents: ['Sn', '.DS_Store'] })).toBe(true);
    expect(isIgnoredObserverRecord({ type: 'modified', relativePathComponents: ['Sn', 'dos', 'DOSCAR'] })).toBe(false);

    const clock = new FakeClock(1000);
    let observerCallback: FileSystemObserverCallbackLike | null = null;
    let observeCallCount = 0;
    let disconnectCallCount = 0;

    class MockFileSystemObserver implements FileSystemObserverInstanceLike {
      constructor(cb: FileSystemObserverCallbackLike) {
        observerCallback = cb;
      }
      async observe(): Promise<void> {
        observeCallCount += 1;
      }
      disconnect(): void {
        disconnectCallCount += 1;
      }
    }

    const observerHost: FileSystemObserverHostLike = {
      FileSystemObserver: MockFileSystemObserver,
    };

    const initialIndex = buildSnapshotIndex([
      { path: 'K/relax/CONTCAR', size: 900, lastModified: 100 },
      { path: 'Sn/relax/CONTCAR', size: 1000, lastModified: 100 },
    ]);
    let diskIndex = initialIndex;
    let scanCalls = 0;
    const syncEvents: LiveFolderSyncEvent[] = [];

    const watcher = new ProjectFolderWatcher({
      source: { kind: 'directory', handle: makeFakeDirHandle('VASP_CsPbBr3') },
      projectName: 'VASP_CsPbBr3',
      initialIndex,
      clock,
      observerHost,
      windowTarget: null,
      documentTarget: null,
      scanDirectory: async () => {
        scanCalls += 1;
        return {
          index: diskIndex,
          rawFiles: [],
          skippedErrorCount: 0,
          ignoredLargeFileCount: 0,
        };
      },
      onSync: (ev) => syncEvents.push(ev),
    });

    const mode = await watcher.start();
    expect(mode).toBe('observer');
    expect(observeCallCount).toBe(1);
    expect(observerCallback).not.toBeNull();

    // Emit blacklisted changes (LOCPOT / CHGCAR / .git) -> zero timers, zero scans
    observerCallback!(
      [
        { type: 'modified', relativePathComponents: ['Sn', 'scf', 'LOCPOT'] },
        { type: 'modified', relativePathComponents: ['Sn', 'scf', 'CHGCAR'] },
        { type: 'modified', relativePathComponents: ['.git', 'index'] },
      ],
      {} as FileSystemObserverInstanceLike,
    );
    expect(clock.pendingCount()).toBe(0);
    clock.advanceBy(1000);
    await flushMicrotasks();
    expect(scanCalls).toBe(0);

    // Emit a burst of legitimate changes within < 400ms -> coalesced into a single scan
    diskIndex = buildSnapshotIndex([
      { path: 'K/relax/CONTCAR', size: 900, lastModified: 100 },
      { path: 'Sn/relax/CONTCAR', size: 1050, lastModified: 200 },
      { path: 'Sn/dos/DOSCAR', size: 42000, lastModified: 200 },
    ]);

    const triggerRecord = (components: string[]): FileSystemChangeRecordLike => ({
      type: 'modified',
      relativePathComponents: components,
    });

    observerCallback!([triggerRecord(['Sn', 'relax', 'CONTCAR'])], {} as FileSystemObserverInstanceLike);
    clock.advanceBy(200);
    observerCallback!([triggerRecord(['Sn', 'dos', 'DOSCAR'])], {} as FileSystemObserverInstanceLike);
    clock.advanceBy(200);
    // 200ms after the second event is still < 400ms -> must not have fired yet
    expect(scanCalls).toBe(0);

    clock.advanceBy(DEFAULT_OBSERVER_DEBOUNCE_MS - 200);
    await flushMicrotasks();
    expect(scanCalls).toBe(1);
    expect(syncEvents).toHaveLength(1);
    expect(syncEvents[0]!.trigger).toBe('observer');
    expect(syncEvents[0]!.diff.addedPaths).toEqual(['Sn/dos/DOSCAR']);
    expect(syncEvents[0]!.diff.modifiedPaths).toEqual(['Sn/relax/CONTCAR']);

    watcher.stop();
    expect(disconnectCallCount).toBe(1);
  });

  it('recovers with a full lightweight rescan and degrades to Engine B on observer errored/unknown events', async () => {
    const clock = new FakeClock(5000);
    const fakeWindow = new FakeEventTarget();
    const fakeDocument = new FakeEventTarget();
    let observerCallback: FileSystemObserverCallbackLike | null = null;
    let disconnectCount = 0;

    class MockFileSystemObserver implements FileSystemObserverInstanceLike {
      constructor(cb: FileSystemObserverCallbackLike) {
        observerCallback = cb;
      }
      async observe(): Promise<void> {
        // Connected
      }
      disconnect(): void {
        disconnectCount += 1;
      }
    }

    const modeHistory: LiveSyncEngineMode[] = [];
    const syncEvents: LiveFolderSyncEvent[] = [];
    const initialIndex = buildSnapshotIndex([
      { path: 'K/relax/CONTCAR', size: 800, lastModified: 100 },
      { path: 'Sn/relax/CONTCAR', size: 850, lastModified: 100 },
    ]);
    const diskIndex = buildSnapshotIndex([
      { path: 'K/relax/CONTCAR', size: 900, lastModified: 200 },
      { path: 'Sn/relax/CONTCAR', size: 850, lastModified: 100 },
    ]);
    const virtualFiles: Record<string, VirtualFileMeta> = {
      'K/relax/CONTCAR': { size: 900, lastModified: 200 },
      'Sn/relax/CONTCAR': { size: 850, lastModified: 100 },
    };
    let scanCalls = 0;

    const watcher = new ProjectFolderWatcher({
      source: {
        kind: 'directory',
        handle: makeVirtualDirHandle('VASP_CsPbBr3', virtualFiles),
      },
      projectName: 'VASP_CsPbBr3',
      initialIndex,
      clock,
      observerHost: { FileSystemObserver: MockFileSystemObserver },
      windowTarget: fakeWindow,
      documentTarget: fakeDocument,
      getActivePaths: () => ['K/relax/CONTCAR'],
      scanDirectory: async () => {
        scanCalls += 1;
        return {
          index: diskIndex,
          rawFiles: [],
          skippedErrorCount: 0,
          ignoredLargeFileCount: 0,
        };
      },
      onSync: (ev) => syncEvents.push(ev),
      onEngineModeChange: (m) => modeHistory.push(m),
    });

    await watcher.start();
    expect(watcher.getMode()).toBe('observer');

    // Simulate OS watcher buffer overflow (`unknown`)
    observerCallback!([{ type: 'unknown' }], {} as FileSystemObserverInstanceLike);
    await flushMicrotasks();

    expect(disconnectCount).toBe(1);
    expect(watcher.getMode()).toBe('foreground');
    expect(modeHistory).toEqual(['observer', 'foreground']);
    expect(scanCalls).toBe(1);
    expect(syncEvents).toHaveLength(1);
    expect(syncEvents[0]!.trigger).toBe('observer-recovery');
    expect(syncEvents[0]!.scope).toBe('full');
    expect(syncEvents[0]!.diff.modifiedPaths).toEqual(['K/relax/CONTCAR']);

    // Immediate focus right after observer-recovery is throttled by the 3000ms cooldown
    virtualFiles['K/relax/CONTCAR'] = { size: 950, lastModified: 300 };
    fakeWindow.emit('focus');
    await flushMicrotasks();
    expect(syncEvents).toHaveLength(1);
    expect(scanCalls).toBe(1);

    // After 3000ms cooldown elapses, foreground fallback Engine B probes active files without full scan
    clock.advanceBy(DEFAULT_FOREGROUND_THROTTLE_MS);
    fakeWindow.emit('focus');
    await flushMicrotasks();
    expect(scanCalls).toBe(1);
    expect(syncEvents).toHaveLength(2);
    expect(syncEvents[1]!.trigger).toBe('foreground');
    expect(syncEvents[1]!.scope).toBe('active-only');
    expect(syncEvents[1]!.diff.modifiedPaths).toEqual(['K/relax/CONTCAR']);

    watcher.stop();
  });

  it('uses Engine B active-only foreground probing with 3000ms throttling and zero scanDirectory calls', async () => {
    const clock = new FakeClock(20_000);
    const fakeWindow = new FakeEventTarget();
    const fakeDocument = new FakeEventTarget();
    let scanCalls = 0;
    let probeGetFileCalls = 0;

    const initialIndex = buildSnapshotIndex([
      { path: 'Mn/ISPIN2/dos/DOSCAR', size: 10_000, lastModified: 100 },
    ]);
    const virtualFiles: Record<string, VirtualFileMeta> = {
      'Mn/ISPIN2/dos/DOSCAR': { size: 10_000, lastModified: 100 },
    };

    const watcher = new ProjectFolderWatcher({
      source: {
        kind: 'directory',
        handle: makeVirtualDirHandle('VASP_CsPbBr3', virtualFiles, {
          onGetFile: () => {
            probeGetFileCalls += 1;
          },
        }),
      },
      projectName: 'VASP_CsPbBr3',
      initialIndex,
      clock,
      observerHost: {}, // No FileSystemObserver (e.g. Chrome Android)
      windowTarget: fakeWindow,
      documentTarget: fakeDocument,
      getActivePaths: () => ['Mn/ISPIN2/dos/DOSCAR'],
      scanDirectory: async () => {
        scanCalls += 1;
        return {
          index: initialIndex,
          rawFiles: [],
          skippedErrorCount: 0,
          ignoredLargeFileCount: 0,
        };
      },
      onSync: () => {},
    });

    const mode = await watcher.start();
    expect(mode).toBe('foreground');

    // Immediate focus/visibilitychange right after start() (e.g. picker dismiss on Android)
    // must be throttled by the initial 3000ms cooldown
    fakeWindow.emit('focus');
    fakeDocument.visibilityState = 'visible';
    fakeDocument.emit('visibilitychange');
    await flushMicrotasks();
    expect(probeGetFileCalls).toBe(0);
    expect(scanCalls).toBe(0);

    // Hidden visibility change should never trigger a probe even after cooldown
    clock.advanceBy(DEFAULT_FOREGROUND_THROTTLE_MS);
    fakeDocument.visibilityState = 'hidden';
    fakeDocument.emit('visibilitychange');
    await flushMicrotasks();
    expect(probeGetFileCalls).toBe(0);
    expect(scanCalls).toBe(0);

    // Becoming visible after cooldown triggers active-only probe #1 (never scanDirectory)
    fakeDocument.visibilityState = 'visible';
    fakeDocument.emit('visibilitychange');
    await flushMicrotasks();
    expect(probeGetFileCalls).toBe(1);
    expect(scanCalls).toBe(0);

    // Rapid focus & visibility events within 3000ms are throttled
    clock.advanceBy(1200);
    fakeWindow.emit('focus');
    clock.advanceBy(1500);
    fakeDocument.emit('visibilitychange');
    await flushMicrotasks();
    expect(probeGetFileCalls).toBe(1);
    expect(scanCalls).toBe(0);

    // Once total elapsed >= 3000ms, next focus triggers active-only probe #2 (still 0 scanDirectory)
    clock.advanceBy(DEFAULT_FOREGROUND_THROTTLE_MS - 2700);
    fakeWindow.emit('focus');
    await flushMicrotasks();
    expect(probeGetFileCalls).toBe(2);
    expect(scanCalls).toBe(0);

    watcher.stop();
  });

  it('checks ZIP handle size/lastModified on syncNow and re-reads Central Directory only when modified', async () => {
    const zipState = {
      size: 2048,
      lastModified: 1000,
      permission: 'granted' as FileSystemPermissionState,
    };
    const zipHandle = makeFakeZipFileHandle('VASP_CsPbBr3.zip', zipState);
    let readZipCalls = 0;
    let currentEntries: ZipIndexResult['entries'] = [
      {
        path: 'VASP_CsPbBr3/Sn/relax/CONTCAR',
        compressionMethod: 0,
        compressedSize: 400,
        uncompressedSize: 400,
        localHeaderOffset: 0,
        generalPurposeFlags: 0,
        crc32: 0,
        readable: true,
        unreadableReason: null,
      },
    ];

    const initialIndex = scanProjectFiles(
      [{ path: 'VASP_CsPbBr3/Sn/relax/CONTCAR', size: 400, lastModified: 1000 }],
      { projectName: 'VASP_CsPbBr3', sourceType: 'zip', projectId: 'zip-1', importedAt: 1000 },
    );

    const events: LiveFolderSyncEvent[] = [];
    const watcher = new ProjectFolderWatcher({
      source: { kind: 'zip-file', handle: zipHandle },
      projectName: 'VASP_CsPbBr3',
      initialIndex,
      initialZipSignature: { size: 2048, lastModified: 1000 },
      observerHost: {},
      windowTarget: null,
      documentTarget: null,
      readZip: async () => {
        readZipCalls += 1;
        return {
          entries: currentEntries,
          totalEntryCount: currentEntries.length,
          unreadableEntryCount: 0,
          skippedUnsafePathCount: 0,
        };
      },
      onSync: (ev) => events.push(ev),
    });

    await watcher.start();

    // Unchanged ZIP signature -> skips Central Directory read
    const unchanged = await watcher.syncNow();
    expect(unchanged?.hasChanges).toBe(false);
    expect(readZipCalls).toBe(0);

    // Disk ZIP modified (new lastModified + added DOSCAR) -> re-reads Central Directory
    zipState.size = 4096;
    zipState.lastModified = 2000;
    currentEntries = [
      ...currentEntries,
      {
        path: 'VASP_CsPbBr3/Sn/dos/DOSCAR',
        compressionMethod: 0,
        compressedSize: 900,
        uncompressedSize: 900,
        localHeaderOffset: 500,
        generalPurposeFlags: 0,
        crc32: 0,
        readable: true,
        unreadableReason: null,
      },
    ];

    const changed = await watcher.syncNow();
    expect(readZipCalls).toBe(1);
    expect(changed?.hasChanges).toBe(true);
    expect(changed?.diff.addedPaths).toEqual(['Sn/dos/DOSCAR']);
    expect(changed?.diff.modifiedPaths).toEqual(['Sn/relax/CONTCAR']);
    expect(changed?.zipEntriesByPath?.has('VASP_CsPbBr3/Sn/dos/DOSCAR')).toBe(true);

    watcher.stop();
  });

  it('pauses watcher and downgrades permission state to prompt on NotAllowedError without clearing tree', async () => {
    let permission: FileSystemPermissionState = 'granted';
    const permissionLostReasons: string[] = [];
    const syncEvents: LiveFolderSyncEvent[] = [];
    const initialIndex = buildSnapshotIndex([
      { path: 'Sn/relax/CONTCAR', size: 1000, lastModified: 100 },
    ]);

    let throwPermissionError = false;
    const watcher = new ProjectFolderWatcher({
      source: {
        kind: 'directory',
        handle: makeFakeDirHandle('VASP_CsPbBr3', () => permission),
      },
      projectName: 'VASP_CsPbBr3',
      initialIndex,
      observerHost: {},
      windowTarget: new FakeEventTarget(),
      documentTarget: new FakeEventTarget(),
      scanDirectory: async () => {
        if (throwPermissionError) {
          const err = new Error('Permission revoked');
          err.name = 'NotAllowedError';
          throw err;
        }
        return {
          index: initialIndex,
          rawFiles: [],
          skippedErrorCount: 0,
          ignoredLargeFileCount: 0,
        };
      },
      onSync: (ev) => syncEvents.push(ev),
      onPermissionLost: (reason) => permissionLostReasons.push(reason),
    });

    await watcher.start();
    expect(watcher.isRunning()).toBe(true);

    // Trigger NotAllowedError during sync -> pauses watcher & notifies permission loss
    throwPermissionError = true;
    const res = await watcher.syncNow();
    expect(res).toBeNull();
    expect(watcher.isRunning()).toBe(false);
    expect(watcher.getMode()).toBe('inactive');
    expect(permissionLostReasons).toEqual(['not-allowed']);
    // Existing tree was never overwritten with an empty index
    expect(syncEvents).toHaveLength(0);

    // Also verify revoked queryPermission on start
    permission = 'prompt';
    const watcher2 = new ProjectFolderWatcher({
      source: {
        kind: 'directory',
        handle: makeFakeDirHandle('VASP_CsPbBr3', () => permission),
      },
      projectName: 'VASP_CsPbBr3',
      initialIndex,
      observerHost: {},
      windowTarget: null,
      documentTarget: null,
      onSync: () => {},
      onPermissionLost: (reason) => permissionLostReasons.push(reason),
    });

    const startMode = await watcher2.start();
    expect(startMode).toBe('inactive');
    expect(permissionLostReasons).toEqual(['not-allowed', 'revoked']);
  });

  it('produces non-disruptive staleActiveResource prioritized by activeView without clearing state', () => {
    const bothChangedDiff = {
      addedPaths: ['Rb/relax/CONTCAR'],
      removedPaths: [],
      modifiedPaths: ['Sn/dos/DOSCAR', 'Sn/relax/CONTCAR'],
      hasTreeStructuralChange: true,
    };

    // Unrelated change -> null
    expect(
      detectStaleActiveResource(bothChangedDiff, {
        activeView: 'structure',
        structureFilePath: 'K/relax/CONTCAR',
        structureLabel: 'K/relax/CONTCAR',
        electronicSourcePaths: ['K/band/EIGENVAL', 'K/dos/DOSCAR'],
        electronicLabel: 'K',
      }),
    ).toBeNull();

    // Both hit + activeView === 'electronic' -> prioritizes electronic
    const electronicPriority = detectStaleActiveResource(bothChangedDiff, {
      activeView: 'electronic',
      structureFilePath: 'Sn/relax/CONTCAR',
      structureLabel: 'Sn/relax/CONTCAR',
      electronicSourcePaths: ['Sn/band/EIGENVAL', 'Sn/dos/DOSCAR'],
      electronicLabel: 'Sn',
    });
    expect(electronicPriority).toEqual({
      target: 'electronic',
      label: 'Sn',
      paths: ['Sn/dos/DOSCAR'],
      isRemoved: false,
    });

    // Both hit + activeView === 'structure' (or omitted) -> prioritizes structure
    const structurePriority = detectStaleActiveResource(bothChangedDiff, {
      structureFilePath: 'Sn/relax/CONTCAR',
      structureLabel: 'Sn/relax/CONTCAR',
      electronicSourcePaths: ['Sn/band/EIGENVAL', 'Sn/dos/DOSCAR'],
      electronicLabel: 'Sn',
    });
    expect(structurePriority).toEqual({
      target: 'structure',
      label: 'Sn/relax/CONTCAR',
      paths: ['Sn/relax/CONTCAR'],
      isRemoved: false,
    });

    // Removal flag detection
    const removedDiff = {
      addedPaths: [],
      removedPaths: ['Sn/dos/DOSCAR'],
      modifiedPaths: [],
      hasTreeStructuralChange: true,
    };
    const removedHit = detectStaleActiveResource(removedDiff, {
      activeView: 'electronic',
      structureFilePath: 'K/relax/CONTCAR',
      electronicSourcePaths: ['Sn/band/EIGENVAL', 'Sn/dos/DOSCAR'],
      electronicLabel: 'Sn',
    });
    expect(removedHit).toEqual({
      target: 'electronic',
      label: 'Sn',
      paths: ['Sn/dos/DOSCAR'],
      isRemoved: true,
    });
  });

  it('persists groupOverrides and refreshed index in project meta without wiping cached files', async () => {
    const backend = createMemoryProjectStorage();
    const initialIndex = buildSnapshotIndex([
      { path: 'Sn/relax/CONTCAR', size: 120, lastModified: 100 },
      { path: 'Sn/band/EIGENVAL', size: 300, lastModified: 100 },
      { path: 'Sn/dos/DOSCAR', size: 400, lastModified: 100 },
      { path: 'Rb/relax/CONTCAR', size: 115, lastModified: 100 },
    ]);

    await savePersistedProject(
      {
        index: initialIndex,
        referenceNodeId: 'Sn/relax',
        expandedNodeIds: ['Sn'],
        activeNodeId: 'Sn/relax',
        groupOverrides: {
          Sn: { fermiNodeId: 'Sn/relax' },
        },
      },
      new Map([['Sn/relax/CONTCAR', 'CONTCAR_TEXT']]),
      { backend },
    );

    const updatedIndex = buildSnapshotIndex([
      { path: 'Sn/relax/CONTCAR', size: 120, lastModified: 100 },
      { path: 'Sn/band/EIGENVAL', size: 300, lastModified: 100 },
      { path: 'Sn/dos/DOSCAR', size: 400, lastModified: 100 },
      { path: 'Rb/relax/CONTCAR', size: 115, lastModified: 100 },
      { path: 'K/relax/CONTCAR', size: 110, lastModified: 200 },
    ]);

    await updatePersistedProjectUiState(
      {
        index: updatedIndex,
        groupOverrides: {
          Sn: { dosNodeId: 'Sn/dos', fermiNodeId: 'Sn/relax' },
        },
      },
      { backend },
    );

    const loaded = await loadPersistedProject({ backend });
    expect(loaded.state?.groupOverrides).toEqual({
      Sn: { dosNodeId: 'Sn/dos', fermiNodeId: 'Sn/relax' },
    });
    expect(loaded.state?.index.calculationCount).toBe(updatedIndex.calculationCount);
    expect(loaded.state?.referenceNodeId).toBe('Sn/relax');
    expect(loaded.state?.expandedNodeIds).toEqual(['Sn']);

    // Existing cached structure file remains untouched
    const cachedText = await loadCachedProjectFile('Sn/relax/CONTCAR', { backend });
    expect(cachedText).toBe('CONTCAR_TEXT');
  });

  it('handles sizeKnown === false without false-positive modifiedPaths in diffProjectSnapshots', () => {
    const fastScanA = scanProjectFiles(
      [
        { path: 'K/relax/CONTCAR', size: 0, sizeKnown: false },
        { path: 'Sn/relax/CONTCAR', size: 0, sizeKnown: false },
        { path: 'Sn/dos/DOSCAR', size: 0, sizeKnown: false },
      ],
      { projectName: 'VASP', sourceType: 'folder', projectId: 'p1', importedAt: 100 },
    );

    const fastScanB = scanProjectFiles(
      [
        { path: 'K/relax/CONTCAR', size: 0, sizeKnown: false },
        { path: 'Sn/relax/CONTCAR', size: 0, sizeKnown: false },
        { path: 'Sn/dos/DOSCAR', size: 0, sizeKnown: false },
        { path: 'Rb/relax/CONTCAR', size: 0, sizeKnown: false },
      ],
      { projectName: 'VASP', sourceType: 'folder', projectId: 'p1', importedAt: 100 },
    );

    // Two unprobed scans only report structural additions/deletions, never spurious modifiedPaths
    const diffFast = diffProjectSnapshots(fastScanA, fastScanB);
    expect(diffFast.addedPaths).toEqual(['Rb/relax/CONTCAR']);
    expect(diffFast.removedPaths).toEqual([]);
    expect(diffFast.modifiedPaths).toEqual([]);

    // First-time probing transitions sizeKnown: false -> true without false-positive modifiedPaths
    const probedOnce = scanProjectFiles(
      [
        { path: 'K/relax/CONTCAR', size: 0, sizeKnown: false },
        { path: 'Sn/relax/CONTCAR', size: 1200, sizeKnown: true, lastModified: 500 },
        { path: 'Sn/dos/DOSCAR', size: 0, sizeKnown: false },
        { path: 'Rb/relax/CONTCAR', size: 0, sizeKnown: false },
      ],
      { projectName: 'VASP', sourceType: 'folder', projectId: 'p1', importedAt: 100 },
    );
    const diffHydrate = diffProjectSnapshots(fastScanB, probedOnce);
    expect(diffHydrate.modifiedPaths).toEqual([]);

    // Subsequent change on probed file IS accurately flagged as modified
    const probedChanged = scanProjectFiles(
      [
        { path: 'K/relax/CONTCAR', size: 0, sizeKnown: false },
        { path: 'Sn/relax/CONTCAR', size: 1350, sizeKnown: true, lastModified: 900 },
        { path: 'Sn/dos/DOSCAR', size: 0, sizeKnown: false },
        { path: 'Rb/relax/CONTCAR', size: 0, sizeKnown: false },
      ],
      { projectName: 'VASP', sourceType: 'folder', projectId: 'p1', importedAt: 100 },
    );
    const diffModified = diffProjectSnapshots(probedOnce, probedChanged);
    expect(diffModified.modifiedPaths).toEqual(['Sn/relax/CONTCAR']);
  });

  it('probes only active files directly on Engine B foreground sync without scanDirectory and emits staleActiveResource on modification', async () => {
    const clock = new FakeClock(30_000);
    const fakeWindow = new FakeEventTarget();
    const fakeDocument = new FakeEventTarget();

    // Initial fast scan had zero getFile() calls (all sizeKnown: false)
    const initialFastIndex = scanProjectFiles(
      [
        { path: 'Sn/relax/CONTCAR', size: 0, sizeKnown: false },
        { path: 'Sn/dos/DOSCAR', size: 0, sizeKnown: false },
        { path: 'K/relax/CONTCAR', size: 0, sizeKnown: false },
      ],
      { projectName: 'VASP', sourceType: 'folder', projectId: 'p-fast', importedAt: 1000 },
    );

    const diskMeta: Record<string, VirtualFileMeta> = {
      'Sn/relax/CONTCAR': { size: 1024, lastModified: 500 },
      'Sn/dos/DOSCAR': { size: 8192, lastModified: 500 },
      'K/relax/CONTCAR': { size: 900, lastModified: 500 },
    };

    const probedPaths: string[] = [];
    let scanCalls = 0;
    const syncEvents: LiveFolderSyncEvent[] = [];

    const watcher = new ProjectFolderWatcher({
      source: {
        kind: 'directory',
        handle: makeVirtualDirHandle('VASP', diskMeta, {
          onGetFile: (p) => probedPaths.push(p),
        }),
      },
      projectName: 'VASP',
      initialIndex: initialFastIndex,
      clock,
      observerHost: {},
      windowTarget: fakeWindow,
      documentTarget: fakeDocument,
      getActivePaths: () => ['Sn/relax/CONTCAR', 'Sn/dos/DOSCAR'],
      scanDirectory: async () => {
        scanCalls += 1;
        return {
          index: initialFastIndex,
          rawFiles: [],
          skippedErrorCount: 0,
          ignoredLargeFileCount: 0,
        };
      },
      onSync: (ev) => syncEvents.push(ev),
    });

    await watcher.start();
    // Simulate workspace opening Sn/relax/CONTCAR and recording its known File stat
    watcher.recordKnownFileStat('Sn/relax/CONTCAR', 1024, 500);

    // Immediate focus right after start() must be throttled
    fakeWindow.emit('focus');
    await flushMicrotasks();
    expect(probedPaths).toEqual([]);
    expect(scanCalls).toBe(0);

    // Disk modifies Sn/relax/CONTCAR in place while user is in another app
    diskMeta['Sn/relax/CONTCAR'] = { size: 1280, lastModified: 1500 };

    clock.advanceBy(DEFAULT_FOREGROUND_THROTTLE_MS);
    fakeWindow.emit('focus');
    await flushMicrotasks();

    // Only active paths were probed via direct getFile(); scanDirectory was never called
    expect(scanCalls).toBe(0);
    expect([...probedPaths].sort()).toEqual(['Sn/dos/DOSCAR', 'Sn/relax/CONTCAR']);
    expect(syncEvents).toHaveLength(1);
    expect(syncEvents[0]!.scope).toBe('active-only');
    expect(syncEvents[0]!.trigger).toBe('foreground');
    // Sn/dos/DOSCAR silently hydrated baseline without false positive; Sn/relax/CONTCAR flagged
    expect(syncEvents[0]!.diff.modifiedPaths).toEqual(['Sn/relax/CONTCAR']);

    const stale = detectStaleActiveResource(syncEvents[0]!.diff, {
      activeView: 'structure',
      structureFilePath: 'Sn/relax/CONTCAR',
      structureLabel: 'Sn/relax/CONTCAR',
      electronicSourcePaths: ['Sn/dos/DOSCAR'],
      electronicLabel: 'Sn',
    });
    expect(stale).toEqual({
      target: 'structure',
      label: 'Sn/relax/CONTCAR',
      paths: ['Sn/relax/CONTCAR'],
      isRemoved: false,
    });

    // Next foreground return with no disk changes must NOT emit onSync (preserves lastSyncedAt)
    clock.advanceBy(DEFAULT_FOREGROUND_THROTTLE_MS);
    fakeWindow.emit('focus');
    await flushMicrotasks();
    expect(scanCalls).toBe(0);
    expect(syncEvents).toHaveLength(1);

    watcher.stop();
  });

  it('returns early with zero getFile and zero scanDirectory calls when getActivePaths is empty on Engine B foreground', async () => {
    const clock = new FakeClock(35_000);
    const fakeWindow = new FakeEventTarget();
    const fakeDocument = new FakeEventTarget();

    const initialIndex = buildSnapshotIndex([
      { path: 'Sn/relax/CONTCAR', size: 1024, lastModified: 500 },
    ]);
    let getFileCalls = 0;
    let scanCalls = 0;
    const syncEvents: LiveFolderSyncEvent[] = [];

    const watcher = new ProjectFolderWatcher({
      source: {
        kind: 'directory',
        handle: makeVirtualDirHandle(
          'VASP',
          { 'Sn/relax/CONTCAR': { size: 2048, lastModified: 999 } },
          {
            onGetFile: () => {
              getFileCalls += 1;
            },
          },
        ),
      },
      projectName: 'VASP',
      initialIndex,
      clock,
      observerHost: {},
      windowTarget: fakeWindow,
      documentTarget: fakeDocument,
      getActivePaths: () => [],
      scanDirectory: async () => {
        scanCalls += 1;
        return {
          index: initialIndex,
          rawFiles: [],
          skippedErrorCount: 0,
          ignoredLargeFileCount: 0,
        };
      },
      onSync: (ev) => syncEvents.push(ev),
    });

    await watcher.start();
    clock.advanceBy(DEFAULT_FOREGROUND_THROTTLE_MS);
    fakeWindow.emit('focus');
    await flushMicrotasks();

    expect(getFileCalls).toBe(0);
    expect(scanCalls).toBe(0);
    expect(syncEvents).toHaveLength(0);

    watcher.stop();
  });

  it('reports removedPaths and isRemoved staleActiveResource on NotFoundError while preserving existing tree in active-only mode', async () => {
    const clock = new FakeClock(40_000);
    const fakeWindow = new FakeEventTarget();
    const fakeDocument = new FakeEventTarget();

    const initialIndex = buildSnapshotIndex([
      { path: 'Sn/relax/CONTCAR', size: 1024, lastModified: 500 },
      { path: 'K/relax/CONTCAR', size: 900, lastModified: 500 },
    ]);
    const diskMeta: Record<string, VirtualFileMeta> = {
      'Sn/relax/CONTCAR': { size: 1024, lastModified: 500 },
      'K/relax/CONTCAR': { size: 900, lastModified: 500 },
    };
    let scanCalls = 0;
    const syncEvents: LiveFolderSyncEvent[] = [];

    const watcher = new ProjectFolderWatcher({
      source: {
        kind: 'directory',
        handle: makeVirtualDirHandle('VASP', diskMeta),
      },
      projectName: 'VASP',
      initialIndex,
      clock,
      observerHost: {},
      windowTarget: fakeWindow,
      documentTarget: fakeDocument,
      getActivePaths: () => ['Sn/relax/CONTCAR'],
      scanDirectory: async () => {
        scanCalls += 1;
        return {
          index: initialIndex,
          rawFiles: [],
          skippedErrorCount: 0,
          ignoredLargeFileCount: 0,
        };
      },
      onSync: (ev) => syncEvents.push(ev),
    });

    await watcher.start();

    // Remove the active file from disk
    delete diskMeta['Sn/relax/CONTCAR'];

    clock.advanceBy(DEFAULT_FOREGROUND_THROTTLE_MS);
    fakeWindow.emit('focus');
    await flushMicrotasks();

    expect(scanCalls).toBe(0);
    expect(syncEvents).toHaveLength(1);
    expect(syncEvents[0]!.scope).toBe('active-only');
    expect(syncEvents[0]!.hasChanges).toBe(true);
    expect(syncEvents[0]!.diff.removedPaths).toEqual(['Sn/relax/CONTCAR']);
    expect(syncEvents[0]!.diff.hasTreeStructuralChange).toBe(false);
    // Sidebar tree snapshot stays intact until manual full syncNow()
    expect(syncEvents[0]!.nextIndex).toBe(initialIndex);

    const stale = detectStaleActiveResource(syncEvents[0]!.diff, {
      activeView: 'structure',
      structureFilePath: 'Sn/relax/CONTCAR',
      structureLabel: 'Sn/relax/CONTCAR',
      electronicSourcePaths: [],
      electronicLabel: null,
    });
    expect(stale).toEqual({
      target: 'structure',
      label: 'Sn/relax/CONTCAR',
      paths: ['Sn/relax/CONTCAR'],
      isRemoved: true,
    });

    watcher.stop();
  });

  it('skips foreground active-only probe while manual full syncNow is in flight, and manual syncNow still runs full directory scan', async () => {
    const clock = new FakeClock(45_000);
    const fakeWindow = new FakeEventTarget();
    const fakeDocument = new FakeEventTarget();

    const initialIndex = buildSnapshotIndex([
      { path: 'Sn/relax/CONTCAR', size: 1024, lastModified: 500 },
      { path: 'K/relax/CONTCAR', size: 900, lastModified: 500 },
    ]);
    const expandedIndex = buildSnapshotIndex([
      { path: 'Sn/relax/CONTCAR', size: 1024, lastModified: 500 },
      { path: 'K/relax/CONTCAR', size: 900, lastModified: 500 },
      { path: 'Rb/relax/CONTCAR', size: 1100, lastModified: 700 },
    ]);

    let probeGetFileCalls = 0;
    let scanCalls = 0;
    let resolveFullScan: (() => void) | null = null;
    const syncEvents: LiveFolderSyncEvent[] = [];

    const watcher = new ProjectFolderWatcher({
      source: {
        kind: 'directory',
        handle: makeVirtualDirHandle(
          'VASP',
          {
            'Sn/relax/CONTCAR': { size: 1024, lastModified: 500 },
            'K/relax/CONTCAR': { size: 900, lastModified: 500 },
          },
          {
            onGetFile: () => {
              probeGetFileCalls += 1;
            },
          },
        ),
      },
      projectName: 'VASP',
      initialIndex,
      clock,
      observerHost: {},
      windowTarget: fakeWindow,
      documentTarget: fakeDocument,
      getActivePaths: () => ['Sn/relax/CONTCAR'],
      scanDirectory: async () => {
        scanCalls += 1;
        await new Promise<void>((resolve) => {
          resolveFullScan = resolve;
        });
        return {
          index: expandedIndex,
          rawFiles: [],
          skippedErrorCount: 0,
          ignoredLargeFileCount: 0,
        };
      },
      onSync: (ev) => syncEvents.push(ev),
    });

    await watcher.start();

    // Advance past initial cooldown, then kick off a slow manual full syncNow()
    clock.advanceBy(DEFAULT_FOREGROUND_THROTTLE_MS);
    const manualSyncPromise = watcher.syncNow();
    await flushMicrotasks(2);
    expect(scanCalls).toBe(1);

    // While manual full sync is in flight, foreground focus must be skipped cleanly
    fakeWindow.emit('focus');
    await flushMicrotasks();
    expect(probeGetFileCalls).toBe(0);

    // Complete manual full sync and verify tree-wide addition is captured
    resolveFullScan!();
    const manualEvent = await manualSyncPromise;
    expect(manualEvent).not.toBeNull();
    expect(manualEvent!.scope).toBe('full');
    expect(manualEvent!.trigger).toBe('manual');
    expect(manualEvent!.diff.addedPaths).toEqual(['Rb/relax/CONTCAR']);
    expect(manualEvent!.diff.hasTreeStructuralChange).toBe(true);
    expect(syncEvents).toHaveLength(1);
    expect(syncEvents[0]!.scope).toBe('full');

    watcher.stop();
  });

  it('passes both observer changed paths and active paths in probePaths on Engine A rescan', async () => {
    const clock = new FakeClock(50_000);
    let observerCb: FileSystemObserverCallbackLike | null = null;
    class MockObserver implements FileSystemObserverInstanceLike {
      constructor(cb: FileSystemObserverCallbackLike) {
        observerCb = cb;
      }
      async observe(): Promise<void> {}
      disconnect(): void {}
    }

    const initialIndex = scanProjectFiles(
      [
        { path: 'Sn/relax/CONTCAR', size: 0, sizeKnown: false },
        { path: 'K/dos/DOSCAR', size: 0, sizeKnown: false },
      ],
      { projectName: 'VASP', sourceType: 'folder', projectId: 'p-obs', importedAt: 1000 },
    );

    const probedCalls: string[][] = [];
    const syncEvents: LiveFolderSyncEvent[] = [];
    const watcher = new ProjectFolderWatcher({
      source: { kind: 'directory', handle: makeFakeDirHandle('VASP') },
      projectName: 'VASP',
      initialIndex,
      clock,
      observerHost: { FileSystemObserver: MockObserver },
      windowTarget: null,
      documentTarget: null,
      getActivePaths: () => ['Sn/relax/CONTCAR'],
      scanDirectory: async (_handle, opts) => {
        probedCalls.push(Array.from(opts?.probePaths ?? []).sort());
        return {
          index: initialIndex,
          rawFiles: [],
          skippedErrorCount: 0,
          ignoredLargeFileCount: 0,
        };
      },
      onSync: (ev) => syncEvents.push(ev),
    });

    await watcher.start();
    observerCb!(
      [{ type: 'modified', relativePathComponents: ['K', 'dos', 'DOSCAR'] }],
      {} as FileSystemObserverInstanceLike,
    );
    clock.advanceBy(DEFAULT_OBSERVER_DEBOUNCE_MS);
    await flushMicrotasks();

    expect(probedCalls).toEqual([['K/dos/DOSCAR', 'Sn/relax/CONTCAR']]);
    expect(syncEvents).toHaveLength(1);
    expect(syncEvents[0]!.scope).toBe('full');
    watcher.stop();
  });

  it('forwards onScanProgress to scanDirectory during manual full syncNow', async () => {
    const initialIndex = buildSnapshotIndex([
      { path: 'Sn/relax/CONTCAR', size: 1200, lastModified: 100 },
    ]);
    const progressUpdates: Array<{ phase: string; scannedDirs: number; scannedFiles: number }> = [];

    const watcher = new ProjectFolderWatcher({
      source: { kind: 'directory', handle: makeFakeDirHandle('VASP_CsPbBr3') },
      projectName: 'VASP_CsPbBr3',
      initialIndex,
      observerHost: {},
      windowTarget: null,
      documentTarget: null,
      onScanProgress: (progress) => {
        progressUpdates.push({
          phase: progress.phase,
          scannedDirs: progress.scannedDirs,
          scannedFiles: progress.scannedFiles,
        });
      },
      scanDirectory: async (_handle, opts) => {
        opts?.onProgress?.({
          phase: 'walking',
          scannedDirs: 4,
          scannedFiles: 18,
          probedFiles: 0,
          totalProbeFiles: 0,
        });
        return {
          index: initialIndex,
          rawFiles: [],
          skippedErrorCount: 0,
          ignoredLargeFileCount: 0,
        };
      },
      onSync: () => {},
    });

    await watcher.start();
    await watcher.syncNow();
    expect(progressUpdates).toEqual([
      { phase: 'walking', scannedDirs: 4, scannedFiles: 18 },
    ]);
    watcher.stop();
  });

  it('suppresses onSync and resolves null when stop() is called during an in-flight manual syncNow', async () => {
    const initialIndex = buildSnapshotIndex([
      { path: 'Sn/relax/CONTCAR', size: 1200, lastModified: 100 },
    ]);
    const nextIndex = buildSnapshotIndex([
      { path: 'Sn/relax/CONTCAR', size: 1400, lastModified: 200 },
    ]);
    let resolveScan!: () => void;
    const syncEvents: LiveFolderSyncEvent[] = [];

    const watcher = new ProjectFolderWatcher({
      source: { kind: 'directory', handle: makeFakeDirHandle('VASP_CsPbBr3') },
      projectName: 'VASP_CsPbBr3',
      initialIndex,
      observerHost: {},
      windowTarget: null,
      documentTarget: null,
      scanDirectory: async () => {
        await new Promise<void>((resolve) => {
          resolveScan = resolve;
        });
        return {
          index: nextIndex,
          rawFiles: [],
          skippedErrorCount: 0,
          ignoredLargeFileCount: 0,
        };
      },
      onSync: (ev) => syncEvents.push(ev),
    });

    await watcher.start();
    const manualPromise = watcher.syncNow();
    await flushMicrotasks(2);

    // Stop watcher before scan resolves (simulating clearProject / unmount)
    watcher.stop();
    resolveScan();

    const result = await manualPromise;
    expect(result).toBeNull();
    expect(syncEvents).toHaveLength(0);
  });

  it('drains queued sync requests via iterative while loop without dropping follow-up changes', async () => {
    const initialIndex = buildSnapshotIndex([
      { path: 'Sn/relax/CONTCAR', size: 1000, lastModified: 100 },
    ]);
    const secondIndex = buildSnapshotIndex([
      { path: 'Sn/relax/CONTCAR', size: 1100, lastModified: 200 },
    ]);
    const thirdIndex = buildSnapshotIndex([
      { path: 'Sn/relax/CONTCAR', size: 1200, lastModified: 300 },
    ]);

    const resolvers: Array<() => void> = [];
    const resultsQueue = [secondIndex, thirdIndex];
    let scanCalls = 0;
    const syncEvents: LiveFolderSyncEvent[] = [];

    const watcher = new ProjectFolderWatcher({
      source: { kind: 'directory', handle: makeFakeDirHandle('VASP_CsPbBr3') },
      projectName: 'VASP_CsPbBr3',
      initialIndex,
      observerHost: {},
      windowTarget: null,
      documentTarget: null,
      scanDirectory: async () => {
        const callIndex = scanCalls++;
        await new Promise<void>((resolve) => {
          resolvers.push(resolve);
        });
        return {
          index: resultsQueue[callIndex] ?? thirdIndex,
          rawFiles: [],
          skippedErrorCount: 0,
          ignoredLargeFileCount: 0,
        };
      },
      onSync: (ev) => syncEvents.push(ev),
    });

    await watcher.start();
    const firstPromise = watcher.syncNow();
    await flushMicrotasks(2);
    expect(scanCalls).toBe(1);

    // Queue follow-up manual syncs while first is in flight
    const secondPromise = watcher.syncNow();
    const thirdPromise = watcher.syncNow();
    await flushMicrotasks(2);
    expect(scanCalls).toBe(1);

    // Finish first scan -> drain loop starts second scan immediately
    resolvers.shift()?.();
    await flushMicrotasks(6);
    expect(scanCalls).toBe(2);

    // Finish second scan -> queue is drained cleanly
    resolvers.shift()?.();
    await Promise.all([firstPromise, secondPromise, thirdPromise]);
    expect(scanCalls).toBe(2);
    expect(syncEvents).toHaveLength(2);
    expect(syncEvents[1]!.nextIndex).toBe(thirdIndex);

    watcher.stop();
  });

  it('propagates FileSystemObserver WAVECAR overwrites into diff.modifiedPaths with zero false positives on sizeKnown === false scans', async () => {
    // 1. Two fast-scan snapshots with sizeKnown: false WAVECAR produce zero false-positive changes
    const prevIndex = scanProjectFiles(
      [
        { path: 'Study/Sn/band/POSCAR', size: 0, sizeKnown: false },
        { path: 'Study/Sn/band/EIGENVAL', size: 0, sizeKnown: false },
        { path: 'Study/Sn/band/WAVECAR', size: 0, sizeKnown: false },
      ],
      { projectName: 'Study', sourceType: 'folder', projectId: 'wavecar-sync-1', importedAt: 1000 },
    );
    const nextIndex = scanProjectFiles(
      [
        { path: 'Study/Sn/band/POSCAR', size: 0, sizeKnown: false },
        { path: 'Study/Sn/band/EIGENVAL', size: 0, sizeKnown: false },
        { path: 'Study/Sn/band/WAVECAR', size: 0, sizeKnown: false },
      ],
      { projectName: 'Study', sourceType: 'folder', projectId: 'wavecar-sync-1', importedAt: 2000 },
    );

    const baseDiff = diffProjectSnapshots(prevIndex, nextIndex);
    expect(baseDiff.addedPaths).toEqual([]);
    expect(baseDiff.removedPaths).toEqual([]);
    expect(baseDiff.modifiedPaths).toEqual([]);
    expect(baseDiff.hasTreeStructuralChange).toBe(false);

    // 2. mergeObserverWavecarChanges resolves both unwrapped relativePath and raw sourcePath
    const mergedFromSourcePath = mergeObserverWavecarChanges(
      baseDiff,
      new Set(['Study/Sn/band/WAVECAR']),
      nextIndex,
    );
    expect(mergedFromSourcePath.hasTreeStructuralChange).toBe(false);
    expect(mergedFromSourcePath.modifiedPaths).toEqual(['Sn/band/WAVECAR']);

    // 3. End-to-end watcher emits WAVECAR in diff.modifiedPaths on observer overwrite with zero getFile() calls
    const clock = new FakeClock(3000);
    let observerCallback: FileSystemObserverCallbackLike | null = null;
    class MockObserver implements FileSystemObserverInstanceLike {
      constructor(cb: FileSystemObserverCallbackLike) {
        observerCallback = cb;
      }
      async observe(): Promise<void> {}
      disconnect(): void {}
    }

    const syncEvents: LiveFolderSyncEvent[] = [];
    const seenProbePaths: Array<Iterable<string> | undefined> = [];
    const watcher = new ProjectFolderWatcher({
      source: { kind: 'directory', handle: makeFakeDirHandle('Study') },
      projectName: 'Study',
      initialIndex: prevIndex,
      clock,
      observerHost: { FileSystemObserver: MockObserver },
      windowTarget: null,
      documentTarget: null,
      scanDirectory: async (_handle, options) => {
        seenProbePaths.push(options?.probePaths);
        return {
          index: nextIndex,
          rawFiles: [],
          skippedErrorCount: 0,
          ignoredLargeFileCount: 0,
        };
      },
      onSync: (ev) => syncEvents.push(ev),
    });

    await watcher.start();
    observerCallback!(
      [{ type: 'modified', relativePathComponents: ['Study', 'Sn', 'band', 'WAVECAR'] }],
      {} as FileSystemObserverInstanceLike,
    );
    clock.advanceBy(DEFAULT_OBSERVER_DEBOUNCE_MS);
    await flushMicrotasks(4);

    expect(syncEvents).toHaveLength(1);
    expect(syncEvents[0]!.diff.hasTreeStructuralChange).toBe(false);
    expect(syncEvents[0]!.diff.modifiedPaths).toEqual(['Sn/band/WAVECAR']);
    // Even if passed to scanDirectory, directoryWalker never calls getFile() on WAVECAR
    expect(seenProbePaths).toHaveLength(1);
    watcher.stop();
  });
});
