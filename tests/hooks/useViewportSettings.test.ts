import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeSupercell, substituteAtoms } from '../../src/core';
import { createEditorState } from '../../src/editor';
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
  loadApplyElementColorGlobally,
  loadGlobalColorPalette,
  loadGlobalElementColors,
  reconcileBondSpecsForStructure,
  saveApplyElementColorGlobally,
  saveGlobalColorPalette,
  saveGlobalElementColors,
  useViewportSettings,
  type StorageLike,
} from '../../src/hooks/useViewportSettings';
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


