import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mat3, Vec3 } from '../../src/core/types';
import type {
  UnfoldedBandData,
  WavecarHeader,
} from '../../src/analysis/electronic/unfolding';
import {
  buildElectronicGroups,
  computeUnfoldedCacheKey,
  createMemoryProjectStorage,
  findProjectNodeById,
  resolveElectronicBundle,
  saveElectronicCacheEntry,
  scanProjectFiles,
  type ElectronicCacheRecord,
  type ProjectFileEntry,
  type ProjectIndex,
  type ProjectStorageBackend,
  type ProjectTreeNode,
} from '../../src/project';
import {
  DEFAULT_ELECTRONIC_PLOT_SETTINGS,
  computeBundleCacheKey,
  createEmptyElectronicTabsState,
  createInitialWorkspaceTabsState,
  useElectronicWorkspace,
  useProjectWorkspace,
  type ElectronicCacheGuard,
  type OpenProjectBinarySourceResult,
  type OpenProjectFileStreamResult,
  type ReadNodeFileTextResult,
  type UseElectronicWorkspaceOptions,
  type UseElectronicWorkspaceReturn,
} from '../../src/hooks';
import {
  computeUnfoldingPathHash,
  formatUnfoldingEnergyWindowKey,
} from '../../src/hooks/electronic/electronicLoadHelpers';
import type { WorkerLike } from '../../src/hooks/electronic/unfoldingWorkerClient';
import { useProjectElectronicBridge } from '../../src/hooks/useProjectElectronicBridge';
import { useWorkspaceModalControls } from '../../src/hooks/useWorkspaceModalControls';
import type {
  UnfoldingWorkerRequest,
  UnfoldingWorkerResponse,
} from '../../src/workers/unfoldingWorkerProtocol';
import { flushMicrotasks } from '../helpers/deferred';
import {
  act,
  installTestDomGlobals,
  renderHook,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';
import {
  buildIndependentWavecar,
  findGVectorIndex,
  foldPrimitivePathIndependently,
  mulMat3Independent,
} from '../helpers/unfoldingTestFixture';

const PRIM_CUBIC: Mat3 = [
  [3.0, 0, 0],
  [0, 3.0, 0],
  [0, 0, 3.0],
];

const M_2X2X2: Mat3 = [
  [2, 0, 0],
  [0, 2, 0],
  [0, 0, 2],
];

const ASYM_M: Mat3 = [
  [2, 1, 0],
  [0, 1, 0],
  [0, 0, 1],
];

const SUPER_CUBIC_2X2X2: Mat3 = mulMat3Independent(M_2X2X2, PRIM_CUBIC);

const SAMPLE_SUPER_POSCAR = [
  'CubicSuper',
  '1.0',
  '6.00 0.00 0.00',
  '0.00 6.00 0.00',
  '0.00 0.00 6.00',
  'Si',
  '1',
  'Direct',
  '0.0 0.0 0.0',
].join('\n');

const SAMPLE_KPOINTS = [
  'Cubic path',
  '2',
  'Line-mode',
  'Reciprocal',
  '0.0 0.0 0.0 ! G',
  '0.5 0.0 0.0 ! X',
].join('\n');

function makeEigenvalText(cbmEnergyEv: number): string {
  const cbm = cbmEnergyEv.toFixed(6);
  return [
    '    1    1    1    1',
    '  0.2000000E+02  0.6000000E-09  0.6000000E-09  0.6000000E-09  0.5000000E-15',
    '  1.0000000E-04',
    '  CAR',
    '  CubicSuper',
    '    4    2    2',
    '',
    '  0.0000000E+00  0.0000000E+00  0.0000000E+00  0.5000000E+00',
    '    1       -0.600000   1.000000',
    `    2        ${cbm}   0.000000`,
    '',
    '  0.5000000E+00  0.0000000E+00  0.0000000E+00  0.5000000E+00',
    '    1       -0.400000   1.000000',
    `    2        ${(cbmEnergyEv + 0.2).toFixed(6)}   0.000000`,
  ].join('\n');
}

function makeDoscarText(eFermi: number): string {
  return [
    '    1    1    0    0',
    '  0.2000000E+02  0.6000000E-09  0.6000000E-09  0.6000000E-09  0.5000000E-15',
    '  1.0000000E-04',
    '  CAR',
    '  CubicSuper',
    `    4.00000000   -4.00000000     3   ${eFermi.toFixed(8)}  1.00000000`,
    '   -1.000  2.5000E+00  2.5000E+00',
    '    0.000  0.0000E+00  2.5000E+00',
    '    2.000  1.8000E+00  4.3000E+00',
  ].join('\n');
}

function makeKPathAndWavecar(eFermi = 0.0) {
  const vertices = [
    { label: 'Γ', frac: [0, 0, 0] as Vec3 },
    { label: 'X', frac: [0.5, 0, 0] as Vec3 },
  ];
  const pointsPerSegment = 4;
  const folded = foldPrimitivePathIndependently(vertices, pointsPerSegment, M_2X2X2);
  const built = buildIndependentWavecar({
    lattice: SUPER_CUBIC_2X2X2,
    encut: 60,
    eFermi,
    rtag: 45200,
    spinMode: 1,
    kPoints: folded.uniqueSuperKpoints.map((kFrac, idx) => ({
      kFrac,
      energiesUp: [-1.0 + idx * 0.1, 1.6 + idx * 0.1, 3.0 + idx * 0.1],
      buildCoeffs: (_ispin, _iband, _gAll, nplw) => {
        const arr = new Float64Array(nplw * 2);
        arr[0] = Math.SQRT1_2;
        if (nplw > 1) {
          arr[2] = Math.SQRT1_2;
        }
        return arr;
      },
    })),
  });
  return {
    kpathSpec: { vertices, pointsPerSegment },
    expectedPrimKpoints: folded.primitivePoints.length,
    wavecarBuffer: built.buffer,
  };
}

function makeStatefulElectronicCacheGuard(): {
  readonly guard: ElectronicCacheGuard;
  readonly markMutated: (paths: readonly string[]) => number;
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

function buildProjectFixtureWithWavecar(materialNames: readonly string[], wavecarBuffer: ArrayBuffer) {
  const textByPath = new Map<string, string>();
  const binaryByPath = new Map<string, ArrayBuffer>();
  const encoder = new TextEncoder();
  const entries: Array<{ path: string; size: number; lastModified: number }> = [];

  for (let i = 0; i < materialNames.length; i += 1) {
    const mat = materialNames[i]!;
    const cbm = 1.4 + i * 0.3;
    const files: Array<[string, string]> = [
      [`${mat}/band/POSCAR`, SAMPLE_SUPER_POSCAR],
      [`${mat}/band/KPOINTS`, SAMPLE_KPOINTS],
      [`${mat}/band/EIGENVAL`, makeEigenvalText(cbm)],
      [`${mat}/dos/DOSCAR`, makeDoscarText(0.0)],
    ];
    for (const [path, text] of files) {
      textByPath.set(path, text);
      entries.push({
        path,
        size: encoder.encode(text).byteLength,
        lastModified: 1_730_000_000_000,
      });
    }
    const wavecarPath = `${mat}/band/WAVECAR`;
    binaryByPath.set(wavecarPath, wavecarBuffer);
    entries.push({
      path: wavecarPath,
      size: wavecarBuffer.byteLength,
      lastModified: 1_730_000_000_000,
    });
  }

  const projectIndex = scanProjectFiles(entries, {
    projectName: 'UnfoldProject',
    sourceType: 'folder',
    projectId: 'proj-unfold',
  });
  const groups = buildElectronicGroups(projectIndex);

  const findEntry = (
    nodeId: string,
    filePath: string,
  ): { readonly node: ProjectTreeNode; readonly fileEntry: ProjectFileEntry } | null => {
    const node = findProjectNodeById(projectIndex.rootNodes, nodeId);
    if (!node) return null;
    const wf = node.calculation?.wavecarFile ?? null;
    if (wf && (wf.relativePath === filePath || wf.sourcePath === filePath)) {
      return { node, fileEntry: wf };
    }
    const entry = node.calculation?.files.find(
      (f) => f.relativePath === filePath || f.sourcePath === filePath,
    );
    if (!entry) return null;
    return { node, fileEntry: entry };
  };

  const readNodeFileText = async (
    nodeId: string,
    overrideFilePath?: string,
  ): Promise<ReadNodeFileTextResult> => {
    const path = overrideFilePath ?? '';
    const resolved = findEntry(nodeId, path);
    const text = textByPath.get(path);
    if (!resolved || text === undefined) {
      return { ok: false, code: 'file-not-found', message: `Missing ${path}` };
    }
    return { ok: true, text, node: resolved.node, fileEntry: resolved.fileEntry };
  };

  const openProjectBinarySource = vi.fn(
    async (nodeId: string, fileRelativePath: string): Promise<OpenProjectBinarySourceResult> => {
      const resolved = findEntry(nodeId, fileRelativePath);
      const buf = binaryByPath.get(fileRelativePath);
      if (!resolved || !buf) {
        return { ok: false, reason: 'not-found', message: `Missing ${fileRelativePath}` };
      }
      const blob = new Blob([buf]);
      return {
        ok: true,
        kind: 'zip-store-slice',
        blob,
        size: buf.byteLength,
        node: resolved.node,
        fileEntry: resolved.fileEntry,
      };
    },
  );

  const openProjectFileStream = async (): Promise<OpenProjectFileStreamResult> => ({
    ok: false,
    code: 'file-not-found',
    message: 'No PROCAR in unfolding fixture',
  });

  return {
    projectIndex,
    groups,
    readNodeFileText,
    openProjectBinarySource,
    openProjectFileStream,
  };
}

interface MockWorkerRecord {
  readonly worker: WorkerLike;
  readonly posted: UnfoldingWorkerRequest[];
  readonly terminateSpy: ReturnType<typeof vi.fn>;
  emit(msg: UnfoldingWorkerResponse): void;
}

function createMockUnfoldingWorkerFactory() {
  const spawned: MockWorkerRecord[] = [];
  const factory = () => {
    const posted: UnfoldingWorkerRequest[] = [];
    const terminateSpy = vi.fn();
    const worker: WorkerLike = {
      onmessage: null,
      onerror: null,
      onmessageerror: null,
      postMessage(msg: UnfoldingWorkerRequest) {
        posted.push(msg);
      },
      terminate: terminateSpy,
    };
    spawned.push({
      worker,
      posted,
      terminateSpy,
      emit(msg: UnfoldingWorkerResponse) {
        worker.onmessage?.({ data: msg } as MessageEvent<UnfoldingWorkerResponse>);
      },
    });
    return worker;
  };
  return { factory, spawned };
}

function makeDummyWavecarHeader(eFermi = 0.0): WavecarHeader {
  return {
    recl: 128,
    spinMode: 1,
    rtag: 45200,
    precision: 'single',
    bytesPerComplex: 8,
    nKpoints: 2,
    nBands: 3,
    encut: 60,
    lattice: SUPER_CUBIC_2X2X2,
    eFermi,
    isSpinorSoc: false,
    isGammaOnly: false,
    usedFallbackHsqdtm: false,
    nplws: new Int32Array([4, 4]),
    kPointsFrac: new Float64Array([0, 0, 0, 0.5, 0, 0]),
    energiesUp: new Float64Array([-1.0, 0.2, 2.0, -1.2, 0.25, 2.2]),
    energiesDown: null,
    occupationsUp: new Float32Array([1, 0, 0, 1, 0, 0]),
    occupationsDown: null,
  };
}

function makeDummyUnfoldedBand(options?: {
  readonly ghostWeight?: number;
  readonly realWeight?: number;
  readonly eFermi?: number | null;
}): UnfoldedBandData {
  const ghostWeight = options?.ghostWeight ?? 0.01;
  const realWeight = options?.realWeight ?? 0.95;
  // 2 k-points, 3 bands:
  // band 0 = -1.0 eV (real VBM, high weight)
  // band 1 = +0.2 eV (ghost state inside gap, low weight)
  // band 2 = +2.0 eV (real CBM, high weight)
  return {
    spinMode: 1,
    isSpinorSoc: false,
    isGammaOnly: false,
    nPrimKpoints: 2,
    nSuperBands: 3,
    transformMatrix: M_2X2X2,
    kDistances: new Float64Array([0, 1]),
    kPointsPrimFrac: new Float64Array([0, 0, 0, 0.5, 0, 0]),
    energiesUp: new Float64Array([-1.0, 0.2, 2.0, -1.2, 0.25, 2.2]),
    weightsUp: new Float32Array([
      realWeight,
      ghostWeight,
      realWeight,
      realWeight,
      ghostWeight,
      realWeight,
    ]),
    energiesDown: null,
    weightsDown: null,
    ticks: [
      { kDist: 0, label: 'Γ', isDiscontinuity: false },
      { kDist: 1, label: 'X', isDiscontinuity: false },
    ],
    segmentBreaks: [],
    primToSuperKIndex: new Int32Array([0, 1]),
    eFermiFromWavecar: options?.eFermi ?? 0.0,
    computedEnergyWindowRel: [-6, 6],
  };
}

const DEFAULT_COLOR_RESOLVER = (): string => '#3b82f6';

describe('hooks/useElectronicWorkspace band unfolding lifecycle, caching, ghost-state gap, and seams (v1.3.0 Phase 4A)', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('hits Cache-First electronic_cache without reading WAVECAR or spawning Worker, enables showUnfolded, and populates hot pool', async () => {
    const { kpathSpec, wavecarBuffer } = makeKPathAndWavecar(0.0);
    const fixture = buildProjectFixtureWithWavecar(['matA', 'matB'], wavecarBuffer);
    const { backend } = createSpyElectronicBackend();
    const workerHarness = createMockUnfoldingWorkerFactory();

    const groupA = fixture.groups.find((g) => g.displayName === 'matA')!;
    const bundleA = resolveElectronicBundle(fixture.projectIndex, groupA.id)!;
    const baseCacheKey = computeBundleCacheKey(bundleA, {
      projectId: fixture.projectIndex.id,
      stablePathsOnly: false,
    });
    const wavecarPath = 'matA/band/WAVECAR';
    const wavecarKeyPart = `${wavecarPath}:${wavecarBuffer.byteLength}:1730000000000`;
    const pathHash = computeUnfoldingPathHash(kpathSpec);
    const energyWindowKey = formatUnfoldingEnergyWindowKey([-6, 6]);
    const cacheKey = computeUnfoldedCacheKey(
      baseCacheKey,
      M_2X2X2,
      pathHash,
      wavecarKeyPart,
      energyWindowKey,
      {
        referenceEFermi: 0.0,
        gammaHalfAxis: 'auto',
        scfKpointOffset: 0,
      },
    );

    const cachedUnfolded = makeDummyUnfoldedBand();
    await saveElectronicCacheEntry(
      cacheKey,
      {
        band: null,
        projected: null,
        dos: null,
        fermi: null,
        unfolded: cachedUnfolded,
      },
      {
        backend,
        projectId: fixture.projectIndex.id,
        sourcePaths: [wavecarPath],
      },
    );

    const mounted = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      {
        initialProps: {
          projectIndex: fixture.projectIndex,
          electronicGroups: fixture.groups,
          readNodeFileText: fixture.readNodeFileText,
          readProjectFileTailText: async () => ({
            ok: false,
            code: 'file-not-found',
            message: 'no outcar',
          }),
          openProjectFileStream: fixture.openProjectFileStream,
          openProjectBinarySource: fixture.openProjectBinarySource,
          resolveEffectiveElementColor: DEFAULT_COLOR_RESOLVER,
          electronicCacheOptions: { backend },
          plotPrefsStorage: null,
          unfoldingWorkerFactory: workerHarness.factory,
        },
      },
    );

    await act(async () => {
      expect(await mounted.result.current.loadElectronicFromGroup(groupA)).toBe(true);
      await flushMicrotasks(12);
    });

    let ok = false;
    await act(async () => {
      ok = await mounted.result.current.runBandUnfolding({
        matrix: M_2X2X2,
        kpathSpec,
        energyWindowRel: [-6, 6],
      });
      await flushMicrotasks(12);
    });

    expect(ok).toBe(true);
    expect(fixture.openProjectBinarySource).toHaveBeenCalledTimes(0);
    expect(workerHarness.spawned).toHaveLength(0);
    expect(mounted.result.current.unfoldingStatus).toBe('ready');
    expect(mounted.result.current.unfoldedBand?.nPrimKpoints).toBe(cachedUnfolded.nPrimKpoints);
    expect(mounted.result.current.plotSettings.showUnfolded).toBe(true);
    expect(mounted.result.current.unfoldingConfig?.enabled).toBe(true);
    expect(mounted.result.current.unfoldingConfig?.unfoldedCacheKey).toBe(cacheKey);
    expect(mounted.result.current.unfoldingConfig?.wavecarPath).toBe(wavecarPath);
    expect(mounted.result.current.activeSourcePaths).toContain(wavecarPath);

    // clearBandUnfolding resets unfoldedBand, enabled flag, and showUnfolded
    await act(async () => {
      mounted.result.current.clearBandUnfolding();
      await flushMicrotasks(4);
    });
    expect(mounted.result.current.unfoldedBand).toBeNull();
    expect(mounted.result.current.unfoldingStatus).toBe('idle');
    expect(mounted.result.current.plotSettings.showUnfolded).toBe(false);
    expect(mounted.result.current.unfoldingConfig?.enabled).toBe(false);

    await mounted.unmount();
  });

  it('computes via fallback on cache miss, writes compressed UnfoldedBandData without raw WAVECAR, and blocks stale Write-Through (DW-03)', async () => {
    const { kpathSpec, expectedPrimKpoints, wavecarBuffer } = makeKPathAndWavecar(0.0);
    const fixture = buildProjectFixtureWithWavecar(['matA', 'matB'], wavecarBuffer);
    const { backend, savedRecords } = createSpyElectronicBackend();
    const cacheGuardHarness = makeStatefulElectronicCacheGuard();

    let mutateOnSlice = false;
    const openBinaryWithOptionalMutation = vi.fn(
      async (nodeId: string, fileRelativePath: string): Promise<OpenProjectBinarySourceResult> => {
        const base = await fixture.openProjectBinarySource(nodeId, fileRelativePath);
        if (!base.ok || !mutateOnSlice) return base;
        const origBlob = base.kind === 'zip-store-slice' ? base.blob : base.file;
        return {
          ok: true,
          kind: 'file',
          file: {
            name: base.fileEntry.name,
            size: base.size,
            lastModified: base.fileEntry.lastModified ?? 0,
            text: async () => '',
            arrayBuffer: async () => origBlob.slice(0, base.size).arrayBuffer(),
            slice(start?: number, end?: number) {
              const sub = origBlob.slice(start, end);
              return {
                async arrayBuffer(): Promise<ArrayBuffer> {
                  cacheGuardHarness.markMutated([fileRelativePath]);
                  return sub.arrayBuffer();
                },
              };
            },
          },
          size: base.size,
          node: base.node,
          fileEntry: base.fileEntry,
        };
      },
    );

    const mounted = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      {
        initialProps: {
          projectIndex: fixture.projectIndex,
          electronicGroups: fixture.groups,
          readNodeFileText: fixture.readNodeFileText,
          readProjectFileTailText: async () => ({
            ok: false,
            code: 'file-not-found',
            message: 'no outcar',
          }),
          openProjectFileStream: fixture.openProjectFileStream,
          openProjectBinarySource: openBinaryWithOptionalMutation,
          resolveEffectiveElementColor: DEFAULT_COLOR_RESOLVER,
          electronicCacheOptions: { backend },
          electronicCacheGuard: cacheGuardHarness.guard,
          plotPrefsStorage: null,
          forceUnfoldingFallback: true,
        },
      },
    );

    const groupA = fixture.groups.find((g) => g.displayName === 'matA')!;
    await act(async () => {
      expect(await mounted.result.current.loadElectronicFromGroup(groupA)).toBe(true);
      await flushMicrotasks(12);
    });

    const initialRecordCount = savedRecords.length;

    // 1. Clean cache miss -> fallback computes & writes compressed unfolded record
    await act(async () => {
      const ok = await mounted.result.current.runBandUnfolding({
        matrix: M_2X2X2,
        kpathSpec,
        energyWindowRel: [-6, 6],
      });
      expect(ok).toBe(true);
      await flushMicrotasks(12);
    });

    expect(mounted.result.current.unfoldingStatus).toBe('ready');
    expect(mounted.result.current.unfoldedBand).not.toBeNull();
    expect(mounted.result.current.unfoldedBand?.nPrimKpoints).toBe(expectedPrimKpoints);
    expect(mounted.result.current.plotSettings.showUnfolded).toBe(true);
    expect(savedRecords.length).toBe(initialRecordCount + 1);
    const ufRecord = savedRecords[savedRecords.length - 1]!;
    expect(ufRecord.sourcePaths).toContain('matA/band/WAVECAR');
    // Compressed unfolded payload must be smaller than raw WAVECAR and contain no raw WAVECAR blob
    expect(ufRecord.payload.unfolded).not.toBeNull();
    expect(ufRecord.payload.band).toBeNull();
    expect(ufRecord.approxBytes).toBeLessThan(wavecarBuffer.byteLength);

    // 2. DW-03: mutate WAVECAR mid-run -> UI still commits unfolded result, but stale Write-Through MUST be blocked
    const recordsBeforeMutatedRun = savedRecords.length;
    mutateOnSlice = true;
    await act(async () => {
      const ok = await mounted.result.current.runBandUnfolding({
        matrix: M_2X2X2,
        kpathSpec,
        energyWindowRel: [-5, 5],
        forceRecompute: true,
      });
      expect(ok).toBe(true);
      await flushMicrotasks(12);
    });

    expect(mounted.result.current.unfoldingStatus).toBe('ready');
    expect(savedRecords.length).toBe(recordsBeforeMutatedRun);

    // Verify resetPlotSettings restores all 4 unfolding plot settings to factory defaults
    await act(async () => {
      mounted.result.current.updatePlotSettings({
        unfoldMinWeight: 0.25,
        unfoldPointScale: 2.2,
        unfoldColorMode: 'monochrome',
      });
      await flushMicrotasks(4);
    });
    expect(mounted.result.current.plotSettings.unfoldMinWeight).toBe(0.25);

    await act(async () => {
      mounted.result.current.resetPlotSettings();
      await flushMicrotasks(4);
    });
    expect(mounted.result.current.plotSettings.showUnfolded).toBe(
      DEFAULT_ELECTRONIC_PLOT_SETTINGS.showUnfolded,
    );
    expect(mounted.result.current.plotSettings.unfoldMinWeight).toBe(
      DEFAULT_ELECTRONIC_PLOT_SETTINGS.unfoldMinWeight,
    );
    expect(mounted.result.current.plotSettings.unfoldPointScale).toBe(
      DEFAULT_ELECTRONIC_PLOT_SETTINGS.unfoldPointScale,
    );
    expect(mounted.result.current.plotSettings.unfoldColorMode).toBe(
      DEFAULT_ELECTRONIC_PLOT_SETTINGS.unfoldColorMode,
    );

    await mounted.unmount();
  });

  it('aborts in-flight Worker on cancelBandUnfolding and restores previously committed unfolded state (DW-02 / ADR-073)', async () => {
    const { kpathSpec, wavecarBuffer } = makeKPathAndWavecar(0.0);
    const fixture = buildProjectFixtureWithWavecar(['matA', 'matB'], wavecarBuffer);
    const { backend } = createSpyElectronicBackend();
    const workerHarness = createMockUnfoldingWorkerFactory();

    const mounted = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      {
        initialProps: {
          projectIndex: fixture.projectIndex,
          electronicGroups: fixture.groups,
          readNodeFileText: fixture.readNodeFileText,
          readProjectFileTailText: async () => ({
            ok: false,
            code: 'file-not-found',
            message: 'no outcar',
          }),
          openProjectFileStream: fixture.openProjectFileStream,
          openProjectBinarySource: fixture.openProjectBinarySource,
          resolveEffectiveElementColor: DEFAULT_COLOR_RESOLVER,
          electronicCacheOptions: { backend },
          plotPrefsStorage: null,
          unfoldingWorkerFactory: workerHarness.factory,
        },
      },
    );

    const groupA = fixture.groups.find((g) => g.displayName === 'matA')!;
    await act(async () => {
      expect(await mounted.result.current.loadElectronicFromGroup(groupA)).toBe(true);
      await flushMicrotasks(12);
    });

    const firstUnfolded = makeDummyUnfoldedBand({ eFermi: 0.15 });
    let run1Promise!: Promise<boolean>;
    await act(async () => {
      run1Promise = mounted.result.current.runBandUnfolding({
        matrix: M_2X2X2,
        kpathSpec,
        energyWindowRel: [-6, 6],
      });
      await flushMicrotasks(12);
    });
    expect(workerHarness.spawned).toHaveLength(1);
    const w1 = workerHarness.spawned[0]!;
    const seq1 = w1.posted[0]!.seq;
    await act(async () => {
      w1.emit({
        type: 'result',
        seq: seq1,
        result: {
          unfolded: firstUnfolded,
          header: makeDummyWavecarHeader(0.15),
          warnings: [],
          matchedKpoints: 2,
          missingKpoints: 0,
          timeReversalKpoints: 0,
          wavecarMode: 'standard',
          gammaHalfAxis: undefined,
        },
      });
      expect(await run1Promise).toBe(true);
      await flushMicrotasks(8);
    });

    expect(mounted.result.current.unfoldingStatus).toBe('ready');
    expect(mounted.result.current.unfoldedBand?.eFermiFromWavecar).toBeCloseTo(0.15, 6);
    const committedCacheKey = mounted.result.current.unfoldingConfig?.unfoldedCacheKey;

    // Start run #2 and emit progress, then cancel mid-run
    let run2Promise!: Promise<boolean>;
    await act(async () => {
      run2Promise = mounted.result.current.runBandUnfolding({
        matrix: M_2X2X2,
        kpathSpec,
        energyWindowRel: [-4, 4],
        forceRecompute: true,
      });
      await flushMicrotasks(12);
    });
    expect(workerHarness.spawned).toHaveLength(2);
    const w2 = workerHarness.spawned[1]!;
    const seq2 = w2.posted[0]!.seq;

    await act(async () => {
      w2.emit({
        type: 'progress',
        seq: seq2,
        progress: {
          phase: 'unfolding',
          completedSuperKpoints: 1,
          totalSuperKpoints: 4,
          fraction: 0.25,
        },
      });
      await flushMicrotasks(4);
    });
    expect(mounted.result.current.unfoldingStatus).toBe('computing');
    expect(mounted.result.current.progress?.phase).toBe('unfolding');

    await act(async () => {
      mounted.result.current.cancelBandUnfolding();
      expect(await run2Promise).toBe(false);
      await flushMicrotasks(8);
    });

    expect(w2.terminateSpy).toHaveBeenCalledTimes(1);
    expect(mounted.result.current.unfoldingStatus).toBe('ready');
    expect(mounted.result.current.unfoldedBand?.eFermiFromWavecar).toBeCloseTo(0.15, 6);
    expect(mounted.result.current.unfoldingConfig?.unfoldedCacheKey).toBe(committedCacheKey);

    await mounted.unmount();
  });

  it('supports pure standalone WAVECAR smart-attach on active project tab and on empty workspace', async () => {
    const { kpathSpec, wavecarBuffer } = makeKPathAndWavecar(0.0);
    const fixture = buildProjectFixtureWithWavecar(['matA', 'matB'], wavecarBuffer);
    const { backend } = createSpyElectronicBackend();

    const mounted = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      {
        initialProps: {
          projectIndex: fixture.projectIndex,
          electronicGroups: fixture.groups,
          readNodeFileText: fixture.readNodeFileText,
          readProjectFileTailText: async () => ({
            ok: false,
            code: 'file-not-found',
            message: 'no outcar',
          }),
          openProjectFileStream: fixture.openProjectFileStream,
          openProjectBinarySource: fixture.openProjectBinarySource,
          resolveEffectiveElementColor: DEFAULT_COLOR_RESOLVER,
          electronicCacheOptions: { backend },
          plotPrefsStorage: null,
          forceUnfoldingFallback: true,
        },
      },
    );

    const standaloneWavecar = new File([wavecarBuffer], 'WAVECAR', {
      lastModified: 1_730_000_000_555,
    });

    // 1. Empty workspace: pure WAVECAR drop creates a standalone tab in 'ready' state
    await act(async () => {
      const ok = await mounted.result.current.loadStandaloneElectronicFiles([standaloneWavecar]);
      expect(ok).toBe(true);
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.electronicTabs).toHaveLength(1);
    expect(mounted.result.current.status).toBe('ready');
    expect(mounted.result.current.loadedFiles.some((f) => f.role === 'wavecar')).toBe(true);

    // Run unfolding directly on the WAVECAR-only standalone tab
    await act(async () => {
      const ok = await mounted.result.current.runBandUnfolding({
        matrix: M_2X2X2,
        kpathSpec,
        energyWindowRel: [-6, 6],
      });
      expect(ok).toBe(true);
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.unfoldedBand).not.toBeNull();
    expect(mounted.result.current.unfoldingStatus).toBe('ready');

    // 2. Active project tab: dropping standalone WAVECAR smart-attaches without re-parsing EIGENVAL
    const groupA = fixture.groups.find((g) => g.displayName === 'matA')!;
    await act(async () => {
      expect(await mounted.result.current.loadElectronicFromGroup(groupA)).toBe(true);
      await flushMicrotasks(12);
    });
    const bandBeforeAttach = mounted.result.current.bandData;
    expect(bandBeforeAttach).not.toBeNull();

    await act(async () => {
      const ok = await mounted.result.current.loadStandaloneElectronicFiles([standaloneWavecar]);
      expect(ok).toBe(true);
      await flushMicrotasks(8);
    });
    // Preserves existing bandData reference (did not re-parse EIGENVAL)
    expect(mounted.result.current.bandData).toBe(bandBeforeAttach);
    expect(mounted.result.current.electronicTabs).toHaveLength(2);

    // Unfolding now uses attached standalone WAVECAR File without calling openProjectBinarySource
    fixture.openProjectBinarySource.mockClear();
    await act(async () => {
      const ok = await mounted.result.current.runBandUnfolding({
        matrix: M_2X2X2,
        kpathSpec,
        energyWindowRel: [-6, 6],
      });
      expect(ok).toBe(true);
      await flushMicrotasks(12);
    });
    expect(fixture.openProjectBinarySource).toHaveBeenCalledTimes(0);
    expect(mounted.result.current.unfoldedBand).not.toBeNull();

    await mounted.unmount();
  });

  it('transparently rehydrates unfoldedBand on cold-tab switch and clears/aborts on path invalidation, project eviction, and workspace clear', async () => {
    const { kpathSpec, wavecarBuffer } = makeKPathAndWavecar(0.0);
    const fixture = buildProjectFixtureWithWavecar(
      ['mat1', 'mat2', 'mat3', 'mat4', 'mat5'],
      wavecarBuffer,
    );
    const { backend } = createSpyElectronicBackend();
    const workerHarness = createMockUnfoldingWorkerFactory();

    const mounted = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      {
        initialProps: {
          projectIndex: fixture.projectIndex,
          electronicGroups: fixture.groups,
          readNodeFileText: fixture.readNodeFileText,
          readProjectFileTailText: async () => ({
            ok: false,
            code: 'file-not-found',
            message: 'no outcar',
          }),
          openProjectFileStream: fixture.openProjectFileStream,
          openProjectBinarySource: fixture.openProjectBinarySource,
          resolveEffectiveElementColor: DEFAULT_COLOR_RESOLVER,
          electronicCacheOptions: { backend },
          plotPrefsStorage: null,
          forceUnfoldingFallback: true,
        },
      },
    );

    const groupByName = (name: string) =>
      fixture.groups.find((g) => g.displayName === name)!;

    // 1. Load mat1 and run unfolding (persisted to IDB)
    await act(async () => {
      expect(await mounted.result.current.loadElectronicFromGroup(groupByName('mat1'))).toBe(true);
      await flushMicrotasks(12);
    });
    const tab1Id = mounted.result.current.activeElectronicTabId!;

    await act(async () => {
      const ok = await mounted.result.current.runBandUnfolding({
        matrix: M_2X2X2,
        kpathSpec,
        energyWindowRel: [-6, 6],
      });
      expect(ok).toBe(true);
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.unfoldedBand).not.toBeNull();

    // 2. Open mat2..mat5 to evict mat1 from 4-slot RAM hot pool
    for (const name of ['mat2', 'mat3', 'mat4', 'mat5']) {
      await act(async () => {
        expect(await mounted.result.current.loadElectronicFromGroup(groupByName(name))).toBe(true);
        await flushMicrotasks(12);
      });
    }
    expect(mounted.result.current.unfoldedBand).toBeNull();

    // 3. Cold-tab switch back to mat1 transparently rehydrates unfoldedBand from IDB without reading WAVECAR
    fixture.openProjectBinarySource.mockClear();
    await act(async () => {
      expect(await mounted.result.current.switchElectronicTab(tab1Id)).toBe(true);
      await flushMicrotasks(12);
    });
    expect(fixture.openProjectBinarySource).toHaveBeenCalledTimes(0);
    expect(mounted.result.current.unfoldedBand).not.toBeNull();
    expect(mounted.result.current.unfoldingStatus).toBe('ready');

    // 4. invalidateHotCacheByPaths with WAVECAR path clears active unfoldedBand
    await act(async () => {
      mounted.result.current.invalidateHotCacheByPaths(fixture.projectIndex.id, [
        'mat1/band/WAVECAR',
      ]);
      await flushMicrotasks(4);
    });
    expect(mounted.result.current.unfoldedBand).toBeNull();
    expect(mounted.result.current.unfoldingStatus).toBe('idle');

    // 5. Start in-flight Worker unfolding on mat1, then evictHotCacheForProject -> aborts Worker & clears
    await mounted.rerender({
      projectIndex: fixture.projectIndex,
      electronicGroups: fixture.groups,
      readNodeFileText: fixture.readNodeFileText,
      readProjectFileTailText: async () => ({
        ok: false,
        code: 'file-not-found',
        message: 'no outcar',
      }),
      openProjectFileStream: fixture.openProjectFileStream,
      openProjectBinarySource: fixture.openProjectBinarySource,
      resolveEffectiveElementColor: DEFAULT_COLOR_RESOLVER,
      electronicCacheOptions: { backend },
      plotPrefsStorage: null,
      unfoldingWorkerFactory: workerHarness.factory,
      forceUnfoldingFallback: false,
    });

    let inflightEvictPromise!: Promise<boolean>;
    await act(async () => {
      inflightEvictPromise = mounted.result.current.runBandUnfolding({
        matrix: M_2X2X2,
        kpathSpec,
        energyWindowRel: [-6, 6],
        forceRecompute: true,
      });
      await flushMicrotasks(12);
    });
    const wEvict = workerHarness.spawned[0]!;
    await act(async () => {
      mounted.result.current.evictHotCacheForProject(fixture.projectIndex.id);
      expect(await inflightEvictPromise).toBe(false);
      await flushMicrotasks(8);
    });
    expect(wEvict.terminateSpy).toHaveBeenCalledTimes(1);

    // 6. clearElectronicWorkspace aborts in-flight Worker & clears workspace
    let inflightClearPromise!: Promise<boolean>;
    await act(async () => {
      inflightClearPromise = mounted.result.current.runBandUnfolding({
        matrix: M_2X2X2,
        kpathSpec,
        energyWindowRel: [-6, 6],
        forceRecompute: true,
      });
      await flushMicrotasks(12);
    });
    const wClear = workerHarness.spawned[1]!;
    await act(async () => {
      mounted.result.current.clearElectronicWorkspace();
      expect(await inflightClearPromise).toBe(false);
      await flushMicrotasks(8);
    });
    expect(wClear.terminateSpy).toHaveBeenCalledTimes(1);
    expect(mounted.result.current.unfoldedBand).toBeNull();
    expect(mounted.result.current.electronicTabs).toHaveLength(0);

    await mounted.unmount();
  });

  it('excludes low-weight ghost states from bandGap when showUnfolded is active and reacts to unfoldMinWeight', async () => {
    const { kpathSpec, wavecarBuffer } = makeKPathAndWavecar(0.0);
    const fixture = buildProjectFixtureWithWavecar(['matA', 'matB'], wavecarBuffer);
    const { backend } = createSpyElectronicBackend();
    const workerHarness = createMockUnfoldingWorkerFactory();

    const mounted = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      {
        initialProps: {
          projectIndex: fixture.projectIndex,
          electronicGroups: fixture.groups,
          readNodeFileText: fixture.readNodeFileText,
          readProjectFileTailText: async () => ({
            ok: false,
            code: 'file-not-found',
            message: 'no outcar',
          }),
          openProjectFileStream: fixture.openProjectFileStream,
          openProjectBinarySource: fixture.openProjectBinarySource,
          resolveEffectiveElementColor: DEFAULT_COLOR_RESOLVER,
          electronicCacheOptions: { backend },
          plotPrefsStorage: null,
          unfoldingWorkerFactory: workerHarness.factory,
        },
      },
    );

    const groupA = fixture.groups.find((g) => g.displayName === 'matA')!;
    await act(async () => {
      expect(await mounted.result.current.loadElectronicFromGroup(groupA)).toBe(true);
      await flushMicrotasks(12);
    });

    // Regular band gap from EIGENVAL: VBM = -0.4, CBM = 1.4 -> gap = 1.8 eV
    expect(mounted.result.current.bandGap?.overall?.gapEv).toBeCloseTo(1.8, 4);

    // Unfold with a ghost state at +0.2 eV (weight 0.01) between real VBM (-1.0) and CBM (+2.0)
    const ghostUnfolded = makeDummyUnfoldedBand({ ghostWeight: 0.01, realWeight: 0.95, eFermi: 0.0 });
    let runPromise!: Promise<boolean>;
    await act(async () => {
      runPromise = mounted.result.current.runBandUnfolding({
        matrix: M_2X2X2,
        kpathSpec,
        energyWindowRel: [-6, 6],
      });
      await flushMicrotasks(12);
    });
    const w1 = workerHarness.spawned[0]!;
    await act(async () => {
      w1.emit({
        type: 'result',
        seq: w1.posted[0]!.seq,
        result: {
          unfolded: ghostUnfolded,
          header: makeDummyWavecarHeader(0.0),
          warnings: [],
          matchedKpoints: 2,
          missingKpoints: 0,
          timeReversalKpoints: 0,
          wavecarMode: 'standard',
          gammaHalfAxis: undefined,
        },
      });
      expect(await runPromise).toBe(true);
      await flushMicrotasks(8);
    });

    // With default unfoldMinWeight = 0.03, ghost state (weight 0.01) is excluded -> gap = 2.0 - (-1.0) = 3.0 eV
    expect(mounted.result.current.plotSettings.showUnfolded).toBe(true);
    expect(mounted.result.current.bandGap?.overall?.gapEv).toBeCloseTo(3.0, 4);

    // Lowering unfoldMinWeight below 0.01 includes the ghost state -> gap = 0.2 - (-1.0) = 1.2 eV
    await act(async () => {
      mounted.result.current.updatePlotSettings({ unfoldMinWeight: 0.005 });
      await flushMicrotasks(4);
    });
    expect(mounted.result.current.bandGap?.overall?.gapEv).toBeCloseTo(1.2, 4);

    // Toggling showUnfolded off restores regular EIGENVAL band gap (1.8 eV)
    await act(async () => {
      mounted.result.current.updatePlotSettings({ showUnfolded: false });
      await flushMicrotasks(4);
    });
    expect(mounted.result.current.bandGap?.overall?.gapEv).toBeCloseTo(1.8, 4);

    await mounted.unmount();
  });

  it('maintains strict useMemo stability on useWorkspaceModalControls and exposes unfolding KPOINTS modal controls', async () => {
    const mounted = await renderHook(() => {
      const [, setTick] = useState(0);
      const modals = useWorkspaceModalControls();
      return {
        modals,
        bump: () => setTick((n) => n + 1),
      };
    });

    const baseline = mounted.result.current.modals;
    expect(baseline.unfoldingKpointsModalOpen).toBe(false);
    expect(baseline.unfoldingKpointsInitialMatrix).toBeNull();
    expect(baseline.hasAnyPrimaryModalOpen).toBe(false);

    // Unrelated parent re-render keeps exact reference identity (ADR-064)
    await act(async () => {
      mounted.result.current.bump();
    });
    expect(Object.is(baseline, mounted.result.current.modals)).toBe(true);

    // Opening with initial matrix clones defensively and sets hasAnyPrimaryModalOpen
    const inputMatrix: [
      [number, number, number],
      [number, number, number],
      [number, number, number],
    ] = [
      [2, 0, 0],
      [0, 3, 0],
      [0, 0, 1],
    ];
    await act(async () => {
      mounted.result.current.modals.openUnfoldingKpointsModal(inputMatrix);
    });
    inputMatrix[0][0] = 99;
    expect(mounted.result.current.modals.unfoldingKpointsModalOpen).toBe(true);
    expect(mounted.result.current.modals.hasAnyPrimaryModalOpen).toBe(true);
    expect(mounted.result.current.modals.unfoldingKpointsInitialMatrix).toEqual([
      [2, 0, 0],
      [0, 3, 0],
      [0, 0, 1],
    ]);

    // Closing resets both flag and initial matrix
    await act(async () => {
      mounted.result.current.modals.closeUnfoldingKpointsModal();
    });
    expect(mounted.result.current.modals.unfoldingKpointsModalOpen).toBe(false);
    expect(mounted.result.current.modals.unfoldingKpointsInitialMatrix).toBeNull();
    expect(mounted.result.current.modals.hasAnyPrimaryModalOpen).toBe(false);

    await mounted.unmount();
  });

  it('aborts in-flight band unfolding in useProjectElectronicBridge on electronic stale reload and project switch/removal', async () => {
    const cancelBandUnfolding = vi.fn();
    const reloadActiveElectronic = vi.fn(async () => true);
    const switchProject = vi.fn(async () => true);
    const removeProject = vi.fn(async () => true);
    const evictHotCacheForProject = vi.fn();
    const clearStaleActiveResourceForTarget = vi.fn();

    const mockProjectWorkspace = {
      activeProjectId: 'proj-1',
      projectIndex: { id: 'proj-1', name: 'Proj1', rootNodes: [], calculationCount: 1 } as unknown as ProjectIndex,
      registeredProjects: [
        { projectId: 'proj-1', name: 'Proj1' },
        { projectId: 'proj-2', name: 'Proj2' },
      ],
      electronicGroups: [],
      groupOverrides: {},
      staleActiveResource: {
        target: 'electronic' as const,
        label: 'matA/band/WAVECAR',
        filePath: 'matA/band/WAVECAR',
        isRemoved: false,
      },
      activeNodeId: null,
      isHydrating: false,
      importProjectFromZip: vi.fn(),
      importProjectFromFolder: vi.fn(),
      importProjectFromDirectoryHandle: vi.fn(),
      importProjectFromZipHandle: vi.fn(),
      pickAndImportDirectoryHandle: vi.fn(),
      pickAndImportZipHandle: vi.fn(),
      switchProject,
      clearProjectCache: vi.fn(),
      removeProject,
      reconnectHandle: vi.fn(),
      syncNow: vi.fn(),
      clearStaleActiveResourceForTarget,
      setGroupOverride: vi.fn(),
      resetGroupOverride: vi.fn(),
      loadNodeStructure: vi.fn(),
      clearProject: vi.fn(),
      setActiveNodeId: vi.fn(),
    } as unknown as ReturnType<typeof useProjectWorkspace>;

    const mockElectronicWorkspace = {
      activeGroup: null,
      activeBundle: null,
      groupId: null,
      bandGap: null,
      electronicTabs: [],
      activeElectronicTabId: null,
      reloadActiveElectronic,
      loadElectronicFromProjectNode: vi.fn(),
      loadElectronicFromGroup: vi.fn(),
      switchElectronicTab: vi.fn(),
      ensureActiveTabHydrated: vi.fn(),
      captureTabsState: () => createEmptyElectronicTabsState(),
      restoreTabsState: vi.fn(),
      evictHotCacheForProject,
      cancelBandUnfolding,
    } as unknown as UseElectronicWorkspaceReturn;

    const dummyTabsState = createInitialWorkspaceTabsState();
    const mounted = await renderHook(() =>
      useProjectElectronicBridge({
        mainView: 'electronic',
        setMainView: vi.fn(),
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
        onInfoNotice: vi.fn(),
      }),
    );

    // 1. Electronic stale reload aborts unfolding before reloading
    await act(async () => {
      await mounted.result.current.handleReloadStaleResource();
    });
    expect(cancelBandUnfolding).toHaveBeenCalledTimes(1);
    expect(reloadActiveElectronic).toHaveBeenCalledTimes(1);

    // 2. Switching to another project aborts unfolding
    await act(async () => {
      await mounted.result.current.handleSwitchProject('proj-2');
    });
    expect(cancelBandUnfolding).toHaveBeenCalledTimes(2);
    expect(switchProject).toHaveBeenCalledWith('proj-2');

    // 3. Removing active project aborts unfolding
    await act(async () => {
      await mounted.result.current.handleRemoveProject('proj-1');
    });
    expect(cancelBandUnfolding).toHaveBeenCalledTimes(3);
    expect(removeProject).toHaveBeenCalledWith('proj-1');

    await mounted.unmount();
  });

  it('aborts in-flight Worker on switchElectronicTab and closeElectronicTab without cross-tab result leakage', async () => {
    const { kpathSpec, wavecarBuffer } = makeKPathAndWavecar(0.0);
    const fixture = buildProjectFixtureWithWavecar(['matA', 'matB'], wavecarBuffer);
    const { backend, savedRecords } = createSpyElectronicBackend();
    const workerHarness = createMockUnfoldingWorkerFactory();

    const mounted = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      {
        initialProps: {
          projectIndex: fixture.projectIndex,
          electronicGroups: fixture.groups,
          readNodeFileText: fixture.readNodeFileText,
          readProjectFileTailText: async () => ({
            ok: false,
            code: 'file-not-found',
            message: 'no outcar',
          }),
          openProjectFileStream: fixture.openProjectFileStream,
          openProjectBinarySource: fixture.openProjectBinarySource,
          resolveEffectiveElementColor: DEFAULT_COLOR_RESOLVER,
          electronicCacheOptions: { backend },
          plotPrefsStorage: null,
          unfoldingWorkerFactory: workerHarness.factory,
        },
      },
    );

    const groupA = fixture.groups.find((g) => g.displayName === 'matA')!;
    const groupB = fixture.groups.find((g) => g.displayName === 'matB')!;

    await act(async () => {
      expect(await mounted.result.current.loadElectronicFromGroup(groupA)).toBe(true);
      await flushMicrotasks(12);
    });
    const tabAId = mounted.result.current.activeElectronicTabId!;

    await act(async () => {
      expect(await mounted.result.current.loadElectronicFromGroup(groupB)).toBe(true);
      await flushMicrotasks(12);
    });
    const tabBId = mounted.result.current.activeElectronicTabId!;

    // Switch back to tab A and kick off in-flight Worker run #1
    await act(async () => {
      expect(await mounted.result.current.switchElectronicTab(tabAId)).toBe(true);
      await flushMicrotasks(12);
    });

    let run1Promise!: Promise<boolean>;
    await act(async () => {
      run1Promise = mounted.result.current.runBandUnfolding({
        matrix: M_2X2X2,
        kpathSpec,
        energyWindowRel: [-6, 6],
        forceRecompute: true,
      });
      await flushMicrotasks(12);
    });
    expect(workerHarness.spawned).toHaveLength(1);
    const w1 = workerHarness.spawned[0]!;
    const seq1 = w1.posted[0]!.seq;
    expect(mounted.result.current.unfoldingStatus).toBe('computing');

    const putsBeforeAbort = savedRecords.length;

    // 1. Switching to tab B aborts Worker #1 immediately and blocks late results
    await act(async () => {
      expect(await mounted.result.current.switchElectronicTab(tabBId)).toBe(true);
      expect(await run1Promise).toBe(false);
      await flushMicrotasks(8);
    });
    expect(w1.terminateSpy).toHaveBeenCalledTimes(1);
    expect(mounted.result.current.activeElectronicTabId).toBe(tabBId);
    expect(mounted.result.current.unfoldedBand).toBeNull();
    expect(mounted.result.current.unfoldingStatus).toBe('idle');

    // Late message from aborted Worker #1 must not mutate tab B or write to IDB
    await act(async () => {
      w1.emit({
        type: 'result',
        seq: seq1,
        result: {
          unfolded: makeDummyUnfoldedBand({ eFermi: 0.42 }),
          header: makeDummyWavecarHeader(0.42),
          warnings: [],
          matchedKpoints: 2,
          missingKpoints: 0,
          timeReversalKpoints: 0,
          wavecarMode: 'standard',
          gammaHalfAxis: undefined,
        },
      });
      await flushMicrotasks(8);
    });
    expect(mounted.result.current.activeElectronicTabId).toBe(tabBId);
    expect(mounted.result.current.unfoldedBand).toBeNull();
    expect(mounted.result.current.unfoldingStatus).toBe('idle');
    expect(savedRecords.length).toBe(putsBeforeAbort);

    // 2. Switch back to tab A, start Worker run #2, and close tab A while computing
    await act(async () => {
      expect(await mounted.result.current.switchElectronicTab(tabAId)).toBe(true);
      await flushMicrotasks(12);
    });
    expect(mounted.result.current.unfoldedBand).toBeNull();

    let run2Promise!: Promise<boolean>;
    await act(async () => {
      run2Promise = mounted.result.current.runBandUnfolding({
        matrix: M_2X2X2,
        kpathSpec,
        energyWindowRel: [-6, 6],
        forceRecompute: true,
      });
      await flushMicrotasks(12);
    });
    expect(workerHarness.spawned).toHaveLength(2);
    const w2 = workerHarness.spawned[1]!;
    const seq2 = w2.posted[0]!.seq;
    expect(mounted.result.current.unfoldingStatus).toBe('computing');

    await act(async () => {
      mounted.result.current.closeElectronicTab(tabAId);
      expect(await run2Promise).toBe(false);
      await flushMicrotasks(12);
    });
    expect(w2.terminateSpy).toHaveBeenCalledTimes(1);
    expect(mounted.result.current.electronicTabs.map((t) => t.id)).toEqual([tabBId]);
    expect(mounted.result.current.activeElectronicTabId).toBe(tabBId);
    expect(mounted.result.current.unfoldedBand).toBeNull();
    expect(mounted.result.current.unfoldingStatus).toBe('idle');

    // Late message from closed tab's Worker #2 must not leak onto surviving tab B or IDB
    await act(async () => {
      w2.emit({
        type: 'result',
        seq: seq2,
        result: {
          unfolded: makeDummyUnfoldedBand({ eFermi: 0.77 }),
          header: makeDummyWavecarHeader(0.77),
          warnings: [],
          matchedKpoints: 2,
          missingKpoints: 0,
          timeReversalKpoints: 0,
          wavecarMode: 'standard',
          gammaHalfAxis: undefined,
        },
      });
      await flushMicrotasks(8);
    });
    expect(mounted.result.current.activeElectronicTabId).toBe(tabBId);
    expect(mounted.result.current.unfoldedBand).toBeNull();
    expect(mounted.result.current.unfoldingStatus).toBe('idle');
    expect(savedRecords.length).toBe(putsBeforeAbort);

    await mounted.unmount();
  });

  it('retains structured UnfoldingDiagnostics for asymmetric M, partial/total misses, cancel/error rollbacks, and IDB unfolded cache hits', async () => {
    const superLat = mulMat3Independent(ASYM_M, PRIM_CUBIC);
    const partialWavecar = buildIndependentWavecar({
      lattice: superLat,
      encut: 50,
      eFermi: 0,
      rtag: 45210,
      kPoints: [
        // Only Gamma (0,0,0) present; midpoint (0.5, 0, 0) along G->X is deliberately missing
        {
          kFrac: [0, 0, 0],
          energiesUp: [-1.0, 1.5],
          buildCoeffs: (_ispin, iband, gAll, nplw) => {
            const arr = new Float64Array(nplw * 2);
            const idx =
              iband === 0
                ? findGVectorIndex(gAll, [1, 1, 0])
                : findGVectorIndex(gAll, [1, 0, 0]);
            expect(idx).toBeGreaterThanOrEqual(0);
            arr[idx * 2] = 1.0;
            return arr;
          },
        },
      ],
    });
    const fixture = buildProjectFixtureWithWavecar(['matA', 'matB'], partialWavecar.buffer);
    const { backend } = createSpyElectronicBackend();
    const kpathSpec = {
      vertices: [
        { label: 'Γ', frac: [0, 0, 0] as Vec3 },
        { label: 'X', frac: [0.5, 0, 0] as Vec3 },
      ],
      pointsPerSegment: 2,
    };

    const mounted = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      {
        initialProps: {
          projectIndex: fixture.projectIndex,
          electronicGroups: fixture.groups,
          readNodeFileText: fixture.readNodeFileText,
          readProjectFileTailText: async () => ({
            ok: false,
            code: 'file-not-found',
            message: 'no outcar',
          }),
          openProjectFileStream: fixture.openProjectFileStream,
          openProjectBinarySource: fixture.openProjectBinarySource,
          resolveEffectiveElementColor: DEFAULT_COLOR_RESOLVER,
          electronicCacheOptions: { backend },
          plotPrefsStorage: null,
          forceUnfoldingFallback: true,
        },
      },
    );

    const groupA = fixture.groups.find((g) => g.displayName === 'matA')!;
    await act(async () => {
      expect(await mounted.result.current.loadElectronicFromGroup(groupA)).toBe(true);
      await flushMicrotasks(12);
    });

    // 1. Partial miss with asymmetric M != M^T: retains structured UnfoldingWarning[] & analytic weights
    await act(async () => {
      expect(
        await mounted.result.current.runBandUnfolding({
          matrix: ASYM_M,
          kpathSpec,
          energyWindowRel: [-6, 6],
        }),
      ).toBe(true);
      await flushMicrotasks(12);
    });

    const partialDiag = mounted.result.current.unfoldingDiagnostics;
    expect(partialDiag).not.toBeNull();
    expect(partialDiag!.matchedKpoints).toBe(2);
    expect(partialDiag!.missingKpoints).toBe(1);
    expect(partialDiag!.wavecarMode).toBe('standard');
    expect(partialDiag!.gammaHalfAxis).toBeUndefined();
    expect(partialDiag!.warnings.some((w) => w.code === 'MISSING_SUPERCELL_KPOINT')).toBe(true);
    expect(partialDiag!.warnings[0]!.message.length).toBeGreaterThan(0);
    // Analytic unfolded weights for asymmetric M at G (p=0) and X (p=2)
    expect(mounted.result.current.unfoldedBand?.weightsUp[0]).toBeCloseTo(1.0, 6);
    expect(mounted.result.current.unfoldedBand?.weightsUp[1]).toBeCloseTo(0.0, 6);
    expect(mounted.result.current.unfoldedBand?.weightsUp[4]).toBeCloseTo(0.0, 6);
    expect(mounted.result.current.unfoldedBand?.weightsUp[5]).toBeCloseTo(1.0, 6);

    // 2. IDB unfolded cache hit restores identical structured unfoldingDiagnostics without reading WAVECAR
    fixture.openProjectBinarySource.mockClear();
    await act(async () => {
      mounted.result.current.clearBandUnfolding();
      await flushMicrotasks(4);
    });
    expect(mounted.result.current.unfoldingDiagnostics).toBeNull();

    await act(async () => {
      expect(
        await mounted.result.current.runBandUnfolding({
          matrix: ASYM_M,
          kpathSpec,
          energyWindowRel: [-6, 6],
        }),
      ).toBe(true);
      await flushMicrotasks(12);
    });
    expect(fixture.openProjectBinarySource).toHaveBeenCalledTimes(0);
    expect(mounted.result.current.unfoldingDiagnostics).toEqual(partialDiag);

    // 3. Total miss (scfKpointOffset >= nKpoints) retains SCF_OFFSET_OUT_OF_RANGE structured warning
    await act(async () => {
      expect(
        await mounted.result.current.runBandUnfolding({
          matrix: ASYM_M,
          kpathSpec: { ...kpathSpec, scfKpointOffset: 5 },
          energyWindowRel: [-6, 6],
        }),
      ).toBe(true);
      await flushMicrotasks(12);
    });
    const totalMissDiag = mounted.result.current.unfoldingDiagnostics;
    expect(totalMissDiag).not.toBeNull();
    expect(totalMissDiag!.matchedKpoints).toBe(0);
    expect(totalMissDiag!.missingKpoints).toBe(3);
    expect(totalMissDiag!.warnings.some((w) => w.code === 'SCF_OFFSET_OUT_OF_RANGE')).toBe(true);

    // 4. Cancel & Worker error rollback restore previously committed unfoldingDiagnostics
    const workerHarness = createMockUnfoldingWorkerFactory();
    await mounted.rerender({
      projectIndex: fixture.projectIndex,
      electronicGroups: fixture.groups,
      readNodeFileText: fixture.readNodeFileText,
      readProjectFileTailText: async () => ({
        ok: false,
        code: 'file-not-found',
        message: 'no outcar',
      }),
      openProjectFileStream: fixture.openProjectFileStream,
      openProjectBinarySource: fixture.openProjectBinarySource,
      resolveEffectiveElementColor: DEFAULT_COLOR_RESOLVER,
      electronicCacheOptions: { backend },
      plotPrefsStorage: null,
      unfoldingWorkerFactory: workerHarness.factory,
      forceUnfoldingFallback: false,
    });

    let cancelRunPromise!: Promise<boolean>;
    await act(async () => {
      cancelRunPromise = mounted.result.current.runBandUnfolding({
        matrix: ASYM_M,
        kpathSpec,
        energyWindowRel: [-4, 4],
        forceRecompute: true,
      });
      await flushMicrotasks(12);
    });
    await act(async () => {
      mounted.result.current.cancelBandUnfolding();
      expect(await cancelRunPromise).toBe(false);
      await flushMicrotasks(8);
    });
    expect(mounted.result.current.unfoldingDiagnostics).toEqual(totalMissDiag);

    // Worker error also preserves previous committed diagnostics via snapshot rollback
    let errorRunPromise!: Promise<boolean>;
    await act(async () => {
      errorRunPromise = mounted.result.current.runBandUnfolding({
        matrix: ASYM_M,
        kpathSpec,
        energyWindowRel: [-3, 3],
        forceRecompute: true,
      });
      await flushMicrotasks(12);
    });
    const wErr = workerHarness.spawned[workerHarness.spawned.length - 1]!;
    await act(async () => {
      wErr.emit({
        type: 'error',
        seq: wErr.posted[0]!.seq,
        code: 'NPLW_MISMATCH',
        message: 'Simulated worker failure',
      });
      expect(await errorRunPromise).toBe(false);
      await flushMicrotasks(8);
    });
    expect(mounted.result.current.unfoldingStatus).toBe('error');
    expect(mounted.result.current.unfoldingDiagnostics).toEqual(totalMissDiag);

    await mounted.unmount();
  });

  it('switches Gamma-only half-grid axis via setUnfoldingGammaHalfAxis, invalidates cache key, and recovers NGZhalf weight', async () => {
    const M_3X1X3: Mat3 = [
      [3, 0, 0],
      [0, 1, 0],
      [0, 0, 3],
    ];
    const gammaZBuilt = buildIndependentWavecar({
      lattice: mulMat3Independent(M_3X1X3, PRIM_CUBIC),
      encut: 45,
      eFermi: 0,
      rtag: 45210,
      gammaHalfAxis: 'z',
      kPoints: [
        {
          kFrac: [0, 0, 0],
          energiesUp: [0.4],
          buildCoeffs: (_ispin, _iband, gAll, nplw) => {
            const arr = new Float64Array(nplw * 2);
            const idx = findGVectorIndex(gAll, [-1, 0, 1]);
            expect(idx).toBeGreaterThan(0);
            arr[idx * 2] = 1.0;
            return arr;
          },
        },
      ],
    });
    const fixture = buildProjectFixtureWithWavecar(['matZ', 'matZ2'], gammaZBuilt.buffer);
    const { backend } = createSpyElectronicBackend();
    const kpathSpec = {
      vertices: [
        { label: 'G', frac: [0, 0, 0] as Vec3 },
        { label: 'K1', frac: [1 / 3, 0, 2 / 3] as Vec3 },
        { label: 'K2', frac: [2 / 3, 0, 1 / 3] as Vec3 },
      ],
      pointsPerSegment: 1,
    };

    const mounted = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      {
        initialProps: {
          projectIndex: fixture.projectIndex,
          electronicGroups: fixture.groups,
          readNodeFileText: fixture.readNodeFileText,
          readProjectFileTailText: async () => ({
            ok: false,
            code: 'file-not-found',
            message: 'no outcar',
          }),
          openProjectFileStream: fixture.openProjectFileStream,
          openProjectBinarySource: fixture.openProjectBinarySource,
          resolveEffectiveElementColor: DEFAULT_COLOR_RESOLVER,
          electronicCacheOptions: { backend },
          plotPrefsStorage: null,
          forceUnfoldingFallback: true,
        },
      },
    );

    const groupZ = fixture.groups.find((g) => g.displayName === 'matZ')!;
    await act(async () => {
      expect(await mounted.result.current.loadElectronicFromGroup(groupZ)).toBe(true);
      await flushMicrotasks(12);
    });

    // 1. Default 'auto' selects 'x' priority
    await act(async () => {
      expect(
        await mounted.result.current.runBandUnfolding({
          matrix: M_3X1X3,
          kpathSpec,
          energyWindowRel: [-6, 6],
        }),
      ).toBe(true);
      await flushMicrotasks(12);
    });
    const keyAuto = mounted.result.current.unfoldingConfig?.unfoldedCacheKey;
    expect(mounted.result.current.unfoldingDiagnostics?.wavecarMode).toBe('gamma');
    expect(mounted.result.current.unfoldingDiagnostics?.gammaHalfAxis).toBe('x');

    // 2. Explicit switch via setUnfoldingGammaHalfAxis('z') produces a distinct cache key and recovers 0.5 + 0.5 = 1.0
    await act(async () => {
      mounted.result.current.setUnfoldingGammaHalfAxis('z');
      await flushMicrotasks(4);
    });
    expect(mounted.result.current.unfoldingConfig?.kpathSpec?.gammaHalfAxis).toBe('z');
    expect(mounted.result.current.unfoldingConfig?.unfoldedCacheKey).toBeNull();

    await act(async () => {
      expect(await mounted.result.current.runBandUnfolding()).toBe(true);
      await flushMicrotasks(12);
    });
    const keyZ = mounted.result.current.unfoldingConfig?.unfoldedCacheKey;
    expect(keyZ).toBeDefined();
    expect(keyZ).not.toBe(keyAuto);
    expect(mounted.result.current.unfoldingDiagnostics?.wavecarMode).toBe('gamma');
    expect(mounted.result.current.unfoldingDiagnostics?.gammaHalfAxis).toBe('z');
    expect(mounted.result.current.unfoldedBand?.weightsUp[0]).toBeCloseTo(0.0, 6);
    expect(mounted.result.current.unfoldedBand?.weightsUp[1]).toBeCloseTo(0.5, 6);
    expect(mounted.result.current.unfoldedBand?.weightsUp[2]).toBeCloseTo(0.5, 6);

    await mounted.unmount();
  });

  it('invalidates unfolded cache key when standalone mode later attaches DOSCAR with a shifted referenceEFermi', async () => {
    const built = buildIndependentWavecar({
      lattice: SUPER_CUBIC_2X2X2,
      encut: 50,
      eFermi: 0.0,
      rtag: 45200,
      kPoints: [
        { kFrac: [0, 0, 0], energiesUp: [-1.0, 8.0] },
        { kFrac: [0.5, 0, 0], energiesUp: [-0.8, 8.2] },
      ],
    });
    const { backend } = createSpyElectronicBackend();
    const kpathSpec = {
      vertices: [
        { label: 'Γ', frac: [0, 0, 0] as Vec3 },
        { label: 'X', frac: [0.5, 0, 0] as Vec3 },
      ],
      pointsPerSegment: 2,
    };

    const mounted = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      {
        initialProps: {
          projectIndex: null,
          electronicGroups: [],
          readNodeFileText: async () => ({
            ok: false,
            code: 'file-not-found',
            message: 'standalone',
          }),
          readProjectFileTailText: async () => ({
            ok: false,
            code: 'file-not-found',
            message: 'standalone',
          }),
          openProjectFileStream: async () => ({
            ok: false,
            code: 'file-not-found',
            message: 'standalone',
          }),
          openProjectBinarySource: async () => ({
            ok: false,
            reason: 'not-found',
            message: 'standalone',
          }),
          resolveEffectiveElementColor: DEFAULT_COLOR_RESOLVER,
          electronicCacheOptions: { backend },
          plotPrefsStorage: null,
          forceUnfoldingFallback: true,
        },
      },
    );

    const wavecarFile = new File([built.buffer], 'WAVECAR', {
      lastModified: 1_730_000_000_777,
    });
    await act(async () => {
      expect(await mounted.result.current.loadStandaloneElectronicFiles([wavecarFile])).toBe(true);
      await flushMicrotasks(12);
    });

    // Run 1 (no DOSCAR yet, E_F = WAVECAR 0.0 eV, window [-3, 3]): band 1 (+8.0 eV) is pruned (weight 0)
    await act(async () => {
      expect(
        await mounted.result.current.runBandUnfolding({
          matrix: M_2X2X2,
          kpathSpec,
          energyWindowRel: [-3, 3],
        }),
      ).toBe(true);
      await flushMicrotasks(12);
    });
    const keyBeforeDoscar = mounted.result.current.unfoldingConfig?.unfoldedCacheKey;
    expect(mounted.result.current.unfoldedBand?.weightsUp[0]).toBeCloseTo(1.0, 5);
    expect(mounted.result.current.unfoldedBand?.weightsUp[1]).toBeCloseTo(0.0, 5);

    // Attach DOSCAR shifting referenceEFermi to 7.5 eV -> band 1 (+8.0 eV) is now +0.5 eV inside [-3, 3]
    const doscarFile = new File([makeDoscarText(7.5)], 'DOSCAR', {
      lastModified: 1_730_000_000_888,
    });
    await act(async () => {
      expect(await mounted.result.current.loadStandaloneElectronicFiles([doscarFile])).toBe(true);
      await flushMicrotasks(12);
    });

    // Re-run with same [-3, 3] window MUST miss stale cache and include band 1 (+8.0 eV)
    await act(async () => {
      expect(
        await mounted.result.current.runBandUnfolding({
          matrix: M_2X2X2,
          kpathSpec,
          energyWindowRel: [-3, 3],
        }),
      ).toBe(true);
      await flushMicrotasks(12);
    });
    const keyAfterDoscar = mounted.result.current.unfoldingConfig?.unfoldedCacheKey;
    expect(keyAfterDoscar).not.toBe(keyBeforeDoscar);
    expect(mounted.result.current.unfoldedBand?.weightsUp[1]).toBeCloseTo(1.0, 5);

    await mounted.unmount();
  });

  it('preserves lightweight # CellStudio-Unfold v1 KPOINTS metadata across IDB base cache hits and falls back on legacy v1 records', async () => {
    const superLat = mulMat3Independent(ASYM_M, PRIM_CUBIC);
    const hybridWavecar = buildIndependentWavecar({
      lattice: superLat,
      encut: 50,
      eFermi: 0,
      rtag: 45210,
      kPoints: [
        // SCF prefix Gamma (-9.5 eV)
        { kFrac: [0, 0, 0], energiesUp: [-9.5] },
        // Band section [1, 3): Gamma (+1.25 eV) and (0.5, 0, 0) (+2.1 eV)
        { kFrac: [0, 0, 0], energiesUp: [1.25] },
        { kFrac: [0.5, 0, 0], energiesUp: [2.1] },
      ],
    });

    const unfoldKpointsText = [
      '# CellStudio-Unfold v1 M=2,1,0;0,1,0;0,0,1 nseg=2 path=G:0,0,0|X:0.5,0,0 scf=1',
      '3',
      'Reciprocal',
      '  0.00000000  0.00000000  0.00000000  1.0',
      '  0.00000000  0.00000000  0.00000000  0.0',
      '  0.50000000  0.00000000  0.00000000  0.0',
    ].join('\n');

    const encoder = new TextEncoder();
    const textByPath = new Map<string, string>([
      ['matH/band/POSCAR', SAMPLE_SUPER_POSCAR],
      ['matH/band/KPOINTS', unfoldKpointsText],
      ['matH/band/EIGENVAL', makeEigenvalText(1.5)],
      ['matH/dos/DOSCAR', makeDoscarText(0.0)],
      ['matOther/band/POSCAR', SAMPLE_SUPER_POSCAR],
      ['matOther/band/EIGENVAL', makeEigenvalText(1.8)],
    ]);
    const entries = [
      ...Array.from(textByPath.entries()).map(([path, text]) => ({
        path,
        size: encoder.encode(text).byteLength,
        lastModified: 1_730_000_000_000,
      })),
      {
        path: 'matH/band/WAVECAR',
        size: hybridWavecar.buffer.byteLength,
        lastModified: 1_730_000_000_000,
      },
    ];
    const projectIndex = scanProjectFiles(entries, {
      projectName: 'HybridMetaProject',
      sourceType: 'folder',
      projectId: 'proj-hybrid-meta',
    });
    const groups = buildElectronicGroups(projectIndex);
    const groupH = groups.find((g) => g.displayName === 'matH')!;

    const findEntry = (nodeId: string, filePath: string) => {
      const node = findProjectNodeById(projectIndex.rootNodes, nodeId);
      if (!node) return null;
      const wf = node.calculation?.wavecarFile ?? null;
      if (wf && (wf.relativePath === filePath || wf.sourcePath === filePath)) {
        return { node, fileEntry: wf };
      }
      const entry = node.calculation?.files.find(
        (f) => f.relativePath === filePath || f.sourcePath === filePath,
      );
      return entry ? { node, fileEntry: entry } : null;
    };

    const readNodeFileText = vi.fn(
      async (nodeId: string, overrideFilePath?: string): Promise<ReadNodeFileTextResult> => {
        const path = overrideFilePath ?? '';
        const resolved = findEntry(nodeId, path);
        const text = textByPath.get(path);
        if (!resolved || text === undefined) {
          return { ok: false, code: 'file-not-found', message: `Missing ${path}` };
        }
        return { ok: true, text, node: resolved.node, fileEntry: resolved.fileEntry };
      },
    );

    const openProjectBinarySource = vi.fn(
      async (nodeId: string, fileRelativePath: string): Promise<OpenProjectBinarySourceResult> => {
        const resolved = findEntry(nodeId, fileRelativePath);
        if (!resolved) {
          return { ok: false, reason: 'not-found', message: `Missing ${fileRelativePath}` };
        }
        return {
          ok: true,
          kind: 'zip-store-slice',
          blob: new Blob([hybridWavecar.buffer]),
          size: hybridWavecar.buffer.byteLength,
          node: resolved.node,
          fileEntry: resolved.fileEntry,
        };
      },
    );

    const { backend, savedRecords } = createSpyElectronicBackend();

    const makeHookOptions = (): UseElectronicWorkspaceOptions => ({
      projectIndex,
      electronicGroups: groups,
      readNodeFileText,
      readProjectFileTailText: async () => ({
        ok: false,
        code: 'file-not-found',
        message: 'no outcar',
      }),
      openProjectFileStream: async () => ({
        ok: false,
        code: 'file-not-found',
        message: 'no procar',
      }),
      openProjectBinarySource,
      resolveEffectiveElementColor: DEFAULT_COLOR_RESOLVER,
      electronicCacheOptions: { backend },
      plotPrefsStorage: null,
      forceUnfoldingFallback: true,
    });

    // Session 1: cold load writes base cache entry with lightweight unfoldingKpointsMeta (zero raw KPOINTS text)
    const session1 = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      { initialProps: makeHookOptions() },
    );
    await act(async () => {
      expect(await session1.result.current.loadElectronicFromGroup(groupH)).toBe(true);
      await flushMicrotasks(12);
    });
    const baseRecord = savedRecords.find((r) => r.payload.band !== null)!;
    expect(baseRecord).toBeDefined();
    expect(baseRecord.payload.unfoldingKpointsMeta?.transformMatrix).toEqual(ASYM_M);
    expect(baseRecord.payload.unfoldingKpointsMeta?.scfCount).toBe(1);
    expect(JSON.stringify(baseRecord.payload)).not.toContain('Reciprocal');
    await session1.unmount();

    // Session 2: fresh mount hits IDB base cache (0 file reads) -> runBandUnfolding() auto-fills matrix & scfKpointOffset=1
    readNodeFileText.mockClear();
    const session2 = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      { initialProps: makeHookOptions() },
    );
    await act(async () => {
      expect(await session2.result.current.loadElectronicFromGroup(groupH)).toBe(true);
      await flushMicrotasks(12);
    });
    expect(readNodeFileText).toHaveBeenCalledTimes(0);

    await act(async () => {
      expect(await session2.result.current.runBandUnfolding()).toBe(true);
      await flushMicrotasks(12);
    });
    expect(readNodeFileText).toHaveBeenCalledTimes(0);
    expect(session2.result.current.unfoldingConfig?.matrix).toEqual(ASYM_M);
    expect(session2.result.current.unfoldingConfig?.kpathSpec?.scfKpointOffset).toBe(1);
    // Band-section Gamma (+1.25 eV) matched, NOT SCF prefix Gamma (-9.5 eV)
    expect(session2.result.current.unfoldedBand?.energiesUp[0]).toBeCloseTo(1.25, 6);
    await session2.unmount();

    // Session 3: simulate legacy v1 IDB base cache record lacking unfoldingKpointsMeta -> lazy fallback reads KPOINTS on demand
    const legacyBasePayload = { ...baseRecord.payload };
    delete (legacyBasePayload as Record<string, unknown>).unfoldingKpointsMeta;
    await backend.putElectronicCache?.({
      ...baseRecord,
      payload: legacyBasePayload,
    });

    readNodeFileText.mockClear();
    const session3 = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      { initialProps: makeHookOptions() },
    );
    await act(async () => {
      expect(await session3.result.current.loadElectronicFromGroup(groupH)).toBe(true);
      await flushMicrotasks(12);
    });
    expect(readNodeFileText).toHaveBeenCalledTimes(0);

    await act(async () => {
      expect(await session3.result.current.runBandUnfolding({ forceRecompute: true })).toBe(true);
      await flushMicrotasks(12);
    });
    // Lazily read ONLY KPOINTS on demand (not EIGENVAL/DOSCAR)
    expect(readNodeFileText).toHaveBeenCalledTimes(1);
    expect(readNodeFileText.mock.calls[0]?.[1]).toBe('matH/band/KPOINTS');
    expect(session3.result.current.unfoldingConfig?.matrix).toEqual(ASYM_M);
    expect(session3.result.current.unfoldingConfig?.kpathSpec?.scfKpointOffset).toBe(1);
    expect(session3.result.current.unfoldedBand?.energiesUp[0]).toBeCloseTo(1.25, 6);
    await session3.unmount();
  });
});
