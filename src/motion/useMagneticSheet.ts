import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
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
): readonly MagneticAnchor1D<SheetSnapId>[] {
  const safeHeight = Number.isFinite(viewportHeight)
    ? Math.max(240, viewportHeight)
    : 800;
  const collapsed = SHEET_COLLAPSED_HEIGHT_PX;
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
}

export interface UseMagneticSheetReturn {
  readonly sheetRef: RefObject<HTMLElement | null>;
  readonly isDraggingFromCollapsed: boolean;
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
 * Drives a fixed sheet via GPU `translate3d` in RAF during drag (0 React state updates,
 * 0 mid-drag 3D ResizeObserver jitter) and commits `sheetSnap` once upon settling.
 */
export function useMagneticSheet({
  snap,
  enabled,
  onCommitSnap,
}: UseMagneticSheetOptions): UseMagneticSheetReturn {
  const sheetRef = useRef<HTMLElement | null>(null);
  const [isDraggingFromCollapsed, setIsDraggingFromCollapsed] = useState(false);

  const snapRef = useRef<SheetSnapId>(snap);
  snapRef.current = snap;
  const onCommitSnapRef = useRef(onCommitSnap);
  onCommitSnapRef.current = onCommitSnap;

  const dragRef = useRef<DragSession | null>(null);
  const suppressCollapsedClickRef = useRef<boolean>(false);

  const springStateRef = useRef<SpringState>({ value: 0, velocity: 0 });
  const targetHeightRef = useRef<number>(0);
  const fullHeightRef = useRef<number>(0);
  const settlingSnapRef = useRef<SheetSnapId | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastTimeRef = useRef<number>(0);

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

  const applySheetHeightTransform = useCallback((visualHeight: number, fullHeight: number) => {
    const el = sheetRef.current;
    if (!el) return;
    const clampedVisual = Math.max(
      SHEET_COLLAPSED_HEIGHT_PX,
      Math.min(fullHeight + 24, visualHeight),
    );
    const offsetY = fullHeight - clampedVisual;
    el.style.height = `${fullHeight}px`;
    el.style.willChange = 'transform';
    el.style.transform = `translate3d(0, ${offsetY.toFixed(2)}px, 0)`;
  }, []);

  const finishSettle = useCallback(
    (targetSnap: SheetSnapId) => {
      stopRaf();
      settlingSnapRef.current = null;
      clearSheetInlineStyles();
      setIsDraggingFromCollapsed(false);
      onCommitSnapRef.current(targetSnap);
    },
    [clearSheetInlineStyles, stopRaf],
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
      applySheetHeightTransform(next.value, fullHeightRef.current);

      if (next.settled) {
        rafIdRef.current = null;
        lastTimeRef.current = 0;

        if (settlingSnapRef.current !== null) {
          finishSettle(settlingSnapRef.current);
        }
        return;
      }

      rafIdRef.current = window.requestAnimationFrame(tick);
    };

    rafIdRef.current = window.requestAnimationFrame(tick);
  }, [applySheetHeightTransform, finishSettle]);

  // Reset cleanly if disabled (e.g., entering compact landscape or desktop breakpoint)
  useEffect(() => {
    if (!enabled) {
      stopRaf();
      dragRef.current = null;
      settlingSnapRef.current = null;
      clearSheetInlineStyles();
      setIsDraggingFromCollapsed(false);
    }
  }, [enabled, clearSheetInlineStyles, stopRaf]);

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
      if (!enabled) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;

      if (!options?.allowInteractiveChild) {
        if ((event.target as HTMLElement).closest('button')) return;
      }

      // Cancel any ongoing settle animation and start fresh from current visual position
      stopRaf();
      settlingSnapRef.current = null;
      suppressCollapsedClickRef.current = false;

      const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;
      const anchors = computeSheetAnchors(viewportH);
      const startSnap = snapRef.current;
      const startHeight = getAnchorPosition(anchors, startSnap);
      const fullHeight = getAnchorPosition(anchors, 'full');
      const collapsedHeight = getAnchorPosition(anchors, 'collapsed');

      const initialMagnet = resolveMagneticSnap1D(
        startHeight,
        anchors,
        startSnap,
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
        engaged: false,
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

      if (startSnap !== 'collapsed') {
        setPointerCaptureSafe(event.currentTarget, event.pointerId);
      }
    },
    [enabled, stopRaf],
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
        if (session.startSnap === 'collapsed') {
          suppressCollapsedClickRef.current = true;
          setPointerCaptureSafe(event.currentTarget, event.pointerId);
          setIsDraggingFromCollapsed(true);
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
        applySheetHeightTransform(pointerHeight, session.fullHeight);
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
        finishSettle(targetSnap);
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
        finishSettle(targetSnap);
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
    isDraggingFromCollapsed,
    handleDragPointerDown,
    handleDragPointerMove,
    handleDragPointerEnd,
    consumeSuppressedCollapsedClick,
  };
}
