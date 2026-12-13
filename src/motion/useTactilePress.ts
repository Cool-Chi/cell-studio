import {
  useCallback,
  useEffect,
  useRef,
  type MouseEvent as ReactMouseEvent,
  type MouseEventHandler,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type PointerEventHandler,
  type Ref,
} from 'react';
import { releasePointerCaptureSafe, setPointerCaptureSafe } from './pointerCapture';
import { getPrefersReducedMotion } from './reducedMotion';
import {
  computeSlideOutPressStrength,
  stepSpring,
  type SpringConfig,
  type SpringState,
} from './spring';

export const DEFAULT_SINK_SCALE = 0.94;
export const DEFAULT_SINK_TRANSLATE_Y = 1.5;
export const DEFAULT_LIGHT_DEEPEN_ALPHA = 0.14;
export const DEFAULT_DARK_DEEPEN_ALPHA = 0.24;
export const DEFAULT_CANCEL_RADIUS_PX = 44;
export const HOLD_LOCK_DELAY_MS = 70;
export const TOUCH_SLOP_PX = 8;
export const SCROLL_CANCEL_THRESHOLD_PX = 4;
export const SYNTHETIC_CLICK_SUPPRESS_MS = 400;

/**
 * Dual-axis touch travel check comparing radial finger displacement against `touchSlopPx`.
 */
export function shouldYieldTactilePressToScroll(
  dx: number,
  dy: number,
  touchSlopPx: number = TOUCH_SLOP_PX,
): boolean {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
  const slop =
    Number.isFinite(touchSlopPx) && touchSlopPx >= 0
      ? touchSlopPx
      : TOUCH_SLOP_PX;
  return Math.hypot(dx, dy) > slop;
}

/**
 * Checks whether an ancestor's scroll position shifted past `thresholdPx` since touch start.
 */
export function hasScrollOffsetExceeded(
  startTop: number,
  startLeft: number,
  currentTop: number,
  currentLeft: number,
  thresholdPx: number = SCROLL_CANCEL_THRESHOLD_PX,
): boolean {
  if (
    !Number.isFinite(startTop) ||
    !Number.isFinite(startLeft) ||
    !Number.isFinite(currentTop) ||
    !Number.isFinite(currentLeft)
  ) {
    return false;
  }
  const threshold =
    Number.isFinite(thresholdPx) && thresholdPx >= 0
      ? thresholdPx
      : SCROLL_CANCEL_THRESHOLD_PX;
  return (
    Math.abs(currentTop - startTop) > threshold ||
    Math.abs(currentLeft - startLeft) > threshold
  );
}

export const TACTILE_PRESS_SPRING: SpringConfig = {
  dampingRatio: 0.85,
  stiffness: 920,
  threshold: 0.002,
};

export const TACTILE_RELEASE_SPRING: SpringConfig = {
  dampingRatio: 0.82,
  stiffness: 620,
  threshold: 0.002,
};

export const TACTILE_REENTER_SPRING: SpringConfig = {
  dampingRatio: 0.85,
  stiffness: 880,
  threshold: 0.002,
};

export interface TactilePressOptions<T extends HTMLElement = HTMLElement> {
  readonly disabled?: boolean;
  readonly sinkScale?: number;
  readonly sinkTranslateY?: number;
  readonly maxDeepenAlpha?: number;
  readonly cancelRadius?: number;
  readonly holdLockDelayMs?: number;
  readonly touchSlopPx?: number;
  readonly scrollCancelThresholdPx?: number;
  readonly externalRef?: Ref<T>;
  readonly onPointerDown?: PointerEventHandler<T>;
  readonly onPointerMove?: PointerEventHandler<T>;
  readonly onPointerUp?: PointerEventHandler<T>;
  readonly onPointerCancel?: PointerEventHandler<T>;
  readonly onLostPointerCapture?: PointerEventHandler<T>;
  readonly onClick?: MouseEventHandler<T>;
}

export interface TactilePressBindings<T extends HTMLElement = HTMLElement> {
  readonly ref: (node: T | null) => void;
  readonly onPointerDown: PointerEventHandler<T>;
  readonly onPointerMove: PointerEventHandler<T>;
  readonly onPointerUp: PointerEventHandler<T>;
  readonly onPointerCancel: PointerEventHandler<T>;
  readonly onLostPointerCapture: PointerEventHandler<T>;
  readonly onClick: MouseEventHandler<T>;
}

interface AncestorScrollSnapshot {
  readonly target: EventTarget;
  readonly scrollTop: number;
  readonly scrollLeft: number;
}

interface ActiveGesture {
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  baseRect: DOMRect;
  isOutside: boolean;
  everLeftBounds: boolean;
  movedBeyondSlop: boolean;
  cancelled: boolean;
  maxAlpha: number;
  ancestorScrolls: readonly AncestorScrollSnapshot[];
}

function resolveDefaultDeepenAlpha(): number {
  if (typeof document === 'undefined') {
    return DEFAULT_LIGHT_DEEPEN_ALPHA;
  }
  return document.documentElement.classList.contains('dark')
    ? DEFAULT_DARK_DEEPEN_ALPHA
    : DEFAULT_LIGHT_DEEPEN_ALPHA;
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (!ref) return;
  if (typeof ref === 'function') {
    ref(value);
  } else {
    (ref as MutableRefObject<T | null>).current = value;
  }
}

function isPointInsideRect(
  clientX: number,
  clientY: number,
  rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
): boolean {
  const localX = clientX - rect.left;
  const localY = clientY - rect.top;
  return (
    localX >= 0 &&
    localX <= rect.width &&
    localY >= 0 &&
    localY <= rect.height
  );
}

function resolveParentElement(node: HTMLElement): HTMLElement | null {
  if (node.parentElement) return node.parentElement;
  const parent = node.parentNode;
  return parent && parent.nodeType === 1 ? (parent as HTMLElement) : null;
}

function captureAncestorScrollSnapshots(el: HTMLElement): AncestorScrollSnapshot[] {
  const snapshots: AncestorScrollSnapshot[] = [];
  let parent: HTMLElement | null = resolveParentElement(el);
  while (parent) {
    const top = typeof parent.scrollTop === 'number' ? parent.scrollTop : 0;
    const left = typeof parent.scrollLeft === 'number' ? parent.scrollLeft : 0;
    snapshots.push({ target: parent, scrollTop: top, scrollLeft: left });
    parent = resolveParentElement(parent);
  }
  if (typeof window !== 'undefined') {
    const winY = typeof window.scrollY === 'number' ? window.scrollY : 0;
    const winX = typeof window.scrollX === 'number' ? window.scrollX : 0;
    snapshots.push({ target: window, scrollTop: winY, scrollLeft: winX });
  }
  return snapshots;
}

function hasAnyAncestorScrolled(
  snapshots: readonly AncestorScrollSnapshot[],
  thresholdPx: number,
): boolean {
  for (const snap of snapshots) {
    if (typeof window !== 'undefined' && snap.target === window) {
      const curY = typeof window.scrollY === 'number' ? window.scrollY : 0;
      const curX = typeof window.scrollX === 'number' ? window.scrollX : 0;
      if (hasScrollOffsetExceeded(snap.scrollTop, snap.scrollLeft, curY, curX, thresholdPx)) {
        return true;
      }
      continue;
    }
    const node = snap.target as HTMLElement;
    const curTop = typeof node.scrollTop === 'number' ? node.scrollTop : 0;
    const curLeft = typeof node.scrollLeft === 'number' ? node.scrollLeft : 0;
    if (
      hasScrollOffsetExceeded(
        snap.scrollTop,
        snap.scrollLeft,
        curTop,
        curLeft,
        thresholdPx,
      )
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Tactile press-sink hook (`slide-out-cancel-tactile`) with reversible touch press.
 * - Mutates element transform and `--tactile-dim-alpha` directly via ref in RAF (0 React re-renders).
 * - Touch pointers never call `setPointerCapture`; paired window listeners track slide-out and
 *   slide-back without cancelling unless `pointercancel` fires or a scrollable ancestor actually scrolls.
 * - Desktop mouse and pen retain `setPointerCapture` + `cancelRadius` continuous slide-out feedback.
 */
export function useTactilePress<T extends HTMLElement = HTMLElement>(
  options: TactilePressOptions<T> = {},
): TactilePressBindings<T> {
  const elementRef = useRef<T | null>(null);
  const optionsRef = useRef<TactilePressOptions<T>>(options);
  optionsRef.current = options;

  const springStateRef = useRef<SpringState>({ value: 0, velocity: 0 });
  const targetRef = useRef<number>(0);
  const activeSpringRef = useRef<SpringConfig>(TACTILE_PRESS_SPRING);
  const activeMaxAlphaRef = useRef<number>(
    options.maxDeepenAlpha ?? DEFAULT_LIGHT_DEEPEN_ALPHA,
  );
  const rafIdRef = useRef<number | null>(null);
  const lastTimeRef = useRef<number>(0);

  const gestureRef = useRef<ActiveGesture | null>(null);
  const touchWindowCleanupRef = useRef<(() => void) | null>(null);
  const suppressClickRef = useRef<boolean>(false);
  const suppressTimerRef = useRef<number | null>(null);
  const dispatchingSyntheticClickRef = useRef<boolean>(false);

  const clearSuppressTimer = useCallback(() => {
    if (suppressTimerRef.current !== null) {
      window.clearTimeout(suppressTimerRef.current);
      suppressTimerRef.current = null;
    }
  }, []);

  const detachTouchWindowListeners = useCallback(() => {
    if (touchWindowCleanupRef.current) {
      touchWindowCleanupRef.current();
      touchWindowCleanupRef.current = null;
    }
  }, []);

  const stopRaf = useCallback(() => {
    if (rafIdRef.current !== null) {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    lastTimeRef.current = 0;
  }, []);

  const writeDom = useCallback((progress: number, maxAlpha: number) => {
    const el = elementRef.current;
    if (!el) return;

    const clamped = progress <= 0.0005 ? 0 : progress >= 0.9995 ? 1 : progress;
    const opts = optionsRef.current;
    const sinkScale = opts.sinkScale ?? DEFAULT_SINK_SCALE;
    const sinkTranslateY = opts.sinkTranslateY ?? DEFAULT_SINK_TRANSLATE_Y;
    const reducedMotion = getPrefersReducedMotion();

    if (clamped === 0) {
      el.style.transform = '';
      el.style.removeProperty('--tactile-dim-alpha');
      return;
    }

    if (!reducedMotion && (sinkScale !== 1 || sinkTranslateY !== 0)) {
      const scale = 1 - (1 - sinkScale) * clamped;
      const translateY = sinkTranslateY * clamped;
      el.style.transform = `translate3d(0, ${translateY.toFixed(3)}px, 0) scale(${scale.toFixed(4)})`;
    } else {
      el.style.transform = '';
    }

    const alpha = Math.max(0, maxAlpha * clamped);
    if (alpha <= 0.0005) {
      el.style.removeProperty('--tactile-dim-alpha');
    } else {
      el.style.setProperty('--tactile-dim-alpha', alpha.toFixed(4));
    }
  }, []);

  const animateTo = useCallback(
    (target: number, config: SpringConfig, maxAlpha: number) => {
      activeMaxAlphaRef.current = maxAlpha;

      if (getPrefersReducedMotion()) {
        stopRaf();
        springStateRef.current = { value: target, velocity: 0 };
        targetRef.current = target;
        writeDom(target, maxAlpha);
        return;
      }

      targetRef.current = target;
      activeSpringRef.current = config;

      if (rafIdRef.current !== null) {
        return;
      }

      lastTimeRef.current = 0;

      const tick = (now: number) => {
        const prev = lastTimeRef.current;
        lastTimeRef.current = now;
        const dt = prev === 0 ? 1 / 60 : Math.max(0, (now - prev) / 1000);

        const next = stepSpring(
          springStateRef.current,
          targetRef.current,
          activeSpringRef.current,
          dt,
        );
        springStateRef.current = { value: next.value, velocity: next.velocity };
        writeDom(next.value, activeMaxAlphaRef.current);

        if (next.settled) {
          rafIdRef.current = null;
          lastTimeRef.current = 0;
          return;
        }

        rafIdRef.current = window.requestAnimationFrame(tick);
      };

      rafIdRef.current = window.requestAnimationFrame(tick);
    },
    [stopRaf, writeDom],
  );

  const resetImmediately = useCallback(() => {
    detachTouchWindowListeners();
    clearSuppressTimer();
    stopRaf();
    gestureRef.current = null;
    suppressClickRef.current = false;
    dispatchingSyntheticClickRef.current = false;
    springStateRef.current = { value: 0, velocity: 0 };
    targetRef.current = 0;
    const el = elementRef.current;
    if (el) {
      el.style.transform = '';
      el.style.removeProperty('--tactile-dim-alpha');
    }
  }, [clearSuppressTimer, detachTouchWindowListeners, stopRaf]);

  useEffect(() => {
    if (options.disabled) {
      resetImmediately();
    }
  }, [options.disabled, resetImmediately]);

  useEffect(() => {
    return () => {
      detachTouchWindowListeners();
      clearSuppressTimer();
      stopRaf();
    };
  }, [clearSuppressTimer, detachTouchWindowListeners, stopRaf]);

  const ref = useCallback((node: T | null) => {
    elementRef.current = node;
    assignRef(optionsRef.current.externalRef, node);
  }, []);

  const armSuppressClick = useCallback(() => {
    suppressClickRef.current = true;
    clearSuppressTimer();
    suppressTimerRef.current = window.setTimeout(() => {
      suppressClickRef.current = false;
      suppressTimerRef.current = null;
    }, SYNTHETIC_CLICK_SUPPRESS_MS);
  }, [clearSuppressTimer]);

  const measureUntransformedRect = useCallback((el: HTMLElement): DOMRect => {
    const savedTransform = el.style.transform;
    if (savedTransform) {
      el.style.transform = '';
      const rect = el.getBoundingClientRect();
      el.style.transform = savedTransform;
      return rect;
    }
    return el.getBoundingClientRect();
  }, []);

  const cancelTouchGesture = useCallback(
    (gesture: ActiveGesture) => {
      if (gesture.cancelled) return;
      gesture.cancelled = true;
      detachTouchWindowListeners();
      if (gestureRef.current === gesture) {
        gestureRef.current = null;
      }
      armSuppressClick();
      animateTo(0, TACTILE_RELEASE_SPRING, gesture.maxAlpha);
    },
    [animateTo, armSuppressClick, detachTouchWindowListeners],
  );

  const attachTouchWindowListeners = useCallback(
    (gesture: ActiveGesture) => {
      detachTouchWindowListeners();
      if (typeof window === 'undefined') return;

      const resolveScrollThreshold = () =>
        optionsRef.current.scrollCancelThresholdPx ?? SCROLL_CANCEL_THRESHOLD_PX;

      const handleWindowScroll = () => {
        const active = gestureRef.current;
        if (!active || active !== gesture || active.cancelled) return;
        if (hasAnyAncestorScrolled(active.ancestorScrolls, resolveScrollThreshold())) {
          cancelTouchGesture(active);
        }
      };

      const handleWindowPointerMove = (e: PointerEvent) => {
        const active = gestureRef.current;
        if (
          !active ||
          active !== gesture ||
          active.pointerId !== e.pointerId ||
          active.cancelled
        ) {
          return;
        }

        if (hasAnyAncestorScrolled(active.ancestorScrolls, resolveScrollThreshold())) {
          cancelTouchGesture(active);
          return;
        }

        const touchSlop = optionsRef.current.touchSlopPx ?? TOUCH_SLOP_PX;
        if (
          !active.movedBeyondSlop &&
          shouldYieldTactilePressToScroll(
            e.clientX - active.startX,
            e.clientY - active.startY,
            touchSlop,
          )
        ) {
          active.movedBeyondSlop = true;
        }

        const el = elementRef.current;
        const rect = el ? measureUntransformedRect(el) : active.baseRect;
        const isInside = isPointInsideRect(e.clientX, e.clientY, rect);

        if (isInside) {
          if (active.isOutside) {
            active.isOutside = false;
            animateTo(1, TACTILE_REENTER_SPRING, active.maxAlpha);
          }
          return;
        }

        active.everLeftBounds = true;
        if (!active.isOutside) {
          active.isOutside = true;
          animateTo(0, TACTILE_RELEASE_SPRING, active.maxAlpha);
        }
      };

      const handleWindowPointerUp = (e: PointerEvent) => {
        const active = gestureRef.current;
        if (!active || active !== gesture || active.pointerId !== e.pointerId) {
          return;
        }

        detachTouchWindowListeners();
        gestureRef.current = null;

        const scrolled = hasAnyAncestorScrolled(
          active.ancestorScrolls,
          resolveScrollThreshold(),
        );
        const el = elementRef.current;
        const rect = el ? measureUntransformedRect(el) : active.baseRect;
        const isInsideNow = isPointInsideRect(e.clientX, e.clientY, rect);

        animateTo(0, TACTILE_RELEASE_SPRING, active.maxAlpha);

        if (active.cancelled || scrolled || !isInsideNow) {
          armSuppressClick();
          return;
        }

        // Reversible slide-out-and-back or travel past slop: browsers frequently suppress native click.
        // Dispatch a synchronous el.click() within pointerup user activation and suppress any trailing native click.
        if (active.everLeftBounds || active.movedBeyondSlop) {
          if (el && !optionsRef.current.disabled) {
            dispatchingSyntheticClickRef.current = true;
            try {
              if (typeof el.click === 'function') {
                el.click();
              }
            } finally {
              dispatchingSyntheticClickRef.current = false;
            }
            armSuppressClick();
          }
        }
      };

      const handleWindowPointerCancel = (e: PointerEvent) => {
        const active = gestureRef.current;
        if (!active || active !== gesture || active.pointerId !== e.pointerId) {
          return;
        }
        cancelTouchGesture(active);
      };

      window.addEventListener('pointermove', handleWindowPointerMove, {
        capture: true,
        passive: true,
      });
      window.addEventListener('pointerup', handleWindowPointerUp, {
        capture: true,
        passive: true,
      });
      window.addEventListener('pointercancel', handleWindowPointerCancel, {
        capture: true,
        passive: true,
      });
      window.addEventListener('scroll', handleWindowScroll, {
        capture: true,
        passive: true,
      });

      touchWindowCleanupRef.current = () => {
        window.removeEventListener('pointermove', handleWindowPointerMove, {
          capture: true,
        });
        window.removeEventListener('pointerup', handleWindowPointerUp, {
          capture: true,
        });
        window.removeEventListener('pointercancel', handleWindowPointerCancel, {
          capture: true,
        });
        window.removeEventListener('scroll', handleWindowScroll, {
          capture: true,
        });
      };
    },
    [
      animateTo,
      armSuppressClick,
      cancelTouchGesture,
      detachTouchWindowListeners,
      measureUntransformedRect,
    ],
  );

  const onPointerDown = useCallback<PointerEventHandler<T>>(
    (e: ReactPointerEvent<T>) => {
      const opts = optionsRef.current;
      opts.onPointerDown?.(e);

      if (opts.disabled) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const el = elementRef.current ?? e.currentTarget;
      if (!el) return;

      detachTouchWindowListeners();
      clearSuppressTimer();
      suppressClickRef.current = false;

      const maxAlpha = opts.maxDeepenAlpha ?? resolveDefaultDeepenAlpha();
      const baseRect = measureUntransformedRect(el);
      const isTouch = e.pointerType === 'touch';

      const gesture: ActiveGesture = {
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        startX: e.clientX,
        startY: e.clientY,
        baseRect,
        isOutside: false,
        everLeftBounds: false,
        movedBeyondSlop: false,
        cancelled: false,
        maxAlpha,
        ancestorScrolls: isTouch ? captureAncestorScrollSnapshots(el) : [],
      };
      gestureRef.current = gesture;

      if (isTouch) {
        attachTouchWindowListeners(gesture);
      } else {
        setPointerCaptureSafe(el, e.pointerId);
      }

      animateTo(1, TACTILE_PRESS_SPRING, maxAlpha);
    },
    [
      animateTo,
      attachTouchWindowListeners,
      clearSuppressTimer,
      detachTouchWindowListeners,
      measureUntransformedRect,
    ],
  );

  const onPointerMove = useCallback<PointerEventHandler<T>>(
    (e: ReactPointerEvent<T>) => {
      const opts = optionsRef.current;
      opts.onPointerMove?.(e);

      const gesture = gestureRef.current;
      if (!gesture || gesture.pointerId !== e.pointerId || gesture.pointerType === 'touch') {
        return;
      }

      const { baseRect } = gesture;
      const localX = e.clientX - baseRect.left;
      const localY = e.clientY - baseRect.top;
      const isInside = isPointInsideRect(e.clientX, e.clientY, baseRect);

      if (isInside) {
        if (gesture.isOutside) {
          gesture.isOutside = false;
          animateTo(1, TACTILE_REENTER_SPRING, gesture.maxAlpha);
        }
        return;
      }

      gesture.isOutside = true;
      stopRaf();

      if (getPrefersReducedMotion()) {
        springStateRef.current = { value: 0, velocity: 0 };
        targetRef.current = 0;
        writeDom(0, gesture.maxAlpha);
        return;
      }

      const cancelRadius = opts.cancelRadius ?? DEFAULT_CANCEL_RADIUS_PX;
      const strength = computeSlideOutPressStrength(
        localX,
        localY,
        baseRect.width,
        baseRect.height,
        cancelRadius,
      );
      springStateRef.current = { value: strength, velocity: 0 };
      targetRef.current = strength;
      writeDom(strength, gesture.maxAlpha);
    },
    [animateTo, stopRaf, writeDom],
  );

  const onPointerUp = useCallback<PointerEventHandler<T>>(
    (e: ReactPointerEvent<T>) => {
      const opts = optionsRef.current;
      opts.onPointerUp?.(e);

      const gesture = gestureRef.current;
      if (!gesture || gesture.pointerId !== e.pointerId || gesture.pointerType === 'touch') {
        return;
      }

      gestureRef.current = null;

      const el = elementRef.current ?? e.currentTarget;
      if (el) {
        releasePointerCaptureSafe(el, e.pointerId);
      }

      const isInsideNow = isPointInsideRect(e.clientX, e.clientY, gesture.baseRect);
      if (!isInsideNow || gesture.isOutside) {
        armSuppressClick();
      }

      animateTo(0, TACTILE_RELEASE_SPRING, gesture.maxAlpha);
    },
    [animateTo, armSuppressClick],
  );

  const onPointerCancel = useCallback<PointerEventHandler<T>>(
    (e: ReactPointerEvent<T>) => {
      const opts = optionsRef.current;
      opts.onPointerCancel?.(e);

      const gesture = gestureRef.current;
      if (!gesture || gesture.pointerId !== e.pointerId || gesture.pointerType === 'touch') {
        return;
      }

      gestureRef.current = null;

      const el = elementRef.current ?? e.currentTarget;
      if (el) {
        releasePointerCaptureSafe(el, e.pointerId);
      }

      animateTo(0, TACTILE_RELEASE_SPRING, gesture.maxAlpha);
    },
    [animateTo],
  );

  const onLostPointerCapture = useCallback<PointerEventHandler<T>>(
    (e: ReactPointerEvent<T>) => {
      const opts = optionsRef.current;
      opts.onLostPointerCapture?.(e);

      const gesture = gestureRef.current;
      if (!gesture || gesture.pointerId !== e.pointerId || gesture.pointerType === 'touch') {
        return;
      }

      gestureRef.current = null;
      animateTo(0, TACTILE_RELEASE_SPRING, gesture.maxAlpha);
    },
    [animateTo],
  );

  const onClick = useCallback<MouseEventHandler<T>>(
    (e: ReactMouseEvent<T>) => {
      if (dispatchingSyntheticClickRef.current) {
        optionsRef.current.onClick?.(e);
        return;
      }

      if (suppressClickRef.current) {
        suppressClickRef.current = false;
        clearSuppressTimer();
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      optionsRef.current.onClick?.(e);
    },
    [clearSuppressTimer],
  );

  return {
    ref,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture,
    onClick,
  };
}
