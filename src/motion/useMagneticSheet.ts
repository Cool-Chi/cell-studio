import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { flushSync } from 'react-dom';
import { getPrefersReducedMotion } from './reducedMotion';
import {
  resolveMagneticSnap1D,
  stepSpring,
  type MagneticAnchor1D,
  type MagneticSnapResult,
  type SpringConfig,
  type SpringState,
} from './spring';

export type SheetSnapId = 'collapsed' | 'half' | 'full';

export interface SheetAnchorMetrics {
  readonly collapsed: number;
  readonly half: number;
  readonly full: number;
}

export const SHEET_COLLAPSED_HEIGHT_PX = 48;
export const SHEET_HALF_MAX_HEIGHT_PX = 340;
export const SHEET_HALF_VIEWPORT_RATIO = 0.4;
export const SHEET_FULL_VIEWPORT_RATIO = 0.78;

export const SHEET_ENTER_RADIUS_PX = 72;
export const SHEET_EXIT_RADIUS_PX = 90;
export const SHEET_RELEASE_WEIGHT_THRESHOLD = 0.35;
export const SHEET_FLICK_VELOCITY_PX_PER_SEC = 420;
export const SHEET_DRAG_SLOP_PX = 8;

export const SHEET_FOLLOW_SPRING: SpringConfig = {
  dampingRatio: 0.85,
  stiffness: 520,
  threshold: 0.5,
};

export function computeSheetAnchors(
  viewportHeight: number,
  safeBottomPx = 0,
): readonly MagneticAnchor1D<SheetSnapId>[] {
  const safeHeight = Number.isFinite(viewportHeight)
    ? Math.max(240, viewportHeight)
    : 800;
  const safeInset = Number.isFinite(safeBottomPx) ? Math.max(0, Math.round(safeBottomPx)) : 0;
  const collapsed = SHEET_COLLAPSED_HEIGHT_PX + safeInset;
  const half = Math.max(
    collapsed + 48,
    Math.min(Math.round(safeHeight * SHEET_HALF_VIEWPORT_RATIO), SHEET_HALF_MAX_HEIGHT_PX),
  );
  const full = Math.max(
    half + 64,
    Math.round(safeHeight * SHEET_FULL_VIEWPORT_RATIO),
  );

  return [
    { id: 'collapsed', position: collapsed },
    { id: 'half', position: half },
    { id: 'full', position: full },
  ];
}

export function getAnchorPosition(
  anchors: readonly MagneticAnchor1D<SheetSnapId>[],
  id: SheetSnapId,
): number {
  for (let i = 0; i < anchors.length; i += 1) {
    if (anchors[i]!.id === id) return anchors[i]!.position;
  }
  return SHEET_COLLAPSED_HEIGHT_PX;
}

export function extractAnchorMetrics(
  anchors: readonly MagneticAnchor1D<SheetSnapId>[],
): SheetAnchorMetrics {
  return {
    collapsed: getAnchorPosition(anchors, 'collapsed'),
    half: getAnchorPosition(anchors, 'half'),
    full: getAnchorPosition(anchors, 'full'),
  };
}

/**
 * Maps current portrait sheet visual height to the 3D viewport bottom inset.
 * Smoothly tracks sheet height between `collapsed` and `half`, and stays locked at `half`
 * when expanding further to `full` (covered by the translucent backdrop).
 */
export function computeViewportInsetFromSheetHeight(
  visualHeightPx: number,
  collapsedHeightPx: number,
  halfHeightPx: number,
): number {
  const minInset = Number.isFinite(collapsedHeightPx) ? Math.max(0, collapsedHeightPx) : 0;
  const maxInset = Number.isFinite(halfHeightPx)
    ? Math.max(minInset, halfHeightPx)
    : minInset;
  if (!Number.isFinite(visualHeightPx)) return minInset;
  return Math.max(minInset, Math.min(maxInset, visualHeightPx));
}

/**
 * Computes normalized [0, 1] opacity progress for the full-sheet backdrop
 * as the sheet travels between `half` and `full`.
 */
export function computeBackdropProgress(
  visualHeightPx: number,
  halfHeightPx: number,
  fullHeightPx: number,
): number {
  if (!Number.isFinite(visualHeightPx)) return 0;
  const span = fullHeightPx - halfHeightPx;
  if (span <= 1) return visualHeightPx > halfHeightPx ? 1 : 0;
  const raw = (visualHeightPx - halfHeightPx) / span;
  return Math.max(0, Math.min(1, raw));
}

export function computeBlendedMagneticHeight(
  pointerHeight: number,
  anchors: readonly MagneticAnchor1D<SheetSnapId>[],
  activeMagnetId: SheetSnapId | null,
): {
  readonly blendedHeight: number;
  readonly magnet: MagneticSnapResult<SheetSnapId>;
} {
  const magnet = resolveMagneticSnap1D(
    pointerHeight,
    anchors,
    activeMagnetId,
    SHEET_ENTER_RADIUS_PX,
    SHEET_EXIT_RADIUS_PX,
  );

  const blendedHeight =
    magnet.activeId !== null && magnet.targetPosition !== null
      ? pointerHeight + (magnet.targetPosition - pointerHeight) * magnet.weight
      : pointerHeight;

  return { blendedHeight, magnet };
}

export function resolveSheetReleaseSnap(
  pointerHeight: number,
  velocityUpPxPerSec: number,
  anchors: readonly MagneticAnchor1D<SheetSnapId>[],
  magnet: MagneticSnapResult<SheetSnapId>,
  startSnap: SheetSnapId,
): SheetSnapId {
  const collapsedPos = getAnchorPosition(anchors, 'collapsed');
  const halfPos = getAnchorPosition(anchors, 'half');
  const fullPos = getAnchorPosition(anchors, 'full');

  // 1. Fast directional flick takes priority
  if (Math.abs(velocityUpPxPerSec) >= SHEET_FLICK_VELOCITY_PX_PER_SEC) {
    if (velocityUpPxPerSec > 0) {
      if (pointerHeight >= (halfPos + fullPos) / 2) return 'full';
      return startSnap === 'collapsed' ? 'half' : 'full';
    }
    if (pointerHeight <= (collapsedPos + halfPos) / 2) return 'collapsed';
    return startSnap === 'full' ? 'half' : 'collapsed';
  }

  // 2. Strong magnetic pull locks to the active magnetic anchor
  if (
    magnet.activeId !== null &&
    magnet.weight >= SHEET_RELEASE_WEIGHT_THRESHOLD
  ) {
    return magnet.activeId;
  }

  // 3. Fallback to nearest anchor
  let nearestId: SheetSnapId = startSnap;
  let nearestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < anchors.length; i += 1) {
    const anchor = anchors[i]!;
    const dist = Math.abs(pointerHeight - anchor.position);
    if (dist < nearestDist) {
      nearestDist = dist;
      nearestId = anchor.id;
    }
  }
  return nearestId;
}

function setPointerCaptureSafe(el: HTMLElement, pointerId: number): void {
  try {
    if (typeof el.setPointerCapture === 'function') {
      el.setPointerCapture(pointerId);
    }
  } catch {
    // Ignore synthetic/non-captured pointer events
  }
}

function releasePointerCaptureSafe(el: HTMLElement, pointerId: number): void {
  try {
    if (typeof el.hasPointerCapture === 'function' && el.hasPointerCapture(pointerId)) {
      el.releasePointerCapture(pointerId);
    }
  } catch {
    // Ignore synthetic/non-captured pointer events
  }
}

export interface UseMagneticSheetOptions {
  readonly snap: SheetSnapId;
  readonly enabled: boolean;
  readonly onCommitSnap: (next: SheetSnapId) => void;
  readonly onVisualHeightChange?: (
    visualHeightPx: number,
    anchors: SheetAnchorMetrics,
  ) => void;
}

export interface UseMagneticSheetReturn {
  readonly sheetRef: RefObject<HTMLElement | null>;
  readonly isTransitioning: boolean;
  readonly isDraggingFromCollapsed: boolean;
  readonly animateToSnap: (targetSnap: SheetSnapId) => void;
  readonly handleDragPointerDown: (
    event: ReactPointerEvent<HTMLElement>,
    options?: { readonly allowInteractiveChild?: boolean },
  ) => void;
  readonly handleDragPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly handleDragPointerEnd: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly consumeSuppressedCollapsedClick: () => boolean;
}

interface DragSession {
  pointerId: number;
  startY: number;
  startSnap: SheetSnapId;
  startHeight: number;
  anchors: readonly MagneticAnchor1D<SheetSnapId>[];
  fullHeight: number;
  collapsedHeight: number;
  engaged: boolean;
  lastClientY: number;
  lastTimestamp: number;
  velocityUp: number;
  activeMagnetId: SheetSnapId | null;
  lastMagnet: MagneticSnapResult<SheetSnapId>;
  pointerHeight: number;
}

/**
 * 1D magnetic three-snap mobile sheet hook (`magnetic-attraction`).
 * Drives both manual drag and programmatic snap button transitions through the same
 * GPU `translate3d` spring loop, emits zero-re-render visual height updates for 3D camera
 * & floating chrome synchronization, and commits React state synchronously via `flushSync`
 * before clearing inline styles so settling produces zero flicker.
 */
export function useMagneticSheet({
  snap,
  enabled,
  onCommitSnap,
  onVisualHeightChange,
}: UseMagneticSheetOptions): UseMagneticSheetReturn {
  const sheetRef = useRef<HTMLElement | null>(null);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [isDraggingFromCollapsed, setIsDraggingFromCollapsed] = useState(false);

  const snapRef = useRef<SheetSnapId>(snap);
  snapRef.current = snap;
  const enabledRef = useRef<boolean>(enabled);
  enabledRef.current = enabled;
  const onCommitSnapRef = useRef(onCommitSnap);
  onCommitSnapRef.current = onCommitSnap;
  const onVisualHeightChangeRef = useRef(onVisualHeightChange);
  onVisualHeightChangeRef.current = onVisualHeightChange;

  const dragRef = useRef<DragSession | null>(null);
  const suppressCollapsedClickRef = useRef<boolean>(false);

  const springStateRef = useRef<SpringState>({ value: SHEET_COLLAPSED_HEIGHT_PX, velocity: 0 });
  const currentVisualHeightRef = useRef<number>(SHEET_COLLAPSED_HEIGHT_PX);
  const targetHeightRef = useRef<number>(SHEET_COLLAPSED_HEIGHT_PX);
  const fullHeightRef = useRef<number>(0);
  const anchorsRef = useRef<readonly MagneticAnchor1D<SheetSnapId>[]>(computeSheetAnchors(800));
  const isAnimatingRef = useRef<boolean>(false);
  const settlingSnapRef = useRef<SheetSnapId | null>(null);
  const committedByHookSnapRef = useRef<SheetSnapId | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastTimeRef = useRef<number>(0);

  const getLiveAnchors = useCallback((): readonly MagneticAnchor1D<SheetSnapId>[] => {
    const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;
    let safeBottomPx = 0;
    const el = sheetRef.current;
    if (el && typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      const parsed = parseFloat(window.getComputedStyle(el).paddingBottom);
      if (Number.isFinite(parsed) && parsed > 0) {
        safeBottomPx = parsed;
      }
    }
    const next = computeSheetAnchors(viewportH, safeBottomPx);
    anchorsRef.current = next;
    return next;
  }, []);

  const emitVisualHeight = useCallback(
    (visualHeightPx: number, anchors: readonly MagneticAnchor1D<SheetSnapId>[]) => {
      currentVisualHeightRef.current = visualHeightPx;
      onVisualHeightChangeRef.current?.(visualHeightPx, extractAnchorMetrics(anchors));
    },
    [],
  );

  const stopRaf = useCallback(() => {
    if (rafIdRef.current !== null) {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    lastTimeRef.current = 0;
  }, []);

  const clearSheetInlineStyles = useCallback(() => {
    const el = sheetRef.current;
    if (!el) return;
    el.style.height = '';
    el.style.transform = '';
    el.style.willChange = '';
  }, []);

  const applySheetHeightTransform = useCallback(
    (
      visualHeight: number,
      fullHeight: number,
      anchors: readonly MagneticAnchor1D<SheetSnapId>[],
    ) => {
      const collapsedH = getAnchorPosition(anchors, 'collapsed');
      const clampedVisual = Math.max(collapsedH, Math.min(fullHeight + 24, visualHeight));
      const el = sheetRef.current;
      if (el) {
        const offsetY = fullHeight - clampedVisual;
        el.style.height = `${fullHeight}px`;
        el.style.willChange = 'transform';
        el.style.transform = `translate3d(0, ${offsetY.toFixed(2)}px, 0)`;
      }
      emitVisualHeight(clampedVisual, anchors);
    },
    [emitVisualHeight],
  );

  const finishSettle = useCallback(
    (targetSnap: SheetSnapId, useSyncFlush: boolean) => {
      stopRaf();
      settlingSnapRef.current = null;
      isAnimatingRef.current = false;

      const anchors = getLiveAnchors();
      const finalHeight = getAnchorPosition(anchors, targetSnap);
      springStateRef.current = { value: finalHeight, velocity: 0 };
      targetHeightRef.current = finalHeight;
      emitVisualHeight(finalHeight, anchors);

      committedByHookSnapRef.current = targetSnap;

      const commitState = () => {
        setIsTransitioning(false);
        setIsDraggingFromCollapsed(false);
        onCommitSnapRef.current(targetSnap);
      };

      if (useSyncFlush) {
        // Synchronously commit final React snap classes FIRST, then clear inline styles
        // in the exact same browser frame so there is 0px jump and 0 blank-frame flash.
        flushSync(commitState);
        clearSheetInlineStyles();
      } else {
        commitState();
        clearSheetInlineStyles();
      }
    },
    [clearSheetInlineStyles, emitVisualHeight, getLiveAnchors, stopRaf],
  );

  const startSpringLoop = useCallback(() => {
    if (rafIdRef.current !== null) return;
    lastTimeRef.current = 0;

    const tick = (now: number) => {
      const prev = lastTimeRef.current;
      lastTimeRef.current = now;
      const dt = prev === 0 ? 1 / 60 : Math.max(0, (now - prev) / 1000);

      const next = stepSpring(
        springStateRef.current,
        targetHeightRef.current,
        SHEET_FOLLOW_SPRING,
        dt,
      );
      springStateRef.current = { value: next.value, velocity: next.velocity };
      applySheetHeightTransform(next.value, fullHeightRef.current, anchorsRef.current);

      if (next.settled) {
        rafIdRef.current = null;
        lastTimeRef.current = 0;

        if (settlingSnapRef.current !== null) {
          finishSettle(settlingSnapRef.current, true);
        }
        return;
      }

      rafIdRef.current = window.requestAnimationFrame(tick);
    };

    rafIdRef.current = window.requestAnimationFrame(tick);
  }, [applySheetHeightTransform, finishSettle]);

  const animateToSnap = useCallback(
    (targetSnap: SheetSnapId) => {
      if (!enabledRef.current) {
        onCommitSnapRef.current(targetSnap);
        return;
      }

      // Interrupt any active drag cleanly
      dragRef.current = null;
      const anchors = getLiveAnchors();
      const fullHeight = getAnchorPosition(anchors, 'full');
      const targetHeight = getAnchorPosition(anchors, targetSnap);

      if (getPrefersReducedMotion()) {
        finishSettle(targetSnap, true);
        return;
      }

      const startHeight = isAnimatingRef.current
        ? currentVisualHeightRef.current
        : getAnchorPosition(anchors, snapRef.current);

      // Already settled at target snap
      if (
        snapRef.current === targetSnap &&
        !isAnimatingRef.current &&
        Math.abs(startHeight - targetHeight) <= 1
      ) {
        return;
      }

      fullHeightRef.current = fullHeight;
      settlingSnapRef.current = targetSnap;
      targetHeightRef.current = targetHeight;

      if (!isAnimatingRef.current) {
        springStateRef.current = { value: startHeight, velocity: 0 };
        isAnimatingRef.current = true;
        // Apply fixed fullHeight + translate3d BEFORE revealing body so the top edge never jumps
        applySheetHeightTransform(startHeight, fullHeight, anchors);
        flushSync(() => {
          setIsTransitioning(true);
        });
      } else {
        // Mid-flight redirect preserves existing visual position and momentum seamlessly
        springStateRef.current = {
          value: currentVisualHeightRef.current,
          velocity: springStateRef.current.velocity,
        };
      }

      startSpringLoop();
    },
    [applySheetHeightTransform, finishSettle, getLiveAnchors, startSpringLoop],
  );

  // Sync settled visual height on mount, breakpoint enable/disable, and window resizes
  useLayoutEffect(() => {
    if (!enabled) {
      stopRaf();
      dragRef.current = null;
      settlingSnapRef.current = null;
      isAnimatingRef.current = false;
      clearSheetInlineStyles();
      setIsTransitioning(false);
      setIsDraggingFromCollapsed(false);
      const anchors = getLiveAnchors();
      currentVisualHeightRef.current = 0;
      onVisualHeightChangeRef.current?.(0, extractAnchorMetrics(anchors));
      return;
    }

    const anchors = getLiveAnchors();
    if (!isAnimatingRef.current && !dragRef.current) {
      const settledHeight = getAnchorPosition(anchors, snapRef.current);
      springStateRef.current = { value: settledHeight, velocity: 0 };
      targetHeightRef.current = settledHeight;
      emitVisualHeight(settledHeight, anchors);
    }

    const handleResize = () => {
      if (!enabledRef.current || isAnimatingRef.current || dragRef.current) return;
      const nextAnchors = getLiveAnchors();
      const nextHeight = getAnchorPosition(nextAnchors, snapRef.current);
      springStateRef.current = { value: nextHeight, velocity: 0 };
      targetHeightRef.current = nextHeight;
      emitVisualHeight(nextHeight, nextAnchors);
    };

    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, [enabled, clearSheetInlineStyles, emitVisualHeight, getLiveAnchors, stopRaf]);

  // Keep external `snap` prop updates (if any bypass `animateToSnap`) synced cleanly
  useEffect(() => {
    if (!enabled) return;
    if (committedByHookSnapRef.current === snap) {
      committedByHookSnapRef.current = null;
      return;
    }
    committedByHookSnapRef.current = null;
    if (isAnimatingRef.current || dragRef.current) return;

    const anchors = getLiveAnchors();
    const targetHeight = getAnchorPosition(anchors, snap);
    springStateRef.current = { value: targetHeight, velocity: 0 };
    targetHeightRef.current = targetHeight;
    emitVisualHeight(targetHeight, anchors);
  }, [snap, enabled, emitVisualHeight, getLiveAnchors]);

  useEffect(() => {
    return () => {
      stopRaf();
    };
  }, [stopRaf]);

  const handleDragPointerDown = useCallback(
    (
      event: ReactPointerEvent<HTMLElement>,
      options?: { readonly allowInteractiveChild?: boolean },
    ) => {
      if (!enabledRef.current) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;

      if (!options?.allowInteractiveChild) {
        if ((event.target as HTMLElement).closest('button')) return;
      }

      const wasAnimating = isAnimatingRef.current;
      stopRaf();
      settlingSnapRef.current = null;
      suppressCollapsedClickRef.current = false;

      const anchors = getLiveAnchors();
      const startSnap = snapRef.current;
      const startHeight = wasAnimating
        ? currentVisualHeightRef.current
        : getAnchorPosition(anchors, startSnap);
      const fullHeight = getAnchorPosition(anchors, 'full');
      const collapsedHeight = getAnchorPosition(anchors, 'collapsed');

      const initialMagnet = resolveMagneticSnap1D(
        startHeight,
        anchors,
        wasAnimating ? null : startSnap,
        SHEET_ENTER_RADIUS_PX,
        SHEET_EXIT_RADIUS_PX,
      );

      dragRef.current = {
        pointerId: event.pointerId,
        startY: event.clientY,
        startSnap,
        startHeight,
        anchors,
        fullHeight,
        collapsedHeight,
        engaged: wasAnimating,
        lastClientY: event.clientY,
        lastTimestamp: performance.now(),
        velocityUp: 0,
        activeMagnetId: initialMagnet.activeId,
        lastMagnet: initialMagnet,
        pointerHeight: startHeight,
      };

      fullHeightRef.current = fullHeight;
      springStateRef.current = { value: startHeight, velocity: 0 };
      targetHeightRef.current = startHeight;

      if (startSnap !== 'collapsed' || wasAnimating) {
        setPointerCaptureSafe(event.currentTarget, event.pointerId);
      }
    },
    [getLiveAnchors, stopRaf],
  );

  const handleDragPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = dragRef.current;
      if (!session || session.pointerId !== event.pointerId) return;

      const deltaY = event.clientY - session.startY;

      if (!session.engaged) {
        if (Math.abs(deltaY) < SHEET_DRAG_SLOP_PX) return;
        // From collapsed state, only upward drags engage the sheet pull
        if (session.startSnap === 'collapsed' && deltaY > 0) return;

        session.engaged = true;
        isAnimatingRef.current = true;
        applySheetHeightTransform(session.startHeight, session.fullHeight, session.anchors);

        if (session.startSnap === 'collapsed') {
          suppressCollapsedClickRef.current = true;
          setPointerCaptureSafe(event.currentTarget, event.pointerId);
          flushSync(() => {
            setIsTransitioning(true);
            setIsDraggingFromCollapsed(true);
          });
        } else {
          flushSync(() => {
            setIsTransitioning(true);
          });
        }
      }

      const now = performance.now();
      const dtSec = Math.max(0.004, (now - session.lastTimestamp) / 1000);
      const instantVelocityUp = (session.lastClientY - event.clientY) / dtSec;
      session.velocityUp = session.velocityUp * 0.5 + instantVelocityUp * 0.5;
      session.lastClientY = event.clientY;
      session.lastTimestamp = now;

      const rawHeight = session.startHeight - deltaY;
      const pointerHeight = Math.max(
        session.collapsedHeight,
        Math.min(session.fullHeight + 16, rawHeight),
      );
      session.pointerHeight = pointerHeight;

      const { blendedHeight, magnet } = computeBlendedMagneticHeight(
        pointerHeight,
        session.anchors,
        session.activeMagnetId,
      );
      session.activeMagnetId = magnet.activeId;
      session.lastMagnet = magnet;

      if (getPrefersReducedMotion()) {
        stopRaf();
        springStateRef.current = { value: pointerHeight, velocity: 0 };
        targetHeightRef.current = pointerHeight;
        applySheetHeightTransform(pointerHeight, session.fullHeight, session.anchors);
        return;
      }

      targetHeightRef.current = blendedHeight;
      startSpringLoop();
    },
    [applySheetHeightTransform, startSpringLoop, stopRaf],
  );

  const handleDragPointerEnd = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = dragRef.current;
      if (!session || session.pointerId !== event.pointerId) return;

      dragRef.current = null;
      releasePointerCaptureSafe(event.currentTarget, event.pointerId);

      if (!session.engaged) {
        return;
      }

      const targetSnap = resolveSheetReleaseSnap(
        session.pointerHeight,
        session.velocityUp,
        session.anchors,
        session.lastMagnet,
        session.startSnap,
      );

      if (getPrefersReducedMotion()) {
        finishSettle(targetSnap, true);
        return;
      }

      const targetHeight = getAnchorPosition(session.anchors, targetSnap);
      settlingSnapRef.current = targetSnap;
      targetHeightRef.current = targetHeight;

      // If already within threshold of target height and low velocity, settle immediately
      const currentVal = springStateRef.current.value;
      if (
        Math.abs(currentVal - targetHeight) <= (SHEET_FOLLOW_SPRING.threshold ?? 0.5) &&
        Math.abs(springStateRef.current.velocity) <= 10
      ) {
        finishSettle(targetSnap, true);
        return;
      }

      startSpringLoop();
    },
    [finishSettle, startSpringLoop],
  );

  const consumeSuppressedCollapsedClick = useCallback((): boolean => {
    if (!suppressCollapsedClickRef.current) return false;
    suppressCollapsedClickRef.current = false;
    return true;
  }, []);

  return {
    sheetRef,
    isTransitioning,
    isDraggingFromCollapsed,
    animateToSnap,
    handleDragPointerDown,
    handleDragPointerMove,
    handleDragPointerEnd,
    consumeSuppressedCollapsedClick,
  };
}
