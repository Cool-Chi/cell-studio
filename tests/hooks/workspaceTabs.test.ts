import { describe, expect, it } from 'vitest';
import { substituteAtoms } from '../../src/core';
import { applyEdit, createEditorState } from '../../src/editor';
import type { CameraSnapshotState } from '../../src/io';
import {
  DEFAULT_VIEWER_SETTINGS,
  loadSampleStructure,
  resolveElementColor,
} from '../../src/viewer';
import {
  MAX_WORKSPACE_TABS,
  addWorkspaceTab,
  addWorkspaceTabToGroup,
  applyCameraStateToAllTabs,
  closeWorkspaceTab,
  countDirtyWorkspaceTabs,
  createDefaultWorkspaceTab,
  createInitialWorkspaceTabsState,
  createWorkspaceTab,
  createWorkspaceTabGroup,
  duplicateWorkspaceTab,
  getActiveWorkspaceTab,
  hasAnyDirtyTab,
  openPinnedTab,
  recolorWorkspaceTabGroup,
  removeWorkspaceTabFromGroup,
  renameWorkspaceTabGroup,
  reorderWorkspaceTabs,
  switchWorkspaceTab,
  syncWorkspaceColorPalette,
  syncWorkspaceTheme,
  toggleWorkspaceTabGroupCollapsed,
  ungroupWorkspaceTabGroup,
  updateTabSnapshot,
} from '../../src/hooks/workspaceTabs';

const SAMPLE_CAMERA_A: CameraSnapshotState = {
  position: [12, 8, 15],
  target: [2.5, 2.5, 2.5],
  up: [0, 1, 0],
  projection: 'orthographic',
  orthoHalfHeight: 7.5,
  fov: 38,
};

const SAMPLE_CAMERA_B: CameraSnapshotState = {
  position: [-5, 14, 9],
  target: [1, 1, 1],
  up: [0, 0, 1],
  projection: 'perspective',
  orthoHalfHeight: 5.0,
  fov: 45,
};

describe('workspaceTabs pure state machine', () => {
  it('initializes with a single clean default sample tab', () => {
    const state = createInitialWorkspaceTabsState();
    expect(state.tabs).toHaveLength(1);
    const active = getActiveWorkspaceTab(state);
    expect(active.id).toBe(state.activeTabId);
    expect(active.activeSampleId).toBe('cspbbr3');
    expect(active.editor.isDirty).toBe(false);
    expect(active.cameraState).toBeNull();
    expect(hasAnyDirtyTab(state)).toBe(false);
  });

  it('adds tabs up to MAX_WORKSPACE_TABS and blocks beyond the limit', () => {
    expect(MAX_WORKSPACE_TABS).toBe(16);
    let state = createInitialWorkspaceTabsState();
    for (let i = 2; i <= MAX_WORKSPACE_TABS; i += 1) {
      const result = addWorkspaceTab(state, {
        sourceLabel: `POSCAR_${i}`,
        editor: createEditorState(loadSampleStructure('mg-hcp')),
      });
      expect(result.ok).toBe(true);
      if (result.ok) {
        state = result.state;
        expect(state.activeTabId).toBe(result.tab.id);
      }
    }
    expect(state.tabs).toHaveLength(MAX_WORKSPACE_TABS);

    const overflow = addWorkspaceTab(state, {
      sourceLabel: 'POSCAR_overflow',
      editor: createEditorState(loadSampleStructure('catio3-triclinic')),
    });
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) {
      expect(overflow.reason).toBe('limit-reached');
    }
    expect(overflow.state).toBe(state);
    expect(overflow.state.tabs).toHaveLength(MAX_WORKSPACE_TABS);
  });

  it('switches tabs while snapshotting leaving tab camera state and settings immutably', () => {
    const tabA = createDefaultWorkspaceTab({ id: 'tab-a' });
    let state = createInitialWorkspaceTabsState(tabA);

    const added = addWorkspaceTab(
      state,
      createWorkspaceTab({
        id: 'tab-b',
        sourceLabel: 'Mg HCP',
        activeSampleId: 'mg-hcp',
        editor: createEditorState(loadSampleStructure('mg-hcp')),
        cameraState: SAMPLE_CAMERA_B,
      }),
      {
        leavingSnapshot: {
          cameraState: SAMPLE_CAMERA_A,
          interactionMode: 'measure',
          measurementKeys: ['0:0,0,0', '1:0,0,0'],
        },
      },
    );
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    state = added.state;

    expect(state.activeTabId).toBe('tab-b');
    const savedTabA = state.tabs.find((t) => t.id === 'tab-a')!;
    expect(savedTabA.cameraState).toEqual(SAMPLE_CAMERA_A);
    expect(savedTabA.interactionMode).toBe('measure');
    expect(savedTabA.measurementKeys).toEqual(['0:0,0,0', '1:0,0,0']);

    const switchedBack = switchWorkspaceTab(state, 'tab-a', {
      cameraState: { ...SAMPLE_CAMERA_B, fov: 50 },
    });
    expect(switchedBack.activeTabId).toBe('tab-a');
    expect(switchedBack.tabs.find((t) => t.id === 'tab-b')?.cameraState?.fov).toBe(50);
    expect(getActiveWorkspaceTab(switchedBack).cameraState).toEqual(SAMPLE_CAMERA_A);
  });

  it('duplicates a tab with deep-cloned structure, clean history (Q2), settings, vectorField, and cameraState', () => {
    const tabA = createDefaultWorkspaceTab({ id: 'tab-a' });
    const editedEditor = applyEdit(tabA.editor, 'Dope Sn', (s) =>
      substituteAtoms(s, [1], 'Sn'),
    );
    expect(editedEditor.isDirty).toBe(true);
    expect(editedEditor.past).toHaveLength(1);

    const atomId = editedEditor.current.atoms[0]!.id;
    let state = createInitialWorkspaceTabsState(tabA);
    state = updateTabSnapshot(state, 'tab-a', {
      editor: editedEditor,
      settings: {
        ...DEFAULT_VIEWER_SETTINGS,
        showPolyhedra: true,
        customCutoffs: { 'Br-Sn': 3.2 },
      },
      vectorField: {
        label: 'MAGMOM',
        unit: 'μB',
        vectorsByAtomId: { [atomId]: [0, 0, 5] },
      },
      cameraState: SAMPLE_CAMERA_A,
      interactionMode: 'inspect',
    });

    const dup = duplicateWorkspaceTab(state, 'tab-a');
    expect(dup.ok).toBe(true);
    if (!dup.ok) return;

    expect(dup.state.tabs).toHaveLength(2);
    expect(dup.state.activeTabId).toBe(dup.tab.id);
    expect(dup.tab.sourceLabel).toBe('CsPbBr3 (Cubic Perovskite) (2)');
    expect(dup.tab.activeSampleId).toBeNull();

    // Q2: fresh clean baseline from current structure
    expect(dup.tab.editor.isDirty).toBe(false);
    expect(dup.tab.editor.past).toHaveLength(0);
    expect(dup.tab.editor.future).toHaveLength(0);
    expect(dup.tab.editor.current).toBe(dup.tab.editor.baseState);
    expect(dup.tab.editor.current.atoms[1]?.element).toBe('Sn');

    // Deep-clone isolation from original tab
    const originalTab = dup.state.tabs[0]!;
    expect(dup.tab.editor.current).not.toBe(originalTab.editor.current);
    expect(dup.tab.settings).not.toBe(originalTab.settings);
    expect(dup.tab.settings.customCutoffs).toEqual({ 'Br-Sn': 3.2 });
    expect(dup.tab.settings.customCutoffs).not.toBe(originalTab.settings.customCutoffs);
    expect(dup.tab.vectorField).toEqual(originalTab.vectorField);
    expect(dup.tab.vectorField).not.toBe(originalTab.vectorField);
    expect(dup.tab.cameraState).toEqual(SAMPLE_CAMERA_A);
    expect(dup.tab.cameraState).not.toBe(originalTab.cameraState);
  });

  it('closes inactive, active, and last remaining tabs safely without emptying the workspace', () => {
    const tab1 = createDefaultWorkspaceTab({ id: 'tab-1', theme: 'light' });
    let state = createInitialWorkspaceTabsState(tab1);
    const add2 = addWorkspaceTab(state, {
      id: 'tab-2',
      sourceLabel: 'Mg',
      editor: createEditorState(loadSampleStructure('mg-hcp')),
      theme: 'light',
    });
    if (!add2.ok) throw new Error('expected ok');
    state = add2.state;
    const add3 = addWorkspaceTab(state, {
      id: 'tab-3',
      sourceLabel: 'CaTiO3',
      editor: createEditorState(loadSampleStructure('catio3-triclinic')),
      theme: 'light',
    });
    if (!add3.ok) throw new Error('expected ok');
    state = add3.state;
    expect(state.activeTabId).toBe('tab-3');

    // Closing an inactive tab keeps active tab untouched
    const closeInactive = closeWorkspaceTab(state, 'tab-1');
    expect(closeInactive.activeTabChanged).toBe(false);
    expect(closeInactive.rebuiltDefault).toBe(false);
    expect(closeInactive.state.activeTabId).toBe('tab-3');
    expect(closeInactive.state.tabs.map((t) => t.id)).toEqual(['tab-2', 'tab-3']);

    // Closing the active tab switches to neighbor
    const closeActive = closeWorkspaceTab(closeInactive.state, 'tab-3');
    expect(closeActive.activeTabChanged).toBe(true);
    expect(closeActive.rebuiltDefault).toBe(false);
    expect(closeActive.state.activeTabId).toBe('tab-2');
    expect(closeActive.state.tabs.map((t) => t.id)).toEqual(['tab-2']);

    // Closing the last remaining tab rebuilds a fresh default sample tab with preserved theme
    const closeLast = closeWorkspaceTab(closeActive.state, 'tab-2');
    expect(closeLast.activeTabChanged).toBe(true);
    expect(closeLast.rebuiltDefault).toBe(true);
    expect(closeLast.state.tabs).toHaveLength(1);
    const rebuilt = getActiveWorkspaceTab(closeLast.state);
    expect(rebuilt.id).not.toBe('tab-2');
    expect(rebuilt.activeSampleId).toBe('cspbbr3');
    expect(rebuilt.settings.theme).toBe('light');
    expect(rebuilt.editor.isDirty).toBe(false);
  });

  it('tracks dirty status across all tabs and synchronizes global theme', () => {
    const tab1 = createDefaultWorkspaceTab({ id: 'tab-1', theme: 'dark' });
    let state = createInitialWorkspaceTabsState(tab1);
    const add2 = addWorkspaceTab(state, {
      id: 'tab-2',
      sourceLabel: 'Mg',
      editor: createEditorState(loadSampleStructure('mg-hcp')),
      theme: 'dark',
    });
    if (!add2.ok) throw new Error('expected ok');
    state = add2.state;

    expect(hasAnyDirtyTab(state)).toBe(false);
    expect(hasAnyDirtyTab(state, true)).toBe(true);
    expect(countDirtyWorkspaceTabs(state)).toBe(0);
    expect(countDirtyWorkspaceTabs(state, true)).toBe(1);

    // Dirty inactive tab is detected even when active tab is clean
    const dirtyEditor = applyEdit(tab1.editor, 'Sub', (s) => substituteAtoms(s, [0], 'Rb'));
    state = updateTabSnapshot(state, 'tab-1', { editor: dirtyEditor });
    expect(hasAnyDirtyTab(state, false)).toBe(true);
    expect(countDirtyWorkspaceTabs(state, false)).toBe(1);
    expect(countDirtyWorkspaceTabs(state, true)).toBe(2);

    // Theme sync updates every tab immutably
    const lightState = syncWorkspaceTheme(state, 'light');
    expect(lightState.tabs.every((t) => t.settings.theme === 'light')).toBe(true);
    expect(syncWorkspaceTheme(lightState, 'light')).toBe(lightState);
  });

  it('preserves and deep-clones M9.5 colorPalette, elementColorOverrides, shadingStyle, outline, depthCueing, and polyhedral style across tabs', () => {
    const tabA = createDefaultWorkspaceTab({ id: 'tab-a' });
    let state = createInitialWorkspaceTabsState(tabA);

    state = updateTabSnapshot(state, 'tab-a', {
      settings: {
        ...DEFAULT_VIEWER_SETTINGS,
        style: 'polyhedral',
        colorPalette: 'muted',
        elementColorOverrides: { Br: '#AA2233', Cs: '#118877' },
        shadingStyle: 'glossy',
        silhouetteOutline: true,
        depthCueing: true,
      },
    });

    const added = addWorkspaceTab(
      state,
      createWorkspaceTab({
        id: 'tab-b',
        sourceLabel: 'Mg HCP',
        editor: createEditorState(loadSampleStructure('mg-hcp')),
        settings: {
          ...DEFAULT_VIEWER_SETTINGS,
          colorPalette: 'vesta',
          elementColorOverrides: { Mg: '#FF9900' },
          shadingStyle: 'matte',
          silhouetteOutline: false,
          depthCueing: false,
        },
      }),
    );
    expect(added.ok).toBe(true);
    if (!added.ok) return;

    const switchedToA = switchWorkspaceTab(added.state, 'tab-a');
    const activeA = getActiveWorkspaceTab(switchedToA);
    expect(activeA.settings.style).toBe('polyhedral');
    expect(activeA.settings.colorPalette).toBe('muted');
    expect(activeA.settings.elementColorOverrides).toEqual({ Br: '#AA2233', Cs: '#118877' });
    expect(activeA.settings.shadingStyle).toBe('glossy');
    expect(activeA.settings.silhouetteOutline).toBe(true);
    expect(activeA.settings.depthCueing).toBe(true);

    // Duplicating tab-a deep-clones elementColorOverrides independently
    const dup = duplicateWorkspaceTab(switchedToA, 'tab-a');
    expect(dup.ok).toBe(true);
    if (!dup.ok) return;
    expect(dup.tab.settings.style).toBe('polyhedral');
    expect(dup.tab.settings.colorPalette).toBe('muted');
    expect(dup.tab.settings.elementColorOverrides).toEqual({ Br: '#AA2233', Cs: '#118877' });
    expect(dup.tab.settings.elementColorOverrides).not.toBe(
      activeA.settings.elementColorOverrides,
    );
    expect(dup.tab.settings.shadingStyle).toBe('glossy');
    expect(dup.tab.settings.silhouetteOutline).toBe(true);
    expect(dup.tab.settings.depthCueing).toBe(true);

    // Tab B retains its own isolated palette and overrides
    const tabB = dup.state.tabs.find((t) => t.id === 'tab-b')!;
    expect(tabB.settings.colorPalette).toBe('vesta');
    expect(tabB.settings.elementColorOverrides).toEqual({ Mg: '#FF9900' });
    expect(tabB.settings.shadingStyle).toBe('matte');
  });
});

describe('workspaceTabs single-click permanent pinned tabs (M10.8.2)', () => {
  it('replaces the untouched startup default sample tab in place on first project click (Q2)', () => {
    const initial = createInitialWorkspaceTabsState(
      createDefaultWorkspaceTab({ id: 'tab-default' }),
    );
    const result = openPinnedTab(initial, {
      sourceLabel: 'Vanilla/relax/CONTCAR',
      editor: createEditorState(loadSampleStructure('mg-hcp')),
      projectNodeId: 'Vanilla/relax',
      projectFilePath: 'Vanilla/relax/CONTCAR',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.outcome).toBe('replaced-default');
    expect(result.state.tabs).toHaveLength(1);
    expect(result.tab.id).toBe('tab-default');
    expect(result.tab.projectNodeId).toBe('Vanilla/relax');
    expect(result.tab.projectFilePath).toBe('Vanilla/relax/CONTCAR');
    expect(result.tab.activeSampleId).toBeNull();
  });

  it('opens a new permanent pinned tab on subsequent project clicks without overwriting earlier tabs', () => {
    const initial = createInitialWorkspaceTabsState(
      createDefaultWorkspaceTab({ id: 'tab-default' }),
    );
    const first = openPinnedTab(initial, {
      sourceLabel: 'Vanilla/relax/CONTCAR',
      editor: createEditorState(loadSampleStructure('mg-hcp')),
      projectNodeId: 'Vanilla/relax',
      projectFilePath: 'Vanilla/relax/CONTCAR',
    });
    if (!first.ok) throw new Error('expected ok');

    // User adjusts display settings and camera while inspecting the first tab
    const customized = updateTabSnapshot(first.state, first.tab.id, {
      settings: {
        ...first.tab.settings,
        colorPalette: 'vesta',
        shadingStyle: 'glossy',
        showPolyhedra: true,
        elementColorOverrides: { Mg: '#2288CC' },
      },
      cameraState: SAMPLE_CAMERA_A,
      activeAxisPreset: '+c',
      measurementKeys: ['0:0,0,0', '1:0,0,0'],
    });

    // Single-clicking a second calculation node opens a new permanent tab beside the first
    const second = openPinnedTab(customized, {
      id: 'tab-second',
      sourceLabel: 'Sn_doped/relax/CONTCAR',
      editor: createEditorState(loadSampleStructure('catio3-triclinic')),
      projectNodeId: 'Sn_doped/relax',
      projectFilePath: 'Sn_doped/relax/CONTCAR',
    });

    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.outcome).toBe('created-pinned');
    expect(second.state.tabs).toHaveLength(2);
    expect(second.state.activeTabId).toBe('tab-second');
    expect(second.tab.projectNodeId).toBe('Sn_doped/relax');
    expect(second.tab.projectFilePath).toBe('Sn_doped/relax/CONTCAR');

    // First tab remains completely intact with its custom settings and camera
    const firstRetained = second.state.tabs[0]!;
    expect(firstRetained.id).toBe('tab-default');
    expect(firstRetained.projectNodeId).toBe('Vanilla/relax');
    expect(firstRetained.settings.colorPalette).toBe('vesta');
    expect(firstRetained.settings.shadingStyle).toBe('glossy');
    expect(firstRetained.cameraState).toEqual(SAMPLE_CAMERA_A);
  });

  it('preserves a dirty startup default sample tab by opening a new pinned tab alongside it', () => {
    const initial = createInitialWorkspaceTabsState(
      createDefaultWorkspaceTab({ id: 'tab-default' }),
    );
    const editedDefault = applyEdit(initial.tabs[0]!.editor, 'Dope Sn', (s) =>
      substituteAtoms(s, [1], 'Sn'),
    );
    const dirtyState = updateTabSnapshot(initial, 'tab-default', {
      editor: editedDefault,
    });

    const opened = openPinnedTab(dirtyState, {
      id: 'tab-project',
      sourceLabel: 'Vanilla/CONTCAR',
      editor: createEditorState(loadSampleStructure('mg-hcp')),
      projectNodeId: 'Vanilla',
      projectFilePath: 'Vanilla/CONTCAR',
    });

    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.outcome).toBe('created-pinned');
    expect(opened.state.tabs).toHaveLength(2);
    expect(opened.state.tabs[0]?.editor.isDirty).toBe(true);
    expect(opened.state.activeTabId).toBe('tab-project');
  });

  it('deduplicates by switching to an already-open tab matching (projectNodeId, projectFilePath)', () => {
    const initial = createInitialWorkspaceTabsState(
      createDefaultWorkspaceTab({ id: 'tab-1' }),
    );
    const pinnedA = openPinnedTab(initial, {
      sourceLabel: 'A/CONTCAR',
      editor: createEditorState(loadSampleStructure('mg-hcp')),
      projectNodeId: 'A',
      projectFilePath: 'A/CONTCAR',
    });
    if (!pinnedA.ok) throw new Error('expected ok');
    expect(pinnedA.outcome).toBe('replaced-default');

    const pinnedB = openPinnedTab(pinnedA.state, {
      id: 'tab-b',
      sourceLabel: 'B/CONTCAR',
      editor: createEditorState(loadSampleStructure('catio3-triclinic')),
      projectNodeId: 'B',
      projectFilePath: 'B/CONTCAR',
    });
    if (!pinnedB.ok) throw new Error('expected ok');
    expect(pinnedB.state.activeTabId).toBe('tab-b');

    // Single-clicking A/CONTCAR activates existing tab A without duplicating
    const switchedToA = openPinnedTab(pinnedB.state, {
      sourceLabel: 'A/CONTCAR',
      editor: createEditorState(loadSampleStructure('mg-hcp')),
      projectNodeId: 'A',
      projectFilePath: 'A/CONTCAR',
    });
    expect(switchedToA.ok).toBe(true);
    if (!switchedToA.ok) return;
    expect(switchedToA.outcome).toBe('switched-existing');
    expect(switchedToA.state.tabs).toHaveLength(2);
    expect(switchedToA.state.activeTabId).toBe('tab-1');

    // Opening a different structure file in node A creates a distinct permanent tab
    const openedPoscarA = openPinnedTab(switchedToA.state, {
      id: 'tab-a-poscar',
      sourceLabel: 'A/POSCAR',
      editor: createEditorState(loadSampleStructure('mg-hcp')),
      projectNodeId: 'A',
      projectFilePath: 'A/POSCAR',
    });
    expect(openedPoscarA.ok).toBe(true);
    if (!openedPoscarA.ok) return;
    expect(openedPoscarA.outcome).toBe('created-pinned');
    expect(openedPoscarA.state.tabs).toHaveLength(3);
    expect(openedPoscarA.state.activeTabId).toBe('tab-a-poscar');
  });

  it('refuses to overwrite tabs when all MAX_WORKSPACE_TABS (16) tabs are open', () => {
    let state = createInitialWorkspaceTabsState(
      createDefaultWorkspaceTab({ id: 'tab-1' }),
    );
    for (let i = 2; i <= MAX_WORKSPACE_TABS; i += 1) {
      const added = addWorkspaceTab(state, {
        id: `tab-${i}`,
        sourceLabel: `Pinned_${i}`,
        editor: createEditorState(loadSampleStructure('mg-hcp')),
      });
      if (!added.ok) throw new Error('expected ok');
      state = added.state;
    }
    expect(state.tabs).toHaveLength(MAX_WORKSPACE_TABS);

    const pinnedOverflow = openPinnedTab(state, {
      sourceLabel: 'Overflow/CONTCAR',
      editor: createEditorState(loadSampleStructure('catio3-triclinic')),
      projectNodeId: 'Overflow',
      projectFilePath: 'Overflow/CONTCAR',
    });
    expect(pinnedOverflow.ok).toBe(false);
    if (!pinnedOverflow.ok) {
      expect(pinnedOverflow.reason).toBe('limit-reached');
    }
    expect(pinnedOverflow.state).toBe(state);
  });

  it('auto-populates bondSpecs per tab and deep-clones them independently on duplicate', () => {
    const initial = createInitialWorkspaceTabsState(
      createDefaultWorkspaceTab({ id: 'tab-default' }),
    );
    const defaultTab = getActiveWorkspaceTab(initial);
    expect(defaultTab.settings.bondSpecs?.some((s) => s.id === 'Br-Pb' && s.enabled)).toBe(true);
    expect(defaultTab.settings.bondRulesMode).toBe('auto');

    // Open a project tab for CsPbBr3 and customize its bondSpecs to custom mode
    const opened1 = openPinnedTab(initial, {
      sourceLabel: 'CsPbBr3/CONTCAR',
      editor: createEditorState(loadSampleStructure('cspbbr3')),
      projectNodeId: 'CsPbBr3',
      projectFilePath: 'CsPbBr3/CONTCAR',
    });
    if (!opened1.ok) throw new Error('expected ok');

    const customized = updateTabSnapshot(opened1.state, opened1.tab.id, {
      settings: {
        ...opened1.tab.settings,
        colorPalette: 'vesta',
        bondRulesMode: 'custom',
        bondSpecs: [
          {
            id: 'Br-Cs',
            elementA: 'Cs',
            elementB: 'Br',
            minLength: 0.4,
            maxLength: 4.5,
            enabled: true,
            style: 'dashed',
          },
        ],
      },
    });

    // Duplicating a tab deep-clones bondSpecs independently
    const dup = duplicateWorkspaceTab(customized, opened1.tab.id);
    if (!dup.ok) throw new Error('expected ok');
    expect(dup.tab.settings.bondSpecs).toEqual(
      customized.tabs[0]!.settings.bondSpecs,
    );
    expect(dup.tab.settings.bondSpecs).not.toBe(
      customized.tabs[0]!.settings.bondSpecs,
    );
    expect(dup.tab.settings.bondSpecs![0]).not.toBe(
      customized.tabs[0]!.settings.bondSpecs![0],
    );

    // Opening another structure computes fresh auto bondSpecs without mutating tab 1
    const opened2 = openPinnedTab(customized, {
      sourceLabel: 'CaTiO3/CONTCAR',
      editor: createEditorState(loadSampleStructure('catio3-triclinic')),
      projectNodeId: 'CaTiO3',
      projectFilePath: 'CaTiO3/CONTCAR',
    });
    if (!opened2.ok) throw new Error('expected ok');
    expect(opened2.outcome).toBe('created-pinned');
    expect(opened2.tab.settings.bondRulesMode).toBe('auto');
    expect(opened2.tab.settings.bondSpecs?.some((s) => s.id === 'O-Ti' && s.enabled)).toBe(true);
    expect(opened2.state.tabs[0]?.settings.bondRulesMode).toBe('custom');
  });
});

describe('workspaceTabs M10.8.3 global base palette sync and transient polyhedra flags', () => {
  it('syncs global base palette only to tabs without manual per-tab palette overrides (Q3)', () => {
    const tabA = createDefaultWorkspaceTab({ id: 'tab-a', colorPalette: 'cpk' });
    let state = createInitialWorkspaceTabsState(tabA);

    const addedB = addWorkspaceTab(state, {
      id: 'tab-b',
      sourceLabel: 'Mg HCP',
      editor: createEditorState(loadSampleStructure('mg-hcp')),
      colorPalette: 'cpk',
    });
    if (!addedB.ok) throw new Error('expected ok');
    state = addedB.state;

    const addedC = addWorkspaceTab(state, {
      id: 'tab-c',
      sourceLabel: 'CaTiO3',
      editor: createEditorState(loadSampleStructure('catio3-triclinic')),
      colorPalette: 'muted',
      hasCustomColorPalette: true,
    });
    if (!addedC.ok) throw new Error('expected ok');
    state = addedC.state;

    // Tab A also has an explicit per-tab element color override for Br (ADR-023: Palette < Global < Per-Tab)
    state = updateTabSnapshot(state, 'tab-a', {
      settings: {
        ...state.tabs[0]!.settings,
        elementColorOverrides: { Br: '#123456' },
      },
    });

    // Global palette switch to 'vesta' initiated from tab-b updates tab-a & tab-b, leaving custom tab-c untouched
    const synced = syncWorkspaceColorPalette(state, 'vesta', {
      clearCustomOnTabId: 'tab-b',
    });

    const nextA = synced.tabs.find((t) => t.id === 'tab-a')!;
    const nextB = synced.tabs.find((t) => t.id === 'tab-b')!;
    const nextC = synced.tabs.find((t) => t.id === 'tab-c')!;

    expect(nextA.settings.colorPalette).toBe('vesta');
    expect(nextA.settings.elementColorOverrides).toEqual({ Br: '#123456' });
    expect(nextB.settings.colorPalette).toBe('vesta');
    expect(nextB.hasCustomColorPalette).toBe(false);
    expect(nextC.settings.colorPalette).toBe('muted');
    expect(nextC.hasCustomColorPalette).toBe(true);

    // Verify ADR-023 3-tier resolution on tab-a: Per-Tab Br wins, Global Pb wins, Palette Cs updates to VESTA
    const globalOverrides = { Pb: '#ABCDEF' };
    expect(
      resolveElementColor('Br', nextA.settings.colorPalette, globalOverrides, nextA.settings.elementColorOverrides),
    ).toBe('#123456');
    expect(
      resolveElementColor('Pb', nextA.settings.colorPalette, globalOverrides, nextA.settings.elementColorOverrides),
    ).toBe('#ABCDEF');
    expect(
      resolveElementColor('Cs', nextA.settings.colorPalette, globalOverrides, nextA.settings.elementColorOverrides),
    ).toBe(resolveElementColor('Cs', 'vesta'));

    // Switching globally from the previously custom tab-c clears its custom flag and syncs it back
    const resyncedFromC = syncWorkspaceColorPalette(synced, 'cpk', {
      clearCustomOnTabId: 'tab-c',
    });
    expect(resyncedFromC.tabs.every((t) => t.settings.colorPalette === 'cpk')).toBe(true);
    expect(resyncedFromC.tabs.find((t) => t.id === 'tab-c')?.hasCustomColorPalette).toBe(false);
  });

  it('inherits global colorPalette on new project tabs and rebuilt default tabs, and preserves polyhedraAutoEnabled across switches', () => {
    const initial = createInitialWorkspaceTabsState(
      createDefaultWorkspaceTab({ id: 'tab-1', colorPalette: 'vesta' }),
    );
    expect(getActiveWorkspaceTab(initial).settings.colorPalette).toBe('vesta');

    const withAutoPoly = updateTabSnapshot(initial, 'tab-1', {
      settings: {
        ...getActiveWorkspaceTab(initial).settings,
        style: 'polyhedral',
        showPolyhedra: true,
      },
      polyhedraAutoEnabled: true,
    });

    const opened = openPinnedTab(withAutoPoly, {
      id: 'tab-2',
      sourceLabel: 'Sn/CONTCAR',
      editor: createEditorState(loadSampleStructure('mg-hcp')),
      projectNodeId: 'Sn',
      projectFilePath: 'Sn/CONTCAR',
      colorPalette: 'muted',
    });
    if (!opened.ok) throw new Error('expected ok');
    expect(opened.tab.settings.colorPalette).toBe('muted');
    expect(opened.tab.polyhedraAutoEnabled).toBe(false);

    // Closing the last remaining tab inherits fallbackColorPalette
    const single = createInitialWorkspaceTabsState(
      createDefaultWorkspaceTab({ id: 'only', colorPalette: 'vesta' }),
    );
    const closed = closeWorkspaceTab(single, 'only', { fallbackColorPalette: 'muted' });
    expect(closed.rebuiltDefault).toBe(true);
    expect(getActiveWorkspaceTab(closed.state).settings.colorPalette).toBe('muted');
  });
});

describe('workspaceTabs reorder and tabGroups CRUD', () => {
  it('reorders tabs, creates/edits/collapses/ungroups groups, preserves active canvas on collapse, and auto-prunes empty groups', () => {
    let state = createInitialWorkspaceTabsState(
      createWorkspaceTab({
        id: 'tab-1',
        sourceLabel: 'Base/POSCAR',
        editor: createEditorState(loadSampleStructure('cspbbr3')),
        projectNodeId: 'base',
        projectFilePath: 'Base/POSCAR',
      }),
    );
    const t2 = openPinnedTab(state, {
      id: 'tab-2',
      sourceLabel: 'Si/POSCAR',
      editor: createEditorState(loadSampleStructure('si-diamond')),
      projectNodeId: 'si',
      projectFilePath: 'Si/POSCAR',
    });
    if (!t2.ok) throw new Error('expected ok');
    state = t2.state;

    const t3 = openPinnedTab(state, {
      id: 'tab-3',
      sourceLabel: 'Mg/CONTCAR',
      editor: createEditorState(loadSampleStructure('mg-hcp')),
      projectNodeId: 'mg',
      projectFilePath: 'Mg/CONTCAR',
    });
    if (!t3.ok) throw new Error('expected ok');
    state = t3.state;

    // Basic reorder without groups
    state = reorderWorkspaceTabs(state, 'tab-3', 0);
    expect(state.tabs.map((t) => t.id)).toEqual(['tab-3', 'tab-1', 'tab-2']);

    // Create group on tab-3
    const created = createWorkspaceTabGroup(state, 'tab-3', { title: 'Group 1' });
    expect(created.group).not.toBeNull();
    if (!created.group) throw new Error('expected group');
    const groupId = created.group.id;
    state = created.state;
    expect(state.tabGroups).toHaveLength(1);
    expect(state.tabs.find((t) => t.id === 'tab-3')?.groupId).toBe(groupId);

    // Add tab-2 into group -> contiguous normalization keeps tab-3 and tab-2 adjacent
    state = addWorkspaceTabToGroup(state, 'tab-2', groupId);
    expect(state.tabs.map((t) => t.id)).toEqual(['tab-3', 'tab-2', 'tab-1']);
    expect(state.tabs.find((t) => t.id === 'tab-2')?.groupId).toBe(groupId);

    // Rename & recolor
    state = renameWorkspaceTabGroup(state, groupId, 'Bulk Phase');
    state = recolorWorkspaceTabGroup(state, groupId, 'group-4');
    expect(state.tabGroups[0].title).toBe('Bulk Phase');
    expect(state.tabGroups[0].colorToken).toBe('group-4');

    // Q2: Collapsing group containing active tab keeps activeTabId intact
    state = switchWorkspaceTab(state, 'tab-2');
    state = toggleWorkspaceTabGroupCollapsed(state, groupId);
    expect(state.tabGroups[0].collapsed).toBe(true);
    expect(state.activeTabId).toBe('tab-2');

    // Re-opening pinned tab inside collapsed group switches and auto-expands
    const reopened = openPinnedTab(state, {
      sourceLabel: 'Si/POSCAR',
      editor: createEditorState(loadSampleStructure('si-diamond')),
      projectNodeId: 'si',
      projectFilePath: 'Si/POSCAR',
    });
    if (!reopened.ok) throw new Error('expected ok');
    expect(reopened.outcome).toBe('switched-existing');
    expect(reopened.state.tabGroups[0].collapsed).toBe(false);
    state = reopened.state;

    // Duplicating a grouped tab preserves its group membership
    const dup = duplicateWorkspaceTab(state, 'tab-2', { newTabId: 'tab-2-copy' });
    if (!dup.ok) throw new Error('expected ok');
    state = dup.state;
    expect(state.tabs.find((t) => t.id === 'tab-2-copy')?.groupId).toBe(groupId);

    // Removing from group leaves remaining members intact
    state = removeWorkspaceTabFromGroup(state, 'tab-2-copy');
    expect(state.tabs.find((t) => t.id === 'tab-2-copy')?.groupId).toBeUndefined();
    expect(state.tabGroups).toHaveLength(1);

    // Dragging tab-1 into group via reorderWorkspaceTabs targetGroupId
    state = reorderWorkspaceTabs(state, 'tab-1', 1, groupId);
    expect(state.tabs.find((t) => t.id === 'tab-1')?.groupId).toBe(groupId);

    // Ungroup keeps all tabs, clears groupId, and removes group
    state = ungroupWorkspaceTabGroup(state, groupId);
    expect(state.tabGroups).toHaveLength(0);
    expect(state.tabs.every((t) => t.groupId === undefined)).toBe(true);

    // Auto-prune when last tab of a group is closed
    const created2 = createWorkspaceTabGroup(state, 'tab-1', { title: 'Temp' });
    if (!created2.group) throw new Error('expected group');
    const tempGroupId = created2.group.id;
    const afterClose = closeWorkspaceTab(created2.state, 'tab-1');
    expect(afterClose.state.tabGroups.some((g) => g.id === tempGroupId)).toBe(false);
  });

  it('applyCameraStateToAllTabs syncs identical cells exactly, scales different cells proportionally, and stays immutable', () => {
    const baseStruct = loadSampleStructure('cspbbr3-cubic');
    const largerStruct = loadSampleStructure('catio3-triclinic');

    let state = createInitialWorkspaceTabsState(
      createWorkspaceTab({
        id: 'tab-a',
        sourceLabel: 'CsPbBr3 A',
        editor: createEditorState(baseStruct),
      }),
    );
    const addedSame = addWorkspaceTab(state, {
      id: 'tab-b',
      sourceLabel: 'CsPbBr3 B',
      editor: createEditorState(baseStruct),
    });
    if (!addedSame.ok) throw new Error('expected ok');
    state = addedSame.state;

    const addedOther = addWorkspaceTab(state, {
      id: 'tab-c',
      sourceLabel: 'CaTiO3',
      editor: createEditorState(largerStruct),
    });
    if (!addedOther.ok) throw new Error('expected ok');
    state = switchWorkspaceTab(addedOther.state, 'tab-a');

    const sourceCam: CameraSnapshotState = {
      position: [12, 8, 15],
      target: [2.93, 2.93, 2.93],
      up: [0, 1, 0],
      projection: 'perspective',
      orthoHalfHeight: 6.5,
      fov: 42,
    };

    const prevTabsRef = state.tabs;
    const { state: next, syncedCount } = applyCameraStateToAllTabs(state, sourceCam);

    expect(syncedCount).toBe(3);
    expect(next.tabs).not.toBe(prevTabsRef);
    expect(prevTabsRef[1]!.cameraState).toBeNull();

    const tabA = next.tabs.find((t) => t.id === 'tab-a')!;
    const tabB = next.tabs.find((t) => t.id === 'tab-b')!;
    const tabC = next.tabs.find((t) => t.id === 'tab-c')!;

    expect(tabA.settings.projection).toBe('perspective');
    expect(tabB.settings.projection).toBe('perspective');
    expect(tabC.settings.projection).toBe('perspective');

    // Identical cell (tab-b) gets exact pixel-identical camera coordinates
    expect(tabB.cameraState?.position).toEqual(tabA.cameraState?.position);
    expect(tabB.cameraState?.target).toEqual(tabA.cameraState?.target);
    expect(tabB.cameraState?.orthoHalfHeight).toBeCloseTo(6.5, 6);

    // Different cell (tab-c) keeps same projection & fov and auto-frames its own center
    expect(tabC.cameraState?.projection).toBe('perspective');
    expect(tabC.cameraState?.fov).toBe(42);
    expect(tabC.cameraState?.target).not.toEqual(tabA.cameraState?.target);
  });
});



