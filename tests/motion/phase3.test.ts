import { describe, expect, it } from 'vitest';
import {
  SHEET_COLLAPSED_HEIGHT_PX,
  SHEET_DISMISS_FLICK_VELOCITY_PX_PER_SEC,
  SHEET_ENTER_RADIUS_PX,
  SHEET_EXIT_RADIUS_PX,
  SHEET_FLICK_VELOCITY_PX_PER_SEC,
  SHEET_HALF_MAX_HEIGHT_PX,
  TAB_FLIP_MAX_DELTA_PX,
  buildScrollMaskImage,
  clampFlipDelta,
  computeAutoScrollTarget,
  computeBackdropProgress,
  computeBlendedMagneticHeight,
  computeMobileToolbarProgress,
  computeScrollMaskState,
  computeSheetAnchors,
  computeViewportInsetFromSheetHeight,
  computeVisualSnapFromHeight,
  computeWindowVelocityUp,
  extractAnchorMetrics,
  getAnchorPosition,
  resolveMagneticSnap1D,
  resolveSheetReleaseSnap,
} from '../../src/motion';
import {
  computeToolbarScrollStep,
  normalizeWheelDeltaToPx,
} from '../../src/components/EditorToolbar';

describe('motion/useExpandingTabs pure helpers', () => {
  it('clamps FLIP deltas strictly within ±420px', () => {
    expect(clampFlipDelta(120)).toBe(120);
    expect(clampFlipDelta(-250)).toBe(-250);
    expect(clampFlipDelta(999)).toBe(TAB_FLIP_MAX_DELTA_PX);
    expect(clampFlipDelta(-800)).toBe(-TAB_FLIP_MAX_DELTA_PX);
    expect(clampFlipDelta(Number.NaN)).toBe(0);
  });

  it('computes bidirectional 32px fade mask states accurately across scroll positions', () => {
    // No overflow
    expect(computeScrollMaskState(0, 400, 380)).toEqual({
      fadeLeft: false,
      fadeRight: false,
    });
    expect(buildScrollMaskImage(false, false)).toBe('none');

    // At start with right overflow
    const atStart = computeScrollMaskState(0, 400, 720);
    expect(atStart).toEqual({ fadeLeft: false, fadeRight: true });
    expect(buildScrollMaskImage(atStart.fadeLeft, atStart.fadeRight, 32)).toBe(
      'linear-gradient(to right, #000 calc(100% - 32px), transparent 100%)',
    );

    // Mid-scroll with both sides overflowing
    const mid = computeScrollMaskState(120, 400, 720);
    expect(mid).toEqual({ fadeLeft: true, fadeRight: true });
    expect(buildScrollMaskImage(mid.fadeLeft, mid.fadeRight, 32)).toBe(
      'linear-gradient(to right, transparent 0px, #000 32px, #000 calc(100% - 32px), transparent 100%)',
    );

    // At far right end (within 2px epsilon): right fade clears, left fade stays
    const atEnd = computeScrollMaskState(319, 400, 720);
    expect(atEnd).toEqual({ fadeLeft: true, fadeRight: false });
    expect(buildScrollMaskImage(atEnd.fadeLeft, atEnd.fadeRight, 32)).toBe(
      'linear-gradient(to right, transparent 0px, #000 32px, #000 100%)',
    );
  });

  it('computes auto-scroll target with 28px breathing margin only when tab leaves safe zone', () => {
    // Tab comfortably inside [28, 372]
    expect(computeAutoScrollTarget(100, 110, 0, 400, 800, 28)).toBeNull();

    // Tab clipped on right edge (right = 460 > 400 - 28 = 372)
    expect(computeAutoScrollTarget(360, 100, 0, 400, 800, 28)).toBe(88);

    // Tab clipped on left edge (left = 150 < 200 + 28 = 228)
    expect(computeAutoScrollTarget(150, 100, 200, 400, 800, 28)).toBe(122);

    // Clamps cleanly to [0, maxScroll]
    expect(computeAutoScrollTarget(10, 80, 100, 400, 800, 28)).toBe(0);
    expect(computeAutoScrollTarget(720, 80, 100, 400, 800, 28)).toBe(400);
  });
});

describe('motion/useMagneticSheet pure helpers', () => {
  it('computes collapsed (48px), half (min 48dvh / 440px), and full (78dvh) anchors', () => {
    const mobileAnchors = computeSheetAnchors(844);
    expect(getAnchorPosition(mobileAnchors, 'collapsed')).toBe(
      SHEET_COLLAPSED_HEIGHT_PX,
    );
    expect(getAnchorPosition(mobileAnchors, 'half')).toBe(Math.round(844 * 0.48));
    expect(getAnchorPosition(mobileAnchors, 'full')).toBe(Math.round(844 * 0.78));

    // Tall viewport caps half-sheet at 440px
    const tallAnchors = computeSheetAnchors(1000);
    expect(getAnchorPosition(tallAnchors, 'half')).toBe(SHEET_HALF_MAX_HEIGHT_PX);
    expect(getAnchorPosition(tallAnchors, 'full')).toBe(780);
  });

  it('blends pointer height toward active magnetic anchor using weight = clamp(1 - d/72, 0, 1)^1.6', () => {
    const anchors = computeSheetAnchors(844);
    const halfPos = getAnchorPosition(anchors, 'half'); // 405

    // 36px away from half anchor (inside 72px enterRadius)
    const pointerHeight = halfPos - 36;
    const { blendedHeight, magnet } = computeBlendedMagneticHeight(
      pointerHeight,
      anchors,
      null,
    );
    const expectedWeight = Math.pow(0.5, 1.6);

    expect(magnet.activeId).toBe('half');
    expect(magnet.weight).toBeCloseTo(expectedWeight, 6);
    expect(blendedHeight).toBeCloseTo(
      pointerHeight + (halfPos - pointerHeight) * expectedWeight,
      6,
    );

    // Outside all anchors without prior lock -> 1:1 pointerHeight
    const freePointer = 200;
    const free = computeBlendedMagneticHeight(freePointer, anchors, null);
    expect(free.magnet.activeId).toBeNull();
    expect(free.blendedHeight).toBe(freePointer);
  });

  it('commits magnetic anchor when release weight >= 0.35, respects fast flicks, and falls back to nearest', () => {
    const anchors = computeSheetAnchors(844);
    const halfPos = getAnchorPosition(anchors, 'half'); // 405

    // Strong pull near half (d = 20 => weight ~ 0.60 >= 0.35)
    const nearHalfMagnet = resolveMagneticSnap1D(
      halfPos - 20,
      anchors,
      'half',
      SHEET_ENTER_RADIUS_PX,
      SHEET_EXIT_RADIUS_PX,
    );
    expect(
      resolveSheetReleaseSnap(halfPos - 20, 0, anchors, nearHalfMagnet, 'collapsed'),
    ).toBe('half');

    // Fast upward flick from collapsed commits half (or full if dragged high)
    const noMagnet = resolveMagneticSnap1D(
      140,
      anchors,
      null,
      SHEET_ENTER_RADIUS_PX,
      SHEET_EXIT_RADIUS_PX,
    );
    expect(
      resolveSheetReleaseSnap(
        140,
        SHEET_FLICK_VELOCITY_PX_PER_SEC + 100,
        anchors,
        noMagnet,
        'collapsed',
      ),
    ).toBe('half');

    // Fast downward flick from full commits half
    expect(
      resolveSheetReleaseSnap(
        560,
        -(SHEET_FLICK_VELOCITY_PX_PER_SEC + 100),
        anchors,
        noMagnet,
        'full',
      ),
    ).toBe('half');

    // Low velocity mid-way with zero magnetic lock falls back to nearest anchor
    expect(resolveSheetReleaseSnap(560, 20, anchors, noMagnet, 'half')).toBe('full');
    expect(resolveSheetReleaseSnap(120, -20, anchors, noMagnet, 'half')).toBe(
      'collapsed',
    );
  });

  it('clamps 3D viewport inset continuously within [collapsed, half] and locks at half in full mode (Q1)', () => {
    const anchors = computeSheetAnchors(844, 34);
    const collapsed = getAnchorPosition(anchors, 'collapsed'); // 48 + 34 = 82
    const half = getAnchorPosition(anchors, 'half'); // 405
    const full = getAnchorPosition(anchors, 'full'); // 658

    expect(collapsed).toBe(82);
    expect(computeViewportInsetFromSheetHeight(collapsed, collapsed, half)).toBe(collapsed);
    expect(computeViewportInsetFromSheetHeight(210, collapsed, half)).toBe(210);
    expect(computeViewportInsetFromSheetHeight(half, collapsed, half)).toBe(half);
    // Above half (expanding toward full): stays locked at half
    expect(computeViewportInsetFromSheetHeight(500, collapsed, half)).toBe(half);
    expect(computeViewportInsetFromSheetHeight(full, collapsed, half)).toBe(half);
    expect(computeViewportInsetFromSheetHeight(Number.NaN, collapsed, half)).toBe(collapsed);
  });

  it('maps full-sheet backdrop progress linearly in [0, 1] strictly between half and full', () => {
    const anchors = computeSheetAnchors(844);
    const half = getAnchorPosition(anchors, 'half'); // 405
    const full = getAnchorPosition(anchors, 'full'); // 658

    expect(computeBackdropProgress(48, half, full)).toBe(0);
    expect(computeBackdropProgress(half, half, full)).toBe(0);
    expect(computeBackdropProgress((half + full) / 2, half, full)).toBeCloseTo(0.5, 6);
    expect(computeBackdropProgress(full, half, full)).toBe(1);
    expect(computeBackdropProgress(full + 50, half, full)).toBe(1);
  });

  it('fades portrait floating toolbar smoothly in initial rise and fades back on collapse (Q1)', () => {
    const anchors = extractAnchorMetrics(computeSheetAnchors(844));
    const lowerSpan = anchors.half - anchors.collapsed; // 357
    const upperSpan = anchors.full - anchors.half; // 253

    // General toolbar: 1 at collapsed, ~0.5 at 22.5% travel, 0 at >= 45% travel
    expect(computeMobileToolbarProgress(anchors.collapsed, anchors, false)).toBe(1);
    expect(
      computeMobileToolbarProgress(anchors.collapsed + lowerSpan * 0.225, anchors, false),
    ).toBeCloseTo(0.5, 5);
    expect(
      computeMobileToolbarProgress(anchors.collapsed + lowerSpan * 0.45, anchors, false),
    ).toBe(0);
    expect(computeMobileToolbarProgress(anchors.half, anchors, false)).toBe(0);
    expect(computeMobileToolbarProgress(anchors.full, anchors, false)).toBe(0);

    // Selection bar: stays 1 across collapsed <-> half, fades 1 -> 0 over first 55% of half -> full
    expect(computeMobileToolbarProgress(anchors.collapsed, anchors, true)).toBe(1);
    expect(computeMobileToolbarProgress(anchors.half, anchors, true)).toBe(1);
    expect(
      computeMobileToolbarProgress(anchors.half + upperSpan * 0.275, anchors, true),
    ).toBeCloseTo(0.5, 5);
    expect(
      computeMobileToolbarProgress(anchors.half + upperSpan * 0.55, anchors, true),
    ).toBeCloseTo(0, 6);
    expect(computeMobileToolbarProgress(anchors.full, anchors, true)).toBe(0);

    // Disabled / desktop fallback stays fully visible
    expect(computeMobileToolbarProgress(0, anchors, false)).toBe(1);
  });

  it('derives visualSnap with hysteresis to prevent header button jitter during drag', () => {
    const anchors = extractAnchorMetrics(computeSheetAnchors(844));
    // Rising from collapsed requires crossing ~28% of lower span (~148px)
    expect(computeVisualSnapFromHeight(100, anchors, 'collapsed')).toBe('collapsed');
    expect(computeVisualSnapFromHeight(160, anchors, 'collapsed')).toBe('half');
    // Once at half, staying inside the hysteresis band [119, 541] stays half
    expect(computeVisualSnapFromHeight(130, anchors, 'half')).toBe('half');
    expect(computeVisualSnapFromHeight(95, anchors, 'half')).toBe('collapsed');
    expect(computeVisualSnapFromHeight(550, anchors, 'half')).toBe('full');
    expect(computeVisualSnapFromHeight(490, anchors, 'full')).toBe('half');
  });

  it('computes sliding-window velocity resistant to lift-off deceleration jitter while zeroing stale pauses', () => {
    // Downward swipe (~500 px/s down => -500 upward) followed by 1px lift-off deceleration frame
    const swipeWithJitter = [
      { clientY: 500, time: 100 },
      { clientY: 525, time: 150 },
      { clientY: 526, time: 162 },
    ];
    const velocity = computeWindowVelocityUp(swipeWithJitter, 166);
    expect(velocity).toBeLessThan(-450);

    // Paused > 100ms before release -> zero velocity
    expect(computeWindowVelocityUp(swipeWithJitter, 300)).toBe(0);
  });

  it('supports balanced half-to-collapsed dismissal (~75px pull or moderate flick) while guarding small nudges (Q2)', () => {
    const anchors = computeSheetAnchors(844);
    const halfPos = getAnchorPosition(anchors, 'half'); // 338
    const fullPos = getAnchorPosition(anchors, 'full'); // 658
    const collapsedPos = getAnchorPosition(anchors, 'collapsed'); // 48

    // 1. 75px downward drag from half overrides half start-anchor magnetic lock
    const pulledDown75 = halfPos - 75;
    const stillNearHalfMagnet = resolveMagneticSnap1D(
      pulledDown75,
      anchors,
      'half',
      SHEET_ENTER_RADIUS_PX,
      SHEET_EXIT_RADIUS_PX,
    );
    expect(
      resolveSheetReleaseSnap(pulledDown75, -10, anchors, stillNearHalfMagnet, 'half'),
    ).toBe('collapsed');

    // 2. Moderate downward flick (-270 px/s) after 35px downward travel dismisses cleanly
    const pulledDown35 = halfPos - 35;
    const nearHalfMagnet = resolveMagneticSnap1D(
      pulledDown35,
      anchors,
      'half',
      SHEET_ENTER_RADIUS_PX,
      SHEET_EXIT_RADIUS_PX,
    );
    expect(
      resolveSheetReleaseSnap(
        pulledDown35,
        -(SHEET_DISMISS_FLICK_VELOCITY_PX_PER_SEC + 10),
        anchors,
        nearHalfMagnet,
        'half',
      ),
    ).toBe('collapsed');

    // 3. Small accidental nudge (40px, low velocity) rebounds safely to half
    const nudged40 = halfPos - 40;
    const nudgeMagnet = resolveMagneticSnap1D(
      nudged40,
      anchors,
      'half',
      SHEET_ENTER_RADIUS_PX,
      SHEET_EXIT_RADIUS_PX,
    );
    expect(resolveSheetReleaseSnap(nudged40, -30, anchors, nudgeMagnet, 'half')).toBe('half');

    // 4. Balanced downward pull from full (95px) settles to half
    const pulledFromFull = fullPos - 95;
    const fullMagnet = resolveMagneticSnap1D(
      pulledFromFull,
      anchors,
      'full',
      SHEET_ENTER_RADIUS_PX,
      SHEET_EXIT_RADIUS_PX,
    );
    expect(resolveSheetReleaseSnap(pulledFromFull, -20, anchors, fullMagnet, 'full')).toBe(
      'half',
    );

    // 5. Balanced upward pull from collapsed (75px) expands cleanly to half
    const pulledFromCollapsed = collapsedPos + 75;
    const collapsedMagnet = resolveMagneticSnap1D(
      pulledFromCollapsed,
      anchors,
      'collapsed',
      SHEET_ENTER_RADIUS_PX,
      SHEET_EXIT_RADIUS_PX,
    );
    expect(
      resolveSheetReleaseSnap(pulledFromCollapsed, 20, anchors, collapsedMagnet, 'collapsed'),
    ).toBe('half');
  });
});

describe('EditorToolbar wheel horizontal scroll normalization & chevron step', () => {
  it('normalizes pixel, line, and page wheel deltas cleanly', () => {
    expect(normalizeWheelDeltaToPx(48, 0)).toBe(48);
    expect(normalizeWheelDeltaToPx(-3, 1)).toBe(-48);
    expect(normalizeWheelDeltaToPx(1, 2, 320)).toBe(320);
    expect(normalizeWheelDeltaToPx(0, 0)).toBe(0);
    expect(normalizeWheelDeltaToPx(Number.NaN, 0)).toBe(0);
  });

  it('computes comfortable desktop chevron scroll steps with a 140px floor', () => {
    expect(computeToolbarScrollStep(400)).toBe(240);
    expect(computeToolbarScrollStep(180)).toBe(140);
    expect(computeToolbarScrollStep(0)).toBe(144);
    expect(computeToolbarScrollStep(Number.NaN)).toBe(144);
  });
});
