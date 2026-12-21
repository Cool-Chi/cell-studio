import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ELECTRONIC_PLOT_SETTINGS,
  ELECTRONIC_PLOT_PREFS_STORAGE_KEY,
  applyLockEnergyWindowToggle,
  clearPersistedElectronicPlotPrefs,
  computeBundleCacheKey,
  extractPersistedElectronicPlotPrefs,
  loadPersistedElectronicPlotPrefs,
  resolvePlotSettingsForGroupSwitch,
  sanitizePersistedElectronicPlotPrefs,
  savePersistedElectronicPlotPrefs,
  type ElectronicPlotSettings,
  type StorageLike,
} from '../../src/hooks';
import {
  buildElectronicGroups,
  resolveElectronicBundle,
  scanProjectFiles,
} from '../../src/project';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  readonly dump: () => Record<string, string>;
} {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
    dump: () => Object.fromEntries(store.entries()),
  };
}

describe('useElectronicWorkspace plot preferences persistence', () => {
  it('saves and restores all 15 persisted fields under cellstudio-electronic-plot-prefs-v1', () => {
    const storage = createMemoryStorage();
    expect(DEFAULT_ELECTRONIC_PLOT_SETTINGS.showUnfolded).toBe(false);
    expect(DEFAULT_ELECTRONIC_PLOT_SETTINGS.unfoldMinWeight).toBe(0.03);
    expect(DEFAULT_ELECTRONIC_PLOT_SETTINGS.unfoldPointScale).toBe(1.0);
    expect(DEFAULT_ELECTRONIC_PLOT_SETTINGS.unfoldColorMode).toBe('projected');

    const customSettings: ElectronicPlotSettings = {
      ...DEFAULT_ELECTRONIC_PLOT_SETTINGS,
      layoutMode: 'band',
      energyWindow: [-3.5, 4.2],
      dosMax: 18.5,
      activeGapPairIndex: 2,
      spinDisplay: 'up',
      dosSmearing: 0.12,
      lineWidth: 2.3,
      dosFillOpacity: 0.36,
      aspectRatioPreset: '16:9',
      fontScale: 1.15,
      showLegend: false,
      projectionStyle: 'fatband',
      fatbandScale: 1.6,
      spinDownDashed: false,
      skipBandGap: true,
      lockEnergyWindow: true,
      showUnfolded: true,
      unfoldMinWeight: 0.08,
      unfoldPointScale: 1.75,
      unfoldColorMode: 'weight-colormap',
    };

    savePersistedElectronicPlotPrefs(customSettings, storage);

    const rawStored = storage.getItem(ELECTRONIC_PLOT_PREFS_STORAGE_KEY);
    expect(rawStored).not.toBeNull();
    const parsedRaw = JSON.parse(rawStored!) as Record<string, unknown>;
    expect(Object.keys(parsedRaw).sort()).toEqual([
      'aspectRatioPreset',
      'dosFillOpacity',
      'dosSmearing',
      'fatbandScale',
      'fontScale',
      'lineWidth',
      'lockEnergyWindow',
      'projectionStyle',
      'showLegend',
      'showUnfolded',
      'skipBandGap',
      'spinDownDashed',
      'unfoldColorMode',
      'unfoldMinWeight',
      'unfoldPointScale',
    ]);
    // Per-dataset fields must never leak into persisted plot preferences
    expect(parsedRaw).not.toHaveProperty('energyWindow');
    expect(parsedRaw).not.toHaveProperty('dosMax');
    expect(parsedRaw).not.toHaveProperty('activeGapPairIndex');
    expect(parsedRaw).not.toHaveProperty('layoutMode');

    const loaded = loadPersistedElectronicPlotPrefs(storage);
    expect(loaded).toEqual(extractPersistedElectronicPlotPrefs(customSettings));
  });

  it('returns defaults when storage is null, empty, or contains malformed JSON', () => {
    const expectedDefaults = extractPersistedElectronicPlotPrefs(
      DEFAULT_ELECTRONIC_PLOT_SETTINGS,
    );

    expect(loadPersistedElectronicPlotPrefs(null)).toEqual(expectedDefaults);
    expect(loadPersistedElectronicPlotPrefs(createMemoryStorage())).toEqual(expectedDefaults);
    expect(
      loadPersistedElectronicPlotPrefs(
        createMemoryStorage({ [ELECTRONIC_PLOT_PREFS_STORAGE_KEY]: '{broken json' }),
      ),
    ).toEqual(expectedDefaults);
    expect(
      loadPersistedElectronicPlotPrefs(
        createMemoryStorage({ [ELECTRONIC_PLOT_PREFS_STORAGE_KEY]: 'null' }),
      ),
    ).toEqual(expectedDefaults);
    expect(
      loadPersistedElectronicPlotPrefs(
        createMemoryStorage({ [ELECTRONIC_PLOT_PREFS_STORAGE_KEY]: '[1,2,3]' }),
      ),
    ).toEqual(expectedDefaults);
  });

  it('sanitizes out-of-range numbers, invalid enums, and wrong types per field without discarding valid siblings', () => {
    const defaults = extractPersistedElectronicPlotPrefs(DEFAULT_ELECTRONIC_PLOT_SETTINGS);
    const sanitized = sanitizePersistedElectronicPlotPrefs({
      dosSmearing: 0.95, // out of [0, 0.3]
      lineWidth: 2.4, // valid
      dosFillOpacity: -0.2, // out of [0, 0.6]
      aspectRatioPreset: '21:9', // invalid enum
      fontScale: Number.NaN, // non-finite
      showLegend: 'yes', // wrong type
      projectionStyle: 'plain', // valid
      fatbandScale: 5.0, // out of [0.4, 2.4]
      spinDownDashed: false, // valid
      skipBandGap: 1, // wrong type
      lockEnergyWindow: true, // valid
      showUnfolded: 'true', // wrong type
      unfoldMinWeight: 1.5, // out of [0, 1]
      unfoldPointScale: 0.1, // out of [0.3, 3.0]
      unfoldColorMode: 'rainbow', // invalid enum
    });

    expect(sanitized).toEqual({
      dosSmearing: defaults.dosSmearing,
      lineWidth: 2.4,
      dosFillOpacity: defaults.dosFillOpacity,
      aspectRatioPreset: defaults.aspectRatioPreset,
      fontScale: defaults.fontScale,
      showLegend: defaults.showLegend,
      projectionStyle: 'plain',
      fatbandScale: defaults.fatbandScale,
      spinDownDashed: false,
      skipBandGap: defaults.skipBandGap,
      lockEnergyWindow: true,
      showUnfolded: defaults.showUnfolded,
      unfoldMinWeight: defaults.unfoldMinWeight,
      unfoldPointScale: defaults.unfoldPointScale,
      unfoldColorMode: defaults.unfoldColorMode,
    });

    const sanitizedValidUnfold = sanitizePersistedElectronicPlotPrefs({
      showUnfolded: true,
      unfoldMinWeight: 0.0,
      unfoldPointScale: 3.0,
      unfoldColorMode: 'monochrome',
    });
    expect(sanitizedValidUnfold.showUnfolded).toBe(true);
    expect(sanitizedValidUnfold.unfoldMinWeight).toBe(0.0);
    expect(sanitizedValidUnfold.unfoldPointScale).toBe(3.0);
    expect(sanitizedValidUnfold.unfoldColorMode).toBe('monochrome');
  });

  it('clears persisted preferences so subsequent load returns factory defaults', () => {
    const storage = createMemoryStorage();
    savePersistedElectronicPlotPrefs(
      {
        ...DEFAULT_ELECTRONIC_PLOT_SETTINGS,
        lineWidth: 2.8,
        aspectRatioPreset: '4:3',
        lockEnergyWindow: true,
      },
      storage,
    );
    expect(storage.getItem(ELECTRONIC_PLOT_PREFS_STORAGE_KEY)).not.toBeNull();

    clearPersistedElectronicPlotPrefs(storage);

    expect(storage.getItem(ELECTRONIC_PLOT_PREFS_STORAGE_KEY)).toBeNull();
    expect(loadPersistedElectronicPlotPrefs(storage)).toEqual(
      extractPersistedElectronicPlotPrefs(DEFAULT_ELECTRONIC_PLOT_SETTINGS),
    );
  });

  it('handles storage exceptions gracefully without throwing', () => {
    const throwingStorage: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };

    expect(() =>
      savePersistedElectronicPlotPrefs(DEFAULT_ELECTRONIC_PLOT_SETTINGS, throwingStorage),
    ).not.toThrow();
    expect(() => clearPersistedElectronicPlotPrefs(throwingStorage)).not.toThrow();
    expect(loadPersistedElectronicPlotPrefs(throwingStorage)).toEqual(
      extractPersistedElectronicPlotPrefs(DEFAULT_ELECTRONIC_PLOT_SETTINGS),
    );
  });
});

describe('applyLockEnergyWindowToggle and resolvePlotSettingsForGroupSwitch', () => {
  it('immediately captures the currently displayed energy window when toggling lock ON from Auto', () => {
    const prev: ElectronicPlotSettings = {
      ...DEFAULT_ELECTRONIC_PLOT_SETTINGS,
      energyWindow: null,
      lockEnergyWindow: false,
    };

    const next = applyLockEnergyWindowToggle(prev, true, [-4.0, 4.0]);
    expect(next.lockEnergyWindow).toBe(true);
    expect(next.energyWindow).toEqual([-4.0, 4.0]);
  });

  it('preserves an explicit energyWindow when toggling lock ON or OFF', () => {
    const prevExplicit: ElectronicPlotSettings = {
      ...DEFAULT_ELECTRONIC_PLOT_SETTINGS,
      energyWindow: [-2.5, 3.5],
      lockEnergyWindow: false,
    };

    const locked = applyLockEnergyWindowToggle(prevExplicit, true, [-4.0, 4.0]);
    expect(locked.lockEnergyWindow).toBe(true);
    expect(locked.energyWindow).toEqual([-2.5, 3.5]);

    const unlocked = applyLockEnergyWindowToggle(locked, false, [-4.0, 4.0]);
    expect(unlocked.lockEnergyWindow).toBe(false);
    expect(unlocked.energyWindow).toEqual([-2.5, 3.5]);
  });

  it('defaults dosMax to 120 states/eV (M10.8.2)', () => {
    expect(DEFAULT_ELECTRONIC_PLOT_SETTINGS.dosMax).toBe(120);
  });

  it('resets energyWindow when lockEnergyWindow is false while preserving dosMax and style prefs across group switches (M10.8.2 Q4)', () => {
    const prev: ElectronicPlotSettings = {
      ...DEFAULT_ELECTRONIC_PLOT_SETTINGS,
      energyWindow: [-2.0, 3.0],
      lockEnergyWindow: false,
      dosMax: 120,
      activeGapPairIndex: 2,
      lineWidth: 2.5,
      dosSmearing: 0.08,
      aspectRatioPreset: '16:9',
      projectionStyle: 'fatband',
    };

    const next = resolvePlotSettingsForGroupSwitch(prev, false);
    expect(next.energyWindow).toBeNull();
    expect(next.dosMax).toBe(120);
    expect(next.activeGapPairIndex).toBe(0);
    expect(next.lineWidth).toBe(2.5);
    expect(next.dosSmearing).toBe(0.08);
    expect(next.aspectRatioPreset).toBe('16:9');
    expect(next.projectionStyle).toBe('fatband');

    // Auto (null) dosMax is also preserved across group switches
    const nextAuto = resolvePlotSettingsForGroupSwitch({ ...prev, dosMax: null }, false);
    expect(nextAuto.dosMax).toBeNull();
  });

  it('preserves both energyWindow and dosMax across group switches when lockEnergyWindow is true', () => {
    const prev: ElectronicPlotSettings = {
      ...DEFAULT_ELECTRONIC_PLOT_SETTINGS,
      energyWindow: [-2.0, 3.0],
      lockEnergyWindow: true,
      dosMax: 85,
      activeGapPairIndex: 1,
      fontScale: 1.2,
    };

    const next = resolvePlotSettingsForGroupSwitch(prev, false);
    expect(next.energyWindow).toEqual([-2.0, 3.0]);
    expect(next.lockEnergyWindow).toBe(true);
    expect(next.dosMax).toBe(85);
    expect(next.activeGapPairIndex).toBe(0);
    expect(next.fontScale).toBe(1.2);
  });

  it('preserves both energyWindow and dosMax when reloading the same group', () => {
    const prev: ElectronicPlotSettings = {
      ...DEFAULT_ELECTRONIC_PLOT_SETTINGS,
      energyWindow: [-3.0, 5.0],
      lockEnergyWindow: false,
      dosMax: 140,
      activeGapPairIndex: 2,
    };

    const next = resolvePlotSettingsForGroupSwitch(prev, true);
    expect(next.energyWindow).toEqual([-3.0, 5.0]);
    expect(next.dosMax).toBe(140);
    expect(next.activeGapPairIndex).toBe(0);
  });
});

describe('computeBundleCacheKey handle stability (M10.8.1 Phase 2)', () => {
  it('produces identical keys across unprobed handle-lazy scans and probed file sizes when stablePathsOnly is enabled', () => {
    const unprobedIndex = scanProjectFiles(
      [
        { path: 'Study/Sn/band/EIGENVAL', size: 0, sizeKnown: false },
        { path: 'Study/Sn/band/PROCAR', size: 0, sizeKnown: false },
        { path: 'Study/Sn/band/KPOINTS', size: 0, sizeKnown: false },
        { path: 'Study/Sn/band/POSCAR', size: 0, sizeKnown: false },
        { path: 'Study/Sn/dos/DOSCAR', size: 0, sizeKnown: false },
      ],
      { projectName: 'Study', sourceType: 'folder', projectId: 'proj-stable' },
    );
    const probedIndex = scanProjectFiles(
      [
        { path: 'Study/Sn/band/EIGENVAL', size: 42_000, sizeKnown: true, lastModified: 1710000100 },
        { path: 'Study/Sn/band/PROCAR', size: 5_400_000, sizeKnown: true, lastModified: 1710000200 },
        { path: 'Study/Sn/band/KPOINTS', size: 512, sizeKnown: true, lastModified: 1710000300 },
        { path: 'Study/Sn/band/POSCAR', size: 1200, sizeKnown: true, lastModified: 1710000400 },
        { path: 'Study/Sn/dos/DOSCAR', size: 180_000, sizeKnown: true, lastModified: 1710000500 },
      ],
      { projectName: 'Study', sourceType: 'folder', projectId: 'proj-stable' },
    );

    const unprobedGroup = buildElectronicGroups(unprobedIndex)[0]!;
    const probedGroup = buildElectronicGroups(probedIndex)[0]!;
    const unprobedBundle = resolveElectronicBundle(unprobedIndex, unprobedGroup.id)!;
    const probedBundle = resolveElectronicBundle(probedIndex, probedGroup.id)!;
    expect(unprobedBundle).not.toBeNull();
    expect(probedBundle).not.toBeNull();

    const stableKeyBefore = computeBundleCacheKey(unprobedBundle, {
      projectId: 'proj-stable',
      stablePathsOnly: true,
    });
    const stableKeyAfter = computeBundleCacheKey(probedBundle, {
      projectId: 'proj-stable',
      stablePathsOnly: true,
    });
    expect(stableKeyBefore).toBe(stableKeyAfter);

    // Different projectId namespaces stable keys separately
    const otherProjectKey = computeBundleCacheKey(probedBundle, {
      projectId: 'proj-other',
      stablePathsOnly: true,
    });
    expect(otherProjectKey).not.toBe(stableKeyAfter);

    // Non-handle mode keeps size/lastModified signature sensitivity
    const snapshotKeyBefore = computeBundleCacheKey(unprobedBundle, {
      projectId: 'proj-stable',
      stablePathsOnly: false,
    });
    const snapshotKeyAfter = computeBundleCacheKey(probedBundle, {
      projectId: 'proj-stable',
      stablePathsOnly: false,
    });
    expect(snapshotKeyBefore).not.toBe(snapshotKeyAfter);
  });
});
