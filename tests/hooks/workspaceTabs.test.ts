import { describe, expect, it } from 'vitest';
import { substituteAtoms } from '../../src/core';
import { applyEdit, createEditorState } from '../../src/editor';
import type { CameraSnapshotState } from '../../src/io';
import { DEFAULT_VIEWER_SETTINGS, loadSampleStructure } from '../../src/viewer';
import {
  MAX_WORKSPACE_TABS,
  addWorkspaceTab,
  closeWorkspaceTab,
  createDefaultWorkspaceTab,
  createInitialWorkspaceTabsState,
  createWorkspaceTab,
  duplicateWorkspaceTab,
  getActiveWorkspaceTab,
  hasAnyDirtyTab,
  switchWorkspaceTab,
  syncWorkspaceTheme,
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
    expect(MAX_WORKSPACE_TABS).toBe(12);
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

    // Dirty inactive tab is detected even when active tab is clean
    const dirtyEditor = applyEdit(tab1.editor, 'Sub', (s) => substituteAtoms(s, [0], 'Rb'));
    state = updateTabSnapshot(state, 'tab-1', { editor: dirtyEditor });
    expect(hasAnyDirtyTab(state, false)).toBe(true);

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

