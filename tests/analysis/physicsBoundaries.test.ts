import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mat3, StructureState } from '../../src/core';
import {
  MAX_ANALYSIS_SHELL_HALF_WIDTH,
  analyzeStructure,
  computeShellBounds,
  computeShellLatticeInfo,
  findAllPeriodicNeighbors,
  findPeriodicNeighbors,
} from '../../src/analysis/structure';
import {
  buildKPathTicks,
  computeBandGap,
  computeReciprocalKDistances,
  parseKpointsLineMode,
  type BandStructureData,
} from '../../src/analysis/electronic';
import { createEditorState } from '../../src/editor';
import {
  LARGE_STRUCTURE_ATOM_THRESHOLD,
  formatChemicalFormula,
  useEditorSession,
  useSymmetryState,
  type ParseErrorState,
} from '../../src/hooks';
import {
  SYMMETRY_AUTO_ATOM_LIMIT,
  moyoSymmetryEngine,
  type SymmetryAnalysisResult,
} from '../../src/symmetry';
import { DEFAULT_VIEWER_SETTINGS, buildRenderScene } from '../../src/viewer';
import { makeState } from '../core/helpers';
import { flushMicrotasks } from '../helpers/deferred';
import {
  act,
  installTestDomGlobals,
  renderHook,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

const NOOP = (): void => {};

const CUBIC_LATTICE: Mat3 = [
  [5.87, 0, 0],
  [0, 5.87, 0],
  [0, 0, 5.87],
];

function makeNAtomStructure(atomCount: number): StructureState {
  const atoms: Array<[string, [number, number, number]]> = [];
  const side = Math.max(1, Math.ceil(Math.cbrt(atomCount)));
  for (let i = 0; i < atomCount; i += 1) {
    const x = i % side;
    const y = Math.floor(i / side) % side;
    const z = Math.floor(i / (side * side));
    atoms.push(['Cu', [(x + 0.5) / side, (y + 0.5) / side, (z + 0.5) / side]]);
  }
  const box = Math.max(4, side * 2.6);
  return makeState(
    [
      [box, 0, 0],
      [0, box, 0],
      [0, 0, box],
    ],
    atoms,
    { comment: `Synthetic ${atomCount}-atom cell` },
  );
}

function makeSpin2BandData(params: {
  readonly kPoints: readonly [number, number, number][];
  readonly kpointsText?: string;
  readonly energiesUp: number[][];
  readonly energiesDown: number[][];
  readonly occupationsUp?: number[][];
  readonly occupationsDown?: number[][];
}): BandStructureData {
  const nKpoints = params.kPoints.length;
  const nBands = params.energiesUp[0]?.length ?? 0;
  const kPointsFrac = new Float64Array(nKpoints * 3);
  for (let k = 0; k < nKpoints; k += 1) {
    kPointsFrac[k * 3] = params.kPoints[k]![0];
    kPointsFrac[k * 3 + 1] = params.kPoints[k]![1];
    kPointsFrac[k * 3 + 2] = params.kPoints[k]![2];
  }

  const kp = params.kpointsText ? parseKpointsLineMode(params.kpointsText) : null;
  const breaks = kp ? kp.segmentBreaks : [];
  const { kDistances, reciprocalCorrected } = computeReciprocalKDistances(
    kPointsFrac,
    CUBIC_LATTICE,
    breaks,
  );
  const ticks = buildKPathTicks(kDistances, kp, kPointsFrac);

  const energiesUp = new Float64Array(nKpoints * nBands);
  const energiesDown = new Float64Array(nKpoints * nBands);
  for (let k = 0; k < nKpoints; k += 1) {
    for (let b = 0; b < nBands; b += 1) {
      energiesUp[k * nBands + b] = params.energiesUp[k]![b]!;
      energiesDown[k * nBands + b] = params.energiesDown[k]![b]!;
    }
  }

  let occupationsUp: Float32Array | null = null;
  if (params.occupationsUp) {
    occupationsUp = new Float32Array(nKpoints * nBands);
    for (let k = 0; k < nKpoints; k += 1) {
      for (let b = 0; b < nBands; b += 1) {
        occupationsUp[k * nBands + b] = params.occupationsUp[k]![b]!;
      }
    }
  }

  let occupationsDown: Float32Array | null = null;
  if (params.occupationsDown) {
    occupationsDown = new Float32Array(nKpoints * nBands);
    for (let k = 0; k < nKpoints; k += 1) {
      for (let b = 0; b < nBands; b += 1) {
        occupationsDown[k * nBands + b] = params.occupationsDown[k]![b]!;
      }
    }
  }

  return {
    spinMode: 2,
    nKpoints,
    nBands,
    nElectrons: null,
    kPointsFrac,
    kDistances,
    segmentBreaks: breaks,
    ticks,
    energiesUp,
    energiesDown,
    occupationsUp,
    occupationsDown,
    reciprocalCorrected,
  };
}

describe('analysis/physicsBoundaries (0/1-atom fallback, DW-08 flat cell clamp, >2000/>500 guards, ISPIN=2)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    uninstallTestDomGlobals();
  });

  it('safely handles 0-atom and 1-atom unit cells without NaN or exceptions across analysis and scene projection', () => {
    const emptyCell: StructureState = makeState(CUBIC_LATTICE, [], { comment: 'Empty Cell' });
    const emptyReport = analyzeStructure(emptyCell);
    expect(emptyReport.lattice.a).toBeCloseTo(5.87, 6);
    expect(Number.isFinite(emptyReport.lattice.volume)).toBe(true);
    expect(Number.isFinite(emptyReport.lattice.pseudocubicA)).toBe(true);
    expect(emptyReport.perovskite.isPerovskite).toBe(false);
    expect(emptyReport.bonds.pairs).toHaveLength(0);
    expect(emptyReport.octahedral.octahedra).toHaveLength(0);
    expect(findAllPeriodicNeighbors(emptyCell, 4.0)).toEqual([]);
    expect(formatChemicalFormula(emptyCell)).toBe('Empty Cell');

    const emptyScene = buildRenderScene(emptyCell, DEFAULT_VIEWER_SETTINGS);
    expect(emptyScene.atoms).toHaveLength(0);
    expect(emptyScene.bondHalves).toHaveLength(0);
    expect(Number.isFinite(emptyScene.boundingRadius)).toBe(true);

    // 1-atom simple cubic cell (a = 3.0 A -> 6 periodic self-images at 3.0 A)
    const singleAtomCell = makeState(
      [
        [3.0, 0, 0],
        [0, 3.0, 0],
        [0, 0, 3.0],
      ],
      [['Cu', [0, 0, 0]]],
      { comment: 'Single Cu' },
    );
    const singleReport = analyzeStructure(singleAtomCell);
    expect(Number.isFinite(singleReport.lattice.volume)).toBe(true);
    expect(singleReport.lattice.volume).toBeCloseTo(27.0, 6);
    expect(singleReport.perovskite.isPerovskite).toBe(false);
    expect(singleReport.octahedral.octahedra).toHaveLength(0);
    const selfNeighbors = findPeriodicNeighbors(singleAtomCell, 0, 3.2);
    expect(selfNeighbors).toHaveLength(6);
    for (const nb of selfNeighbors) {
      expect(nb.distance).toBeCloseTo(3.0, 6);
    }

    const singleScene = buildRenderScene(singleAtomCell, DEFAULT_VIEWER_SETTINGS);
    expect(singleScene.atoms.length).toBeGreaterThanOrEqual(1);
    expect(Number.isFinite(singleScene.boundingRadius)).toBe(true);
  });

  it('clamps pathological flat cells (h_i = 1e-3 A) to MAX_ANALYSIS_SHELL_HALF_WIDTH = 24 and returns in milliseconds (DW-08)', () => {
    expect(MAX_ANALYSIS_SHELL_HALF_WIDTH).toBe(24);

    // Pathological nearly-planar cell:
    // a = (10, 0, 0), b = (10, 1e-3, 0), c = (0, 0, 1e-3)
    // Heights h_a ~ 1e-3 A, h_b ~ 1e-3 A, h_c = 1e-3 A -> unclamped shell would be ~6001 per axis (> 1e12 iterations)
    const flatCell = makeState(
      [
        [10, 0, 0],
        [10, 1e-3, 0],
        [0, 0, 1e-3],
      ],
      [['Pb', [0, 0, 0]]],
      { comment: 'Pathological flat cell' },
    );

    const info = computeShellLatticeInfo(flatCell.lattice);
    expect(info.valid).toBe(true);
    expect(info.planeSpacings[0]).toBeLessThanOrEqual(1.01e-3);
    expect(info.planeSpacings[1]).toBeLessThanOrEqual(1.01e-3);
    expect(info.planeSpacings[2]).toBeLessThanOrEqual(1.01e-3);

    // Exact clamp assertion: if MAX_ANALYSIS_SHELL_HALF_WIDTH clamp is removed, this returns [6001, 6001, 6001]
    expect(computeShellBounds(info, 6.0)).toEqual([
      MAX_ANALYSIS_SHELL_HALF_WIDTH,
      MAX_ANALYSIS_SHELL_HALF_WIDTH,
      MAX_ANALYSIS_SHELL_HALF_WIDTH,
    ]);

    const t0 = performance.now();
    const neighbors = findPeriodicNeighbors(flatCell, 0, 0.01, info);
    const report = analyzeStructure(flatCell);
    const elapsedMs = performance.now() - t0;

    expect(neighbors.length).toBeGreaterThan(0);
    expect(Number.isFinite(report.lattice.volume)).toBe(true);
    // Generous CI bound to prevent jitter while proving exponential blowup is eliminated
    expect(elapsedMs).toBeLessThan(500);
  });

  describe('large-structure downshift (> 2000 atoms) and auto-symmetry limit (> 500 atoms)', () => {
    beforeEach(() => {
      installTestDomGlobals();
    });

    it('auto-downshifts viewport bonds/polyhedra only when atom count exceeds LARGE_STRUCTURE_ATOM_THRESHOLD (2000)', async () => {
      expect(LARGE_STRUCTURE_ATOM_THRESHOLD).toBe(2000);
      const resetEvents: boolean[] = [];
      const editGuardEvents: Array<{ readonly exceedsLimit: boolean; readonly disableBonds: boolean }> = [];
      const notices: string[] = [];

      const initialCell = makeNAtomStructure(4);
      const mounted = await renderHook(() => {
        const [, setParseError] = useState<ParseErrorState | null>(null);
        const [, setOperationError] = useState<string | null>(null);
        const [, setInfo] = useState<string | null>(null);
        return useEditorSession({
          initialEditor: createEditorState(initialCell),
          disableBeforeUnload: true,
          onClearTransientViewport: NOOP,
          onNewStructureViewportReset: (isLarge) => {
            resetEvents.push(isLarge);
          },
          onProjectArchiveViewportRestore: NOOP,
          onLargeEditViewportGuard: (guard) => {
            editGuardEvents.push(guard);
          },
          onResetSymmetryForLoad: NOOP,
          onCloseImportModal: NOOP,
          onOpenAddAtomWithFrac: NOOP,
          onParseError: setParseError,
          onOperationError: setOperationError,
          onInfoNotice: (next) => {
            setInfo((prev) => {
              const resolved = typeof next === 'function' ? next(prev) : next;
              if (resolved !== null) notices.push(resolved);
              return resolved;
            });
          },
        });
      });

      // Boundary 1: exactly 2000 atoms -> isLarge === false
      const cell2000 = makeNAtomStructure(2000);
      await act(async () => {
        mounted.result.current.executePendingLoad({
          kind: 'structure',
          structure: cell2000,
          label: 'cell_2000.vasp',
          sampleId: null,
          ioWarnings: [],
        });
      });
      expect(resetEvents[resetEvents.length - 1]).toBe(false);

      // Boundary 2: 2001 atoms -> isLarge === true (auto-downshift triggered)
      const cell2001 = makeNAtomStructure(2001);
      await act(async () => {
        mounted.result.current.executePendingLoad({
          kind: 'structure',
          structure: cell2001,
          label: 'cell_2001.vasp',
          sampleId: null,
          ioWarnings: [],
        });
      });
      expect(resetEvents[resetEvents.length - 1]).toBe(true);
      expect(notices.some((msg) => msg.includes('2001'))).toBe(true);

      // Boundary 3: supercell edit expanding 4-atom cell to 4 * 9 * 9 * 9 = 2916 atoms -> exceedsLimit === true
      await act(async () => {
        mounted.result.current.executePendingLoad({
          kind: 'structure',
          structure: initialCell,
          label: 'small.vasp',
          sampleId: null,
          ioWarnings: [],
        });
      });
      await act(async () => {
        mounted.result.current.handleSupercellConfirm(
          [
            [9, 0, 0],
            [0, 9, 0],
            [0, 0, 9],
          ],
          false,
        );
      });
      expect(mounted.result.current.structure.atoms).toHaveLength(2916);
      expect(editGuardEvents[editGuardEvents.length - 1]).toEqual({
        exceedsLimit: true,
        disableBonds: false,
      });

      await mounted.unmount();
    });

    it('disables automatic symmetry analysis above SYMMETRY_AUTO_ATOM_LIMIT (500) while preserving manual trigger', async () => {
      expect(SYMMETRY_AUTO_ATOM_LIMIT).toBe(500);
      vi.useFakeTimers();

      const fakeSymmetryResult: SymmetryAnalysisResult = {
        spaceGroupNumber: 221,
        internationalSymbol: 'Pm-3m',
        hallNumber: 517,
        hallSymbol: '-P 4 2 3',
        crystalSystem: 'Cubic',
        pearsonSymbol: 'cP1',
        symprec: 1e-3,
        operationCount: 48,
        orbits: [],
        atomOrbitIds: [],
      };

      const analyzeSpy = vi
        .spyOn(moyoSymmetryEngine, 'analyze')
        .mockResolvedValue(fakeSymmetryResult);

      const cell501 = makeNAtomStructure(501);
      const mountedLarge = await renderHook(
        ({ structure }: { readonly structure: StructureState }) => {
          const [editor, setEditor] = useState(() => createEditorState(structure));
          const editorRef = { current: editor };
          const [, setOpError] = useState<string | null>(null);
          return useSymmetryState({
            structure,
            editorRef,
            setEditor,
            runEdit: () => false,
            onClearLastPickedAtom: NOOP,
            onStandardizeCameraReset: NOOP,
            onOperationError: setOpError,
          });
        },
        { initialProps: { structure: cell501 } },
      );

      // Opening Symmetry tab on 501-atom structure MUST NOT auto-run symmetry analysis
      await act(async () => {
        mountedLarge.result.current.setSymmetryTabActive(true);
      });
      await act(async () => {
        vi.advanceTimersByTime(500);
        await flushMicrotasks(8);
      });
      expect(analyzeSpy).toHaveBeenCalledTimes(0);

      // Manual trigger still works explicitly when user asks for it
      await act(async () => {
        mountedLarge.result.current.handleAnalyzeSymmetryManual();
        await flushMicrotasks(8);
      });
      expect(analyzeSpy).toHaveBeenCalledTimes(1);
      expect(mountedLarge.result.current.symmetryAnalysis?.internationalSymbol).toBe('Pm-3m');

      await mountedLarge.unmount();

      // Control case: 500-atom structure (at threshold) DOES auto-run after 300ms debounce
      analyzeSpy.mockClear();
      const cell500 = makeNAtomStructure(500);
      const mountedAtLimit = await renderHook(
        ({ structure }: { readonly structure: StructureState }) => {
          const [editor, setEditor] = useState(() => createEditorState(structure));
          const editorRef = { current: editor };
          const [, setOpError] = useState<string | null>(null);
          return useSymmetryState({
            structure,
            editorRef,
            setEditor,
            runEdit: () => false,
            onClearLastPickedAtom: NOOP,
            onStandardizeCameraReset: NOOP,
            onOperationError: setOpError,
          });
        },
        { initialProps: { structure: cell500 } },
      );

      await act(async () => {
        mountedAtLimit.result.current.setSymmetryTabActive(true);
      });
      await act(async () => {
        vi.advanceTimersByTime(300);
        await flushMicrotasks(8);
      });
      expect(analyzeSpy).toHaveBeenCalledTimes(1);

      await mountedAtLimit.unmount();
    });
  });

  it('classifies ISPIN=2 half-metal while preserving independent spin-channel band gap and handles cross-spin degenerate extrema', () => {
    const kpointsText = [
      'Cubic path',
      '2',
      'Line-mode',
      'Reciprocal',
      '0.0 0.0 0.0 ! GAMMA',
      '0.5 0.0 0.0 ! X',
      '0.5 0.0 0.0 ! X',
      '0.5 0.5 0.5 ! R',
    ].join('\n');

    // Case 1: Half-metal (spin-up crosses E_F = 0, spin-down has indirect gap 2.0 eV: VBM=-0.4 at Gamma, CBM=+1.6 at R)
    const halfMetalBand = makeSpin2BandData({
      kpointsText,
      kPoints: [
        [0.0, 0.0, 0.0], // Gamma
        [0.5, 0.0, 0.0], // X
        [0.5, 0.0, 0.0], // X
        [0.5, 0.5, 0.5], // R
      ],
      energiesUp: [
        [-0.8, 1.2],
        [-0.2, 0.9],
        [-0.2, 0.9],
        [0.4, 1.8], // Band 1 crosses E_F = 0 -> metallic spin-up channel
      ],
      energiesDown: [
        [-0.4, 2.5], // VBM = -0.4 at Gamma
        [-0.9, 2.1],
        [-0.9, 2.1],
        [-1.1, 1.6], // CBM = +1.6 at R -> indirect 2.0 eV gap
      ],
    });

    const halfMetalGap = computeBandGap(halfMetalBand, 0.0);
    expect(halfMetalGap.spinUp.isMetal).toBe(true);
    expect(halfMetalGap.spinUp.gapEv).toBe(0);
    expect(halfMetalGap.spinDown).not.toBeNull();
    expect(halfMetalGap.spinDown!.isMetal).toBe(false);
    expect(halfMetalGap.spinDown!.isDirect).toBe(false);
    expect(halfMetalGap.spinDown!.gapEv).toBeCloseTo(2.0, 6);
    expect(halfMetalGap.spinDown!.vbm?.kLabel).toBe('Γ');
    expect(halfMetalGap.spinDown!.cbm?.kLabel).toBe('R');
    // Overall system is metallic because spin-up crosses E_F
    expect(halfMetalGap.overall.isMetal).toBe(true);
    expect(halfMetalGap.overall.gapEv).toBe(0);

    // Case 2: Cross-spin degenerate extrema (spin-up VBM local peaks at Gamma & X; spin-down CBM local valleys at X & R -> direct cross-spin pair at X!)
    const crossKpointsText = [
      'Cubic path',
      '3',
      'Line-mode',
      'Reciprocal',
      '0.0 0.0 0.0  G',
      '0.5 0.0 0.0  X',
      '',
      '0.5 0.0 0.0  X',
      '0.5 0.5 0.5  R',
    ].join('\n');

    const crossSpinBand = makeSpin2BandData({
      kpointsText: crossKpointsText,
      kPoints: [
        [0.0, 0.0, 0.0],   // k=0 Gamma
        [0.25, 0.0, 0.0],  // k=1 mid(Gamma-X)
        [0.5, 0.0, 0.0],   // k=2 X
        [0.5, 0.0, 0.0],   // k=3 X (duplicate kDist deduplicated)
        [0.5, 0.25, 0.25], // k=4 mid(X-R)
        [0.5, 0.5, 0.5],   // k=5 R
      ],
      energiesUp: [
        [0.0, 2.4],    // Local VBM peak (spin=up, Gamma, E=0.0)
        [-0.5, 2.7],   // Valley between Gamma and X
        [-0.002, 2.6], // Degenerate local VBM peak within 0.01 eV (spin=up, X)
        [-0.002, 2.6],
        [-0.5, 2.8],
        [-0.8, 2.9],
      ],
      energiesDown: [
        [-0.7, 2.8],
        [-0.65, 2.2],
        [-0.6, 1.500], // Local CBM valley (spin=down, X, E=1.500 -> direct cross-spin transition at X!)
        [-0.6, 1.500],
        [-0.75, 2.1],  // Barrier between X and R
        [-0.9, 1.502], // Degenerate local CBM valley within 0.01 eV (spin=down, R)
      ],
    });

    const crossGap = computeBandGap(crossSpinBand, 0.75, { degeneracyTolerance: 0.01 });
    expect(crossGap.overall.isMetal).toBe(false);
    expect(crossGap.overall.gapEv).toBeCloseTo(1.5, 4);
    // Direct cross-spin transition (spin-up VBM at X -> spin-down CBM at X) must be prioritized as primary pair
    expect(crossGap.overall.isDirect).toBe(true);
    expect(crossGap.overall.vbm?.spin).toBe('up');
    expect(crossGap.overall.cbm?.spin).toBe('down');
    expect(crossGap.overall.vbm?.kLabel).toBe('X');
    expect(crossGap.overall.cbm?.kLabel).toBe('X');
    // Degenerate pairs list retains both direct and indirect cross-spin pairs, capped at <= 16
    expect(crossGap.overall.degeneratePairs.length).toBeGreaterThanOrEqual(2);
    expect(crossGap.overall.degeneratePairs.length).toBeLessThanOrEqual(16);
    expect(crossGap.overall.degeneratePairs[0]!.isDirect).toBe(true);
    expect(crossGap.overall.degeneratePairs.some((pair) => !pair.isDirect)).toBe(true);
  });
});
