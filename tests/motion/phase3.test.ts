import { describe, expect, it } from 'vitest';
import {
  SHEET_COLLAPSED_HEIGHT_PX,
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
  computeScrollMaskState,
  computeSheetAnchors,
  computeViewportInsetFromSheetHeight,
  getAnchorPosition,
  resolveMagneticSnap1D,
  resolveSheetReleaseSnap,
} from '../../src/motion';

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
  it('computes collapsed (48px), half (min 40dvh / 340px), and full (78dvh) anchors', () => {
    const mobileAnchors = computeSheetAnchors(844);
    expect(getAnchorPosition(mobileAnchors, 'collapsed')).toBe(
      SHEET_COLLAPSED_HEIGHT_PX,
    );
    expect(getAnchorPosition(mobileAnchors, 'half')).toBe(Math.round(844 * 0.4));
    expect(getAnchorPosition(mobileAnchors, 'full')).toBe(Math.round(844 * 0.78));

    // Tall viewport caps half-sheet at 340px
    const tallAnchors = computeSheetAnchors(1000);
    expect(getAnchorPosition(tallAnchors, 'half')).toBe(SHEET_HALF_MAX_HEIGHT_PX);
    expect(getAnchorPosition(tallAnchors, 'full')).toBe(780);
  });

  it('blends pointer height toward active magnetic anchor using weight = clamp(1 - d/72, 0, 1)^1.6', () => {
    const anchors = computeSheetAnchors(844);
    const halfPos = getAnchorPosition(anchors, 'half'); // 338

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
    const halfPos = getAnchorPosition(anchors, 'half'); // 338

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
        520,
        -(SHEET_FLICK_VELOCITY_PX_PER_SEC + 100),
        anchors,
        noMagnet,
        'full',
      ),
    ).toBe('half');

    // Low velocity mid-way with zero magnetic lock falls back to nearest anchor
    expect(resolveSheetReleaseSnap(540, 20, anchors, noMagnet, 'half')).toBe('full');
    expect(resolveSheetReleaseSnap(120, -20, anchors, noMagnet, 'half')).toBe(
      'collapsed',
    );
  });

  it('clamps 3D viewport inset continuously within [collapsed, half] and locks at half in full mode (Q1)', () => {
    const anchors = computeSheetAnchors(844, 34);
    const collapsed = getAnchorPosition(anchors, 'collapsed'); // 48 + 34 = 82
    const half = getAnchorPosition(anchors, 'half'); // 338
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
    const half = getAnchorPosition(anchors, 'half'); // 338
    const full = getAnchorPosition(anchors, 'full'); // 658

    expect(computeBackdropProgress(48, half, full)).toBe(0);
    expect(computeBackdropProgress(half, half, full)).toBe(0);
    expect(computeBackdropProgress((half + full) / 2, half, full)).toBeCloseTo(0.5, 6);
    expect(computeBackdropProgress(full, half, full)).toBe(1);
    expect(computeBackdropProgress(full + 50, half, full)).toBe(1);
  });
});
