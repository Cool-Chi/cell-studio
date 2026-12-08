import { describe, expect, it } from 'vitest';
import {
  SWIPE_DRAWER_DISMISS_VELOCITY_PX_PER_MS,
  SWIPE_DRAWER_MAX_RUBBER_BAND_PX,
  SWIPE_DRAWER_SETTLE_DISMISS_MS,
  SWIPE_DRAWER_SETTLE_REBOUND_MS,
  computeDrawerDragOffset,
  computeDrawerScrimOpacity,
  computeHorizontalSwipeVelocity,
  resolveDrawerSettleDurationMs,
  resolveDrawerSwipeAxis,
  shouldDismissDrawerOnRelease,
} from '../../src/motion/useSwipeDismissDrawer';

describe('useSwipeDismissDrawer pure gesture physics', () => {
  it('waits for 8px slop and locks vertical scroll when |dy| > |dx| * 1.15', () => {
    expect(resolveDrawerSwipeAxis(-4, 3)).toBe('pending');
    expect(resolveDrawerSwipeAxis(-6, 10)).toBe('vertical');
    expect(resolveDrawerSwipeAxis(5, -14)).toBe('vertical');
    expect(resolveDrawerSwipeAxis(-12, 6)).toBe('horizontal');
    expect(resolveDrawerSwipeAxis(-10, -11)).toBe('horizontal');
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
