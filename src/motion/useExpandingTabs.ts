import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { getPrefersReducedMotion } from './reducedMotion';
import { stepSpring, type SpringConfig, type SpringState } from './spring';

export const TAB_EXPAND_SCALE = 1.05;
export const TAB_FLIP_MAX_DELTA_PX = 420;
export const TAB_SCROLL_MARGIN_PX = 28;
export const TAB_MASK_FADE_PX = 32;
export const TAB_MASK_OVERFLOW_EPSILON = 2;

export const TAB_FLIP_SPRING: SpringConfig = {
  dampingRatio: 0.78,
  stiffness: 460,
  threshold: 0.5,
};

export const TAB_SCROLL_SPRING: SpringConfig = {
  dampingRatio: 0.88,
  stiffness: 360,
  threshold: 0.5,
};

export const TAB_SCALE_SPRING: SpringConfig = {
  dampingRatio: 0.82,
  stiffness: 520,
  threshold: 0.002,
};

export interface ScrollMaskState {
  readonly fadeLeft: boolean;
  readonly fadeRight: boolean;
}

export function clampFlipDelta(
  deltaPx: number,
  maxAbs = TAB_FLIP_MAX_DELTA_PX,
): number {
  if (!Number.isFinite(deltaPx)) return 0;
  if (deltaPx > maxAbs) return maxAbs;
  if (deltaPx < -maxAbs) return -maxAbs;
  return deltaPx;
}

export function computeScrollMaskState(
  scrollLeft: number,
  clientWidth: number,
  scrollWidth: number,
): ScrollMaskState {
  if (
    !Number.isFinite(scrollLeft) ||
    !Number.isFinite(clientWidth) ||
    !Number.isFinite(scrollWidth) ||
    clientWidth <= 0 ||
    scrollWidth <= clientWidth + TAB_MASK_OVERFLOW_EPSILON
  ) {
    return { fadeLeft: false, fadeRight: false };
  }

  return {
    fadeLeft: scrollLeft > TAB_MASK_OVERFLOW_EPSILON,
    fadeRight: scrollLeft + clientWidth < scrollWidth - TAB_MASK_OVERFLOW_EPSILON,
  };
}

export function buildScrollMaskImage(
  fadeLeft: boolean,
  fadeRight: boolean,
  fadePx = TAB_MASK_FADE_PX,
): string {
  if (fadeLeft && fadeRight) {
    return `linear-gradient(to right, transparent 0px, #000 ${fadePx}px, #000 calc(100% - ${fadePx}px), transparent 100%)`;
  }
  if (fadeRight) {
    return `linear-gradient(to right, #000 calc(100% - ${fadePx}px), transparent 100%)`;
  }
  if (fadeLeft) {
    return `linear-gradient(to right, transparent 0px, #000 ${fadePx}px, #000 100%)`;
  }
  return 'none';
}

export function computeAutoScrollTarget(
  tabLeft: number,
  tabWidth: number,
  scrollLeft: number,
  clientWidth: number,
  scrollWidth: number,
  marginPx = TAB_SCROLL_MARGIN_PX,
): number | null {
  const maxScroll = Math.max(0, scrollWidth - clientWidth);
  if (maxScroll <= 0) return null;

  const safeMargin = Math.min(marginPx, Math.max(0, (clientWidth - tabWidth) / 2));
  const tabRight = tabLeft + tabWidth;
  const visibleLeft = scrollLeft + safeMargin;
  const visibleRight = scrollLeft + clientWidth - safeMargin;

  let target: number | null = null;
  if (tabLeft < visibleLeft) {
    target = Math.max(0, Math.min(maxScroll, tabLeft - safeMargin));
  } else if (tabRight > visibleRight) {
    target = Math.max(0, Math.min(maxScroll, tabRight - clientWidth + safeMargin));
  }

  if (target === null || Math.abs(target - scrollLeft) <= 1) {
    return null;
  }

  return target;
}

export function computeCompensatedScrollLeft(
  currentScrollLeft: number,
  beforeLeft: number,
  afterLeft: number,
  clientWidth: number,
  scrollWidth: number,
): number {
  if (
    !Number.isFinite(currentScrollLeft) ||
    !Number.isFinite(beforeLeft) ||
    !Number.isFinite(afterLeft) ||
    !Number.isFinite(clientWidth) ||
    !Number.isFinite(scrollWidth)
  ) {
    return 0;
  }
  const maxScroll = Math.max(0, scrollWidth - clientWidth);
  const delta = afterLeft - beforeLeft;
  const next = currentScrollLeft + delta;
  return Math.max(0, Math.min(maxScroll, next));
}

export interface UseExpandingTabsOptions {
  readonly tabIds: readonly string[];
  readonly activeTabId: string | null;
}

export interface UseExpandingTabsReturn {
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly registerTab: (tabId: string, node: HTMLElement | null) => void;
  readonly seedFlipOffset: (tabId: string, visualDxPx: number) => void;
  readonly syncScrollMask: () => void;
}

interface ScrollSpringState {
  active: boolean;
  state: SpringState;
  target: number;
}

/**
 * Multi-crystal workspace tab motion hook (`expanding-tag-selection`).
 * Drives FLIP reflow compensation, active tab scale expansion (only when >= 2 tabs),
 * smooth scroll-into-view, and bidirectional 32px fade masks via direct DOM mutation (0 re-renders).
 */
export function useExpandingTabs({
  tabIds,
  activeTabId,
}: UseExpandingTabsOptions): UseExpandingTabsReturn {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const tabElementsRef = useRef<Map<string, HTMLElement>>(new Map());

  const prevOrderKeyRef = useRef<string>('');
  const prevActiveTabIdRef = useRef<string | null>(null);
  const prevLeftByIdRef = useRef<Map<string, number>>(new Map());
  const flipStatesRef = useRef<Map<string, SpringState>>(new Map());
  const pendingSeedFlipRef = useRef<Map<string, number>>(new Map());
  const scaleStatesRef = useRef<Map<string, SpringState>>(new Map());
  const scaleTargetsRef = useRef<Map<string, number>>(new Map());
  const scrollSpringRef = useRef<ScrollSpringState>({
    active: false,
    state: { value: 0, velocity: 0 },
    target: 0,
  });

  const lastMaskCssRef = useRef<string>('');
  const rafIdRef = useRef<number | null>(null);
  const lastTimeRef = useRef<number>(0);

  const orderKey = tabIds.join('|');
  const tabIdsRef = useRef<readonly string[]>(tabIds);
  tabIdsRef.current = tabIds;

  const stopRaf = useCallback(() => {
    if (rafIdRef.current !== null) {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    lastTimeRef.current = 0;
  }, []);

  const updateScrollMask = useCallback(() => {
    const scrollEl = scrollRef.current;
    if (!scrollEl) return;

    const { fadeLeft, fadeRight } = computeScrollMaskState(
      scrollEl.scrollLeft,
      scrollEl.clientWidth,
      scrollEl.scrollWidth,
    );
    const maskCss = buildScrollMaskImage(fadeLeft, fadeRight, TAB_MASK_FADE_PX);
    if (maskCss === lastMaskCssRef.current) return;

    lastMaskCssRef.current = maskCss;
    scrollEl.style.maskImage = maskCss;
    scrollEl.style.webkitMaskImage = maskCss;
  }, []);

  const writeTabTransform = useCallback((tabId: string, dx: number, scale: number) => {
    const el = tabElementsRef.current.get(tabId);
    if (!el) return;

    const cleanDx = Math.abs(dx) <= 0.1 ? 0 : dx;
    const cleanScale = Math.abs(scale - 1) <= 0.0005 ? 1 : scale;

    if (cleanDx === 0 && cleanScale === 1) {
      el.style.transform = '';
      return;
    }

    if (cleanDx === 0) {
      el.style.transform = `scale(${cleanScale.toFixed(4)})`;
      return;
    }

    if (cleanScale === 1) {
      el.style.transform = `translate3d(${cleanDx.toFixed(2)}px, 0, 0)`;
      return;
    }

    el.style.transform = `translate3d(${cleanDx.toFixed(2)}px, 0, 0) scale(${cleanScale.toFixed(4)})`;
  }, []);

  const startLoop = useCallback(() => {
    if (rafIdRef.current !== null) return;
    lastTimeRef.current = 0;

    const tick = (now: number) => {
      const prev = lastTimeRef.current;
      lastTimeRef.current = now;
      const dt = prev === 0 ? 1 / 60 : Math.max(0, (now - prev) / 1000);

      let anyActive = false;
      const ids = tabIdsRef.current;

      for (let i = 0; i < ids.length; i += 1) {
        const id = ids[i]!;
        let dx = 0;
        const flipState = flipStatesRef.current.get(id);
        if (flipState) {
          const nextFlip = stepSpring(flipState, 0, TAB_FLIP_SPRING, dt);
          dx = nextFlip.value;
          if (nextFlip.settled) {
            flipStatesRef.current.delete(id);
          } else {
            flipStatesRef.current.set(id, {
              value: nextFlip.value,
              velocity: nextFlip.velocity,
            });
            anyActive = true;
          }
        }

        const targetScale = scaleTargetsRef.current.get(id) ?? 1;
        let scale = targetScale;
        const scaleState = scaleStatesRef.current.get(id);
        if (scaleState) {
          const nextScale = stepSpring(scaleState, targetScale, TAB_SCALE_SPRING, dt);
          scale = nextScale.value;
          if (nextScale.settled) {
            scaleStatesRef.current.set(id, { value: targetScale, velocity: 0 });
          } else {
            scaleStatesRef.current.set(id, {
              value: nextScale.value,
              velocity: nextScale.velocity,
            });
            anyActive = true;
          }
        }

        writeTabTransform(id, dx, scale);
      }

      const scrollAnim = scrollSpringRef.current;
      if (scrollAnim.active) {
        const scrollEl = scrollRef.current;
        if (!scrollEl) {
          scrollAnim.active = false;
        } else {
          const nextScroll = stepSpring(
            scrollAnim.state,
            scrollAnim.target,
            TAB_SCROLL_SPRING,
            dt,
          );
          scrollAnim.state = {
            value: nextScroll.value,
            velocity: nextScroll.velocity,
          };
          scrollEl.scrollLeft = nextScroll.value;
          updateScrollMask();

          if (nextScroll.settled) {
            scrollAnim.active = false;
          } else {
            anyActive = true;
          }
        }
      }

      if (!anyActive) {
        rafIdRef.current = null;
        lastTimeRef.current = 0;
        return;
      }

      rafIdRef.current = window.requestAnimationFrame(tick);
    };

    rafIdRef.current = window.requestAnimationFrame(tick);
  }, [updateScrollMask, writeTabTransform]);

  useLayoutEffect(() => {
    const ids = tabIdsRef.current;
    const validIdSet = new Set(ids);
    const reducedMotion = getPrefersReducedMotion();
    const shouldExpandActive = ids.length >= 2;

    // Prune closed tabs from animation state maps
    for (const key of Array.from(flipStatesRef.current.keys())) {
      if (!validIdSet.has(key)) flipStatesRef.current.delete(key);
    }
    for (const key of Array.from(scaleStatesRef.current.keys())) {
      if (!validIdSet.has(key)) scaleStatesRef.current.delete(key);
    }
    for (const key of Array.from(scaleTargetsRef.current.keys())) {
      if (!validIdSet.has(key)) scaleTargetsRef.current.delete(key);
    }

    // Measure current layout positions
    const nextLeftById = new Map<string, number>();
    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i]!;
      const el = tabElementsRef.current.get(id);
      if (el) {
        nextLeftById.set(id, el.offsetLeft);
      }
    }

    const isFirstMeasure = prevOrderKeyRef.current === '';
    const orderChanged = !isFirstMeasure && prevOrderKeyRef.current !== orderKey;
    const activeTabChanged = isFirstMeasure || prevActiveTabIdRef.current !== activeTabId;
    prevActiveTabIdRef.current = activeTabId;

    let needsAnimation = false;

    // FLIP reflow compensation strictly on add / duplicate / close / reorder (order or count changed)
    if (orderChanged && !reducedMotion) {
      for (let i = 0; i < ids.length; i += 1) {
        const id = ids[i]!;
        const prevLeft = prevLeftByIdRef.current.get(id);
        const nextLeft = nextLeftById.get(id);
        if (prevLeft === undefined || nextLeft === undefined) continue;

        const existingFlip = flipStatesRef.current.get(id);
        const seededDx = pendingSeedFlipRef.current.get(id) ?? 0;
        const combinedDx = clampFlipDelta(
          prevLeft + seededDx - nextLeft + (existingFlip?.value ?? 0),
          TAB_FLIP_MAX_DELTA_PX,
        );
        if (Math.abs(combinedDx) > 0.5) {
          flipStatesRef.current.set(id, {
            value: combinedDx,
            velocity: existingFlip?.velocity ?? 0,
          });
          needsAnimation = true;
        }
      }
    } else if (reducedMotion) {
      flipStatesRef.current.clear();
    }
    pendingSeedFlipRef.current.clear();

    prevOrderKeyRef.current = orderKey;
    prevLeftByIdRef.current = nextLeftById;

    // Active tab expansion (Q1: strictly >= 2 tabs; single tab stays 1.0)
    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i]!;
      const targetScale =
        shouldExpandActive && id === activeTabId ? TAB_EXPAND_SCALE : 1;
      scaleTargetsRef.current.set(id, targetScale);

      const currentScaleState = scaleStatesRef.current.get(id);
      if (isFirstMeasure || reducedMotion || !currentScaleState) {
        scaleStatesRef.current.set(id, { value: targetScale, velocity: 0 });
      } else if (
        Math.abs(currentScaleState.value - targetScale) >
        (TAB_SCALE_SPRING.threshold ?? 0.002)
      ) {
        needsAnimation = true;
      }

      const dx = flipStatesRef.current.get(id)?.value ?? 0;
      const scale = scaleStatesRef.current.get(id)?.value ?? targetScale;
      writeTabTransform(id, dx, scale);
    }

    // Smoothly scroll active tab into view strictly when activeTabId changes (never on group toggle or reorder)
    const scrollEl = scrollRef.current;
    const activeEl = activeTabId ? tabElementsRef.current.get(activeTabId) : null;
    if (activeTabChanged && scrollEl && activeEl) {
      const targetScroll = computeAutoScrollTarget(
        activeEl.offsetLeft,
        activeEl.offsetWidth,
        scrollEl.scrollLeft,
        scrollEl.clientWidth,
        scrollEl.scrollWidth,
        TAB_SCROLL_MARGIN_PX,
      );

      if (targetScroll !== null) {
        if (reducedMotion || isFirstMeasure) {
          scrollSpringRef.current.active = false;
          scrollEl.scrollLeft = targetScroll;
        } else {
          scrollSpringRef.current = {
            active: true,
            state: {
              value: scrollEl.scrollLeft,
              velocity: scrollSpringRef.current.active
                ? scrollSpringRef.current.state.velocity
                : 0,
            },
            target: targetScroll,
          };
          needsAnimation = true;
        }
      }
    } else if (!activeTabChanged && orderChanged) {
      scrollSpringRef.current.active = false;
    }

    updateScrollMask();

    if (needsAnimation && !reducedMotion) {
      startLoop();
    } else if (reducedMotion) {
      stopRaf();
    }
  }, [orderKey, activeTabId, startLoop, stopRaf, updateScrollMask, writeTabTransform]);

  // Listen to manual scrolls and container resize for bidirectional 32px fade mask
  useEffect(() => {
    const scrollEl = scrollRef.current;
    if (!scrollEl) return;

    const handleScroll = () => {
      updateScrollMask();
    };

    const cancelAutoScroll = () => {
      scrollSpringRef.current.active = false;
    };

    scrollEl.addEventListener('scroll', handleScroll, { passive: true });
    scrollEl.addEventListener('wheel', cancelAutoScroll, { passive: true });
    scrollEl.addEventListener('pointerdown', cancelAutoScroll, { passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        updateScrollMask();
      });
      observer.observe(scrollEl);
    }

    updateScrollMask();

    return () => {
      scrollEl.removeEventListener('scroll', handleScroll);
      scrollEl.removeEventListener('wheel', cancelAutoScroll);
      scrollEl.removeEventListener('pointerdown', cancelAutoScroll);
      observer?.disconnect();
    };
  }, [orderKey, updateScrollMask]);

  useEffect(() => {
    return () => {
      stopRaf();
    };
  }, [stopRaf]);

  const registerTab = useCallback((tabId: string, node: HTMLElement | null) => {
    if (node) {
      tabElementsRef.current.set(tabId, node);
    } else {
      tabElementsRef.current.delete(tabId);
    }
  }, []);

  const seedFlipOffset = useCallback((tabId: string, visualDxPx: number) => {
    if (!Number.isFinite(visualDxPx) || Math.abs(visualDxPx) < 0.5) return;
    pendingSeedFlipRef.current.set(tabId, visualDxPx);
  }, []);

  return {
    scrollRef,
    registerTab,
    seedFlipOffset,
    syncScrollMask: updateScrollMask,
  };
}
