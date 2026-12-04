import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { getPrefersReducedMotion } from './reducedMotion';
import { stepSpring, type SpringConfig, type SpringState } from './spring';

export const LIQUID_FAST_SPRING: SpringConfig = {
  dampingRatio: 0.82,
  stiffness: 550,
  threshold: 0.5,
};

export const LIQUID_SLOW_SPRING: SpringConfig = {
  dampingRatio: 0.88,
  stiffness: 380,
  threshold: 0.5,
};

export interface MeasuredItemRect {
  readonly left: number;
  readonly width: number;
}

export interface LiquidIndicatorOptions {
  readonly activeIndex: number;
  readonly itemCount: number;
  readonly clipRadiusPx?: number;
  readonly onLayoutSync?: (
    containerWidth: number,
    itemRects: readonly MeasuredItemRect[],
  ) => void;
}

export interface LiquidIndicatorBindings<
  ContainerEl extends HTMLElement = HTMLDivElement,
  IndicatorEl extends HTMLElement = HTMLDivElement,
  OverlayEl extends HTMLElement = HTMLDivElement,
> {
  readonly containerRef: RefObject<ContainerEl | null>;
  readonly indicatorRef: RefObject<IndicatorEl | null>;
  readonly clipOverlayRef: RefObject<OverlayEl | null>;
  readonly registerItem: (index: number, node: HTMLElement | null) => void;
}

/**
 * Dual-edge liquid tab indicator hook (`liquid-tab-indicator`).
 * Drives leading/trailing edges with fast/slow spring swapping and synchronizes
 * an optional contrast-text overlay via `clip-path`, with 0 React re-renders.
 */
export function useLiquidIndicator<
  ContainerEl extends HTMLElement = HTMLDivElement,
  IndicatorEl extends HTMLElement = HTMLDivElement,
  OverlayEl extends HTMLElement = HTMLDivElement,
>({
  activeIndex,
  itemCount,
  clipRadiusPx = 6,
  onLayoutSync,
}: LiquidIndicatorOptions): LiquidIndicatorBindings<
  ContainerEl,
  IndicatorEl,
  OverlayEl
> {
  const containerRef = useRef<ContainerEl | null>(null);
  const indicatorRef = useRef<IndicatorEl | null>(null);
  const clipOverlayRef = useRef<OverlayEl | null>(null);
  const itemsRef = useRef<(HTMLElement | null)[]>([]);

  const activeIndexRef = useRef<number>(activeIndex);
  activeIndexRef.current = activeIndex;
  const itemCountRef = useRef<number>(itemCount);
  itemCountRef.current = itemCount;
  const clipRadiusRef = useRef<number>(clipRadiusPx);
  clipRadiusRef.current = clipRadiusPx;
  const onLayoutSyncRef = useRef(onLayoutSync);
  onLayoutSyncRef.current = onLayoutSync;

  const leadingRef = useRef<SpringState>({ value: 0, velocity: 0 });
  const trailingRef = useRef<SpringState>({ value: 0, velocity: 0 });
  const targetRef = useRef<{ left: number; right: number }>({ left: 0, right: 0 });
  const movingRightRef = useRef<boolean>(true);
  const hasMeasuredRef = useRef<boolean>(false);
  const containerWidthRef = useRef<number>(0);

  const rafIdRef = useRef<number | null>(null);
  const lastTimeRef = useRef<number>(0);

  const stopRaf = useCallback(() => {
    if (rafIdRef.current !== null) {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    lastTimeRef.current = 0;
  }, []);

  const applyEdges = useCallback((left: number, right: number) => {
    const width = Math.max(0, right - left);
    const indicatorEl = indicatorRef.current;

    if (indicatorEl) {
      if (width <= 0.5) {
        indicatorEl.style.opacity = '0';
        indicatorEl.style.width = '0px';
      } else {
        indicatorEl.style.opacity = '1';
        indicatorEl.style.transform = `translate3d(${left.toFixed(2)}px, 0, 0)`;
        indicatorEl.style.width = `${width.toFixed(2)}px`;
      }
    }

    const overlayEl = clipOverlayRef.current;
    if (overlayEl) {
      const containerWidth = containerWidthRef.current;
      if (width <= 0.5 || containerWidth <= 0) {
        overlayEl.style.clipPath = 'inset(0 100% 0 0)';
      } else {
        const leftInset = Math.max(0, left);
        const rightInset = Math.max(0, containerWidth - right);
        const radius = Math.max(0, clipRadiusRef.current);
        overlayEl.style.clipPath = `inset(0 ${rightInset.toFixed(2)}px 0 ${leftInset.toFixed(2)}px round ${radius}px)`;
      }
    }
  }, []);

  const measureLayout = useCallback((): {
    containerWidth: number;
    itemRects: MeasuredItemRect[];
    activeRect: MeasuredItemRect | null;
  } | null => {
    const containerEl = containerRef.current;
    if (!containerEl) return null;

    const containerWidth = containerEl.clientWidth;
    if (containerWidth <= 0) {
      containerWidthRef.current = 0;
      return null;
    }

    const containerRect = containerEl.getBoundingClientRect();
    const originX = containerRect.left + containerEl.clientLeft;
    const count = itemCountRef.current;
    const itemRects: MeasuredItemRect[] = [];

    for (let i = 0; i < count; i += 1) {
      const itemEl = itemsRef.current[i];
      if (!itemEl) {
        itemRects.push({ left: 0, width: 0 });
        continue;
      }
      const rect = itemEl.getBoundingClientRect();
      itemRects.push({
        left: rect.left - originX,
        width: rect.width,
      });
    }

    containerWidthRef.current = containerWidth;
    onLayoutSyncRef.current?.(containerWidth, itemRects);

    const idx = activeIndexRef.current;
    const activeRect = idx >= 0 && idx < itemRects.length ? itemRects[idx]! : null;
    return { containerWidth, itemRects, activeRect };
  }, []);

  const snapToCurrent = useCallback(() => {
    stopRaf();
    const layout = measureLayout();
    if (!layout || !layout.activeRect || layout.activeRect.width <= 0.5) {
      applyEdges(0, 0);
      return;
    }

    const targetLeft = layout.activeRect.left;
    const targetRight = layout.activeRect.left + layout.activeRect.width;
    leadingRef.current = { value: targetLeft, velocity: 0 };
    trailingRef.current = { value: targetRight, velocity: 0 };
    targetRef.current = { left: targetLeft, right: targetRight };
    hasMeasuredRef.current = true;
    applyEdges(targetLeft, targetRight);
  }, [applyEdges, measureLayout, stopRaf]);

  const startAnimationLoop = useCallback(() => {
    if (rafIdRef.current !== null) return;
    lastTimeRef.current = 0;

    const tick = (now: number) => {
      const prev = lastTimeRef.current;
      lastTimeRef.current = now;
      const dt = prev === 0 ? 1 / 60 : Math.max(0, (now - prev) / 1000);

      const leadingSpring = movingRightRef.current
        ? LIQUID_SLOW_SPRING
        : LIQUID_FAST_SPRING;
      const trailingSpring = movingRightRef.current
        ? LIQUID_FAST_SPRING
        : LIQUID_SLOW_SPRING;

      const nextLeading = stepSpring(
        leadingRef.current,
        targetRef.current.left,
        leadingSpring,
        dt,
      );
      const nextTrailing = stepSpring(
        trailingRef.current,
        targetRef.current.right,
        trailingSpring,
        dt,
      );

      leadingRef.current = {
        value: nextLeading.value,
        velocity: nextLeading.velocity,
      };
      trailingRef.current = {
        value: nextTrailing.value,
        velocity: nextTrailing.velocity,
      };

      const visualLeft = Math.min(nextLeading.value, nextTrailing.value);
      const visualRight = Math.max(nextLeading.value, nextTrailing.value);
      applyEdges(visualLeft, visualRight);

      if (nextLeading.settled && nextTrailing.settled) {
        rafIdRef.current = null;
        lastTimeRef.current = 0;
        return;
      }

      rafIdRef.current = window.requestAnimationFrame(tick);
    };

    rafIdRef.current = window.requestAnimationFrame(tick);
  }, [applyEdges]);

  // Synchronize indicator whenever activeIndex or itemCount changes
  useLayoutEffect(() => {
    const layout = measureLayout();
    if (!layout || !layout.activeRect || layout.activeRect.width <= 0.5) {
      stopRaf();
      applyEdges(0, 0);
      return;
    }

    const targetLeft = layout.activeRect.left;
    const targetRight = layout.activeRect.left + layout.activeRect.width;

    if (!hasMeasuredRef.current || getPrefersReducedMotion()) {
      stopRaf();
      leadingRef.current = { value: targetLeft, velocity: 0 };
      trailingRef.current = { value: targetRight, velocity: 0 };
      targetRef.current = { left: targetLeft, right: targetRight };
      hasMeasuredRef.current = true;
      applyEdges(targetLeft, targetRight);
      return;
    }

    const currentCenter = (leadingRef.current.value + trailingRef.current.value) / 2;
    const targetCenter = (targetLeft + targetRight) / 2;
    movingRightRef.current = targetCenter >= currentCenter;
    targetRef.current = { left: targetLeft, right: targetRight };
    startAnimationLoop();
  }, [activeIndex, itemCount, applyEdges, measureLayout, startAnimationLoop, stopRaf]);

  const lastGeometryKeyRef = useRef<string>('');

  // Snap instantaneously on container or item resize without animating
  useEffect(() => {
    const containerEl = containerRef.current;
    if (!containerEl || typeof ResizeObserver === 'undefined') {
      return;
    }

    const computeGeometryKey = (): string => {
      const cw = containerEl.clientWidth;
      const parts: string[] = [String(Math.round(cw))];
      for (let i = 0; i < itemCount; i += 1) {
        const el = itemsRef.current[i];
        if (!el) {
          parts.push('0');
        } else {
          parts.push(String(Math.round(el.getBoundingClientRect().width * 4)));
        }
      }
      return parts.join(':');
    };

    lastGeometryKeyRef.current = computeGeometryKey();

    const observer = new ResizeObserver(() => {
      const nextKey = computeGeometryKey();
      if (nextKey === lastGeometryKeyRef.current) {
        return;
      }
      lastGeometryKeyRef.current = nextKey;
      snapToCurrent();
    });

    observer.observe(containerEl);
    for (let i = 0; i < itemCount; i += 1) {
      const itemEl = itemsRef.current[i];
      if (itemEl) {
        observer.observe(itemEl);
      }
    }

    return () => {
      observer.disconnect();
    };
  }, [itemCount, snapToCurrent]);

  // Cancel RAF on unmount
  useEffect(() => {
    return () => {
      stopRaf();
    };
  }, [stopRaf]);

  const registerItem = useCallback((index: number, node: HTMLElement | null) => {
    itemsRef.current[index] = node;
  }, []);

  return {
    containerRef,
    indicatorRef,
    clipOverlayRef,
    registerItem,
  };
}
