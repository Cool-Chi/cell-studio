import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ELECTRONIC_PLOT_SETTINGS,
  DEFAULT_ELECTRONIC_TAB_FERMI_OVERRIDE,
  MAX_ELECTRONIC_HOT_CACHE,
  MAX_ELECTRONIC_TABS,
  STANDALONE_ELECTRONIC_CACHE_PROJECT_ID,
  addElectronicTabToGroup,
  closeElectronicTab,
  createElectronicHotCachePool,
  createElectronicTabGroup,
  createEmptyElectronicTabsState,
  findElectronicTabByProjectGroup,
  formatElectronicLeafTitle,
  openElectronicGroupTab,
  openStandaloneElectronicTab,
  recolorElectronicTabGroup,
  removeElectronicTabFromGroup,
  renameElectronicTabGroup,
  reorderElectronicTabs,
  resolvePlotSettingsForTabSwitch,
  resolveStandaloneDropAction,
  switchElectronicTab,
  toElectronicTabDisplayItems,
  toggleElectronicTabGroupCollapsed,
  ungroupElectronicTabGroup,
  updateElectronicTab,
  type ElectronicHotCacheEntry,
} from '../../src/hooks/useElectronicWorkspace';

import type { UnfoldedBandData } from '../../src/analysis/electronic/unfolding';
import {
  EMPTY_ELECTRONIC_COLOR_OVERRIDES,
  EMPTY_RAW_FERMI_INPUTS,
} from '../../src/hooks/electronic/electronicWorkspaceTypes';

function makeDummyHotEntry(
  tabId: string,
  projectId: string | null,
  sourcePaths: readonly string[],
  unfoldedBand: UnfoldedBandData | null = null,
): ElectronicHotCacheEntry {
  return {
    tabId,
    projectId,
    groupId: projectId ? `group-${tabId}` : null,
    cacheKey: `key-${tabId}`,
    sourcePaths,
    bandData: null,
    projectedBand: null,
    dosData: null,
    unfoldedBand,
    rawFermiInputs: EMPTY_RAW_FERMI_INPUTS,
    structureFormula: 'CsPbBr3',
    stash: {
      eigenvalText: null,
      eigenvalMeta: null,
      kpointsText: null,
      kpointsMeta: null,
      doscarText: null,
      doscarIsSibling: false,
      doscarMeta: null,
      outcarFermi: null,
      outcarIsSibling: false,
      outcarMeta: null,
      structure: null,
      structureMeta: null,
      procarFile: null,
      procarProjectSource: null,
      procarMeta: null,
      procarProjected: null,
      procarBandStructure: null,
      procarContextKey: null,
      wavecarFile: null,
      wavecarMeta: null,
    },
    channelsState: [],
    colorOverrides: EMPTY_ELECTRONIC_COLOR_OVERRIDES,
  };
}

describe('hooks/electronic/electronicTabs pure state machine', () => {
  it('starts empty and formats leaf titles from full paths cleanly', () => {
    const state = createEmptyElectronicTabsState();
    expect(state.tabs).toHaveLength(0);
    expect(state.activeTabId).toBeNull();
    expect(toElectronicTabDisplayItems(state)).toEqual([]);

    expect(formatElectronicLeafTitle('bulk/perovskite/CsPbBr3')).toBe('CsPbBr3');
    expect(formatElectronicLeafTitle('MatA/band/')).toBe('band');
    expect(formatElectronicLeafTitle('  ', 'Fallback')).toBe('Fallback');
  });

  it('deduplicates by (projectId, groupId) and enforces MAX_ELECTRONIC_TABS (16) without silent overwrite', () => {
    expect(MAX_ELECTRONIC_TABS).toBe(16);
    let state = createEmptyElectronicTabsState();

    for (let i = 1; i <= MAX_ELECTRONIC_TABS; i += 1) {
      const res = openElectronicGroupTab(state, {
        id: `etab-${i}`,
        projectId: 'proj-1',
        groupId: `grp-${i}`,
        projectTarget: { kind: 'group', groupId: `grp-${i}` },
        title: `Mat${i}`,
        fullPath: `dir/Mat${i}`,
        structureFormula: 'CsPbBr3',
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.outcome).toBe('created');
        state = res.state;
        expect(state.activeTabId).toBe(`etab-${i}`);
      }
    }
    expect(state.tabs).toHaveLength(16);

    // Re-opening existing (proj-1, grp-3) focuses existing tab instead of failing on limit
    const dedup = openElectronicGroupTab(state, {
      projectId: 'proj-1',
      groupId: 'grp-3',
      projectTarget: { kind: 'group', groupId: 'grp-3' },
      title: 'Mat3',
      fullPath: 'dir/Mat3',
    });
    expect(dedup.ok).toBe(true);
    if (dedup.ok) {
      expect(dedup.outcome).toBe('switched-existing');
      expect(dedup.tab.id).toBe('etab-3');
      expect(dedup.state.activeTabId).toBe('etab-3');
      expect(dedup.state.tabs).toHaveLength(16);
      state = dedup.state;
    }

    // 17th distinct group is rejected without silently overwriting existing tabs
    const overflow = openElectronicGroupTab(state, {
      projectId: 'proj-1',
      groupId: 'grp-17',
      projectTarget: { kind: 'group', groupId: 'grp-17' },
      title: 'Mat17',
      fullPath: 'dir/Mat17',
    });
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) {
      expect(overflow.reason).toBe('limit-reached');
    }
    expect(overflow.state).toBe(state);
    expect(overflow.state.tabs).toHaveLength(16);
    expect(findElectronicTabByProjectGroup(overflow.state, 'proj-1', 'grp-17')).toBeNull();

    // Standalone tab is also blocked when 16 tabs are already open
    const overflowStandalone = openStandaloneElectronicTab(state, {
      title: 'EIGENVAL',
      fullPath: 'EIGENVAL',
    });
    expect(overflowStandalone.ok).toBe(false);
    if (!overflowStandalone.ok) {
      expect(overflowStandalone.reason).toBe('limit-reached');
    }
  });

  it('allows project tabs and multiple standalone tabs to coexist independently and falls back cleanly on close', () => {
    let state = createEmptyElectronicTabsState();

    const p1 = openElectronicGroupTab(state, {
      id: 'tab-p1',
      projectId: 'proj-a',
      groupId: 'mat-1',
      projectTarget: { kind: 'group', groupId: 'mat-1' },
      title: 'mat-1',
      fullPath: 'series/mat-1',
    });
    if (!p1.ok) throw new Error('expected ok');
    state = p1.state;

    const s1 = openStandaloneElectronicTab(state, {
      id: 'tab-s1',
      title: 'EIGENVAL_1',
      fullPath: 'EIGENVAL_1',
    });
    if (!s1.ok) throw new Error('expected ok');
    state = s1.state;

    const s2 = openStandaloneElectronicTab(state, {
      id: 'tab-s2',
      title: 'DOSCAR_2',
      fullPath: 'DOSCAR_2',
    });
    if (!s2.ok) throw new Error('expected ok');
    state = s2.state;

    expect(state.tabs.map((t) => t.id)).toEqual(['tab-p1', 'tab-s1', 'tab-s2']);
    expect(state.activeTabId).toBe('tab-s2');

    // Update per-tab Fermi override on tab-s1 without affecting other tabs
    state = updateElectronicTab(state, 'tab-s1', {
      fermiOverride: { mode: 'manual', manualEFermi: 3.45 },
      status: 'ready',
    });
    expect(state.tabs.find((t) => t.id === 'tab-s1')?.fermiOverride).toEqual({
      mode: 'manual',
      manualEFermi: 3.45,
    });
    expect(state.tabs.find((t) => t.id === 'tab-p1')?.fermiOverride).toEqual(
      DEFAULT_ELECTRONIC_TAB_FERMI_OVERRIDE,
    );

    // Switch active tab
    state = switchElectronicTab(state, 'tab-s1');
    expect(state.activeTabId).toBe('tab-s1');

    // Close active middle tab -> smoothly falls back to adjacent tab
    const closeMiddle = closeElectronicTab(state, 'tab-s1');
    expect(closeMiddle.activeTabChanged).toBe(true);
    expect(closeMiddle.closedTab?.id).toBe('tab-s1');
    expect(closeMiddle.state.tabs.map((t) => t.id)).toEqual(['tab-p1', 'tab-s2']);
    expect(closeMiddle.state.activeTabId).toBe('tab-s2');

    // Close inactive tab -> active stays untouched
    const closeInactive = closeElectronicTab(closeMiddle.state, 'tab-p1');
    expect(closeInactive.activeTabChanged).toBe(false);
    expect(closeInactive.state.activeTabId).toBe('tab-s2');
    expect(closeInactive.state.tabs).toHaveLength(1);

    // Close final remaining electronic tab -> cleanly returns to empty state (0 tabs)
    const closeLast = closeElectronicTab(closeInactive.state, 'tab-s2');
    expect(closeLast.activeTabChanged).toBe(true);
    expect(closeLast.state.tabs).toHaveLength(0);
    expect(closeLast.state.activeTabId).toBeNull();
  });

  it('routes standalone drops cleanly according to Q1 and Q3 rules', () => {
    // 1. Q1 '+' button always forces a new standalone tab
    expect(
      resolveStandaloneDropAction(null, [{ name: 'KPOINTS' }], { forceNewTab: true }),
    ).toBe('create-new');

    // 2. Empty workspace creates a new tab
    expect(
      resolveStandaloneDropAction(null, [{ name: 'EIGENVAL' }]),
    ).toBe('create-new');

    const standaloneState = openStandaloneElectronicTab(createEmptyElectronicTabsState(), {
      id: 'solo',
      title: 'EIGENVAL',
      fullPath: 'EIGENVAL',
    });
    if (!standaloneState.ok) throw new Error('expected ok');

    // 3. Q3: Active standalone tab merges supplemental drops in-place
    expect(
      resolveStandaloneDropAction(standaloneState.tab, [{ name: 'DOSCAR' }]),
    ).toBe('merge-active');

    const projectCreated = openElectronicGroupTab(createEmptyElectronicTabsState(), {
      id: 'proj-tab',
      projectId: 'p1',
      groupId: 'g1',
      projectTarget: { kind: 'group', groupId: 'g1' },
      title: 'MatA',
      fullPath: 'MatA',
    });
    if (!projectCreated.ok) throw new Error('expected ok');
    const readyProjectTab = updateElectronicTab(projectCreated.state, 'proj-tab', {
      status: 'ready',
    }).tabs[0]!;

    // 4. Q3: Complete project tab receiving new primary electronic files opens a new standalone tab
    expect(
      resolveStandaloneDropAction(readyProjectTab, [{ name: 'EIGENVAL' }]),
    ).toBe('create-new');

    // 5. Q3: Complete project tab receiving only auxiliary files (KPOINTS/POSCAR/OUTCAR/WAVECAR) merges supplement
    expect(
      resolveStandaloneDropAction(readyProjectTab, [{ name: 'KPOINTS' }]),
    ).toBe('merge-active');
    expect(
      resolveStandaloneDropAction(readyProjectTab, [{ name: 'WAVECAR' }]),
    ).toBe('merge-active');
    expect(
      resolveStandaloneDropAction(null, [{ name: 'WAVECAR' }]),
    ).toBe('create-new');
  });

  it('initializes unfoldingConfig to null and immutably deep-clones unfoldingConfig updates', () => {
    const opened = openElectronicGroupTab(createEmptyElectronicTabsState(), {
      id: 'tab-uf',
      projectId: 'proj-1',
      groupId: 'grp-1',
      projectTarget: { kind: 'group', groupId: 'grp-1' },
      title: 'Mat1',
      fullPath: 'Mat1',
    });
    if (!opened.ok) throw new Error('expected ok');
    expect(opened.tab.unfoldingConfig).toBeNull();

    const matrix: [[number, number, number], [number, number, number], [number, number, number]] = [
      [2, 0, 0],
      [0, 2, 0],
      [0, 0, 2],
    ];
    const vertices = [
      { label: 'Γ', frac: [0, 0, 0] as [number, number, number] },
      { label: 'X', frac: [0.5, 0, 0] as [number, number, number] },
    ];
    const updated = updateElectronicTab(opened.state, 'tab-uf', {
      unfoldingConfig: {
        enabled: true,
        matrix,
        kpathSpec: { vertices, pointsPerSegment: 10 },
        wavecarPath: 'Mat1/band/WAVECAR',
        unfoldedCacheKey: 'uf-key-1',
      },
    });
    // Mutating caller inputs must not affect persisted tab snapshot
    matrix[0][0] = 9;
    vertices[0]!.frac[0] = 0.25;

    const stored = updated.tabs[0]?.unfoldingConfig;
    expect(stored).not.toBeNull();
    expect(stored?.enabled).toBe(true);
    expect(stored?.matrix[0][0]).toBe(2);
    expect(stored?.kpathSpec?.vertices[0]?.frac[0]).toBe(0);
    expect(stored?.wavecarPath).toBe('Mat1/band/WAVECAR');
    expect(stored?.unfoldedCacheKey).toBe('uf-key-1');
  });

  it('preserves global visual plot settings across tab switches while respecting lockEnergyWindow', () => {
    const customSettings = {
      ...DEFAULT_ELECTRONIC_PLOT_SETTINGS,
      lineWidth: 2.2,
      fontScale: 1.15,
      energyWindow: [-2, 3] as const,
      lockEnergyWindow: false,
    };

    const unlocked = resolvePlotSettingsForTabSwitch(customSettings, false);
    expect(unlocked.lineWidth).toBe(2.2);
    expect(unlocked.fontScale).toBe(1.15);
    expect(unlocked.energyWindow).toBeNull();

    const locked = resolvePlotSettingsForTabSwitch(
      {
        ...customSettings,
        lockEnergyWindow: true,
      },
      false,
    );
    expect(locked.energyWindow).toEqual([-2, 3]);
  });

  it('supports electronic tab reordering and UI tabGroups isolated from VASP project groupId deduplication', () => {
    let state = createEmptyElectronicTabsState();
    const o1 = openElectronicGroupTab(state, {
      id: 'e1',
      projectId: 'proj-1',
      groupId: 'vasp-mat-1',
      projectTarget: { kind: 'group', groupId: 'vasp-mat-1' },
      title: 'Mat1',
      fullPath: 'Mat1',
    });
    if (!o1.ok) throw new Error('expected ok');
    state = o1.state;

    const o2 = openElectronicGroupTab(state, {
      id: 'e2',
      projectId: 'proj-1',
      groupId: 'vasp-mat-2',
      projectTarget: { kind: 'group', groupId: 'vasp-mat-2' },
      title: 'Mat2',
      fullPath: 'Mat2',
    });
    if (!o2.ok) throw new Error('expected ok');
    state = o2.state;

    const o3 = openStandaloneElectronicTab(state, {
      id: 'e3',
      title: 'Standalone',
      fullPath: 'EIGENVAL',
    });
    if (!o3.ok) throw new Error('expected ok');
    state = o3.state;

    // Reorder standalone tab to the front
    state = reorderElectronicTabs(state, 'e3', 0);
    expect(state.tabs.map((t) => t.id)).toEqual(['e3', 'e1', 'e2']);

    // Create UI tab group on e1 and add e2 -> VASP groupId remains untouched!
    const created = createElectronicTabGroup(state, 'e1', { id: 'egrp-1', title: 'HSE06' });
    expect(created.group?.id).toBe('egrp-1');
    state = addElectronicTabToGroup(created.state, 'e2', 'egrp-1');
    expect(findElectronicTabByProjectGroup(state, 'proj-1', 'vasp-mat-1')?.id).toBe('e1');
    expect(findElectronicTabByProjectGroup(state, 'proj-1', 'vasp-mat-2')?.id).toBe('e2');
    expect(toElectronicTabDisplayItems(state).find((t) => t.id === 'e1')?.tabGroupId).toBe(
      'egrp-1',
    );

    // Collapse, rename, recolor, and verify refocusing e1 via project group auto-expands
    state = renameElectronicTabGroup(state, 'egrp-1', 'PBE+SOC');
    state = recolorElectronicTabGroup(state, 'egrp-1', 'group-2');
    state = toggleElectronicTabGroupCollapsed(state, 'egrp-1');
    expect(state.tabGroups[0]).toMatchObject({
      title: 'PBE+SOC',
      colorToken: 'group-2',
      collapsed: true,
    });

    const refocused = openElectronicGroupTab(state, {
      projectId: 'proj-1',
      groupId: 'vasp-mat-1',
      projectTarget: { kind: 'group', groupId: 'vasp-mat-1' },
      title: 'Mat1',
      fullPath: 'Mat1',
    });
    expect(refocused.ok).toBe(true);
    if (!refocused.ok) return;
    expect(refocused.state.tabGroups[0]?.collapsed).toBe(false);
    state = refocused.state;

    // Remove e1 and close e2 -> empty group pruned
    state = removeElectronicTabFromGroup(state, 'e1');
    state = closeElectronicTab(state, 'e2').state;
    expect(state.tabGroups).toHaveLength(0);

    // Ungroup clears tabGroupId while keeping tabs
    const created2 = createElectronicTabGroup(state, 'e1', { id: 'egrp-2', title: 'Temp' });
    state = ungroupElectronicTabGroup(created2.state, 'egrp-2');
    expect(state.tabGroups).toHaveLength(0);
    expect(state.tabs.find((t) => t.id === 'e1')?.tabGroupId).toBeUndefined();
  });
});

describe('hooks/electronic/electronicTabs 4-slot RAM LRU hot cache pool', () => {
  it('enforces MAX_ELECTRONIC_HOT_CACHE = 4 with MRU promotion on get() and LRU eviction on 5th set()', () => {
    expect(MAX_ELECTRONIC_HOT_CACHE).toBe(4);
    const pool = createElectronicHotCachePool(4);

    pool.set('t1', makeDummyHotEntry('t1', 'p1', ['a/PROCAR']));
    pool.set('t2', makeDummyHotEntry('t2', 'p1', ['b/PROCAR']));
    pool.set('t3', makeDummyHotEntry('t3', 'p1', ['c/PROCAR']));
    pool.set('t4', makeDummyHotEntry('t4', 'p1', ['d/PROCAR']));
    expect(pool.size()).toBe(4);
    expect(pool.keys()).toEqual(['t1', 't2', 't3', 't4']);

    // Touch t1 so t2 becomes the oldest LRU entry
    expect(pool.get('t1')?.tabId).toBe('t1');
    expect(pool.keys()).toEqual(['t2', 't3', 't4', 't1']);

    // Inserting t5 evicts t2 (not t1!)
    const evicted = pool.set('t5', makeDummyHotEntry('t5', 'p1', ['e/PROCAR']));
    expect(evicted.map((e) => e.tabId)).toEqual(['t2']);
    expect(pool.size()).toBe(4);
    expect(pool.has('t2')).toBe(false);
    expect(pool.has('t1')).toBe(true);
    expect(pool.keys()).toEqual(['t3', 't4', 't1', 't5']);
  });

  it('invalidates only matching project paths and evicts cleanly per project without touching other projects', () => {
    const pool = createElectronicHotCachePool(4);

    pool.set('p1-a', makeDummyHotEntry('p1-a', 'proj-1', ['matA/band/PROCAR', 'matA/dos/DOSCAR']));
    pool.set('p1-b', makeDummyHotEntry('p1-b', 'proj-1', ['matB/band/EIGENVAL']));
    pool.set('p2-a', makeDummyHotEntry('p2-a', 'proj-2', ['matA/band/PROCAR']));
    pool.set(
      'solo-1',
      makeDummyHotEntry('solo-1', STANDALONE_ELECTRONIC_CACHE_PROJECT_ID, ['EIGENVAL']),
    );

    // Path invalidation on proj-1 only drops p1-a (not p2-a with same relative path, not p1-b, not solo-1)
    const invalidated = pool.invalidateByPaths('proj-1', ['matA/band/PROCAR']);
    expect(invalidated).toEqual(['p1-a']);
    expect(pool.has('p1-a')).toBe(false);
    expect(pool.has('p1-b')).toBe(true);
    expect(pool.has('p2-a')).toBe(true);
    expect(pool.has('solo-1')).toBe(true);

    // Project eviction on proj-1 drops remaining proj-1 entries only
    const evicted = pool.evictByProject('proj-1');
    expect(evicted).toEqual(['p1-b']);
    expect(pool.has('p1-b')).toBe(false);
    expect(pool.has('p2-a')).toBe(true);
    expect(pool.has('solo-1')).toBe(true);
  });

  it('retains unfoldedBand payload on hot cache entries cleanly across set/get', () => {
    const pool = createElectronicHotCachePool(4);
    const dummyUnfolded: UnfoldedBandData = {
      spinMode: 1,
      isSpinorSoc: false,
      isGammaOnly: false,
      nPrimKpoints: 2,
      nSuperBands: 2,
      transformMatrix: [
        [2, 0, 0],
        [0, 2, 0],
        [0, 0, 2],
      ],
      kDistances: new Float64Array([0, 1]),
      kPointsPrimFrac: new Float64Array([0, 0, 0, 0.5, 0, 0]),
      energiesUp: new Float64Array([-0.5, 1.2, -0.3, 1.4]),
      weightsUp: new Float32Array([0.9, 0.85, 0.88, 0.92]),
      energiesDown: null,
      weightsDown: null,
      ticks: [
        { kDist: 0, label: 'Γ', isDiscontinuity: false },
        { kDist: 1, label: 'X', isDiscontinuity: false },
      ],
      segmentBreaks: [],
      primToSuperKIndex: new Int32Array([0, 1]),
      eFermiFromWavecar: 0.0,
      computedEnergyWindowRel: [-6, 6],
    };

    pool.set('t-uf', makeDummyHotEntry('t-uf', 'proj-1', ['matA/band/WAVECAR'], dummyUnfolded));
    const fetched = pool.get('t-uf');
    expect(fetched?.unfoldedBand).toBe(dummyUnfolded);
    expect(fetched?.unfoldedBand?.nPrimKpoints).toBe(2);
  });
});
