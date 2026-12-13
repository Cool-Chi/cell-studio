/**
 * Pure TypeScript immutable state machine for M8 Phase 1 Multi-Crystal Workspace Tabs.
 *
 * Architecture invariant: zero React, DOM, Three.js, Node.js, or WASM runtime dependencies.
 * Only imports pure domain types/helpers from core, editor, io, viewer, and type-only symmetry.
 */
import type { Mat3, StructureState, Vec3 } from '../core';
import { createEditorState, type EditorState, type InteractionMode } from '../editor';
import type { CameraSnapshotState, IoWarning } from '../io';
import type { SymmetryAnalysisResult } from '../symmetry/types';
import {
  DEFAULT_SAMPLE_ID,
  DEFAULT_VECTOR_OVERLAY_SETTINGS,
  DEFAULT_VIEWER_SETTINGS,
  detectBondSpecs,
  getSampleById,
  loadSampleStructure,
  type AxisPreset,
  type ColorPaletteId,
  type ThemeMode,
  type VectorFieldData,
  type ViewerSettings,
} from '../viewer';

export const MAX_WORKSPACE_TABS = 12;
export const DEFAULT_TAB_SYMPREC = 1e-2;
export const WORKSPACE_LARGE_STRUCTURE_THRESHOLD = 2000;

export interface WorkspaceTab {
  readonly id: string;
  readonly sourceLabel: string;
  readonly activeSampleId: string | null;
  readonly editor: EditorState;
  readonly settings: ViewerSettings;
  readonly vectorField: VectorFieldData | null;
  readonly cameraState: CameraSnapshotState | null;
  readonly symprec: number;
  readonly symmetryAnalysis: SymmetryAnalysisResult | null;
  readonly ioWarnings: readonly IoWarning[];
  readonly interactionMode: InteractionMode;
  readonly measurementKeys: readonly string[];
  readonly activeAxisPreset: AxisPreset | null;
  /** Associated M9.7 project calculation node id, if opened from a project tree. */
  readonly projectNodeId?: string;
  /** Associated project-relative structure file path, if opened from a project tree. */
  readonly projectFilePath?: string;
  /** Transient M10.8.3 flag: true when polyhedra were auto-enabled by entering polyhedral style. */
  readonly polyhedraAutoEnabled?: boolean;
  /** M10.8.3 flag: true when user manually changed this tab's base palette while global sync was off. */
  readonly hasCustomColorPalette?: boolean;
}

export interface WorkspaceTabSnapshotPatch {
  readonly sourceLabel?: string;
  readonly activeSampleId?: string | null;
  readonly editor?: EditorState;
  readonly settings?: ViewerSettings;
  readonly vectorField?: VectorFieldData | null;
  readonly cameraState?: CameraSnapshotState | null;
  readonly symprec?: number;
  readonly symmetryAnalysis?: SymmetryAnalysisResult | null;
  readonly ioWarnings?: readonly IoWarning[];
  readonly interactionMode?: InteractionMode;
  readonly measurementKeys?: readonly string[];
  readonly activeAxisPreset?: AxisPreset | null;
  readonly projectNodeId?: string;
  readonly projectFilePath?: string;
  readonly polyhedraAutoEnabled?: boolean;
  readonly hasCustomColorPalette?: boolean;
}

export interface WorkspaceTabsState {
  readonly tabs: readonly WorkspaceTab[];
  readonly activeTabId: string;
}

export interface CreateWorkspaceTabInput {
  readonly id?: string;
  readonly sourceLabel: string;
  readonly activeSampleId?: string | null;
  readonly editor: EditorState;
  readonly settings?: ViewerSettings;
  readonly theme?: ThemeMode;
  readonly colorPalette?: ColorPaletteId;
  readonly vectorField?: VectorFieldData | null;
  readonly cameraState?: CameraSnapshotState | null;
  readonly symprec?: number;
  readonly symmetryAnalysis?: SymmetryAnalysisResult | null;
  readonly ioWarnings?: readonly IoWarning[];
  readonly interactionMode?: InteractionMode;
  readonly measurementKeys?: readonly string[];
  readonly activeAxisPreset?: AxisPreset | null;
  readonly projectNodeId?: string;
  readonly projectFilePath?: string;
  readonly polyhedraAutoEnabled?: boolean;
  readonly hasCustomColorPalette?: boolean;
}

export interface OpenProjectTabInput {
  readonly id?: string;
  readonly sourceLabel: string;
  readonly editor: EditorState;
  readonly projectNodeId: string;
  readonly projectFilePath: string;
  readonly settings?: ViewerSettings;
  readonly theme?: ThemeMode;
  readonly colorPalette?: ColorPaletteId;
  readonly ioWarnings?: readonly IoWarning[];
  readonly symprec?: number;
}

export type OpenPinnedTabOutcome =
  | 'switched-existing'
  | 'replaced-default'
  | 'created-pinned';

export type OpenPinnedTabResult =
  | {
      readonly ok: true;
      readonly outcome: OpenPinnedTabOutcome;
      readonly state: WorkspaceTabsState;
      readonly tab: WorkspaceTab;
    }
  | {
      readonly ok: false;
      readonly reason: 'limit-reached';
      readonly state: WorkspaceTabsState;
    };

export type AddWorkspaceTabResult =
  | {
      readonly ok: true;
      readonly state: WorkspaceTabsState;
      readonly tab: WorkspaceTab;
    }
  | {
      readonly ok: false;
      readonly reason: 'limit-reached';
      readonly state: WorkspaceTabsState;
    };

export type DuplicateWorkspaceTabResult =
  | {
      readonly ok: true;
      readonly state: WorkspaceTabsState;
      readonly tab: WorkspaceTab;
    }
  | {
      readonly ok: false;
      readonly reason: 'limit-reached' | 'not-found';
      readonly state: WorkspaceTabsState;
    };

export interface CloseWorkspaceTabResult {
  readonly state: WorkspaceTabsState;
  readonly closedTabId: string;
  readonly activeTabChanged: boolean;
  readonly rebuiltDefault: boolean;
}

let tabIdCounter = 1;

export function generateWorkspaceTabId(existingIds?: ReadonlySet<string>): string {
  let candidate = `tab-${tabIdCounter++}`;
  while (existingIds?.has(candidate)) {
    candidate = `tab-${tabIdCounter++}`;
  }
  return candidate;
}

function cloneVec3(v: Vec3): Vec3 {
  return [v[0], v[1], v[2]];
}

function cloneMat3(m: Mat3): Mat3 {
  return [cloneVec3(m[0]), cloneVec3(m[1]), cloneVec3(m[2])];
}

export function cloneStructureState(state: StructureState): StructureState {
  return {
    comment: state.comment,
    lattice: cloneMat3(state.lattice),
    atoms: state.atoms.map((atom) => ({
      id: atom.id,
      element: atom.element,
      rawLabel: atom.rawLabel,
      frac: cloneVec3(atom.frac),
      ...(atom.selectiveDynamics
        ? {
            selectiveDynamics: {
              x: atom.selectiveDynamics.x,
              y: atom.selectiveDynamics.y,
              z: atom.selectiveDynamics.z,
            },
          }
        : {}),
    })),
    hasSelectiveDynamics: state.hasSelectiveDynamics,
    originalCoordMode: state.originalCoordMode,
    warnings: state.warnings.map((w) => ({ code: w.code, message: w.message })),
    ...(state.sourceSpeciesOrder
      ? { sourceSpeciesOrder: [...state.sourceSpeciesOrder] }
      : {}),
  };
}

export function cloneViewerSettings(
  settings: ViewerSettings,
  themeOverride?: ThemeMode,
): ViewerSettings {
  return {
    ...settings,
    theme: themeOverride ?? settings.theme,
    customCutoffs: { ...settings.customCutoffs },
    ...(settings.bondSpecs !== undefined
      ? { bondSpecs: settings.bondSpecs.map((spec) => ({ ...spec })) }
      : {}),
    bondRulesMode: settings.bondRulesMode ?? DEFAULT_VIEWER_SETTINGS.bondRulesMode,
    completeBoundaryLigands:
      settings.completeBoundaryLigands ?? DEFAULT_VIEWER_SETTINGS.completeBoundaryLigands,
    polyhedronRules: (settings.polyhedronRules ?? []).map((rule) => ({ ...rule })),
    latticePlanes: (settings.latticePlanes ?? []).map((plane) => ({ ...plane })),
    vectorOverlay: {
      ...(settings.vectorOverlay ?? DEFAULT_VECTOR_OVERLAY_SETTINGS),
    },
    colorPalette: settings.colorPalette ?? DEFAULT_VIEWER_SETTINGS.colorPalette,
    elementColorOverrides: { ...(settings.elementColorOverrides ?? {}) },
    shadingStyle: settings.shadingStyle ?? DEFAULT_VIEWER_SETTINGS.shadingStyle,
    silhouetteOutline:
      settings.silhouetteOutline ?? DEFAULT_VIEWER_SETTINGS.silhouetteOutline,
    depthCueing: settings.depthCueing ?? DEFAULT_VIEWER_SETTINGS.depthCueing,
  };
}

export function cloneVectorField(field: VectorFieldData | null): VectorFieldData | null {
  if (!field) return null;
  const vectorsByAtomId: Record<string, Vec3> = {};
  for (const [id, vec] of Object.entries(field.vectorsByAtomId)) {
    vectorsByAtomId[id] = cloneVec3(vec);
  }
  return {
    label: field.label,
    unit: field.unit,
    vectorsByAtomId,
  };
}

export function cloneCameraState(
  cameraState: CameraSnapshotState | null,
): CameraSnapshotState | null {
  if (!cameraState) return null;
  return {
    position: cloneVec3(cameraState.position),
    target: cloneVec3(cameraState.target),
    up: cloneVec3(cameraState.up),
    projection: cameraState.projection,
    orthoHalfHeight: cameraState.orthoHalfHeight,
    fov: cameraState.fov,
  };
}

export function formatDuplicateSourceLabel(
  baseLabel: string,
  existingLabels: readonly string[],
): string {
  const trimmed = baseLabel.trim() || 'Structure';
  const stripped = trimmed.replace(/\s+\(\d+\)$/, '');
  const existing = new Set(existingLabels);
  let index = 2;
  let candidate = `${stripped} (${index})`;
  while (existing.has(candidate)) {
    index += 1;
    candidate = `${stripped} (${index})`;
  }
  return candidate;
}

export function createWorkspaceTab(input: CreateWorkspaceTabInput): WorkspaceTab {
  const baseSettings = input.settings ?? DEFAULT_VIEWER_SETTINGS;
  const paletteAdjustedSettings: ViewerSettings =
    input.colorPalette !== undefined
      ? { ...baseSettings, colorPalette: input.colorPalette }
      : baseSettings;
  const resolvedSettings: ViewerSettings =
    paletteAdjustedSettings.bondSpecs !== undefined
      ? paletteAdjustedSettings
      : {
          ...paletteAdjustedSettings,
          bondSpecs: detectBondSpecs(input.editor.current),
          bondRulesMode: paletteAdjustedSettings.bondRulesMode ?? 'auto',
          completeBoundaryLigands: paletteAdjustedSettings.completeBoundaryLigands ?? true,
        };
  return {
    id: input.id ?? generateWorkspaceTabId(),
    sourceLabel: input.sourceLabel,
    activeSampleId: input.activeSampleId ?? null,
    editor: input.editor,
    settings: cloneViewerSettings(resolvedSettings, input.theme ?? resolvedSettings.theme),
    vectorField: cloneVectorField(input.vectorField ?? null),
    cameraState: cloneCameraState(input.cameraState ?? null),
    symprec: input.symprec ?? DEFAULT_TAB_SYMPREC,
    symmetryAnalysis: input.symmetryAnalysis ?? null,
    ioWarnings: input.ioWarnings ? [...input.ioWarnings] : [],
    interactionMode: input.interactionMode ?? 'inspect',
    measurementKeys: input.measurementKeys ? [...input.measurementKeys] : [],
    activeAxisPreset: input.activeAxisPreset ?? null,
    ...(input.projectNodeId !== undefined ? { projectNodeId: input.projectNodeId } : {}),
    ...(input.projectFilePath !== undefined
      ? { projectFilePath: input.projectFilePath }
      : {}),
    polyhedraAutoEnabled: input.polyhedraAutoEnabled ?? false,
    hasCustomColorPalette: input.hasCustomColorPalette ?? false,
  };
}

export function createDefaultWorkspaceTab(options?: {
  readonly id?: string;
  readonly theme?: ThemeMode;
  readonly colorPalette?: ColorPaletteId;
}): WorkspaceTab {
  const sample = getSampleById(DEFAULT_SAMPLE_ID);
  const structure = loadSampleStructure(sample.id);
  return createWorkspaceTab({
    id: options?.id,
    sourceLabel: sample.name,
    activeSampleId: sample.id,
    editor: createEditorState(structure),
    settings: DEFAULT_VIEWER_SETTINGS,
    theme: options?.theme ?? DEFAULT_VIEWER_SETTINGS.theme,
    colorPalette: options?.colorPalette,
    polyhedraAutoEnabled: false,
    hasCustomColorPalette: false,
  });
}

export function createInitialWorkspaceTabsState(
  initialTab?: WorkspaceTab,
): WorkspaceTabsState {
  const tab = initialTab ?? createDefaultWorkspaceTab();
  return {
    tabs: [tab],
    activeTabId: tab.id,
  };
}

export function getActiveWorkspaceTab(state: WorkspaceTabsState): WorkspaceTab {
  return (
    state.tabs.find((tab) => tab.id === state.activeTabId) ??
    state.tabs[0]!
  );
}

export function updateTabSnapshot(
  state: WorkspaceTabsState,
  tabId: string,
  patch: WorkspaceTabSnapshotPatch,
): WorkspaceTabsState {
  let changed = false;
  const nextTabs = state.tabs.map((tab) => {
    if (tab.id !== tabId) return tab;
    changed = true;

    return {
      ...tab,
      ...(patch.sourceLabel !== undefined ? { sourceLabel: patch.sourceLabel } : {}),
      ...(patch.activeSampleId !== undefined ? { activeSampleId: patch.activeSampleId } : {}),
      ...(patch.editor !== undefined ? { editor: patch.editor } : {}),
      ...(patch.settings !== undefined ? { settings: patch.settings } : {}),
      ...(patch.vectorField !== undefined ? { vectorField: patch.vectorField } : {}),
      ...(patch.cameraState !== undefined
        ? { cameraState: cloneCameraState(patch.cameraState) }
        : {}),
      ...(patch.symprec !== undefined ? { symprec: patch.symprec } : {}),
      ...(patch.symmetryAnalysis !== undefined
        ? { symmetryAnalysis: patch.symmetryAnalysis }
        : {}),
      ...(patch.ioWarnings !== undefined ? { ioWarnings: [...patch.ioWarnings] } : {}),
      ...(patch.interactionMode !== undefined ? { interactionMode: patch.interactionMode } : {}),
      ...(patch.measurementKeys !== undefined
        ? { measurementKeys: [...patch.measurementKeys] }
        : {}),
      ...(patch.activeAxisPreset !== undefined
        ? { activeAxisPreset: patch.activeAxisPreset }
        : {}),
      ...(patch.projectNodeId !== undefined ? { projectNodeId: patch.projectNodeId } : {}),
      ...(patch.projectFilePath !== undefined
        ? { projectFilePath: patch.projectFilePath }
        : {}),
      ...(patch.polyhedraAutoEnabled !== undefined
        ? { polyhedraAutoEnabled: patch.polyhedraAutoEnabled }
        : {}),
      ...(patch.hasCustomColorPalette !== undefined
        ? { hasCustomColorPalette: patch.hasCustomColorPalette }
        : {}),
    };
  });

  if (!changed) return state;
  return {
    ...state,
    tabs: nextTabs,
  };
}

function isWorkspaceTab(
  input: WorkspaceTab | CreateWorkspaceTabInput,
): input is WorkspaceTab {
  return (
    typeof input.id === 'string' &&
    input.activeSampleId !== undefined &&
    input.settings !== undefined &&
    input.vectorField !== undefined &&
    input.cameraState !== undefined &&
    input.symprec !== undefined &&
    input.symmetryAnalysis !== undefined &&
    input.ioWarnings !== undefined &&
    input.interactionMode !== undefined &&
    input.measurementKeys !== undefined &&
    input.activeAxisPreset !== undefined
  );
}

export function addWorkspaceTab(
  state: WorkspaceTabsState,
  newTabInput: WorkspaceTab | CreateWorkspaceTabInput,
  options?: {
    readonly leavingSnapshot?: WorkspaceTabSnapshotPatch;
    readonly activate?: boolean;
  },
): AddWorkspaceTabResult {
  if (state.tabs.length >= MAX_WORKSPACE_TABS) {
    return {
      ok: false,
      reason: 'limit-reached',
      state,
    };
  }

  const baseState = options?.leavingSnapshot
    ? updateTabSnapshot(state, state.activeTabId, options.leavingSnapshot)
    : state;

  const existingIds = new Set(baseState.tabs.map((t) => t.id));
  const rawTab: WorkspaceTab = isWorkspaceTab(newTabInput)
    ? newTabInput
    : createWorkspaceTab({
        ...newTabInput,
        id:
          newTabInput.id && !existingIds.has(newTabInput.id)
            ? newTabInput.id
            : generateWorkspaceTabId(existingIds),
      });

  const tab: WorkspaceTab = existingIds.has(rawTab.id)
    ? { ...rawTab, id: generateWorkspaceTabId(existingIds) }
    : rawTab;

  const activate = options?.activate ?? true;
  return {
    ok: true,
    tab,
    state: {
      tabs: [...baseState.tabs, tab],
      activeTabId: activate ? tab.id : baseState.activeTabId,
    },
  };
}

export function switchWorkspaceTab(
  state: WorkspaceTabsState,
  targetTabId: string,
  leavingSnapshot?: WorkspaceTabSnapshotPatch,
): WorkspaceTabsState {
  if (state.activeTabId === targetTabId) {
    return leavingSnapshot ? updateTabSnapshot(state, state.activeTabId, leavingSnapshot) : state;
  }
  const exists = state.tabs.some((t) => t.id === targetTabId);
  if (!exists) return state;

  const updated = leavingSnapshot
    ? updateTabSnapshot(state, state.activeTabId, leavingSnapshot)
    : state;

  return {
    ...updated,
    activeTabId: targetTabId,
  };
}

export function duplicateWorkspaceTab(
  state: WorkspaceTabsState,
  sourceTabId: string,
  options?: {
    readonly sourceSnapshot?: WorkspaceTabSnapshotPatch;
    readonly newTabId?: string;
  },
): DuplicateWorkspaceTabResult {
  if (state.tabs.length >= MAX_WORKSPACE_TABS) {
    return {
      ok: false,
      reason: 'limit-reached',
      state,
    };
  }

  const baseState = options?.sourceSnapshot
    ? updateTabSnapshot(state, sourceTabId, options.sourceSnapshot)
    : state;

  const sourceIndex = baseState.tabs.findIndex((t) => t.id === sourceTabId);
  if (sourceIndex < 0) {
    return {
      ok: false,
      reason: 'not-found',
      state,
    };
  }

  const sourceTab = baseState.tabs[sourceIndex]!;
  const existingIds = new Set(baseState.tabs.map((t) => t.id));
  const newId =
    options?.newTabId && !existingIds.has(options.newTabId)
      ? options.newTabId
      : generateWorkspaceTabId(existingIds);

  // Q2: deep-clone current StructureState as a clean new baseline (empty Undo/Redo, isDirty: false)
  const clonedStructure = cloneStructureState(sourceTab.editor.current);
  const freshEditor = createEditorState(clonedStructure);
  const duplicatedLabel = formatDuplicateSourceLabel(
    sourceTab.sourceLabel,
    baseState.tabs.map((t) => t.sourceLabel),
  );

  const duplicatedTab: WorkspaceTab = {
    id: newId,
    sourceLabel: duplicatedLabel,
    activeSampleId: null,
    editor: freshEditor,
    settings: cloneViewerSettings(sourceTab.settings),
    vectorField: cloneVectorField(sourceTab.vectorField),
    cameraState: cloneCameraState(sourceTab.cameraState),
    symprec: sourceTab.symprec,
    symmetryAnalysis: sourceTab.symmetryAnalysis,
    ioWarnings: sourceTab.ioWarnings.map((w) => ({ code: w.code, message: w.message })),
    interactionMode: sourceTab.interactionMode,
    measurementKeys: [],
    activeAxisPreset: sourceTab.activeAxisPreset,
    polyhedraAutoEnabled: sourceTab.polyhedraAutoEnabled ?? false,
    hasCustomColorPalette: sourceTab.hasCustomColorPalette ?? false,
  };

  const nextTabs = [
    ...baseState.tabs.slice(0, sourceIndex + 1),
    duplicatedTab,
    ...baseState.tabs.slice(sourceIndex + 1),
  ];

  return {
    ok: true,
    tab: duplicatedTab,
    state: {
      tabs: nextTabs,
      activeTabId: duplicatedTab.id,
    },
  };
}

export function closeWorkspaceTab(
  state: WorkspaceTabsState,
  tabId: string,
  options?: {
    readonly fallbackTheme?: ThemeMode;
    readonly fallbackColorPalette?: ColorPaletteId;
    readonly fallbackTabFactory?: () => WorkspaceTab;
  },
): CloseWorkspaceTabResult {
  const closeIndex = state.tabs.findIndex((t) => t.id === tabId);
  if (closeIndex < 0) {
    return {
      state,
      closedTabId: tabId,
      activeTabChanged: false,
      rebuiltDefault: false,
    };
  }

  const closingTab = state.tabs[closeIndex]!;
  const remaining = state.tabs.filter((t) => t.id !== tabId);

  // Safety guarantee: workspace is never empty; rebuild a fresh default sample tab
  if (remaining.length === 0) {
    const theme = options?.fallbackTheme ?? closingTab.settings.theme;
    const rebuilt =
      options?.fallbackTabFactory?.() ??
      createDefaultWorkspaceTab({
        id: generateWorkspaceTabId(new Set([tabId])),
        theme,
        colorPalette: options?.fallbackColorPalette,
      });
    return {
      state: {
        tabs: [rebuilt],
        activeTabId: rebuilt.id,
      },
      closedTabId: tabId,
      activeTabChanged: true,
      rebuiltDefault: true,
    };
  }

  const closingActive = state.activeTabId === tabId;
  const nextActiveIndex = Math.min(closeIndex, remaining.length - 1);
  const nextActiveId = closingActive ? remaining[nextActiveIndex]!.id : state.activeTabId;

  return {
    state: {
      tabs: remaining,
      activeTabId: nextActiveId,
    },
    closedTabId: tabId,
    activeTabChanged: closingActive,
    rebuiltDefault: false,
  };
}

export function syncWorkspaceTheme(
  state: WorkspaceTabsState,
  theme: ThemeMode,
): WorkspaceTabsState {
  let changed = false;
  const nextTabs = state.tabs.map((tab) => {
    if (tab.settings.theme === theme) return tab;
    changed = true;
    return {
      ...tab,
      settings: {
        ...tab.settings,
        theme,
      },
    };
  });
  if (!changed) return state;
  return {
    ...state,
    tabs: nextTabs,
  };
}

/**
 * Synchronizes a global base color palette across all workspace tabs that have NOT
 * manually overridden their base palette while global sync was disabled (M10.8.3 Q3).
 * Optionally clears `hasCustomColorPalette` on the initiating tab (e.g. when the user
 * re-enables global sync and explicitly chooses a new global base palette on that tab).
 */
export function syncWorkspaceColorPalette(
  state: WorkspaceTabsState,
  palette: ColorPaletteId,
  options?: {
    readonly clearCustomOnTabId?: string;
  },
): WorkspaceTabsState {
  let changed = false;
  const nextTabs = state.tabs.map((tab) => {
    const isInitiatingTab =
      options?.clearCustomOnTabId !== undefined && tab.id === options.clearCustomOnTabId;
    if (tab.hasCustomColorPalette && !isInitiatingTab) {
      return tab;
    }
    const currentPalette = tab.settings.colorPalette ?? DEFAULT_VIEWER_SETTINGS.colorPalette;
    const needsCustomClear = isInitiatingTab && Boolean(tab.hasCustomColorPalette);
    if (currentPalette === palette && !needsCustomClear) {
      return tab;
    }
    changed = true;
    return {
      ...tab,
      hasCustomColorPalette: false,
      settings: {
        ...tab.settings,
        colorPalette: palette,
      },
    };
  });
  if (!changed) return state;
  return {
    ...state,
    tabs: nextTabs,
  };
}

export function hasAnyDirtyTab(
  state: WorkspaceTabsState,
  liveActiveDirty?: boolean,
): boolean {
  for (const tab of state.tabs) {
    if (tab.id === state.activeTabId && liveActiveDirty !== undefined) {
      if (liveActiveDirty) return true;
      continue;
    }
    if (tab.editor.isDirty) return true;
  }
  return false;
}

export function countDirtyWorkspaceTabs(
  state: WorkspaceTabsState,
  liveActiveDirty?: boolean,
): number {
  let count = 0;
  for (const tab of state.tabs) {
    if (tab.id === state.activeTabId && liveActiveDirty !== undefined) {
      if (liveActiveDirty) count += 1;
      continue;
    }
    if (tab.editor.isDirty) count += 1;
  }
  return count;
}

/**
 * Returns `true` when `tab` is the untouched startup default sample tab (`CsPbBr3`).
 */
export function isUntouchedDefaultSampleTab(tab: WorkspaceTab): boolean {
  return (
    tab.activeSampleId === DEFAULT_SAMPLE_ID &&
    !tab.projectNodeId &&
    !tab.editor.isDirty &&
    tab.editor.past.length === 0 &&
    tab.editor.current === tab.editor.baseState
  );
}

function matchesProjectNodeTab(
  tab: WorkspaceTab,
  projectNodeId: string,
  projectFilePath: string,
): boolean {
  return (
    tab.projectNodeId === projectNodeId && tab.projectFilePath === projectFilePath
  );
}

function applyLargeStructureSettingsGuard(
  settings: ViewerSettings,
  atomCount: number,
): ViewerSettings {
  if (atomCount <= WORKSPACE_LARGE_STRUCTURE_THRESHOLD) {
    return settings;
  }
  return {
    ...settings,
    showBonds: false,
    showPolyhedra: false,
  };
}

function buildFreshProjectSettings(
  input: OpenProjectTabInput,
  inheritedSettings?: ViewerSettings,
): ViewerSettings {
  const atomCount = input.editor.current.atoms.length;
  const freshBondSpecs = detectBondSpecs(input.editor.current);
  if (inheritedSettings) {
    // Keep display aesthetics from the replaced preview/default tab, but unconditionally
    // recompute chemistry-specific bondSpecs and reset bondRulesMode to 'auto' for the new structure.
    const cloned = cloneViewerSettings(
      {
        ...inheritedSettings,
        bondSpecs: freshBondSpecs,
        bondRulesMode: 'auto',
        customCutoffs: {},
      },
      input.theme ?? inheritedSettings.theme,
    );
    return applyLargeStructureSettingsGuard(cloned, atomCount);
  }
  const base = input.settings ?? DEFAULT_VIEWER_SETTINGS;
  const isLarge = atomCount > WORKSPACE_LARGE_STRUCTURE_THRESHOLD;
  return cloneViewerSettings(
    {
      ...base,
      colorPalette: input.colorPalette ?? base.colorPalette,
      showBonds: isLarge ? false : base.showBonds,
      showPolyhedra: isLarge ? false : base.showPolyhedra,
      polyhedronRules: isLarge ? [] : base.polyhedronRules,
      latticePlanes: [],
      vectorOverlay: DEFAULT_VECTOR_OVERLAY_SETTINGS,
      customCutoffs: {},
      bondSpecs: input.settings?.bondSpecs ?? freshBondSpecs,
      bondRulesMode:
        input.settings?.bondSpecs !== undefined
          ? (input.settings.bondRulesMode ?? 'custom')
          : 'auto',
      completeBoundaryLigands: base.completeBoundaryLigands ?? true,
    },
    input.theme ?? base.theme,
  );
}

/**
 * Single-click project node tab transition (M10.8.2):
 * 1. If a tab with the exact `(projectNodeId, projectFilePath)` already exists,
 *    activate it without duplicating.
 * 2. Else if the workspace has only the untouched startup default sample tab (`CsPbBr3`),
 *    replace it in place with a permanent tab while inheriting display aesthetics.
 * 3. Else if `tabs.length < MAX_WORKSPACE_TABS (12)`, append a new permanent tab.
 * 4. Else return `limit-reached` without overwriting any existing tab.
 */
export function openPinnedTab(
  state: WorkspaceTabsState,
  input: OpenProjectTabInput,
  options?: {
    readonly leavingSnapshot?: WorkspaceTabSnapshotPatch;
  },
): OpenPinnedTabResult {
  const baseState = options?.leavingSnapshot
    ? updateTabSnapshot(state, state.activeTabId, options.leavingSnapshot)
    : state;

  // 1. Deduplicate against any existing tab for the same node + file path
  const existing = baseState.tabs.find((tab) =>
    matchesProjectNodeTab(tab, input.projectNodeId, input.projectFilePath),
  );
  if (existing) {
    return {
      ok: true,
      outcome: 'switched-existing',
      tab: existing,
      state:
        baseState.activeTabId === existing.id
          ? baseState
          : {
              ...baseState,
              activeTabId: existing.id,
            },
    };
  }

  // 2. Replace untouched startup default sample tab in place on first project open
  if (baseState.tabs.length === 1 && isUntouchedDefaultSampleTab(baseState.tabs[0]!)) {
    const defaultTab = baseState.tabs[0]!;
    const inheritedCustomPalette = defaultTab.hasCustomColorPalette ?? false;
    const inheritedSettings: ViewerSettings =
      !inheritedCustomPalette && input.colorPalette !== undefined
        ? { ...defaultTab.settings, colorPalette: input.colorPalette }
        : defaultTab.settings;
    const replacedTab: WorkspaceTab = {
      id: defaultTab.id,
      sourceLabel: input.sourceLabel,
      activeSampleId: null,
      editor: input.editor,
      settings: buildFreshProjectSettings(input, inheritedSettings),
      vectorField: null,
      cameraState: null,
      symprec: input.symprec ?? DEFAULT_TAB_SYMPREC,
      symmetryAnalysis: null,
      ioWarnings: input.ioWarnings ? [...input.ioWarnings] : [],
      interactionMode: 'inspect',
      measurementKeys: [],
      activeAxisPreset: null,
      projectNodeId: input.projectNodeId,
      projectFilePath: input.projectFilePath,
      polyhedraAutoEnabled: false,
      hasCustomColorPalette: inheritedCustomPalette,
    };
    return {
      ok: true,
      outcome: 'replaced-default',
      tab: replacedTab,
      state: {
        tabs: [replacedTab],
        activeTabId: replacedTab.id,
      },
    };
  }

  // 3. Enforce 12-tab limit without overwriting existing tabs
  if (baseState.tabs.length >= MAX_WORKSPACE_TABS) {
    return {
      ok: false,
      reason: 'limit-reached',
      state,
    };
  }

  const existingIds = new Set(baseState.tabs.map((t) => t.id));
  const newTab = createWorkspaceTab({
    id:
      input.id && !existingIds.has(input.id)
        ? input.id
        : generateWorkspaceTabId(existingIds),
    sourceLabel: input.sourceLabel,
    activeSampleId: null,
    editor: input.editor,
    settings: buildFreshProjectSettings(input),
    theme: input.theme,
    colorPalette: input.colorPalette,
    vectorField: null,
    cameraState: null,
    symprec: input.symprec,
    symmetryAnalysis: null,
    ioWarnings: input.ioWarnings,
    interactionMode: 'inspect',
    measurementKeys: [],
    activeAxisPreset: null,
    projectNodeId: input.projectNodeId,
    projectFilePath: input.projectFilePath,
    polyhedraAutoEnabled: false,
    hasCustomColorPalette: false,
  });

  return {
    ok: true,
    outcome: 'created-pinned',
    tab: newTab,
    state: {
      tabs: [...baseState.tabs, newTab],
      activeTabId: newTab.id,
    },
  };
}
