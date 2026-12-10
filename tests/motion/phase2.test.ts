import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_TOUCH_IME_HEIGHT_PX,
  IME_EDGE_SWIPE_GUARD_PX,
  RADIAL_THEME_DEFAULT_DURATION_MS,
  RADIAL_THEME_MAX_DURATION_MS,
  RADIAL_THEME_MIN_DURATION_MS,
  clampRadialDuration,
  computeImeExtraPx,
  computeSafeImeAnchorOffset,
  detectTouchMobileDevice,
  getMouseEventOrigin,
  getRememberedImeHeightPx,
  isWithinEdgeSwipeGuard,
  resetRememberedImeHeightForTest,
  resolveRadialOrigin,
  triggerRadialThemeTransition,
  updateRememberedImeHeightPx,
} from '../../src/motion';

describe('motion/radialThemeTransition helpers', () => {
  it('resolves valid in-bounds origins and falls back to viewport center for null or out-of-bounds', () => {
    expect(resolveRadialOrigin({ x: 120, y: 48 }, 1280, 720)).toEqual({
      x: 120,
      y: 48,
    });
    expect(resolveRadialOrigin(null, 1280, 720)).toEqual({ x: 640, y: 360 });
    expect(resolveRadialOrigin({ x: -10, y: 100 }, 1280, 720)).toEqual({
      x: 640,
      y: 360,
    });
    expect(resolveRadialOrigin({ x: 1400, y: 100 }, 1280, 720)).toEqual({
      x: 640,
      y: 360,
    });
    expect(resolveRadialOrigin({ x: Number.NaN, y: 50 }, 1280, 720)).toEqual({
      x: 640,
      y: 360,
    });
  });

  it('clamps radial transition duration strictly within [200, 700]ms with 400ms default', () => {
    expect(clampRadialDuration(undefined)).toBe(RADIAL_THEME_DEFAULT_DURATION_MS);
    expect(clampRadialDuration(Number.NaN)).toBe(RADIAL_THEME_DEFAULT_DURATION_MS);
    expect(clampRadialDuration(50)).toBe(RADIAL_THEME_MIN_DURATION_MS);
    expect(clampRadialDuration(450)).toBe(450);
    expect(clampRadialDuration(2000)).toBe(RADIAL_THEME_MAX_DURATION_MS);
  });

  it('treats keyboard clicks (detail 0 at 0,0) as null origin and pointer clicks as exact coordinates', () => {
    expect(getMouseEventOrigin({ clientX: 0, clientY: 0, detail: 0 })).toBeNull();
    expect(getMouseEventOrigin({ clientX: 320, clientY: 26, detail: 1 })).toEqual({
      x: 320,
      y: 26,
    });
    expect(getMouseEventOrigin(undefined)).toBeNull();
  });

  it('commits theme immediately when document/startViewTransition is unavailable (SSR / Node fallback)', () => {
    const commit = vi.fn();
    triggerRadialThemeTransition({ x: 100, y: 100 }, commit);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('passes a synchronous (non-Promise) update callback to startViewTransition and animates with fill: both', async () => {
    const animateMock = vi.fn();
    const attrs = new Map<string, string>();
    let capturedCallbackResult: unknown = 'unset';
    let resolveFinished!: () => void;
    const finishedPromise = new Promise<void>((resolve) => {
      resolveFinished = resolve;
    });

    const startViewTransitionMock = vi.fn((cb: () => unknown) => {
      capturedCallbackResult = cb();
      return {
        ready: Promise.resolve(),
        finished: finishedPromise,
        skipTransition: vi.fn(),
      };
    });

    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        innerWidth: 390,
        innerHeight: 844,
        matchMedia: () => ({ matches: false }),
      },
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        startViewTransition: startViewTransitionMock,
        documentElement: {
          setAttribute: (k: string, v: string) => attrs.set(k, v),
          removeAttribute: (k: string) => attrs.delete(k),
          animate: animateMock,
        },
      },
    });

    try {
      const commit = vi.fn();
      triggerRadialThemeTransition({ x: 350, y: 26 }, commit);

      expect(startViewTransitionMock).toHaveBeenCalledTimes(1);
      expect(commit).toHaveBeenCalledTimes(1);
      // Critical regression check: update callback MUST be synchronous (not a Promise waiting on rAF)
      expect(capturedCallbackResult).toBeUndefined();
      expect(attrs.get('data-theme-transitioning')).toBe('true');

      await Promise.resolve();
      expect(animateMock).toHaveBeenCalledTimes(1);
      const [, animOptions] = animateMock.mock.calls[0]!;
      expect(animOptions).toMatchObject({
        duration: RADIAL_THEME_DEFAULT_DURATION_MS,
        fill: 'both',
        pseudoElement: '::view-transition-new(root)',
      });

      resolveFinished();
      await finishedPromise;
      await Promise.resolve();
      expect(attrs.has('data-theme-transitioning')).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'document', { configurable: true, value: prevDoc });
      Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWin });
    }
  });

  it('bypasses startViewTransition and commits immediately under prefers-reduced-motion: reduce', () => {
    const startViewTransitionMock = vi.fn();
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        innerWidth: 1280,
        innerHeight: 800,
        matchMedia: (query: string) => ({
          matches: query.includes('prefers-reduced-motion'),
        }),
      },
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        startViewTransition: startViewTransitionMock,
        documentElement: {
          setAttribute: vi.fn(),
          removeAttribute: vi.fn(),
          animate: vi.fn(),
        },
      },
    });

    try {
      const commit = vi.fn();
      triggerRadialThemeTransition({ x: 100, y: 40 }, commit);
      expect(commit).toHaveBeenCalledTimes(1);
      expect(startViewTransitionMock).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(globalThis, 'document', { configurable: true, value: prevDoc });
      Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWin });
    }
  });
});

describe('motion/useImeAnchor pure helpers', () => {
  beforeEach(() => {
    resetRememberedImeHeightForTest();
  });

  it('computes non-negative IME extra height from visualViewport geometry', () => {
    expect(computeImeExtraPx(844, 520, 0)).toBe(324);
    expect(computeImeExtraPx(844, 520, 20)).toBe(304);
    expect(computeImeExtraPx(844, 860, 0)).toBe(0);
  });

  it('defaults remembered IME height to 300px on touch devices and 0px on desktop', () => {
    expect(getRememberedImeHeightPx(true)).toBe(DEFAULT_TOUCH_IME_HEIGHT_PX);
    expect(getRememberedImeHeightPx(false)).toBe(0);

    // Ignores heights <= 120px
    updateRememberedImeHeightPx(100);
    expect(getRememberedImeHeightPx(true)).toBe(DEFAULT_TOUCH_IME_HEIGHT_PX);

    // Updates across sessions when > 120px
    updateRememberedImeHeightPx(336.4);
    expect(getRememberedImeHeightPx(true)).toBe(336);
    expect(getRememberedImeHeightPx(false)).toBe(0);
  });

  it('clamps safe IME anchor lift so tall modals never get pushed off the top edge', () => {
    // Short modal (400px tall in 844px viewport): full 300px lift fits cleanly
    expect(computeSafeImeAnchorOffset(300, 400, 844, 24)).toBe(300);
    // Tall modal (680px tall in 844px viewport): max lift is 844 - 680 - 24 = 140px
    expect(computeSafeImeAnchorOffset(300, 680, 844, 24)).toBe(140);
    // Full-height modal: clamps cleanly to 0
    expect(computeSafeImeAnchorOffset(300, 840, 844, 24)).toBe(0);
  });

  it('guards < 28px left and right viewport edges from backdrop dismissal', () => {
    expect(isWithinEdgeSwipeGuard(10, 390, IME_EDGE_SWIPE_GUARD_PX)).toBe(true);
    expect(isWithinEdgeSwipeGuard(375, 390, IME_EDGE_SWIPE_GUARD_PX)).toBe(true);
    expect(isWithinEdgeSwipeGuard(28, 390, IME_EDGE_SWIPE_GUARD_PX)).toBe(false);
    expect(isWithinEdgeSwipeGuard(362, 390, IME_EDGE_SWIPE_GUARD_PX)).toBe(false);
    expect(isWithinEdgeSwipeGuard(195, 390, IME_EDGE_SWIPE_GUARD_PX)).toBe(false);
  });

  it('aligns detectTouchMobileDevice with document dataset deviceClass and inputProfile before matchMedia fallback', () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;

    const dataset: Record<string, string | undefined> = {};
    let coarseMatches = true;

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        innerWidth: 900,
        matchMedia: () => ({ matches: coarseMatches }),
      },
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        documentElement: { dataset },
      },
    });

    try {
      // Desktop / hybrid laptop with mouse + touchscreen -> false even if pointer: coarse matched
      dataset.deviceClass = 'desktop';
      dataset.inputProfile = 'hybrid';
      expect(detectTouchMobileDevice()).toBe(false);

      // Tablet with attached keyboard/mouse (fine) -> false
      dataset.deviceClass = 'tablet';
      dataset.inputProfile = 'fine';
      expect(detectTouchMobileDevice()).toBe(false);

      // Phone -> true
      dataset.deviceClass = 'phone';
      dataset.inputProfile = 'touch';
      expect(detectTouchMobileDevice()).toBe(true);

      // Tablet in pure touch mode -> true
      dataset.deviceClass = 'tablet';
      dataset.inputProfile = 'touch';
      expect(detectTouchMobileDevice()).toBe(true);

      // Unset dataset -> falls back to matchMedia('(pointer: coarse)')
      delete dataset.deviceClass;
      delete dataset.inputProfile;
      coarseMatches = true;
      expect(detectTouchMobileDevice()).toBe(true);
      coarseMatches = false;
      expect(detectTouchMobileDevice()).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'document', { configurable: true, value: prevDoc });
      Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWin });
    }
  });
});
