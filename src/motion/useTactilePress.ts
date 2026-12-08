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

/**
 * Dual-axis touch scroll-yield check during the unlocked hold-delay window (< 70ms).
 * Yields to native scrolling whenever radial finger travel exceeds `touchSlopPx`.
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

interface ActiveGesture {
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  baseRect: DOMRect;
  locked: boolean;
  isOutside: boolean;
  yieldedToScroll: boolean;
  maxAlpha: number;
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

function releasePointerCaptureSafe(el: HTMLElement, pointerId: number): void {
  try {
    if (typeof el.hasPointerCapture === 'function' && el.hasPointerCapture(pointerId)) {
      el.releasePointerCapture(pointerId);
    }
  } catch {
    // Ignore pointer capture errors in synthetic environments
  }
}

function setPointerCaptureSafe(el: HTMLElement, pointerId: number): void {
  try {
    if (typeof el.setPointerCapture === 'function') {
      el.setPointerCapture(pointerId);
    }
  } catch {
    // Ignore pointer capture errors in synthetic environments
  }
}

/**
 * Tactile press-sink and slide-out-cancel hook (`slide-out-cancel-tactile`).
 * Mutates element transform and `--tactile-dim-alpha` directly via ref in RAF (0 React re-renders).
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
  const holdTimerRef = useRef<number | null>(null);
  const suppressClickRef = useRef<boolean>(false);
  const suppressTimerRef = useRef<number | null>(null);

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, []);

  const clearSuppressTimer = useCallback(() => {
    if (suppressTimerRef.current !== null) {
      window.clearTimeout(suppressTimerRef.current);
      suppressTimerRef.current = null;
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
    clearHoldTimer();
    clearSuppressTimer();
    stopRaf();
    gestureRef.current = null;
    suppressClickRef.current = false;
    springStateRef.current = { value: 0, velocity: 0 };
    targetRef.current = 0;
    const el = elementRef.current;
    if (el) {
      el.style.transform = '';
      el.style.removeProperty('--tactile-dim-alpha');
    }
  }, [clearHoldTimer, clearSuppressTimer, stopRaf]);

  useEffect(() => {
    if (options.disabled) {
      resetImmediately();
    }
  }, [options.disabled, resetImmediately]);

  useEffect(() => {
    return () => {
      clearHoldTimer();
      clearSuppressTimer();
      stopRaf();
    };
  }, [clearHoldTimer, clearSuppressTimer, stopRaf]);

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
    }, 350);
  }, [clearSuppressTimer]);

  const measureUntransformedRect = useCallback(
    (el: HTMLElement): DOMRect => {
      const hadTransform = el.style.transform !== '';
      if (hadTransform) {
        const savedTransform = el.style.transform;
        el.style.transform = '';
        const rect = el.getBoundingClientRect();
        el.style.transform = savedTransform;
        return rect;
      }
      return el.getBoundingClientRect();
    },
    [],
  );

  const onPointerDown = useCallback<PointerEventHandler<T>>(
    (e: ReactPointerEvent<T>) => {
      const opts = optionsRef.current;
      opts.onPointerDown?.(e);

      if (opts.disabled) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const el = elementRef.current ?? e.currentTarget;
      if (!el) return;

      clearHoldTimer();
      clearSuppressTimer();
      suppressClickRef.current = false;

      const maxAlpha = opts.maxDeepenAlpha ?? resolveDefaultDeepenAlpha();
      const baseRect = measureUntransformedRect(el);
      const isTouch = e.pointerType === 'touch';
      const holdDelay = opts.holdLockDelayMs ?? HOLD_LOCK_DELAY_MS;

      const gesture: ActiveGesture = {
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        startX: e.clientX,
        startY: e.clientY,
        baseRect,
        locked: !isTouch,
        isOutside: false,
        yieldedToScroll: false,
        maxAlpha,
      };
      gestureRef.current = gesture;

      if (!isTouch) {
        setPointerCaptureSafe(el, e.pointerId);
      } else {
        holdTimerRef.current = window.setTimeout(() => {
          holdTimerRef.current = null;
          const active = gestureRef.current;
          if (!active || active.pointerId !== e.pointerId || active.yieldedToScroll) {
            return;
          }
          active.locked = true;
          const currentEl = elementRef.current;
          if (currentEl) {
            setPointerCaptureSafe(currentEl, e.pointerId);
          }
        }, holdDelay);
      }

      animateTo(1, TACTILE_PRESS_SPRING, maxAlpha);
    },
    [animateTo, clearHoldTimer, clearSuppressTimer, measureUntransformedRect],
  );

  const onPointerMove = useCallback<PointerEventHandler<T>>(
    (e: ReactPointerEvent<T>) => {
      const opts = optionsRef.current;
      opts.onPointerMove?.(e);

      const gesture = gestureRef.current;
      if (!gesture || gesture.pointerId !== e.pointerId || gesture.yieldedToScroll) {
        return;
      }

      const touchSlop = opts.touchSlopPx ?? TOUCH_SLOP_PX;
      if (!gesture.locked && gesture.pointerType === 'touch') {
        const dx = e.clientX - gesture.startX;
        const dy = e.clientY - gesture.startY;
        if (shouldYieldTactilePressToScroll(dx, dy, touchSlop)) {
          clearHoldTimer();
          gesture.yieldedToScroll = true;
          gestureRef.current = null;
          animateTo(0, TACTILE_RELEASE_SPRING, gesture.maxAlpha);
          return;
        }
      }

      const { baseRect } = gesture;
      const localX = e.clientX - baseRect.left;
      const localY = e.clientY - baseRect.top;
      const isInside =
        localX >= 0 &&
        localX <= baseRect.width &&
        localY >= 0 &&
        localY <= baseRect.height;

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
    [animateTo, clearHoldTimer, stopRaf, writeDom],
  );

  const onPointerUp = useCallback<PointerEventHandler<T>>(
    (e: ReactPointerEvent<T>) => {
      const opts = optionsRef.current;
      opts.onPointerUp?.(e);

      const gesture = gestureRef.current;
      if (!gesture || gesture.pointerId !== e.pointerId) return;

      clearHoldTimer();
      gestureRef.current = null;

      const el = elementRef.current ?? e.currentTarget;
      if (el) {
        releasePointerCaptureSafe(el, e.pointerId);
      }

      const { baseRect } = gesture;
      const localX = e.clientX - baseRect.left;
      const localY = e.clientY - baseRect.top;
      const isOutside =
        localX < 0 ||
        localX > baseRect.width ||
        localY < 0 ||
        localY > baseRect.height;

      if (isOutside || gesture.isOutside || gesture.yieldedToScroll) {
        armSuppressClick();
      }

      animateTo(0, TACTILE_RELEASE_SPRING, gesture.maxAlpha);
    },
    [animateTo, armSuppressClick, clearHoldTimer],
  );

  const onPointerCancel = useCallback<PointerEventHandler<T>>(
    (e: ReactPointerEvent<T>) => {
      const opts = optionsRef.current;
      opts.onPointerCancel?.(e);

      const gesture = gestureRef.current;
      if (!gesture || gesture.pointerId !== e.pointerId) return;

      clearHoldTimer();
      gestureRef.current = null;

      const el = elementRef.current ?? e.currentTarget;
      if (el) {
        releasePointerCaptureSafe(el, e.pointerId);
      }

      animateTo(0, TACTILE_RELEASE_SPRING, gesture.maxAlpha);
    },
    [animateTo, clearHoldTimer],
  );

  const onLostPointerCapture = useCallback<PointerEventHandler<T>>(
    (e: ReactPointerEvent<T>) => {
      const opts = optionsRef.current;
      opts.onLostPointerCapture?.(e);

      const gesture = gestureRef.current;
      if (!gesture || gesture.pointerId !== e.pointerId) return;

      clearHoldTimer();
      gestureRef.current = null;
      animateTo(0, TACTILE_RELEASE_SPRING, gesture.maxAlpha);
    },
    [animateTo, clearHoldTimer],
  );

  const onClick = useCallback<MouseEventHandler<T>>(
    (e: ReactMouseEvent<T>) => {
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
