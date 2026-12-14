import { describe, expect, it } from 'vitest';
import {
  TAB_GROUP_COLOR_TOKENS,
  addTabToGroup,
  buildTabStripRenderItems,
  createTabGroupForTab,
  expandTabGroup,
  getVisibleTabs,
  normalizeContiguousGroupedTabs,
  pickNextTabGroupColor,
  recolorTabGroup,
  removeTabFromGroup,
  renameTabGroup,
  reorderTabsInCollection,
  resolveAdjacentVisibleTabId,
  toggleTabGroupCollapsed,
  ungroupTabGroup,
  type TabCollectionState,
  type TabGroupAdapter,
} from '../../src/hooks/tabGroups';

interface TestTab {
  readonly id: string;
  readonly groupId?: string;
}

const ADAPTER: TabGroupAdapter<TestTab> = {
  getId: (tab) => tab.id,
  getGroupId: (tab) => tab.groupId,
  withGroupId: (tab, groupId) => {
    if (groupId === undefined) {
      if (tab.groupId === undefined) return tab;
      return { id: tab.id };
    }
    return { id: tab.id, groupId };
  },
};

function makeState(ids: readonly string[]): TabCollectionState<TestTab> {
  return {
    tabs: ids.map((id) => ({ id })),
    tabGroups: [],
  };
}

describe('hooks/tabGroups shared headless engine', () => {
  it('cycles unused semantic color tokens before wrapping', () => {
    const groups = TAB_GROUP_COLOR_TOKENS.slice(0, 5).map((colorToken, i) => ({
      id: `g-${i}`,
      title: `G${i}`,
      colorToken,
      collapsed: false,
    }));
    expect(pickNextTabGroupColor([])).toBe('group-1');
    expect(pickNextTabGroupColor(groups)).toBe('group-6');

    const allSix = [
      ...groups,
      { id: 'g-5', title: 'G5', colorToken: 'group-6' as const, collapsed: false },
    ];
    expect(pickNextTabGroupColor(allSix)).toBe('group-1');
  });

  it('normalizes non-contiguous grouped tabs and removes dangling group references', () => {
    const raw: TabCollectionState<TestTab> = {
      tabs: [
        { id: 't1', groupId: 'g1' },
        { id: 't2', groupId: 'missing' },
        { id: 't3', groupId: 'g1' },
        { id: 't4' },
      ],
      tabGroups: [
        { id: 'g1', title: 'Alpha', colorToken: 'group-1', collapsed: false },
        { id: 'g-empty', title: 'Empty', colorToken: 'group-2', collapsed: false },
      ],
    };

    const normalized = normalizeContiguousGroupedTabs(raw, ADAPTER);
    expect(normalized.tabs.map((t) => t.id)).toEqual(['t1', 't3', 't2', 't4']);
    expect(normalized.tabs.find((t) => t.id === 't2')?.groupId).toBeUndefined();
    expect(normalized.tabGroups.map((g) => g.id)).toEqual(['g1']);
  });

  it('reorders tabs within strip, into groups, out of groups, and prevents ungrouped tabs from splitting a group', () => {
    let state = makeState(['a', 'b', 'c', 'd', 'e']);
    const c1 = createTabGroupForTab(state, 'b', { id: 'g1', title: 'G1' }, ADAPTER);
    state = addTabToGroup(c1.state, 'c', 'g1', ADAPTER);
    expect(state.tabs.map((t) => `${t.id}:${t.groupId ?? '-'}`)).toEqual([
      'a:-',
      'b:g1',
      'c:g1',
      'd:-',
      'e:-',
    ]);

    // Drag ungrouped 'e' into 'g1' at index 2 (between b and c)
    state = reorderTabsInCollection(state, 'e', 2, 'g1', ADAPTER);
    expect(state.tabs.map((t) => `${t.id}:${t.groupId ?? '-'}`)).toEqual([
      'a:-',
      'b:g1',
      'e:g1',
      'c:g1',
      'd:-',
    ]);

    // Drag grouped 'e' out of 'g1' to the end as ungrouped
    state = reorderTabsInCollection(state, 'e', 4, undefined, ADAPTER);
    expect(state.tabs.map((t) => `${t.id}:${t.groupId ?? '-'}`)).toEqual([
      'a:-',
      'b:g1',
      'c:g1',
      'd:-',
      'e:-',
    ]);

    // Attempting to drop ungrouped 'a' strictly between 'b:g1' and 'c:g1' snaps to boundary so g1 stays contiguous
    const snapped = reorderTabsInCollection(state, 'a', 1, undefined, ADAPTER);
    const g1Indices = snapped.tabs
      .map((t, i) => (t.groupId === 'g1' ? i : -1))
      .filter((i) => i >= 0);
    expect(g1Indices[1]! - g1Indices[0]!).toBe(1);

    // Dragging the only remaining tab out of a group auto-prunes that group
    const c2 = createTabGroupForTab(state, 'd', { id: 'g2', title: 'Solo' }, ADAPTER);
    const draggedOut = reorderTabsInCollection(c2.state, 'd', 0, undefined, ADAPTER);
    expect(draggedOut.tabGroups.some((g) => g.id === 'g2')).toBe(false);
    expect(draggedOut.tabs[0]).toEqual({ id: 'd' });
  });

  it('skips collapsed group tabs and clamps at start/end without wrap-around in resolveAdjacentVisibleTabId (Q4)', () => {
    let state = makeState(['t1', 't2', 't3', 't4', 't5']);
    const c1 = createTabGroupForTab(state, 't2', { id: 'g1', title: 'Hidden' }, ADAPTER);
    state = addTabToGroup(c1.state, 't3', 'g1', ADAPTER);
    state = toggleTabGroupCollapsed(state, 'g1');

    expect(getVisibleTabs(state.tabs, state.tabGroups, ADAPTER).map((t) => t.id)).toEqual([
      't1',
      't4',
      't5',
    ]);

    // Clamps at first and last visible tabs
    expect(resolveAdjacentVisibleTabId(state.tabs, state.tabGroups, 't1', 'prev', ADAPTER)).toBeNull();
    expect(resolveAdjacentVisibleTabId(state.tabs, state.tabGroups, 't5', 'next', ADAPTER)).toBeNull();

    // Skips collapsed group t2/t3 in both directions
    expect(resolveAdjacentVisibleTabId(state.tabs, state.tabGroups, 't1', 'next', ADAPTER)).toBe('t4');
    expect(resolveAdjacentVisibleTabId(state.tabs, state.tabGroups, 't4', 'prev', ADAPTER)).toBe('t1');

    // When active tab is hidden inside collapsed group (Q2), stepping resolves nearest visible neighbor
    expect(resolveAdjacentVisibleTabId(state.tabs, state.tabGroups, 't2', 'next', ADAPTER)).toBe('t4');
    expect(resolveAdjacentVisibleTabId(state.tabs, state.tabGroups, 't2', 'prev', ADAPTER)).toBe('t1');
  });

  it('builds contiguous render blocks with accurate active-inside flags and supports CRUD operations', () => {
    let state = makeState(['t1', 't2', 't3']);
    const c1 = createTabGroupForTab(state, 't1', { id: 'g1', title: 'Bulk' }, ADAPTER);
    state = addTabToGroup(c1.state, 't2', 'g1', ADAPTER);
    state = renameTabGroup(state, 'g1', 'Supercells');
    state = recolorTabGroup(state, 'g1', 'group-3');
    state = toggleTabGroupCollapsed(state, 'g1');

    const blocks = buildTabStripRenderItems(state.tabs, state.tabGroups, 't2', ADAPTER);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]?.kind).toBe('group');
    if (blocks[0]?.kind === 'group') {
      expect(blocks[0].group.title).toBe('Supercells');
      expect(blocks[0].group.colorToken).toBe('group-3');
      expect(blocks[0].group.collapsed).toBe(true);
      expect(blocks[0].hasActiveTab).toBe(true);
      expect(blocks[0].entries.map((e) => e.tab.id)).toEqual(['t1', 't2']);
    }

    state = expandTabGroup(state, 'g1');
    expect(state.tabGroups[0]?.collapsed).toBe(false);

    state = removeTabFromGroup(state, 't1', ADAPTER);
    expect(state.tabs.map((t) => `${t.id}:${t.groupId ?? '-'}`)).toEqual(['t2:g1', 't1:-', 't3:-']);

    state = ungroupTabGroup(state, 'g1', ADAPTER);
    expect(state.tabGroups).toHaveLength(0);
    expect(state.tabs.every((t) => t.groupId === undefined)).toBe(true);
  });
});
