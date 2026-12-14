/**
 * Shared headless tab-group and tab-reordering state helpers.
 * Pure TypeScript module with zero React, DOM, Three.js, or WASM dependencies
 * so both 3D workspace tabs and electronic tabs share identical invariants.
 */

export const TAB_GROUP_COLOR_TOKENS = [
  'group-1',
  'group-2',
  'group-3',
  'group-4',
  'group-5',
  'group-6',
] as const;

export type TabGroupColorToken = (typeof TAB_GROUP_COLOR_TOKENS)[number];

export interface TabGroup {
  readonly id: string;
  readonly title: string;
  readonly colorToken: TabGroupColorToken;
  readonly collapsed: boolean;
}

export interface TabGroupAdapter<TTab> {
  readonly getId: (tab: TTab) => string;
  readonly getGroupId: (tab: TTab) => string | undefined;
  readonly withGroupId: (tab: TTab, groupId: string | undefined) => TTab;
}

export interface TabCollectionState<TTab> {
  readonly tabs: readonly TTab[];
  readonly tabGroups: readonly TabGroup[];
}

export interface CreateTabGroupOptions {
  readonly id?: string;
  readonly title: string;
  readonly colorToken?: TabGroupColorToken;
}

export interface CreateTabGroupResult<TTab> {
  readonly state: TabCollectionState<TTab>;
  readonly group: TabGroup | null;
}

export interface TabStripEntry<TTab> {
  readonly tab: TTab;
  readonly tabIndex: number;
}

export type TabStripRenderItem<TTab> =
  | {
      readonly kind: 'ungrouped-tab';
      readonly tab: TTab;
      readonly tabIndex: number;
    }
  | {
      readonly kind: 'group';
      readonly group: TabGroup;
      readonly entries: readonly TabStripEntry<TTab>[];
      readonly hasActiveTab: boolean;
    };

let tabGroupCounter = 0;

export function generateTabGroupId(existingIds?: ReadonlySet<string>): string {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    tabGroupCounter += 1;
    const candidate = `tgrp-${Date.now().toString(36)}-${tabGroupCounter.toString(36)}`;
    if (!existingIds || !existingIds.has(candidate)) {
      return candidate;
    }
  }
  return `tgrp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Picks the first unused color token from the 6 semantic group tokens,
 * cycling deterministically once all 6 are in use.
 */
export function pickNextTabGroupColor(existingGroups: readonly TabGroup[]): TabGroupColorToken {
  const used = new Set<TabGroupColorToken>(existingGroups.map((g) => g.colorToken));
  for (const token of TAB_GROUP_COLOR_TOKENS) {
    if (!used.has(token)) {
      return token;
    }
  }
  return TAB_GROUP_COLOR_TOKENS[existingGroups.length % TAB_GROUP_COLOR_TOKENS.length];
}

/**
 * Removes any group that no longer has at least one member tab,
 * preserving the relative order of remaining groups.
 */
export function pruneEmptyTabGroups<TTab>(
  tabs: readonly TTab[],
  tabGroups: readonly TabGroup[],
  adapter: TabGroupAdapter<TTab>,
): readonly TabGroup[] {
  if (tabGroups.length === 0) return tabGroups;
  const occupiedIds = new Set<string>();
  for (const tab of tabs) {
    const groupId = adapter.getGroupId(tab);
    if (groupId) occupiedIds.add(groupId);
  }
  const filtered = tabGroups.filter((group) => occupiedIds.has(group.id));
  return filtered.length === tabGroups.length ? tabGroups : filtered;
}

/**
 * Normalizes a tab collection so:
 * 1. Tabs referencing unknown groups have their groupId cleared.
 * 2. All tabs belonging to the same group are contiguous (anchored at the group's first occurrence).
 * 3. Empty groups are removed.
 */
export function normalizeContiguousGroupedTabs<TTab>(
  state: TabCollectionState<TTab>,
  adapter: TabGroupAdapter<TTab>,
): TabCollectionState<TTab> {
  const validGroupIds = new Set(state.tabGroups.map((group) => group.id));

  const sanitizedTabs = state.tabs.map((tab) => {
    const groupId = adapter.getGroupId(tab);
    if (groupId && !validGroupIds.has(groupId)) {
      return adapter.withGroupId(tab, undefined);
    }
    return tab;
  });

  const emittedGroups = new Set<string>();
  const orderedTabs: TTab[] = [];

  for (const tab of sanitizedTabs) {
    const groupId = adapter.getGroupId(tab);
    if (!groupId) {
      orderedTabs.push(tab);
      continue;
    }
    if (emittedGroups.has(groupId)) {
      continue;
    }
    emittedGroups.add(groupId);
    for (const candidate of sanitizedTabs) {
      if (adapter.getGroupId(candidate) === groupId) {
        orderedTabs.push(candidate);
      }
    }
  }

  const nextGroups = pruneEmptyTabGroups(orderedTabs, state.tabGroups, adapter);
  return {
    tabs: orderedTabs,
    tabGroups: nextGroups,
  };
}

/**
 * Creates a new tab group containing the target tab.
 * If the tab belonged to an existing group, it is moved immediately after that
 * group's remaining tabs so the old group stays contiguous.
 */
export function createTabGroupForTab<TTab>(
  state: TabCollectionState<TTab>,
  tabId: string,
  options: CreateTabGroupOptions,
  adapter: TabGroupAdapter<TTab>,
): CreateTabGroupResult<TTab> {
  const sourceIndex = state.tabs.findIndex((tab) => adapter.getId(tab) === tabId);
  if (sourceIndex === -1) {
    return { state, group: null };
  }

  const existingIds = new Set(state.tabGroups.map((group) => group.id));
  const id = options.id && !existingIds.has(options.id)
    ? options.id
    : generateTabGroupId(existingIds);
  const trimmedTitle = options.title.trim() || 'Group';
  const colorToken = options.colorToken ?? pickNextTabGroupColor(state.tabGroups);

  const newGroup: TabGroup = {
    id,
    title: trimmedTitle,
    colorToken,
    collapsed: false,
  };

  const targetTab = state.tabs[sourceIndex];
  const previousGroupId = adapter.getGroupId(targetTab);
  const updatedTab = adapter.withGroupId(targetTab, newGroup.id);

  let nextTabs: TTab[];
  if (!previousGroupId) {
    nextTabs = state.tabs.map((tab, idx) => (idx === sourceIndex ? updatedTab : tab));
  } else {
    const withoutTarget = state.tabs.filter((_, idx) => idx !== sourceIndex);
    let lastPrevGroupIdx = -1;
    for (let i = 0; i < withoutTarget.length; i += 1) {
      if (adapter.getGroupId(withoutTarget[i]) === previousGroupId) {
        lastPrevGroupIdx = i;
      }
    }
    const insertIdx = lastPrevGroupIdx >= 0 ? lastPrevGroupIdx + 1 : sourceIndex;
    nextTabs = [
      ...withoutTarget.slice(0, insertIdx),
      updatedTab,
      ...withoutTarget.slice(insertIdx),
    ];
  }

  const nextGroups = pruneEmptyTabGroups(nextTabs, [...state.tabGroups, newGroup], adapter);
  return {
    state: {
      tabs: nextTabs,
      tabGroups: nextGroups,
    },
    group: newGroup,
  };
}

/**
 * Adds or moves a tab into an existing group, placing it at the end of the
 * target group's contiguous span and pruning its previous group if emptied.
 */
export function addTabToGroup<TTab>(
  state: TabCollectionState<TTab>,
  tabId: string,
  targetGroupId: string,
  adapter: TabGroupAdapter<TTab>,
): TabCollectionState<TTab> {
  const targetGroup = state.tabGroups.find((group) => group.id === targetGroupId);
  if (!targetGroup) return state;

  const sourceIndex = state.tabs.findIndex((tab) => adapter.getId(tab) === tabId);
  if (sourceIndex === -1) return state;

  const sourceTab = state.tabs[sourceIndex];
  if (adapter.getGroupId(sourceTab) === targetGroupId) {
    return state;
  }

  const updatedTab = adapter.withGroupId(sourceTab, targetGroupId);
  const withoutSource = state.tabs.filter((_, idx) => idx !== sourceIndex);

  let lastTargetIdx = -1;
  for (let i = 0; i < withoutSource.length; i += 1) {
    if (adapter.getGroupId(withoutSource[i]) === targetGroupId) {
      lastTargetIdx = i;
    }
  }

  const insertIdx = lastTargetIdx >= 0 ? lastTargetIdx + 1 : Math.min(sourceIndex, withoutSource.length);
  const nextTabs = [
    ...withoutSource.slice(0, insertIdx),
    updatedTab,
    ...withoutSource.slice(insertIdx),
  ];

  const nextGroups = pruneEmptyTabGroups(nextTabs, state.tabGroups, adapter);
  return {
    tabs: nextTabs,
    tabGroups: nextGroups,
  };
}

/**
 * Removes a tab from its current group and positions it immediately after the
 * group's remaining tabs so the group remains contiguous.
 */
export function removeTabFromGroup<TTab>(
  state: TabCollectionState<TTab>,
  tabId: string,
  adapter: TabGroupAdapter<TTab>,
): TabCollectionState<TTab> {
  const sourceIndex = state.tabs.findIndex((tab) => adapter.getId(tab) === tabId);
  if (sourceIndex === -1) return state;

  const sourceTab = state.tabs[sourceIndex];
  const previousGroupId = adapter.getGroupId(sourceTab);
  if (!previousGroupId) return state;

  const updatedTab = adapter.withGroupId(sourceTab, undefined);
  const withoutSource = state.tabs.filter((_, idx) => idx !== sourceIndex);

  let lastGroupIdx = -1;
  for (let i = 0; i < withoutSource.length; i += 1) {
    if (adapter.getGroupId(withoutSource[i]) === previousGroupId) {
      lastGroupIdx = i;
    }
  }

  const insertIdx = lastGroupIdx >= 0 ? lastGroupIdx + 1 : Math.min(sourceIndex, withoutSource.length);
  const nextTabs = [
    ...withoutSource.slice(0, insertIdx),
    updatedTab,
    ...withoutSource.slice(insertIdx),
  ];
  const nextGroups = pruneEmptyTabGroups(nextTabs, state.tabGroups, adapter);

  return {
    tabs: nextTabs,
    tabGroups: nextGroups,
  };
}

/**
 * Toggles a group's collapsed state. Per Q2, collapsing a group that contains
 * the active tab preserves the active tab and canvas without switching tabs.
 */
export function toggleTabGroupCollapsed<TTab>(
  state: TabCollectionState<TTab>,
  groupId: string,
): TabCollectionState<TTab> {
  let changed = false;
  const nextGroups = state.tabGroups.map((group) => {
    if (group.id !== groupId) return group;
    changed = true;
    return { ...group, collapsed: !group.collapsed };
  });
  return changed ? { tabs: state.tabs, tabGroups: nextGroups } : state;
}

/**
 * Ensures a group is expanded (collapsed: false). Used when explicitly focusing
 * an existing tab inside a collapsed group from the project tree or batch list.
 */
export function expandTabGroup<TTab>(
  state: TabCollectionState<TTab>,
  groupId: string | undefined,
): TabCollectionState<TTab> {
  if (!groupId) return state;
  let changed = false;
  const nextGroups = state.tabGroups.map((group) => {
    if (group.id !== groupId || !group.collapsed) return group;
    changed = true;
    return { ...group, collapsed: false };
  });
  return changed ? { tabs: state.tabs, tabGroups: nextGroups } : state;
}

export function renameTabGroup<TTab>(
  state: TabCollectionState<TTab>,
  groupId: string,
  nextTitle: string,
): TabCollectionState<TTab> {
  const trimmed = nextTitle.trim();
  if (!trimmed) return state;
  let changed = false;
  const nextGroups = state.tabGroups.map((group) => {
    if (group.id !== groupId || group.title === trimmed) return group;
    changed = true;
    return { ...group, title: trimmed };
  });
  return changed ? { tabs: state.tabs, tabGroups: nextGroups } : state;
}

export function recolorTabGroup<TTab>(
  state: TabCollectionState<TTab>,
  groupId: string,
  colorToken: TabGroupColorToken,
): TabCollectionState<TTab> {
  let changed = false;
  const nextGroups = state.tabGroups.map((group) => {
    if (group.id !== groupId || group.colorToken === colorToken) return group;
    changed = true;
    return { ...group, colorToken };
  });
  return changed ? { tabs: state.tabs, tabGroups: nextGroups } : state;
}

/**
 * Dissolves a group while keeping all its member tabs in place.
 */
export function ungroupTabGroup<TTab>(
  state: TabCollectionState<TTab>,
  groupId: string,
  adapter: TabGroupAdapter<TTab>,
): TabCollectionState<TTab> {
  if (!state.tabGroups.some((group) => group.id === groupId)) {
    return state;
  }
  const nextTabs = state.tabs.map((tab) =>
    adapter.getGroupId(tab) === groupId ? adapter.withGroupId(tab, undefined) : tab,
  );
  const nextGroups = state.tabGroups.filter((group) => group.id !== groupId);
  return {
    tabs: nextTabs,
    tabGroups: nextGroups,
  };
}

/**
 * Reorders a dragged tab to `targetIndex` (0..tabs.length - 1, final index in
 * the post-removal array) and optionally assigns it into or out of a group.
 *
 * Contiguity rules:
 * - When `targetGroupId` is a valid existing group with remaining members, the
 *   insertion index is clamped to that group's contiguous span `[first, last + 1]`.
 * - When `targetGroupId` is `undefined` (ungrouped) and `targetIndex` falls
 *   strictly between two members of the same group, the insertion index snaps
 *   to the nearest boundary of that group so the group is never split.
 * - Any group left empty after moving its last tab out is automatically pruned.
 */
export function reorderTabsInCollection<TTab>(
  state: TabCollectionState<TTab>,
  draggedTabId: string,
  targetIndex: number,
  targetGroupId: string | undefined,
  adapter: TabGroupAdapter<TTab>,
): TabCollectionState<TTab> {
  const sourceIndex = state.tabs.findIndex((tab) => adapter.getId(tab) === draggedTabId);
  if (sourceIndex === -1) return state;

  const draggedTab = state.tabs[sourceIndex];
  const sourceGroupId = adapter.getGroupId(draggedTab);
  const validTargetGroupId =
    targetGroupId && state.tabGroups.some((group) => group.id === targetGroupId)
      ? targetGroupId
      : undefined;

  const remaining = state.tabs.filter((_, idx) => idx !== sourceIndex);
  let clampedIndex = Math.max(0, Math.min(Math.round(targetIndex), remaining.length));

  if (validTargetGroupId) {
    let firstGroupIdx = -1;
    let lastGroupIdx = -1;
    for (let i = 0; i < remaining.length; i += 1) {
      if (adapter.getGroupId(remaining[i]) === validTargetGroupId) {
        if (firstGroupIdx === -1) firstGroupIdx = i;
        lastGroupIdx = i;
      }
    }
    if (firstGroupIdx !== -1) {
      clampedIndex = Math.max(firstGroupIdx, Math.min(clampedIndex, lastGroupIdx + 1));
    }
  } else if (clampedIndex > 0 && clampedIndex < remaining.length) {
    const leftGroup = adapter.getGroupId(remaining[clampedIndex - 1]);
    const rightGroup = adapter.getGroupId(remaining[clampedIndex]);
    if (leftGroup && leftGroup === rightGroup) {
      // Prevent an ungrouped tab from splitting an existing contiguous group.
      let firstIdx = clampedIndex - 1;
      while (firstIdx > 0 && adapter.getGroupId(remaining[firstIdx - 1]) === leftGroup) {
        firstIdx -= 1;
      }
      let lastIdx = clampedIndex;
      while (
        lastIdx + 1 < remaining.length &&
        adapter.getGroupId(remaining[lastIdx + 1]) === leftGroup
      ) {
        lastIdx += 1;
      }
      const distToStart = clampedIndex - firstIdx;
      const distToEnd = lastIdx + 1 - clampedIndex;
      clampedIndex = distToStart <= distToEnd ? firstIdx : lastIdx + 1;
    }
  }

  if (clampedIndex === sourceIndex && validTargetGroupId === sourceGroupId) {
    return state;
  }

  const updatedTab =
    validTargetGroupId === sourceGroupId
      ? draggedTab
      : adapter.withGroupId(draggedTab, validTargetGroupId);

  const nextTabs = [
    ...remaining.slice(0, clampedIndex),
    updatedTab,
    ...remaining.slice(clampedIndex),
  ];

  // If moving an existing 1-tab group across an ungrouped boundary or another group,
  // normalizeContiguousGroupedTabs ensures no split groups can occur.
  const normalized = normalizeContiguousGroupedTabs(
    {
      tabs: nextTabs,
      tabGroups: state.tabGroups,
    },
    adapter,
  );

  // If nothing actually changed in order or group membership, return original ref.
  if (
    normalized.tabs.length === state.tabs.length &&
    normalized.tabGroups.length === state.tabGroups.length &&
    normalized.tabs.every(
      (tab, idx) =>
        adapter.getId(tab) === adapter.getId(state.tabs[idx]) &&
        adapter.getGroupId(tab) === adapter.getGroupId(state.tabs[idx]),
    )
  ) {
    return state;
  }

  return normalized;
}

/**
 * Returns only tabs that are currently visible in the tab bar
 * (excludes tabs belonging to a collapsed group).
 */
export function getVisibleTabs<TTab>(
  tabs: readonly TTab[],
  tabGroups: readonly TabGroup[],
  adapter: TabGroupAdapter<TTab>,
): readonly TTab[] {
  if (tabGroups.length === 0) return tabs;
  const collapsedIds = new Set<string>();
  for (const group of tabGroups) {
    if (group.collapsed) collapsedIds.add(group.id);
  }
  if (collapsedIds.size === 0) return tabs;
  return tabs.filter((tab) => {
    const groupId = adapter.getGroupId(tab);
    return !groupId || !collapsedIds.has(groupId);
  });
}

/**
 * Resolves the next/previous visible tab ID for tablist ArrowLeft/ArrowRight
 * navigation. Automatically skips tabs in collapsed groups and clamps at the
 * start and end without wrapping (Q4).
 */
export function resolveAdjacentVisibleTabId<TTab>(
  tabs: readonly TTab[],
  tabGroups: readonly TabGroup[],
  currentTabId: string | null,
  direction: 'prev' | 'next',
  adapter: TabGroupAdapter<TTab>,
): string | null {
  const visible = getVisibleTabs(tabs, tabGroups, adapter);
  if (visible.length === 0) return null;

  if (!currentTabId) {
    return direction === 'next'
      ? adapter.getId(visible[0])
      : adapter.getId(visible[visible.length - 1]);
  }

  const visibleIndex = visible.findIndex((tab) => adapter.getId(tab) === currentTabId);
  if (visibleIndex !== -1) {
    const nextIndex = direction === 'next' ? visibleIndex + 1 : visibleIndex - 1;
    if (nextIndex < 0 || nextIndex >= visible.length) {
      return null;
    }
    return adapter.getId(visible[nextIndex]);
  }

  // Current tab is hidden inside a collapsed group: step to the nearest visible
  // neighbor in the requested direction without wrapping.
  const rawIndex = tabs.findIndex((tab) => adapter.getId(tab) === currentTabId);
  if (rawIndex === -1) return null;

  const visibleIds = new Set(visible.map((tab) => adapter.getId(tab)));
  if (direction === 'next') {
    for (let i = rawIndex + 1; i < tabs.length; i += 1) {
      const id = adapter.getId(tabs[i]);
      if (visibleIds.has(id)) return id;
    }
    return null;
  }

  for (let i = rawIndex - 1; i >= 0; i -= 1) {
    const id = adapter.getId(tabs[i]);
    if (visibleIds.has(id)) return id;
  }
  return null;
}

/**
 * Groups contiguous tabs into ordered strip render blocks for `WorkspaceTabBar`.
 */
export function buildTabStripRenderItems<TTab>(
  tabs: readonly TTab[],
  tabGroups: readonly TabGroup[],
  activeTabId: string | null,
  adapter: TabGroupAdapter<TTab>,
): readonly TabStripRenderItem<TTab>[] {
  const groupById = new Map<string, TabGroup>();
  for (const group of tabGroups) {
    groupById.set(group.id, group);
  }

  const items: TabStripRenderItem<TTab>[] = [];
  let index = 0;

  while (index < tabs.length) {
    const tab = tabs[index];
    const groupId = adapter.getGroupId(tab);
    const group = groupId ? groupById.get(groupId) : undefined;

    if (!group) {
      items.push({
        kind: 'ungrouped-tab',
        tab,
        tabIndex: index,
      });
      index += 1;
      continue;
    }

    const entries: TabStripEntry<TTab>[] = [];
    let hasActiveTab = false;
    while (index < tabs.length && adapter.getGroupId(tabs[index]) === group.id) {
      const member = tabs[index];
      entries.push({ tab: member, tabIndex: index });
      if (activeTabId !== null && adapter.getId(member) === activeTabId) {
        hasActiveTab = true;
      }
      index += 1;
    }

    items.push({
      kind: 'group',
      group,
      entries,
      hasActiveTab,
    });
  }

  return items;
}
