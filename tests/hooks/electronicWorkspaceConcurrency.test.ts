import { useMemo, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getBandValueIndex } from '../../src/analysis/electronic';
import {
  buildElectronicGroups,
  createMemoryProjectStorage,
  findProjectNodeById,
  scanProjectFiles,
  type ElectronicCacheRecord,
  type ElectronicGroup,
  type ProjectFileEntry,
  type ProjectIndex,
  type ProjectStorageBackend,
  type ProjectTreeNode,
} from '../../src/project';
import {
  createEmptyElectronicTabsState,
  createInitialWorkspaceTabsState,
  useElectronicWorkspace,
  useProjectWorkspace,
  type ElectronicCacheGuard,
  type OpenProjectFileStreamResult,
  type ReadNodeFileTextResult,
  type UseElectronicWorkspaceOptions,
  type UseElectronicWorkspaceReturn,
} from '../../src/hooks';
import {
  useProjectElectronicBridge,
  type WorkspaceMainView,
} from '../../src/hooks/useProjectElectronicBridge';
import {
  createControlledByteStream,
  createDeferred,
  flushMicrotasks,
  type ControlledByteStream,
  type Deferred,
} from '../helpers/deferred';
import {
  act,
  installTestDomGlobals,
  renderHook,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

const SAMPLE_POSCAR = [
  'CsPbBr3',
  '1.0',
  '5.87 0.00 0.00',
  '0.00 5.87 0.00',
  '0.00 0.00 5.87',
  'Pb Br',
  '1 2',
  'Direct',
  '0.0 0.0 0.0',
  '0.5 0.0 0.0',
  '0.0 0.5 0.0',
].join('\n');

const SAMPLE_KPOINTS = [
  'Cubic path',
  '2',
  'Line-mode',
  'Reciprocal',
  '0.0 0.0 0.0 ! G',
  '0.5 0.5 0.5 ! R',
].join('\n');

function makeEigenvalText(cbmEnergyEv: number): string {
  const cbm = cbmEnergyEv.toFixed(6);
  return [
    '    3    3    1    1',
    '  0.2000000E+02  0.5870000E-09  0.5870000E-09  0.5870000E-09  0.5000000E-15',
    '  1.0000000E-04',
    '  CAR',
    '  TestMaterial',
    '   16    2    2',
    '',
    '  0.0000000E+00  0.0000000E+00  0.0000000E+00  0.5000000E+00',
    '    1       -0.500000   1.000000',
    `    2        ${cbm}   0.000000`,
    '',
    '  0.5000000E+00  0.5000000E+00  0.5000000E+00  0.5000000E+00',
    '    1       -0.200000   1.000000',
    `    2        ${(cbmEnergyEv - 0.1).toFixed(6)}   0.000000`,
  ].join('\n');
}

function makeProcarText(cbmEnergyEv: number): string {
  const e1 = cbmEnergyEv.toFixed(8);
  const e2 = (cbmEnergyEv - 0.1).toFixed(8);
  return [
    'PROCAR lm decomposed',
    '# of k-points:    2         # of bands:   2         # of ions:   3',
    '',
    ' k-point    1 :    0.00000000 0.00000000 0.00000000     weight = 0.50000000',
    '',
    'band   1 # energy   -0.50000000 # occ.  2.00000000',
    '',
    'ion      s     py     pz     px    dxy    dyz    dz2    dxz  x2-y2    tot',
    '  1  0.200  0.000  0.000  0.000  0.000  0.000  0.000  0.000  0.000  0.200',
    '  2  0.000  0.250  0.100  0.050  0.000  0.000  0.000  0.000  0.000  0.400',
    '  3  0.000  0.250  0.100  0.050  0.000  0.000  0.000  0.000  0.000  0.400',
    'tot  0.200  0.500  0.200  0.100  0.000  0.000  0.000  0.000  0.000  1.000',
    '',
    `band   2 # energy    ${e1} # occ.  0.00000000`,
    '',
    'ion      s     py     pz     px    dxy    dyz    dz2    dxz  x2-y2    tot',
    '  1  0.100  0.300  0.200  0.200  0.000  0.000  0.000  0.000  0.000  0.800',
    '  2  0.000  0.050  0.050  0.000  0.000  0.000  0.000  0.000  0.000  0.100',
    '  3  0.000  0.050  0.050  0.000  0.000  0.000  0.000  0.000  0.000  0.100',
    'tot  0.100  0.400  0.300  0.200  0.000  0.000  0.000  0.000  0.000  1.000',
    '',
    ' k-point    2 :    0.50000000 0.50000000 0.50000000     weight = 0.50000000',
    '',
    'band   1 # energy   -0.20000000 # occ.  2.00000000',
    '',
    'ion      s     py     pz     px    dxy    dyz    dz2    dxz  x2-y2    tot',
    '  1  0.300  0.000  0.000  0.000  0.000  0.000  0.000  0.000  0.000  0.300',
    '  2  0.000  0.350  0.000  0.000  0.000  0.000  0.000  0.000  0.000  0.350',
    '  3  0.000  0.350  0.000  0.000  0.000  0.000  0.000  0.000  0.000  0.350',
    'tot  0.300  0.700  0.000  0.000  0.000  0.000  0.000  0.000  0.000  1.000',
    '',
    `band   2 # energy    ${e2} # occ.  0.00000000`,
    '',
    'ion      s     py     pz     px    dxy    dyz    dz2    dxz  x2-y2    tot',
    '  1  0.050  0.350  0.200  0.200  0.000  0.000  0.000  0.000  0.000  0.800',
    '  2  0.000  0.050  0.050  0.000  0.000  0.000  0.000  0.000  0.000  0.100',
    '  3  0.000  0.050  0.050  0.000  0.000  0.000  0.000  0.000  0.000  0.100',
    'tot  0.050  0.450  0.300  0.200  0.000  0.000  0.000  0.000  0.000  1.000',
  ].join('\n');
}

function makeDoscarText(eFermi: number): string {
  return [
    '    3    3    0    0',
    '  0.2000000E+02  0.5870000E-09  0.5870000E-09  0.5870000E-09  0.5000000E-15',
    '  1.0000000E-04',
    '  CAR',
    '  TestMaterial',
    `    4.00000000   -4.00000000     3   ${eFermi.toFixed(8)}  1.00000000`,
    '   -1.000  2.5000E+00  2.5000E+00',
    '    0.000  0.0000E+00  2.5000E+00',
    '    2.000  1.8000E+00  4.3000E+00',
  ].join('\n');
}

function makeStatefulElectronicCacheGuard(): {
  readonly guard: ElectronicCacheGuard;
  readonly markMutated: (paths: readonly string[]) => number;
  readonly getDirtyPaths: () => readonly string[];
} {
  let epoch = 0;
  const pathEpochs = new Map<string, number>();
  const dirtyPaths = new Set<string>();

  const guard: ElectronicCacheGuard = {
    captureReadEpoch: () => epoch,
    hasDirtyInvalidatedPath: (paths) => paths.some((p) => dirtyPaths.has(p)),
    hasPathMutatedSince: (paths, startEpoch) =>
      paths.some((p) => (pathEpochs.get(p) ?? 0) > startEpoch),
    markPathsRevalidated: (paths, startEpoch) => {
      for (const p of paths) {
        if ((pathEpochs.get(p) ?? 0) <= startEpoch) {
          dirtyPaths.delete(p);
        }
      }
    },
  };

  return {
    guard,
    markMutated(paths: readonly string[]): number {
      epoch += 1;
      for (const p of paths) {
        pathEpochs.set(p, epoch);
        dirtyPaths.add(p);
      }
      return epoch;
    },
    getDirtyPaths: () => Array.from(dirtyPaths),
  };
}

function createSpyElectronicBackend(): {
  readonly backend: ProjectStorageBackend;
  readonly savedRecords: ElectronicCacheRecord[];
} {
  const base = createMemoryProjectStorage();
  const savedRecords: ElectronicCacheRecord[] = [];
  const backend: ProjectStorageBackend = {
    ...base,
    async putElectronicCache(record: ElectronicCacheRecord): Promise<void> {
      savedRecords.push(record);
      await base.putElectronicCache?.(record);
    },
  };
  return { backend, savedRecords };
}

function buildMultiGroupFixture() {
  const filesByPath = new Map<string, string>([
    ['matA/band/POSCAR', SAMPLE_POSCAR],
    ['matA/band/KPOINTS', SAMPLE_KPOINTS],
    ['matA/band/EIGENVAL', makeEigenvalText(1.5)],
    ['matA/band/PROCAR', makeProcarText(1.5)],
    ['matA/dos/DOSCAR', makeDoscarText(0.0)],
    ['matB/band/POSCAR', SAMPLE_POSCAR],
    ['matB/band/KPOINTS', SAMPLE_KPOINTS],
    ['matB/band/EIGENVAL', makeEigenvalText(2.2)],
    ['matB/band/PROCAR', makeProcarText(2.2)],
    ['matB/dos/DOSCAR', makeDoscarText(0.0)],
    ['matC/band/POSCAR', SAMPLE_POSCAR],
    ['matC/band/KPOINTS', SAMPLE_KPOINTS],
    ['matC/band/EIGENVAL', makeEigenvalText(3.1)],
    ['matC/band/PROCAR', makeProcarText(3.1)],
    ['matC/dos/DOSCAR', makeDoscarText(0.0)],
  ]);

  const encoder = new TextEncoder();
  const projectIndex = scanProjectFiles(
    Array.from(filesByPath.entries()).map(([path, text]) => ({
      path,
      size: encoder.encode(text).byteLength,
      lastModified: 1_720_000_000_000,
    })),
    {
      projectName: 'MultiGroupProject',
      sourceType: 'folder',
    },
  );

  const groups = buildElectronicGroups(projectIndex);
  const groupA = groups.find((g) => g.displayName === 'matA')!;
  const groupB = groups.find((g) => g.displayName === 'matB')!;
  const groupC = groups.find((g) => g.displayName === 'matC')!;

  return { projectIndex, groups, groupA, groupB, groupC, filesByPath };
}

function findEntryOnNode(
  projectIndex: ProjectIndex,
  nodeId: string,
  filePath: string,
): { readonly node: ProjectTreeNode; readonly fileEntry: ProjectFileEntry } | null {
  const node = findProjectNodeById(projectIndex.rootNodes, nodeId);
  if (!node) return null;
  const existing = node.calculation?.files.find(
    (f) => f.relativePath === filePath || f.sourcePath === filePath,
  );
  if (existing) {
    return { node, fileEntry: existing };
  }
  const name = filePath.split('/').pop() ?? filePath;
  return {
    node,
    fileEntry: {
      id: filePath,
      name,
      relativePath: filePath,
      sourcePath: filePath,
      size: 0,
      role: 'electronic',
      cached: false,
    },
  };
}

const DEFAULT_COLOR_RESOLVER = (): string => '#3b82f6';

describe('hooks/useElectronicWorkspace concurrency, DW-02 cancellation, and DW-03 cache write-through', () => {
  let originalAbortController: typeof AbortController;
  let createdSignals: AbortSignal[];

  beforeEach(() => {
    installTestDomGlobals();
    createdSignals = [];
    originalAbortController = globalThis.AbortController;
    class TrackingAbortController extends originalAbortController {
      constructor() {
        super();
        createdSignals.push(this.signal);
      }
    }
    globalThis.AbortController = TrackingAbortController;
  });

  afterEach(() => {
    globalThis.AbortController = originalAbortController;
    uninstallTestDomGlobals();
  });

  it('aborts superseded AbortSignals on rapid A -> B -> C group switches and commits only group C', async () => {
    const { projectIndex, groups, groupA, groupB, groupC, filesByPath } = buildMultiGroupFixture();
    const { backend, savedRecords } = createSpyElectronicBackend();
    const streamsByPath = new Map<string, ControlledByteStream>();

    const readNodeFileText = async (
      nodeId: string,
      overrideFilePath?: string,
    ): Promise<ReadNodeFileTextResult> => {
      const targetPath = overrideFilePath ?? '';
      const resolved = findEntryOnNode(projectIndex, nodeId, targetPath);
      const text = filesByPath.get(targetPath);
      if (!resolved || text === undefined) {
        return { ok: false, code: 'file-not-found', message: `Missing ${targetPath}` };
      }
      return {
        ok: true,
        text,
        node: resolved.node,
        fileEntry: resolved.fileEntry,
      };
    };

    const openProjectFileStream = async (
      nodeId: string,
      fileRelativePath: string,
    ): Promise<OpenProjectFileStreamResult> => {
      const resolved = findEntryOnNode(projectIndex, nodeId, fileRelativePath);
      const text = filesByPath.get(fileRelativePath);
      if (!resolved || text === undefined) {
        return { ok: false, code: 'file-not-found', message: `Missing ${fileRelativePath}` };
      }
      const controlled = createControlledByteStream();
      streamsByPath.set(fileRelativePath, controlled);
      return {
        ok: true,
        stream: controlled.iterable,
        totalBytes: new TextEncoder().encode(text).byteLength,
        node: resolved.node,
        fileEntry: resolved.fileEntry,
      };
    };

    const options: UseElectronicWorkspaceOptions = {
      projectIndex,
      electronicGroups: groups,
      readNodeFileText,
      readProjectFileTailText: async () => ({
        ok: false,
        code: 'file-not-found',
        message: 'OUTCAR tail not used in PROCAR-only fixture',
      }),
      openProjectFileStream,
      resolveEffectiveElementColor: DEFAULT_COLOR_RESOLVER,
      electronicCacheOptions: { backend },
      plotPrefsStorage: null,
    };

    const mounted = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      { initialProps: options },
    );

    const procarA = filesByPath.get('matA/band/PROCAR')!;
    const procarB = filesByPath.get('matB/band/PROCAR')!;
    const procarC = filesByPath.get('matC/band/PROCAR')!;

    // 1. Start group A and pause after first PROCAR chunk
    let loadAPromise!: Promise<boolean>;
    await act(async () => {
      loadAPromise = mounted.result.current.loadElectronicFromGroup(groupA);
      await flushMicrotasks(12);
    });
    const streamA = streamsByPath.get('matA/band/PROCAR');
    expect(streamA).toBeDefined();
    await streamA!.waitForPull(1);
    const signalA = createdSignals[0]!;
    expect(signalA.aborted).toBe(false);

    await act(async () => {
      streamA!.push(procarA.slice(0, 140));
      await streamA!.waitForPull(2);
    });

    // 2. Immediately switch to group B -> signalA must abort
    let loadBPromise!: Promise<boolean>;
    await act(async () => {
      loadBPromise = mounted.result.current.loadElectronicFromGroup(groupB);
      await flushMicrotasks(12);
    });
    expect(signalA.aborted).toBe(true);
    const streamB = streamsByPath.get('matB/band/PROCAR');
    expect(streamB).toBeDefined();
    await streamB!.waitForPull(1);
    const signalB = createdSignals[1]!;
    expect(signalB.aborted).toBe(false);

    await act(async () => {
      streamB!.push(procarB.slice(0, 140));
      await streamB!.waitForPull(2);
    });

    // 3. Immediately switch to group C -> signalB must abort
    let loadCPromise!: Promise<boolean>;
    await act(async () => {
      loadCPromise = mounted.result.current.loadElectronicFromGroup(groupC);
      await flushMicrotasks(12);
    });
    expect(signalB.aborted).toBe(true);
    const streamC = streamsByPath.get('matC/band/PROCAR');
    expect(streamC).toBeDefined();
    await streamC!.waitForPull(1);
    const signalC = createdSignals[2]!;
    expect(signalC.aborted).toBe(false);

    // Push remaining stale chunks for A and B to prove aborted streams never pollute state or cache
    await act(async () => {
      streamA!.push(procarA.slice(140));
      streamA!.close();
      streamB!.push(procarB.slice(140));
      streamB!.close();
      await flushMicrotasks(12);
    });

    expect(await loadAPromise).toBe(false);
    expect(await loadBPromise).toBe(false);
    expect(streamA!.isReturned()).toBe(true);
    expect(streamB!.isReturned()).toBe(true);

    // Complete group C stream
    await act(async () => {
      streamC!.push(procarC.slice(0, 200));
      streamC!.push(procarC.slice(200));
      streamC!.close();
      await loadCPromise;
      await flushMicrotasks(12);
    });

    expect(await loadCPromise).toBe(true);
    expect(mounted.result.current.status).toBe('ready');
    expect(mounted.result.current.groupId).toBe(groupC.id);
    expect(mounted.result.current.groupName).toBe('matC');
    expect(mounted.result.current.activeSourcePaths).toContain('matC/band/PROCAR');
    expect(mounted.result.current.activeSourcePaths).not.toContain('matA/band/PROCAR');
    expect(mounted.result.current.bandData).not.toBeNull();
    // Verify committed eigenvalues belong to group C (CBM = 3.1 eV at k=0, band=1)
    const cbmAtGamma =
      mounted.result.current.bandData!.energiesUp[
        getBandValueIndex(0, 1, mounted.result.current.bandData!.nBands)
      ];
    expect(cbmAtGamma).toBeCloseTo(3.1, 4);

    // Only group C should have been persisted to electronic_cache
    expect(savedRecords).toHaveLength(1);
    expect(savedRecords[0]!.sourcePaths).toContain('matC/band/PROCAR');

    await mounted.unmount();
  });

  it('restores group A title, activeGroup, and activeSourcePaths on mid-stream cancelElectronicLoad() and clears stale curves on error (DW-02)', async () => {
    const { projectIndex, groups, groupA, groupB, groupC, filesByPath } = buildMultiGroupFixture();
    const { backend } = createSpyElectronicBackend();
    const streamsByPath = new Map<string, ControlledByteStream>();
    let failGroupCReads = false;

    const readNodeFileText = async (
      nodeId: string,
      overrideFilePath?: string,
    ): Promise<ReadNodeFileTextResult> => {
      const targetPath = overrideFilePath ?? '';
      if (failGroupCReads && targetPath.startsWith('matC/')) {
        return { ok: false, code: 'read-failed', message: 'Simulated disk read failure' };
      }
      const resolved = findEntryOnNode(projectIndex, nodeId, targetPath);
      const text = filesByPath.get(targetPath);
      if (!resolved || text === undefined) {
        return { ok: false, code: 'file-not-found', message: `Missing ${targetPath}` };
      }
      return {
        ok: true,
        text,
        node: resolved.node,
        fileEntry: resolved.fileEntry,
      };
    };

    const openProjectFileStream = async (
      nodeId: string,
      fileRelativePath: string,
    ): Promise<OpenProjectFileStreamResult> => {
      if (failGroupCReads && fileRelativePath.startsWith('matC/')) {
        return { ok: false, code: 'read-failed', message: 'Simulated stream failure' };
      }
      const resolved = findEntryOnNode(projectIndex, nodeId, fileRelativePath);
      const text = filesByPath.get(fileRelativePath);
      if (!resolved || text === undefined) {
        return { ok: false, code: 'file-not-found', message: `Missing ${fileRelativePath}` };
      }
      const controlled = createControlledByteStream();
      streamsByPath.set(fileRelativePath, controlled);
      return {
        ok: true,
        stream: controlled.iterable,
        totalBytes: new TextEncoder().encode(text).byteLength,
        node: resolved.node,
        fileEntry: resolved.fileEntry,
      };
    };

    const mounted = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      {
        initialProps: {
          projectIndex,
          electronicGroups: groups,
          readNodeFileText,
          readProjectFileTailText: async () => ({
            ok: false,
            code: 'file-not-found',
            message: 'OUTCAR tail not used in PROCAR-only fixture',
          }),
          openProjectFileStream,
          resolveEffectiveElementColor: DEFAULT_COLOR_RESOLVER,
          electronicCacheOptions: { backend },
          plotPrefsStorage: null,
        },
      },
    );

    const procarA = filesByPath.get('matA/band/PROCAR')!;
    const procarB = filesByPath.get('matB/band/PROCAR')!;

    // 1. Fully load and commit group A
    await act(async () => {
      const p = mounted.result.current.loadElectronicFromGroup(groupA);
      await flushMicrotasks(12);
      const streamA = streamsByPath.get('matA/band/PROCAR')!;
      streamA.push(procarA);
      streamA.close();
      expect(await p).toBe(true);
      await flushMicrotasks(8);
    });

    const committedPathsA = [...mounted.result.current.activeSourcePaths];
    expect(mounted.result.current.status).toBe('ready');
    expect(mounted.result.current.groupId).toBe(groupA.id);
    expect(mounted.result.current.groupName).toBe('matA');
    expect(committedPathsA).toContain('matA/band/PROCAR');
    expect(mounted.result.current.bandData).not.toBeNull();

    // 2. Start loading group B and pause mid-stream
    let loadBPromise!: Promise<boolean>;
    await act(async () => {
      loadBPromise = mounted.result.current.loadElectronicFromGroup(groupB);
      await flushMicrotasks(12);
    });
    const streamB = streamsByPath.get('matB/band/PROCAR')!;
    await streamB.waitForPull(1);
    const signalB = createdSignals[createdSignals.length - 1]!;
    expect(mounted.result.current.status).toBe('loading');
    expect(mounted.result.current.groupName).toBe('matB');

    await act(async () => {
      streamB.push(procarB.slice(0, 120));
      await streamB.waitForPull(2);
    });

    // 3. Cancel mid-stream: DW-02 must fully restore group A metadata & activeSourcePaths
    await act(async () => {
      mounted.result.current.cancelElectronicLoad();
      streamB.push(procarB.slice(120));
      streamB.close();
      await loadBPromise;
      await flushMicrotasks(8);
    });

    expect(signalB.aborted).toBe(true);
    expect(mounted.result.current.status).toBe('ready');
    expect(mounted.result.current.groupId).toBe(groupA.id);
    expect(mounted.result.current.groupName).toBe('matA');
    expect(mounted.result.current.activeGroup?.id).toBe(groupA.id);
    expect(mounted.result.current.activeSourcePaths).toEqual(committedPathsA);
    const restoredCbm =
      mounted.result.current.bandData!.energiesUp[
        getBandValueIndex(0, 1, mounted.result.current.bandData!.nBands)
      ];
    expect(restoredCbm).toBeCloseTo(1.5, 4);

    // 4. DW-02 error path: switching to a broken group must clear stale band/DOS curves
    failGroupCReads = true;
    await act(async () => {
      const ok = await mounted.result.current.loadElectronicFromGroup(groupC);
      expect(ok).toBe(false);
      await flushMicrotasks(8);
    });
    expect(mounted.result.current.status).toBe('error');
    expect(mounted.result.current.bandData).toBeNull();
    expect(mounted.result.current.dosData).toBeNull();

    await mounted.unmount();
  });

  it('blocks stale Write-Through electronic_cache overwrite when a source file mutates mid-stream (DW-03)', async () => {
    const { projectIndex, groups, groupA, filesByPath } = buildMultiGroupFixture();
    const { backend, savedRecords } = createSpyElectronicBackend();
    const cacheGuardHarness = makeStatefulElectronicCacheGuard();
    const streamsByPath = new Map<string, ControlledByteStream>();

    const readNodeFileText = async (
      nodeId: string,
      overrideFilePath?: string,
    ): Promise<ReadNodeFileTextResult> => {
      const targetPath = overrideFilePath ?? '';
      const resolved = findEntryOnNode(projectIndex, nodeId, targetPath);
      const text = filesByPath.get(targetPath);
      if (!resolved || text === undefined) {
        return { ok: false, code: 'file-not-found', message: `Missing ${targetPath}` };
      }
      return {
        ok: true,
        text,
        node: resolved.node,
        fileEntry: resolved.fileEntry,
      };
    };

    const openProjectFileStream = async (
      nodeId: string,
      fileRelativePath: string,
    ): Promise<OpenProjectFileStreamResult> => {
      const resolved = findEntryOnNode(projectIndex, nodeId, fileRelativePath);
      const text = filesByPath.get(fileRelativePath);
      if (!resolved || text === undefined) {
        return { ok: false, code: 'file-not-found', message: `Missing ${fileRelativePath}` };
      }
      const controlled = createControlledByteStream();
      streamsByPath.set(fileRelativePath, controlled);
      return {
        ok: true,
        stream: controlled.iterable,
        totalBytes: new TextEncoder().encode(text).byteLength,
        node: resolved.node,
        fileEntry: resolved.fileEntry,
      };
    };

    const mounted = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      {
        initialProps: {
          projectIndex,
          electronicGroups: groups,
          readNodeFileText,
          readProjectFileTailText: async () => ({
            ok: false,
            code: 'file-not-found',
            message: 'OUTCAR tail not used in PROCAR-only fixture',
          }),
          openProjectFileStream,
          resolveEffectiveElementColor: DEFAULT_COLOR_RESOLVER,
          electronicCacheOptions: { backend },
          electronicCacheGuard: cacheGuardHarness.guard,
          plotPrefsStorage: null,
        },
      },
    );

    const procarA = filesByPath.get('matA/band/PROCAR')!;

    // 1. Start loading group A at epoch 0 and pause mid-stream
    let load1Promise!: Promise<boolean>;
    await act(async () => {
      load1Promise = mounted.result.current.loadElectronicFromGroup(groupA);
      await flushMicrotasks(12);
    });
    const stream1 = streamsByPath.get('matA/band/PROCAR')!;
    await stream1.waitForPull(1);

    await act(async () => {
      stream1.push(procarA.slice(0, 150));
      await stream1.waitForPull(2);
    });

    // 2. Simulate disk mutation of matA/band/PROCAR while stream1 is still in flight
    cacheGuardHarness.markMutated(['matA/band/PROCAR']);

    // 3. Finish stream1 -> UI renders parsed data, but stale Write-Through MUST be blocked
    await act(async () => {
      stream1.push(procarA.slice(150));
      stream1.close();
      expect(await load1Promise).toBe(true);
      await flushMicrotasks(12);
    });

    expect(mounted.result.current.status).toBe('ready');
    expect(savedRecords).toHaveLength(0);
    expect(cacheGuardHarness.getDirtyPaths()).toContain('matA/band/PROCAR');

    // 4. Control run: reload cleanly with no concurrent mutation -> Write-Through succeeds and revalidates dirty path
    await act(async () => {
      const p = mounted.result.current.loadElectronicFromGroup(groupA);
      await flushMicrotasks(12);
      const stream2 = streamsByPath.get('matA/band/PROCAR')!;
      stream2.push(procarA);
      stream2.close();
      expect(await p).toBe(true);
      await flushMicrotasks(12);
    });

    expect(savedRecords).toHaveLength(1);
    expect(cacheGuardHarness.getDirtyPaths()).toEqual([]);

    // 5. Subsequent clean load hits binary cache without opening a new PROCAR stream
    streamsByPath.clear();
    await act(async () => {
      const ok = await mounted.result.current.loadElectronicFromGroup(groupA);
      expect(ok).toBe(true);
      await flushMicrotasks(8);
    });
    expect(mounted.result.current.loadedFromBinaryCache).toBe(true);
    expect(streamsByPath.size).toBe(0);

    // 6. Marking the path dirty again blocks stale cache-first hit even though cache record exists
    cacheGuardHarness.markMutated(['matA/band/PROCAR']);
    await act(async () => {
      const p = mounted.result.current.loadElectronicFromGroup(groupA);
      await flushMicrotasks(12);
      const stream3 = streamsByPath.get('matA/band/PROCAR');
      expect(stream3).toBeDefined();
      stream3!.push(procarA);
      stream3!.close();
      expect(await p).toBe(true);
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.loadedFromBinaryCache).toBe(false);

    await mounted.unmount();
  });

  it('merges existing band/DOS group override when handleSetGroupOverride updates the other side (DW-06)', async () => {
    const projectBackend = createMemoryProjectStorage();
    const electronicBackend = createMemoryProjectStorage();
    const NOOP = (): void => {};

    const makeFolderFile = (relativePath: string, content: string): File => {
      const file = new File([content], relativePath.split('/').pop() ?? relativePath, {
        type: 'text/plain',
        lastModified: 1_720_000_000_000,
      });
      Object.defineProperty(file, 'webkitRelativePath', {
        value: relativePath,
        configurable: true,
      });
      return file;
    };

    const folderFiles: File[] = [
      makeFolderFile('OverrideProj/matA/band/POSCAR', SAMPLE_POSCAR),
      makeFolderFile('OverrideProj/matA/band/KPOINTS', SAMPLE_KPOINTS),
      makeFolderFile('OverrideProj/matA/band/EIGENVAL', makeEigenvalText(1.5)),
      makeFolderFile('OverrideProj/matA/dos/DOSCAR', makeDoscarText(0.0)),
      makeFolderFile('OverrideProj/matB/band/POSCAR', SAMPLE_POSCAR),
      makeFolderFile('OverrideProj/matB/band/KPOINTS', SAMPLE_KPOINTS),
      makeFolderFile('OverrideProj/matB/band/EIGENVAL', makeEigenvalText(2.2)),
      makeFolderFile('OverrideProj/matB/dos/DOSCAR', makeDoscarText(0.5)),
    ];

    const mounted = await renderHook(() => {
      const [mainView, setMainView] = useState<WorkspaceMainView>('electronic');
      const [, setOperationError] = useState<string | null>(null);
      const [, setInfoNotice] = useState<string | null>(null);
      const storageOpts = useMemo(() => ({ backend: projectBackend }), []);
      const electronicCacheOpts = useMemo(() => ({ backend: electronicBackend }), []);

      const projectWorkspace = useProjectWorkspace({
        storageOptions: storageOpts,
      });

      const electronicWorkspace = useElectronicWorkspace({
        projectIndex: projectWorkspace.projectIndex,
        readNodeFileText: projectWorkspace.readNodeFileText,
        readProjectFileTailText: projectWorkspace.readProjectFileTailText,
        openProjectFileStream: projectWorkspace.openProjectFileStream,
        resolveEffectiveElementColor: DEFAULT_COLOR_RESOLVER,
        electronicGroups: projectWorkspace.electronicGroups,
        groupOverrides: projectWorkspace.groupOverrides,
        electronicCacheOptions: electronicCacheOpts,
        electronicCacheGuard: projectWorkspace.electronicCacheGuard,
        plotPrefsStorage: null,
      });

      const dummyTabsState = useMemo(() => createInitialWorkspaceTabsState(), []);
      const bridge = useProjectElectronicBridge({
        mainView,
        setMainView,
        projectWorkspace,
        electronicWorkspace,
        activeTreeNodeId: null,
        activeTreeFilePath: null,
        activeWorkspaceTabItem: null,
        tabItems: [],
        tabsState: dummyTabsState,
        liveActive3DDirty: false,
        theme: 'dark',
        globalColorPalette: 'cpk',
        handleSwitchTab: NOOP,
        handleOpenProjectPinnedTab: () => false,
        captureWorkspaceTabsState: () => dummyTabsState,
        replaceWorkspaceTabsState: NOOP,
        pendingRemoveProject: null,
        onOpenPendingRemoveProject: NOOP,
        onClosePendingRemoveProject: NOOP,
        requestLoadAction: NOOP,
        dismissInfoWarnings: NOOP,
        onCloseImportModal: NOOP,
        revealProjectTreePanel: NOOP,
        closeProjectTreePanels: NOOP,
        onOperationError: setOperationError,
        onInfoNotice: setInfoNotice,
      });

      return { projectWorkspace, electronicWorkspace, bridge };
    });

    await act(async () => {
      await flushMicrotasks(12);
    });

    // 1. Import project containing two distinct materials (matA and matB)
    await act(async () => {
      const imported = await mounted.result.current.projectWorkspace.importProjectFromFolder(
        folderFiles,
      );
      expect(imported?.name).toBe('OverrideProj');
      await flushMicrotasks(12);
    });

    const groupA = mounted.result.current.projectWorkspace.electronicGroups.find(
      (g) => g.displayName === 'matA',
    )!;
    const groupB = mounted.result.current.projectWorkspace.electronicGroups.find(
      (g) => g.displayName === 'matB',
    )!;
    expect(groupA).toBeDefined();
    expect(groupB).toBeDefined();
    expect(groupA.bandNodeId).toBeTruthy();
    expect(groupA.dosNodeId).toBeTruthy();
    expect(groupB.bandNodeId).toBeTruthy();
    expect(groupB.dosNodeId).toBeTruthy();

    // 2. Load matA electronic group initially (CBM = 1.5 eV, E_F = 0.0 eV)
    await act(async () => {
      mounted.result.current.bridge.handleSelectElectronicGroup(groupA);
      await flushMicrotasks(20);
    });

    expect(mounted.result.current.electronicWorkspace.status).toBe('ready');
    expect(mounted.result.current.electronicWorkspace.activeGroup?.bandNodeId).toBe(
      groupA.bandNodeId,
    );
    expect(mounted.result.current.electronicWorkspace.activeGroup?.dosNodeId).toBe(
      groupA.dosNodeId,
    );
    const initialCbm =
      mounted.result.current.electronicWorkspace.bandData!.energiesUp[
        getBandValueIndex(0, 1, mounted.result.current.electronicWorkspace.bandData!.nBands)
      ];
    expect(initialCbm).toBeCloseTo(1.5, 4);
    expect(mounted.result.current.electronicWorkspace.resolvedFermi.eFermi).toBeCloseTo(0.0, 4);

    // 3. Override Band side first -> matA uses matB's band (CBM = 2.2 eV) with matA's DOS (E_F = 0.0 eV)
    await act(async () => {
      mounted.result.current.bridge.handleSetGroupOverride(groupA.id, {
        bandNodeId: groupB.bandNodeId,
      });
      await flushMicrotasks(20);
    });

    expect(mounted.result.current.projectWorkspace.groupOverrides[groupA.id]).toEqual({
      bandNodeId: groupB.bandNodeId,
    });
    expect(mounted.result.current.electronicWorkspace.activeGroup?.bandNodeId).toBe(
      groupB.bandNodeId,
    );
    expect(mounted.result.current.electronicWorkspace.activeGroup?.dosNodeId).toBe(
      groupA.dosNodeId,
    );
    const bandOverriddenCbm =
      mounted.result.current.electronicWorkspace.bandData!.energiesUp[
        getBandValueIndex(0, 1, mounted.result.current.electronicWorkspace.bandData!.nBands)
      ];
    expect(bandOverriddenCbm).toBeCloseTo(2.2, 4);
    expect(mounted.result.current.electronicWorkspace.resolvedFermi.eFermi).toBeCloseTo(0.0, 4);

    // 4. DW-06: Override DOS side only -> MUST merge with existing bandNodeId override instead of dropping it
    await act(async () => {
      mounted.result.current.bridge.handleSetGroupOverride(groupA.id, {
        dosNodeId: groupB.dosNodeId,
      });
      await flushMicrotasks(20);
    });

    expect(mounted.result.current.projectWorkspace.groupOverrides[groupA.id]).toEqual({
      bandNodeId: groupB.bandNodeId,
      dosNodeId: groupB.dosNodeId,
    });
    expect(mounted.result.current.electronicWorkspace.activeGroup?.bandNodeId).toBe(
      groupB.bandNodeId,
    );
    expect(mounted.result.current.electronicWorkspace.activeGroup?.dosNodeId).toBe(
      groupB.dosNodeId,
    );
    expect(mounted.result.current.electronicWorkspace.activeGroup?.hasManualOverride).toBe(true);
    const mergedCbm =
      mounted.result.current.electronicWorkspace.bandData!.energiesUp[
        getBandValueIndex(0, 1, mounted.result.current.electronicWorkspace.bandData!.nBands)
      ];
    expect(mergedCbm).toBeCloseTo(2.2, 4);
    expect(mounted.result.current.electronicWorkspace.resolvedFermi.eFermi).toBeCloseTo(0.5, 4);

    // 5. Resetting manual override restores both Band and DOS back to original matA pairing
    await act(async () => {
      mounted.result.current.bridge.handleResetGroupOverride(groupA.id);
      await flushMicrotasks(20);
    });

    expect(mounted.result.current.projectWorkspace.groupOverrides[groupA.id]).toBeUndefined();
    expect(mounted.result.current.electronicWorkspace.activeGroup?.bandNodeId).toBe(
      groupA.bandNodeId,
    );
    expect(mounted.result.current.electronicWorkspace.activeGroup?.dosNodeId).toBe(
      groupA.dosNodeId,
    );
    const resetCbm =
      mounted.result.current.electronicWorkspace.bandData!.energiesUp[
        getBandValueIndex(0, 1, mounted.result.current.electronicWorkspace.bandData!.nBands)
      ];
    expect(resetCbm).toBeCloseTo(1.5, 4);
    expect(mounted.result.current.electronicWorkspace.resolvedFermi.eFermi).toBeCloseTo(0.0, 4);

    await mounted.unmount();
  });

  it('writes electronic plot preferences strictly once per updatePlotSettings call under React 19 StrictMode', async () => {
    const store = new Map<string, string>();
    const setItem = vi.fn((key: string, value: string) => {
      store.set(key, value);
    });
    const spiedStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem,
      removeItem: (key: string) => {
        store.delete(key);
      },
    };

    const mounted = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      {
        strictMode: true,
        initialProps: {
          projectIndex: null,
          readNodeFileText: vi.fn(async () => ({
            ok: false as const,
            code: 'no-project' as const,
            message: 'no project',
          })),
          readProjectFileTailText: vi.fn(async () => ({
            ok: false as const,
            code: 'no-project' as const,
            message: 'no project',
          })),
          openProjectFileStream: vi.fn(async () => ({
            ok: false as const,
            code: 'no-project' as const,
            message: 'no project',
          })),
          resolveEffectiveElementColor: () => '#888888',
          plotPrefsStorage: spiedStorage,
        },
      },
    );

    setItem.mockClear();
    await act(async () => {
      mounted.result.current.updatePlotSettings({ lineWidth: 2.4 });
    });

    expect(mounted.result.current.plotSettings.lineWidth).toBe(2.4);
    expect(setItem).toHaveBeenCalledTimes(1);

    await mounted.unmount();
  });

  it('discards stale handleReloadStaleResource result when active tab changes before load resolves', async () => {
    const loadDeferred = createDeferred<{
      readonly ok: true;
      readonly structure: ReturnType<typeof Object>;
      readonly fileEntry: { readonly relativePath: string };
      readonly ioWarnings: readonly [];
    }>();
    const clearStaleActiveResourceForTarget = vi.fn();
    const requestLoadAction = vi.fn();
    const onOperationError = vi.fn();
    const loadNodeStructure = vi.fn(() => loadDeferred.promise);

    const mockProjectWorkspace = {
      projectIndex: null,
      groupOverrides: {},
      staleActiveResource: {
        target: 'structure' as const,
        label: 'MatA/POSCAR',
        filePath: 'MatA/POSCAR',
        isRemoved: false,
      },
      activeNodeId: 'MatA',
      importProjectFromZip: vi.fn(),
      importProjectFromFolder: vi.fn(),
      importProjectFromDirectoryHandle: vi.fn(),
      importProjectFromZipHandle: vi.fn(),
      pickAndImportDirectoryHandle: vi.fn(),
      pickAndImportZipHandle: vi.fn(),
      reconnectHandle: vi.fn(),
      syncNow: vi.fn(),
      clearStaleActiveResourceForTarget,
      setGroupOverride: vi.fn(),
      resetGroupOverride: vi.fn(),
      loadNodeStructure,
      clearProject: vi.fn(),
      setActiveNodeId: vi.fn(),
    } as unknown as ReturnType<typeof useProjectWorkspace>;

    const mockElectronicWorkspace = {
      activeGroup: null,
      activeBundle: null,
      groupId: null,
      bandGap: null,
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

    const tabA = {
      id: 'tab-a',
      title: 'MatA',
      formula: 'CsPbBr3',
      sourceLabel: 'MatA/POSCAR',
      isDirty: false,
      isActive: true,
      projectNodeId: 'MatA',
      projectFilePath: 'MatA/POSCAR',
    };
    const tabB = {
      id: 'tab-b',
      title: 'MatB',
      formula: 'CsPbBr3',
      sourceLabel: 'MatB/POSCAR',
      isDirty: false,
      isActive: true,
      projectNodeId: 'MatB',
      projectFilePath: 'MatB/POSCAR',
    };
    const dummyTabsState = createInitialWorkspaceTabsState();

    const mounted = await renderHook(
      ({ activeTab }) =>
        useProjectElectronicBridge({
          mainView: '3d',
          setMainView: vi.fn(),
          projectWorkspace: mockProjectWorkspace,
          electronicWorkspace: mockElectronicWorkspace,
          activeTreeNodeId: activeTab.projectNodeId,
          activeTreeFilePath: activeTab.projectFilePath,
          activeWorkspaceTabItem: activeTab,
          tabItems: [tabA, tabB],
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
          requestLoadAction,
          dismissInfoWarnings: vi.fn(),
          onCloseImportModal: vi.fn(),
          revealProjectTreePanel: vi.fn(),
          closeProjectTreePanels: vi.fn(),
          onOperationError,
          onInfoNotice: vi.fn(),
        }),
      {
        initialProps: { activeTab: tabA },
      },
    );

    let reloadPromise!: Promise<void>;
    await act(async () => {
      reloadPromise = mounted.result.current.handleReloadStaleResource();
      await flushMicrotasks(4);
    });
    expect(loadNodeStructure).toHaveBeenCalledWith('MatA', 'MatA/POSCAR');

    // User switches to Tab B while Tab A stale reload is still in flight
    await mounted.rerender({ activeTab: tabB });

    await act(async () => {
      loadDeferred.resolve({
        ok: true,
        structure: {},
        fileEntry: { relativePath: 'MatA/POSCAR' },
        ioWarnings: [],
      });
      await reloadPromise;
      await flushMicrotasks(4);
    });

    // Stale reload must NOT overwrite Tab B or clear stale banner or emit errors
    expect(requestLoadAction).not.toHaveBeenCalled();
    expect(clearStaleActiveResourceForTarget).not.toHaveBeenCalled();
    expect(onOperationError).not.toHaveBeenCalled();

    await mounted.unmount();
  });

  it('prevents slow handleOpenProjectNode completion from snapping back to 3D after switching to electronic view (P1-1)', async () => {
    type DeferredLoadResult = {
      readonly ok: true;
      readonly structure: ReturnType<typeof Object>;
      readonly fileEntry: { readonly relativePath: string };
      readonly ioWarnings: readonly [];
    };

    const pendingLoads: Deferred<DeferredLoadResult>[] = [];
    const loadNodeStructure = vi.fn(() => {
      const deferred = createDeferred<DeferredLoadResult>();
      pendingLoads.push(deferred);
      return deferred.promise;
    });
    const handleOpenProjectPinnedTab = vi.fn(() => true);
    const setActiveNodeId = vi.fn();
    const loadElectronicFromProjectNode = vi.fn(async () => {});
    const loadElectronicFromGroup = vi.fn(async () => {});

    const structureNode = {
      id: 'MatA/relax',
      name: 'relax',
      relativePath: 'MatA/relax',
      kind: 'calculation',
      children: [],
    } as unknown as ProjectTreeNode;
    const electronicNode = {
      id: 'MatA/band',
      name: 'band',
      relativePath: 'MatA/band',
      kind: 'calculation',
      children: [],
    } as unknown as ProjectTreeNode;
    const electronicGroup = {
      id: 'group-MatA',
      displayName: 'MatA',
      materialPath: 'MatA',
      bandNodeId: 'MatA/band',
      dosNodeId: null,
      scfNodeId: null,
      structureNodeId: 'MatA/relax',
      hasBand: true,
      hasDos: false,
      hasProjectedBand: false,
      hasPdos: false,
      isSpinPolarized: false,
    } as unknown as ElectronicGroup;

    const mockProjectWorkspace = {
      projectIndex: null,
      electronicGroups: [electronicGroup],
      groupOverrides: {},
      staleActiveResource: null,
      activeNodeId: null,
      importProjectFromZip: vi.fn(),
      importProjectFromFolder: vi.fn(),
      importProjectFromDirectoryHandle: vi.fn(),
      importProjectFromZipHandle: vi.fn(),
      pickAndImportDirectoryHandle: vi.fn(),
      pickAndImportZipHandle: vi.fn(),
      reconnectHandle: vi.fn(),
      syncNow: vi.fn(),
      clearStaleActiveResourceForTarget: vi.fn(),
      setGroupOverride: vi.fn(),
      resetGroupOverride: vi.fn(),
      loadNodeStructure,
      clearProject: vi.fn(),
      setActiveNodeId,
    } as unknown as ReturnType<typeof useProjectWorkspace>;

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
      loadElectronicFromProjectNode,
      loadElectronicFromGroup,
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
      const bridge = useProjectElectronicBridge({
        mainView,
        setMainView,
        projectWorkspace: mockProjectWorkspace,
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
        handleOpenProjectPinnedTab,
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
        onInfoNotice: vi.fn(),
      });
      return { mainView, setMainView, bridge };
    });

    const resolveLateLoad = async (deferred: Deferred<DeferredLoadResult>, path: string) => {
      await act(async () => {
        deferred.resolve({
          ok: true,
          structure: {},
          fileEntry: { relativePath: path },
          ioWarnings: [],
        });
        await flushMicrotasks(8);
      });
    };

    // Case 1: Slow structure load interrupted by handleChangeMainView('electronic')
    let openPromise1!: Promise<void>;
    await act(async () => {
      openPromise1 = mounted.result.current.bridge.handleOpenProjectNode(structureNode);
      await flushMicrotasks(4);
    });
    expect(pendingLoads).toHaveLength(1);

    await act(async () => {
      mounted.result.current.bridge.handleChangeMainView('electronic');
      await flushMicrotasks(4);
    });
    expect(mounted.result.current.mainView).toBe('electronic');

    await resolveLateLoad(pendingLoads[0]!, 'MatA/relax/CONTCAR');
    await openPromise1;
    expect(mounted.result.current.mainView).toBe('electronic');
    expect(handleOpenProjectPinnedTab).not.toHaveBeenCalled();
    expect(setActiveNodeId).not.toHaveBeenCalled();

    // Reset to 3D for Case 2: interrupted by handlePlotElectronicNode
    await act(async () => {
      mounted.result.current.setMainView('3d');
      await flushMicrotasks(4);
    });
    let openPromise2!: Promise<void>;
    await act(async () => {
      openPromise2 = mounted.result.current.bridge.handleOpenProjectNode(structureNode);
      await flushMicrotasks(4);
    });
    expect(pendingLoads).toHaveLength(2);

    await act(async () => {
      mounted.result.current.bridge.handlePlotElectronicNode(electronicNode);
      await flushMicrotasks(4);
    });
    expect(mounted.result.current.mainView).toBe('electronic');
    expect(loadElectronicFromProjectNode).toHaveBeenCalledWith('MatA/band');

    await resolveLateLoad(pendingLoads[1]!, 'MatA/relax/CONTCAR');
    await openPromise2;
    expect(mounted.result.current.mainView).toBe('electronic');
    expect(handleOpenProjectPinnedTab).not.toHaveBeenCalled();

    // Reset to 3D for Case 3: interrupted by handleSelectElectronicGroup
    await act(async () => {
      mounted.result.current.setMainView('3d');
      await flushMicrotasks(4);
    });
    let openPromise3!: Promise<void>;
    await act(async () => {
      openPromise3 = mounted.result.current.bridge.handleOpenProjectNode(structureNode);
      await flushMicrotasks(4);
    });
    expect(pendingLoads).toHaveLength(3);

    await act(async () => {
      mounted.result.current.bridge.handleSelectElectronicGroup(electronicGroup);
      await flushMicrotasks(4);
    });
    expect(mounted.result.current.mainView).toBe('electronic');
    expect(loadElectronicFromGroup).toHaveBeenCalledWith(electronicGroup);

    await resolveLateLoad(pendingLoads[2]!, 'MatA/relax/CONTCAR');
    await openPromise3;
    expect(mounted.result.current.mainView).toBe('electronic');
    expect(handleOpenProjectPinnedTab).not.toHaveBeenCalled();

    await mounted.unmount();
  });

  it('evicts the 5th electronic tab from 4-slot RAM LRU, rehydrates cold tab from IDB Cache-First without re-reading disk, preserves per-tab Fermi overrides, and honors liveFolderSync path invalidation (Phase 4)', async () => {
    const names = ['mat1', 'mat2', 'mat3', 'mat4', 'mat5'];
    const cbmByName: Record<string, number> = {
      mat1: 1.1,
      mat2: 1.8,
      mat3: 2.3,
      mat4: 2.9,
      mat5: 3.4,
    };
    const filesByPath = new Map<string, string>();
    for (const name of names) {
      filesByPath.set(`${name}/band/POSCAR`, SAMPLE_POSCAR);
      filesByPath.set(`${name}/band/KPOINTS`, SAMPLE_KPOINTS);
      filesByPath.set(`${name}/band/EIGENVAL`, makeEigenvalText(cbmByName[name]!));
      filesByPath.set(`${name}/dos/DOSCAR`, makeDoscarText(0.0));
    }

    const encoder = new TextEncoder();
    const projectIndex = scanProjectFiles(
      Array.from(filesByPath.entries()).map(([path, text]) => ({
        path,
        size: encoder.encode(text).byteLength,
        lastModified: 1_720_000_000_000,
      })),
      { projectName: 'FiveGroupProject', sourceType: 'folder' },
    );
    const groups = buildElectronicGroups(projectIndex);
    const groupByName = new Map(groups.map((g) => [g.displayName, g]));
    const { backend } = createSpyElectronicBackend();
    const cacheGuardHarness = makeStatefulElectronicCacheGuard();

    let diskReadCallsForMat1 = 0;
    const readNodeFileText = async (
      nodeId: string,
      overrideFilePath?: string,
    ): Promise<ReadNodeFileTextResult> => {
      const targetPath = overrideFilePath ?? '';
      if (targetPath.startsWith('mat1/')) {
        diskReadCallsForMat1 += 1;
      }
      const resolved = findEntryOnNode(projectIndex, nodeId, targetPath);
      const text = filesByPath.get(targetPath);
      if (!resolved || text === undefined) {
        return { ok: false, code: 'file-not-found', message: `Missing ${targetPath}` };
      }
      return {
        ok: true,
        text,
        node: resolved.node,
        fileEntry: resolved.fileEntry,
      };
    };

    const mounted = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      {
        initialProps: {
          projectIndex,
          electronicGroups: groups,
          readNodeFileText,
          readProjectFileTailText: async () => ({
            ok: false,
            code: 'file-not-found',
            message: 'No OUTCAR',
          }),
          openProjectFileStream: async () => ({
            ok: false,
            code: 'file-not-found',
            message: 'No PROCAR',
          }),
          resolveEffectiveElementColor: DEFAULT_COLOR_RESOLVER,
          electronicCacheOptions: { backend },
          electronicCacheGuard: cacheGuardHarness.guard,
          plotPrefsStorage: null,
        },
      },
    );

    // 1. Open all 5 material groups sequentially -> 5 tabs open, mat1 evicted from 4-slot RAM LRU
    for (const name of names) {
      await act(async () => {
        const ok = await mounted.result.current.loadElectronicFromGroup(groupByName.get(name)!);
        expect(ok).toBe(true);
        await flushMicrotasks(12);
      });
      if (name === 'mat1') {
        await act(async () => {
          mounted.result.current.setFermiMode('manual');
          mounted.result.current.setManualEFermi(0.75);
        });
      }
    }

    expect(mounted.result.current.electronicTabs).toHaveLength(5);
    expect(mounted.result.current.groupName).toBe('mat5');
    expect(mounted.result.current.fermiMode).toBe('auto');

    // 2. Switch back to cold tab mat1 -> rehydrates from IDB electronic_cache with 0 disk reads and restores manual E_F
    const tab1Id = mounted.result.current.electronicTabs.find((t) => t.title === 'mat1')!.id;
    const readsBeforeColdSwitch = diskReadCallsForMat1;
    await act(async () => {
      const ok = await mounted.result.current.switchElectronicTab(tab1Id);
      expect(ok).toBe(true);
      await flushMicrotasks(12);
    });

    expect(diskReadCallsForMat1).toBe(readsBeforeColdSwitch);
    expect(mounted.result.current.loadedFromBinaryCache).toBe(true);
    expect(mounted.result.current.groupName).toBe('mat1');
    expect(mounted.result.current.fermiMode).toBe('manual');
    expect(mounted.result.current.manualEFermi).toBe(0.75);
    const mat1Cbm =
      mounted.result.current.bandData!.energiesUp[
        getBandValueIndex(0, 1, mounted.result.current.bandData!.nBands)
      ];
    expect(mat1Cbm).toBeCloseTo(1.1, 4);

    // 3. Simulate liveFolderSync path mutation for mat1 + hot cache invalidation -> switching away & back re-reads fresh disk data
    const tab5Id = mounted.result.current.electronicTabs.find((t) => t.title === 'mat5')!.id;
    await act(async () => {
      await mounted.result.current.switchElectronicTab(tab5Id);
      await flushMicrotasks(8);
    });
    filesByPath.set('mat1/band/EIGENVAL', makeEigenvalText(4.2));
    cacheGuardHarness.markMutated(['mat1/band/EIGENVAL']);
    await act(async () => {
      mounted.result.current.invalidateHotCacheByPaths(projectIndex.id, ['mat1/band/EIGENVAL']);
    });

    await act(async () => {
      const ok = await mounted.result.current.switchElectronicTab(tab1Id);
      expect(ok).toBe(true);
      await flushMicrotasks(12);
    });
    expect(diskReadCallsForMat1).toBeGreaterThan(readsBeforeColdSwitch);
    expect(mounted.result.current.loadedFromBinaryCache).toBe(false);
    const updatedMat1Cbm =
      mounted.result.current.bandData!.energiesUp[
        getBandValueIndex(0, 1, mounted.result.current.bandData!.nBands)
      ];
    expect(updatedMat1Cbm).toBeCloseTo(4.2, 4);

    await mounted.unmount();
  });

  it('drops late non-streaming EIGENVAL/DOSCAR response from group A after switching to faster group B (isRequestStale guard)', async () => {
    // Non-PROCAR fixture: relies strictly on isRequestStale (readNodeFileText does not take an AbortSignal)
    const filesByPath = new Map<string, string>([
      ['matA/band/POSCAR', SAMPLE_POSCAR],
      ['matA/band/KPOINTS', SAMPLE_KPOINTS],
      ['matA/band/EIGENVAL', makeEigenvalText(1.4)],
      ['matA/dos/DOSCAR', makeDoscarText(0.1)],
      ['matB/band/POSCAR', SAMPLE_POSCAR],
      ['matB/band/KPOINTS', SAMPLE_KPOINTS],
      ['matB/band/EIGENVAL', makeEigenvalText(2.8)],
      ['matB/dos/DOSCAR', makeDoscarText(0.4)],
    ]);

    const encoder = new TextEncoder();
    const projectIndex = scanProjectFiles(
      Array.from(filesByPath.entries()).map(([path, text]) => ({
        path,
        size: encoder.encode(text).byteLength,
        lastModified: 1_720_000_000_000,
      })),
      { projectName: 'NonProcarRaceProject', sourceType: 'folder' },
    );

    const groups = buildElectronicGroups(projectIndex);
    const groupA = groups.find((g) => g.displayName === 'matA')!;
    const groupB = groups.find((g) => g.displayName === 'matB')!;
    expect(groupA).toBeDefined();
    expect(groupB).toBeDefined();

    const { backend, savedRecords } = createSpyElectronicBackend();
    const cacheGuardHarness = makeStatefulElectronicCacheGuard();
    const matAEigenvalGate = createDeferred<ReadNodeFileTextResult>();
    const matAEigenvalEntered = createDeferred<void>();

    const readNodeFileText = async (
      nodeId: string,
      overrideFilePath?: string,
    ): Promise<ReadNodeFileTextResult> => {
      const targetPath = overrideFilePath ?? '';
      if (targetPath === 'matA/band/EIGENVAL') {
        matAEigenvalEntered.resolve();
        return matAEigenvalGate.promise;
      }
      const resolved = findEntryOnNode(projectIndex, nodeId, targetPath);
      const text = filesByPath.get(targetPath);
      if (!resolved || text === undefined) {
        return { ok: false, code: 'file-not-found', message: `Missing ${targetPath}` };
      }
      return {
        ok: true,
        text,
        node: resolved.node,
        fileEntry: resolved.fileEntry,
      };
    };

    const mounted = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      {
        initialProps: {
          projectIndex,
          electronicGroups: groups,
          readNodeFileText,
          readProjectFileTailText: async () => ({
            ok: false,
            code: 'file-not-found',
            message: 'No OUTCAR',
          }),
          openProjectFileStream: async () => ({
            ok: false,
            code: 'file-not-found',
            message: 'No PROCAR',
          }),
          resolveEffectiveElementColor: DEFAULT_COLOR_RESOLVER,
          electronicCacheOptions: { backend },
          electronicCacheGuard: cacheGuardHarness.guard,
          plotPrefsStorage: null,
        },
      },
    );

    // 1. Begin loading group A -> stalls on non-streaming EIGENVAL read
    let loadAPromise!: Promise<boolean>;
    await act(async () => {
      loadAPromise = mounted.result.current.loadElectronicFromGroup(groupA);
      await matAEigenvalEntered.promise;
    });

    // 2. Immediately switch to faster group B -> finishes cleanly and populates state + cache
    await act(async () => {
      const okB = await mounted.result.current.loadElectronicFromGroup(groupB);
      expect(okB).toBe(true);
      await flushMicrotasks(12);
    });

    expect(mounted.result.current.status).toBe('ready');
    expect(mounted.result.current.groupName).toBe('matB');
    const cbmBAfterB =
      mounted.result.current.bandData!.energiesUp[
        getBandValueIndex(0, 1, mounted.result.current.bandData!.nBands)
      ];
    expect(cbmBAfterB).toBeCloseTo(2.8, 4);
    expect(mounted.result.current.resolvedFermi.eFermi).toBeCloseTo(0.4, 4);
    expect(savedRecords).toHaveLength(1);
    expect((savedRecords[0]!.sourcePaths ?? []).some((p) => p.startsWith('matB/'))).toBe(true);

    // 3. Release stalled group A EIGENVAL read -> late response MUST be dropped without mutating state or cache
    const resolvedA = findEntryOnNode(projectIndex, groupA.bandNodeId!, 'matA/band/EIGENVAL')!;
    await act(async () => {
      matAEigenvalGate.resolve({
        ok: true,
        text: filesByPath.get('matA/band/EIGENVAL')!,
        node: resolvedA.node,
        fileEntry: resolvedA.fileEntry,
      });
      const okA = await loadAPromise;
      expect(okA).toBe(false);
      await flushMicrotasks(16);
    });

    // Final view and binary cache strictly retain ONLY group B
    expect(mounted.result.current.status).toBe('ready');
    expect(mounted.result.current.groupName).toBe('matB');
    expect(mounted.result.current.activeGroup?.displayName).toBe('matB');
    const finalCbm =
      mounted.result.current.bandData!.energiesUp[
        getBandValueIndex(0, 1, mounted.result.current.bandData!.nBands)
      ];
    expect(finalCbm).toBeCloseTo(2.8, 4);
    expect(mounted.result.current.resolvedFermi.eFermi).toBeCloseTo(0.4, 4);
    expect(savedRecords).toHaveLength(1);
    expect(
      savedRecords.every(
        (rec) =>
          (rec.sourcePaths ?? []).length > 0 &&
          (rec.sourcePaths ?? []).every((p) => p.startsWith('matB/')),
      ),
    ).toBe(true);

    await mounted.unmount();
  });
});
