import {
  useCallback,
  useEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { getPrefersReducedMotion } from './reducedMotion';
import { isWithinEdgeSwipeGuard } from './useImeAnchor';

export const SWIPE_DRAWER_SLOP_PX = 8;
export const SWIPE_DRAWER_VERTICAL_RATIO = 1.15;
export const SWIPE_DRAWER_MAX_RUBBER_BAND_PX = 12;
export const SWIPE_DRAWER_DISMISS_DISTANCE_RATIO = 0.3;
export const SWIPE_DRAWER_DISMISS_VELOCITY_PX_PER_MS = -0.45;
export const SWIPE_DRAWER_VELOCITY_WINDOW_MS = 90;
export const SWIPE_DRAWER_VELOCITY_STALE_MS = 100;
export const SWIPE_DRAWER_SETTLE_DISMISS_MS = 150;
export const SWIPE_DRAWER_SETTLE_REBOUND_MS = 200;

export type DrawerSwipeAxis = 'pending' | 'horizontal' | 'vertical';

export interface HorizontalVelocitySample {
  readonly x: number;
  readonly t: number;
}

export interface UseSwipeDismissDrawerOptions {
  readonly enabled: boolean;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly maxRubberBandPx?: number;
  readonly dismissDistanceRatio?: number;
  readonly dismissVelocityPxPerMs?: number;
}

export interface UseSwipeDismissDrawerReturn {
  readonly drawerRef: RefObject<HTMLElement | null>;
  readonly scrimRef: RefObject<HTMLDivElement | null>;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
}

/**
 * Pure directional intent lock once pointer movement exceeds `SWIPE_DRAWER_SLOP_PX`.
 * Returns `'vertical'` when `|dy| > |dx| * 1.15` so native vertical tree scrolling wins;
 * otherwise locks `'horizontal'` for 1:1 drawer dismissal tracking.
 */
export function resolveDrawerSwipeAxis(
  dx: number,
  dy: number,
  slopPx: number = SWIPE_DRAWER_SLOP_PX,
): DrawerSwipeAxis {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (Math.hypot(absX, absY) < slopPx) {
    return 'pending';
  }
  if (absY > absX * SWIPE_DRAWER_VERTICAL_RATIO) {
    return 'vertical';
  }
  return 'horizontal';
}

/**
 * Pure horizontal drag offset calculation:
 * - Left drag (`dx <= 0`): 1:1 follow clamped to `[-drawerWidth, 0]`
 * - Right pull (`dx > 0`): gentle rubber-band asymptote strictly capped at `<= maxRubberBandPx` (12px)
 */
export function computeDrawerDragOffset(
  dx: number,
  drawerWidthPx: number,
  maxRubberBandPx: number = SWIPE_DRAWER_MAX_RUBBER_BAND_PX,
): number {
  const safeWidth = Math.max(1, drawerWidthPx);
  if (dx <= 0) {
    return Math.max(-safeWidth, dx);
  }
  const damped = (dx * maxRubberBandPx) / (dx + maxRubberBandPx * 2.5);
  return Math.min(maxRubberBandPx, damped);
}

/**
 * Pure synchronized scrim opacity `[0, 1]` corresponding to drawer drag offset.
 */
export function computeDrawerScrimOpacity(
  offsetPx: number,
  drawerWidthPx: number,
): number {
  if (offsetPx >= 0) return 1;
  const safeWidth = Math.max(1, drawerWidthPx);
  const progress = Math.min(1, Math.max(0, 1 + offsetPx / safeWidth));
  return Number(progress.toFixed(4));
}

/**
 * Pure horizontal release velocity (px/ms, negative = leftward flick) over a trailing 90ms window.
 * Rejects stale samples older than `SWIPE_DRAWER_VELOCITY_STALE_MS` (stop-and-hold releases).
 */
export function computeHorizontalSwipeVelocity(
  samples: readonly HorizontalVelocitySample[],
  nowMs: number,
  windowMs: number = SWIPE_DRAWER_VELOCITY_WINDOW_MS,
  staleMs: number = SWIPE_DRAWER_VELOCITY_STALE_MS,
): number {
  if (samples.length < 2) return 0;
  const latest = samples[samples.length - 1]!;
  if (nowMs - latest.t > staleMs) {
    return 0;
  }
  const cutoff = latest.t - windowMs;
  let anchor = samples[0]!;
  for (let i = samples.length - 2; i >= 0; i -= 1) {
    anchor = samples[i]!;
    if (anchor.t <= cutoff) {
      break;
    }
  }
  const dt = latest.t - anchor.t;
  if (dt <= 0) return 0;
  return (latest.x - anchor.x) / dt;
}

/**
 * Pure release decision: dismiss if pulled left by >= 30% of drawer width OR flicked left
 * faster than `-0.45 px/ms` (and never dismiss when offset is positive / pulled right).
 */
export function shouldDismissDrawerOnRelease(
  offsetPx: number,
  velocityPxPerMs: number,
  drawerWidthPx: number,
  distanceRatio: number = SWIPE_DRAWER_DISMISS_DISTANCE_RATIO,
  velocityThresholdPxPerMs: number = SWIPE_DRAWER_DISMISS_VELOCITY_PX_PER_MS,
): boolean {
  if (offsetPx >= 0) return false;
  const safeWidth = Math.max(1, drawerWidthPx);
  if (Math.abs(offsetPx) >= safeWidth * distanceRatio) {
    return true;
  }
  return velocityPxPerMs <= velocityThresholdPxPerMs;
}

/**
 * Pure settle duration honoring `prefers-reduced-motion: reduce`.
 */
export function resolveDrawerSettleDurationMs(
  willDismiss: boolean,
  reducedMotion: boolean,
): number {
  if (reducedMotion) return 0;
  return willDismiss ? SWIPE_DRAWER_SETTLE_DISMISS_MS : SWIPE_DRAWER_SETTLE_REBOUND_MS;
}

function isSwipeIgnoredTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const interactive = target.closest(
    'input, textarea, select, [contenteditable="true"], [role="slider"]',
  );
  return interactive !== null;
}

interface ActiveSwipeSession {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly drawerWidth: number;
  axis: DrawerSwipeAxis;
  lastOffset: number;
  readonly samples: HorizontalVelocitySample[];
}

/**
 * Zero-React-re-render left-swipe drawer dismissal gesture (ADR-15 compliant).
 * Mutates only GPU-composited `transform: translate3d(...)` and scrim `opacity` via DOM refs.
 */
export function useSwipeDismissDrawer({
  enabled,
  open,
  onClose,
  maxRubberBandPx = SWIPE_DRAWER_MAX_RUBBER_BAND_PX,
  dismissDistanceRatio = SWIPE_DRAWER_DISMISS_DISTANCE_RATIO,
  dismissVelocityPxPerMs = SWIPE_DRAWER_DISMISS_VELOCITY_PX_PER_MS,
}: UseSwipeDismissDrawerOptions): UseSwipeDismissDrawerReturn {
  const drawerRef = useRef<HTMLElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const sessionRef = useRef<ActiveSwipeSession | null>(null);
  const cleanupTimerRef = useRef<number | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const clearInlineStyles = useCallback(() => {
    if (cleanupTimerRef.current !== null) {
      window.clearTimeout(cleanupTimerRef.current);
      cleanupTimerRef.current = null;
    }
    const drawer = drawerRef.current;
    const scrim = scrimRef.current;
    if (drawer) {
      drawer.style.transition = '';
      drawer.style.transform = '';
    }
    if (scrim) {
      scrim.style.transition = '';
      scrim.style.opacity = '';
    }
  }, []);

  useEffect(() => {
    if (!open || !enabled) {
      sessionRef.current = null;
      clearInlineStyles();
    }
    return () => {
      sessionRef.current = null;
      clearInlineStyles();
    };
  }, [open, enabled, clearInlineStyles]);

  const applyDragFrame = useCallback((offsetPx: number, drawerWidth: number) => {
    const drawer = drawerRef.current;
    const scrim = scrimRef.current;
    if (drawer) {
      drawer.style.transition = 'none';
      drawer.style.transform = `translate3d(${offsetPx.toFixed(2)}px, 0, 0)`;
    }
    if (scrim) {
      scrim.style.transition = 'none';
      scrim.style.opacity = String(computeDrawerScrimOpacity(offsetPx, drawerWidth));
    }
  }, []);

  const finishGesture = useCallback(
    (session: ActiveSwipeSession, canceled: boolean, releaseTimeMs: number) => {
      sessionRef.current = null;
      if (session.axis !== 'horizontal') {
        clearInlineStyles();
        return;
      }

      const velocity = canceled
        ? 0
        : computeHorizontalSwipeVelocity(session.samples, releaseTimeMs);
      const willDismiss =
        !canceled &&
        shouldDismissDrawerOnRelease(
          session.lastOffset,
          velocity,
          session.drawerWidth,
          dismissDistanceRatio,
          dismissVelocityPxPerMs,
        );
      const reducedMotion = getPrefersReducedMotion();
      const settleMs = resolveDrawerSettleDurationMs(willDismiss, reducedMotion);

      if (willDismiss) {
        clearInlineStyles();
        onCloseRef.current();
        return;
      }

      // Rebound smoothly back to 0px without React re-render
      const drawer = drawerRef.current;
      const scrim = scrimRef.current;
      if (settleMs === 0) {
        clearInlineStyles();
        return;
      }

      if (drawer) {
        drawer.style.transition = `transform ${settleMs}ms var(--ease-instrument, cubic-bezier(0.22, 1, 0.36, 1))`;
        drawer.style.transform = 'translate3d(0, 0, 0)';
      }
      if (scrim) {
        scrim.style.transition = `opacity ${settleMs}ms var(--ease-instrument, cubic-bezier(0.22, 1, 0.36, 1))`;
        scrim.style.opacity = '1';
      }

      if (cleanupTimerRef.current !== null) {
        window.clearTimeout(cleanupTimerRef.current);
      }
      cleanupTimerRef.current = window.setTimeout(() => {
        cleanupTimerRef.current = null;
        clearInlineStyles();
      }, settleMs + 20);
    },
    [clearInlineStyles, dismissDistanceRatio, dismissVelocityPxPerMs],
  );

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!enabled || !open) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (isSwipeIgnoredTarget(event.target)) return;
      if (isWithinEdgeSwipeGuard(event.clientX, window.innerWidth)) return;

      const drawer = drawerRef.current;
      if (!drawer) return;
      if (cleanupTimerRef.current !== null) {
        window.clearTimeout(cleanupTimerRef.current);
        cleanupTimerRef.current = null;
      }

      const drawerWidth = Math.max(1, drawer.getBoundingClientRect().width || 300);
      const now = event.timeStamp || performance.now();
      sessionRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        drawerWidth,
        axis: 'pending',
        lastOffset: 0,
        samples: [{ x: event.clientX, t: now }],
      };
    },
    [enabled, open],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = sessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;

      const dx = event.clientX - session.startX;
      const dy = event.clientY - session.startY;

      if (session.axis === 'pending') {
        const resolved = resolveDrawerSwipeAxis(dx, dy);
        if (resolved === 'pending') return;
        session.axis = resolved;
        if (resolved === 'vertical') {
          sessionRef.current = null;
          return;
        }
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Pointer capture may fail in synthetic or non-primary pointers
        }
      }

      if (session.axis !== 'horizontal') return;

      const now = event.timeStamp || performance.now();
      session.samples.push({ x: event.clientX, t: now });
      if (session.samples.length > 16) {
        session.samples.shift();
      }

      const offset = computeDrawerDragOffset(dx, session.drawerWidth, maxRubberBandPx);
      session.lastOffset = offset;
      applyDragFrame(offset, session.drawerWidth);
    },
    [applyDragFrame, maxRubberBandPx],
  );

  const onPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = sessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        try {
          event.currentTarget.releasePointerCapture(event.pointerId);
        } catch {
          // Ignore release failure
        }
      }
      finishGesture(session, false, event.timeStamp || performance.now());
    },
    [finishGesture],
  );

  const onPointerCancel = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = sessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        try {
          event.currentTarget.releasePointerCapture(event.pointerId);
        } catch {
          // Ignore release failure
        }
      }
      finishGesture(session, true, event.timeStamp || performance.now());
    },
    [finishGesture],
  );

  return {
    drawerRef,
    scrimRef,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
  };
}
