import { createElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkspaceTabBar } from '../../src/components/WorkspaceTabBar';
import { computePopoverCoords } from '../../src/components/WorkspaceTabGroupMenus';
import { MAX_WORKSPACE_TABS } from '../../src/hooks';
import {
  computeCompensatedScrollLeft,
  useExpandingTabs,
} from '../../src/motion/useExpandingTabs';
import {
  act,
  installTestDomGlobals,
  renderHook,
  renderReactTree,
  uninstallTestDomGlobals,
} from '../helpers/reactHookHarness';

const NOOP = (): void => {};

function getElementReactProps(node: unknown): Record<string, unknown> | null {
  const record = node as Record<string, unknown> | null;
  if (!record) return null;
  for (const key of Object.keys(record)) {
    if (key.startsWith('__reactProps$')) {
      return (record[key] as Record<string, unknown>) ?? null;
    }
  }
  return null;
}

describe('motion/useExpandingTabs scroll anchor stability & popover viewport clamping', () => {
  beforeEach(() => {
    installTestDomGlobals();
  });

  afterEach(() => {
    uninstallTestDomGlobals();
  });

  it('clamps computeCompensatedScrollLeft within [0, scrollWidth - clientWidth]', () => {
    // Expanding group shifts header 120px right -> scrollLeft advances by +120
    expect(computeCompensatedScrollLeft(200, 150, 270, 400, 1200)).toBe(320);

    // Collapsing group shifts header 90px left -> scrollLeft retreats by -90
    expect(computeCompensatedScrollLeft(200, 240, 150, 400, 1200)).toBe(110);

    // Clamps at 0 when delta pushes below start
    expect(computeCompensatedScrollLeft(40, 240, 100, 400, 1200)).toBe(0);

    // Clamps at maxScroll (scrollWidth - clientWidth) when delta pushes past end
    expect(computeCompensatedScrollLeft(750, 100, 300, 400, 1200)).toBe(800);

    // Non-overflowing strip always clamps to 0
    expect(computeCompensatedScrollLeft(0, 100, 200, 600, 500)).toBe(0);

    // Non-finite input safely degrades to 0
    expect(computeCompensatedScrollLeft(Number.NaN, 0, 10, 400, 1200)).toBe(0);
  });

  it('clamps computePopoverCoords cleanly inside viewport edges', () => {
    // Near bottom-right corner on 1024x768 viewport: clamps left and flips above anchor
    const bottomRight = computePopoverCoords(
      { left: 980, right: 1010, top: 720, bottom: 750, width: 30, height: 30 },
      240,
      200,
      1024,
      768,
    );
    expect(bottomRight.left).toBe(1024 - 240 - 8);
    expect(bottomRight.top).toBe(720 - 200 - 4);

    // Near top-left corner: clamps to 8px margin
    const topLeft = computePopoverCoords(
      { left: -20, right: 0, top: 2, bottom: 10, width: 20, height: 8 },
      240,
      200,
      1024,
      768,
    );
    expect(topLeft.left).toBe(8);
    expect(topLeft.top).toBe(14);
  });

  it('triggers auto-scroll strictly when activeTabId changes and preserves manual scrollLeft when only orderKey changes', async () => {
    // FakeWindow.matchMedia returns matches:true (reducedMotion = true) so scroll writes happen synchronously
    const scrollEl = document.createElement('div') as unknown as HTMLDivElement & {
      scrollLeft: number;
      clientWidth: number;
      scrollWidth: number;
    };
    scrollEl.scrollLeft = 0;
    scrollEl.clientWidth = 300;
    scrollEl.scrollWidth = 1000;

    const makeTabEl = (offsetLeft: number, offsetWidth = 100): HTMLElement =>
      ({
        offsetLeft,
        offsetWidth,
        style: {},
      }) as unknown as HTMLElement;

    const elT1 = makeTabEl(0);
    const elT2 = makeTabEl(100);
    const elT5 = makeTabEl(700);

    const mounted = await renderHook(
      (props: { readonly tabIds: readonly string[]; readonly activeTabId: string | null }) =>
        useExpandingTabs(props),
      {
        initialProps: { tabIds: ['t1', 't2', 't5'], activeTabId: 't1' },
      },
    );

    // Attach mock scroll container and tabs, then re-render once to register
    (mounted.result.current.scrollRef as { current: HTMLDivElement | null }).current = scrollEl;
    mounted.result.current.registerTab('t1', elT1);
    mounted.result.current.registerTab('t2', elT2);
    mounted.result.current.registerTab('t5', elT5);

    // User manually scrolls horizontally to inspect tabs far right (scrollLeft = 450)
    // while activeTabId remains 't1' (off-screen to the left at offsetLeft=0).
    scrollEl.scrollLeft = 450;

    // Expanding/collapsing a group changes visible tabIds (orderKey) WITHOUT changing activeTabId:
    // scrollLeft MUST remain at 450 instead of jumping back to t1 (0).
    await mounted.rerender({ tabIds: ['t1', 't2', 't3', 't4', 't5'], activeTabId: 't1' });
    expect(scrollEl.scrollLeft).toBe(450);

    // Switching activeTabId to 't5' (offsetLeft=700, off-screen to the right of [450, 750])
    // MUST scroll active tab into view with 28px breathing margin.
    await mounted.rerender({ tabIds: ['t1', 't2', 't3', 't4', 't5'], activeTabId: 't5' });
    expect(scrollEl.scrollLeft).toBe(700 + 100 - 300 + 28);

    await mounted.unmount();
  });

  it('compensates scrollLeft in WorkspaceTabBar when toggling a group header so the header stays anchored', async () => {
    let headerRectLeft = 180;

    function ScrollAnchorHarness() {
      const [collapsed, setCollapsed] = useState(true);
      return createElement(WorkspaceTabBar, {
        viewMode: '3d',
        tabs: [
          { id: 't1', formula: 'CsPbBr3', sourceLabel: 'A', isDirty: false, isActive: true },
          { id: 't2', formula: 'Mg2', sourceLabel: 'B', isDirty: false, isActive: false, groupId: 'g1' },
          { id: 't3', formula: 'Si8', sourceLabel: 'C', isDirty: false, isActive: false, groupId: 'g1' },
        ],
        tabGroups: [
          { id: 'g1', title: 'Series', colorToken: 'group-1', collapsed },
        ],
        maxTabs: MAX_WORKSPACE_TABS,
        canAddTab: true,
        onSelectTab: NOOP,
        onCloseTab: NOOP,
        onNewTab: NOOP,
        onDuplicateTab: NOOP,
        onToggleTabGroupCollapsed: () => {
          // Simulate layout shifting the group header +60px when expanding
          headerRectLeft = collapsed ? 240 : 180;
          setCollapsed((prev) => !prev);
        },
      });
    }

    const mounted = await renderReactTree(createElement(ScrollAnchorHarness));
    const scrollEl = mounted.container.querySelector('[role="tablist"]') as unknown as {
      scrollLeft: number;
      clientWidth: number;
      scrollWidth: number;
    };
    scrollEl.scrollLeft = 200;
    scrollEl.clientWidth = 300;
    scrollEl.scrollWidth = 1000;

    const headerEl = mounted.container.querySelector(
      '[data-testid="tab-group-header-g1"]',
    ) as unknown as { getBoundingClientRect: () => DOMRect };
    headerEl.getBoundingClientRect = () =>
      ({
        x: headerRectLeft,
        y: 0,
        left: headerRectLeft,
        top: 0,
        right: headerRectLeft + 100,
        bottom: 32,
        width: 100,
        height: 32,
        toJSON: () => ({}),
      }) as DOMRect;

    const toggleBtn = mounted.container.querySelector('[data-testid="tab-group-toggle-g1"]');
    await act(async () => {
      (getElementReactProps(toggleBtn)?.onClick as (() => void) | undefined)?.();
    });

    // beforeLeft=180, afterLeft=240 -> delta=+60 -> scrollLeft advances from 200 to 260
    expect(scrollEl.scrollLeft).toBe(260);

    await mounted.unmount();
  });
});
