import {
  useCallback,
  useEffect,
  useRef,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { getPrefersReducedMotion } from './reducedMotion';

export const SWIPE_DRAWER_SLOP_PX = 6;
export const SWIPE_DRAWER_HORIZONTAL_MIN_RATIO = 0.85;
export const SWIPE_DRAWER_VERTICAL_RATIO = 1.25;
export const SWIPE_DRAWER_LEFT_EDGE_GUARD_PX = 20;
export const SWIPE_DRAWER_RIGHT_EDGE_GUARD_PX = 20;
export const SWIPE_DRAWER_MAX_RUBBER_BAND_PX = 12;
export const SWIPE_DRAWER_DISMISS_DISTANCE_RATIO = 0.3;
export const SWIPE_DRAWER_DISMISS_VELOCITY_PX_PER_MS = -0.45;
export const SWIPE_DRAWER_VELOCITY_WINDOW_MS = 90;
export const SWIPE_DRAWER_VELOCITY_STALE_MS = 100;
export const SWIPE_DRAWER_SETTLE_DISMISS_MS = 150;
export const SWIPE_DRAWER_SETTLE_REBOUND_MS = 200;

export type DrawerSwipeSide = 'left' | 'right';
export type DrawerSwipeAxis = 'pending' | 'horizontal' | 'vertical';

export interface HorizontalVelocitySample {
  readonly x: number;
  readonly t: number;
}

export interface UseSwipeDismissDrawerOptions {
  readonly enabled: boolean;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly side?: DrawerSwipeSide;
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
  readonly onClickCapture: (event: ReactMouseEvent<HTMLElement>) => void;
}

/**
 * Pure directional intent lock once pointer movement exceeds `SWIPE_DRAWER_SLOP_PX` (6px).
 * - Locks `'horizontal'` immediately for natural thumb-arc dismiss swipes
 *   (`dx < 0` for `'left'`, `dx > 0` for `'right'`, with `|dx| >= |dy| * 0.85`).
 * - Locks `'vertical'` only when `|dy| > |dx| * 1.25` so native vertical tree/panel scrolling wins.
 * - Otherwise locks `'horizontal'` (e.g. opposite pull rubber-band damping).
 */
export function resolveDrawerSwipeAxis(
  dx: number,
  dy: number,
  slopPx: number = SWIPE_DRAWER_SLOP_PX,
  side: DrawerSwipeSide = 'left',
): DrawerSwipeAxis {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (Math.hypot(absX, absY) < slopPx) {
    return 'pending';
  }
  const isDismissDirection = side === 'right' ? dx > 0 : dx < 0;
  if (isDismissDirection && absX >= absY * SWIPE_DRAWER_HORIZONTAL_MIN_RATIO) {
    return 'horizontal';
  }
  if (absY > absX * SWIPE_DRAWER_VERTICAL_RATIO) {
    return 'vertical';
  }
  return 'horizontal';
}

/**
 * Pure horizontal drag offset calculation:
 * - `'left'`: left drag (`dx <= 0`) follows 1:1 clamped to `[-drawerWidth, 0]`,
 *   right pull (`dx > 0`) applies gentle rubber-band capped at `<= maxRubberBandPx` (12px).
 * - `'right'`: right drag (`dx >= 0`) follows 1:1 clamped to `[0, drawerWidth]`,
 *   left pull (`dx < 0`) applies gentle rubber-band capped at `>= -maxRubberBandPx` (-12px).
 */
export function computeDrawerDragOffset(
  dx: number,
  drawerWidthPx: number,
  maxRubberBandPx: number = SWIPE_DRAWER_MAX_RUBBER_BAND_PX,
  side: DrawerSwipeSide = 'left',
): number {
  const safeWidth = Math.max(1, drawerWidthPx);
  if (side === 'right') {
    if (dx >= 0) {
      return Math.min(safeWidth, dx);
    }
    const absDx = -dx;
    const damped = (absDx * maxRubberBandPx) / (absDx + maxRubberBandPx * 2.5);
    return -Math.min(maxRubberBandPx, damped);
  }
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
  side: DrawerSwipeSide = 'left',
): number {
  const safeWidth = Math.max(1, drawerWidthPx);
  if (side === 'right') {
    if (offsetPx <= 0) return 1;
    const progress = Math.min(1, Math.max(0, 1 - offsetPx / safeWidth));
    return Number(progress.toFixed(4));
  }
  if (offsetPx >= 0) return 1;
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
 * Pure release decision:
 * - `'left'`: dismiss if pulled left by >= 30% of drawer width OR flicked left <= `-0.45 px/ms`
 *   (never dismiss when offset >= 0).
 * - `'right'`: dismiss if pulled right by >= 30% of drawer width OR flicked right >= `+0.45 px/ms`
 *   (never dismiss when offset <= 0).
 */
export function shouldDismissDrawerOnRelease(
  offsetPx: number,
  velocityPxPerMs: number,
  drawerWidthPx: number,
  distanceRatio: number = SWIPE_DRAWER_DISMISS_DISTANCE_RATIO,
  velocityThresholdPxPerMs?: number,
  side: DrawerSwipeSide = 'left',
): boolean {
  const safeWidth = Math.max(1, drawerWidthPx);
  if (side === 'right') {
    if (offsetPx <= 0) return false;
    if (offsetPx >= safeWidth * distanceRatio) {
      return true;
    }
    const threshold =
      velocityThresholdPxPerMs !== undefined
        ? Math.abs(velocityThresholdPxPerMs)
        : Math.abs(SWIPE_DRAWER_DISMISS_VELOCITY_PX_PER_MS);
    return velocityPxPerMs >= threshold;
  }
  if (offsetPx >= 0) return false;
  if (Math.abs(offsetPx) >= safeWidth * distanceRatio) {
    return true;
  }
  const threshold =
    velocityThresholdPxPerMs !== undefined
      ? velocityThresholdPxPerMs
      : SWIPE_DRAWER_DISMISS_VELOCITY_PX_PER_MS;
  return velocityPxPerMs <= threshold;
}

/**
 * Pure OS back-gesture edge guard check:
 * - `'left'`: guards leftmost `guardPx` (`clientX < 20`).
 * - `'right'`: guards rightmost `guardPx` (`clientX > viewportWidth - 20`).
 */
export function isWithinDrawerEdgeGuard(
  clientX: number,
  viewportWidth: number,
  side: DrawerSwipeSide = 'left',
  guardPx: number = side === 'right'
    ? SWIPE_DRAWER_RIGHT_EDGE_GUARD_PX
    : SWIPE_DRAWER_LEFT_EDGE_GUARD_PX,
): boolean {
  if (!Number.isFinite(clientX)) return false;
  if (side === 'right') {
    if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) return false;
    return clientX > viewportWidth - guardPx;
  }
  return clientX < guardPx;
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

export const SWIPE_IGNORED_TARGET_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [role="slider"], [data-no-drawer-swipe]';

/**
 * Allows starting a drawer swipe from anywhere inside the drawer (including `<button>`,
 * `[role="treeitem"]`, header, or scrim) except text inputs, selects, sliders, or explicit
 * `[data-no-drawer-swipe]` elements.
 */
export function isSwipeIgnoredTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false;
  return (target as Element).closest(SWIPE_IGNORED_TARGET_SELECTOR) !== null;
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
 * Zero-React-re-render symmetric swipe drawer dismissal gesture (ADR-015 compliant).
 * Supports both left-edge (`side: 'left'`, default) and right-edge (`side: 'right'`) overlay
 * drawers. Mutates only GPU-composited `transform: translate3d(...)` and scrim `opacity` via DOM
 * refs, disables CSS transition immediately upon horizontal lock, and suppresses synthetic
 * post-drag clicks in the capture phase so swiping across rows or buttons never triggers clicks.
 */
export function useSwipeDismissDrawer({
  enabled,
  open,
  onClose,
  side = 'left',
  maxRubberBandPx = SWIPE_DRAWER_MAX_RUBBER_BAND_PX,
  dismissDistanceRatio = SWIPE_DRAWER_DISMISS_DISTANCE_RATIO,
  dismissVelocityPxPerMs,
}: UseSwipeDismissDrawerOptions): UseSwipeDismissDrawerReturn {
  const drawerRef = useRef<HTMLElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const sessionRef = useRef<ActiveSwipeSession | null>(null);
  const suppressNextClickRef = useRef<boolean>(false);
  const suppressClickTimerRef = useRef<number | null>(null);
  const cleanupTimerRef = useRef<number | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const clearClickSuppressionTimer = useCallback(() => {
    if (suppressClickTimerRef.current !== null) {
      window.clearTimeout(suppressClickTimerRef.current);
      suppressClickTimerRef.current = null;
    }
  }, []);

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
      suppressNextClickRef.current = false;
      clearClickSuppressionTimer();
      clearInlineStyles();
    }
    return () => {
      sessionRef.current = null;
      suppressNextClickRef.current = false;
      clearClickSuppressionTimer();
      clearInlineStyles();
    };
  }, [open, enabled, clearClickSuppressionTimer, clearInlineStyles]);

  const applyDragFrame = useCallback(
    (offsetPx: number, drawerWidth: number) => {
      const drawer = drawerRef.current;
      const scrim = scrimRef.current;
      if (drawer) {
        drawer.style.transition = 'none';
        drawer.style.transform = `translate3d(${offsetPx.toFixed(2)}px, 0, 0)`;
      }
      if (scrim) {
        scrim.style.transition = 'none';
        scrim.style.opacity = String(
          computeDrawerScrimOpacity(offsetPx, drawerWidth, side),
        );
      }
    },
    [side],
  );

  const finishGesture = useCallback(
    (session: ActiveSwipeSession, canceled: boolean, releaseTimeMs: number) => {
      sessionRef.current = null;
      if (session.axis !== 'horizontal') {
        clearInlineStyles();
        return;
      }

      // Keep click suppression armed briefly across the macrotask so the synthetic
      // click emitted right after pointerup is swallowed in the capture phase.
      suppressNextClickRef.current = true;
      clearClickSuppressionTimer();
      suppressClickTimerRef.current = window.setTimeout(() => {
        suppressClickTimerRef.current = null;
        suppressNextClickRef.current = false;
      }, 120);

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
          side,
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
    [
      clearClickSuppressionTimer,
      clearInlineStyles,
      dismissDistanceRatio,
      dismissVelocityPxPerMs,
      side,
    ],
  );

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!enabled || !open) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (isSwipeIgnoredTarget(event.target)) return;
      // Guard the outer 20px system back-swipe edge corresponding to the drawer side
      if (isWithinDrawerEdgeGuard(event.clientX, window.innerWidth, side)) return;

      const drawer = drawerRef.current;
      if (!drawer) return;
      if (cleanupTimerRef.current !== null) {
        window.clearTimeout(cleanupTimerRef.current);
        cleanupTimerRef.current = null;
      }
      suppressNextClickRef.current = false;
      clearClickSuppressionTimer();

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
    [clearClickSuppressionTimer, enabled, open, side],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = sessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;

      const dx = event.clientX - session.startX;
      const dy = event.clientY - session.startY;

      if (session.axis === 'pending') {
        const resolved = resolveDrawerSwipeAxis(dx, dy, SWIPE_DRAWER_SLOP_PX, side);
        if (resolved === 'pending') return;
        session.axis = resolved;
        if (resolved === 'vertical') {
          sessionRef.current = null;
          return;
        }
        suppressNextClickRef.current = true;
        const drawer = drawerRef.current;
        const scrim = scrimRef.current;
        if (drawer) {
          drawer.style.transition = 'none';
        }
        if (scrim) {
          scrim.style.transition = 'none';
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

      const offset = computeDrawerDragOffset(
        dx,
        session.drawerWidth,
        maxRubberBandPx,
        side,
      );
      session.lastOffset = offset;
      applyDragFrame(offset, session.drawerWidth);
    },
    [applyDragFrame, maxRubberBandPx, side],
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

  const onClickCapture = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      if (!suppressNextClickRef.current) return;
      suppressNextClickRef.current = false;
      clearClickSuppressionTimer();
      event.preventDefault();
      event.stopPropagation();
    },
    [clearClickSuppressionTimer],
  );

  return {
    drawerRef,
    scrimRef,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onClickCapture,
  };
}
