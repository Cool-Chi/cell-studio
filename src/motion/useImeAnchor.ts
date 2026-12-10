import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { getPrefersReducedMotion } from './reducedMotion';

export const DEFAULT_TOUCH_IME_HEIGHT_PX = 300;
export const IME_MIN_LEARN_HEIGHT_PX = 120;
export const IME_LEARN_STABLE_MS = 180;
export const IME_PEAK_DETECT_PX = 40;
export const IME_DISMISS_DROP_PX = 12;
export const IME_DISMISS_GUARD_MS = 280;
export const IME_EDGE_SWIPE_GUARD_PX = 28;
const IME_ADJUST_TRANSITION = 'transform 220ms cubic-bezier(0.4, 0, 0.2, 1)';
const IME_TOP_SAFE_MARGIN_PX = 24;

let rememberedImeHeightPx: number | null = null;

export function computeImeExtraPx(
  innerHeight: number,
  visualViewportHeight: number,
  visualViewportOffsetTop: number,
): number {
  return Math.max(0, innerHeight - visualViewportHeight - visualViewportOffsetTop);
}

export function isWithinEdgeSwipeGuard(
  clientX: number,
  viewportWidth: number,
  guardPx = IME_EDGE_SWIPE_GUARD_PX,
): boolean {
  if (!Number.isFinite(clientX) || !Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return false;
  }
  return clientX < guardPx || clientX > viewportWidth - guardPx;
}

export function computeSafeImeAnchorOffset(
  targetImePx: number,
  panelHeight: number,
  viewportHeight: number,
  topMargin = IME_TOP_SAFE_MARGIN_PX,
): number {
  if (!Number.isFinite(targetImePx) || targetImePx <= 0) return 0;
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return 0;
  if (!Number.isFinite(panelHeight) || panelHeight <= 0) return targetImePx;

  const maxLift = Math.max(0, viewportHeight - panelHeight - topMargin);
  return Math.min(targetImePx, maxLift);
}

export function getRememberedImeHeightPx(isTouchDevice: boolean): number {
  if (!isTouchDevice) return 0;
  return rememberedImeHeightPx ?? DEFAULT_TOUCH_IME_HEIGHT_PX;
}

export function updateRememberedImeHeightPx(heightPx: number): void {
  if (Number.isFinite(heightPx) && heightPx > IME_MIN_LEARN_HEIGHT_PX) {
    rememberedImeHeightPx = Math.round(heightPx);
  }
}

export function resetRememberedImeHeightForTest(): void {
  rememberedImeHeightPx = null;
}

export function detectTouchMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof document !== 'undefined' && document.documentElement) {
    const { deviceClass, inputProfile } = document.documentElement.dataset;
    if (deviceClass === 'phone' || inputProfile === 'touch') {
      return true;
    }
    if (deviceClass === 'desktop' || deviceClass === 'tablet' || inputProfile === 'fine' || inputProfile === 'hybrid') {
      return false;
    }
  }
  if (typeof window.matchMedia === 'function') {
    if (window.matchMedia('(pointer: coarse)').matches) {
      return true;
    }
  }
  return (
    typeof navigator !== 'undefined' &&
    navigator.maxTouchPoints > 0 &&
    window.innerWidth < 1024
  );
}

export interface UseImeAnchorReturn {
  readonly isTouchMobile: boolean;
  readonly isImeOpenOrGuarded: () => boolean;
}

/**
 * Tracks mobile soft-keyboard height via `window.visualViewport`, remembers stable IME height
 * across sessions, and anchors text-input modals on the very first frame to prevent layout jumps.
 */
export function useImeAnchor(
  enabled: boolean,
  anchorWrapperRef: RefObject<HTMLElement | null>,
): UseImeAnchorReturn {
  const isTouchMobile = detectTouchMobileDevice();
  const active = enabled && isTouchMobile;

  const currentImeExtraRef = useRef<number>(0);
  const peakImeRef = useRef<number>(0);
  const lastImeDismissTimeRef = useRef<number>(-Infinity);
  const learnTimerRef = useRef<number | null>(null);
  const hasDismissedInSessionRef = useRef<boolean>(false);

  const clearLearnTimer = useCallback(() => {
    if (learnTimerRef.current !== null) {
      window.clearTimeout(learnTimerRef.current);
      learnTimerRef.current = null;
    }
  }, []);

  const readCurrentImeExtra = useCallback((): number => {
    if (typeof window === 'undefined' || !window.visualViewport) return 0;
    const vv = window.visualViewport;
    return computeImeExtraPx(window.innerHeight, vv.height, vv.offsetTop);
  }, []);

  const applyOffset = useCallback(
    (rawOffsetPx: number, animate: boolean) => {
      const el = anchorWrapperRef.current;
      if (!el || typeof window === 'undefined') return;

      const panelHeight = el.getBoundingClientRect().height;
      const safeOffset = computeSafeImeAnchorOffset(
        rawOffsetPx,
        panelHeight,
        window.innerHeight,
      );

      if (animate && !getPrefersReducedMotion()) {
        el.style.transition = IME_ADJUST_TRANSITION;
      } else {
        el.style.transition = 'none';
      }

      if (safeOffset <= 0.5) {
        el.style.transform = '';
      } else {
        el.style.transform = `translate3d(0, -${safeOffset.toFixed(1)}px, 0)`;
      }
    },
    [anchorWrapperRef],
  );

  // First-frame anchor before paint when enabled on mobile touch devices
  useLayoutEffect(() => {
    if (!active) {
      const el = anchorWrapperRef.current;
      if (el) {
        el.style.transition = '';
        el.style.transform = '';
      }
      return;
    }

    hasDismissedInSessionRef.current = false;
    const currentExtra = readCurrentImeExtra();
    currentImeExtraRef.current = currentExtra;
    peakImeRef.current = currentExtra;

    const initialAnchor = Math.max(getRememberedImeHeightPx(true), currentExtra);
    applyOffset(initialAnchor, false);
  }, [active, anchorWrapperRef, applyOffset, readCurrentImeExtra]);

  // Listen to visualViewport changes for IME learning, expansion, and manual dismiss detection
  useEffect(() => {
    if (!active || typeof window === 'undefined' || !window.visualViewport) {
      return;
    }

    const vv = window.visualViewport;

    const handleViewportChange = () => {
      const imeExtra = readCurrentImeExtra();
      currentImeExtraRef.current = imeExtra;

      // Detect manual keyboard dismissal after IME was open > 40px
      if (
        peakImeRef.current > IME_PEAK_DETECT_PX &&
        imeExtra < peakImeRef.current - IME_DISMISS_DROP_PX
      ) {
        lastImeDismissTimeRef.current = performance.now();
        hasDismissedInSessionRef.current = true;
        peakImeRef.current = imeExtra;
      } else if (imeExtra > peakImeRef.current) {
        peakImeRef.current = imeExtra;
        if (imeExtra > IME_PEAK_DETECT_PX) {
          hasDismissedInSessionRef.current = false;
        }
      }

      // Learn stable IME height after 180ms when > 120px
      clearLearnTimer();
      if (imeExtra > IME_MIN_LEARN_HEIGHT_PX) {
        const candidateHeight = imeExtra;
        learnTimerRef.current = window.setTimeout(() => {
          learnTimerRef.current = null;
          updateRememberedImeHeightPx(candidateHeight);
        }, IME_LEARN_STABLE_MS);
      }

      // Adjust anchor smoothly if keyboard grew beyond remembered height or dismissed
      const remembered = getRememberedImeHeightPx(true);
      const nextTarget = hasDismissedInSessionRef.current
        ? imeExtra
        : Math.max(remembered, imeExtra);
      applyOffset(nextTarget, true);
    };

    vv.addEventListener('resize', handleViewportChange);
    vv.addEventListener('scroll', handleViewportChange);

    return () => {
      clearLearnTimer();
      vv.removeEventListener('resize', handleViewportChange);
      vv.removeEventListener('scroll', handleViewportChange);
    };
  }, [active, applyOffset, clearLearnTimer, readCurrentImeExtra]);

  const isImeOpenOrGuarded = useCallback((): boolean => {
    if (!isTouchMobile) return false;
    const liveExtra = Math.max(currentImeExtraRef.current, readCurrentImeExtra());
    if (liveExtra > IME_PEAK_DETECT_PX) return true;
    return performance.now() - lastImeDismissTimeRef.current <= IME_DISMISS_GUARD_MS;
  }, [isTouchMobile, readCurrentImeExtra]);

  return {
    isTouchMobile,
    isImeOpenOrGuarded,
  };
}
