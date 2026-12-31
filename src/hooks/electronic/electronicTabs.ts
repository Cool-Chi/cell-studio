/**
 * Pure TypeScript headless state machine and 4-slot RAM LRU hot cache pool for
 * v1.2 Phase 4 Multi-Tab Electronic Structure Workspaces.
 *
 * Architecture invariant (ADR-067): strictly zero React, DOM, Three.js, Node.js, or WASM imports.
 */
import type {
  ElectronicGroup,
  ElectronicGroupOverride,
  ResolvedElectronicBundle,
} from '../../project';
import {
  addTabToGroup,
  createTabGroupForTab,
  expandTabGroup,
  pruneEmptyTabGroups,
  recolorTabGroup,
  removeTabFromGroup,
  renameTabGroup,
  reorderTabsInCollection,
  toggleTabGroupCollapsed,
  ungroupTabGroup,
  type CreateTabGroupOptions,
  type TabGroup,
  type TabGroupAdapter,
  type TabGroupColorToken,
} from '../tabGroups';
import { classifyStandaloneFileRole } from './electronicLoadHelpers';
import {
  DEFAULT_ELECTRONIC_TAB_FERMI_OVERRIDE,
  MAX_ELECTRONIC_HOT_CACHE,
  MAX_ELECTRONIC_TABS,
  STANDALONE_ELECTRONIC_CACHE_PROJECT_ID,
  type ActiveProjectTarget,
  type ElectronicHotCacheEntry,
  type ElectronicHotCachePool,
  type ElectronicTab,
  type ElectronicTabDisplayItem,
  type ElectronicTabFermiOverride,
  type ElectronicTabUnfoldingConfig,
  type ElectronicTabsState,
} from './electronicWorkspaceTypes';

export const ELECTRONIC_TAB_GROUP_ADAPTER: TabGroupAdapter<ElectronicTab> = {
  getId: (tab) => tab.id,
  getGroupId: (tab) => tab.tabGroupId,
  withGroupId: (tab, tabGroupId) => {
    if (tabGroupId === undefined) {
      if (tab.tabGroupId === undefined) return tab;
      const { tabGroupId: _removed, ...rest } = tab;
      return rest;
    }
    return tab.tabGroupId === tabGroupId ? tab : { ...tab, tabGroupId };
  },
};

export {
  DEFAULT_ELECTRONIC_TAB_FERMI_OVERRIDE,
  MAX_ELECTRONIC_HOT_CACHE,
  MAX_ELECTRONIC_TABS,
  STANDALONE_ELECTRONIC_CACHE_PROJECT_ID,
};
export type {
  ElectronicHotCacheEntry,
  ElectronicHotCachePool,
  ElectronicTab,
  ElectronicTabDisplayItem,
  ElectronicTabFermiOverride,
  ElectronicTabsState,
};

export const STANDALONE_ELECTRONIC_CACHE_KEY_PREFIX = 'standalone::';

export interface OpenElectronicGroupTabInput {
  readonly id?: string;
  readonly projectId: string | null;
  readonly groupId: string;
  readonly projectTarget: ActiveProjectTarget | null;
  readonly fullPath: string;
  readonly title?: string;
  readonly structureFormula?: string | null;
  readonly sourcePaths?: readonly string[];
  readonly cacheKey?: string | null;
  readonly groupOverride?: ElectronicGroupOverride | null;
  readonly activeGroup?: ElectronicGroup | null;
  readonly activeBundle?: ResolvedElectronicBundle | null;
  readonly unfoldingConfig?: ElectronicTabUnfoldingConfig | null;
}

export interface OpenStandaloneElectronicTabInput {
  readonly id?: string;
  readonly fullPath: string;
  readonly title?: string;
  readonly structureFormula?: string | null;
  readonly sourcePaths?: readonly string[];
  readonly unfoldingConfig?: ElectronicTabUnfoldingConfig | null;
}

export interface OpenFolderBatchElectronicTabInput {
  readonly id?: string;
  readonly fullPath: string;
  readonly title?: string;
  readonly sourcePaths?: readonly string[];
  readonly activeGroup?: ElectronicGroup | null;
  readonly activeBundle?: ResolvedElectronicBundle | null;
}

export type OpenFolderBatchElectronicTabsResult =
  | {
      readonly ok: true;
      readonly state: ElectronicTabsState;
      readonly createdTabs: readonly ElectronicTab[];
      readonly truncatedCount: number;
    }
  | {
      readonly ok: false;
      readonly reason: 'limit-reached' | 'empty';
      readonly state: ElectronicTabsState;
    };

export function cloneUnfoldingConfig(
  config: ElectronicTabUnfoldingConfig | null | undefined,
): ElectronicTabUnfoldingConfig | null {
  if (!config) return null;
  return {
    enabled: config.enabled,
    matrix: [
      [config.matrix[0][0], config.matrix[0][1], config.matrix[0][2]],
      [config.matrix[1][0], config.matrix[1][1], config.matrix[1][2]],
      [config.matrix[2][0], config.matrix[2][1], config.matrix[2][2]],
    ],
    kpathSpec: config.kpathSpec
      ? {
          vertices: config.kpathSpec.vertices.map((v) => ({
            label: v.label,
            frac: [v.frac[0], v.frac[1], v.frac[2]],
            ...(v.breakBefore ? { breakBefore: true } : {}),
          })),
          pointsPerSegment: config.kpathSpec.pointsPerSegment,
          ...(config.kpathSpec.energyWindowRel !== undefined
            ? {
                energyWindowRel: config.kpathSpec.energyWindowRel
                  ? [
                      config.kpathSpec.energyWindowRel[0],
                      config.kpathSpec.energyWindowRel[1],
                    ]
                  : null,
              }
            : {}),
          ...(config.kpathSpec.gammaHalfAxis !== undefined
            ? { gammaHalfAxis: config.kpathSpec.gammaHalfAxis }
            : {}),
          ...(config.kpathSpec.scfKpointOffset !== undefined
            ? { scfKpointOffset: config.kpathSpec.scfKpointOffset }
            : {}),
        }
      : null,
    wavecarPath: config.wavecarPath,
    unfoldedCacheKey: config.unfoldedCacheKey,
  };
}

export type OpenElectronicTabOutcome = 'switched-existing' | 'created';

export type OpenElectronicTabResult =
  | {
      readonly ok: true;
      readonly outcome: OpenElectronicTabOutcome;
      readonly state: ElectronicTabsState;
      readonly tab: ElectronicTab;
    }
  | {
      readonly ok: false;
      readonly reason: 'limit-reached';
      readonly state: ElectronicTabsState;
    };

export interface CloseElectronicTabResult {
  readonly state: ElectronicTabsState;
  readonly closedTab: ElectronicTab | null;
  readonly activeTabChanged: boolean;
}

export type StandaloneDropRoutingAction = 'create-new' | 'merge-active' | 'replace-active';

let electronicTabIdCounter = 1;

export function generateElectronicTabId(existingIds?: ReadonlySet<string>): string {
  let candidate = `etab-${electronicTabIdCounter++}`;
  while (existingIds?.has(candidate)) {
    candidate = `etab-${electronicTabIdCounter++}`;
  }
  return candidate;
}

export function buildStandaloneElectronicCacheKey(tabId: string): string {
  return `${STANDALONE_ELECTRONIC_CACHE_KEY_PREFIX}${tabId}`;
}

/**
 * Formats a compact leaf title for display inside `WorkspaceTabBar` without
 * importing any UI component helpers (respecting ADR-063 & ADR-067).
 */
export function formatElectronicLeafTitle(
  fullPath: string | null | undefined,
  fallback = 'Band & DOS',
): string {
  if (!fullPath) return fallback;
  const trimmed = fullPath.trim().replace(/[\\/]+$/, '');
  if (!trimmed) return fallback;
  const segments = trimmed.split(/[\\/]/).filter((part) => part.length > 0 && part !== '.');
  return segments[segments.length - 1] ?? fallback;
}

export function createEmptyElectronicTabsState(): ElectronicTabsState {
  return {
    tabs: [],
    tabGroups: [],
    activeTabId: null,
  };
}

export function getActiveElectronicTab(state: ElectronicTabsState): ElectronicTab | null {
  if (!state.activeTabId) return null;
  return state.tabs.find((tab) => tab.id === state.activeTabId) ?? null;
}

export function findElectronicTabByProjectGroup(
  state: ElectronicTabsState,
  projectId: string | null,
  groupId: string,
): ElectronicTab | null {
  const normalizedPid = projectId ?? null;
  return (
    state.tabs.find(
      (tab) =>
        tab.sourceMode === 'project' &&
        tab.groupId === groupId &&
        (tab.projectId ?? null) === normalizedPid,
    ) ?? null
  );
}

/**
 * Opens or focuses a pinned project electronic group tab.
 * - Deduplicates by `(projectId, groupId)`.
 * - Enforces `MAX_ELECTRONIC_TABS` (16) without silently overwriting existing tabs.
 */
export function openElectronicGroupTab(
  state: ElectronicTabsState,
  input: OpenElectronicGroupTabInput,
): OpenElectronicTabResult {
  const existing = findElectronicTabByProjectGroup(state, input.projectId, input.groupId);
  if (existing) {
    const nextTitle = input.title ?? formatElectronicLeafTitle(input.fullPath, existing.title);
    const updatedTab: ElectronicTab = {
      ...existing,
      projectTarget: input.projectTarget ?? existing.projectTarget,
      title: nextTitle,
      fullPath: input.fullPath || existing.fullPath,
      ...(input.sourcePaths !== undefined ? { sourcePaths: [...input.sourcePaths] } : {}),
      ...(input.cacheKey !== undefined ? { cacheKey: input.cacheKey } : {}),
      ...(input.groupOverride !== undefined ? { groupOverride: input.groupOverride } : {}),
      ...(input.activeGroup !== undefined ? { activeGroup: input.activeGroup } : {}),
      ...(input.activeBundle !== undefined ? { activeBundle: input.activeBundle } : {}),
      ...(input.unfoldingConfig !== undefined
        ? { unfoldingConfig: cloneUnfoldingConfig(input.unfoldingConfig) }
        : {}),
    };
    const nextTabs = state.tabs.map((tab) => (tab.id === existing.id ? updatedTab : tab));
    const expanded = expandTabGroup(
      { tabs: nextTabs, tabGroups: state.tabGroups },
      existing.tabGroupId,
    );
    return {
      ok: true,
      outcome: 'switched-existing',
      tab: updatedTab,
      state: {
        tabs: nextTabs,
        tabGroups: expanded.tabGroups,
        activeTabId: updatedTab.id,
      },
    };
  }

  if (state.tabs.length >= MAX_ELECTRONIC_TABS) {
    return {
      ok: false,
      reason: 'limit-reached',
      state,
    };
  }

  const existingIds = new Set(state.tabs.map((t) => t.id));
  const id =
    input.id && !existingIds.has(input.id)
      ? input.id
      : generateElectronicTabId(existingIds);

  const newTab: ElectronicTab = {
    id,
    sourceMode: 'project',
    projectId: input.projectId ?? null,
    groupId: input.groupId,
    projectTarget: input.projectTarget,
    title: input.title ?? formatElectronicLeafTitle(input.fullPath),
    fullPath: input.fullPath,
    structureFormula: input.structureFormula ?? null,
    sourcePaths: input.sourcePaths ? [...input.sourcePaths] : [],
    cacheKey: input.cacheKey ?? null,
    groupOverride: input.groupOverride ?? null,
    fermiOverride: { ...DEFAULT_ELECTRONIC_TAB_FERMI_OVERRIDE },
    status: 'loading',
    loadedFromBinaryCache: false,
    needsHandleReconnect: false,
    loadedFiles: [],
    uncachedFiles: [],
    warningMessages: [],
    errorMessage: null,
    activeGroup: input.activeGroup ?? null,
    activeBundle: input.activeBundle ?? null,
    unfoldingConfig: cloneUnfoldingConfig(input.unfoldingConfig),
    activeGapPairIndex: 0,
  };

  return {
    ok: true,
    outcome: 'created',
    tab: newTab,
    state: {
      tabs: [...state.tabs, newTab],
      tabGroups: state.tabGroups,
      activeTabId: newTab.id,
    },
  };
}

/**
 * Opens a new independent standalone electronic tab (enforcing 16-tab limit).
 */
export function openStandaloneElectronicTab(
  state: ElectronicTabsState,
  input: OpenStandaloneElectronicTabInput,
): OpenElectronicTabResult {
  if (state.tabs.length >= MAX_ELECTRONIC_TABS) {
    return {
      ok: false,
      reason: 'limit-reached',
      state,
    };
  }

  const existingIds = new Set(state.tabs.map((t) => t.id));
  const id =
    input.id && !existingIds.has(input.id)
      ? input.id
      : generateElectronicTabId(existingIds);

  const newTab: ElectronicTab = {
    id,
    sourceMode: 'standalone',
    projectId: null,
    groupId: null,
    projectTarget: null,
    title: input.title ?? formatElectronicLeafTitle(input.fullPath),
    fullPath: input.fullPath,
    structureFormula: input.structureFormula ?? null,
    sourcePaths: input.sourcePaths ? [...input.sourcePaths] : [],
    cacheKey: buildStandaloneElectronicCacheKey(id),
    groupOverride: null,
    fermiOverride: { ...DEFAULT_ELECTRONIC_TAB_FERMI_OVERRIDE },
    status: 'loading',
    loadedFromBinaryCache: false,
    needsHandleReconnect: false,
    loadedFiles: [],
    uncachedFiles: [],
    warningMessages: [],
    errorMessage: null,
    activeGroup: null,
    activeBundle: null,
    unfoldingConfig: cloneUnfoldingConfig(input.unfoldingConfig),
    activeGapPairIndex: 0,
  };

  return {
    ok: true,
    outcome: 'created',
    tab: newTab,
    state: {
      tabs: [...state.tabs, newTab],
      tabGroups: state.tabGroups,
      activeTabId: newTab.id,
    },
  };
}

/**
 * Appends up to `MAX_ELECTRONIC_TABS - state.tabs.length` standalone electronic tabs
 * from a batch folder scan in `forceNewTab` mode without overwriting existing tabs.
 * Only the first newly created tab becomes active (`status: 'loading'`); all remaining
 * tabs are created as lightweight cold tabs (`status: 'idle'`) for on-demand hydration.
 */
export function openFolderBatchElectronicTabs(
  state: ElectronicTabsState,
  inputs: readonly OpenFolderBatchElectronicTabInput[],
): OpenFolderBatchElectronicTabsResult {
  if (inputs.length === 0) {
    return {
      ok: false,
      reason: 'empty',
      state,
    };
  }

  const remaining = MAX_ELECTRONIC_TABS - state.tabs.length;
  if (remaining <= 0) {
    return {
      ok: false,
      reason: 'limit-reached',
      state,
    };
  }

  const accepted = inputs.slice(0, remaining);
  const truncatedCount = Math.max(0, inputs.length - accepted.length);
  const existingIds = new Set(state.tabs.map((t) => t.id));
  const createdTabs: ElectronicTab[] = [];

  for (let i = 0; i < accepted.length; i++) {
    const item = accepted[i]!;
    const id =
      item.id && !existingIds.has(item.id)
        ? item.id
        : generateElectronicTabId(existingIds);
    existingIds.add(id);

    const newTab: ElectronicTab = {
      id,
      sourceMode: 'standalone',
      projectId: null,
      groupId: null,
      projectTarget: null,
      title: item.title ?? formatElectronicLeafTitle(item.fullPath),
      fullPath: item.fullPath,
      structureFormula: null,
      sourcePaths: item.sourcePaths ? [...item.sourcePaths] : [],
      cacheKey: buildStandaloneElectronicCacheKey(id),
      groupOverride: null,
      fermiOverride: { ...DEFAULT_ELECTRONIC_TAB_FERMI_OVERRIDE },
      status: i === 0 ? 'loading' : 'idle',
      loadedFromBinaryCache: false,
      needsHandleReconnect: false,
      loadedFiles: [],
      uncachedFiles: [],
      warningMessages: [],
      errorMessage: null,
      activeGroup: item.activeGroup ?? null,
      activeBundle: item.activeBundle ?? null,
      unfoldingConfig: null,
      activeGapPairIndex: 0,
    };
    createdTabs.push(newTab);
  }

  return {
    ok: true,
    createdTabs,
    truncatedCount,
    state: {
      tabs: [...state.tabs, ...createdTabs],
      tabGroups: state.tabGroups,
      activeTabId: createdTabs[0]!.id,
    },
  };
}

export function switchElectronicTab(
  state: ElectronicTabsState,
  targetTabId: string,
): ElectronicTabsState {
  if (state.activeTabId === targetTabId) return state;
  if (!state.tabs.some((tab) => tab.id === targetTabId)) return state;
  return {
    ...state,
    activeTabId: targetTabId,
  };
}

export function updateElectronicTab(
  state: ElectronicTabsState,
  tabId: string,
  patch: Partial<Omit<ElectronicTab, 'id'>>,
): ElectronicTabsState {
  let changed = false;
  const nextTabs = state.tabs.map((tab) => {
    if (tab.id !== tabId) return tab;
    changed = true;
    return {
      ...tab,
      ...patch,
      ...(patch.sourcePaths !== undefined ? { sourcePaths: [...patch.sourcePaths] } : {}),
      ...(patch.loadedFiles !== undefined ? { loadedFiles: [...patch.loadedFiles] } : {}),
      ...(patch.uncachedFiles !== undefined
        ? { uncachedFiles: [...patch.uncachedFiles] }
        : {}),
      ...(patch.warningMessages !== undefined
        ? { warningMessages: [...patch.warningMessages] }
        : {}),
      ...(patch.fermiOverride !== undefined
        ? { fermiOverride: { ...patch.fermiOverride } }
        : {}),
      ...(patch.unfoldingConfig !== undefined
        ? { unfoldingConfig: cloneUnfoldingConfig(patch.unfoldingConfig) }
        : {}),
    };
  });
  if (!changed) return state;
  return {
    ...state,
    tabs: nextTabs,
  };
}

/**
 * Closes a pinned electronic tab with neighbor fallback; returns `activeTabId: null`
 * when the last electronic tab is closed so the canvas returns to `ElectronicEmptyState`.
 */
export function closeElectronicTab(
  state: ElectronicTabsState,
  tabId: string,
): CloseElectronicTabResult {
  const closeIndex = state.tabs.findIndex((tab) => tab.id === tabId);
  if (closeIndex < 0) {
    return {
      state,
      closedTab: null,
      activeTabChanged: false,
    };
  }

  const closedTab = state.tabs[closeIndex]!;
  const remaining = state.tabs.filter((tab) => tab.id !== tabId);
  const closingActive = state.activeTabId === tabId;

  if (remaining.length === 0) {
    return {
      state: {
        tabs: [],
        tabGroups: [],
        activeTabId: null,
      },
      closedTab,
      activeTabChanged: closingActive,
    };
  }

  const nextActiveIndex = Math.min(closeIndex, remaining.length - 1);
  const nextActiveId = closingActive ? remaining[nextActiveIndex]!.id : state.activeTabId;
  const nextGroups = pruneEmptyTabGroups(
    remaining,
    state.tabGroups,
    ELECTRONIC_TAB_GROUP_ADAPTER,
  );

  return {
    state: {
      tabs: remaining,
      tabGroups: nextGroups,
      activeTabId: nextActiveId,
    },
    closedTab,
    activeTabChanged: closingActive,
  };
}

export function reorderElectronicTabs(
  state: ElectronicTabsState,
  draggedTabId: string,
  targetIndex: number,
  targetGroupId?: string,
): ElectronicTabsState {
  const next = reorderTabsInCollection(
    { tabs: state.tabs, tabGroups: state.tabGroups },
    draggedTabId,
    targetIndex,
    targetGroupId,
    ELECTRONIC_TAB_GROUP_ADAPTER,
  );
  if (next.tabs === state.tabs && next.tabGroups === state.tabGroups) return state;
  return {
    ...state,
    tabs: next.tabs,
    tabGroups: next.tabGroups,
  };
}

export function createElectronicTabGroup(
  state: ElectronicTabsState,
  tabId: string,
  options: CreateTabGroupOptions,
): { readonly state: ElectronicTabsState; readonly group: TabGroup | null } {
  const result = createTabGroupForTab(
    { tabs: state.tabs, tabGroups: state.tabGroups },
    tabId,
    options,
    ELECTRONIC_TAB_GROUP_ADAPTER,
  );
  if (!result.group) return { state, group: null };
  return {
    group: result.group,
    state: {
      ...state,
      tabs: result.state.tabs,
      tabGroups: result.state.tabGroups,
    },
  };
}

export function addElectronicTabToGroup(
  state: ElectronicTabsState,
  tabId: string,
  groupId: string,
): ElectronicTabsState {
  const next = addTabToGroup(
    { tabs: state.tabs, tabGroups: state.tabGroups },
    tabId,
    groupId,
    ELECTRONIC_TAB_GROUP_ADAPTER,
  );
  if (next.tabs === state.tabs && next.tabGroups === state.tabGroups) return state;
  return {
    ...state,
    tabs: next.tabs,
    tabGroups: next.tabGroups,
  };
}

export function removeElectronicTabFromGroup(
  state: ElectronicTabsState,
  tabId: string,
): ElectronicTabsState {
  const next = removeTabFromGroup(
    { tabs: state.tabs, tabGroups: state.tabGroups },
    tabId,
    ELECTRONIC_TAB_GROUP_ADAPTER,
  );
  if (next.tabs === state.tabs && next.tabGroups === state.tabGroups) return state;
  return {
    ...state,
    tabs: next.tabs,
    tabGroups: next.tabGroups,
  };
}

export function toggleElectronicTabGroupCollapsed(
  state: ElectronicTabsState,
  groupId: string,
): ElectronicTabsState {
  const next = toggleTabGroupCollapsed(
    { tabs: state.tabs, tabGroups: state.tabGroups },
    groupId,
  );
  if (next.tabGroups === state.tabGroups) return state;
  return {
    ...state,
    tabGroups: next.tabGroups,
  };
}

export function renameElectronicTabGroup(
  state: ElectronicTabsState,
  groupId: string,
  nextTitle: string,
): ElectronicTabsState {
  const next = renameTabGroup(
    { tabs: state.tabs, tabGroups: state.tabGroups },
    groupId,
    nextTitle,
  );
  if (next.tabGroups === state.tabGroups) return state;
  return {
    ...state,
    tabGroups: next.tabGroups,
  };
}

export function recolorElectronicTabGroup(
  state: ElectronicTabsState,
  groupId: string,
  colorToken: TabGroupColorToken,
): ElectronicTabsState {
  const next = recolorTabGroup(
    { tabs: state.tabs, tabGroups: state.tabGroups },
    groupId,
    colorToken,
  );
  if (next.tabGroups === state.tabGroups) return state;
  return {
    ...state,
    tabGroups: next.tabGroups,
  };
}

export function ungroupElectronicTabGroup(
  state: ElectronicTabsState,
  groupId: string,
): ElectronicTabsState {
  const next = ungroupTabGroup(
    { tabs: state.tabs, tabGroups: state.tabGroups },
    groupId,
    ELECTRONIC_TAB_GROUP_ADAPTER,
  );
  if (next.tabs === state.tabs && next.tabGroups === state.tabGroups) return state;
  return {
    ...state,
    tabs: next.tabs,
    tabGroups: next.tabGroups,
  };
}

/**
 * Maps lightweight `ElectronicTabsState` to `WorkspaceTabBar` display items.
 */
export function toElectronicTabDisplayItems(
  state: ElectronicTabsState,
): readonly ElectronicTabDisplayItem[] {
  return state.tabs.map((tab) => ({
    id: tab.id,
    title: tab.title,
    fullPath: tab.fullPath,
    structureFormula: tab.structureFormula,
    sourceMode: tab.sourceMode,
    status: tab.status,
    isActive: tab.id === state.activeTabId,
    projectId: tab.projectId,
    groupId: tab.groupId,
    ...(tab.tabGroupId !== undefined ? { tabGroupId: tab.tabGroupId } : {}),
  }));
}

/**
 * Q1 & Q3 dual-track standalone drop / file picker routing policy:
 * - `forceNewTab: true` (Q1 '+' button): always create a new standalone tab.
 * - `replace: true`: replace the active tab if one exists, otherwise create new.
 * - No active tab: create new standalone tab.
 * - Active standalone tab, missing uncached project files, or error state: merge/supplement into active tab.
 * - Active complete project tab: create a new standalone tab if dropped files contain primary
 *   electronic data (`EIGENVAL`, `DOSCAR`, or `PROCAR`); otherwise merge supplemental files (`KPOINTS`, `POSCAR`, `OUTCAR`).
 */
export function resolveStandaloneDropAction(
  activeTab: ElectronicTab | null,
  files: readonly { readonly name: string }[],
  options?: {
    readonly forceNewTab?: boolean;
    readonly replace?: boolean;
  },
): StandaloneDropRoutingAction {
  if (options?.forceNewTab) {
    return 'create-new';
  }
  if (options?.replace) {
    return activeTab ? 'replace-active' : 'create-new';
  }
  if (!activeTab) {
    return 'create-new';
  }
  if (
    activeTab.sourceMode === 'standalone' ||
    activeTab.uncachedFiles.length > 0 ||
    activeTab.status === 'error'
  ) {
    return 'merge-active';
  }

  const hasPrimaryElectronicData = files.some((file) => {
    const role = classifyStandaloneFileRole(file.name);
    return role === 'eigenval' || role === 'doscar' || role === 'procar';
  });

  return hasPrimaryElectronicData ? 'create-new' : 'merge-active';
}

function normalizePathForHotCache(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/^\.\//, '')
    .trim();
}

function doesHotEntryMatchChangedPaths(
  entry: ElectronicHotCacheEntry,
  normalizedChanged: readonly string[],
  changedSet: ReadonlySet<string>,
): boolean {
  for (const rawSource of entry.sourcePaths) {
    const src = normalizePathForHotCache(rawSource);
    if (!src) continue;
    if (changedSet.has(src)) return true;
    for (const changed of normalizedChanged) {
      if (src.startsWith(`${changed}/`) || changed.startsWith(`${src}/`)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Creates a strictly bounded in-memory LRU hot cache pool (default cap: 4 entries).
 * Uses JavaScript Map insertion order (oldest at head, most-recently-used at tail)
 * for O(1) lookup, promotion, and deterministic LRU eviction without third-party packages.
 */
export function createElectronicHotCachePool(
  maxSize: number = MAX_ELECTRONIC_HOT_CACHE,
): ElectronicHotCachePool {
  const safeMax = Math.max(1, Math.floor(maxSize));
  const map = new Map<string, ElectronicHotCacheEntry>();

  return {
    maxSize: safeMax,
    size: () => map.size,
    has: (tabId: string) => map.has(tabId),
    keys: () => Array.from(map.keys()),
    peek: (tabId: string) => map.get(tabId) ?? null,
    get: (tabId: string) => {
      const hit = map.get(tabId);
      if (!hit) return null;
      // Promote to most-recently-used tail
      map.delete(tabId);
      map.set(tabId, hit);
      return hit;
    },
    set: (tabId: string, entry: ElectronicHotCacheEntry) => {
      if (map.has(tabId)) {
        map.delete(tabId);
      }
      map.set(tabId, entry);
      const evicted: ElectronicHotCacheEntry[] = [];
      while (map.size > safeMax) {
        const oldestKey = map.keys().next().value;
        if (oldestKey === undefined) break;
        const oldestEntry = map.get(oldestKey);
        map.delete(oldestKey);
        if (oldestEntry) {
          evicted.push(oldestEntry);
        }
      }
      return evicted;
    },
    delete: (tabId: string) => map.delete(tabId),
    invalidateByPaths: (projectId: string | null, changedPaths: readonly string[]) => {
      const normalizedChanged = Array.from(
        new Set(
          changedPaths
            .map((p) => normalizePathForHotCache(p))
            .filter((p) => p.length > 0),
        ),
      );
      if (normalizedChanged.length === 0) return [];
      const changedSet = new Set(normalizedChanged);
      const invalidatedTabIds: string[] = [];

      for (const [tabId, entry] of map.entries()) {
        if (projectId !== null && entry.projectId !== projectId) {
          continue;
        }
        if (doesHotEntryMatchChangedPaths(entry, normalizedChanged, changedSet)) {
          invalidatedTabIds.push(tabId);
        }
      }
      for (const tabId of invalidatedTabIds) {
        map.delete(tabId);
      }
      return invalidatedTabIds;
    },
    evictByProject: (projectId: string) => {
      if (!projectId) return [];
      const evictedTabIds: string[] = [];
      for (const [tabId, entry] of map.entries()) {
        if (entry.projectId === projectId) {
          evictedTabIds.push(tabId);
        }
      }
      for (const tabId of evictedTabIds) {
        map.delete(tabId);
      }
      return evictedTabIds;
    },
    clear: () => {
      map.clear();
    },
  };
}
