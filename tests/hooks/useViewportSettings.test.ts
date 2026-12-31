import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteAtoms, makeSupercell, substituteAtoms } from '../../src/core';
import { createEditorState, type EditorState } from '../../src/editor';
import {
  DEFAULT_VIEWER_SETTINGS,
  detectBondSpecs,
  loadSampleStructure,
} from '../../src/viewer';
import {
  APPLY_ELEMENT_COLOR_GLOBALLY_STORAGE_KEY,
  GLOBAL_COLOR_PALETTE_STORAGE_KEY,
  GLOBAL_ELEMENT_COLORS_STORAGE_KEY,
  applyAddBondSpec,
  applyDisplayStyleTransition,
  applyElementColorOverride,
  applyRemoveBondSpec,
  applyResetAllElementColors,
  applyResetElementColor,
  applyUpdateBondSpec,
  commitMeasurementPickState,
  hideAtomIdsInSettings,
  loadApplyElementColorGlobally,
  loadGlobalColorPalette,
  loadGlobalElementColors,
  pruneHiddenAtomIdsForStructure,
  pruneMeasurementsForHiddenAtoms,
  reconcileBondSpecsForStructure,
  removeMeasurementById,
  resolveNextMeasurementCycleState,
  saveApplyElementColorGlobally,
  saveGlobalColorPalette,
  saveGlobalElementColors,
  showAtomIdsInSettings,
  useViewportSettings,
  type StorageLike,
} from '../../src/hooks/useViewportSettings';
import { buildTier1SceneSettings } from '../../src/hooks/viewport/viewportSettingsRules';
import {
  addWorkspaceTab,
  createDefaultWorkspaceTab,
  createInitialWorkspaceTabsState,
  duplicateWorkspaceTab,
  switchWorkspaceTab,
  updateTabSnapshot,
} from '../../src/hooks/workspaceTabs';
import {
  act,
  installTestDomGlobals,
  renderHook,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  readonly data: Map<string, string>;
} {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem(key: string): string | null {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      data.set(key, value);
    },
    removeItem(key: string): void {
      data.delete(key);
    },
  };
}

describe('useViewportSettings global element color storage and mutations', () => {
  it('defaults global toggle to true and recovers safely from missing or corrupt localStorage JSON', () => {
    const emptyStorage = createMemoryStorage();
    expect(loadGlobalElementColors(emptyStorage)).toEqual({});
    expect(loadApplyElementColorGlobally(emptyStorage)).toBe(true);

    const corruptStorage = createMemoryStorage({
      [GLOBAL_ELEMENT_COLORS_STORAGE_KEY]: '{not valid json',
      [APPLY_ELEMENT_COLOR_GLOBALLY_STORAGE_KEY]: 'unexpected',
    });
    expect(loadGlobalElementColors(corruptStorage)).toEqual({});
    expect(loadApplyElementColorGlobally(corruptStorage)).toBe(true);

    // Persists valid overrides and sanitizes corrupt entries on load
    saveGlobalElementColors({ Pb_d: ' #12ab34 ', Br: 'bad-hex' }, emptyStorage);
    expect(loadGlobalElementColors(emptyStorage)).toEqual({ Pb: '#12AB34' });

    saveApplyElementColorGlobally(false, emptyStorage);
    expect(loadApplyElementColorGlobally(emptyStorage)).toBe(false);
    saveApplyElementColorGlobally(true, emptyStorage);
    expect(loadApplyElementColorGlobally(emptyStorage)).toBe(true);
  });

  it('writes to global map and clears stale per-tab override when global switch is enabled', () => {
    const result = applyElementColorOverride({
      symbol: 'Br',
      hex: '#aa3311',
      applyGlobally: true,
      globalElementColors: { Pb: '#334455' },
      tabElementColors: { Br: '#000000', Cs: '#112233' },
    });

    expect(result.changed).toBe(true);
    expect(result.globalElementColors).toEqual({ Pb: '#334455', Br: '#AA3311' });
    // Stale per-tab override for Br is cleared so global takes immediate effect
    expect(result.tabElementColors).toEqual({ Cs: '#112233' });
  });

  it('writes only to current tab overrides when global switch is disabled and rejects invalid hex', () => {
    const tabOnly = applyElementColorOverride({
      symbol: 'Pb_d',
      hex: '#226688',
      applyGlobally: false,
      globalElementColors: { Pb: '#334455' },
      tabElementColors: {},
    });
    expect(tabOnly.changed).toBe(true);
    expect(tabOnly.globalElementColors).toEqual({ Pb: '#334455' });
    expect(tabOnly.tabElementColors).toEqual({ Pb: '#226688' });

    const invalid = applyElementColorOverride({
      symbol: 'Pb',
      hex: '#xyz',
      applyGlobally: true,
      globalElementColors: { Pb: '#334455' },
      tabElementColors: { Cs: '#112233' },
    });
    expect(invalid.changed).toBe(false);
    expect(invalid.globalElementColors).toEqual({ Pb: '#334455' });
    expect(invalid.tabElementColors).toEqual({ Cs: '#112233' });
  });

  it('supports single-element and reset-all semantics for global vs per-tab scopes', () => {
    const resetTabOnly = applyResetElementColor({
      symbol: 'Br',
      applyGlobally: false,
      globalElementColors: { Br: '#AA3311', Pb: '#334455' },
      tabElementColors: { Br: '#000000', Cs: '#112233' },
    });
    expect(resetTabOnly.changed).toBe(true);
    expect(resetTabOnly.globalElementColors).toEqual({ Br: '#AA3311', Pb: '#334455' });
    expect(resetTabOnly.tabElementColors).toEqual({ Cs: '#112233' });

    const resetGlobal = applyResetElementColor({
      symbol: 'Br',
      applyGlobally: true,
      globalElementColors: { Br: '#AA3311', Pb: '#334455' },
      tabElementColors: { Br: '#000000', Cs: '#112233' },
    });
    expect(resetGlobal.changed).toBe(true);
    expect(resetGlobal.globalElementColors).toEqual({ Pb: '#334455' });
    expect(resetGlobal.tabElementColors).toEqual({ Cs: '#112233' });

    const resetAllTab = applyResetAllElementColors({
      applyGlobally: false,
      globalElementColors: { Pb: '#334455' },
      tabElementColors: { Cs: '#112233' },
    });
    expect(resetAllTab.changed).toBe(true);
    expect(resetAllTab.globalElementColors).toEqual({ Pb: '#334455' });
    expect(resetAllTab.tabElementColors).toEqual({});

    const resetAllGlobal = applyResetAllElementColors({
      applyGlobally: true,
      globalElementColors: { Pb: '#334455' },
      tabElementColors: { Cs: '#112233' },
    });
    expect(resetAllGlobal.changed).toBe(true);
    expect(resetAllGlobal.globalElementColors).toEqual({});
    expect(resetAllGlobal.tabElementColors).toEqual({});
  });
});

describe('useViewportSettings M9.9 bondSpecs reconciliation and mutations', () => {
  it('recomputes bondSpecs in auto mode and preserves custom rules while appending newly introduced element pairs on substitution', () => {
    const base = makeSupercell(loadSampleStructure('cspbbr3'), [
      [2, 0, 0],
      [0, 2, 0],
      [0, 0, 2],
    ]);
    const initialSpecs = detectBondSpecs(base);
    // Customize Pb-Br to dashed with custom maxLength 3.60 A
    const customized = applyUpdateBondSpec(initialSpecs, 'Br-Pb', {
      maxLength: 3.6,
      style: 'dashed',
    });

    // Substitute one Pb site with Sn
    const pbIdx = base.atoms.findIndex((a) => a.element === 'Pb');
    const doped = substituteAtoms(base, [pbIdx], 'Sn');

    // In 'auto' mode, rules are freshly recomputed
    const autoReconciled = reconcileBondSpecsForStructure(doped, customized, 'auto');
    const autoPbBr = autoReconciled.find((s) => s.id === 'Br-Pb');
    const autoSnBr = autoReconciled.find((s) => s.id === 'Br-Sn');
    expect(autoPbBr?.style).toBe('solid');
    expect(autoSnBr?.enabled).toBe(true);

    // In 'custom' mode, customized Pb-Br is preserved while newly introduced Sn-Br is appended
    const customReconciled = reconcileBondSpecsForStructure(doped, customized, 'custom');
    const keptPbBr = customReconciled.find((s) => s.id === 'Br-Pb');
    const addedSnBr = customReconciled.find((s) => s.id === 'Br-Sn');
    expect(keptPbBr?.style).toBe('dashed');
    expect(keptPbBr?.maxLength).toBe(3.6);
    expect(addedSnBr?.enabled).toBe(true);
    expect(addedSnBr?.elementA).toBe('Sn');
    expect(addedSnBr?.elementB).toBe('Br');
  });

  it('supports adding, updating, and removing bondSpecs immutably with range validation', () => {
    const cspbbr3 = loadSampleStructure('cspbbr3');
    const specs = detectBondSpecs(cspbbr3);

    const added = applyAddBondSpec(cspbbr3, specs, 'Br', 'Cs', {
      enabled: true,
      style: 'dashed',
      maxLength: 4.35,
    });
    const csBr = added.find((s) => s.id === 'Br-Cs');
    expect(csBr?.enabled).toBe(true);
    expect(csBr?.style).toBe('dashed');
    expect(csBr?.maxLength).toBe(4.35);
    expect(csBr?.elementA).toBe('Cs');
    expect(csBr?.elementB).toBe('Br');

    const clamped = applyUpdateBondSpec(added, 'Br-Cs', {
      minLength: 5.0,
      maxLength: 4.35,
    });
    const clampedCsBr = clamped.find((s) => s.id === 'Br-Cs')!;
    expect(clampedCsBr.minLength).toBeLessThan(clampedCsBr.maxLength);

    const upperClamped = applyUpdateBondSpec(clamped, 'Br-Cs', {
      minLength: -1.5,
      maxLength: 14.2,
    });
    const boundedCsBr = upperClamped.find((s) => s.id === 'Br-Cs')!;
    expect(boundedCsBr.minLength).toBe(0);
    expect(boundedCsBr.maxLength).toBe(10);

    const addedBounded = applyAddBondSpec(cspbbr3, upperClamped, 'Pb', 'Cs', {
      minLength: -0.5,
      maxLength: 18,
    });
    const csPb = addedBounded.find((s) => s.id === 'Cs-Pb')!;
    expect(csPb.minLength).toBe(0);
    expect(csPb.maxLength).toBe(10);

    const removed = applyRemoveBondSpec(addedBounded, 'Br-Cs');
    expect(removed.find((s) => s.id === 'Br-Cs')).toBeUndefined();
    expect(applyRemoveBondSpec(removed, 'Non-Existent')).toBe(removed);

    const pbBr = specs.find((s) => s.id === 'Br-Pb')!;
    expect(
      applyUpdateBondSpec(specs, 'Br-Pb', {
        minLength: pbBr.minLength,
        maxLength: pbBr.maxLength,
        enabled: pbBr.enabled,
        style: pbBr.style,
      }),
    ).toBe(specs);
  });
});

describe('useViewportSettings M10.8.3 polyhedral style auto-enable and global color palette', () => {
  it('auto-enables showPolyhedra and auto-detects rules on polyhedral style, then auto-hides on leave (Q1)', () => {
    const cspbbr3 = loadSampleStructure('cspbbr3');
    const baseSettings = {
      ...DEFAULT_VIEWER_SETTINGS,
      style: 'ball-and-stick' as const,
      showPolyhedra: false,
      polyhedronRules: [],
      bondSpecs: detectBondSpecs(cspbbr3),
    };

    const entered = applyDisplayStyleTransition({
      structure: cspbbr3,
      prevSettings: baseSettings,
      nextStyle: 'polyhedral',
      polyhedraAutoEnabled: false,
    });

    expect(entered.settings.style).toBe('polyhedral');
    expect(entered.settings.showPolyhedra).toBe(true);
    expect(entered.polyhedraAutoEnabled).toBe(true);
    expect(entered.settings.polyhedronRules?.some((r) => r.enabled)).toBe(true);

    // Leaving polyhedral style while still auto-enabled hides polyhedra automatically
    const left = applyDisplayStyleTransition({
      structure: cspbbr3,
      prevSettings: entered.settings,
      nextStyle: 'ball-and-stick',
      polyhedraAutoEnabled: entered.polyhedraAutoEnabled,
    });
    expect(left.settings.style).toBe('ball-and-stick');
    expect(left.settings.showPolyhedra).toBe(false);
    expect(left.polyhedraAutoEnabled).toBe(false);
  });

  it('preserves showPolyhedra on leave when user manually enabled or took over polyhedra (Q1)', () => {
    const cspbbr3 = loadSampleStructure('cspbbr3');
    const manualBase = {
      ...DEFAULT_VIEWER_SETTINGS,
      style: 'ball-and-stick' as const,
      showPolyhedra: true,
      polyhedronRules: [],
      bondSpecs: detectBondSpecs(cspbbr3),
    };

    const enteredFromManual = applyDisplayStyleTransition({
      structure: cspbbr3,
      prevSettings: manualBase,
      nextStyle: 'polyhedral',
      polyhedraAutoEnabled: false,
    });
    expect(enteredFromManual.settings.showPolyhedra).toBe(true);
    expect(enteredFromManual.polyhedraAutoEnabled).toBe(false);

    const leftFromManual = applyDisplayStyleTransition({
      structure: cspbbr3,
      prevSettings: enteredFromManual.settings,
      nextStyle: 'space-filling',
      polyhedraAutoEnabled: enteredFromManual.polyhedraAutoEnabled,
    });
    expect(leftFromManual.settings.style).toBe('space-filling');
    expect(leftFromManual.settings.showPolyhedra).toBe(true);
    expect(leftFromManual.polyhedraAutoEnabled).toBe(false);
  });

  it('re-enables disabled rules or handles non-polyhedral structures safely without crashing', () => {
    const mgHcp = loadSampleStructure('mg-hcp');
    const disabledRuleSettings = {
      ...DEFAULT_VIEWER_SETTINGS,
      style: 'ball-and-stick' as const,
      showPolyhedra: false,
      polyhedronRules: [
        {
          id: 'custom-1',
          centerElement: 'Mg',
          ligandElement: 'Mg',
          maxDistance: 3.4,
          minCoordination: 4,
          colorHex: '#2288CC',
          enabled: false,
        },
      ],
    };

    const reenabled = applyDisplayStyleTransition({
      structure: mgHcp,
      prevSettings: disabledRuleSettings,
      nextStyle: 'polyhedral',
      polyhedraAutoEnabled: false,
    });
    expect(reenabled.settings.showPolyhedra).toBe(true);
    expect(reenabled.settings.polyhedronRules?.[0]?.enabled).toBe(true);
    expect(reenabled.polyhedraAutoEnabled).toBe(true);

    const emptyRulesMg = applyDisplayStyleTransition({
      structure: mgHcp,
      prevSettings: {
        ...DEFAULT_VIEWER_SETTINGS,
        style: 'ball-and-stick',
        showPolyhedra: false,
        polyhedronRules: [],
      },
      nextStyle: 'polyhedral',
      polyhedraAutoEnabled: false,
    });
    expect(emptyRulesMg.settings.style).toBe('polyhedral');
    expect(emptyRulesMg.settings.showPolyhedra).toBe(true);
    expect(emptyRulesMg.polyhedraAutoEnabled).toBe(true);
  });

  it('persists and sanitizes globalColorPalette in localStorage', () => {
    const storage = createMemoryStorage();
    expect(loadGlobalColorPalette(storage)).toBe('cpk');

    saveGlobalColorPalette('vesta', storage);
    expect(storage.data.get(GLOBAL_COLOR_PALETTE_STORAGE_KEY)).toBe('vesta');
    expect(loadGlobalColorPalette(storage)).toBe('vesta');

    saveGlobalColorPalette('muted', storage);
    expect(loadGlobalColorPalette(storage)).toBe('muted');

    storage.setItem(GLOBAL_COLOR_PALETTE_STORAGE_KEY, 'unknown-palette');
    expect(loadGlobalColorPalette(storage)).toBe('cpk');
  });
});

describe('useViewportSettings StrictMode vectorField prune notice', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('invokes onInfoNotice exactly once when all vectorField atoms are pruned under React 19 StrictMode', async () => {
    const initialStructure = loadSampleStructure('cspbbr3');
    const replacementStructure = loadSampleStructure('mg-hcp');
    const onInfoNotice = vi.fn();
    const setEditor = vi.fn();
    const viewportRef = { current: null };

    const mounted = await renderHook(
      ({ structure }) =>
        useViewportSettings({
          editor: createEditorState(structure),
          setEditor,
          viewportRef,
          onInfoNotice,
        }),
      {
        strictMode: true,
        initialProps: { structure: initialStructure },
      },
    );

    const disappearingAtomId = initialStructure.atoms[initialStructure.atoms.length - 1]!.id;
    await act(async () => {
      mounted.result.current.setVectorField({
        label: 'MAGMOM',
        unit: 'μB',
        vectorsByAtomId: {
          [disappearingAtomId]: [0, 0, 2.5],
        },
      });
    });
    expect(mounted.result.current.vectorField).not.toBeNull();
    expect(onInfoNotice).toHaveBeenCalledTimes(0);

    // Replace structure with non-overlapping atom IDs so vectorField is fully cleared
    await mounted.rerender({ structure: replacementStructure });

    expect(mounted.result.current.vectorField).toBeNull();
    expect(onInfoNotice).toHaveBeenCalledTimes(1);

    await mounted.unmount();
  });
});

describe('multi-measurement state machine, pruning, and cross-tab snapshot persistence', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('commits 2 independent distances on 4 picks, ignores self-picks, and deduplicates reversed endpoints', () => {
    let seq = 0;
    const nextId = () => `m-${++seq}`;
    let measurements = [] as ReturnType<typeof commitMeasurementPickState>['measurements'];
    let pendingKeys = [] as ReturnType<typeof commitMeasurementPickState>['pendingKeys'];

    const pick = (key: string) => {
      const next = commitMeasurementPickState({
        mode: 'distance',
        measurements,
        pendingKeys,
        pickedKey: key,
        createId: nextId,
      });
      measurements = next.measurements;
      pendingKeys = next.pendingKeys;
      return next;
    };

    // Pick 1 -> pending [k0]
    pick('0:0,0,0');
    expect(pendingKeys).toEqual(['0:0,0,0']);
    expect(measurements).toHaveLength(0);

    // Self-pick ignored
    const selfPick = pick('0:0,0,0');
    expect(selfPick.completedRecord).toBeNull();
    expect(pendingKeys).toEqual(['0:0,0,0']);

    // Pick 2 -> distance #1 committed, pending cleared
    const firstDone = pick('1:0,0,0');
    expect(firstDone.completedRecord?.id).toBe('m-1');
    expect(pendingKeys).toEqual([]);
    expect(measurements).toEqual([
      { id: 'm-1', kind: 'distance', instanceKeys: ['0:0,0,0', '1:0,0,0'] },
    ]);

    // Pick 3 & Pick 4 -> distance #2 committed (never enters angle mode)
    pick('2:0,0,0');
    expect(pendingKeys).toEqual(['2:0,0,0']);
    const secondDone = pick('3:0,0,0');
    expect(secondDone.completedRecord?.id).toBe('m-2');
    expect(pendingKeys).toEqual([]);
    expect(measurements).toHaveLength(2);
    expect(measurements[1]).toEqual({
      id: 'm-2',
      kind: 'distance',
      instanceKeys: ['2:0,0,0', '3:0,0,0'],
    });
    expect(measurements.every((m) => m.kind === 'distance')).toBe(true);

    // Reversed duplicate B-A is not pushed again and clears pending
    pick('1:0,0,0');
    const dup = pick('0:0,0,0');
    expect(dup.completedRecord).toBeNull();
    expect(pendingKeys).toEqual([]);
    expect(measurements).toHaveLength(2);

    // Single removal removes only targeted record
    const afterRemove = removeMeasurementById(measurements, 'm-1');
    expect(afterRemove.map((m) => m.id)).toEqual(['m-2']);
    expect(removeMeasurementById(afterRemove, 'non-existent')).toBe(afterRemove);
  });

  it('commits 2 independent angles on 6 picks, ignores self-picks, and deduplicates reversed triples', () => {
    let seq = 0;
    const nextId = () => `a-${++seq}`;
    let measurements = [] as ReturnType<typeof commitMeasurementPickState>['measurements'];
    let pendingKeys = [] as ReturnType<typeof commitMeasurementPickState>['pendingKeys'];

    const pick = (key: string) => {
      const next = commitMeasurementPickState({
        mode: 'angle',
        measurements,
        pendingKeys,
        pickedKey: key,
        createId: nextId,
      });
      measurements = next.measurements;
      pendingKeys = next.pendingKeys;
      return next;
    };

    pick('0:0,0,0');
    pick('1:0,0,0');
    // Self-pick during pending is ignored
    expect(pick('1:0,0,0').completedRecord).toBeNull();
    expect(pendingKeys).toEqual(['0:0,0,0', '1:0,0,0']);

    // 3rd pick commits angle #1
    const firstAngle = pick('2:0,0,0');
    expect(firstAngle.completedRecord?.id).toBe('a-1');
    expect(pendingKeys).toEqual([]);
    expect(measurements).toEqual([
      { id: 'a-1', kind: 'angle', instanceKeys: ['0:0,0,0', '1:0,0,0', '2:0,0,0'] },
    ]);

    // Picks 4, 5, 6 commit angle #2 while preserving angle #1
    pick('1:0,0,0');
    pick('2:0,0,0');
    const secondAngle = pick('3:0,0,0');
    expect(secondAngle.completedRecord?.id).toBe('a-2');
    expect(pendingKeys).toEqual([]);
    expect(measurements).toHaveLength(2);
    expect(measurements[1]).toEqual({
      id: 'a-2',
      kind: 'angle',
      instanceKeys: ['1:0,0,0', '2:0,0,0', '3:0,0,0'],
    });

    // Undirected reversed triple C-B-A is deduplicated
    pick('2:0,0,0');
    pick('1:0,0,0');
    const reversedDup = pick('0:0,0,0');
    expect(reversedDup.completedRecord).toBeNull();
    expect(pendingKeys).toEqual([]);
    expect(measurements).toHaveLength(2);
  });

  it('supports hook-level mode branching, single/full removal, edit pruning, and session hydration', async () => {
    const baseStructure = loadSampleStructure('cspbbr3'); // 5 atoms: indices 0..4
    const setEditor = vi.fn();
    const onInfoNotice = vi.fn();
    const viewportRef = { current: null };

    const mounted = await renderHook(
      ({ structure }) =>
        useViewportSettings({
          editor: createEditorState(structure),
          setEditor,
          viewportRef,
          onInfoNotice,
        }),
      {
        initialProps: { structure: baseStructure },
      },
    );

    const atoms = mounted.result.current.sceneData.atoms;
    const atom0 = atoms.find((a) => a.instanceKey === '0:0,0,0')!;
    const atom1 = atoms.find((a) => a.instanceKey === '1:0,0,0')!;
    const atom2 = atoms.find((a) => a.instanceKey === '2:0,0,0')!;
    const atom4 = atoms.find((a) => a.instanceKey === '4:0,0,0')!;

    const pickAtom = (atom: typeof atom0) => {
      mounted.result.current.handleViewportPick(
        [
          {
            instanceKey: atom.instanceKey,
            atomIndex: atom.atomIndex,
            atomId: atom.atomId,
            element: atom.element,
            rawLabel: atom.rawLabel,
            frac: atom.frac,
            imageShift: atom.imageShift,
            cameraDistance: 1,
          },
        ],
        { clientX: 100, clientY: 100, localX: 100, localY: 100, shiftKey: false, ctrlKey: false, metaKey: false },
      );
    };

    await act(async () => {
      mounted.result.current.setInteractionMode('measure');
    });
    expect(mounted.result.current.measurementMode).toBe('distance');

    // Distance mode: 4 picks -> 2 independent distances (0-1 and 2-4)
    await act(async () => {
      pickAtom(atom0);
      pickAtom(atom1);
      pickAtom(atom2);
      pickAtom(atom4);
    });
    expect(mounted.result.current.measurements).toHaveLength(2);
    expect(mounted.result.current.resolvedMeasurements).toHaveLength(2);
    expect(mounted.result.current.pendingMeasurementKeys).toEqual([]);

    // Start a pending pick, then switch mode -> pending cleared, completed preserved
    await act(async () => {
      pickAtom(atom0);
    });
    expect(mounted.result.current.pendingMeasurementKeys).toEqual(['0:0,0,0']);

    await act(async () => {
      mounted.result.current.setMeasurementMode('angle');
    });
    expect(mounted.result.current.measurementMode).toBe('angle');
    expect(mounted.result.current.pendingMeasurementKeys).toEqual([]);
    expect(mounted.result.current.measurements).toHaveLength(2);

    // Start an angle pending pick [atom0, atom1]
    await act(async () => {
      pickAtom(atom0);
      pickAtom(atom1);
    });
    expect(mounted.result.current.pendingMeasurementKeys).toEqual(['0:0,0,0', '1:0,0,0']);

    // Substitute atom 0: all instance keys remain valid -> completed measurements survive, pending cleared
    const substituted = substituteAtoms(baseStructure, [0], 'Sn');
    await mounted.rerender({ structure: substituted });
    expect(mounted.result.current.measurements).toHaveLength(2);
    expect(mounted.result.current.pendingMeasurementKeys).toEqual([]);

    // Delete atom 4: measurement referencing 4:0,0,0 is pruned, measurement 0-1 survives!
    const deleted = deleteAtoms(substituted, [4]);
    await mounted.rerender({ structure: deleted });
    expect(mounted.result.current.measurements).toHaveLength(1);
    expect(mounted.result.current.measurements[0]!.instanceKeys).toEqual(['0:0,0,0', '1:0,0,0']);

    // Remove remaining measurement by id
    const survivingId = mounted.result.current.measurements[0]!.id;
    await act(async () => {
      mounted.result.current.removeMeasurement(survivingId);
    });
    expect(mounted.result.current.measurements).toHaveLength(0);

    // Hydrate cross-tab snapshot with multi-measurements and pending keys
    const restoredRecords = [
      { id: 'tab-m1', kind: 'distance' as const, instanceKeys: ['0:0,0,0', '1:0,0,0'] },
      { id: 'tab-m2', kind: 'angle' as const, instanceKeys: ['0:0,0,0', '1:0,0,0', '2:0,0,0'] },
    ];
    await act(async () => {
      mounted.result.current.hydrateViewportSession({
        structure: baseStructure,
        settings: DEFAULT_VIEWER_SETTINGS,
        polyhedraAutoEnabled: false,
        hasCustomColorPalette: false,
        vectorField: null,
        interactionMode: 'measure',
        measurementKeys: ['2:0,0,0'],
        measurementMode: 'angle',
        measurements: restoredRecords,
        pendingMeasurementKeys: ['2:0,0,0'],
        activeAxisPreset: null,
      });
    });
    await mounted.rerender({ structure: baseStructure });

    expect(mounted.result.current.measurementMode).toBe('angle');
    expect(mounted.result.current.measurements).toEqual(restoredRecords);
    expect(mounted.result.current.pendingMeasurementKeys).toEqual(['2:0,0,0']);

    // Clear all wipes both completed and pending
    await act(async () => {
      mounted.result.current.clearAllMeasurements();
    });
    expect(mounted.result.current.measurements).toEqual([]);
    expect(mounted.result.current.pendingMeasurementKeys).toEqual([]);

    await mounted.unmount();
  });

  it('persists measurementMode, measurements, and pendingMeasurementKeys across WorkspaceTab snapshots and switches', () => {
    const tab1 = createDefaultWorkspaceTab();
    expect(tab1.measurementMode).toBe('distance');
    expect(tab1.measurements).toEqual([]);
    expect(tab1.pendingMeasurementKeys).toEqual([]);

    let state = createInitialWorkspaceTabsState(tab1);
    const savedRecords = [
      { id: 'm1', kind: 'distance' as const, instanceKeys: ['0:0,0,0', '1:0,0,0'] },
      { id: 'm2', kind: 'angle' as const, instanceKeys: ['0:0,0,0', '1:0,0,0', '2:0,0,0'] },
    ];

    state = updateTabSnapshot(state, tab1.id, {
      measurementMode: 'angle',
      measurements: savedRecords,
      pendingMeasurementKeys: ['3:0,0,0'],
    });
    const updatedTab1 = state.tabs[0]!;
    expect(updatedTab1.measurementMode).toBe('angle');
    expect(updatedTab1.measurements).toEqual(savedRecords);
    expect(updatedTab1.pendingMeasurementKeys).toEqual(['3:0,0,0']);

    // Add a second tab, switch to it, then switch back -> tab1 snapshot remains intact
    const added = addWorkspaceTab(state, createDefaultWorkspaceTab());
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    state = switchWorkspaceTab(added.state, tab1.id);
    const restoredTab1 = state.tabs.find((t) => t.id === tab1.id)!;
    expect(restoredTab1.measurementMode).toBe('angle');
    expect(restoredTab1.measurements).toEqual(savedRecords);
    expect(restoredTab1.pendingMeasurementKeys).toEqual(['3:0,0,0']);

    // Duplicating a tab preserves measurementMode while starting with clean empty measurements
    const dup = duplicateWorkspaceTab(state, tab1.id);
    expect(dup.ok).toBe(true);
    if (!dup.ok) return;
    expect(dup.tab.measurementMode).toBe('angle');
    expect(dup.tab.measurements).toEqual([]);
    expect(dup.tab.pendingMeasurementKeys).toEqual([]);
  });

  it('directly selects the topmost overlapping atom by default and opens disambiguation only on Alt+Click (ADR-084)', async () => {
    const baseStructure = loadSampleStructure('cspbbr3');
    const setEditor = vi.fn();
    const onInfoNotice = vi.fn();
    const viewportRef = { current: null };

    const mounted = await renderHook(
      () =>
        useViewportSettings({
          editor: createEditorState(baseStructure),
          setEditor,
          viewportRef,
          onInfoNotice,
        }),
      { initialProps: undefined },
    );

    const atoms = mounted.result.current.sceneData.atoms;
    const atom0 = atoms.find((a) => a.instanceKey === '0:0,0,0')!;
    const atom1 = atoms.find((a) => a.instanceKey === '1:0,0,0')!;
    const overlapCandidates = [
      {
        instanceKey: atom0.instanceKey,
        atomIndex: atom0.atomIndex,
        atomId: atom0.atomId,
        element: atom0.element,
        rawLabel: atom0.rawLabel,
        frac: atom0.frac,
        imageShift: atom0.imageShift,
        cameraDistance: 2.0,
      },
      {
        instanceKey: atom1.instanceKey,
        atomIndex: atom1.atomIndex,
        atomId: atom1.atomId,
        element: atom1.element,
        rawLabel: atom1.rawLabel,
        frac: atom1.frac,
        imageShift: atom1.imageShift,
        cameraDistance: 4.5,
      },
    ];

    // Default click (altKey omitted / false): picks candidates[0] directly without opening disambiguation
    await act(async () => {
      mounted.result.current.handleViewportPick(overlapCandidates, {
        clientX: 120,
        clientY: 140,
        localX: 120,
        localY: 140,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
      });
    });
    expect(mounted.result.current.disambiguation).toBeNull();
    expect(mounted.result.current.lastPickedAtom?.instanceKey).toBe(atom0.instanceKey);
    expect(setEditor).toHaveBeenCalledTimes(1);

    // Alt+Click with multiple overlapping candidates: opens disambiguation menu preserving shift/toggle mode
    await act(async () => {
      mounted.result.current.handleViewportPick(overlapCandidates, {
        clientX: 150,
        clientY: 160,
        localX: 150,
        localY: 160,
        shiftKey: true,
        ctrlKey: false,
        metaKey: false,
        altKey: true,
      });
    });
    expect(mounted.result.current.disambiguation).not.toBeNull();
    expect(mounted.result.current.disambiguation?.candidates).toHaveLength(2);
    expect(mounted.result.current.disambiguation?.isToggleMode).toBe(true);
    expect(setEditor).toHaveBeenCalledTimes(1);

    // Subsequent normal click dismisses disambiguation and picks candidates[0]
    await act(async () => {
      mounted.result.current.handleViewportPick(overlapCandidates, {
        clientX: 150,
        clientY: 160,
        localX: 150,
        localY: 160,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
      });
    });
    expect(mounted.result.current.disambiguation).toBeNull();
    expect(setEditor).toHaveBeenCalledTimes(2);

    await mounted.unmount();
  });

  it('cycles Inspect -> Measure(distance) -> Measure(angle) -> Inspect while preserving completed measurements (ADR-084)', async () => {
    expect(resolveNextMeasurementCycleState('inspect', 'distance')).toEqual({
      interactionMode: 'measure',
      measurementMode: 'distance',
    });
    expect(resolveNextMeasurementCycleState('inspect', 'angle')).toEqual({
      interactionMode: 'measure',
      measurementMode: 'distance',
    });
    expect(resolveNextMeasurementCycleState('measure', 'distance')).toEqual({
      interactionMode: 'measure',
      measurementMode: 'angle',
    });
    expect(resolveNextMeasurementCycleState('measure', 'angle')).toEqual({
      interactionMode: 'inspect',
      measurementMode: 'distance',
    });

    const baseStructure = loadSampleStructure('cspbbr3');
    const setEditor = vi.fn();
    const onInfoNotice = vi.fn();
    const viewportRef = { current: null };

    const mounted = await renderHook(
      () =>
        useViewportSettings({
          editor: createEditorState(baseStructure),
          setEditor,
          viewportRef,
          onInfoNotice,
        }),
      { initialProps: undefined },
    );

    const atoms = mounted.result.current.sceneData.atoms;
    const atom0 = atoms.find((a) => a.instanceKey === '0:0,0,0')!;
    const atom1 = atoms.find((a) => a.instanceKey === '1:0,0,0')!;
    const atom2 = atoms.find((a) => a.instanceKey === '2:0,0,0')!;
    const pick = (atom: typeof atom0) => {
      mounted.result.current.handleViewportPick(
        [
          {
            instanceKey: atom.instanceKey,
            atomIndex: atom.atomIndex,
            atomId: atom.atomId,
            element: atom.element,
            rawLabel: atom.rawLabel,
            frac: atom.frac,
            imageShift: atom.imageShift,
            cameraDistance: 1,
          },
        ],
        {
          clientX: 100,
          clientY: 100,
          localX: 100,
          localY: 100,
          shiftKey: false,
          ctrlKey: false,
          metaKey: false,
        },
      );
    };

    // Cycle 1: inspect -> measure(distance)
    await act(async () => {
      mounted.result.current.handleCycleMeasurementMode();
    });
    expect(mounted.result.current.interactionMode).toBe('measure');
    expect(mounted.result.current.measurementMode).toBe('distance');

    // Pin one completed distance and start one pending pick
    await act(async () => {
      pick(atom0);
      pick(atom1);
      pick(atom2);
    });
    expect(mounted.result.current.measurements).toHaveLength(1);
    expect(mounted.result.current.pendingMeasurementKeys).toEqual(['2:0,0,0']);

    // Cycle 2: measure(distance) -> measure(angle), clears pending picks, preserves completed measurement
    await act(async () => {
      mounted.result.current.handleCycleMeasurementMode();
    });
    expect(mounted.result.current.interactionMode).toBe('measure');
    expect(mounted.result.current.measurementMode).toBe('angle');
    expect(mounted.result.current.pendingMeasurementKeys).toEqual([]);
    expect(mounted.result.current.measurements).toHaveLength(1);

    // Cycle 3: measure(angle) -> inspect, preserves completed measurement
    await act(async () => {
      mounted.result.current.handleCycleMeasurementMode();
    });
    expect(mounted.result.current.interactionMode).toBe('inspect');
    expect(mounted.result.current.measurements).toHaveLength(1);

    await mounted.unmount();
  });

  it('manages boxSelectMode transitions, keeps boxSelectMode active after commit (Q1), and applies Q2 selection modes', async () => {
    const baseStructure = loadSampleStructure('cspbbr3'); // 5 atoms
    const [a0, a1, a2, a3] = baseStructure.atoms.map((a) => a.id);
    let currentEditor = createEditorState(baseStructure);
    const setEditor = vi.fn((updater: typeof currentEditor | ((prev: typeof currentEditor) => typeof currentEditor)) => {
      currentEditor = typeof updater === 'function' ? updater(currentEditor) : updater;
    });
    const onInfoNotice = vi.fn();
    const viewportRef = { current: null };

    const mounted = await renderHook(
      ({ editor }) =>
        useViewportSettings({
          editor,
          setEditor,
          viewportRef,
          onInfoNotice,
        }),
      { initialProps: { editor: currentEditor } },
    );

    expect(mounted.result.current.boxSelectMode).toBe(false);

    // Entering measure mode then toggling boxSelectMode switches back to inspect automatically
    await act(async () => {
      mounted.result.current.handleToggleMode('measure');
    });
    expect(mounted.result.current.interactionMode).toBe('measure');

    await act(async () => {
      mounted.result.current.handleToggleBoxSelectMode();
    });
    expect(mounted.result.current.interactionMode).toBe('inspect');
    expect(mounted.result.current.boxSelectMode).toBe(true);

    // Explicit box select with multiSelectMode=false replaces selection and keeps boxSelectMode=true (Q1)
    await act(async () => {
      mounted.result.current.handleViewportBoxSelect({
        atomIds: [a0!, a1!],
        shiftKey: false,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        triggeredByExplicitMode: true,
      });
    });
    expect(Array.from(currentEditor.selectedAtomIds)).toEqual([a0, a1]);
    expect(mounted.result.current.boxSelectMode).toBe(true);

    // Sync editor with multiSelectMode=true -> explicit box select without modifiers adds (Q2)
    currentEditor = { ...currentEditor, multiSelectMode: true };
    await mounted.rerender({ editor: currentEditor });

    await act(async () => {
      mounted.result.current.handleViewportBoxSelect({
        atomIds: [a2!],
        shiftKey: false,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        triggeredByExplicitMode: true,
      });
    });
    expect(Array.from(currentEditor.selectedAtomIds)).toEqual([a0, a1, a2]);
    expect(mounted.result.current.boxSelectMode).toBe(true);

    // Alt+Drag in explicit mode subtracts matched atoms
    await act(async () => {
      mounted.result.current.handleViewportBoxSelect({
        atomIds: [a1!],
        shiftKey: false,
        altKey: true,
        ctrlKey: false,
        metaKey: false,
        triggeredByExplicitMode: true,
      });
    });
    expect(Array.from(currentEditor.selectedAtomIds)).toEqual([a0, a2]);

    // Normal inspect Shift+Drag adds, Shift+Alt+Drag removes
    currentEditor = { ...currentEditor, multiSelectMode: false };
    await mounted.rerender({ editor: currentEditor });
    await act(async () => {
      mounted.result.current.setBoxSelectMode(false);
    });
    expect(mounted.result.current.boxSelectMode).toBe(false);

    await act(async () => {
      mounted.result.current.handleViewportBoxSelect({
        atomIds: [a3!],
        shiftKey: true,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        triggeredByExplicitMode: false,
      });
    });
    expect(Array.from(currentEditor.selectedAtomIds)).toEqual([a0, a2, a3]);

    await act(async () => {
      mounted.result.current.handleViewportBoxSelect({
        atomIds: [a0!, a3!],
        shiftKey: true,
        altKey: true,
        ctrlKey: false,
        metaKey: false,
        triggeredByExplicitMode: false,
      });
    });
    expect(Array.from(currentEditor.selectedAtomIds)).toEqual([a2]);

    // Switching to measure mode or cycling measurement mode auto-disables boxSelectMode
    await act(async () => {
      mounted.result.current.setBoxSelectMode(true);
    });
    expect(mounted.result.current.boxSelectMode).toBe(true);

    await act(async () => {
      mounted.result.current.handleCycleMeasurementMode();
    });
    expect(mounted.result.current.interactionMode).toBe('measure');
    expect(mounted.result.current.boxSelectMode).toBe(false);

    // hydrateViewportSession resets boxSelectMode to false
    await act(async () => {
      mounted.result.current.setBoxSelectMode(true);
    });
    expect(mounted.result.current.boxSelectMode).toBe(true);
    await act(async () => {
      mounted.result.current.hydrateViewportSession({
        structure: baseStructure,
        settings: DEFAULT_VIEWER_SETTINGS,
        vectorField: null,
        interactionMode: 'inspect',
        measurementKeys: [],
        activeAxisPreset: null,
      });
    });
    expect(mounted.result.current.boxSelectMode).toBe(false);

    await mounted.unmount();
  });
});

describe('useViewportSettings — single-atom non-destructive visibility (ADR-066 / ADR-078)', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('prunes hiddenAtomIds against structure, updates immutably, prunes measurements, and includes hiddenAtomIds in Tier 1 scene settings', () => {
    const structure = loadSampleStructure('cspbbr3');
    const [a0, a1, a2] = structure.atoms.map((a) => a.id);

    // Hide & show pure reducers
    const afterHide = hideAtomIdsInSettings(DEFAULT_VIEWER_SETTINGS, [a0!, a1!, a0!], structure);
    expect(afterHide.settings.hiddenAtomIds).toEqual([a0, a1]);
    expect(afterHide.newlyHiddenIds).toEqual([a0, a1]);
    // No-op re-hide returns exact reference
    const noopHide = hideAtomIdsInSettings(afterHide.settings, [a0!], structure);
    expect(noopHide.settings).toBe(afterHide.settings);
    expect(noopHide.newlyHiddenIds).toEqual([]);

    const afterShowOne = showAtomIdsInSettings(afterHide.settings, [a0!]);
    expect(afterShowOne.hiddenAtomIds).toEqual([a1]);
    expect(showAtomIdsInSettings(afterShowOne, [a2!])).toBe(afterShowOne);

    // Prune after deleting atom index 1 (a1)
    const afterDelete = deleteAtoms(structure, [1]);
    expect(pruneHiddenAtomIdsForStructure([a0!, a1!, 'missing'], afterDelete)).toEqual([a0]);

    // Prune measurements referencing hidden atom index 0 while preserving 1-2
    const pruned = pruneMeasurementsForHiddenAtoms(
      [
        { id: 'm1', kind: 'distance', instanceKeys: ['0:0,0,0', '1:0,0,0'] },
        { id: 'm2', kind: 'distance', instanceKeys: ['1:0,0,0', '2:0,0,0'] },
      ],
      ['0:1,0,0'],
      new Set([a0!]),
      structure,
    );
    expect(pruned.measurements.map((m) => m.id)).toEqual(['m2']);
    expect(pruned.pendingKeys).toEqual([]);

    // ADR-078 Tier 1 sceneSettings carries hiddenAtomIds
    const tier1 = buildTier1SceneSettings(afterHide.settings);
    expect(tier1.hiddenAtomIds).toEqual([a0, a1]);
  });

  it('hides/shows/toggles atoms without polluting isDirty or Undo/Redo, strips selection & measurements, and prunes stale IDs on deletion', async () => {
    const baseStructure = loadSampleStructure('cspbbr3'); // 5 atoms
    const [a0, a1, a2, , a4] = baseStructure.atoms.map((a) => a.id);

    let currentEditor: EditorState = {
      ...createEditorState(baseStructure),
      selectedAtomIds: new Set<string>([a0!, a1!]),
    };
    const setEditor = vi.fn(
      (updater: EditorState | ((prev: EditorState) => EditorState)) => {
        currentEditor = typeof updater === 'function' ? updater(currentEditor) : updater;
      },
    );
    const onInfoNotice = vi.fn();
    const viewportRef = { current: null };

    const mounted = await renderHook(
      ({ editor }) =>
        useViewportSettings({
          editor,
          setEditor,
          viewportRef,
          onInfoNotice,
        }),
      { initialProps: { editor: currentEditor } },
    );

    const atoms = mounted.result.current.sceneData.atoms;
    const atom0 = atoms.find((a) => a.instanceKey === '0:0,0,0')!;
    const atom1 = atoms.find((a) => a.instanceKey === '1:0,0,0')!;
    const atom2 = atoms.find((a) => a.instanceKey === '2:0,0,0')!;
    const atom3 = atoms.find((a) => a.instanceKey === '3:0,0,0')!;
    const pick = (atom: typeof atom0) => {
      mounted.result.current.handleViewportPick(
        [
          {
            instanceKey: atom.instanceKey,
            atomIndex: atom.atomIndex,
            atomId: atom.atomId,
            element: atom.element,
            rawLabel: atom.rawLabel,
            frac: atom.frac,
            imageShift: atom.imageShift,
            cameraDistance: 1,
          },
        ],
        {
          clientX: 100,
          clientY: 100,
          localX: 100,
          localY: 100,
          shiftKey: false,
          ctrlKey: false,
          metaKey: false,
        },
      );
    };

    // Pin two measurements: (0-1) and (2-3), plus pending pick on atom0
    await act(async () => {
      mounted.result.current.setInteractionMode('measure');
    });
    await act(async () => {
      pick(atom0);
      pick(atom1);
      pick(atom2);
      pick(atom3);
      pick(atom0);
    });
    expect(mounted.result.current.measurements).toHaveLength(2);
    expect(mounted.result.current.pendingMeasurementKeys).toEqual(['0:0,0,0']);

    // Hide a0: removes a0 from sceneData, strips a0 from selectedAtomIds, prunes (0-1) and pending pick,
    // while keeping (2-3) and leaving StructureState/isDirty/past/future completely untouched (ADR-066)
    await act(async () => {
      mounted.result.current.hideAtoms([a0!]);
    });
    expect(mounted.result.current.settings.hiddenAtomIds).toEqual([a0]);
    expect(mounted.result.current.sceneData.atoms.some((a) => a.atomId === a0)).toBe(false);
    expect(Array.from(currentEditor.selectedAtomIds)).toEqual([a1]);
    expect(mounted.result.current.measurements).toHaveLength(1);
    expect(mounted.result.current.measurements[0]!.instanceKeys).toEqual(['2:0,0,0', '3:0,0,0']);
    expect(mounted.result.current.pendingMeasurementKeys).toEqual([]);
    expect(currentEditor.isDirty).toBe(false);
    expect(currentEditor.past).toHaveLength(0);
    expect(currentEditor.future).toHaveLength(0);
    expect(currentEditor.current).toBe(baseStructure);

    // Toggle a4 hidden -> then toggle visible again
    await act(async () => {
      mounted.result.current.toggleAtomVisibility(a4!);
    });
    expect(mounted.result.current.settings.hiddenAtomIds).toEqual([a0, a4]);
    expect(mounted.result.current.sceneData.atoms.some((a) => a.atomId === a4)).toBe(false);

    // Real structure edit deleting atom index 4 (a4) automatically prunes stale a4 from hiddenAtomIds
    const afterDelete = deleteAtoms(baseStructure, [4]);
    currentEditor = {
      ...currentEditor,
      current: afterDelete,
      isDirty: true,
    };
    await mounted.rerender({ editor: currentEditor });
    expect(mounted.result.current.settings.hiddenAtomIds).toEqual([a0]);

    // Show single atom restores it to sceneData
    await act(async () => {
      mounted.result.current.showAtoms([a0!]);
    });
    expect(mounted.result.current.settings.hiddenAtomIds).toEqual([]);
    expect(mounted.result.current.sceneData.atoms.some((a) => a.atomId === a0)).toBe(true);

    // Hide multiple then showAllAtoms clears all
    await act(async () => {
      mounted.result.current.hideAtoms([a0!, a2!]);
    });
    expect(mounted.result.current.settings.hiddenAtomIds).toEqual([a0, a2]);
    await act(async () => {
      mounted.result.current.showAllAtoms();
    });
    expect(mounted.result.current.settings.hiddenAtomIds).toEqual([]);

    await mounted.unmount();
  });

  it('isolates hiddenAtomIds independently across WorkspaceTab snapshots and duplicates', () => {
    const tab1 = createDefaultWorkspaceTab();
    const a0 = tab1.editor.current.atoms[0]!.id;
    let state = createInitialWorkspaceTabsState(tab1);
    state = updateTabSnapshot(state, tab1.id, {
      settings: {
        ...tab1.settings,
        hiddenAtomIds: [a0],
      },
    });

    const dup = duplicateWorkspaceTab(state, tab1.id);
    expect(dup.ok).toBe(true);
    if (!dup.ok) return;
    expect(dup.tab.settings.hiddenAtomIds).toEqual([a0]);
    expect(dup.tab.settings.hiddenAtomIds).not.toBe(state.tabs[0]!.settings.hiddenAtomIds);
  });
});
