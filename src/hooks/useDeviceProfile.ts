import { useEffect, useRef, useState } from 'react';
import {
  areDeviceProfilesEqual,
  normalizePointerType,
  resolveDeviceProfile,
  type DeviceEnvironmentSignals,
  type DevicePointerType,
  type DeviceProfile,
} from './deviceProfile';

export const DEVICE_MEDIA_QUERIES = {
  anyFinePointer: '(any-pointer: fine)',
  anyHover: '(any-hover: hover)',
  anyCoarsePointer: '(any-pointer: coarse)',
  primaryCoarsePointer: '(pointer: coarse)',
  primaryHover: '(hover: hover)',
} as const;

const DEVICE_MEDIA_QUERY_LIST: readonly string[] = [
  DEVICE_MEDIA_QUERIES.anyFinePointer,
  DEVICE_MEDIA_QUERIES.anyHover,
  DEVICE_MEDIA_QUERIES.anyCoarsePointer,
  DEVICE_MEDIA_QUERIES.primaryCoarsePointer,
  DEVICE_MEDIA_QUERIES.primaryHover,
];

function matchMediaSafe(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return Boolean(window.matchMedia(query)?.matches);
  } catch {
    return false;
  }
}

/**
 * Captures current browser viewport, screen short edge, pointer media queries,
 * and touch capability signals with SSR and headless JSDOM fallbacks.
 */
export function readDeviceEnvironmentSignals(
  lastPointerType: DevicePointerType | null = null,
): DeviceEnvironmentSignals {
  if (typeof window === 'undefined') {
    return {
      viewportWidth: 1280,
      viewportHeight: 800,
      screenShortEdge: 800,
      anyFinePointer: true,
      anyHover: true,
      anyCoarsePointer: false,
      primaryCoarsePointer: false,
      primaryHover: true,
      maxTouchPoints: 0,
      lastPointerType,
    };
  }

  const viewportWidth =
    Number.isFinite(window.innerWidth) && window.innerWidth > 0
      ? window.innerWidth
      : 0;
  const viewportHeight =
    Number.isFinite(window.innerHeight) && window.innerHeight > 0
      ? window.innerHeight
      : 0;

  const screenWidth =
    typeof window.screen !== 'undefined' &&
    Number.isFinite(window.screen.width) &&
    window.screen.width > 0
      ? window.screen.width
      : 0;
  const screenHeight =
    typeof window.screen !== 'undefined' &&
    Number.isFinite(window.screen.height) &&
    window.screen.height > 0
      ? window.screen.height
      : 0;

  const screenShortEdge =
    screenWidth > 0 && screenHeight > 0
      ? Math.min(screenWidth, screenHeight)
      : Math.min(viewportWidth, viewportHeight);

  const maxTouchPoints =
    typeof navigator !== 'undefined' &&
    typeof navigator.maxTouchPoints === 'number' &&
    Number.isFinite(navigator.maxTouchPoints) &&
    navigator.maxTouchPoints > 0
      ? navigator.maxTouchPoints
      : 0;

  return {
    viewportWidth,
    viewportHeight,
    screenShortEdge,
    anyFinePointer: matchMediaSafe(DEVICE_MEDIA_QUERIES.anyFinePointer),
    anyHover: matchMediaSafe(DEVICE_MEDIA_QUERIES.anyHover),
    anyCoarsePointer: matchMediaSafe(DEVICE_MEDIA_QUERIES.anyCoarsePointer),
    primaryCoarsePointer: matchMediaSafe(
      DEVICE_MEDIA_QUERIES.primaryCoarsePointer,
    ),
    primaryHover: matchMediaSafe(DEVICE_MEDIA_QUERIES.primaryHover),
    maxTouchPoints,
    lastPointerType,
  };
}

/**
 * Synchronizes semantic device-profile attributes onto `document.documentElement`
 * for zero-JS global CSS consumption (such as enlarged touch slider targets).
 */
export function syncDeviceProfileAttributes(
  profile: DeviceProfile,
  targetElement?: Pick<HTMLElement, 'getAttribute' | 'setAttribute'> | null,
): void {
  const root =
    targetElement !== undefined
      ? targetElement
      : typeof document !== 'undefined'
        ? document.documentElement
        : null;
  if (!root) return;

  const nextDeviceClass = profile.deviceClass;
  const nextInputProfile = profile.inputProfile;
  const nextTouchTargets = profile.useTouchTargetSizing ? 'true' : 'false';

  if (root.getAttribute('data-device-class') !== nextDeviceClass) {
    root.setAttribute('data-device-class', nextDeviceClass);
  }
  if (root.getAttribute('data-input-profile') !== nextInputProfile) {
    root.setAttribute('data-input-profile', nextInputProfile);
  }
  if (root.getAttribute('data-touch-targets') !== nextTouchTargets) {
    root.setAttribute('data-touch-targets', nextTouchTargets);
  }
}

/**
 * Reactive two-axis device and input capability hook.
 * Coalesces resize via requestAnimationFrame, observes orientation and all five pointer
 * media queries, tracks lastPointerType via passive capture pointerdown without redundant
 * re-renders, and mirrors semantic data-* attributes onto document.documentElement.
 */
export function useDeviceProfile(): DeviceProfile {
  const lastPointerTypeRef = useRef<DevicePointerType | null>(null);
  const [profile, setProfile] = useState<DeviceProfile>(() =>
    resolveDeviceProfile(readDeviceEnvironmentSignals(null)),
  );

  useEffect(() => {
    syncDeviceProfileAttributes(profile);
  }, [profile]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    let rafId: number | null = null;

    const commitProfile = () => {
      const next = resolveDeviceProfile(
        readDeviceEnvironmentSignals(lastPointerTypeRef.current),
      );
      setProfile((prev) => (areDeviceProfilesEqual(prev, next) ? prev : next));
    };

    const scheduleResizeSync = () => {
      if (typeof window.requestAnimationFrame !== 'function') {
        commitProfile();
        return;
      }
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        commitProfile();
      });
    };

    const handlePointerDown = (event: PointerEvent) => {
      const nextPointerType = normalizePointerType(event.pointerType);
      if (
        nextPointerType === null ||
        nextPointerType === lastPointerTypeRef.current
      ) {
        return;
      }
      lastPointerTypeRef.current = nextPointerType;
      commitProfile();
    };

    // Re-evaluate once after mount in case environment metrics stabilized
    commitProfile();

    window.addEventListener('resize', scheduleResizeSync, { passive: true });
    window.addEventListener('orientationchange', commitProfile);
    window.addEventListener('pointerdown', handlePointerDown, {
      passive: true,
      capture: true,
    });

    const screenOrientation =
      typeof window.screen !== 'undefined' ? window.screen.orientation : null;
    if (
      screenOrientation &&
      typeof screenOrientation.addEventListener === 'function'
    ) {
      screenOrientation.addEventListener('change', commitProfile);
    }

    const cleanups: Array<() => void> = [];
    if (typeof window.matchMedia === 'function') {
      for (const query of DEVICE_MEDIA_QUERY_LIST) {
        const mql = window.matchMedia(query);
        if (!mql) continue;
        if (typeof mql.addEventListener === 'function') {
          mql.addEventListener('change', commitProfile);
          cleanups.push(() => mql.removeEventListener('change', commitProfile));
        } else if (typeof mql.addListener === 'function') {
          mql.addListener(commitProfile);
          cleanups.push(() => mql.removeListener(commitProfile));
        }
      }
    }

    return () => {
      if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener('resize', scheduleResizeSync);
      window.removeEventListener('orientationchange', commitProfile);
      window.removeEventListener('pointerdown', handlePointerDown, {
        capture: true,
      });
      if (
        screenOrientation &&
        typeof screenOrientation.removeEventListener === 'function'
      ) {
        screenOrientation.removeEventListener('change', commitProfile);
      }
      for (const cleanup of cleanups) {
        cleanup();
      }
    };
  }, []);

  return profile;
}
