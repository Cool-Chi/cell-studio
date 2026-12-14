import { describe, expect, it } from 'vitest';
import {
  TOUCH_TAB_DRAG_ARM_MS,
  TOUCH_TAB_HOLD_TOLERANCE_PX,
  TOUCH_TAB_MENU_HOLD_MS,
  classifyTouchHoldProgress,
  resolveTabDropTarget,
  type TabDragSlot,
} from '../../src/motion/useTabDragReorder';

describe('motion/useTabDragReorder pure helpers', () => {
  it('classifies Q1 dual-stage touch long-press accurately (250ms drag arm vs 750ms menu)', () => {
    expect(TOUCH_TAB_DRAG_ARM_MS).toBe(250);
    expect(TOUCH_TAB_MENU_HOLD_MS).toBe(750);

    // Before 250ms: small movement stays pending, larger movement yields to native scroll
    expect(classifyTouchHoldProgress(120, 3)).toBe('pending');
    expect(classifyTouchHoldProgress(120, TOUCH_TAB_HOLD_TOLERANCE_PX + 2)).toBe('cancel-scroll');

    // Between 250ms and 750ms: stationary is armed, movement transitions to drag
    expect(classifyTouchHoldProgress(260, 2)).toBe('armed');
    expect(classifyTouchHoldProgress(300, TOUCH_TAB_HOLD_TOLERANCE_PX + 1)).toBe('start-drag');

    // At or past 750ms stationary: opens tab grouping menu
    expect(classifyTouchHoldProgress(750, 4)).toBe('open-menu');
    expect(classifyTouchHoldProgress(900, 0)).toBe('open-menu');
  });

  it('resolves drop targets for ungrouped reordering, dragging into expanded/collapsed groups, and dragging out of groups', () => {
    const slots: readonly TabDragSlot[] = [
      { kind: 'tab', tabId: 't0', tabIndex: 0, left: 0, width: 100 },
      {
        kind: 'group-header',
        groupId: 'g1',
        groupColorToken: 'group-1',
        collapsed: false,
        firstTabIndex: 1,
        lastTabIndex: 2,
        left: 100,
        width: 80,
      },
      {
        kind: 'tab',
        tabId: 't1',
        tabIndex: 1,
        groupId: 'g1',
        groupColorToken: 'group-1',
        left: 180,
        width: 100,
      },
      {
        kind: 'tab',
        tabId: 't2',
        tabIndex: 2,
        groupId: 'g1',
        groupColorToken: 'group-1',
        left: 280,
        width: 100,
      },
      {
        kind: 'group-header',
        groupId: 'g2',
        groupColorToken: 'group-3',
        collapsed: true,
        firstTabIndex: 3,
        lastTabIndex: 4,
        left: 380,
        width: 100,
      },
    ];

    // Drag ungrouped t0 onto right half of expanded group g1 header -> inserts at start of g1
    const intoG1Start = resolveTabDropTarget(160, slots, 't0');
    expect(intoG1Start?.targetGroupId).toBe('g1');
    expect(intoG1Start?.targetIndex).toBe(0);
    expect(intoG1Start?.indicatorColorToken).toBe('group-1');

    // Drag ungrouped t0 onto left half of t2 inside g1 -> inserts between t1 and t2 inside g1
    const intoG1Mid = resolveTabDropTarget(300, slots, 't0');
    expect(intoG1Mid?.targetGroupId).toBe('g1');
    expect(intoG1Mid?.targetIndex).toBe(1);

    // Drag grouped t1 past far-right edge of t2 -> exits g1 as ungrouped after g1
    const outOfG1Right = resolveTabDropTarget(375, slots, 't1');
    expect(outOfG1Right?.targetGroupId).toBeUndefined();
    expect(outOfG1Right?.targetIndex).toBe(2);

    // Drag ungrouped t0 onto center of collapsed group g2 header -> drops into g2
    const intoCollapsedG2 = resolveTabDropTarget(430, slots, 't0');
    expect(intoCollapsedG2?.targetGroupId).toBe('g2');
    expect(intoCollapsedG2?.indicatorColorToken).toBe('group-3');

    // Drag ungrouped t0 past right edge of collapsed g2 -> stays ungrouped after g2
    const afterCollapsedG2 = resolveTabDropTarget(490, slots, 't0');
    expect(afterCollapsedG2?.targetGroupId).toBeUndefined();
  });
});
