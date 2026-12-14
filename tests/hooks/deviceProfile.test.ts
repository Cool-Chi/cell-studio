import { describe, expect, it, vi } from 'vitest';
import {
  areDeviceProfilesEqual,
  normalizePointerType,
  readDeviceEnvironmentSignals,
  resolveDeviceProfile,
  syncDeviceProfileAttributes,
  type DeviceEnvironmentSignals,
} from '../../src/hooks';

function makeSignals(
  overrides: Partial<DeviceEnvironmentSignals> = {},
): DeviceEnvironmentSignals {
  return {
    viewportWidth: 1920,
    viewportHeight: 1080,
    screenShortEdge: 1080,
    anyFinePointer: true,
    anyHover: true,
    anyCoarsePointer: false,
    primaryCoarsePointer: false,
    primaryHover: true,
    maxTouchPoints: 0,
    lastPointerType: null,
    ...overrides,
  };
}

describe('hooks/deviceProfile: resolveDeviceProfile 7-matrix coverage', () => {
  it('1. Desktop wide (1920x1080, fine): dual docked, wide header, Pipeline A', () => {
    const profile = resolveDeviceProfile(makeSignals());

    expect(profile).toEqual({
      inputProfile: 'fine',
      deviceClass: 'desktop',
      projectTreeMode: 'docked',
      inspectorMode: 'docked',
      electronicPlotPipeline: 'desktop-resize',
      headerTier: 'wide',
      isCompactAxisBar: false,
      supportsHoverReveal: true,
      hasAnyFinePointer: true,
      useTouchTargetSizing: false,
    });
  });

  it('2. Desktop narrow / portrait (480x900, 600x1000, 720x1280, fine): dual overlay drawers, strictly Pipeline A (never bottom-sheet)', () => {
    const ultraNarrow480 = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 480,
        viewportHeight: 900,
        screenShortEdge: 1080,
      }),
    );

    expect(ultraNarrow480.headerTier).toBe('compact');
    expect(ultraNarrow480.inspectorMode).toBe('overlay-drawer');
    expect(ultraNarrow480.electronicPlotPipeline).toBe('desktop-resize');

    const narrow600 = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 600,
        viewportHeight: 1000,
        screenShortEdge: 1080,
      }),
    );

    expect(narrow600).toEqual({
      inputProfile: 'fine',
      deviceClass: 'desktop',
      projectTreeMode: 'overlay-drawer',
      inspectorMode: 'overlay-drawer',
      electronicPlotPipeline: 'desktop-resize',
      headerTier: 'narrow',
      isCompactAxisBar: true,
      supportsHoverReveal: true,
      hasAnyFinePointer: true,
      useTouchTargetSizing: false,
    });

    const portrait720 = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 720,
        viewportHeight: 1280,
        screenShortEdge: 1080,
      }),
    );

    expect(portrait720).toEqual({
      inputProfile: 'fine',
      deviceClass: 'desktop',
      projectTreeMode: 'overlay-drawer',
      inspectorMode: 'overlay-drawer',
      electronicPlotPipeline: 'desktop-resize',
      headerTier: 'medium',
      isCompactAxisBar: true,
      supportsHoverReveal: true,
      hasAnyFinePointer: true,
      useTouchTargetSizing: false,
    });
  });

  it('3. Xiaomi Pad 7 portrait (744x1133, touch and hybrid): overlay tree, bottom-sheet inspector, medium header, Pipeline B, supportsHoverReveal = false', () => {
    const padTouch = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 744,
        viewportHeight: 1133,
        screenShortEdge: 744,
        anyFinePointer: false,
        anyHover: false,
        anyCoarsePointer: true,
        primaryCoarsePointer: true,
        primaryHover: false,
        maxTouchPoints: 10,
      }),
    );

    expect(padTouch).toEqual({
      inputProfile: 'touch',
      deviceClass: 'tablet',
      projectTreeMode: 'overlay-drawer',
      inspectorMode: 'bottom-sheet',
      electronicPlotPipeline: 'mobile-sheet-flip',
      headerTier: 'medium',
      isCompactAxisBar: true,
      supportsHoverReveal: false,
      hasAnyFinePointer: false,
      useTouchTargetSizing: true,
    });

    const padHybrid = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 744,
        viewportHeight: 1133,
        screenShortEdge: 744,
        anyFinePointer: true,
        anyHover: true,
        anyCoarsePointer: true,
        primaryCoarsePointer: true,
        primaryHover: false,
        maxTouchPoints: 10,
      }),
    );

    expect(padHybrid).toEqual({
      inputProfile: 'hybrid',
      deviceClass: 'tablet',
      projectTreeMode: 'overlay-drawer',
      inspectorMode: 'bottom-sheet',
      electronicPlotPipeline: 'mobile-sheet-flip',
      headerTier: 'medium',
      isCompactAxisBar: true,
      supportsHoverReveal: false,
      hasAnyFinePointer: true,
      useTouchTargetSizing: true,
    });
  });

  it('4. Xiaomi Pad 7 landscape (1133x744, touch and hybrid): overlay tree, docked inspector, wide header, Pipeline A', () => {
    const padLandscapeTouch = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 1133,
        viewportHeight: 744,
        screenShortEdge: 744,
        anyFinePointer: false,
        anyHover: false,
        anyCoarsePointer: true,
        primaryCoarsePointer: true,
        primaryHover: false,
        maxTouchPoints: 10,
      }),
    );

    expect(padLandscapeTouch).toEqual({
      inputProfile: 'touch',
      deviceClass: 'tablet',
      projectTreeMode: 'overlay-drawer',
      inspectorMode: 'docked',
      electronicPlotPipeline: 'desktop-resize',
      headerTier: 'wide',
      isCompactAxisBar: false,
      supportsHoverReveal: false,
      hasAnyFinePointer: false,
      useTouchTargetSizing: true,
    });

    const padLandscapeHybrid = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 1133,
        viewportHeight: 744,
        screenShortEdge: 744,
        anyFinePointer: true,
        anyHover: true,
        anyCoarsePointer: true,
        primaryCoarsePointer: true,
        primaryHover: false,
        maxTouchPoints: 10,
      }),
    );

    expect(padLandscapeHybrid).toEqual({
      inputProfile: 'hybrid',
      deviceClass: 'tablet',
      projectTreeMode: 'overlay-drawer',
      inspectorMode: 'docked',
      electronicPlotPipeline: 'desktop-resize',
      headerTier: 'wide',
      isCompactAxisBar: false,
      supportsHoverReveal: false,
      hasAnyFinePointer: true,
      useTouchTargetSizing: true,
    });
  });

  it('5. Phone portrait (390x844, touch): overlay tree, bottom-sheet inspector, compact header, Pipeline B', () => {
    const phonePortrait = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 390,
        viewportHeight: 844,
        screenShortEdge: 390,
        anyFinePointer: false,
        anyHover: false,
        anyCoarsePointer: true,
        primaryCoarsePointer: true,
        primaryHover: false,
        maxTouchPoints: 5,
      }),
    );

    expect(phonePortrait).toEqual({
      inputProfile: 'touch',
      deviceClass: 'phone',
      projectTreeMode: 'overlay-drawer',
      inspectorMode: 'bottom-sheet',
      electronicPlotPipeline: 'mobile-sheet-flip',
      headerTier: 'compact',
      isCompactAxisBar: true,
      supportsHoverReveal: false,
      hasAnyFinePointer: false,
      useTouchTargetSizing: true,
    });
  });

  it('6. Phone landscape (844x390, touch): overlay tree, compact-landscape inspector, medium header, Pipeline A', () => {
    const phoneLandscape = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 844,
        viewportHeight: 390,
        screenShortEdge: 390,
        anyFinePointer: false,
        anyHover: false,
        anyCoarsePointer: true,
        primaryCoarsePointer: true,
        primaryHover: false,
        maxTouchPoints: 5,
      }),
    );

    expect(phoneLandscape).toEqual({
      inputProfile: 'touch',
      deviceClass: 'phone',
      projectTreeMode: 'overlay-drawer',
      inspectorMode: 'compact-landscape',
      electronicPlotPipeline: 'desktop-resize',
      headerTier: 'medium',
      isCompactAxisBar: true,
      supportsHoverReveal: false,
      hasAnyFinePointer: false,
      useTouchTargetSizing: true,
    });
  });

  it('7. JSDOM headless fallback (all pointer queries false and maxTouchPoints = 0) degrades safely by width', () => {
    const jsdomDesktop = resolveDeviceProfile({
      viewportWidth: 1280,
      viewportHeight: 800,
      screenShortEdge: 0,
      anyFinePointer: false,
      anyHover: false,
      anyCoarsePointer: false,
      primaryCoarsePointer: false,
      primaryHover: false,
      maxTouchPoints: 0,
      lastPointerType: null,
    });

    expect(jsdomDesktop.inputProfile).toBe('fine');
    expect(jsdomDesktop.deviceClass).toBe('desktop');
    expect(jsdomDesktop.projectTreeMode).toBe('docked');
    expect(jsdomDesktop.inspectorMode).toBe('docked');
    expect(jsdomDesktop.electronicPlotPipeline).toBe('desktop-resize');
    expect(jsdomDesktop.headerTier).toBe('wide');
    expect(jsdomDesktop.useTouchTargetSizing).toBe(false);

    const jsdomPhone = resolveDeviceProfile({
      viewportWidth: 390,
      viewportHeight: 844,
      screenShortEdge: Number.NaN,
      anyFinePointer: false,
      anyHover: false,
      anyCoarsePointer: false,
      primaryCoarsePointer: false,
      primaryHover: false,
      maxTouchPoints: 0,
      lastPointerType: null,
    });

    expect(jsdomPhone.inputProfile).toBe('touch');
    expect(jsdomPhone.deviceClass).toBe('phone');
    expect(jsdomPhone.inspectorMode).toBe('bottom-sheet');
    expect(jsdomPhone.electronicPlotPipeline).toBe('mobile-sheet-flip');
    expect(jsdomPhone.useTouchTargetSizing).toBe(true);

    const jsdomTablet = resolveDeviceProfile({
      viewportWidth: 744,
      viewportHeight: 1133,
      screenShortEdge: 0,
      anyFinePointer: false,
      anyHover: false,
      anyCoarsePointer: false,
      primaryCoarsePointer: false,
      primaryHover: false,
      maxTouchPoints: 0,
      lastPointerType: null,
    });

    expect(jsdomTablet.inputProfile).toBe('touch');
    expect(jsdomTablet.deviceClass).toBe('tablet');
    expect(jsdomTablet.inspectorMode).toBe('bottom-sheet');
    expect(jsdomTablet.electronicPlotPipeline).toBe('mobile-sheet-flip');
  });
});

describe('hooks/deviceProfile: hybrid laptops, split-screen tablets, pointer transitions, and DOM sync', () => {
  it('classifies touch laptops (hybrid, primary fine+hover, screenShortEdge >= 900) as desktop and toggles supportsHoverReveal with lastPointerType', () => {
    const laptopBase = makeSignals({
      viewportWidth: 1440,
      viewportHeight: 900,
      screenShortEdge: 900,
      anyFinePointer: true,
      anyHover: true,
      anyCoarsePointer: true,
      primaryCoarsePointer: false,
      primaryHover: true,
      maxTouchPoints: 10,
      lastPointerType: 'mouse',
    });

    const withMouse = resolveDeviceProfile(laptopBase);
    expect(withMouse.inputProfile).toBe('hybrid');
    expect(withMouse.deviceClass).toBe('desktop');
    expect(withMouse.useTouchTargetSizing).toBe(false);
    expect(withMouse.supportsHoverReveal).toBe(true);

    const withTouch = resolveDeviceProfile({
      ...laptopBase,
      lastPointerType: 'touch',
    });
    expect(withTouch.deviceClass).toBe('desktop');
    expect(withTouch.supportsHoverReveal).toBe(false);

    const withPen = resolveDeviceProfile({
      ...laptopBase,
      lastPointerType: 'pen',
    });
    expect(withPen.supportsHoverReveal).toBe(true);
  });

  it('keeps split-screen tablets as tablet via physical screenShortEdge and routes narrow split to bottom-sheet', () => {
    const splitTablet = resolveDeviceProfile(
      makeSignals({
        viewportWidth: 540,
        viewportHeight: 1133,
        screenShortEdge: 744,
        anyFinePointer: false,
        anyHover: false,
        anyCoarsePointer: true,
        primaryCoarsePointer: true,
        primaryHover: false,
        maxTouchPoints: 10,
      }),
    );

    expect(splitTablet.deviceClass).toBe('tablet');
    expect(splitTablet.inspectorMode).toBe('bottom-sheet');
    expect(splitTablet.electronicPlotPipeline).toBe('mobile-sheet-flip');
    expect(splitTablet.headerTier).toBe('narrow');
  });

  it('transitions headerTier cleanly across exact four-tier width thresholds (520 / 680 / 1000)', () => {
    expect(resolveDeviceProfile(makeSignals({ viewportWidth: 390 })).headerTier).toBe('compact');
    expect(resolveDeviceProfile(makeSignals({ viewportWidth: 519 })).headerTier).toBe('compact');
    expect(resolveDeviceProfile(makeSignals({ viewportWidth: 520 })).headerTier).toBe('narrow');
    expect(resolveDeviceProfile(makeSignals({ viewportWidth: 679 })).headerTier).toBe('narrow');
    expect(resolveDeviceProfile(makeSignals({ viewportWidth: 680 })).headerTier).toBe('medium');
    expect(resolveDeviceProfile(makeSignals({ viewportWidth: 720, viewportHeight: 1280 })).headerTier).toBe('medium');
    expect(resolveDeviceProfile(makeSignals({ viewportWidth: 999 })).headerTier).toBe('medium');
    expect(resolveDeviceProfile(makeSignals({ viewportWidth: 1000 })).headerTier).toBe('wide');
    expect(resolveDeviceProfile(makeSignals({ viewportWidth: 1080, viewportHeight: 1920 })).headerTier).toBe('wide');
  });

  it('compares profiles by value and normalizes pointer types cleanly', () => {
    const a = resolveDeviceProfile(makeSignals({ viewportWidth: 1400 }));
    const b = resolveDeviceProfile(makeSignals({ viewportWidth: 1320 }));
    const c = resolveDeviceProfile(makeSignals({ viewportWidth: 1100 }));

    expect(areDeviceProfilesEqual(a, b)).toBe(true);
    expect(areDeviceProfilesEqual(a, c)).toBe(false);

    expect(normalizePointerType('mouse')).toBe('mouse');
    expect(normalizePointerType('touch')).toBe('touch');
    expect(normalizePointerType('pen')).toBe('pen');
    expect(normalizePointerType('')).toBeNull();
    expect(normalizePointerType(undefined)).toBeNull();
  });

  it('reads browser signals safely and synchronizes data-* attributes onto root element without redundant writes', () => {
    const prevWin = globalThis.window;
    const prevNav = globalThis.navigator;

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        innerWidth: 744,
        innerHeight: 1133,
        screen: { width: 1133, height: 744 },
        matchMedia: (query: string) => ({
          matches:
            query === '(any-pointer: coarse)' || query === '(pointer: coarse)',
        }),
      },
    });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { maxTouchPoints: 10 },
    });

    try {
      const signals = readDeviceEnvironmentSignals('touch');
      expect(signals).toEqual({
        viewportWidth: 744,
        viewportHeight: 1133,
        screenShortEdge: 744,
        anyFinePointer: false,
        anyHover: false,
        anyCoarsePointer: true,
        primaryCoarsePointer: true,
        primaryHover: false,
        maxTouchPoints: 10,
        lastPointerType: 'touch',
      });

      const profile = resolveDeviceProfile(signals);
      const attrs = new Map<string, string>();
      const setAttributeSpy = vi.fn((k: string, v: string) => {
        attrs.set(k, v);
      });
      const rootStub = {
        getAttribute: (k: string) => attrs.get(k) ?? null,
        setAttribute: setAttributeSpy,
      };

      syncDeviceProfileAttributes(profile, rootStub);
      expect(attrs.get('data-device-class')).toBe('tablet');
      expect(attrs.get('data-input-profile')).toBe('touch');
      expect(attrs.get('data-touch-targets')).toBe('true');
      expect(setAttributeSpy).toHaveBeenCalledTimes(3);

      // Re-syncing identical profile performs zero DOM writes
      syncDeviceProfileAttributes(profile, rootStub);
      expect(setAttributeSpy).toHaveBeenCalledTimes(3);
    } finally {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: prevWin,
      });
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: prevNav,
      });
    }
  });
});
