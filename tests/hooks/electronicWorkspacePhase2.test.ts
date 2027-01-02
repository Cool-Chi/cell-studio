import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPartialDosIndex } from '../../src/analysis/electronic';
import {
  buildElectronicGroups,
  createMemoryProjectStorage,
  findProjectNodeById,
  scanProjectFiles,
  type ProjectFileEntry,
  type ProjectIndex,
  type ProjectTreeNode,
} from '../../src/project';
import {
  useElectronicWorkspace,
  type OpenProjectFileStreamResult,
  type ReadNodeFileTextResult,
  type UseElectronicWorkspaceOptions,
  type UseElectronicWorkspaceReturn,
} from '../../src/hooks';
import { OUTCAR_TAIL_BYTES } from '../../src/hooks/electronic/electronicWorkspaceTypes';
import {
  act,
  installTestDomGlobals,
  renderHook,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

const SAMPLE_POSCAR_1ION = [
  'Bi',
  '1.0',
  '4.50 0.00 0.00',
  '0.00 4.50 0.00',
  '0.00 0.00 4.50',
  'Bi',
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
  '0.5 0.5 0.5 ! R',
].join('\n');

/**
 * Insulator EIGENVAL with exact analytical gap:
 * - Band 1 (occupied, occ = 1.0): [-0.50, -0.20] eV -> VBM = -0.20 eV
 * - Band 2 (unoccupied, occ = 0.0): [1.40, 2.00] eV -> CBM = +1.40 eV
 * Analytical band gap = 1.40 - (-0.20) = 1.60 eV.
 * When manual E_F = +1.50 eV cuts inside Band 2 [1.40, 2.00], method: 'fermi' must classify as metal.
 */
const INSULATOR_EIGENVAL = [
  '    1    1    1    1',
  '  0.2000000E+02  0.4500000E-09  0.4500000E-09  0.4500000E-09  0.5000000E-15',
  '  1.0000000E-04',
  '  CAR',
  '  InsulatorTest',
  '    2    2    2',
  '',
  '  0.0000000E+00  0.0000000E+00  0.0000000E+00  0.5000000E+00',
  '    1       -0.500000   1.000000',
  '    2        1.400000   0.000000',
  '',
  '  0.5000000E+00  0.5000000E+00  0.5000000E+00  0.5000000E+00',
  '    1       -0.200000   1.000000',
  '    2        2.000000   0.000000',
].join('\n');

/**
 * Metal EIGENVAL whose band spans [4.50, 9.50] eV with partial occupations.
 */
const METAL_EIGENVAL = [
  '    1    1    1    1',
  '  0.2000000E+02  0.4500000E-09  0.4500000E-09  0.4500000E-09  0.5000000E-15',
  '  1.0000000E-04',
  '  CAR',
  '  MetalTest',
  '    1    2    1',
  '',
  '  0.0000000E+00  0.0000000E+00  0.0000000E+00  0.5000000E+00',
  '    1        4.500000   0.600000',
  '',
  '  0.5000000E+00  0.5000000E+00  0.5000000E+00  0.5000000E+00',
  '    1        9.500000   0.400000',
].join('\n');

/**
 * 16-column non-magnetic DOSCAR (1 ion, 3 energy points):
 * - When isNonCollinear === true: 16 columns = SOC LORBIT=10+f (['s','p','d','f'], stride 4).
 *   Total intensities sit at columns 0 (s=0.10), 4 (p=0.50), 8 (d=0.90), 12 (f=1.30).
 * - When isNonCollinear !== true: 16 columns = collinear LORBIT=11+f (16 lm orbitals, stride 1).
 */
function makeAmbiguous16ColDoscar(eFermi: number): string {
  const rowVals = (scale: number) =>
    [
      0.1 * scale, 0.01, 0.02, 0.03,
      0.5 * scale, 0.04, 0.05, 0.06,
      0.9 * scale, 0.07, 0.08, 0.09,
      1.3 * scale, 0.10, 0.11, 0.12,
    ]
      .map((v) => v.toExponential(4))
      .join('  ');

  const headerLine = `    4.00000000   -4.00000000     3   ${eFermi.toFixed(8)}  1.00000000`;
  return [
    '    1    1    1    0',
    '  0.2000000E+02  0.4500000E-09  0.4500000E-09  0.4500000E-09  0.5000000E-15',
    '  1.0000000E-04',
    '  CAR',
    '  BiSOC',
    headerLine,
    '   -1.000  2.8000E+00  2.8000E+00',
    '    0.000  0.0000E+00  2.8000E+00',
    '    2.000  1.4000E+00  4.2000E+00',
    headerLine,
    `   -1.000  ${rowVals(1)}`,
    `    0.000  ${rowVals(0)}`,
    `    2.000  ${rowVals(2)}`,
  ].join('\n');
}

/**
 * 4-component non-collinear SOC PROCAR (1 ion, 2 k-points, 2 bands) containing
 * total + mx + my + mz ion rows so procarParser sets projected.isNonCollinear = true.
 */
const SOC_PROCAR_1ION = [
  'PROCAR lm decomposed',
  '# of k-points:    2         # of bands:   2         # of ions:   1',
  '',
  ' k-point    1 :    0.00000000 0.00000000 0.00000000     weight = 0.50000000',
  '',
  'band   1 # energy   -0.50000000 # occ.  1.00000000',
  '',
  'ion      s     p     d    tot',
  '  1  0.100 0.600 0.300  1.000',
  '  1  0.000 0.050 0.010  0.060',
  '  1  0.000 -0.020 0.010 -0.010',
  '  1  0.000 0.010 0.020  0.030',
  '',
  'band   2 # energy    1.40000000 # occ.  0.00000000',
  '',
  'ion      s     p     d    tot',
  '  1  0.200 0.500 0.300  1.000',
  '  1  0.000 0.010 0.000  0.010',
  '  1  0.000 0.000 0.000  0.000',
  '  1  0.000 0.000 0.010  0.010',
  '',
  ' k-point    2 :    0.50000000 0.50000000 0.50000000     weight = 0.50000000',
  '',
  'band   1 # energy   -0.20000000 # occ.  1.00000000',
  '',
  'ion      s     p     d    tot',
  '  1  0.150 0.550 0.300  1.000',
  '  1  0.000 0.020 0.000  0.020',
  '  1  0.000 0.000 0.000  0.000',
  '  1  0.000 0.010 0.010  0.020',
  '',
  'band   2 # energy    2.00000000 # occ.  0.00000000',
  '',
  'ion      s     p     d    tot',
  '  1  0.250 0.450 0.300  1.000',
  '  1  0.000 0.000 0.010  0.010',
  '  1  0.000 0.000 0.000  0.000',
  '  1  0.000 0.000 0.000  0.000',
].join('\n');

const DEFAULT_COLOR_RESOLVER = (): string => '#3b82f6';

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

function createProjectFixture(filesByPath: ReadonlyMap<string, string>) {
  const encoder = new TextEncoder();
  const projectIndex = scanProjectFiles(
    Array.from(filesByPath.entries()).map(([path, text]) => ({
      path,
      size: encoder.encode(text).byteLength,
      lastModified: 1_730_000_000_000,
    })),
    {
      projectName: 'Phase2TestProject',
      sourceType: 'folder',
    },
  );
  const groups = buildElectronicGroups(projectIndex);
  const tailCalls: Array<{ readonly path: string; readonly tailBytes: number | undefined }> = [];

  const lookupText = (
    found: { readonly node: ProjectTreeNode; readonly fileEntry: ProjectFileEntry } | null,
    path: string,
  ): string | undefined =>
    filesByPath.get(path) ?? (found ? filesByPath.get(found.fileEntry.sourcePath) : undefined);

  const readNodeFileText = async (
    nodeId: string,
    overrideFilePath?: string,
  ): Promise<ReadNodeFileTextResult> => {
    const path = overrideFilePath ?? '';
    const found = findEntryOnNode(projectIndex, nodeId, path);
    const text = lookupText(found, path);
    if (!found || text === undefined) {
      return { ok: false, code: 'file-not-found', message: `Missing ${path}` };
    }
    return { ok: true, text, node: found.node, fileEntry: found.fileEntry };
  };

  const readProjectFileTailText = async (
    nodeId: string,
    fileRelativePath: string,
    tailBytes?: number,
  ): Promise<ReadNodeFileTextResult> => {
    const found = findEntryOnNode(projectIndex, nodeId, fileRelativePath);
    tailCalls.push({ path: found?.fileEntry.sourcePath ?? fileRelativePath, tailBytes });
    const fullText = lookupText(found, fileRelativePath);
    if (!found || fullText === undefined) {
      return { ok: false, code: 'file-not-found', message: `Missing ${fileRelativePath}` };
    }
    // Enforce ADR-037 tail slice semantics just like projectFileReader
    const limit = tailBytes ?? OUTCAR_TAIL_BYTES;
    const sliced =
      fullText.length > limit ? fullText.slice(fullText.length - limit) : fullText;
    return { ok: true, text: sliced, node: found.node, fileEntry: found.fileEntry };
  };

  const openProjectFileStream = async (
    nodeId: string,
    fileRelativePath: string,
  ): Promise<OpenProjectFileStreamResult> => {
    const found = findEntryOnNode(projectIndex, nodeId, fileRelativePath);
    const fullText = lookupText(found, fileRelativePath);
    if (!found || fullText === undefined) {
      return { ok: false, code: 'file-not-found', message: `Missing ${fileRelativePath}` };
    }
    const bytes = encoder.encode(fullText);
    const stream = (async function* () {
      yield bytes;
    })();
    return {
      ok: true,
      stream,
      totalBytes: bytes.byteLength,
      node: found.node,
      fileEntry: found.fileEntry,
    };
  };

  const options: UseElectronicWorkspaceOptions = {
    projectIndex,
    electronicGroups: groups,
    readNodeFileText,
    readProjectFileTailText,
    openProjectFileStream,
    resolveEffectiveElementColor: DEFAULT_COLOR_RESOLVER,
    electronicCacheOptions: {
      backend: createMemoryProjectStorage(),
    },
    plotPrefsStorage: null,
  };

  return { projectIndex, groups, options, tailCalls };
}

describe('Phase 2: Electronic workspace wiring integration', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    uninstallTestDomGlobals();
  });

  it('recomputes bandGap with method: fermi when fermiMode is manual (+1.5 eV -> metal) while keeping auto mode occ-safe', async () => {
    // Non-SCF shifted OUTCAR E-fermi = 1.50 eV while occupations mark an exact 1.60 eV insulator
    const files = new Map<string, string>([
      ['mat/band/POSCAR', SAMPLE_POSCAR_1ION],
      ['mat/band/KPOINTS', SAMPLE_KPOINTS],
      ['mat/band/EIGENVAL', INSULATOR_EIGENVAL],
      ['mat/scf/OUTCAR', '  E-fermi :   1.5000     XC(G=0):  -3.0000\n'],
    ]);
    const { groups, options } = createProjectFixture(files);
    expect(groups.length).toBeGreaterThan(0);

    const mounted = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      { initialProps: options },
    );

    await act(async () => {
      await mounted.result.current.loadElectronicFromGroup(groups[0]!);
    });

    // In 'auto' mode, method defaults to 'auto' and respects informative EIGENVAL occupations
    expect(mounted.result.current.status).toBe('ready');
    expect(mounted.result.current.fermiMode).toBe('auto');
    expect(mounted.result.current.resolvedFermi.eFermi).toBeCloseTo(1.5, 6);
    expect(mounted.result.current.bandGap?.overall.isMetal).toBe(false);
    expect(mounted.result.current.bandGap?.overall.gapEv).toBeCloseTo(1.6, 6);

    // Switching to 'manual' with manualEFermi = +1.5 eV passes method: 'fermi' -> cuts conduction band -> metal
    await act(async () => {
      mounted.result.current.setFermiMode('manual');
      mounted.result.current.setManualEFermi(1.5);
    });
    expect(mounted.result.current.fermiMode).toBe('manual');
    expect(mounted.result.current.resolvedFermi.source).toBe('manual');
    expect(mounted.result.current.resolvedFermi.eFermi).toBeCloseTo(1.5, 6);
    expect(mounted.result.current.bandGap?.overall.isMetal).toBe(true);
    expect(mounted.result.current.bandGap?.overall.gapEv).toBe(0);
    expect(mounted.result.current.bandGap?.overall.vbm).toBeNull();
    expect(mounted.result.current.bandGap?.overall.cbm).toBeNull();

    // Moving manual E_F inside the band gap (0.5 eV) recomputes the exact 1.60 eV gap
    await act(async () => {
      mounted.result.current.setManualEFermi(0.5);
    });
    expect(mounted.result.current.bandGap?.overall.isMetal).toBe(false);
    expect(mounted.result.current.bandGap?.overall.gapEv).toBeCloseTo(1.6, 6);

    await mounted.unmount();
  });

  it('polls subsequent OUTCAR 256 KB tail candidates when primary OUTCAR tail misses E-fermi (ADR-037)', async () => {
    // Primary scf/OUTCAR > 256 KB with E-fermi only near the start (outside 256 KB tail)
    const padding = ' timing line without fermi energy value\n'.repeat(8000); // ~320 KB
    expect(padding.length).toBeGreaterThan(OUTCAR_TAIL_BYTES);
    const hugePrimaryOutcar = ` E-fermi :   9.9999\n${padding}`;
    const secondaryBandOutcar = ' final summary\n E-fermi :   3.7500     XC(G=0): -4.1000\n';

    const files = new Map<string, string>([
      ['mat/scf/OUTCAR', hugePrimaryOutcar],
      ['mat/band/POSCAR', SAMPLE_POSCAR_1ION],
      ['mat/band/KPOINTS', SAMPLE_KPOINTS],
      ['mat/band/EIGENVAL', INSULATOR_EIGENVAL],
      ['mat/band/OUTCAR', secondaryBandOutcar],
    ]);
    const { groups, options, tailCalls } = createProjectFixture(files);

    const mounted = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      { initialProps: options },
    );

    await act(async () => {
      await mounted.result.current.loadElectronicFromGroup(groups[0]!);
    });

    expect(mounted.result.current.status).toBe('ready');
    // Both OUTCAR reads strictly honor ADR-037 256 KB tail limit in priority order
    expect(tailCalls).toEqual([
      { path: 'mat/scf/OUTCAR', tailBytes: OUTCAR_TAIL_BYTES },
      { path: 'mat/band/OUTCAR', tailBytes: OUTCAR_TAIL_BYTES },
    ]);
    expect(mounted.result.current.resolvedFermi.eFermi).toBeCloseTo(3.75, 6);
    expect(
      mounted.result.current.warningMessages.some((w: string) => /E-fermi/i.test(w)),
    ).toBe(false);

    await mounted.unmount();
  });

  it('emits a non-blocking warning and leaves resolvedFermi null when all OUTCAR candidates miss E-fermi without DOSCAR', async () => {
    const padding = ' tail padding without fermi line\n'.repeat(9000);
    const files = new Map<string, string>([
      ['mat/scf/OUTCAR', ` E-fermi : 2.1000\n${padding}`],
      ['mat/band/POSCAR', SAMPLE_POSCAR_1ION],
      ['mat/band/KPOINTS', SAMPLE_KPOINTS],
      ['mat/band/EIGENVAL', METAL_EIGENVAL],
      ['mat/band/OUTCAR', ' finished cleanly without fermi line\n'],
    ]);
    const { groups, options, tailCalls } = createProjectFixture(files);

    const mounted = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      { initialProps: options },
    );

    await act(async () => {
      await mounted.result.current.loadElectronicFromGroup(groups[0]!);
    });

    expect(mounted.result.current.status).toBe('ready');
    expect(tailCalls.map((c) => c.path)).toEqual(['mat/scf/OUTCAR', 'mat/band/OUTCAR']);
    expect(mounted.result.current.resolvedFermi.eFermi).toBeNull();
    expect(mounted.result.current.resolvedFermi.source).toBeNull();
    expect(
      mounted.result.current.warningMessages.some((w: string) => /E-fermi/i.test(w)),
    ).toBe(true);

    await mounted.unmount();
  });

  it('passes isNonCollinear from OUTCAR tail and from 4-component SOC PROCAR into parseDoscar for 16-column disambiguation', async () => {
    // Case A: OUTCAR tail declares LNONCOLLINEAR = T -> 16-column DOSCAR disambiguated as 4 SOC shells
    const outcarSocFiles = new Map<string, string>([
      ['socA/dos/POSCAR', SAMPLE_POSCAR_1ION],
      ['socA/dos/DOSCAR', makeAmbiguous16ColDoscar(1.25)],
      ['socA/scf/OUTCAR', ' LNONCOLLINEAR = T\n E-fermi : 1.2500\n'],
    ]);
    const fixtureA = createProjectFixture(outcarSocFiles);
    const hookA = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      { initialProps: fixtureA.options },
    );

    await act(async () => {
      await hookA.result.current.loadElectronicFromGroup(fixtureA.groups[0]!);
    });

    expect(hookA.result.current.status).toBe('ready');
    expect(hookA.result.current.dosData?.orbitalLabels).toEqual(['s', 'p', 'd', 'f']);
    const pIdxA = getPartialDosIndex(0, 1, 0, 4, 3);
    const fIdxA = getPartialDosIndex(0, 3, 2, 4, 3);
    expect(hookA.result.current.dosData?.partialUp?.[pIdxA]).toBeCloseTo(0.5, 5);
    expect(hookA.result.current.dosData?.partialUp?.[fIdxA]).toBeCloseTo(2.6, 5);
    await hookA.unmount();

    // Case B: OUTCAR tail omits LNONCOLLINEAR, but 4-component SOC PROCAR triggers isNonCollinear before DOSCAR parses
    const procarSocFiles = new Map<string, string>([
      ['socB/band/POSCAR', SAMPLE_POSCAR_1ION],
      ['socB/band/KPOINTS', SAMPLE_KPOINTS],
      ['socB/band/EIGENVAL', INSULATOR_EIGENVAL],
      ['socB/band/PROCAR', SOC_PROCAR_1ION],
      ['socB/dos/DOSCAR', makeAmbiguous16ColDoscar(0.0)],
      ['socB/scf/OUTCAR', ' E-fermi : 0.0000\n'],
    ]);
    const fixtureB = createProjectFixture(procarSocFiles);
    const hookB = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      { initialProps: fixtureB.options },
    );

    await act(async () => {
      await hookB.result.current.loadElectronicFromGroup(fixtureB.groups[0]!);
    });

    expect(hookB.result.current.status).toBe('ready');
    expect(hookB.result.current.projectedBand?.isNonCollinear).toBe(true);
    expect(hookB.result.current.dosData?.orbitalLabels).toEqual(['s', 'p', 'd', 'f']);
    const dIdxB = getPartialDosIndex(0, 2, 2, 4, 3);
    expect(hookB.result.current.dosData?.partialUp?.[dIdxB]).toBeCloseTo(1.8, 5);
    await hookB.unmount();

    // Case C (control): collinear OUTCAR (LNONCOLLINEAR = F) keeps 16 lm-decomposed LORBIT=11+f orbitals
    const collinearFiles = new Map<string, string>([
      ['colC/dos/POSCAR', SAMPLE_POSCAR_1ION],
      ['colC/dos/DOSCAR', makeAmbiguous16ColDoscar(1.25)],
      ['colC/scf/OUTCAR', ' LNONCOLLINEAR = F\n E-fermi : 1.2500\n'],
    ]);
    const fixtureC = createProjectFixture(collinearFiles);
    const hookC = await renderHook<UseElectronicWorkspaceReturn, UseElectronicWorkspaceOptions>(
      (props) => useElectronicWorkspace(props),
      { initialProps: fixtureC.options },
    );

    await act(async () => {
      await hookC.result.current.loadElectronicFromGroup(fixtureC.groups[0]!);
    });

    expect(hookC.result.current.status).toBe('ready');
    expect(hookC.result.current.dosData?.orbitalLabels).toHaveLength(16);
    await hookC.unmount();
  });
});
