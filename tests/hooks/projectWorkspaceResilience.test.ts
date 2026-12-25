import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translate } from '../../src/i18n';
import {
  ProjectFolderWatcher,
  createMemoryProjectStorage,
  loadCachedProjectFile,
  savePersistedProject,
  scanProjectFiles,
  type FileSystemDirectoryHandleLike,
  type FileSystemFileHandleLike,
  type FileSystemFileLike,
  type FileSystemHandleLike,
  type FileSystemPermissionState,
  type FocusEventTargetLike,
  type LiveFolderSyncEvent,
  type PersistedProjectState,
  type ProjectStorageBackend,
  type ProjectTreeNode,
  type VisibilityEventTargetLike,
  type WatcherClockLike,
} from '../../src/project';
import {
  createEmptyElectronicTabsState,
  createInitialWorkspaceTabsState,
  useProjectWorkspace,
  type UseElectronicWorkspaceReturn,
  type UseProjectWorkspaceOptions,
  type UseProjectWorkspaceReturn,
} from '../../src/hooks';
import { collectDefaultExpandedIds } from '../../src/hooks/project/projectWorkspaceHelpers';
import {
  useProjectElectronicBridge,
  type WorkspaceMainView,
} from '../../src/hooks/useProjectElectronicBridge';
import { createDeferred, flushMicrotasks, type Deferred } from '../helpers/deferred';
import {
  act,
  installTestDomGlobals,
  renderHook,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

const POSCAR_OLD = [
  'OLD_CELL',
  '1.0',
  '5.0 0.0 0.0',
  '0.0 5.0 0.0',
  '0.0 0.0 5.0',
  'Cu',
  '1',
  'Direct',
  '0.0 0.0 0.0',
].join('\n');

const POSCAR_NEW = [
  'NEW_CELL',
  '1.0',
  '5.87 0.0 0.0',
  '0.0 5.87 0.0',
  '0.0 0.0 5.87',
  'Pb',
  '1',
  'Direct',
  '0.5 0.5 0.5',
].join('\n');

const POSCAR_UPDATED_ON_DISK = [
  'UPDATED_ON_DISK',
  '1.0',
  '6.10 0.0 0.0',
  '0.0 6.10 0.0',
  '0.0 0.0 6.10',
  'Pb',
  '1',
  'Direct',
  '0.25 0.25 0.25',
].join('\n');

class FakeClock implements WatcherClockLike {
  private currentMs = 10_000;
  private nextId = 1;
  private readonly timers = new Map<number, { fireAt: number; cb: () => void }>();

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
}

class FakeEventTarget implements FocusEventTargetLike, VisibilityEventTargetLike {
  visibilityState = 'visible';
  private readonly listeners = new Map<string, Set<() => void>>();

  addEventListener(type: string, listener: () => void): void {
    let bucket = this.listeners.get(type);
    if (!bucket) {
      bucket = new Set();
      this.listeners.set(type, bucket);
    }
    bucket.add(listener);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }
}

interface MutableVirtualFile {
  content: string;
  lastModified: number;
}

function makeFakeFileObject(name: string, content: string, lastModified: number): FileSystemFileLike {
  const bytes = new TextEncoder().encode(content);
  return {
    name,
    size: bytes.byteLength,
    lastModified,
    async text(): Promise<string> {
      return content;
    },
    async arrayBuffer(): Promise<ArrayBuffer> {
      return bytes.slice().buffer;
    },
    slice(start = 0, end = bytes.byteLength) {
      const sub = bytes.slice(Math.max(0, start), Math.min(bytes.byteLength, end));
      return {
        async arrayBuffer(): Promise<ArrayBuffer> {
          return sub.buffer;
        },
        async text(): Promise<string> {
          return new TextDecoder('utf-8').decode(sub);
        },
      };
    },
  };
}

function createVirtualDirHandle(
  rootName: string,
  initialFiles: Record<string, MutableVirtualFile>,
): {
  readonly handle: FileSystemDirectoryHandleLike;
  readonly files: Map<string, MutableVirtualFile>;
  setPermission: (state: FileSystemPermissionState) => void;
  setRequestPermissionGate: (gate: Deferred<FileSystemPermissionState> | null) => void;
  setScanGate: (gate: Deferred<void> | null) => void;
  getScanStartCount: () => number;
} {
  const files = new Map<string, MutableVirtualFile>(Object.entries(initialFiles));
  let permission: FileSystemPermissionState = 'granted';
  let requestPermissionGate: Deferred<FileSystemPermissionState> | null = null;
  let scanGate: Deferred<void> | null = null;
  let scanStartCount = 0;

  const ensureGranted = (): void => {
    if (permission !== 'granted') {
      throw new DOMException('Permission revoked', 'NotAllowedError');
    }
  };

  const buildDir = (prefix: string, name: string, isRoot: boolean): FileSystemDirectoryHandleLike => {
    const dirObj: FileSystemDirectoryHandleLike = {
      kind: 'directory',
      name,
      async isSameEntry(other: FileSystemHandleLike) {
        return other === dirObj;
      },
      async queryPermission() {
        return permission;
      },
    async requestPermission() {
      if (requestPermissionGate) {
        const next = await requestPermissionGate.promise;
        permission = next;
        return next;
      }
      return permission;
    },
    async getDirectoryHandle(childName: string): Promise<FileSystemDirectoryHandleLike> {
      ensureGranted();
      const childPrefix = prefix ? `${prefix}/${childName}` : childName;
      const hasChild = Array.from(files.keys()).some((p) => p.startsWith(`${childPrefix}/`));
      if (!hasChild) {
        throw new DOMException(`Missing directory ${childPrefix}`, 'NotFoundError');
      }
      return buildDir(childPrefix, childName, false);
    },
    async getFileHandle(childName: string): Promise<FileSystemFileHandleLike> {
      ensureGranted();
      const fullPath = prefix ? `${prefix}/${childName}` : childName;
      if (!files.has(fullPath)) {
        throw new DOMException(`Missing file ${fullPath}`, 'NotFoundError');
      }
      return {
        kind: 'file',
        name: childName,
        async getFile(): Promise<FileSystemFileLike> {
          ensureGranted();
          const record = files.get(fullPath);
          if (!record) {
            throw new DOMException(`Missing file ${fullPath}`, 'NotFoundError');
          }
          return makeFakeFileObject(childName, record.content, record.lastModified);
        },
      };
    },
    async *entries(): AsyncIterable<[string, FileSystemHandleLike]> {
      ensureGranted();
      if (isRoot) {
        scanStartCount += 1;
        if (scanGate) {
          await scanGate.promise;
        }
      }
      const seenDirs = new Set<string>();
      const dirPrefix = prefix ? `${prefix}/` : '';
      for (const fullPath of Array.from(files.keys())) {
        if (!fullPath.startsWith(dirPrefix)) continue;
        const remainder = fullPath.slice(dirPrefix.length);
        const slashIdx = remainder.indexOf('/');
        if (slashIdx >= 0) {
          const subDir = remainder.slice(0, slashIdx);
          if (!seenDirs.has(subDir)) {
            seenDirs.add(subDir);
            yield [subDir, buildDir(dirPrefix + subDir, subDir, false)];
          }
        } else {
          const fileName = remainder;
          const fileHandle: FileSystemFileHandleLike = {
            kind: 'file',
            name: fileName,
            async getFile(): Promise<FileSystemFileLike> {
              ensureGranted();
              const record = files.get(fullPath);
              if (!record) {
                throw new DOMException(`Missing file ${fullPath}`, 'NotFoundError');
              }
              return makeFakeFileObject(fileName, record.content, record.lastModified);
            },
          };
          yield [fileName, fileHandle];
        }
      }
    },
    };
    return dirObj;
  };

  return {
    handle: buildDir('', rootName, true),
    files,
    setPermission(state) {
      permission = state;
    },
    setRequestPermissionGate(gate) {
      requestPermissionGate = gate;
    },
    setScanGate(gate) {
      scanGate = gate;
    },
    getScanStartCount: () => scanStartCount,
  };
}

function makeFakeBrowserFile(relativePath: string, content: string): File {
  const file = new File([content], relativePath.split('/').pop() ?? relativePath, {
    type: 'text/plain',
    lastModified: 1_720_000_000_000,
  });
  Object.defineProperty(file, 'webkitRelativePath', {
    value: relativePath,
    configurable: true,
  });
  return file;
}

describe('hooks/useProjectWorkspace resilience (DW-04 hydrate race, DW-05 stop() abort, permission downgrade)', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('prevents stale cold-start hydrate() from overwriting a project imported immediately by the user (DW-04)', async () => {
    const memoryBackend = createMemoryProjectStorage();
    const oldIndex = scanProjectFiles(
      [{ path: 'old/POSCAR', size: POSCAR_OLD.length, lastModified: 1_700_000_000_000 }],
      { projectName: 'OLD_PROJECT', sourceType: 'folder' },
    );
    await savePersistedProject(
      {
        index: oldIndex,
        referenceNodeId: null,
        expandedNodeIds: [],
        activeNodeId: null,
      },
      new Map([['old/POSCAR', POSCAR_OLD]]),
      { backend: memoryBackend },
    );

    // Block only the first cold-start loadMeta() with a controlled Deferred
    const hydrateGate = createDeferred<PersistedProjectState | null>();
    let loadMetaCalls = 0;
    const deferredBackend: ProjectStorageBackend = {
      ...memoryBackend,
      async loadMeta(): Promise<PersistedProjectState | null> {
        loadMetaCalls += 1;
        if (loadMetaCalls === 1) {
          return hydrateGate.promise;
        }
        return memoryBackend.loadMeta();
      },
    };

    const mounted = await renderHook<UseProjectWorkspaceReturn, UseProjectWorkspaceOptions>(
      (props) => useProjectWorkspace(props),
      {
        initialProps: {
          storageOptions: { backend: deferredBackend },
        },
      },
    );

    // Cold-start hydrate() is in flight
    expect(loadMetaCalls).toBe(1);
    expect(mounted.result.current.isHydrating).toBe(true);
    expect(mounted.result.current.projectIndex).toBeNull();

    // User immediately imports NEW_PROJECT while cold-start hydrate() is still pending
    const newFiles = [makeFakeBrowserFile('NEW_PROJECT/relax/CONTCAR', POSCAR_NEW)];
    await act(async () => {
      const imported = await mounted.result.current.importProjectFromFolder(newFiles);
      expect(imported).not.toBeNull();
      expect(imported?.name).toBe('NEW_PROJECT');
      await flushMicrotasks(8);
    });

    expect(mounted.result.current.projectIndex?.name).toBe('NEW_PROJECT');

    // Now resolve the stale cold-start loadMeta() with OLD_PROJECT
    const stalePersisted = await memoryBackend.loadMeta();
    expect(stalePersisted?.index.name).toBe('NEW_PROJECT');
    await act(async () => {
      hydrateGate.resolve({
        index: oldIndex,
        referenceNodeId: null,
        expandedNodeIds: [],
        activeNodeId: null,
      });
      await flushMicrotasks(12);
    });

    // DW-04: NEW_PROJECT must remain active and never be clobbered by OLD_PROJECT
    expect(mounted.result.current.projectIndex?.name).toBe('NEW_PROJECT');
    expect(mounted.result.current.projectIndex?.id).not.toBe(oldIndex.id);
    expect(mounted.result.current.isHydrating).toBe(false);

    await mounted.unmount();
  });

  it('strictly aborts in-flight manual sync and prevents writeback after ProjectFolderWatcher.stop() (DW-05)', async () => {
    const backend = createMemoryProjectStorage();
    const clock = new FakeClock();
    const winTarget = new FakeEventTarget();
    const docTarget = new FakeEventTarget();

    const virtualDir = createVirtualDirHandle('LiveProj', {
      'relax/POSCAR': { content: POSCAR_OLD, lastModified: 1_710_000_000_000 },
    });

    const initialIndex = scanProjectFiles(
      [{ path: 'relax/POSCAR', size: POSCAR_OLD.length, lastModified: 1_710_000_000_000 }],
      { projectName: 'LiveProj', sourceType: 'folder' },
    );

    await savePersistedProject(
      {
        index: initialIndex,
        referenceNodeId: null,
        expandedNodeIds: [],
        activeNodeId: null,
      },
      new Map([['relax/POSCAR', POSCAR_OLD]]),
      { backend },
    );

    const syncEvents: LiveFolderSyncEvent[] = [];
    const watcher = new ProjectFolderWatcher({
      source: { kind: 'directory', handle: virtualDir.handle },
      projectName: 'LiveProj',
      projectId: initialIndex.id,
      initialIndex,
      clock,
      windowTarget: winTarget,
      documentTarget: docTarget,
      observerHost: null,
      onSync: (ev) => {
        syncEvents.push(ev);
      },
    });
    watcher.start();

    // Mutate file on disk and gate directory scan so manual syncNow() pauses in-flight
    virtualDir.files.set('relax/POSCAR', {
      content: POSCAR_UPDATED_ON_DISK,
      lastModified: 1_720_000_000_000,
    });
    const scanGate = createDeferred<void>();
    virtualDir.setScanGate(scanGate);

    const manualSyncPromise = watcher.syncNow({ trigger: 'manual', force: true });
    // Queue a second manual sync while the first is in-flight
    const queuedSyncPromise = watcher.syncNow({ trigger: 'manual', force: true });
    await flushMicrotasks(8);
    expect(virtualDir.getScanStartCount()).toBe(1);

    // Stop watcher while manual sync is mid-scan
    watcher.stop();

    // Release scan gate -> both in-flight and queued manual syncs MUST abort without writeback
    scanGate.resolve();
    const [res1, res2] = await Promise.all([manualSyncPromise, queuedSyncPromise]);
    expect(res1).toBeNull();
    expect(res2).toBeNull();
    expect(syncEvents).toHaveLength(0);
    expect(virtualDir.getScanStartCount()).toBe(1);

    // Persisted cache must still contain POSCAR_OLD (no stale writeback after stop())
    const cachedText = await loadCachedProjectFile('relax/POSCAR', { backend });
    expect(cachedText).toBe(POSCAR_OLD);
  });

  it('preserves existing file tree and falls back to cached reads when handle permission downgrades from granted to prompt', async () => {
    const backend = createMemoryProjectStorage();
    const clock = new FakeClock();
    const winTarget = new FakeEventTarget();
    const docTarget = new FakeEventTarget();

    const virtualDir = createVirtualDirHandle('PerovskiteProj', {
      'scf/POSCAR': { content: POSCAR_NEW, lastModified: 1_715_000_000_000 },
    });

    const mounted = await renderHook<UseProjectWorkspaceReturn, UseProjectWorkspaceOptions>(
      (props) => useProjectWorkspace(props),
      {
        initialProps: {
          storageOptions: { backend },
          watcherOptions: {
            clock,
            windowTarget: winTarget,
            documentTarget: docTarget,
            observerHost: null,
          },
        },
      },
    );

    // Wait for initial empty hydration to finish
    await act(async () => {
      await flushMicrotasks(8);
    });

    // Mount directory handle with granted permission
    await act(async () => {
      const imported = await mounted.result.current.importProjectFromDirectoryHandle(virtualDir.handle);
      expect(imported).not.toBeNull();
      expect(imported?.name).toBe('PerovskiteProj');
      await flushMicrotasks(12);
    });

    const initialProjectId = mounted.result.current.projectIndex?.id;
    const scfNode = mounted.result.current.projectIndex?.rootNodes[0];
    expect(initialProjectId).toBeDefined();
    expect(scfNode).toBeDefined();
    expect(mounted.result.current.handlePermission).toBe('granted');
    expect(mounted.result.current.isHandleMounted).toBe(true);

    // Read scf/POSCAR once while granted -> read-through caches it into backend
    await act(async () => {
      const firstRead = await mounted.result.current.readNodeFileText(scfNode!.id, 'scf/POSCAR');
      expect(firstRead.ok).toBe(true);
      if (firstRead.ok) {
        expect(firstRead.text).toBe(POSCAR_NEW);
      }
      await flushMicrotasks(8);
    });
    expect(await loadCachedProjectFile('scf/POSCAR', { backend })).toBe(POSCAR_NEW);

    // Revoke permission mid-session: 'granted' -> 'prompt'
    virtualDir.setPermission('prompt');

    await act(async () => {
      await mounted.result.current.syncNow();
      await flushMicrotasks(12);
    });

    // Permission downgraded, watcher detached, but existing file tree MUST remain intact
    expect(mounted.result.current.handlePermission).toBe('prompt');
    expect(mounted.result.current.isHandleMounted).toBe(false);
    expect(mounted.result.current.projectIndex?.id).toBe(initialProjectId);
    expect(mounted.result.current.projectIndex?.rootNodes).toHaveLength(1);

    // Subsequent read falls back cleanly to persisted cache despite revoked handle permission
    let fallbackRead!: Awaited<ReturnType<UseProjectWorkspaceReturn['readNodeFileText']>>;
    await act(async () => {
      fallbackRead = await mounted.result.current.readNodeFileText(scfNode!.id, 'scf/POSCAR');
      await flushMicrotasks(8);
    });
    expect(fallbackRead.ok).toBe(true);
    if (fallbackRead.ok) {
      expect(fallbackRead.text).toBe(POSCAR_NEW);
    }

    await mounted.unmount();
  });

  it('aborts stale reconnectHandle() when a new project is imported or cleared mid-permission-prompt (DW-04)', async () => {
    const backend = createMemoryProjectStorage();
    const clock = new FakeClock();
    const winTarget = new FakeEventTarget();
    const docTarget = new FakeEventTarget();

    const oldDir = createVirtualDirHandle('OldHandleProj', {
      'scf/POSCAR': { content: POSCAR_OLD, lastModified: 1_710_000_000_000 },
    });

    const mounted = await renderHook<UseProjectWorkspaceReturn, UseProjectWorkspaceOptions>(
      (props) => useProjectWorkspace(props),
      {
        initialProps: {
          storageOptions: { backend },
          watcherOptions: {
            clock,
            windowTarget: winTarget,
            documentTarget: docTarget,
            observerHost: null,
          },
        },
      },
    );

    await act(async () => {
      await flushMicrotasks(8);
    });

    // 1. Mount OldHandleProj via native directory handle, then downgrade permission to 'prompt'
    await act(async () => {
      const imported = await mounted.result.current.importProjectFromDirectoryHandle(oldDir.handle);
      expect(imported?.name).toBe('OldHandleProj');
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.handlePermission).toBe('granted');
    expect(mounted.result.current.isHandleMounted).toBe(true);

    oldDir.setPermission('prompt');
    await act(async () => {
      await mounted.result.current.syncNow();
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.handlePermission).toBe('prompt');
    expect(mounted.result.current.isHandleMounted).toBe(false);

    // 2. Pause reconnectHandle() inside requestPermission() and import a brand-new folder project concurrently
    const importRaceGate = createDeferred<FileSystemPermissionState>();
    oldDir.setRequestPermissionGate(importRaceGate);

    let staleReconnectPromise!: Promise<boolean>;
    await act(async () => {
      staleReconnectPromise = mounted.result.current.reconnectHandle();
      await flushMicrotasks(6);
    });

    const replacementFiles = [makeFakeBrowserFile('FreshImportProj/relax/CONTCAR', POSCAR_NEW)];
    await act(async () => {
      const fresh = await mounted.result.current.importProjectFromFolder(replacementFiles);
      expect(fresh?.name).toBe('FreshImportProj');
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.projectIndex?.name).toBe('FreshImportProj');
    expect(mounted.result.current.handlePermission).toBe('none');
    expect(mounted.result.current.isHandleMounted).toBe(false);

    // Resolve stale permission prompt with 'granted' -> DW-04 MUST discard stale reconnect
    await act(async () => {
      importRaceGate.resolve('granted');
      await flushMicrotasks(12);
    });

    expect(await staleReconnectPromise).toBe(false);
    expect(mounted.result.current.projectIndex?.name).toBe('FreshImportProj');
    expect(mounted.result.current.handlePermission).toBe('none');
    expect(mounted.result.current.isHandleMounted).toBe(false);

    // 3. Second race: clearProject() invoked while reconnectHandle() awaits permission prompt
    const secondDir = createVirtualDirHandle('SecondHandleProj', {
      'scf/POSCAR': { content: POSCAR_NEW, lastModified: 1_715_000_000_000 },
    });
    await act(async () => {
      const imported = await mounted.result.current.importProjectFromDirectoryHandle(
        secondDir.handle,
      );
      expect(imported?.name).toBe('SecondHandleProj');
      await flushMicrotasks(12);
    });

    secondDir.setPermission('prompt');
    await act(async () => {
      await mounted.result.current.syncNow();
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.handlePermission).toBe('prompt');

    const clearRaceGate = createDeferred<FileSystemPermissionState>();
    secondDir.setRequestPermissionGate(clearRaceGate);

    let clearRaceReconnectPromise!: Promise<boolean>;
    await act(async () => {
      clearRaceReconnectPromise = mounted.result.current.reconnectHandle();
      await flushMicrotasks(6);
    });

    await act(async () => {
      await mounted.result.current.clearProject();
      await flushMicrotasks(12);
    });
    // Under v1.2 Q2, clearProject() removes SecondHandleProj and falls back to FreshImportProj
    expect(mounted.result.current.projectIndex?.name).toBe('FreshImportProj');
    expect(mounted.result.current.handlePermission).toBe('none');

    await act(async () => {
      clearRaceGate.resolve('granted');
      await flushMicrotasks(12);
    });

    expect(await clearRaceReconnectPromise).toBe(false);
    expect(mounted.result.current.projectIndex?.name).toBe('FreshImportProj');
    expect(mounted.result.current.handlePermission).toBe('none');
    expect(mounted.result.current.isHandleMounted).toBe(false);

    await mounted.unmount();
  });

  it('persists group overrides and expanded node updates only once per action under React 19 StrictMode', async () => {
    const memoryBackend = createMemoryProjectStorage();
    const initialIndex = scanProjectFiles(
      [
        { path: 'StrictProj/MatA/band/POSCAR', size: POSCAR_OLD.length, lastModified: 1_700_000_000_000 },
        { path: 'StrictProj/MatB/relax/POSCAR', size: POSCAR_OLD.length, lastModified: 1_700_000_000_000 },
      ],
      { projectName: 'StrictProj', sourceType: 'folder' },
    );
    await savePersistedProject(
      {
        index: initialIndex,
        referenceNodeId: null,
        expandedNodeIds: [],
        activeNodeId: null,
        groupOverrides: {},
      },
      new Map([
        ['MatA/band/POSCAR', POSCAR_OLD],
        ['MatB/relax/POSCAR', POSCAR_OLD],
      ]),
      { backend: memoryBackend },
    );

    let saveMetaCalls = 0;
    const spiedBackend: ProjectStorageBackend = {
      ...memoryBackend,
      async updateMeta(state: PersistedProjectState): Promise<void> {
        saveMetaCalls += 1;
        return memoryBackend.updateMeta(state);
      },
    };

    const mounted = await renderHook<UseProjectWorkspaceReturn, UseProjectWorkspaceOptions>(
      (props) => useProjectWorkspace(props),
      {
        strictMode: true,
        initialProps: {
          storageOptions: { backend: spiedBackend },
        },
      },
    );

    await act(async () => {
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.projectIndex?.name).toBe('StrictProj');

    saveMetaCalls = 0;
    await act(async () => {
      mounted.result.current.setGroupOverride('MatA', { bandNodeId: 'MatA/band' });
      await flushMicrotasks(8);
    });
    expect(saveMetaCalls).toBe(1);

    await act(async () => {
      mounted.result.current.resetGroupOverride('MatA');
      await flushMicrotasks(8);
    });
    expect(saveMetaCalls).toBe(2);

    await act(async () => {
      mounted.result.current.toggleNodeExpanded('MatA');
      await flushMicrotasks(8);
    });
    expect(saveMetaCalls).toBe(3);

    await act(async () => {
      mounted.result.current.setNodeExpanded('MatA', false);
      await flushMicrotasks(8);
    });
    expect(saveMetaCalls).toBe(4);

    // Idempotent no-op setNodeExpanded must trigger 0 writes
    await act(async () => {
      mounted.result.current.setNodeExpanded('MatA', false);
      await flushMicrotasks(8);
    });
    expect(saveMetaCalls).toBe(4);

    await mounted.unmount();
  });

  it('always stops stale ProjectFolderWatcher when hydration or reconnect becomes stale after start()', async () => {
    const memoryBackend = createMemoryProjectStorage();
    const clock = new FakeClock();
    const winTarget = new FakeEventTarget();
    const docTarget = new FakeEventTarget();

    const dir = createVirtualDirHandle('StaleWatchProj', {
      'scf/POSCAR': { content: POSCAR_OLD, lastModified: 1_710_000_000_000 },
    });
    const initialIndex = scanProjectFiles(
      [{ path: 'scf/POSCAR', size: POSCAR_OLD.length, lastModified: 1_710_000_000_000 }],
      { projectName: 'StaleWatchProj', sourceType: 'folder' },
    );
    await savePersistedProject(
      {
        index: initialIndex,
        referenceNodeId: null,
        expandedNodeIds: [],
        activeNodeId: null,
      },
      new Map([['scf/POSCAR', POSCAR_OLD]]),
      { backend: memoryBackend },
    );
    await memoryBackend.saveHandle?.({
      key: 'active',
      kind: 'directory',
      name: 'StaleWatchProj',
      handle: dir.handle,
      savedAt: 1_710_000_000_000,
    });

    const startGate = createDeferred<'foreground'>();
    const startSpy = vi
      .spyOn(ProjectFolderWatcher.prototype, 'start')
      .mockImplementation(() => startGate.promise);
    const stopSpy = vi.spyOn(ProjectFolderWatcher.prototype, 'stop');

    try {
      const mounted = await renderHook<UseProjectWorkspaceReturn, UseProjectWorkspaceOptions>(
        (props) => useProjectWorkspace(props),
        {
          initialProps: {
            storageOptions: { backend: memoryBackend },
            watcherOptions: {
              clock,
              windowTarget: winTarget,
              documentTarget: docTarget,
              observerHost: null,
            },
          },
        },
      );

      await act(async () => {
        await flushMicrotasks(12);
      });
      expect(startSpy).toHaveBeenCalledTimes(1);

      // Unmount while watcher.start() is still in flight; watcherRef.current matches this watcher
      await mounted.unmount();
      const stopsAfterUnmount = stopSpy.mock.calls.length;
      expect(stopsAfterUnmount).toBeGreaterThanOrEqual(1);

      // Resolving start() after unmount must still stop the stale watcher cleanly
      await act(async () => {
        startGate.resolve('foreground');
        await flushMicrotasks(12);
      });
      expect(stopSpy.mock.calls.length).toBeGreaterThan(stopsAfterUnmount);
    } finally {
      startSpy.mockRestore();
      stopSpy.mockRestore();
    }
  });

  it('downgrades handlePermission to denied with error feedback and keeps cached tree when persisted ZIP handle is missing or corrupt', async () => {
    const setupPersistedZipProject = async (
      backend: ProjectStorageBackend,
      zipHandle: FileSystemFileHandleLike,
      projectName: string,
    ): Promise<void> => {
      const index = scanProjectFiles(
        [{ path: `${projectName}/relax/CONTCAR`, size: POSCAR_OLD.length, lastModified: 1_710_000_000_000 }],
        { projectName, sourceType: 'zip' },
      );
      await savePersistedProject(
        {
          index,
          referenceNodeId: null,
          expandedNodeIds: [],
          activeNodeId: 'relax',
        },
        new Map([['relax/CONTCAR', POSCAR_OLD]]),
        { backend, preserveHandle: true },
      );
      await backend.saveHandle?.({
        key: 'active',
        kind: 'zip-file',
        name: `${projectName}.zip`,
        handle: zipHandle,
        savedAt: 1_710_000_000_000,
      });
    };

    // Case 1: Hydrate encounters NotFoundError on persisted ZIP handle
    const missingBackend = createMemoryProjectStorage();
    const missingZipHandle: FileSystemFileHandleLike = {
      kind: 'file',
      name: 'MissingProj.zip',
      async queryPermission() {
        return 'granted';
      },
      async requestPermission() {
        return 'granted';
      },
      async getFile() {
        throw new DOMException('File was moved or deleted', 'NotFoundError');
      },
    };
    await setupPersistedZipProject(missingBackend, missingZipHandle, 'MissingProj');

    const mountedMissing = await renderHook<UseProjectWorkspaceReturn, UseProjectWorkspaceOptions>(
      (props) => useProjectWorkspace(props),
      { initialProps: { storageOptions: { backend: missingBackend } } },
    );
    await act(async () => {
      await flushMicrotasks(16);
    });

    expect(mountedMissing.result.current.handlePermission).toBe('denied');
    expect(mountedMissing.result.current.isHandleMounted).toBe(false);
    expect(mountedMissing.result.current.importProgress.status).toBe('error');
    expect(mountedMissing.result.current.importProgress.errorMessage).toContain('MissingProj.zip');
    expect(mountedMissing.result.current.importProgress.errorMessage).toMatch(/could not be found/i);
    expect(mountedMissing.result.current.projectIndex?.name).toBe('MissingProj');
    // Cached structure remains readable
    const cachedNodeId = mountedMissing.result.current.projectIndex!.rootNodes[0]!.id;
    let cachedRead!: Awaited<ReturnType<UseProjectWorkspaceReturn['readNodeFileText']>>;
    await act(async () => {
      cachedRead = await mountedMissing.result.current.readNodeFileText(cachedNodeId, 'relax/CONTCAR');
    });
    expect(cachedRead.ok).toBe(true);
    if (cachedRead.ok) {
      expect(cachedRead.text).toBe(POSCAR_OLD);
    }
    await mountedMissing.unmount();

    // Case 2: Hydrate encounters ZipReaderError (corrupt non-ZIP content)
    const corruptBackend = createMemoryProjectStorage();
    const corruptZipHandle: FileSystemFileHandleLike = {
      kind: 'file',
      name: 'CorruptProj.zip',
      async queryPermission() {
        return 'granted';
      },
      async requestPermission() {
        return 'granted';
      },
      async getFile() {
        return makeFakeFileObject(
          'CorruptProj.zip',
          'NOT_A_VALID_ZIP_FILE_AT_ALL_0123456789',
          1_710_000_000_000,
        );
      },
    };
    await setupPersistedZipProject(corruptBackend, corruptZipHandle, 'CorruptProj');

    const mountedCorrupt = await renderHook<UseProjectWorkspaceReturn, UseProjectWorkspaceOptions>(
      (props) => useProjectWorkspace(props),
      { initialProps: { storageOptions: { backend: corruptBackend } } },
    );
    await act(async () => {
      await flushMicrotasks(16);
    });

    expect(mountedCorrupt.result.current.handlePermission).toBe('denied');
    expect(mountedCorrupt.result.current.isHandleMounted).toBe(false);
    expect(mountedCorrupt.result.current.importProgress.status).toBe('error');
    expect(mountedCorrupt.result.current.importProgress.errorMessage).toContain('CorruptProj.zip');
    expect(mountedCorrupt.result.current.importProgress.errorMessage).toMatch(/unreadable|corrupted/i);
    expect(mountedCorrupt.result.current.projectIndex?.name).toBe('CorruptProj');
    await mountedCorrupt.unmount();

    // Case 3: reconnectHandle() fails with NotFoundError after prompt -> granted
    const reconnectBackend = createMemoryProjectStorage();
    let permState: FileSystemPermissionState = 'prompt';
    const reconnectMissingHandle: FileSystemFileHandleLike = {
      kind: 'file',
      name: 'ReconnectProj.zip',
      async queryPermission() {
        return permState;
      },
      async requestPermission() {
        permState = 'granted';
        return permState;
      },
      async getFile() {
        throw new DOMException('Archive removed from disk', 'NotFoundError');
      },
    };
    await setupPersistedZipProject(reconnectBackend, reconnectMissingHandle, 'ReconnectProj');

    const mountedReconnect = await renderHook<UseProjectWorkspaceReturn, UseProjectWorkspaceOptions>(
      (props) => useProjectWorkspace(props),
      { initialProps: { storageOptions: { backend: reconnectBackend } } },
    );
    await act(async () => {
      await flushMicrotasks(16);
    });
    expect(mountedReconnect.result.current.handlePermission).toBe('prompt');

    let reconnectResult = true;
    await act(async () => {
      reconnectResult = await mountedReconnect.result.current.reconnectHandle();
      await flushMicrotasks(16);
    });

    expect(reconnectResult).toBe(false);
    expect(mountedReconnect.result.current.handlePermission).toBe('denied');
    expect(mountedReconnect.result.current.isHandleMounted).toBe(false);
    expect(mountedReconnect.result.current.importProgress.status).toBe('error');
    expect(mountedReconnect.result.current.importProgress.errorMessage).toContain('ReconnectProj.zip');
    expect(mountedReconnect.result.current.importProgress.errorMessage).toMatch(/could not be found/i);
    expect(mountedReconnect.result.current.projectIndex?.name).toBe('ReconnectProj');
    await mountedReconnect.unmount();

    // Case 4: Permission error (NotAllowedError) still downgrades to 'prompt' without error banner
    const revokedBackend = createMemoryProjectStorage();
    const revokedZipHandle: FileSystemFileHandleLike = {
      kind: 'file',
      name: 'RevokedProj.zip',
      async queryPermission() {
        return 'granted';
      },
      async requestPermission() {
        return 'prompt';
      },
      async getFile() {
        throw new DOMException('Permission revoked', 'NotAllowedError');
      },
    };
    await setupPersistedZipProject(revokedBackend, revokedZipHandle, 'RevokedProj');

    const mountedRevoked = await renderHook<UseProjectWorkspaceReturn, UseProjectWorkspaceOptions>(
      (props) => useProjectWorkspace(props),
      { initialProps: { storageOptions: { backend: revokedBackend } } },
    );
    await act(async () => {
      await flushMicrotasks(16);
    });

    expect(mountedRevoked.result.current.handlePermission).toBe('prompt');
    expect(mountedRevoked.result.current.isHandleMounted).toBe(false);
    expect(mountedRevoked.result.current.importProgress.status).not.toBe('error');
    expect(mountedRevoked.result.current.projectIndex?.name).toBe('RevokedProj');
    await mountedRevoked.unmount();
  });

  it('suppresses reconnectFailedNotice when reconnectHandle is superseded by DW-04 import or clearProject, while showing it on genuine failure (P1-2)', async () => {
    const backend = createMemoryProjectStorage();
    const clock = new FakeClock();
    const winTarget = new FakeEventTarget();
    const docTarget = new FakeEventTarget();

    const infoNotices: (string | null)[] = [];
    const onInfoNotice = vi.fn((next: string | null | ((prev: string | null) => string | null)) => {
      const resolved = typeof next === 'function' ? next(infoNotices[infoNotices.length - 1] ?? null) : next;
      infoNotices.push(resolved);
    });

    const mockElectronicWorkspace = {
      activeGroup: null,
      activeBundle: null,
      groupId: null,
      bandGap: null,
      status: 'idle' as const,
      sourceMode: 'none' as const,
      electronicTabs: [],
      activeElectronicTabId: null,
      reloadActiveElectronic: vi.fn(),
      loadElectronicFromProjectNode: vi.fn(),
      loadElectronicFromGroup: vi.fn(),
      switchElectronicTab: vi.fn(),
      ensureActiveTabHydrated: vi.fn(),
      captureTabsState: () => createEmptyElectronicTabsState(),
      restoreTabsState: vi.fn(),
      evictHotCacheForProject: vi.fn(),
      clearElectronicWorkspace: vi.fn(),
    } as unknown as UseElectronicWorkspaceReturn;

    const dummyTabsState = createInitialWorkspaceTabsState();
    const mounted = await renderHook(() => {
      const [mainView, setMainView] = useState<WorkspaceMainView>('3d');
      const projectWorkspace = useProjectWorkspace({
        storageOptions: { backend },
        watcherOptions: {
          clock,
          windowTarget: winTarget,
          documentTarget: docTarget,
          observerHost: null,
        },
      });
      const bridge = useProjectElectronicBridge({
        mainView,
        setMainView,
        projectWorkspace,
        electronicWorkspace: mockElectronicWorkspace,
        activeTreeNodeId: null,
        activeTreeFilePath: null,
        activeWorkspaceTabItem: null,
        tabItems: [],
        tabsState: dummyTabsState,
        liveActive3DDirty: false,
        theme: 'dark',
        globalColorPalette: 'cpk',
        handleSwitchTab: vi.fn(),
        handleOpenProjectPinnedTab: vi.fn(() => true),
        captureWorkspaceTabsState: () => dummyTabsState,
        replaceWorkspaceTabsState: vi.fn(),
        pendingRemoveProject: null,
        onOpenPendingRemoveProject: vi.fn(),
        onClosePendingRemoveProject: vi.fn(),
        requestLoadAction: vi.fn(),
        dismissInfoWarnings: vi.fn(),
        onCloseImportModal: vi.fn(),
        revealProjectTreePanel: vi.fn(),
        closeProjectTreePanels: vi.fn(),
        onOperationError: vi.fn(),
        onInfoNotice,
      });
      return { projectWorkspace, bridge };
    });

    await act(async () => {
      await flushMicrotasks(12);
    });

    const failedNoticeText = translate('en', 'projectTree.reconnectFailedNotice');

    // Case 1: reconnectHandle superseded by concurrent new project import (DW-04)
    const oldDir = createVirtualDirHandle('OldNoticeProj', {
      'scf/POSCAR': { content: POSCAR_OLD, lastModified: 1_710_000_000_000 },
    });
    await act(async () => {
      const imported = await mounted.result.current.bridge.handleImportProjectDirectoryHandle(
        oldDir.handle,
      );
      expect(imported).toBe(true);
      await flushMicrotasks(12);
    });

    oldDir.setPermission('prompt');
    await act(async () => {
      await mounted.result.current.projectWorkspace.syncNow();
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.projectWorkspace.handlePermission).toBe('prompt');

    const importRaceGate = createDeferred<FileSystemPermissionState>();
    oldDir.setRequestPermissionGate(importRaceGate);

    infoNotices.length = 0;
    let supersededByImportPromise!: Promise<boolean>;
    await act(async () => {
      supersededByImportPromise = mounted.result.current.bridge.handleReconnectHandle();
      await flushMicrotasks(6);
    });

    const freshFiles = [makeFakeBrowserFile('FreshNoticeProj/relax/CONTCAR', POSCAR_NEW)];
    await act(async () => {
      const freshOk = await mounted.result.current.bridge.handleImportProjectFolder(freshFiles);
      expect(freshOk).toBe(true);
      await flushMicrotasks(12);
    });
    const freshImportNotice = infoNotices[infoNotices.length - 1];
    expect(freshImportNotice).toContain('FreshNoticeProj');

    await act(async () => {
      importRaceGate.resolve('granted');
      await flushMicrotasks(12);
    });
    expect(await supersededByImportPromise).toBe(false);
    expect(infoNotices).not.toContain(failedNoticeText);
    expect(infoNotices[infoNotices.length - 1]).toBe(freshImportNotice);

    // Case 2: reconnectHandle superseded by concurrent clearProject() (DW-04)
    const secondDir = createVirtualDirHandle('ClearNoticeProj', {
      'scf/POSCAR': { content: POSCAR_NEW, lastModified: 1_715_000_000_000 },
    });
    await act(async () => {
      const imported = await mounted.result.current.bridge.handleImportProjectDirectoryHandle(
        secondDir.handle,
      );
      expect(imported).toBe(true);
      await flushMicrotasks(12);
    });

    secondDir.setPermission('prompt');
    await act(async () => {
      await mounted.result.current.projectWorkspace.syncNow();
      await flushMicrotasks(12);
    });

    const clearRaceGate = createDeferred<FileSystemPermissionState>();
    secondDir.setRequestPermissionGate(clearRaceGate);

    infoNotices.length = 0;
    let supersededByClearPromise!: Promise<boolean>;
    await act(async () => {
      supersededByClearPromise = mounted.result.current.bridge.handleReconnectHandle();
      await flushMicrotasks(6);
    });

    await act(async () => {
      mounted.result.current.bridge.handleClearProject();
      await flushMicrotasks(12);
    });

    await act(async () => {
      clearRaceGate.resolve('granted');
      await flushMicrotasks(12);
    });
    expect(await supersededByClearPromise).toBe(false);
    expect(infoNotices).not.toContain(failedNoticeText);

    // Case 3: Genuine permission denial MUST still emit reconnectFailedNotice
    const deniedDir = createVirtualDirHandle('DeniedNoticeProj', {
      'scf/POSCAR': { content: POSCAR_OLD, lastModified: 1_718_000_000_000 },
    });
    await act(async () => {
      const imported = await mounted.result.current.bridge.handleImportProjectDirectoryHandle(
        deniedDir.handle,
      );
      expect(imported).toBe(true);
      await flushMicrotasks(12);
    });

    deniedDir.setPermission('prompt');
    await act(async () => {
      await mounted.result.current.projectWorkspace.syncNow();
      await flushMicrotasks(12);
    });

    const deniedGate = createDeferred<FileSystemPermissionState>();
    deniedDir.setRequestPermissionGate(deniedGate);

    infoNotices.length = 0;
    let deniedPromise!: Promise<boolean>;
    await act(async () => {
      deniedPromise = mounted.result.current.bridge.handleReconnectHandle();
      await flushMicrotasks(6);
    });
    await act(async () => {
      deniedGate.resolve('denied');
      await flushMicrotasks(12);
    });

    expect(await deniedPromise).toBe(false);
    expect(infoNotices).toContain(failedNoticeText);

    await mounted.unmount();
  });

  it('expands only a single top-level root folder on fresh import while keeping all subfolders collapsed, and preserves saved expandedNodeIds on hydrate()', async () => {
    const makeTreeNode = (id: string, children: ProjectTreeNode[] = []): ProjectTreeNode => ({
      id,
      name: id,
      relativePath: id,
      isCalculation: false,
      calculation: null,
      children,
      descendantCalculationCount: 0,
    });

    // Pure helper contract: single root with children -> only depth-0 root id; otherwise []
    expect(collectDefaultExpandedIds([])).toEqual([]);
    expect(collectDefaultExpandedIds([makeTreeNode('single-leaf')])).toEqual([]);
    expect(
      collectDefaultExpandedIds([
        makeTreeNode('root', [
          makeTreeNode('root/subA', [makeTreeNode('root/subA/deep')]),
          makeTreeNode('root/subB'),
        ]),
      ]),
    ).toEqual(['root']);
    expect(
      collectDefaultExpandedIds([
        makeTreeNode('MatA', [makeTreeNode('MatA/scf')]),
        makeTreeNode('MatB', [makeTreeNode('MatB/relax')]),
      ]),
    ).toEqual([]);

    // Hook integration 1: Multi-root fresh import (single outer project dir unwrapped -> [MatA, MatB]) -> all collapsed
    const multiBackend = createMemoryProjectStorage();
    const mountedMulti = await renderHook<UseProjectWorkspaceReturn, UseProjectWorkspaceOptions>(
      (props) => useProjectWorkspace(props),
      { initialProps: { storageOptions: { backend: multiBackend } } },
    );
    await act(async () => {
      await flushMicrotasks(8);
    });

    const multiFiles = [
      makeFakeBrowserFile('StudyProj/MatA/scf/POSCAR', POSCAR_OLD),
      makeFakeBrowserFile('StudyProj/MatA/band/POSCAR', POSCAR_OLD),
      makeFakeBrowserFile('StudyProj/MatB/relax/CONTCAR', POSCAR_NEW),
    ];
    await act(async () => {
      const imported = await mountedMulti.result.current.importProjectFromFolder(multiFiles);
      expect(imported).not.toBeNull();
      expect(imported?.rootNodes).toHaveLength(2);
      await flushMicrotasks(12);
    });
    expect(Array.from(mountedMulti.result.current.expandedNodeIds)).toEqual([]);
    await mountedMulti.unmount();

    // Hook integration 2: Single top-level root folder with nested subfolders -> only depth-0 root expanded
    const singleRootBackend = createMemoryProjectStorage();
    const mountedSingle = await renderHook<UseProjectWorkspaceReturn, UseProjectWorkspaceOptions>(
      (props) => useProjectWorkspace(props),
      { initialProps: { storageOptions: { backend: singleRootBackend } } },
    );
    await act(async () => {
      await flushMicrotasks(8);
    });

    const singleRootFiles = [
      makeFakeBrowserFile('SingleRootProj/POSCAR', POSCAR_OLD),
      makeFakeBrowserFile('SingleRootProj/childA/POSCAR', POSCAR_OLD),
      makeFakeBrowserFile('SingleRootProj/childA/deep/CONTCAR', POSCAR_NEW),
      makeFakeBrowserFile('SingleRootProj/childB/POSCAR', POSCAR_NEW),
    ];
    await act(async () => {
      const imported = await mountedSingle.result.current.importProjectFromFolder(singleRootFiles);
      expect(imported).not.toBeNull();
      expect(imported?.rootNodes).toHaveLength(1);
      expect(imported?.rootNodes[0]?.children.length).toBeGreaterThan(0);
      await flushMicrotasks(12);
    });
    const depth0RootId = mountedSingle.result.current.projectIndex!.rootNodes[0]!.id;
    expect(Array.from(mountedSingle.result.current.expandedNodeIds)).toEqual([depth0RootId]);
    await mountedSingle.unmount();

    // Hook integration 3: Cold-start hydrate() restores manually saved expandedNodeIds verbatim
    const hydrateBackend = createMemoryProjectStorage();
    const savedIndex = scanProjectFiles(
      [
        { path: 'SavedProj/MatA/scf/POSCAR', size: POSCAR_OLD.length, lastModified: 1_710_000_000_000 },
        { path: 'SavedProj/MatB/relax/CONTCAR', size: POSCAR_NEW.length, lastModified: 1_710_000_000_000 },
      ],
      { projectName: 'SavedProj', sourceType: 'folder' },
    );
    expect(savedIndex.rootNodes).toHaveLength(2);
    await savePersistedProject(
      {
        index: savedIndex,
        referenceNodeId: null,
        expandedNodeIds: ['MatA', 'MatB'],
        activeNodeId: null,
      },
      new Map([
        ['MatA/scf/POSCAR', POSCAR_OLD],
        ['MatB/relax/CONTCAR', POSCAR_NEW],
      ]),
      { backend: hydrateBackend },
    );

    const mountedHydrate = await renderHook<UseProjectWorkspaceReturn, UseProjectWorkspaceOptions>(
      (props) => useProjectWorkspace(props),
      { initialProps: { storageOptions: { backend: hydrateBackend } } },
    );
    await act(async () => {
      await flushMicrotasks(12);
    });
    expect(mountedHydrate.result.current.projectIndex?.name).toBe('SavedProj');
    expect(Array.from(mountedHydrate.result.current.expandedNodeIds)).toEqual(['MatA', 'MatB']);
    await mountedHydrate.unmount();
  });
});

describe('v1.2 Phase 1: Multi-project switching, isSameEntry handle deduplication, cache clear, and project removal', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('deduplicates directory handles via isSameEntry() while creating independent projects for distinct handles or folder uploads (Q1)', async () => {
    const memoryBackend = createMemoryProjectStorage();
    const clock = new FakeClock();
    const winTarget = new FakeEventTarget();
    const docTarget = new FakeEventTarget();

    const dirA = createVirtualDirHandle('PerovskiteA', {
      'relax/CONTCAR': { content: POSCAR_OLD, lastModified: 1_710_000_000_000 },
    });
    const dirB = createVirtualDirHandle('PerovskiteB', {
      'relax/CONTCAR': { content: POSCAR_NEW, lastModified: 1_710_000_000_000 },
    });

    const mounted = await renderHook<UseProjectWorkspaceReturn, UseProjectWorkspaceOptions>(
      (props) => useProjectWorkspace(props),
      {
        initialProps: {
          storageOptions: { backend: memoryBackend },
          watcherOptions: {
            clock,
            windowTarget: winTarget,
            documentTarget: docTarget,
            observerHost: null,
          },
        },
      },
    );

    await act(async () => {
      await flushMicrotasks(8);
    });

    // Mount dirA first time
    await act(async () => {
      await mounted.result.current.importProjectFromDirectoryHandle(dirA.handle);
      await flushMicrotasks(12);
    });
    const firstIdA = mounted.result.current.activeProjectId;
    expect(firstIdA).toBeTruthy();
    expect(mounted.result.current.registeredProjects).toHaveLength(1);
    const originalCreatedAtA = mounted.result.current.registeredProjects[0]!.createdAt;

    // Mount dirB -> distinct handle creates second registered project
    await act(async () => {
      await mounted.result.current.importProjectFromDirectoryHandle(dirB.handle);
      await flushMicrotasks(12);
    });
    const idB = mounted.result.current.activeProjectId;
    expect(idB).toBeTruthy();
    expect(idB).not.toBe(firstIdA);
    expect(mounted.result.current.registeredProjects).toHaveLength(2);

    // Remount dirA -> isSameEntry() matches existing dirA, reuses firstIdA and preserves createdAt
    await act(async () => {
      await mounted.result.current.importProjectFromDirectoryHandle(dirA.handle);
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.activeProjectId).toBe(firstIdA);
    expect(mounted.result.current.registeredProjects).toHaveLength(2);
    const updatedA = mounted.result.current.registeredProjects.find(
      (p) => p.projectId === firstIdA,
    );
    expect(updatedA?.createdAt).toBe(originalCreatedAtA);

    // Folder upload (non-handle source) always creates a new independent projectId
    const folderFiles = [makeFakeBrowserFile('PerovskiteA/relax/CONTCAR', POSCAR_OLD)];
    await act(async () => {
      await mounted.result.current.importProjectFromFolder(folderFiles, 'PerovskiteA');
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.registeredProjects).toHaveLength(3);
    expect(mounted.result.current.activeProjectId).not.toBe(firstIdA);
    expect(mounted.result.current.activeProjectId).not.toBe(idB);

    await mounted.unmount();
  });

  it('switches projects instantly from cache without full rescan (ADR-056), stops previous watcher (DW-05), and auto-mounts or marks reconnect in background (Q3)', async () => {
    const memoryBackend = createMemoryProjectStorage();
    const clock = new FakeClock();
    const winTarget = new FakeEventTarget();
    const docTarget = new FakeEventTarget();

    const dirGranted = createVirtualDirHandle('GrantedDir', {
      'relax/CONTCAR': { content: POSCAR_OLD, lastModified: 1_710_000_000_000 },
    });
    const dirPrompt = createVirtualDirHandle('PromptDir', {
      'relax/CONTCAR': { content: POSCAR_NEW, lastModified: 1_710_000_000_000 },
    });

    const stopSpy = vi.spyOn(ProjectFolderWatcher.prototype, 'stop');
    try {
      const mounted = await renderHook<UseProjectWorkspaceReturn, UseProjectWorkspaceOptions>(
        (props) => useProjectWorkspace(props),
        {
          initialProps: {
            storageOptions: { backend: memoryBackend },
            watcherOptions: {
              clock,
              windowTarget: winTarget,
              documentTarget: docTarget,
              observerHost: null,
            },
          },
        },
      );
      await act(async () => {
        await flushMicrotasks(8);
      });

      // Import dirGranted then dirPrompt
      await act(async () => {
        await mounted.result.current.importProjectFromDirectoryHandle(dirGranted.handle);
        await flushMicrotasks(12);
      });
      const grantedId = mounted.result.current.activeProjectId!;
      const scansAfterGrantedImport = dirGranted.getScanStartCount();

      await act(async () => {
        await mounted.result.current.importProjectFromDirectoryHandle(dirPrompt.handle);
        await flushMicrotasks(12);
      });
      const promptId = mounted.result.current.activeProjectId!;

      // Revoke permission on dirPrompt to simulate cold-handle prompt state
      dirPrompt.setPermission('prompt');

      // Switch back to grantedId: previous watcher must be stopped, cached tree opens instantly with 0 full rescans,
      // and background queryPermission('granted') auto-mounts live watcher.
      const stopsBeforeSwitch = stopSpy.mock.calls.length;
      await act(async () => {
        const ok = await mounted.result.current.switchProject(grantedId);
        expect(ok).toBe(true);
        await flushMicrotasks(16);
      });
      expect(stopSpy.mock.calls.length).toBeGreaterThan(stopsBeforeSwitch);
      expect(mounted.result.current.activeProjectId).toBe(grantedId);
      expect(mounted.result.current.projectIndex?.name).toBe('GrantedDir');
      expect(mounted.result.current.handlePermission).toBe('granted');
      expect(mounted.result.current.isHandleMounted).toBe(true);
      // ADR-056: No extra full directory scan during cached switch
      expect(dirGranted.getScanStartCount()).toBe(scansAfterGrantedImport);

      // Switch to promptId: opens cached tree and marks handlePermission='prompt' (needs reconnect)
      await act(async () => {
        const ok = await mounted.result.current.switchProject(promptId);
        expect(ok).toBe(true);
        await flushMicrotasks(16);
      });
      expect(mounted.result.current.activeProjectId).toBe(promptId);
      expect(mounted.result.current.projectIndex?.name).toBe('PromptDir');
      expect(mounted.result.current.handlePermission).toBe('prompt');
      expect(mounted.result.current.isHandleMounted).toBe(false);

      await mounted.unmount();
    } finally {
      stopSpy.mockRestore();
    }
  });

  it('discards stale concurrent switchProject completions via importSeqRef guard (DW-04)', async () => {
    const memoryBackend = createMemoryProjectStorage();
    const indexA = scanProjectFiles([{ path: 'ProjA/relax/CONTCAR', size: POSCAR_OLD.length }], {
      projectName: 'ProjA',
      sourceType: 'folder',
    });
    const indexB = scanProjectFiles([{ path: 'ProjB/relax/CONTCAR', size: POSCAR_NEW.length }], {
      projectName: 'ProjB',
      sourceType: 'folder',
    });
    await savePersistedProject(
      { index: indexA, referenceNodeId: null, expandedNodeIds: [], activeNodeId: null },
      new Map([['relax/CONTCAR', POSCAR_OLD]]),
      { backend: memoryBackend, now: () => 1_000 },
    );
    await savePersistedProject(
      { index: indexB, referenceNodeId: null, expandedNodeIds: [], activeNodeId: null },
      new Map([['relax/CONTCAR', POSCAR_NEW]]),
      { backend: memoryBackend, now: () => 2_000 },
    );

    const slowGateA = createDeferred<void>();
    let gateArmed = false;
    const spiedBackend: ProjectStorageBackend = {
      ...memoryBackend,
      async loadMeta(projectId?: string) {
        if (gateArmed && projectId === indexA.id) {
          await slowGateA.promise;
        }
        return memoryBackend.loadMeta(projectId);
      },
    };

    const mounted = await renderHook<UseProjectWorkspaceReturn, UseProjectWorkspaceOptions>(
      (props) => useProjectWorkspace(props),
      { initialProps: { storageOptions: { backend: spiedBackend } } },
    );
    await act(async () => {
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.activeProjectId).toBe(indexB.id);

    // Start slow switch to A, then immediately supersede with switch to B
    gateArmed = true;
    let switchAPromise!: Promise<boolean>;
    let switchBResult = false;
    await act(async () => {
      switchAPromise = mounted.result.current.switchProject(indexA.id);
      switchBResult = await mounted.result.current.switchProject(indexB.id);
      await flushMicrotasks(8);
    });
    expect(switchBResult).toBe(true);
    expect(mounted.result.current.activeProjectId).toBe(indexB.id);

    // Resolve slow switch A -> must be discarded and leave B active
    let switchAResult = true;
    await act(async () => {
      slowGateA.resolve();
      switchAResult = await switchAPromise;
      await flushMicrotasks(12);
    });
    expect(switchAResult).toBe(false);
    expect(mounted.result.current.activeProjectId).toBe(indexB.id);
    expect(mounted.result.current.projectIndex?.name).toBe('ProjB');

    await mounted.unmount();
  });

  it('supports clearProjectCache while preserving registry/handle and falls back on removeProject / clearProject (Q2)', async () => {
    const memoryBackend = createMemoryProjectStorage();
    const indexA = scanProjectFiles([{ path: 'Alpha/relax/CONTCAR', size: POSCAR_OLD.length }], {
      projectName: 'Alpha',
      sourceType: 'folder',
    });
    const indexB = scanProjectFiles([{ path: 'Beta/relax/CONTCAR', size: POSCAR_NEW.length }], {
      projectName: 'Beta',
      sourceType: 'folder',
    });

    await savePersistedProject(
      { index: indexA, referenceNodeId: null, expandedNodeIds: [], activeNodeId: null },
      new Map([['relax/CONTCAR', POSCAR_OLD]]),
      { backend: memoryBackend, now: () => 1_000 },
    );
    await savePersistedProject(
      { index: indexB, referenceNodeId: null, expandedNodeIds: [], activeNodeId: null },
      new Map([['relax/CONTCAR', POSCAR_NEW]]),
      { backend: memoryBackend, now: () => 2_000 },
    );

    const mounted = await renderHook<UseProjectWorkspaceReturn, UseProjectWorkspaceOptions>(
      (props) => useProjectWorkspace(props),
      { initialProps: { storageOptions: { backend: memoryBackend } } },
    );
    await act(async () => {
      await flushMicrotasks(12);
    });

    expect(mounted.result.current.activeProjectId).toBe(indexB.id);
    expect(mounted.result.current.registeredProjects).toHaveLength(2);
    expect(mounted.result.current.cacheQuotaSummary.usedFileBytes).toBeGreaterThan(0);

    // Clear cache only for active project Beta
    await act(async () => {
      const ok = await mounted.result.current.clearProjectCache(indexB.id);
      expect(ok).toBe(true);
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.activeProjectId).toBe(indexB.id);
    expect(mounted.result.current.registeredProjects).toHaveLength(2);
    const betaEntry = mounted.result.current.registeredProjects.find(
      (p) => p.projectId === indexB.id,
    );
    expect(betaEntry?.cachedFileBytes).toBe(0);
    expect(
      await loadCachedProjectFile('relax/CONTCAR', { backend: memoryBackend, projectId: indexB.id }),
    ).toBeNull();
    // Cached flag on active tree updated to false
    expect(
      mounted.result.current.projectIndex?.rootNodes[0]?.calculation?.files[0]?.cached,
    ).toBe(false);

    // clearProject() aliases removeProject(activeProjectId) and automatically falls back to Alpha (Q2)
    await act(async () => {
      await mounted.result.current.clearProject();
      await flushMicrotasks(16);
    });
    expect(mounted.result.current.activeProjectId).toBe(indexA.id);
    expect(mounted.result.current.projectIndex?.name).toBe('Alpha');
    expect(mounted.result.current.registeredProjects).toHaveLength(1);

    // Removing the last project resets cleanly to empty workspace state
    await act(async () => {
      const removed = await mounted.result.current.removeProject(indexA.id);
      expect(removed).toBe(true);
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.activeProjectId).toBeNull();
    expect(mounted.result.current.projectIndex).toBeNull();
    expect(mounted.result.current.registeredProjects).toHaveLength(0);

    await mounted.unmount();
  });

  it('tracks overviewExpandedFolderIds in memory per project without IDB writes, preserves manual state across switches, and resets on fresh import or clear', async () => {
    const memoryBackend = createMemoryProjectStorage();
    let updateMetaCalls = 0;
    const spiedBackend: ProjectStorageBackend = {
      ...memoryBackend,
      async updateMeta(state: PersistedProjectState): Promise<void> {
        updateMetaCalls += 1;
        return memoryBackend.updateMeta(state);
      },
    };

    const mounted = await renderHook<UseProjectWorkspaceReturn, UseProjectWorkspaceOptions>(
      (props) => useProjectWorkspace(props),
      {
        strictMode: true,
        initialProps: { storageOptions: { backend: spiedBackend } },
      },
    );

    await act(async () => {
      await flushMicrotasks(8);
    });

    // 1. Import single-root Project A: only depth-0 folder ('folder::RootA') starts expanded
    const projAFiles = [
      makeFakeBrowserFile('RootA/README.txt', 'note'),
      makeFakeBrowserFile('RootA/Sub1/Mat1/POSCAR', POSCAR_OLD),
      makeFakeBrowserFile('RootA/Sub2/Mat2/CONTCAR', POSCAR_NEW),
    ];
    await act(async () => {
      await mounted.result.current.importProjectFromFolder(projAFiles, 'RootA');
      await flushMicrotasks(12);
    });
    const projAId = mounted.result.current.activeProjectId!;
    expect(Array.from(mounted.result.current.overviewExpandedFolderIds)).toEqual([
      'folder::RootA',
    ]);

    // 2. Toggle/set overview folders under StrictMode -> 0 IDB updateMeta writes
    updateMetaCalls = 0;
    await act(async () => {
      mounted.result.current.toggleOverviewFolderExpanded('folder::RootA');
      mounted.result.current.setOverviewFolderExpanded('folder::RootA/Sub1', true);
      await flushMicrotasks(8);
    });
    expect(updateMetaCalls).toBe(0);
    expect(Array.from(mounted.result.current.overviewExpandedFolderIds)).toEqual([
      'folder::RootA/Sub1',
    ]);

    // 3. Import multi-root Project B (unwrapped sibling folders) -> starts all collapsed ([])
    const projBFiles = [
      makeFakeBrowserFile('WrapB/SubX/MatX/POSCAR', POSCAR_OLD),
      makeFakeBrowserFile('WrapB/SubY/MatY/CONTCAR', POSCAR_NEW),
    ];
    await act(async () => {
      await mounted.result.current.importProjectFromFolder(projBFiles, 'WrapB');
      await flushMicrotasks(12);
    });
    const projBId = mounted.result.current.activeProjectId!;
    expect(projBId).not.toBe(projAId);
    expect(Array.from(mounted.result.current.overviewExpandedFolderIds)).toEqual([]);

    // Manually expand SubX on Project B
    await act(async () => {
      mounted.result.current.setOverviewFolderExpanded('folder::SubX', true);
      await flushMicrotasks(8);
    });
    expect(Array.from(mounted.result.current.overviewExpandedFolderIds)).toEqual([
      'folder::SubX',
    ]);

    // 4. Switch back to Project A -> manual expansion state for Project A is intact
    await act(async () => {
      await mounted.result.current.switchProject(projAId);
      await flushMicrotasks(12);
    });
    expect(Array.from(mounted.result.current.overviewExpandedFolderIds)).toEqual([
      'folder::RootA/Sub1',
    ]);

    // 5. Switch to Project B and clear it -> Project B removed, falls back to Project A with intact state
    await act(async () => {
      await mounted.result.current.switchProject(projBId);
      await flushMicrotasks(12);
    });
    expect(Array.from(mounted.result.current.overviewExpandedFolderIds)).toEqual([
      'folder::SubX',
    ]);

    await act(async () => {
      await mounted.result.current.clearProject();
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.activeProjectId).toBe(projAId);
    expect(Array.from(mounted.result.current.overviewExpandedFolderIds)).toEqual([
      'folder::RootA/Sub1',
    ]);

    // 6. Fresh import of a new folder project resets to that project's default expansion
    const projAFreshFiles = [
      makeFakeBrowserFile('RootA/README.txt', 'note'),
      makeFakeBrowserFile('RootA/Sub1/Mat1/POSCAR', POSCAR_OLD),
      makeFakeBrowserFile('RootA/Sub3/Mat3/POSCAR', POSCAR_NEW),
    ];
    await act(async () => {
      await mounted.result.current.importProjectFromFolder(projAFreshFiles, 'RootA');
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.activeProjectId).not.toBe(projAId);
    expect(Array.from(mounted.result.current.overviewExpandedFolderIds)).toEqual([
      'folder::RootA',
    ]);

    // 7. Removing all projects resets overviewExpandedFolderIds to empty
    await act(async () => {
      await mounted.result.current.clearProject();
      await flushMicrotasks(12);
      await mounted.result.current.clearProject();
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.activeProjectId).toBeNull();
    expect(Array.from(mounted.result.current.overviewExpandedFolderIds)).toEqual([]);

    await mounted.unmount();
  });
});
