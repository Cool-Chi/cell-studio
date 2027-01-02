import { describe, expect, it } from 'vitest';
import type { BandGapResult, BandStructureData } from '../../src/analysis/electronic';
import {
  DEFAULT_ELECTRONIC_PLOT_SETTINGS,
  ELECTRONIC_GAP_PAIR_MEMORY_STORAGE_KEY,
  ELECTRONIC_PLOT_PREFS_STORAGE_KEY,
  EMPTY_ELECTRONIC_COLOR_OVERRIDES,
  MAX_ELECTRONIC_GAP_PAIR_MEMORY_ENTRIES,
  applyLockEnergyWindowToggle,
  clampActiveGapPairIndex,
  clearGapPairMemory,
  clearPersistedElectronicPlotPrefs,
  computeBundleCacheKey,
  createElectronicHotCachePool,
  createEmptyElectronicTabsState,
  extractPersistedElectronicPlotPrefs,
  loadGapPairMemoryMap,
  loadPersistedElectronicPlotPrefs,
  openElectronicGroupTab,
  readMemorizedGapPairIndex,
  resolvePlotSettingsForGroupSwitch,
  resolvePlotSettingsForTabSwitch,
  sanitizeElectronicPlotSettingsPatch,
  sanitizeEnergyAxisTitleOverride,
  sanitizeLegendPosition,
  sanitizePersistedElectronicPlotPrefs,
  savePersistedElectronicPlotPrefs,
  writeMemorizedGapPairIndex,
  type ElectronicHotCacheEntry,
  type ElectronicPlotSettings,
  type ElectronicTabsState,
  type StorageLike,
} from '../../src/hooks';
import { createElectronicGroupLoaderController } from '../../src/hooks/electronic/electronicGroupLoader';
import { createEmptyStash } from '../../src/hooks/electronic/electronicLoadHelpers';
import { createElectronicSessionActionsController } from '../../src/hooks/electronic/electronicSessionActions';
import {
  EMPTY_RAW_FERMI_INPUTS,
  type ElectronicWorkspaceRuntimeContext,
} from '../../src/hooks/electronic/electronicWorkspaceTypes';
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
  it('saves and restores all 16 persisted fields under cellstudio-electronic-plot-prefs-v1', () => {
    const storage = createMemoryStorage();
    expect(DEFAULT_ELECTRONIC_PLOT_SETTINGS.lockProjectionColors).toBe(false);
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
      lockProjectionColors: true,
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
      'lockProjectionColors',
      'projectionStyle',
      'showLegend',
      'showUnfolded',
      'skipBandGap',
      'spinDownDashed',
      'unfoldColorMode',
      'unfoldMinWeight',
      'unfoldPointScale',
    ]);
    // Per-dataset and session-only fields (including locked color table) must never leak into persisted plot preferences
    expect(parsedRaw).not.toHaveProperty('energyWindow');
    expect(parsedRaw).not.toHaveProperty('dosMax');
    expect(parsedRaw).not.toHaveProperty('activeGapPairIndex');
    expect(parsedRaw).not.toHaveProperty('layoutMode');
    expect(parsedRaw).not.toHaveProperty('energyAxisTitleOverride');
    expect(parsedRaw).not.toHaveProperty('legendPosition');
    expect(parsedRaw).not.toHaveProperty('lockedColorOverrides');
    expect(parsedRaw).not.toHaveProperty('colorOverrides');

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
      lockProjectionColors: 'yes', // wrong type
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
      lockProjectionColors: defaults.lockProjectionColors,
      showUnfolded: defaults.showUnfolded,
      unfoldMinWeight: defaults.unfoldMinWeight,
      unfoldPointScale: defaults.unfoldPointScale,
      unfoldColorMode: defaults.unfoldColorMode,
    });

    const sanitizedValidUnfold = sanitizePersistedElectronicPlotPrefs({
      lockProjectionColors: true,
      showUnfolded: true,
      unfoldMinWeight: 0.0,
      unfoldPointScale: 3.0,
      unfoldColorMode: 'monochrome',
    });
    expect(sanitizedValidUnfold.lockProjectionColors).toBe(true);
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

describe('Phase 1 Task 4: Session field sanitizers and 64-entry LRU gap pair memory', () => {
  it('sanitizes energyAxisTitleOverride, legendPosition, and clamps activeGapPairIndex safely to 0 on invalid/out-of-bounds values', () => {
    expect(DEFAULT_ELECTRONIC_PLOT_SETTINGS.energyAxisTitleOverride).toBe('');
    expect(DEFAULT_ELECTRONIC_PLOT_SETTINGS.legendPosition).toBeNull();

    // energyAxisTitleOverride
    expect(sanitizeEnergyAxisTitleOverride('E - E_VBM (eV)')).toBe('E - E_VBM (eV)');
    expect(sanitizeEnergyAxisTitleOverride('   \n\t  ')).toBe('');
    expect(sanitizeEnergyAxisTitleOverride('Line1\nLine2\x07')).toBe('Line1 Line2');
    expect(sanitizeEnergyAxisTitleOverride(12345)).toBe('');
    expect(sanitizeEnergyAxisTitleOverride('A'.repeat(200)).length).toBe(120);

    // legendPosition
    expect(sanitizeLegendPosition({ rx: 0.25, ry: 0.75 })).toEqual({ rx: 0.25, ry: 0.75 });
    expect(sanitizeLegendPosition({ rx: -0.5, ry: 2.3 })).toEqual({ rx: 0, ry: 1 });
    expect(sanitizeLegendPosition({ rx: Number.NaN, ry: 0.5 })).toBeNull();
    expect(sanitizeLegendPosition(null)).toBeNull();
    expect(sanitizeLegendPosition([0.2, 0.3])).toBeNull();

    // clampActiveGapPairIndex (Q3: invalid / negative / non-integer / >= len -> 0)
    expect(clampActiveGapPairIndex(2, 4)).toBe(2);
    expect(clampActiveGapPairIndex(0, 1)).toBe(0);
    expect(clampActiveGapPairIndex(4, 4)).toBe(0);
    expect(clampActiveGapPairIndex(9, 3)).toBe(0);
    expect(clampActiveGapPairIndex(1, 0)).toBe(0);
    expect(clampActiveGapPairIndex(-1, 5)).toBe(0);
    expect(clampActiveGapPairIndex(1.5, 5)).toBe(0);
    expect(clampActiveGapPairIndex(Number.NaN, 5)).toBe(0);
    expect(clampActiveGapPairIndex('2', 5)).toBe(0);

    // Patch sanitizer combines all three fields
    const sanitizedPatch = sanitizeElectronicPlotSettingsPatch({
      energyAxisTitleOverride: '  ',
      legendPosition: { rx: -2, ry: 5 },
      activeGapPairIndex: -3,
    });
    expect(sanitizedPatch).toEqual({
      energyAxisTitleOverride: '',
      legendPosition: { rx: 0, ry: 1 },
      activeGapPairIndex: 0,
    });
  });

  it('persists per-cacheKey gap pair indices under cellstudio-electronic-gap-pair-memory-v1 with 64-entry LRU eviction', () => {
    const storage = createMemoryStorage();

    // Fill 64 distinct cacheKeys (key-0 .. key-63)
    for (let i = 0; i < MAX_ELECTRONIC_GAP_PAIR_MEMORY_ENTRIES; i++) {
      writeMemorizedGapPairIndex(`cache-key-${i}`, (i % 4) + 1, storage);
    }
    expect(storage.getItem(ELECTRONIC_GAP_PAIR_MEMORY_STORAGE_KEY)).not.toBeNull();
    expect(loadGapPairMemoryMap(storage).size).toBe(64);
    expect(readMemorizedGapPairIndex('cache-key-0', storage)).toBe(1);
    expect(readMemorizedGapPairIndex('cache-key-1', storage)).toBe(2);

    // Promote cache-key-0 to MRU tail, then insert a 65th key -> cache-key-1 (oldest) is evicted
    writeMemorizedGapPairIndex('cache-key-0', 3, storage);
    writeMemorizedGapPairIndex('cache-key-64', 2, storage);

    const afterEvict = loadGapPairMemoryMap(storage);
    expect(afterEvict.size).toBe(64);
    expect(afterEvict.has('cache-key-0')).toBe(true);
    expect(afterEvict.get('cache-key-0')).toBe(3);
    expect(afterEvict.has('cache-key-1')).toBe(false);
    expect(afterEvict.get('cache-key-64')).toBe(2);

    // Clamping against totalPairs on read
    expect(readMemorizedGapPairIndex('cache-key-0', storage, 4)).toBe(3);
    expect(readMemorizedGapPairIndex('cache-key-0', storage, 2)).toBe(0);
    expect(readMemorizedGapPairIndex('cache-key-0', storage, 0)).toBe(0);

    // Clear removes stored table
    clearGapPairMemory(storage);
    expect(loadGapPairMemoryMap(storage).size).toBe(0);

    // Resilient to corrupt JSON and throwing storage
    const corruptStorage = createMemoryStorage({
      [ELECTRONIC_GAP_PAIR_MEMORY_STORAGE_KEY]: '{not-valid-json',
    });
    expect(readMemorizedGapPairIndex('cache-key-0', corruptStorage)).toBe(0);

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
    expect(() => writeMemorizedGapPairIndex('k', 2, throwingStorage)).not.toThrow();
    expect(readMemorizedGapPairIndex('k', throwingStorage)).toBe(0);
  });

  it('restores independent activeGapPairIndex per electronic tab across switches and cacheKey reloads, clamping out-of-bounds indices', async () => {
    const storage = createMemoryStorage();
    const hotCache = createElectronicHotCachePool(4);

    // Create two tabs A and B with distinct cacheKeys
    const openA = openElectronicGroupTab(createEmptyElectronicTabsState(), {
      id: 'tab-A',
      projectId: 'proj-1',
      groupId: 'grp-A',
      projectTarget: { kind: 'group', groupId: 'grp-A' },
      fullPath: 'SystemA/band',
      cacheKey: 'proj-1::SystemA/band',
    });
    expect(openA.ok).toBe(true);
    if (!openA.ok) return;
    expect(openA.tab.activeGapPairIndex).toBe(0);

    const openB = openElectronicGroupTab(openA.state, {
      id: 'tab-B',
      projectId: 'proj-1',
      groupId: 'grp-B',
      projectTarget: { kind: 'group', groupId: 'grp-B' },
      fullPath: 'SystemB/band',
      cacheKey: 'proj-1::SystemB/band',
    });
    expect(openB.ok).toBe(true);
    if (!openB.ok) return;

    const dummyBand: BandStructureData = {
      spinMode: 1,
      nKpoints: 2,
      nBands: 2,
      nElectrons: 2,
      kPointsFrac: new Float64Array([0, 0, 0, 0.5, 0, 0]),
      kDistances: new Float64Array([0, 1]),
      segmentBreaks: [],
      ticks: [
        { kDist: 0, label: 'Γ', isDiscontinuity: false },
        { kDist: 1, label: 'X', isDiscontinuity: false },
      ],
      energiesUp: new Float64Array([1, 3, 1, 3]),
      energiesDown: null,
      occupationsUp: new Float32Array([1, 0, 1, 0]),
      occupationsDown: null,
      reciprocalCorrected: true,
    };

    const makeGapWithPairs = (pairCount: number): BandGapResult => {
      const pairs = Array.from({ length: pairCount }, (_, idx) => ({
        vbm: {
          energy: 1.0,
          kIndex: idx % 2,
          bandIndex: 0,
          kDist: idx % 2,
          kLabel: idx === 0 ? 'Γ' : 'X',
          spin: 'up' as const,
        },
        cbm: {
          energy: 3.0,
          kIndex: idx % 2,
          bandIndex: 1,
          kDist: idx % 2,
          kLabel: idx === 0 ? 'Γ' : 'X',
          spin: 'up' as const,
        },
        gapEv: 2.0,
        isDirect: true,
      }));
      const info = {
        gapEv: 2.0,
        isMetal: false,
        isDirect: true,
        vbm: pairs[0]?.vbm ?? null,
        cbm: pairs[0]?.cbm ?? null,
        vbmCandidates: pairs.map((p) => p.vbm),
        cbmCandidates: pairs.map((p) => p.cbm),
        degeneratePairs: pairs,
      };
      return { overall: info, spinUp: info, spinDown: null };
    };

    const makeHotEntry = (tabId: string, groupId: string, cacheKey: string): ElectronicHotCacheEntry => ({
      tabId,
      projectId: 'proj-1',
      groupId,
      cacheKey,
      sourcePaths: [],
      bandData: dummyBand,
      projectedBand: null,
      dosData: null,
      unfoldedBand: null,
      rawFermiInputs: EMPTY_RAW_FERMI_INPUTS,
      structureFormula: null,
      stash: createEmptyStash(),
      channelsState: [],
      colorOverrides: EMPTY_ELECTRONIC_COLOR_OVERRIDES,
    });

    hotCache.set('tab-A', makeHotEntry('tab-A', 'grp-A', 'proj-1::SystemA/band'));
    hotCache.set('tab-B', makeHotEntry('tab-B', 'grp-B', 'proj-1::SystemB/band'));

    const initialTabs: ElectronicTabsState = {
      ...openB.state,
      tabs: openB.state.tabs.map((t) => ({ ...t, status: 'ready' as const })),
      activeTabId: 'tab-A',
    };

    let currentPlotSettings: ElectronicPlotSettings = { ...DEFAULT_ELECTRONIC_PLOT_SETTINGS };
    const noop = () => {};
    const makeSetter = <T,>(onSet?: (val: T) => void) => (next: T | ((prev: T) => T)) => {
      if (typeof next !== 'function') {
        onSet?.(next);
      }
    };

    const runtimeCtx: ElectronicWorkspaceRuntimeContext = {
      refs: {
        tRef: { current: (k: string) => k },
        onInfoNoticeRef: { current: undefined },
        plotPrefsStorageRef: { current: storage },
        projectIndexRef: { current: null },
        readNodeFileTextRef: { current: async () => ({ ok: false, code: 'read-failed', message: 'noop' }) },
        readProjectFileTailTextRef: { current: async () => ({ ok: false, code: 'read-failed', message: 'noop' }) },
        openProjectFileStreamRef: { current: async () => ({ ok: false, code: 'read-failed', message: 'noop' }) },
        openProjectBinarySourceRef: { current: undefined },
        unfoldingWorkerFactoryRef: { current: undefined },
        forceUnfoldingFallbackRef: { current: false },
        isHandleMountedRef: { current: false },
        mountedHandleKindRef: { current: null },
        handlePermissionRef: { current: 'none' },
        electronicCacheOptionsRef: { current: undefined },
        electronicCacheGuardRef: { current: undefined },
        groupOverridesRef: { current: undefined },
        effectiveGroupsRef: { current: [] },
        plotSettingsRef: { current: currentPlotSettings },
        tabsStateRef: { current: initialTabs },
        hotCacheRef: { current: hotCache },
        pendingFolderSourcesRef: { current: new Map() },
        activeLoadedTabIdRef: { current: 'tab-A' },
        previousCommittedTabIdRef: { current: 'tab-A' },
        stashRef: { current: createEmptyStash() },
        loadedGroupIdRef: { current: 'grp-A' },
        activeProjectTargetRef: { current: null },
        committedSessionSnapshotRef: { current: null },
        abortControllerRef: { current: null },
        requestSeqRef: { current: 0 },
        unfoldingAbortControllerRef: { current: null },
        unfoldingSeqRef: { current: 0 },
        unfoldingWorkerClientRef: { current: null },
        committedUnfoldingSnapshotRef: { current: null },
        statusRef: { current: 'ready' },
        sourceModeRef: { current: 'project' },
        groupIdRef: { current: 'grp-A' },
        groupNameRef: { current: 'SystemA/band' },
        activeGroupRef: { current: null },
        activeBundleRef: { current: null },
        bandDataRef: { current: dummyBand },
        projectedBandRef: { current: null },
        dosDataRef: { current: null },
        unfoldedBandRef: { current: null },
        unfoldingStatusRef: { current: 'idle' },
        unfoldingErrorRef: { current: null },
        unfoldingConfigRef: { current: null },
        unfoldingDiagnosticsRef: { current: null },
        rawFermiInputsRef: { current: EMPTY_RAW_FERMI_INPUTS },
        structureFormulaRef: { current: null },
        channelsStateRef: { current: [] },
        colorOverridesRef: { current: EMPTY_ELECTRONIC_COLOR_OVERRIDES },
        resolveEffectiveElementColorRef: { current: () => '#2563EB' },
        lockedColorOverridesRef: { current: EMPTY_ELECTRONIC_COLOR_OVERRIDES },
        lockSnapshotPendingRef: { current: false },
        bandGapRef: { current: makeGapWithPairs(4) },
        loadedFilesRef: { current: [] },
        uncachedFilesRef: { current: [] },
        availableSpeciesRef: { current: [] },
        availableOrbitalsRef: { current: [] },
      },
      setters: {
        setTabsState: makeSetter<ElectronicTabsState>(),
        setStatus: noop,
        setSourceMode: noop,
        setGroupId: noop,
        setGroupName: noop,
        setStructureFormula: noop,
        setActiveGroup: noop,
        setActiveBundle: noop,
        setLoadedFromBinaryCache: noop,
        setNeedsHandleReconnect: noop,
        setLoadedFiles: noop,
        setUncachedFiles: noop,
        setProgress: noop,
        setErrorMessage: noop,
        setWarningMessages: noop,
        setBandData: noop,
        setProjectedBand: noop,
        setDosData: noop,
        setUnfoldedBand: noop,
        setUnfoldingStatus: noop,
        setUnfoldingError: noop,
        setUnfoldingConfig: noop,
        setUnfoldingDiagnostics: noop,
        setFermiMode: noop,
        setManualEFermi: noop,
        setRawFermiInputs: noop,
        setChannelsState: noop,
        setColorOverrides: noop,
        setPlotSettings: makeSetter<ElectronicPlotSettings>((s) => {
          currentPlotSettings = s;
        }),
        setPreviewContainerSizeState: noop,
      },
    };

    const groupLoader = createElectronicGroupLoaderController(runtimeCtx);
    const sessionActions = createElectronicSessionActionsController(runtimeCtx, groupLoader);

    // 1. On tab-A, select activeGapPairIndex = 2
    sessionActions.updatePlotSettings({ activeGapPairIndex: 2 });
    expect(currentPlotSettings.activeGapPairIndex).toBe(2);
    expect(
      runtimeCtx.refs.tabsStateRef.current.tabs.find((t) => t.id === 'tab-A')?.activeGapPairIndex,
    ).toBe(2);
    expect(readMemorizedGapPairIndex('proj-1::SystemA/band', storage)).toBe(2);

    // 2. Switch to tab-B -> restores 0, then cycle to 1
    await sessionActions.switchElectronicTab('tab-B');
    expect(currentPlotSettings.activeGapPairIndex).toBe(0);
    sessionActions.cycleGapMarkerPair();
    expect(currentPlotSettings.activeGapPairIndex).toBe(1);
    expect(readMemorizedGapPairIndex('proj-1::SystemB/band', storage)).toBe(1);

    // 3. Switch back to tab-A -> automatically restores memorized index 2
    await sessionActions.switchElectronicTab('tab-A');
    expect(currentPlotSettings.activeGapPairIndex).toBe(2);

    // 4. Reload same cacheKey into a freshly opened tab (activeGapPairIndex = 0) -> restores memorized 2
    const freshTabReload = openElectronicGroupTab(createEmptyElectronicTabsState(), {
      id: 'tab-A-reloaded',
      projectId: 'proj-1',
      groupId: 'grp-A',
      projectTarget: { kind: 'group', groupId: 'grp-A' },
      fullPath: 'SystemA/band',
      cacheKey: 'proj-1::SystemA/band',
    });
    expect(freshTabReload.ok).toBe(true);
    if (!freshTabReload.ok) return;
    runtimeCtx.refs.tabsStateRef.current = freshTabReload.state;
    groupLoader.hydrateHotCacheEntry(
      freshTabReload.tab,
      makeHotEntry('tab-A-reloaded', 'grp-A', 'proj-1::SystemA/band'),
    );
    expect(currentPlotSettings.activeGapPairIndex).toBe(2);

    // 5. Out-of-bounds update against 2-pair bandGap clamps back to 0 and syncs memory
    runtimeCtx.refs.bandGapRef.current = makeGapWithPairs(2);
    sessionActions.updatePlotSettings({ activeGapPairIndex: 5 });
    expect(currentPlotSettings.activeGapPairIndex).toBe(0);
    expect(readMemorizedGapPairIndex('proj-1::SystemA/band', storage)).toBe(0);

    // 6. resolvePlotSettingsForTabSwitch clamps restored index when totalGapPairs shrinks
    const clampedSwitch = resolvePlotSettingsForTabSwitch(currentPlotSettings, false, {
      activeGapPairIndex: 3,
      totalGapPairs: 2,
    });
    expect(clampedSwitch.activeGapPairIndex).toBe(0);

    // 7. setLockProjectionColors persists only the boolean toggle (never the color map), and resetPlotSettings clears both
    sessionActions.setLockProjectionColors(true, {
      species: { Pb: '#DC2626' },
      channels: { 'Pb:p': '#059669' },
    });
    expect(currentPlotSettings.lockProjectionColors).toBe(true);
    expect(runtimeCtx.refs.lockedColorOverridesRef.current).toEqual({
      species: { Pb: '#DC2626' },
      channels: { 'Pb:p': '#059669' },
    });
    expect(loadPersistedElectronicPlotPrefs(storage).lockProjectionColors).toBe(true);
    const persistedRaw = JSON.parse(
      storage.getItem(ELECTRONIC_PLOT_PREFS_STORAGE_KEY) ?? '{}',
    ) as Record<string, unknown>;
    expect(persistedRaw).not.toHaveProperty('lockedColorOverrides');

    sessionActions.resetPlotSettings();
    expect(currentPlotSettings.lockProjectionColors).toBe(false);
    expect(runtimeCtx.refs.lockedColorOverridesRef.current).toEqual(
      EMPTY_ELECTRONIC_COLOR_OVERRIDES,
    );
    expect(loadPersistedElectronicPlotPrefs(storage).lockProjectionColors).toBe(false);
  });
});
