import { describe, expect, it } from 'vitest';
import {
  MAX_FRAME_DT,
  computeRadialMaxRadius,
  computeSlideOutPressStrength,
  resolveMagneticSnap1D,
  stepSpring,
  type MagneticAnchor1D,
  type SpringConfig,
  type SpringState,
} from '../../src/motion/spring';
import {
  TOUCH_SLOP_PX,
  shouldYieldTactilePressToScroll,
} from '../../src/motion/useTactilePress';

describe('motion/spring: stepSpring', () => {
  const pressSpring: SpringConfig = {
    dampingRatio: 0.85,
    stiffness: 920,
    threshold: 0.002,
  };

  const liquidFast: SpringConfig = {
    dampingRatio: 0.82,
    stiffness: 550,
    threshold: 0.5,
  };

  const liquidSlow: SpringConfig = {
    dampingRatio: 0.88,
    stiffness: 380,
    threshold: 0.5,
  };

  it('converges smoothly to target and settles cleanly', () => {
    let state: SpringState = { value: 0, velocity: 0 };
    let settled = false;
    let frames = 0;

    while (!settled && frames < 180) {
      const next = stepSpring(state, 1, pressSpring, 1 / 60);
      state = { value: next.value, velocity: next.velocity };
      settled = next.settled;
      frames += 1;
    }

    expect(settled).toBe(true);
    expect(state.value).toBe(1);
    expect(state.velocity).toBe(0);
    expect(frames).toBeLessThan(60);
  });

  it('clamps huge dt (e.g. tab sleep) to MAX_FRAME_DT and remains numerically stable', () => {
    const initial: SpringState = { value: 0, velocity: 0 };
    const afterClamped = stepSpring(initial, 100, pressSpring, MAX_FRAME_DT);
    const afterSleep = stepSpring(initial, 100, pressSpring, 5.0);

    expect(Number.isFinite(afterSleep.value)).toBe(true);
    expect(Number.isFinite(afterSleep.velocity)).toBe(true);
    expect(afterSleep.value).toBeCloseTo(afterClamped.value, 10);
    expect(afterSleep.velocity).toBeCloseTo(afterClamped.velocity, 10);
  });

  it('preserves instantaneous velocity when retargeting mid-flight', () => {
    let state: SpringState = { value: 0, velocity: 0 };
    for (let i = 0; i < 4; i += 1) {
      const next = stepSpring(state, 200, liquidFast, 1 / 60);
      state = { value: next.value, velocity: next.velocity };
    }

    expect(state.velocity).toBeGreaterThan(200);
    const valueBeforeRetarget = state.value;

    // Retarget backward to 0 while retaining positive forward momentum
    const firstRetargetFrame = stepSpring(state, 0, liquidSlow, 1 / 240);
    expect(firstRetargetFrame.value).toBeGreaterThan(valueBeforeRetarget);
    expect(firstRetargetFrame.velocity).toBeLessThan(state.velocity);

    // Eventually reverses and settles at 0
    let settled = false;
    let cur: SpringState = {
      value: firstRetargetFrame.value,
      velocity: firstRetargetFrame.velocity,
    };
    for (let i = 0; i < 240 && !settled; i += 1) {
      const next = stepSpring(cur, 0, liquidSlow, 1 / 60);
      cur = { value: next.value, velocity: next.velocity };
      settled = next.settled;
    }
    expect(settled).toBe(true);
    expect(cur.value).toBe(0);
  });

  it('handles zero/negative dt and non-positive stiffness safely', () => {
    const unchanged = stepSpring({ value: 0.4, velocity: 2 }, 1, pressSpring, 0);
    expect(unchanged.value).toBe(0.4);
    expect(unchanged.velocity).toBe(2);
    expect(unchanged.settled).toBe(false);

    const snapped = stepSpring(
      { value: 0, velocity: 10 },
      5,
      { dampingRatio: 1, stiffness: 0 },
      1 / 60,
    );
    expect(snapped).toEqual({ value: 5, velocity: 0, settled: true });
  });
});

describe('motion/spring: computeSlideOutPressStrength', () => {
  it('returns 1 inside bounds including all edges and corners', () => {
    expect(computeSlideOutPressStrength(50, 20, 100, 40)).toBe(1);
    expect(computeSlideOutPressStrength(0, 0, 100, 40)).toBe(1);
    expect(computeSlideOutPressStrength(100, 40, 100, 40)).toBe(1);
  });

  it('decays monotonically via (1 - dist / cancelRadius)^1.35 outside bounds', () => {
    const halfOut = computeSlideOutPressStrength(122, 20, 100, 40, 44);
    expect(halfOut).toBeCloseTo(Math.pow(0.5, 1.35), 6);

    const quarterOut = computeSlideOutPressStrength(-11, 20, 100, 40, 44);
    expect(quarterOut).toBeCloseTo(Math.pow(0.75, 1.35), 6);
    expect(quarterOut).toBeGreaterThan(halfOut);

    // Diagonal outside corner (dx = 15, dy = 20 => dist = 25)
    const diagonalOut = computeSlideOutPressStrength(115, 60, 100, 40, 44);
    expect(diagonalOut).toBeCloseTo(Math.pow(1 - 25 / 44, 1.35), 6);

    // At and beyond cancelRadius returns 0
    expect(computeSlideOutPressStrength(144, 20, 100, 40, 44)).toBe(0);
    expect(computeSlideOutPressStrength(200, 20, 100, 40, 44)).toBe(0);
  });

  it('returns 0 outside bounds when cancelRadius <= 0.5', () => {
    expect(computeSlideOutPressStrength(101, 20, 100, 40, 0.5)).toBe(0);
    expect(computeSlideOutPressStrength(101, 20, 100, 40, 0)).toBe(0);
    expect(computeSlideOutPressStrength(50, 20, 100, 40, 0)).toBe(1);
  });
});

describe('motion/spring: computeRadialMaxRadius', () => {
  it('computes Euclidean distance to the farthest corner', () => {
    expect(computeRadialMaxRadius(0, 0, 300, 400)).toBeCloseTo(500, 6);
    expect(computeRadialMaxRadius(300, 400, 300, 400)).toBeCloseTo(500, 6);
    expect(computeRadialMaxRadius(150, 200, 300, 400)).toBeCloseTo(250, 6);
    expect(computeRadialMaxRadius(100, 50, 400, 200)).toBeCloseTo(
      Math.hypot(300, 150),
      6,
    );
  });
});

describe('motion/spring: resolveMagneticSnap1D', () => {
  const anchors: readonly MagneticAnchor1D<'collapsed' | 'half' | 'full'>[] = [
    { id: 'collapsed', position: 48 },
    { id: 'half', position: 320 },
    { id: 'full', position: 640 },
  ];
  const enterRadius = 72;
  const exitRadius = 90;

  it('captures an anchor when entering within enterRadius and stays idle outside', () => {
    const outside = resolveMagneticSnap1D(200, anchors, null, enterRadius, exitRadius);
    expect(outside.activeId).toBeNull();
    expect(outside.targetPosition).toBeNull();
    expect(outside.weight).toBe(0);

    const entering = resolveMagneticSnap1D(284, anchors, null, enterRadius, exitRadius);
    expect(entering.activeId).toBe('half');
    expect(entering.targetPosition).toBe(320);
    expect(entering.distance).toBe(36);
    expect(entering.weight).toBeCloseTo(Math.pow(0.5, 1.6), 6);
  });

  it('applies dual-threshold hysteresis between enterRadius and exitRadius', () => {
    // At d = 80 (> 72 enterRadius, <= 90 exitRadius): stays locked if already active
    const staying = resolveMagneticSnap1D(400, anchors, 'half', enterRadius, exitRadius);
    expect(staying.activeId).toBe('half');
    expect(staying.distance).toBe(80);
    expect(staying.weight).toBe(0);

    // At same position without prior activeId: does not capture
    const fresh = resolveMagneticSnap1D(400, anchors, null, enterRadius, exitRadius);
    expect(fresh.activeId).toBeNull();

    // Beyond exitRadius (d = 91 > 90): releases lock
    const released = resolveMagneticSnap1D(411, anchors, 'half', enterRadius, exitRadius);
    expect(released.activeId).toBeNull();
    expect(released.targetPosition).toBeNull();
  });

  it('switches to a competing anchor only when strictly closer than 0.85x current distance', () => {
    const closeAnchors: readonly MagneticAnchor1D<'a' | 'b'>[] = [
      { id: 'a', position: 100 },
      { id: 'b', position: 200 },
    ];

    // At 153: dist(a) = 53, dist(b) = 47; 47 / 53 = 0.886 >= 0.85 => keep 'a'
    const keepCurrent = resolveMagneticSnap1D(153, closeAnchors, 'a', 72, 90);
    expect(keepCurrent.activeId).toBe('a');

    // At 155: dist(a) = 55, dist(b) = 45; 45 / 55 = 0.818 < 0.85 => switch to 'b'
    const switchCompetitor = resolveMagneticSnap1D(155, closeAnchors, 'a', 72, 90);
    expect(switchCompetitor.activeId).toBe('b');
    expect(switchCompetitor.targetPosition).toBe(200);
    expect(switchCompetitor.distance).toBe(45);
  });

  it('handles empty anchors and non-positive enterRadius gracefully', () => {
    expect(resolveMagneticSnap1D(100, [], null, 72, 90).activeId).toBeNull();
    expect(resolveMagneticSnap1D(48, anchors, null, 0, 90).activeId).toBeNull();
  });
});

describe('motion/useTactilePress: dual-axis shouldYieldTactilePressToScroll', () => {
  it('yields to scrolling on horizontal, vertical, or diagonal touch travel exceeding touchSlop', () => {
    expect(TOUCH_SLOP_PX).toBe(8);

    // Pure horizontal travel
    expect(shouldYieldTactilePressToScroll(9, 0)).toBe(true);
    expect(shouldYieldTactilePressToScroll(-8.1, 0)).toBe(true);

    // Pure vertical scroll (critical inside tablet/phone inspector sheets)
    expect(shouldYieldTactilePressToScroll(0, 9)).toBe(true);
    expect(shouldYieldTactilePressToScroll(0, -10)).toBe(true);

    // Diagonal travel: hypot(6, 6) = 8.485 > 8 even though |dx| and |dy| are each <= 8
    expect(shouldYieldTactilePressToScroll(6, 6)).toBe(true);
    expect(shouldYieldTactilePressToScroll(-6, 6)).toBe(true);

    // Sub-threshold micro-jitter and exact boundary do not yield
    expect(shouldYieldTactilePressToScroll(0, 0)).toBe(false);
    expect(shouldYieldTactilePressToScroll(5, 5)).toBe(false);
    expect(shouldYieldTactilePressToScroll(8, 0)).toBe(false);
    expect(shouldYieldTactilePressToScroll(0, 8)).toBe(false);

    // Custom slop and non-finite input safety
    expect(shouldYieldTactilePressToScroll(0, 12, 12)).toBe(false);
    expect(shouldYieldTactilePressToScroll(0, 12.1, 12)).toBe(true);
    expect(shouldYieldTactilePressToScroll(Number.NaN, 10)).toBe(false);
  });
});
