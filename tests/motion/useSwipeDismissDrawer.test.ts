import { describe, expect, it, vi } from 'vitest';
import {
  SWIPE_DRAWER_DISMISS_VELOCITY_PX_PER_MS,
  SWIPE_DRAWER_HORIZONTAL_MIN_RATIO,
  SWIPE_DRAWER_LEFT_EDGE_GUARD_PX,
  SWIPE_DRAWER_MAX_RUBBER_BAND_PX,
  SWIPE_DRAWER_SETTLE_DISMISS_MS,
  SWIPE_DRAWER_SETTLE_REBOUND_MS,
  SWIPE_DRAWER_SLOP_PX,
  SWIPE_DRAWER_VERTICAL_RATIO,
  computeDrawerDragOffset,
  computeDrawerScrimOpacity,
  computeHorizontalSwipeVelocity,
  isSwipeIgnoredTarget,
  resolveDrawerSettleDurationMs,
  resolveDrawerSwipeAxis,
  shouldDismissDrawerOnRelease,
} from '../../src/motion/useSwipeDismissDrawer';

describe('useSwipeDismissDrawer pure gesture physics', () => {
  it('uses 6px slop, locks horizontal on thumb-arc left swipes (|dx| >= |dy| * 0.85), and locks vertical when |dy| > |dx| * 1.25', () => {
    expect(SWIPE_DRAWER_SLOP_PX).toBe(6);
    expect(SWIPE_DRAWER_HORIZONTAL_MIN_RATIO).toBe(0.85);
    expect(SWIPE_DRAWER_VERTICAL_RATIO).toBe(1.25);
    expect(SWIPE_DRAWER_LEFT_EDGE_GUARD_PX).toBe(20);

    // Below 6px slop stays pending
    expect(resolveDrawerSwipeAxis(-3, 2)).toBe('pending');
    // At >= 6px displacement: thumb-arc left swipe with mild vertical drift locks horizontal
    expect(resolveDrawerSwipeAxis(-6, 5)).toBe('horizontal');
    expect(resolveDrawerSwipeAxis(-10, -11)).toBe('horizontal');
    expect(resolveDrawerSwipeAxis(-12, 6)).toBe('horizontal');
    // Steep vertical motion locks vertical so tree scroll wins
    expect(resolveDrawerSwipeAxis(-4, 10)).toBe('vertical');
    expect(resolveDrawerSwipeAxis(5, -14)).toBe('vertical');
  });

  it('allows starting a left swipe on buttons, treeitems, and scrim while excluding form inputs, sliders, and [data-no-drawer-swipe]', () => {
    const createStubTarget = (matchedTagsAndSelectors: readonly string[]): EventTarget =>
      ({
        closest: (selectorList: string) => {
          const selectors = selectorList.split(',').map((s) => s.trim());
          return selectors.some((sel) => matchedTagsAndSelectors.includes(sel)) ? ({} as Element) : null;
        },
      }) as unknown as EventTarget;

    const button = createStubTarget(['button']);
    const treeItem = createStubTarget(['div', '[role="treeitem"]']);
    const scrim = createStubTarget(['div']);

    expect(isSwipeIgnoredTarget(null)).toBe(false);
    expect(isSwipeIgnoredTarget(button)).toBe(false);
    expect(isSwipeIgnoredTarget(treeItem)).toBe(false);
    expect(isSwipeIgnoredTarget(scrim)).toBe(false);

    const input = createStubTarget(['input']);
    const slider = createStubTarget(['div', '[role="slider"]']);
    const childInsideNoSwipe = createStubTarget(['button', '[data-no-drawer-swipe]']);

    expect(isSwipeIgnoredTarget(input)).toBe(true);
    expect(isSwipeIgnoredTarget(slider)).toBe(true);
    expect(isSwipeIgnoredTarget(childInsideNoSwipe)).toBe(true);
    expect(vi.isMockFunction(isSwipeIgnoredTarget)).toBe(false);
  });

  it('tracks leftward drag 1:1 and clamps rightward rubber-band strictly <= 12px', () => {
    expect(computeDrawerDragOffset(-80, 300)).toBe(-80);
    expect(computeDrawerDragOffset(-420, 300)).toBe(-300);
    expect(computeDrawerDragOffset(0, 300)).toBe(0);

    const smallPull = computeDrawerDragOffset(15, 300);
    const hugePull = computeDrawerDragOffset(600, 300);
    expect(smallPull).toBeGreaterThan(0);
    expect(smallPull).toBeLessThan(SWIPE_DRAWER_MAX_RUBBER_BAND_PX);
    expect(hugePull).toBeLessThanOrEqual(SWIPE_DRAWER_MAX_RUBBER_BAND_PX);
    expect(hugePull).toBeGreaterThan(smallPull);
  });

  it('computes synchronized scrim opacity in [0, 1]', () => {
    expect(computeDrawerScrimOpacity(0, 300)).toBe(1);
    expect(computeDrawerScrimOpacity(8, 300)).toBe(1);
    expect(computeDrawerScrimOpacity(-150, 300)).toBe(0.5);
    expect(computeDrawerScrimOpacity(-300, 300)).toBe(0);
    expect(computeDrawerScrimOpacity(-450, 300)).toBe(0);
  });

  it('computes leftward velocity over the trailing 90ms window and zeroes stale stop-and-hold releases', () => {
    const flickSamples = [
      { x: 240, t: 100 },
      { x: 210, t: 140 },
      { x: 160, t: 180 },
    ];
    const vx = computeHorizontalSwipeVelocity(flickSamples, 190);
    expect(vx).toBeCloseTo(-1.0, 3);

    // Stop-and-hold > 100ms before pointerup yields zero velocity
    expect(computeHorizontalSwipeVelocity(flickSamples, 320)).toBe(0);
  });

  it('dismisses on >= 30% leftward distance OR flick velocity <= -0.45 px/ms, never on right pull', () => {
    // 30% of 300px = 90px
    expect(shouldDismissDrawerOnRelease(-90, 0, 300)).toBe(true);
    expect(shouldDismissDrawerOnRelease(-89, 0, 300)).toBe(false);

    // Fast leftward flick with short drag distance
    expect(
      shouldDismissDrawerOnRelease(-24, SWIPE_DRAWER_DISMISS_VELOCITY_PX_PER_MS, 300),
    ).toBe(true);
    expect(shouldDismissDrawerOnRelease(-24, -0.3, 300)).toBe(false);

    // Rightward pull never dismisses even with weird negative velocity
    expect(shouldDismissDrawerOnRelease(6, -1.2, 300)).toBe(false);
    expect(shouldDismissDrawerOnRelease(0, -1.2, 300)).toBe(false);
  });

  it('falls back to 0ms instant settle when prefers-reduced-motion is enabled', () => {
    expect(resolveDrawerSettleDurationMs(true, false)).toBe(SWIPE_DRAWER_SETTLE_DISMISS_MS);
    expect(resolveDrawerSettleDurationMs(false, false)).toBe(SWIPE_DRAWER_SETTLE_REBOUND_MS);
    expect(resolveDrawerSettleDurationMs(true, true)).toBe(0);
    expect(resolveDrawerSettleDurationMs(false, true)).toBe(0);
  });
});
